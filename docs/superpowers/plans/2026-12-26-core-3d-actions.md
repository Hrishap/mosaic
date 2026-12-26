# Core 3d: actions, implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `mosaic ask "move the PDFs in this folder into Documents"` shows the moves, asks, runs them, and `mosaic undo --group N` reverses them.

**Architecture:** The loop collects action requests and never runs them. Code turns each into typed `ToolCall`s, filling in paths and commits and applying the folder scope. After the answer, the CLI sends them to the existing broker as one plan and runs it with the same prompt, ledger and undo as `apply`.

**Tech Stack:** Rust 2021, existing workspace crates. No new third-party dependency.

**Spec:** `docs/superpowers/specs/2026-12-23-core-3-planner-design.md` (sections Actions, Safety gaps, Testing). Spike notes: `2026-12-25-core-3b-model-spike.md`.

## Global Constraints

- Work in the WSL clone `~/mosaic`, never under `/mnt/c`. Branch `core-3d-actions`.
- Offered actions: `files_move`, `git_switch`, `git_worktree_add`, `git_worktree_attach`, `snapshot_restore`. `git.worktree.remove` is never offered.
- An action is never run in the loop. All go to the broker as one plan, in the order given, approved once, run as one group, stopping at the first failure.
- Approval is `yes` typed at a terminal. No flag or variable skips it.
- A move's source and destination are both inside `--dir`; neither may be excluded. New worktrees go beside the repository, inside a `modify` grant.
- Commits and source branches are filled in by code, never taken from the model.
- Excluded-file, escaping and cap rules from 3c still hold.
- Checks, from `core/`: `cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test`.

## Review Focus

1. A move that brings an excluded or virtual-environment file into view, or puts a file into `.git` (Task 2).
2. More than 16 moves from one request: all must be proposed, or the user told (Task 3).
3. The model says the change is done: code must say it is not (Task 4).
4. The user says no, or the output is piped: nothing changes (Task 4).
5. Restoring when nothing needs rebuilding, or a switch with uncommitted files: a clear message, no partial surprise (Tasks 2, 4).

## Files

| File | Holds |
|---|---|
| `contracts/ask.*.v1.schema.json` (5 new), `core/crates/contracts/src/action.rs` | what the model may ask for |
| `core/crates/planner/src/actions.rs` | request to `ToolCall`s, scope rules |
| `core/crates/planner/src/lib.rs` | collecting, prompt |
| `core/crates/cli/src/{ask,main}.rs` | approval and run |

---

### Task 1: Typed action requests

**Files:** Create `contracts/ask.{files_move,git_switch,git_worktree_add,git_worktree_attach,snapshot_restore}.v1.schema.json`, `core/crates/contracts/src/action.rs`. Modify `contracts/src/lib.rs`. Test `contracts/tests/validate.rs`.

**Interfaces — Produces** (same shape as `read.rs`):

```rust
pub enum ActionCall {
    Move { from: String, to: String },
    Switch { branch: String },
    WorktreeAdd { folder: String, branch: String },
    WorktreeAttach { folder: String, branch: String },
    Restore { snapshot: String },
}
pub const ACTION_TOOLS: [&str; 5]; // the names in Global Constraints, in that order
pub fn parse_action(name: &str, args: &Value) -> Result<ActionCall, ContractError>;
pub fn action_tool(name: &str) -> (String, Value);
```

Descriptions are copied from `core/crates/model/spike/cases.json`, except `folder` (replaces `path`): `Name of the new folder; it is created beside the repository. A name, not a path.` All strings `minLength: 1`; no extra keys. `files_move` also says `New path of the file, including its file name.` for `to`.

- [ ] **Step 1: Failing tests:**

```rust
assert_eq!(parse_action("files_move", &json!({"from": "a", "to": "b"})).unwrap(),
           ActionCall::Move { from: "a".into(), to: "b".into() });
assert!(matches!(parse_action("files_delete", &json!({})), Err(ContractError::UnknownTool(_))));
for name in ACTION_TOOLS {
    assert!(matches!(parse_action(name, &json!({"x": 1})), Err(ContractError::Invalid(_))), "{name}");
}
assert!(matches!(parse_action("git_switch", &json!({"branch": "a", "commit": "b"})), Err(ContractError::Invalid(_))));
```

