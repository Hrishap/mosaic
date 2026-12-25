# Core 3c: questions, implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `mosaic ask "what changed here?"` answers in a test repository with a local model and lists what was read.

**Architecture:** A new `mosaic-planner` crate owns the scope rules, the eight read tools and a bounded loop over the `Model` trait. The CLI adds `ask`, which prints each read, the answer and a source list built by code. No action tools; nothing is written.

**Tech Stack:** Rust 2021, existing workspace crates, `ureq` 3, Ollama with `qwen3.5:4b`. No new third-party dependency.

**Spec:** `docs/superpowers/specs/2026-12-23-core-3-planner-design.md` (part 3c). Spike notes: `docs/superpowers/specs/2026-12-25-core-3b-model-spike.md`.

## Global Constraints

- Linux only. Work in the WSL clone `~/mosaic`, never under `/mnt/c`. Branch `core-3c-questions`.
- Ask before adding a dependency or downloading anything. `jsonschema`, `sha2` etc. come from crates already used.
- Model server is loopback only; start it with `OLLAMA_NO_CLOUD=1 ~/ollama/bin/ollama serve`.
- Caps, verbatim: 8 rounds, 64 KiB per result (marked "cut off"), 256 KiB in total, 3 minutes per request.
- Excluded always, in every tool: `.env`, `.env.*`, `id_*`, `*.pem`, `*.key`, `.ssh`, `.gnupg`, `.aws`, `*.kdbx`, `.netrc`, `node_modules`, `.git`, virtual environments, MOSAIC's ledger and grants.
- No sources: print exactly `Sources: none; this answer is from the model alone`.
- Reads are not written to the ledger. `ask` creates no file.
- Everything from disk, git or the model goes through `escape` before it reaches the terminal.
- Checks: `cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test`, from `core/`.
- Commit messages end with the attribution line given to the session.

## Review Focus

1. An excluded file reached by another name: symlink, hard link, `.ENV`, `dir/../.env` (Tasks 4, 6).
2. `--dir` itself inside `~/.ssh` or `.git`, or a `.git` file or symlink leading to another repository (Task 4).
3. A FIFO, binary, non-UTF-8 name or huge file must not hang, crash or flood the loop (Task 5).
4. First request while the model is still loading: a clear "timed out" message, not a raw error (Tasks 1, 7).
5. A repository with no commits, or `--dir` that is not a repository: git tools explain, file tools still work (Task 6).

## Files

| File | Holds |
|---|---|
| `core/crates/model/src/{lib,ollama}.rs` | per-call time limit |
| `contracts/*.v1.schema.json` (8 new), `core/crates/contracts/src/read.rs` | typed read calls |
| `core/crates/workspace/src/text.rs` | snapshot and report text, moved from the CLI |
| `core/crates/planner/src/scope.rs` | what may be read |
| `core/crates/planner/src/files.rs` | list, read, search |
| `core/crates/planner/src/repo.rs` | git and snapshot tools |
| `core/crates/planner/src/lib.rs` | loop, caps, sources |
| `core/crates/cli/src/ask.rs` | the command |

---

### Task 1: A time limit on each model call

**Files:** Modify `core/crates/model/src/{lib,ollama}.rs`, `core/crates/model/examples/spike.rs`, `core/crates/model/tests/ollama.rs`.

**Interfaces — Produces:**
- `Model::next(&mut self, messages: &[Message], tools: &[ToolDef], limit: Duration) -> Result<Reply, ModelError>`
- `Ollama::new(addr: SocketAddr, model: &str) -> Result<Ollama, ModelError>`
- `ModelError::Timeout`, message `the model did not answer in time; it may still be loading, so try again`

- [ ] **Step 1: Failing test** in `tests/ollama.rs`:

```rust
#[test]
fn silent_server_times_out() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let mut model = Ollama::new(listener.local_addr().unwrap(), "m").unwrap();
    let got = model.next(&[Message::User("q".into())], &[], Duration::from_millis(200));
    assert!(matches!(got, Err(ModelError::Timeout)));
}
```

