# Core 2b: Two Tools Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add `git.switch` and `git.worktree.attach` (contract, broker, executor, undo), fix the main-worktree guard, and close the four report gaps 2b depends on.

**Architecture:** The read-only git checks now private to `workspace` move into a new `executor::inspect` module, so the report and the executor run the same code. The two tools follow the slice 1 pipeline unchanged: typed call, schema, broker canonicalise and prompt, execute, ledger, undo.

**Tech Stack:** Rust workspace in `core/`, git 2.53. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-22-core-2-workspace-engine-design.md`

## Global Constraints
- Work in WSL `~/mosaic`, branch `core-2b-tools` from `main` (9bda4a5, PR 20). Never under `/mnt/c`. No push without asking.
- Cargo: `wsl -d Ubuntu -- bash -lc 'source ~/.cargo/env; cd ~/mosaic/core && cargo test'` (run from PowerShell).
- Both tools: class Modify, reversible, argument lists only, the hardened runner in `executor/src/git.rs`.
- Never `--force`, never a blanket `git worktree prune`. No creating, resetting, merging or deleting branches.
- `git switch` always with `--no-guess --no-overwrite-ignore --no-recurse-submodules`.
- Done per task: its tests, then `cargo test`, `cargo clippy --all-targets -- -D warnings`, `cargo fmt --check`.
- Commits end with `Co-Authored-By: Claude Sonnet 5.6 <noreply@anthropic.com>`.

## Decisions (check these)
1. **Leftover-record "staged changes" check.** `attach` gets no saved commit (the spec's signature has none). So the shared check compares the record's index with HEAD and with the last commit in that worktree's own HEAD log, not the snapshot's commit. It refuses no real work that the old check refused to clear, and the report and the executor cannot disagree. The spec table row is updated.
2. **Switch refuses when the two branches differ in submodules.** The submodules would stay behind, the worktree would read dirty, and undo would refuse.
3. **Switch refuses during an unfinished merge, cherry-pick, etc.,** even with a clean status.
4. **Undo of a switch pins both commits.** If the old branch moved since, undo refuses rather than landing on a different commit.
5. **Attach prompt line is fixed wording:** "git's leftover record of this folder, if any, is cleared first". The broker does not run git.

## Review Focus
1. An ignored `.env` that the target branch tracks: switch refused, file unchanged (Task 4).
2. Branch tip or HEAD moved between approval and run: refused, nothing changed (Tasks 4, 5).
3. A linked worktree nested inside the main one: main can still be switched (Task 4).
4. Switch leaves a formerly ignored folder untracked: undo refused, folder kept (Task 4).
5. Leftover record holding staged changes: attach refused, record intact (Task 5).

---

### Task 1: `executor::inspect`, ORIG_HEAD and the main-worktree guard

**Files:**
- Create: `core/crates/executor/src/inspect.rs`
- Modify: `executor/src/{lib,worktree}.rs`, `workspace/src/{capture,compare}.rs`
- Test: `workspace/tests/compare.rs`, `executor/tests/worktree.rs`

**Interfaces (produces, all `pub` in `mosaic_executor::inspect`):**
- `struct Record { path: PathBuf, branch: Option<OsString>, commit: String, locked: bool }`
- `fn records(repo: &Path) -> Result<Vec<Record>, ExecError>` (main first)
- `fn links_into(path: &Path, project: &Path) -> bool`
- `fn hides_edits(root: &Path) -> Result<bool, ExecError>` (the assume-unchanged / skip-worktree check, now in one place)
- `fn record_holds(project: &Path, left: &Record, branch: &OsStr) -> Result<Option<&'static str>, ()>` (`held` and its helpers, moved)
- `const UNFINISHED: [&str; 9]`

- [ ] **Step 1: Failing tests**
  - `record_holds_orig_head_commit`: in the style of `record_holds_commits_or_refs`, write a commit reachable only from the record's `ORIG_HEAD` (no log entry names it); assert `holds("commits no branch holds")`.
  - `remove_refuses_main_worktree_through_linked_repo`: add worktree `wt`, run `WorktreeRemove { repo: wt, path: main }`; assert `ExecError::Refused` containing `not a linked worktree`, and `main/a.txt` still exists.
