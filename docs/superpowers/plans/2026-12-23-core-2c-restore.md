# Core 2c: Restore Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `mosaic apply restore S-0001` rebuilds what the report says it can, after approval, and `mosaic undo --group N` reverses it without losing work.

**Architecture:** `workspace` turns a `Report` into ordered `ToolCall`s; the CLI feeds them to the existing `Broker::plan` and `Executor::run_plan`. No new tool. Worktree removal gains the same "would this discard work?" check that attach already runs on leftover records.

**Tech Stack:** Rust workspace in `core/`, git 2.53. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-22-core-2-workspace-engine-design.md`

## Global Constraints
- Work in WSL `~/mosaic`, branch `core-2c-restore` from `main` (fe3f2d7, PR 21). Never under `/mnt/c`. No push without asking.
- Cargo: `wsl -d Ubuntu -- bash -lc 'source ~/.cargo/env; cd ~/mosaic/core && cargo test'`.
- Never `--force`, never a blanket `git worktree prune`. No creating, resetting, merging or deleting branches.
- Restore changes nothing without approval or outside the grants. Switches run before adds. The first failed step stops the rest.
- With nothing to rebuild, `apply restore` prints the report and asks nothing.
- Names, paths and branches are escaped before printing.
- Done per task: its tests, `cargo test`, `cargo clippy --all-targets -- -D warnings`, `cargo fmt --check`.
- Commits end with `Co-Authored-By: Claude Sonnet 5.6 <noreply@anthropic.com>`.

## Decisions (check these)
1. **Removal refuses when only that worktree holds something:** a commit no branch, tag or remote holds, private refs, submodule repositories, or an unfinished operation. It applies to every `git.worktree.remove`, which today means undo of add and attach. The person keeps the commit with `git branch <name> <commit>` and undoes again.
2. **One ungranted step refuses the whole restore.** A worktree with `read` but not `modify` fails planning, naming the path; nothing runs. No partial plan the person did not see.
3. **No new report lines.** `apply restore` prints the same report as `plan restore`, then the approval prompt.

## Review Focus
1. A branch tip moves between the prompt and the step: that step is refused, earlier ones stay, the undo hint is printed (Task 2).
2. Anything but `yes`: nothing changes and history stays empty (Task 2).
3. A worktree without `modify`: whole restore refused, nothing changes (Task 2).
4. Restore run a second time: nothing to rebuild, no prompt (Task 2).
5. A commit made detached in a restored worktree, then undo: refused, folder and commit kept (Task 1).

---

### Task 1: removal never discards what only the worktree holds

**Files:** Modify `core/crates/executor/src/{inspect,worktree}.rs`, the spec (the `git.worktree.attach` bullet); Test `core/crates/executor/tests/worktree.rs`

**Interfaces (produces):** `inspect::would_discard(project: &Path, git_dir: &Path) -> Result<Option<&'static str>, ()>`: the "unfinished operation", "submodule repositories", "private refs" and "commits no branch holds" checks, moved out of `record_holds`, which calls it. `Err`: cannot tell.

- [ ] **Step 1: Failing tests**, each: add a worktree through the tool, disturb it, `undo`; assert the refused reason, that the folder exists and that the commit is still readable.
  - `undo_add_refuses_detached_commit`: `git switch --detach`, commit, `git switch <branch>`. Reason contains `commits no branch holds`. Then `git branch keep <id>`; undo now succeeds and `keep` is at `<id>`.
  - `undo_add_refuses_private_ref`: `git update-ref refs/worktree/x HEAD`. Reason contains `private refs`.
  - `undo_attach_refuses_detached_commit`: the first case after `git.worktree.attach`.
- [ ] **Step 2: Run; FAIL** (the folder is removed).
- [ ] **Step 3: Implement.** `worktree::remove` takes the folder from `inspect::git_dir(path)` and, before `worktree remove`, refuses with `removing <path> would discard <what>`; `None` or `Err` refuses with `could not be read`.
- [ ] **Step 4: All tests pass**, existing attach and compare tests unchanged.
- [ ] **Step 5: Commit** `fix(core): never remove a worktree that alone holds commits or refs`