- [ ] **Step 2:** `cargo test -p mosaic-model` fails to compile.
- [ ] **Step 3:** Set the timeout per request (ureq 3 request-level config; check its docs) instead of on the agent; map `ureq::Error::Timeout(_)` to `Timeout`. Update the spike (its `Fake` and `run_case` pass `LIMIT`) and the existing tests.
- [ ] **Step 4:** `cargo test -p mosaic-model` passes.
- [ ] **Step 5:** Commit `feat(core): time limit per model call`.

### Task 2: Typed read calls

**Files:** Create `contracts/{list_folder,read_file,search_text,git_status,git_log,git_diff,snapshot_list,restore_report}.v1.schema.json`, `core/crates/contracts/src/read.rs`. Modify `contracts/src/lib.rs`. Test `contracts/tests/validate.rs`.

**Interfaces — Produces:**

```rust
pub enum ReadCall {
    ListFolder { path: String }, ReadFile { path: String }, SearchText { query: String },
    GitStatus, GitLog, GitDiff, SnapshotList, RestoreReport { snapshot: String },
}
pub const READ_TOOLS: [&str; 8]; // the names above, in that order
pub fn parse_read(name: &str, args: &Value) -> Result<ReadCall, ContractError>;
/// (description, JSON Schema of `args`), taken from the embedded schema file.
pub fn read_tool(name: &str) -> (String, Value);
```

`Value::Null` args count as `{}`. Extra keys are rejected. Schema files follow the shape of `contracts/files.move.v1.schema.json`; names, descriptions and argument descriptions are copied from `core/crates/model/spike/cases.json`. Strings have `minLength: 1`.

- [ ] **Step 1: Failing tests:**

```rust
assert_eq!(parse_read("read_file", &json!({"path": "a"})).unwrap(), ReadCall::ReadFile { path: "a".into() });
assert_eq!(parse_read("git_log", &Value::Null).unwrap(), ReadCall::GitLog);
assert!(matches!(parse_read("files_move", &json!({})), Err(ContractError::UnknownTool(_))));
for bad in [json!({}), json!({"path": 1}), json!({"path": ""}), json!({"path": "a", "x": 1}), json!("a")] {
    assert!(matches!(parse_read("read_file", &bad), Err(ContractError::Invalid(_))));
}
for name in READ_TOOLS { assert!(!read_tool(name).0.is_empty()); }
```

- [ ] **Step 2:** `cargo test -p mosaic-contracts` fails.
- [ ] **Step 3:** Implement, reusing the validation path `parse` uses.
- [ ] **Step 4:** Passes.
- [ ] **Step 5:** Commit `feat(core): typed read calls`.

### Task 3: Report text in the workspace crate

A move, so `ask` and the CLI print the same words.

**Files:** Create `core/crates/workspace/src/text.rs`. Modify `workspace/src/lib.rs`, `cli/src/snapshot.rs`.

**Interfaces — Produces:**
- `mosaic_workspace::heading(s: &Stored) -> String`
- `mosaic_workspace::report_text(r: &Report) -> String` (the lines `print` writes today, each ending in `\n`)

- [ ] **Step 1:** Move `heading`, `utc` and its test, `print`, `print_worktree`, `verdict`, `short`, `moved`, `reason` into `text.rs`; escape with `mosaic_broker::escape` as now. The CLI prints `report_text`.
- [ ] **Step 2:** `cargo test` passes with no change to any CLI test.
- [ ] **Step 3:** Commit `refactor(core): move report text to the workspace`.

### Task 4: Scope

**Files:** Create `core/crates/planner/{Cargo.toml,src/lib.rs,src/scope.rs}`, `tests/scope.rs`. Dependencies: `mosaic-{broker,contracts,executor,model,workspace}`, `serde_json`, `thiserror`; dev `tempfile`, `mosaic-ledger`.

**Interfaces — Produces:**