- [ ] **Step 2: Run; both FAIL** (the second may fail with git's own message: the assert on our text is the point).
- [ ] **Step 3: Implement.** Move the code, no behaviour change except:
  - `record_holds` also feeds the record's `ORIG_HEAD` (one hex id; regular file only, else `Err`) into the unreachable-commit check.
  - "staged changes" means the index differs from HEAD and from the last `<new>` id in `logs/HEAD`; with no log, from HEAD alone.
  - `worktree::remove`: drop the first raw porcelain entry before canonicalising (keep the `!= repo` filter), use `hides_edits`, and require `links_into(path, main)` before running git in `path`.
- [ ] **Step 4: `cargo test` passes** (all existing compare tests unchanged).
- [ ] **Step 5: Commit** `refactor(core): share git record checks; see ORIG_HEAD; never remove the main worktree`

### Task 2: report gaps (staged delete, held branches)

**Files:** Modify `workspace/src/compare.rs`; Test `workspace/tests/compare.rs`

**Interfaces:** `Verdict` and `Cannot` unchanged; a held branch is `Cannot::BranchInUse { at, saved }`.

- [ ] **Step 1: Failing tests**
  - `staged_delete_then_unstaged_is_gone`: `git rm --cached a`, keep the file, save, `git reset -q`; the `a` entry saved as `D ` reports `Edit::Gone`, not `Kept`.
  - `branch_held_by_rebase_or_bisect_is_in_use`: for each of a stopped rebase (conflict) and a `bisect start` in a linked worktree, both begun on `feat`: a main worktree saved on `feat` and now elsewhere reports `BranchInUse { at: <that worktree> }`; likewise a missing worktree saved on `feat`.
- [ ] **Step 2: Run; FAIL.**
- [ ] **Step 3: Implement.**
  - `edit`: a saved status `D ` is `Kept` only if the current list still has `D ` for that path; otherwise `Committed` if HEAD advanced and no longer holds the path, else `Gone`.
  - Both `holder` lookups also read, in `.git` and each `.git/worktrees/*` (regular files only; path from its `gitdir`): `rebase-merge/head-name`, `rebase-apply/head-name`, `BISECT_START` (short name) and the `refs/heads/` lines of `rebase-merge/update-refs`. Delete the two `shortcut:` comments.
- [ ] **Step 4: Tests pass.**
- [ ] **Step 5: Commit** `fix(core): report unstaged deletes and branches held by rebase or bisect`

### Task 3: submodule `.git` redirect

**Files:** Modify `executor/src/{inspect,worktree}.rs`, `workspace/src/capture.rs`; Test `workspace/tests/capture.rs`

**Interfaces (produces):** `inspect::check_submodules(root: &Path) -> Result<(), ExecError>`. For every mode-160000 index entry (`ls-files -s -z`), recursively: `<root>/<sub>/.git` must be absent, a real directory, or a regular file whose `gitdir:` canonicalises inside `rev-parse --path-format=absolute --git-common-dir` of `root`. Otherwise `Refused("submodule <path> points outside this repository")`. Checked before git runs inside the submodule. A symlinked submodule folder is skipped (git reports a type change and does not enter it).

- [ ] **Step 1: Failing test** `redirected_submodule_is_not_entered`: add a submodule (`-c protocol.file.allow=always`), rewrite `sub/.git` to `gitdir: <other repo>/.git`; capturing the main worktree errs with `points outside this repository`; the same in a linked worktree yields `state: None` for it. A normal submodule still captures.
- [ ] **Step 2: Run; FAIL.**
- [ ] **Step 3: Implement**; call it before `status` in `capture::state` and in `worktree::remove`.
- [ ] **Step 4: Tests pass.**
- [ ] **Step 5: Commit** `fix(core): refuse submodules that point outside the repository`

### Task 4: `git.switch`

**Files:**
- Create: `contracts/git.switch.v1.schema.json`, `executor/src/switch.rs`
- Modify: `contracts/src/lib.rs`, `broker/src/plan.rs`, `executor/src/{lib,undo}.rs`, `cli/src/main.rs` (history description)
- Test: `contracts/tests/validate.rs`, `broker/tests/broker.rs`, `executor/tests/worktree.rs` (reuse its fixture)

**Interfaces (produces):**
- `ToolCall::GitSwitch { repo: PathBuf, path: PathBuf, branch: String, commit: String, from_branch: String, from_commit: String }`, tool name `git.switch`. Schema: all six required, no extras, commits match `^[0-9a-f]{40}([0-9a-f]{24})?$`, branches `minLength` 1.
- `pub(crate) fn switch::run(repo, path, branch, commit, from_branch, from_commit) -> Result<(), ExecError>`
- Ledger: `before = {path, branch: from_branch, commit: from_commit}`, `after = {path, branch, commit}`.

Executor order, each failure `Refused` with nothing changed:
1. Both branch names non-empty, no leading `-`, no NUL (share `add`'s check).
2. `path` is the first record, or another record with `links_into(path, main)`. `main/.git` is a directory.
3. HEAD is `refs/heads/<from_branch>` at `from_commit`; `refs/heads/<branch>` is at `commit`.
4. No `UNFINISHED` file in the worktree's git dir.
5. `check_submodules`; `diff-tree -r -z` between the two commits shows no mode 160000.
6. `status --porcelain -z --untracked-files=all --ignore-submodules=none` lists nothing except `??` entries that are other registered worktrees; an unreadable-directory warning refuses; `hides_edits` is false.
7. `git switch` with the three flags.
8. HEAD is now `branch` at `commit`.

Broker: `repo` as for add; `path` through `wt` (no symlink). Prompt lines: `repo`, `path`, then `from: <from_branch> at <from_commit>`, `to: <branch> at <commit>`, branches escaped.

Undo: the inverse is `GitSwitch` with `branch`/`commit` swapped with `from_branch`/`from_commit`.

- [ ] **Step 1: Failing tests**
  - `switch_contract_round_trip`: `parse(to_json()) == call`; a commit of `"main"` is `Invalid`.
  - `switch_prompt_names_both_commits`: prompt contains both ids and both branch names.
  - `switch_and_undo`: HEAD branch and commit after run equal the target; after `undo` equal the start; `can_undo` true; `before`/`after` as above.
  - `switch_keeps_ignored_file`: ignored `.env` = `secret`, target tracks `.env`: `Refused`, HEAD unchanged, content still `secret`.
  - `switch_refuses`, one case each, HEAD unchanged: modified file; untracked file; assume-unchanged; detached; HEAD moved after approval; target tip moved after approval; `MERGE_HEAD` present; branch checked out elsewhere; branches differ in a submodule; path not a worktree of `repo`.
  - `switch_with_nested_worktree`: succeeds.
  - `undo_switch_refuses_leftover_untracked`: `from` ignores `build/`, target does not: undo reports refused, `build/x` still exists.
  - `undo_switch_refuses_moved_old_branch`: advance `from_branch` after the switch: refused.
- [ ] **Step 2: Run; FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Tests pass.**
- [ ] **Step 5: Commit** `feat(core): git.switch with undo`

### Task 5: `git.worktree.attach`

**Files:**
- Create: `contracts/git.worktree.attach.v1.schema.json`
- Modify: `contracts/src/lib.rs`, `broker/src/plan.rs`, `executor/src/{lib,undo,worktree}.rs`, `cli/src/main.rs`, the spec (table row, decision 1)
- Test: as Task 4

**Interfaces:**
- Consumes: Task 1's `records`, `record_holds`.
- Produces: `ToolCall::WorktreeAttach { repo: PathBuf, path: PathBuf, branch: String, commit: String }`, tool name `git.worktree.attach`; `pub(crate) fn worktree::attach(repo, path, branch, commit) -> Result<(), ExecError>`
- Ledger: `before = {path}`, `after = {path, branch, commit}`. Call args already carry path and branch, so a failed entry names both.

Executor order:
1. Branch name check; `check_repo(repo)`; nothing at `path`.
2. `refs/heads/<branch>` is at `commit`.
3. If a record other than the first has this `path`: `record_holds(main, record, branch)` must be `Ok(None)` (else `Refused("git's record of <path> holds <what>")`, `Err` → could not be read), then `git worktree remove -- <path>`.
4. `git worktree add -- <path> <branch>`.
5. HEAD there is `refs/heads/<branch>` at `commit`; an error says the worktree was created at `path`.

Undo: same inverse as `WorktreeAdd` (`WorktreeRemove` at `after.commit`); the branch stays.

- [ ] **Step 1: Failing tests**
  - `attach_contract_round_trip`; `attach_prompt_says_record_is_cleared` (contains the decision 5 wording and the commit).
  - `attach_existing_branch_and_undo`: folder appears on `branch` at `commit`; undo removes it, branch still exists; undo without a `destructive` grant is refused.
  - `attach_clears_only_its_record`: delete two worktree folders, attach one: the other is still listed by `git worktree list`.
  - `attach_refuses`, each leaving record and branch as they were: staged change in the record; record locked; record on another branch; `ORIG_HEAD`-only commit; tip moved after approval; branch checked out elsewhere; path exists.
  - `attach_with_tag_of_same_name`: HEAD is `refs/heads/<branch>`.
- [ ] **Step 2: Run; FAIL.**
- [ ] **Step 3: Implement; update the spec row to "has staged changes (its index differs from both its HEAD and the last commit that worktree was at)".**
- [ ] **Step 4: Tests pass; both demo scripts in `core/tests` still pass.**
- [ ] **Step 5: Commit** `feat(core): git.worktree.attach with undo`

## After the tasks
Final whole-branch review (Sonnet), then ask the user before pushing or opening a PR. Not in 2b: `apply restore`, demo, README and docs/09 (2c).
