# Core 2a: Snapshot and Report Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `mosaic snapshot save`, `snapshot list` and `plan restore` report where a Git project stands compared with a saved snapshot, changing nothing in the project.

**Architecture:** A new `mosaic-workspace` crate captures state (using the executor's hardened git runner), stores it in a `snapshots` table in the ledger database file, and compares it with a fresh capture. The CLI prints the result. No new tool calls; those are part 2b.

**Tech Stack:** Rust 2021, `rusqlite` (bundled), `serde`, `serde_json`, `sha2`, `thiserror`, `clap`, `tempfile`.

**Spec:** `docs/superpowers/specs/2026-12-22-core-2-workspace-engine-design.md`

## Global Constraints

- Linux only. Work in the WSL clone `~/mosaic`, branch `core-2a-snapshot` from GitHub's `main`. Never under `/mnt/c`.
- Run cargo from PowerShell: `wsl -d Ubuntu -- bash -lc 'cd ~/mosaic/core && cargo test'`. Do not put `$` inside such a command: an outer shell expands it early. Put anything with variables in a script file.
- No new external dependencies.
- Nothing in this part writes to a project: git runs only through the hardened runner, with read commands.
- Never store file content, command-line arguments or environment. Never follow symlinks or open non-regular files when hashing.
- Every name, path and branch is passed through `mosaic_broker::escape` before printing.
- Gate per task: `cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test`.
- One commit per task, ending `Co-Authored-By: Claude Sonnet 5.6 <noreply@anthropic.com>`. No push without asking.

## Review Focus

1. A linked worktree inside the main folder and not ignored: not recorded as an untracked edit, does not block a switch. (Task 2 test, Task 4 test)
2. Something else now sits where a deleted worktree was: "cannot", never offered. (Task 5 test)
3. A file marked assume-unchanged: no switch offered, since git hides its edits. (Task 4 test)
4. A repository with no commits: refused at save with a plain message. (Task 2 test)
5. Branch or file names with control characters: printed escaped, cannot forge a report line. (Task 6 test)

## Files

| File | Job |
|---|---|
| `core/crates/executor/src/git.rs` | hardened git runner, moved out of `worktree.rs` |
| `core/crates/workspace/src/lib.rs` | model types and errors |
| `core/crates/workspace/src/store.rs` | `snapshots` table |
| `core/crates/workspace/src/capture.rs` | worktrees, branches, uncommitted files |
| `core/crates/workspace/src/programs.rs` | processes by working folder |
| `core/crates/workspace/src/compare.rs` | the report |
| `core/crates/workspace/tests/common/mod.rs` | temp repository helper |
| `core/crates/cli/src/snapshot.rs` | the three commands and report printing |

---

### Task 1: Branch, git runner, model and storage

**Files:** Create `executor/src/git.rs`, `workspace/Cargo.toml`, `workspace/src/{lib,store}.rs`, `workspace/tests/store.rs`. Modify `executor/src/{lib,worktree}.rs`.

**Interfaces (Produces):**
```rust
// mosaic_executor::git
pub fn run(dir: &Path, args: &[&OsStr]) -> Result<Vec<u8>, ExecError>;

// mosaic_workspace  (all derive Clone, Debug, PartialEq, Eq, Serialize, Deserialize)
pub struct Snapshot { pub version: u32, pub project: OsString, pub worktrees: Vec<Worktree> } // main first
pub struct Worktree { pub path: OsString, pub state: Option<State> }                          // None: not checked
pub struct State { pub head: Head, pub commit: String, pub files: Vec<DirtyFile>, pub hidden: bool, pub programs: Vec<Program> }
pub enum Head { Branch(OsString), Detached }
pub struct DirtyFile { pub path: OsString, pub status: String, pub sha256: Option<String> }
pub struct Program { pub name: OsString, pub folder: OsString }
pub enum Error { Git(ExecError), Denied(Denied), Db(rusqlite::Error), Json(serde_json::Error), Refused(String), Io(PathBuf, io::Error), Version(u32) }

pub struct SnapId(u64);                      // Display "S-0001", FromStr, Copy
pub struct Stored { pub id: SnapId, pub name: String, pub time: i64, pub snapshot: Snapshot }
impl Store {
    pub fn open(db: &Path) -> Result<Store, Error>;
    pub fn save(&self, name: &str, time: i64, s: &Snapshot) -> Result<SnapId, Error>;
    pub fn list(&self) -> Result<Vec<Stored>, Error>;
    pub fn get(&self, id: SnapId) -> Result<Option<Stored>, Error>;
}
```
Paths and branch names are `OsString` so non-UTF-8 bytes survive serde.

- [ ] **Step 1: Branch and bring the documents over.** In `~/mosaic`: `git fetch origin refs/remotes/origin/main`, `git switch -c core-2a-snapshot FETCH_HEAD`, copy the spec and this plan from `/mnt/c/Users/hrish/OneDrive/Desktop/mosaic/docs/superpowers/` to the same places, commit `docs(core): slice 2 design and 2a plan`.
- [ ] **Step 2: Move the runner.** `git()` from `worktree.rs` becomes `git::run`, unchanged; add `pub mod git;`. Run `cargo test`: all 139 slice 1 tests pass.
- [ ] **Step 3: Failing test** `tests/store.rs`:
```rust
#[test]
fn round_trips_non_utf8_and_numbers_ids() {
    // snapshot with a worktree path and a branch of OsString::from_vec(vec![b'/', 0xff])
    let a = store.save("one", 10, &snap).unwrap();
    let b = store.save("one", 11, &snap).unwrap();
    assert_eq!((a.to_string(), b.to_string()), ("S-0001".into(), "S-0002".into()));
    assert_eq!(store.get(a).unwrap().unwrap().snapshot, snap);
    assert_eq!(store.list().unwrap().len(), 2);
    assert!("S-x".parse::<SnapId>().is_err());
}
#[test]
fn unknown_version_is_an_error() { /* save with version 2; get returns Err(Error::Version(2)) */ }
```
- [ ] **Step 4: Run** `cargo test -p mosaic-workspace`. Expected: fails to compile.
- [ ] **Step 5: Implement.** Table `snapshots(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, time INTEGER, data TEXT)`; `busy_timeout` 5 s. Run tests: pass.
- [ ] **Step 6: Commit** `feat(core): workspace snapshot model and storage`.

### Task 2: Capture worktrees and uncommitted files

**Files:** Create `workspace/src/capture.rs`, `tests/common/mod.rs`, `tests/capture.rs`.

**Interfaces:**
- Consumes: `git::run`, `Grants::check(Class::Read, path)`, Task 1 types.
- Produces:
```rust
pub fn capture(grants: &Grants, dir: &Path) -> Result<Snapshot, Error>;   // programs left empty until Task 3
pub(crate) struct Record { pub path: PathBuf, pub head: Head, pub commit: String, pub locked: bool }
pub(crate) fn records(repo: &Path) -> Result<Vec<Record>, Error>;         // `worktree list --porcelain -z`
pub(crate) fn state(path: &Path, others: &[PathBuf]) -> Result<State, Error>; // others: every worktree path
// tests/common
pub struct Repo { pub tmp: TempDir, pub dir: PathBuf }   // `main` branch, one commit, `.gitignore` with `.env`
impl Repo { pub fn new() -> Repo; pub fn git(&self, at: &Path, args: &[&str]); pub fn grants(&self) -> Grants; // read on tmp
            pub fn add_worktree(&self, name: &str, branch: &str) -> PathBuf; pub fn write(&self, rel: &str, text: &str); }
```

- [ ] **Step 1: Failing tests** `tests/capture.rs`, each a real repository:

| Test | Setup | Asserts |
|---|---|---|
| `records_main_first_from_a_linked_worktree` | add `../w` on `f`, capture from `w` | `project == dir`; paths `[dir, w]`; heads `main`, `f` |
| `records_dirty_and_untracked_not_ignored` | edit tracked, new file, write `.env` | files are exactly the two; each sha256 equals the content's; serialized snapshot does not contain the `.env` text |
| `symlink_is_hashed_as_its_target` | untracked link to a file outside | sha256 is of the target path bytes |
| `detached_and_hidden` | `switch --detach`; `update-index --assume-unchanged` | `head == Detached`; `hidden == true` |
| `nested_worktree_is_not_an_edit` | `add_worktree` inside `dir`, not ignored | main `files` is empty |
| `outside_grant_worktree_is_named_only` | grant only `dir`, worktree beside it | its `state == None` |
| `refuses` | plain folder; `dir` outside grants; repo with no commits; bare; `--separate-git-dir`; submodule | all `Err`; the no-commit message contains `no commits` |

- [ ] **Step 2: Run** `cargo test -p mosaic-workspace --test capture`. Expected: fails.
- [ ] **Step 3: Implement.** Order: grant-check `dir`, then run git in it. The main worktree is the first record; accept it only if `join(".git").is_dir()` (rejects bare, submodule, separate git dir), then grant-check it. Status: `status --porcelain -z --untracked-files=all --no-renames`, dropping entries that are another worktree's folder. `hidden`: the `ls-files -v -z` test already in `worktree.rs::remove`. A record with no folder is not recorded. A linked worktree whose state cannot be read gets `None`.
- [ ] **Step 4: Run tests.** Expected: pass.
- [ ] **Step 5: Commit** `feat(core): capture project state`.

### Task 3: Programs by working folder

**Files:** Create `workspace/src/programs.rs` (unit tests inside). Modify `capture.rs`.

**Interfaces (Produces):**
```rust
/// Current user's processes whose folder is inside one of `roots`, paired with the deepest such root.
/// `proc` is "/proc" outside tests. `me` and all its parents are left out.
pub(crate) fn programs(proc: &Path, roots: &[PathBuf], me: u32) -> Vec<(PathBuf, Program)>;
```

- [ ] **Step 1: Failing tests** against a fake proc folder (`<pid>/comm`, `<pid>/stat`, `<pid>/cwd` symlink):
```rust
#[test] fn keeps_name_and_folder_only()   // a `cmdline` holding "TOKEN=abc" never appears in the result
#[test] fn skips_self_and_parents()       // me=30, 30->20->10 all inside root: empty
#[test] fn deepest_root_wins()            // root and root/w, cwd root/w/src -> paired with root/w
#[test] fn outside_and_unreadable_skipped() // cwd elsewhere, or missing: skipped, no error
```
- [ ] **Step 2: Run.** Expected: fails.
- [ ] **Step 3: Implement.** Owner: the uid of `<pid>` equals the uid of `<proc>/<me>`. Parent pid is the second field after the last `)` in `stat`. Result sorted and deduplicated. `capture` fills `State.programs` for checked worktrees with `me = std::process::id()`.
- [ ] **Step 4: Add** to `tests/capture.rs` `finds_a_running_child`: spawn `sleep 30` with cwd in `dir`, capture, a program named `sleep` is listed; kill the child. Run all: pass.
- [ ] **Step 5: Commit** `feat(core): record running programs by folder`.

### Task 4: Report for worktrees that are present

**Files:** Create `workspace/src/compare.rs`, `tests/compare.rs`.

**Interfaces (Produces):**
```rust
pub fn compare(grants: &Grants, saved: &Snapshot) -> Result<Report, Error>;
pub struct Report { pub project_missing: bool, pub worktrees: Vec<WorktreeReport>, pub added: Vec<PathBuf> }
pub struct WorktreeReport { pub path: PathBuf, pub verdict: Verdict, pub edits: Vec<(PathBuf, Edit)>, pub programs: Vec<(Program, bool)> } // true: running
pub enum Verdict {
    Unchanged,
    Switch { branch: String, commit: String, saved_commit: String, from_branch: String, from_commit: String },
    Attach { branch: String, commit: String, saved_commit: String },   // Task 5
    Cannot(Cannot),
    NotChecked(String),
}
pub enum Cannot {
    Uncommitted, Hidden, NowDetached, WasDetached, NonUtf8Branch,
    Moved { saved: String, now: String },
    BranchGone { saved: String }, BranchInUse { at: PathBuf, saved: String },
    ParentGone, Occupied, RecordHoldsWork(&'static str),             // Task 5
}
pub enum Edit { Kept, Changed, Committed, Gone, NotCompared }
```

- [ ] **Step 1: Failing tests**, one per spec table row. Each does `capture`, disturbs, `compare`, and matches the verdict.

| Test | Disturb | Verdict |
|---|---|---|
| `unchanged` | nothing | `Unchanged` |
| `other_branch_clean_switches` | `switch -c f` | `Switch`, branch `main`, from `f`, commits equal `rev-parse` |
| `other_branch_dirty` / `_untracked` | switch and edit / add a file | `Cannot(Uncommitted)` |
| `other_branch_hidden` | switch, assume-unchanged | `Cannot(Hidden)` |
| `now_detached` | `switch --detach` | `Cannot(NowDetached)` |
| `was_detached` | saved detached, then `switch -c g` | `Cannot(WasDetached)` |
| `same_branch_moved` | commit | `Cannot(Moved{..})` with both commits |
| `saved_branch_deleted` / `_in_use` | delete `main` / check it out in another worktree | `BranchGone` / `BranchInUse` |
| `nested_worktree_does_not_block_switch` | worktree inside `dir`, switch main | `Switch` |
| `edits` | saved edits; then keep one, change one, commit one, restore one | `Kept`, `Changed`, `Committed`, `Gone` |
| `programs` | saved `sleep`, then kill it | `false`; `true` while alive |
| `added_worktree_listed` | add after capture | in `added` |
| `not_checked` | compare with narrower grants | `NotChecked` |

- [ ] **Step 2: Run** `--test compare`. Expected: fails.
- [ ] **Step 3: Implement.** Current state comes from the same `records` and `state` as capture; branches from one `for-each-ref --format=%(objectname) %(refname) refs/heads`. Same head and commit is `Unchanged` (also when both are detached). Otherwise check detached-was, detached-now, same branch, then the switch conditions in the order uncommitted, hidden, gone, in use. `edits`: in the current dirty list with equal hash is `Kept`, different `Changed`; not in the list and on-disk hash equals saved is `Committed`, else `Gone`; a saved or current hash that could not be taken (other than a deleted file) is `NotCompared`.
- [ ] **Step 4: Run tests.** Expected: pass.
- [ ] **Step 5: Commit** `feat(core): report changes since a snapshot`.

### Task 5: Report for missing worktrees

**Files:** Modify `workspace/src/compare.rs`, `tests/compare.rs`.

**Interfaces:** Consumes `records`; produces the `Attach` verdict and the last three `Cannot` variants, `project_missing`.

- [ ] **Step 1: Failing tests.** Saved: worktree `../w` on `f`; then delete its folder.

| Test | Also | Verdict |
|---|---|---|
| `missing_attaches` | | `Attach{branch: "f", ..}` |
| `missing_attaches_at_new_tip` | commit to `f` from elsewhere with `branch -f` | `commit != saved_commit` |
| `missing_record_cleared` | `worktree prune` | `Attach` |
| `missing_branch_gone` / `_in_use` | | `BranchGone` / `BranchInUse` |
| `missing_was_detached` | | `WasDetached` |
| `parent_gone` | worktree in a subfolder, remove the subfolder | `ParentGone` |
| `occupied` | create a plain folder, or a dangling symlink, at the path | `Occupied` |
| `record_locked` | `worktree lock` before deleting | `RecordHoldsWork("locked")` |
| `record_other_branch` | `switch` in `w` before deleting | `RecordHoldsWork("another branch")` |
| `record_staged` | `git add` in `w` before deleting | `RecordHoldsWork("staged changes")` |
| `record_midway` | write `MERGE_HEAD` in the record folder | `RecordHoldsWork("unfinished operation")` |
| `project_gone` | remove `dir` | `project_missing`, no `Attach` anywhere |

- [ ] **Step 2: Run.** Expected: fails.
- [ ] **Step 3: Implement.** The record folder is the `.git/worktrees/*` whose `gitdir` file names `<path>/.git`. Unfinished: any of `MERGE_HEAD`, `CHERRY_PICK_HEAD`, `REVERT_HEAD`, `BISECT_LOG`, `rebase-merge`, `rebase-apply`, `sequencer`. Staged: `--git-dir=<record> diff --cached --name-only HEAD` prints anything. If the record cannot be read, `NotChecked`. A missing path still needs a `read` grant on its parent.
- [ ] **Step 4: Run tests.** Expected: pass.
- [ ] **Step 5: Commit** `feat(core): report what a missing worktree can get back`.

### Task 6: Commands, demo and docs

**Files:** Create `cli/src/snapshot.rs`, `cli/tests/snapshot.rs`, `core/tests/demo-workspace.sh`. Modify `cli/src/main.rs`, `cli/Cargo.toml`, `core/README.md`, the CI workflow (run the new demo).

**Interfaces:** Consumes `capture`, `compare`, `Store`, and `main.rs`'s `load_grants`, `open_ledger`, `say!`, `show`.

Commands: `snapshot save DIR [--name NAME]`, `snapshot list`, `plan restore S-0001`. `Job` gains `Restore { id: SnapId }`; `apply restore` fails with `restore can only be planned for now`.

- [ ] **Step 1: Failing tests** in `cli/tests/snapshot.rs`, following the existing CLI tests' temp HOME:

| Test | Asserts |
|---|---|
| `save_list_plan` | prints `saved S-0001`; `list` shows id, name, project; after `switch -c f`, `plan restore` shows `can rebuild: switch f -> main`, `Nothing was changed.`, and `unsaved text inside programs is never captured`; `HEAD` still `f` |
| `default_name_is_a_utc_time` | name matches `YYYY-MM-DD HH:MM UTC` |
| `hostile_names_are_escaped` | untracked file named with a newline: no output line starts with its second half |
| `unknown_id` / `no_grants` | non-zero exit; `no_grants` creates no database |
| `apply_restore_refused` | non-zero with the message above |

- [ ] **Step 2: Run** `cargo test -p mosaic-cli`. Expected: new tests fail.
- [ ] **Step 3: Implement.** `save` needs the ledger lock as `apply` does; `list` and `plan restore` do not create a database. Report sections per worktree: verdict line (`unchanged`, `can rebuild: …`, `cannot: …` with the reason in words, `not checked: …`), edits, programs; then `new since the snapshot`, then the fixed line above. The UTC date needs no crate (civil-from-days, about 10 lines, with a unit test for epoch 0 and a leap day).
- [ ] **Step 4: Demo and README.** `demo-workspace.sh`: temp HOME and repo, save, switch branch, delete a worktree, `plan restore`, fail unless both rebuild lines appear and `git status` is as before. README: the commands, that nothing is rebuilt yet, that recorded programs are name and folder only.
- [ ] **Step 5: Run** the full gate and `bash tests/demo.sh && bash tests/demo-workspace.sh`. Expected: all pass.
- [ ] **Step 6: Commit** `feat(cli): snapshot save, list and restore report`.