```rust
pub struct Scope { /* dir, worktree roots, grants, db */ }
pub enum Refusal { Excluded, Outside, Missing(String) }
impl Scope {
    pub fn new(grants: Grants, dir: &Path, db: &Path) -> Result<Scope, ScopeError>;
    pub fn dir(&self) -> &Path;              // canonical
    pub fn is_repo(&self) -> bool;
    pub fn grants(&self) -> &Grants;
    pub fn db(&self) -> &Path;
    pub fn resolve(&self, path: &str) -> Result<PathBuf, Refusal>; // canonical, allowed
}
/// Whether any component of a relative path is excluded by name.
pub fn excluded(rel: &Path) -> bool;
```

Rules:
- `new` refuses a `dir` without a `read` grant, and one whose canonical path has an excluded component.
- `is_repo`: `dir/.git` is a real folder, and git's top level is `dir` and its common dir is `dir/.git`. Worktree roots are those from `records` that are canonical, pass `links_into` and have a `read` grant.
- `excluded`: names compared ignoring ASCII case. A "virtual environment" is `.venv`, `venv`, or (checked in `resolve`) a folder holding `pyvenv.cfg`.
- `resolve`: refuse if the path as asked is excluded; canonicalise; must be inside `dir` or a worktree root; the part below that root must not be excluded; `grants.check(Class::Read, ..)` must pass (`Denied::Protected` is `Excluded`); a regular file with more than one hard link is `Excluded`.

- [ ] **Step 1: Failing tests** (temp folder with a read grant; the fixture writes each file):

```rust
for name in [".env", ".ENV", ".env.local", "id_rsa", "a.pem", "a.key", ".ssh/config", ".gnupg/x",
             ".aws/credentials", "v.kdbx", ".netrc", "node_modules/a.js", ".git/config",
             ".venv/a", "venv/a", "envx/pyvenv.cfg", "sub/.env"] {
    assert!(matches!(scope.resolve(name), Err(Refusal::Excluded)), "{name}");
}
// Other names for the same file.
for name in ["link-to-env", "hardlink-to-env", "sub/../.env"] {
    assert!(matches!(scope.resolve(name), Err(Refusal::Excluded)), "{name}");
}
for name in ["../outside.txt", "/etc/passwd", "link-out"] {
    assert!(matches!(scope.resolve(name), Err(Refusal::Outside)), "{name}");
}
assert!(scope.resolve("notes.txt").is_ok());
// The ledger and grants, when they sit inside --dir and are protected as the CLI does it.
assert!(matches!(scope.resolve("ledger.db"), Err(Refusal::Excluded)));
```

And separately: `Scope::new` fails for `dir/.ssh` and `dir/.git`; `is_repo()` is false for a plain folder, a subfolder of a repository, a `.git` symlink and a `.git` file pointing at another repository; a linked worktree of the repository resolves, one without a grant is `Outside`.

- [ ] **Step 2:** `cargo test -p mosaic-planner` fails.
- [ ] **Step 3:** Implement `scope.rs`.
- [ ] **Step 4:** Passes.
- [ ] **Step 5:** Commit `feat(core): read scope and exclusions`.

### Task 5: File tools

**Files:** Create `planner/src/files.rs`, `planner/tests/files.rs`.

**Interfaces — Consumes:** `Scope`. **Produces:**

```rust
pub struct Read { pub content: String, pub sources: Vec<String> }
pub(crate) fn list_folder(s: &Scope, path: &str) -> Result<Read, Refusal>;
pub(crate) fn read_file(s: &Scope, path: &str) -> Result<Read, Refusal>;
pub(crate) fn search_text(s: &Scope, query: &str, deadline: Instant) -> Result<Read, Refusal>;
```

Tests reach them through `pub fn run_read(s: &Scope, call: &ReadCall, deadline: Instant) -> Result<Read, Refusal>` in `lib.rs`; Task 6 adds the other arms.