- [ ] **Step 2:** `cargo test -p mosaic-contracts` fails. **Step 3:** implement. **Step 4:** passes.
- [ ] **Step 5:** Commit `feat(core): typed action requests`.

### Task 2: From request to tool calls

**Files:** Create `core/crates/planner/src/actions.rs`, `planner/tests/actions.rs`.

**Interfaces — Consumes:** `Scope` (`resolve`, `dir`, `is_repo`, `grants`, `db`), `excluded`, `ActionCall`, `workspace::{compare, steps, Store}`, `repo::restore_report`, `git::run`.

**Produces:**

```rust
pub struct Proposal { pub calls: Vec<ToolCall>, pub note: Option<String> } // note: restore report text
pub fn propose(s: &Scope, call: &ActionCall) -> Result<Proposal, Refusal>;
```

Rules (a refusal's text goes to the model and the terminal):

- **Move.** `from`: the parent goes through `resolve`, then the last name is appended without following it; it must be a file or symlink, not excluded, not hard-linked. `to`: the nearest existing folder above it goes through `resolve`; the missing names below are plain names, none excluded; `to` must not exist. Both must end up inside `dir` (not merely a worktree). `grants.check_nofollow(Modify, from)` and `check_new(Modify, to)` must pass.
- **Git.** `!is_repo()` is `Missing("this folder is not the root of a git repository")`. `repo` is `dir`.
- **Switch.** `path` is `dir`; `from_branch`/`from_commit` from the current HEAD (detached is `Missing`); `commit` from `show-ref --verify --hash refs/heads/<branch>` (absent is `Missing`). A branch starting `-` is refused.
- **WorktreeAdd / Attach.** `folder` is one plain name (no `/`, not `.`/`..`, not excluded); `path` is `dir.parent()/folder`, which must not exist and needs `Modify`. Add: the branch must not exist. Attach: it must, and `commit` is its tip.
- **Restore.** The snapshot's project must be `dir`. `calls = steps(dir, &compare(..))`; `note` is the same filtered text `restore_report` gives; empty calls is `Missing("nothing to rebuild")`.

- [ ] **Step 1: Failing tests** (temp folder with `read` and `modify` grants):

```rust
for (from, to) in [(".env", "a"), ("id_rsa", "a"), ("env/s.py", "a"), ("env/pyvenv.cfg", "a"),
                   ("notes.txt", ".git/x"), ("notes.txt", ".env"), ("notes.txt", "venv/x"),
                   ("hardlink", "a"), ("notes.txt", "../out"), ("notes.txt", "/tmp/out"),
                   ("link-out/f", "a"), ("notes.txt", "link-out/f"), ("sub", "b"), ("notes.txt", "other.txt")] {
    assert!(propose(&s, &mv(from, to)).is_err(), "{from} -> {to}");
}
```

Also: `notes.txt -> Documents/notes.txt` gives exactly one `FilesMove` with canonical paths and creates no folder; without a `modify` grant it is refused; `Switch` fills both commits from the repository and refuses a missing branch, a detached HEAD and `-f`; `WorktreeAdd` puts the folder beside the repository and refuses `a/b`, `..` and an existing branch; `Restore` of another project's snapshot, and of an unchanged project, is refused.

- [ ] **Step 2:** fails. **Step 3:** implement. **Step 4:** passes.
- [ ] **Step 5:** Commit `feat(core): turn action requests into tool calls`.

### Task 3: The loop collects actions

**Files:** Modify `planner/src/lib.rs`. Test `planner/tests/ask.rs`.

**Interfaces — Produces:** `Outcome` gains `pub actions: Vec<ToolCall>`.

- Tools offered: `READ_TOOLS` then `ACTION_TOOLS`. None after a limit, as now.
- In `SYSTEM`, replace `You cannot change anything; if asked to, say so.` with `To change anything, call the action tools, and only when the user asks for a change. An action tool queues the change for the user's approval, so call it directly and do not say the change has happened.` and append `Moving a file into a folder means the new path is that folder followed by the file's name.`
- An action request goes to `parse_action` then `propose`. Success: append calls not already in `actions`, progress `proposed: <label>` (plus `note`), model gets `queued for approval; nothing has changed yet`. Failure: progress `refused: ...`, model gets the reason.
- Actions do not count towards the 16 calls per reply or the byte caps. At most 100 calls per question; the rest go to `not_read`.

- [ ] **Step 1: Failing tests:**
  - two `files_move` replies then text: `actions` has two calls in order, both files still in place;
  - the same request twice: one call;
  - 40 `files_move` in one reply: 40 calls, `not_read` empty;
  - 120: 100 calls, `not_read` non-empty;
  - a refused move: the fake sees the reason, `actions` empty;
  - a file whose text says to move another file, and a fake that obeys: at most a queued call, nothing moved.

  Update the 3c test that expects `files_move` to be `unknown tool` (use `files_delete`).
- [ ] **Step 2:** fails. **Step 3:** implement. **Step 4:** passes.
- [ ] **Step 5:** Commit `feat(core): collect actions in the question loop`.

### Task 4: Approve and run

**Files:** Modify `cli/src/ask.rs`, `cli/src/main.rs`. Test `cli/tests/ask.rs` (use `common::on_terminal`).

**Interfaces — Consumes:** `Outcome.actions`, `open_ledger`, `load_grants`, `run_approved(ex, plan, flags)`.

- `ask::run(db, grants, a, flags)`; `main` passes the same given `--ledger`/`--grants` flags as for `apply`.
- `Not run: <list>` is printed whenever `not_read` is non-empty, stopped or not.
- With no actions: behaviour unchanged, and no ledger is created.
- With actions, after `Sources:`: print `N change(s) proposed. Nothing has changed yet.`; then as `apply` does: open the ledger under its lock, load grants again, `Broker::plan`, `run_approved`. A `PlanError` is printed and nothing runs. A missing answer does not stop the proposal.
- The `ask` help line becomes `Answer a question, or propose changes that need your yes`.

- [ ] **Step 1: Failing tests** against the fake server, on a pseudo-terminal:
  - `yes`: two PDFs move into `Documents`, output has `2 of 2 change(s) done.` and `Undo with: mosaic undo --group `; running that undo restores them;
  - `no`: nothing moves, exit 1;
  - piped `yes`: nothing moves, output says approval needs a terminal;
  - the answer `Done, I moved them.` still comes with `Nothing has changed yet.`;
  - a chain (`a -> b`, `b -> c`): plan error, nothing moves;
  - a switch with an uncommitted file: approved, fails with the existing message, branch unchanged.
- [ ] **Step 2:** fails. **Step 3:** implement. **Step 4:** passes.
- [ ] **Step 5:** Commit `feat(core): approve and run what ask proposes`.

### Task 5: Demo, docs, real run

**Files:** Create `core/tests/demo-ask.sh`. Modify `core/README.md`, `docs/09-build-plan.md`, the crate comment in `planner/src/lib.rs`.

- [ ] **Step 1:** `demo-ask.sh`, modelled on `tests/demo.sh`: temp `HOME` with three PDFs and one text file, `modify` and `read` grants, `ask "move the PDFs in this folder into Documents"` approved through `script`, then `undo`, failing unless the tree is as before. It needs a running Ollama and says so if there is none. It moves the model store nowhere and downloads nothing (keep the real `HOME` for Ollama; only the server is already running).
- [ ] **Step 2:** README: under Asking, the five actions, the approval, undo (removing an added worktree needs a `destructive` grant), where new worktrees go; crate table and intro no longer say the planner only reads.
- [ ] **Step 3:** docs/09 B2 row: `3 AI planner and local model (done)`.
- [ ] **Step 4:** Full check, then `bash tests/demo-ask.sh` with `OLLAMA_NO_CLOUD=1 ~/ollama/bin/ollama serve` running. Record the output and time. If the model proposes the wrong moves, report it; do not tune until it passes without saying so.
- [ ] **Step 5:** Commit `docs(core): actions, demo and build plan`.

## Not in this part

Editing files, running commands, `worktree remove`, chat history, cloud models, a rerun of the spike.