### Task 2: `apply restore`

**Files:**
- Create: `core/crates/workspace/src/steps.rs`, `core/crates/workspace/tests/restore.rs`
- Modify: `core/crates/workspace/{src/lib.rs,Cargo.toml}`, `core/crates/cli/src/{main,snapshot}.rs`
- Test: `core/crates/cli/tests/snapshot.rs`

**Interfaces:**
- Consumes: `compare`, `Report`, `Verdict::{Switch, Attach}`; `Executor::run_plan(&Plan, &mut dyn Approver)`.
- Produces: `pub fn steps(project: &Path, report: &Report) -> Vec<ToolCall>`: every `Switch` in report order, then every `Attach`; `repo` is `project`.
- `snapshot::report(db, &Grants, SnapId) -> Result<(PathBuf, Report), Box<dyn Error>>`: loads, compares, prints heading and report; `plan_restore` uses it and adds its two closing lines.

Dev-dependency `mosaic-ledger` (in-workspace) for `restore.rs`.

- [ ] **Step 1: Failing library tests** (`restore.rs`, with `common::Repo`)
  - `steps_put_switches_before_adds`: main off its branch and a linked folder deleted give `[GitSwitch, WorktreeAttach]`, carrying the commits from the report.
  - `round_trip`: save, disturb (switch main, delete the linked folder), run the plan with an approver returning `true`, then `undo_group`. After apply: main on its saved branch, folder back. After undo: branches, commits and main's files equal the disturbed state; the folder is gone. Grants need `modify` and `destructive`.
  - `moved_tip_stops_at_that_step`: the approver commits on the attach branch before returning `true`: the switch is `done`, `failed` is `Some((1, _))`, the folder is absent.
  - `ungranted_worktree_refuses_the_plan`: `modify` on the main worktree only: `Broker::plan` is `Err(PlanError::Denied(1, _))`.
- [ ] **Step 2: Failing CLI tests** (`cli/tests/snapshot.rs`; add a helper that writes `yes` or `no` to stdin)
  - `apply_restore_asks_then_rebuilds`: `no` leaves HEAD as it was and `history` says `no actions recorded`; `yes` prints `1 of 1 change(s) done.` and `Undo with: mosaic undo --group `.
  - `apply_restore_twice_asks_nothing`: the second run prints `nothing to rebuild`, not `Type yes`, and exits 0.
- [ ] **Step 3: Run; FAIL.**
- [ ] **Step 4: Implement.** `apply` handles `Job::Restore` after the lock and second grants load; move the existing run-and-summarise tail into `run_approved(&Executor, &Plan, flags)` shared with organise. Remove `PLAN_ONLY` from apply and the "plan only, for now" help text.
- [ ] **Step 5: Tests pass.**
- [ ] **Step 6: Commit** `feat(core): mosaic apply restore`

### Task 3: demo and docs

**Files:** Modify `core/tests/demo-workspace.sh`, `core/README.md`, `docs/09-build-plan.md`

**Interfaces:** Consumes Task 2's CLI output lines.

- [ ] **Step 1: Extend the demo** after the plan checks: grant `modify` and `destructive` on `$HOME`; `echo yes | mosaic apply restore S-0001`; assert main is on `main` and `$side` exists; `mosaic undo --group N` with N read from the hint; assert `git status --porcelain --branch` and `git for-each-ref` match `$tmp/before` and `$side` is gone (git's record of it does not come back). Print `demo OK: restored, then undone`.
- [ ] **Step 2: Run** `bash tests/demo-workspace.sh`: exit 0.
- [ ] **Step 3: README:** `apply restore` in the command list; replace "**Nothing is rebuilt yet:** `apply restore` is refused" with what it does, the grants it needs (`modify`; `destructive` to undo an added worktree) and decision 1's refusal. Crate table: `workspace` also plans the restore steps.
- [ ] **Step 4: docs/09:** in the B2 row, slice 2 is marked `(done)` like slice 1.
- [ ] **Step 5: Commit** `docs(core): slice 2c restore demo and notes`

## After the tasks
Final whole-branch review (Sonnet), then ask the user before pushing or opening a PR.