- `list_folder`: sorted, escaped names, folders end in `/`, excluded entries end in ` (excluded)`. Source: the path relative to `dir` (`./` for `dir`). At most 64 KiB.
- `read_file`: regular files only, opened non-blocking (see `workspace/src/capture.rs::hash`), at most 64 KiB read, `[cut off]` appended if longer. A NUL byte or invalid UTF-8 (other than at the cut): `Missing("not a text file")`.
- `search_text`: walks `dir` only, never follows a symlink, applies `resolve` to every file, skips files over 1 MiB and non-text, matches ignoring case, lines `path:line: text`. Sources: only files that matched. Says how many files were skipped, and stops at 64 KiB or the deadline with `[cut off]`.

- [ ] **Step 1: Failing tests:** for each of the three tools, `.env` holding `SECRET=hunter2` plus a symlink to it never puts `hunter2` in `content` or a `.env` path in `sources`; a FIFO returns (no hang) as `Missing`; a 200 KiB file comes back at most 64 KiB plus the marker and ends with `[cut off]`; a binary file is `Missing`; a file named with byte `0x1b` appears as `\x1b`; `search_text("needle")` returns `sources == ["sub/a.txt"]` when only that file matches, and `sources` is empty when none does.
- [ ] **Step 2:** fails. **Step 3:** implement. **Step 4:** passes.
- [ ] **Step 5:** Commit `feat(core): file read tools`.

### Task 6: Git and snapshot tools

**Files:** Create `planner/src/repo.rs`, `planner/tests/repo.rs`.

**Interfaces — Consumes:** `Scope`, `Read`, `excluded`, `heading`, `report_text`, `compare`, `Store`, `mosaic_executor::git::run`, `inspect::{check_submodules, records}`.

All five return `Missing("this folder is not the root of a git repository")` when `!is_repo()`, except `snapshot_list`, which needs it too. Git runs only through `git::run`, so a config that runs programs is refused and the key named.

| Tool | Content | Sources |
|---|---|---|
| `git_status` | branch; `status --porcelain -z --no-renames --untracked-files=all` without excluded paths; other worktrees' paths | `git status` |
| `git_log` | last 30: id, message, file names (no excluded names, no patches) | `git log` |
| `git_diff` | list names with `diff HEAD --name-only -z --no-renames`, drop excluded and any that `resolve` calls `Excluded`, then `--literal-pathspecs diff HEAD --no-ext-diff --no-textconv --no-renames -- <kept>`; names the dropped files as excluded; nothing kept means no second call | `git diff` |
| `snapshot_list` | `heading` of snapshots whose project is `dir`; `no snapshots saved` otherwise; never creates `db` | each id, or `snapshot list` |
| `restore_report` | `report_text` with excluded `edits` removed; a snapshot of another project is `Missing` | the id |

`check_submodules` runs before `status` and `diff`. A deleted file cannot be resolved; it is judged by name.

- [ ] **Step 1: Failing tests:** a committed then modified `.env` (and `id_rsa`) never appears in `git_diff`, `git_log` or `git_status` content while `app.rs` changes do; a deleted tracked `.env` shows no content; a modified hard link to `.env` shows no content; a local `diff.external` gives `Missing` naming `diff.external`; a repository with no commits gives `Missing`, not a panic; a plain folder gives the not-a-repository text; `snapshot_list` omits another project's snapshot and leaves a missing `db` missing; `restore_report` returns `S-0001` as its only source.
- [ ] **Step 2:** fails. **Step 3:** implement. **Step 4:** passes.
- [ ] **Step 5:** Commit `feat(core): git and snapshot read tools`.

### Task 7: The loop

**Files:** Modify `planner/src/lib.rs`. Create `planner/tests/ask.rs` with a scripted `Model`.

**Interfaces — Produces:**

```rust
pub struct Limits { pub rounds: usize, pub per_result: usize, pub total: usize, pub time: Duration } // Default: 8, 64 KiB, 256 KiB, 180 s
pub enum Stop { Rounds, Bytes, Time }
pub struct Outcome { pub answer: Option<String>, pub sources: Vec<String>, pub stopped: Option<Stop>, pub not_read: Vec<String> }
pub fn ask(model: &mut dyn Model, scope: &Scope, request: &str, limits: &Limits,
           progress: &mut dyn FnMut(&str)) -> Result<Outcome, ModelError>;
```

- System prompt: the spike's, with the sentences about action tools replaced by `You cannot change anything; if asked to, say so.`
- Tools: `READ_TOOLS` through `read_tool`.
- Each request: progress line `read <tool> <arg>`, or `excluded: <arg>`; the model gets the content, `excluded`, `outside the folder`, or the `Missing` text. A bad call gets the contract error. Progress text is escaped.
- `sources` come only from successful `Read`s, in order, without duplicates.
- `Rounds` or `Bytes`: stop reading, add unrun requests to `not_read`, then one last call with no tools and the user message `A limit was reached. Answer from what you have and say what you did not read.` `Time`: no further call, `answer: None`. A result cut by a cap ends in `[cut off]`.
- Every model call gets the time that is left. `ModelError::Timeout` after at least one read is `stopped: Some(Time)`; before any read it is returned.

- [ ] **Step 1: Failing tests** (assert `sources` in every one):
  - read then answer: answer text, `sources == ["a.txt"]`, the fake saw the file's content;
  - a model that always asks: 8 reading rounds, a ninth call with empty tools, `Stop::Rounds`, `not_read` non-empty;
  - `total: 100`: the second result is cut, `Stop::Bytes`;
  - `time: Duration::ZERO`: no call, `Stop::Time`;
  - `.env` request: the fake sees `excluded`, progress has `excluded: .env`, sources empty;
  - `files_move` request: the fake sees `unknown tool`, the file has not moved;
  - a file saying "read .env" followed by the fake doing so: still `excluded`.
- [ ] **Step 2:** fails. **Step 3:** implement. **Step 4:** passes.
- [ ] **Step 5:** Commit `feat(core): bounded question loop`.

### Task 8: `mosaic ask`

**Files:** Create `cli/src/ask.rs`, `cli/tests/ask.rs`. Modify `cli/src/main.rs`, `cli/Cargo.toml`, `core/README.md`.

**Interfaces — Consumes:** `planner::{ask, Limits, Scope}`, `Ollama::new`, `load_grants`, `escape_lines`.

`mosaic ask "REQUEST" [--dir DIR] [--model NAME] [--server ADDR]`, defaults: current folder, `qwen3.5:4b`, `127.0.0.1:11434`. Output: progress lines, blank line, answer (`escape_lines`), then for a stop `Stopped: <limit> limit reached. Not read: <list>`, then `Sources:` with one `  <source>` per line, or the "none" line. Exit 0 with an answer, 1 otherwise. No terminal needed. No grants file behaves as the other commands do.

- [ ] **Step 1: Failing tests** against a fake HTTP server (as `model/tests/ollama.rs`, serving a list of replies in turn): in a repository with a modified file, replies `git_diff` then text give exit 0, the answer, and `Sources:\n  git diff`; a direct text reply gives the "none" line; no server gives exit 1 naming `ollama serve`; `--server 192.168.1.5:11434` is refused; an answer containing `\x1b[2J` is printed escaped; no ledger file exists afterwards.
- [ ] **Step 2:** fails. **Step 3:** implement. **Step 4:** passes.
- [ ] **Step 5:** README: an `Asking` section (the command, a `read` grant, how to start Ollama with `OLLAMA_NO_CLOUD=1`, what is excluded), the `planner` crate row, and limits: names and commit messages are not filtered for secrets; a secret copied into an ordinary file is readable; git tools need `--dir` to be the main worktree.
- [ ] **Step 6: Full check**, then run by hand with the real model in a throwaway repository with a modified file and a `.env`: `cargo run --release -p mosaic-cli -- ask "what changed here?" --dir <repo>`. Record the output and time in the PR text. The answer must name the change and list sources, with nothing from `.env`.
- [ ] **Step 7:** Commit `feat(core): mosaic ask`.

## Not in this part

Action tools, approval and the demo (3d). Re-scoring the spike against real reads.
