# Track B, slice 2: the workspace engine (design)

Status: approved by the user, 2026-12-22.

## Intent
Come back to a project days later, see where it stands compared with when you left, get the safe parts back, and be told plainly what cannot come back. Headless, on the slice 1 core: no shell, windows, model or daemon.

Done when, in a test repository, a developer can save a snapshot, then change branch, delete a worktree folder, edit and stop things, run restore, read the report, approve the rebuild, and undo it.

## Goals
- `snapshot save` records where a project stands. Read-only.
- A report compares the snapshot with now: unchanged, can be rebuilt, cannot return (with the reason), new since the snapshot.
- After approval, restore recreates missing worktrees and switches worktrees back to their saved branch, as separate typed actions, each in history and each undoable.

## Non-goals
- Saving or restoring file contents. Restarting programs. Windows, editors, browser tabs.
- Several repositories in one snapshot. Cloning a missing project.
- Creating, resetting, merging or deleting branches. Removing worktrees the snapshot does not know.
- Deleting or pruning old snapshots. Recording "saved a snapshot" or the cannot-return list in action history.

Failure even if it works:
- Restore loses or overwrites anything on disk, including ignored files such as `.env`.
- The report says something is back, or unchanged, when it was not checked.
- A secret (file content, command-line argument, environment) ends up in the database.
- Restore changes anything without approval, or outside the grants.

## Approaches
**What restore does**
- A. Report only. Changes nothing; smallest, but restores nothing.
- **B. Report, then rebuild the safe parts (chosen by the user).**
- C. Also save uncommitted contents and put them back. Recovers most, risks overwriting newer work and storing secrets.

**How changes are made**
- **Separate typed steps through the broker (chosen by the user).** Exact approval, clear partial failure, per-step or group undo. Needs two new tools.
- One `workspace.restore` action. Less plumbing, but a vague approval and all-or-nothing undo.

## Constraints
Slice 1 rules all hold (`2026-12-21-core-1-trust-core-design.md`). Linux only; work in the WSL clone. CLAUDE.md. No new dependencies: `rusqlite`, `serde`, `serde_json`, `sha2`, `clap`, `tempfile` and `thiserror` are already in the workspace.

## Design

### A project
A folder inside a Git work tree. It is resolved to the repository's **main** worktree (first entry of `git worktree list`), so saving from a linked worktree snapshots the same project. A folder that is not in a repository is refused. So are bare repositories, submodules and `--separate-git-dir` layouts: there the first entry is not a work tree.

### What a snapshot records
For the main and each linked worktree:
- path, branch (or "detached"), commit;
- uncommitted and untracked files as git reports them: path, status, and a sha256 of the current content, used only to say later whether that edit is still there. Content is never stored. Symlinks hash the link target and are not followed; anything that is not a file or link gets no hash. Ignored files are not recorded.

For programs: every process of the current user whose working folder is inside a worktree, as program name and folder only. No arguments, no environment. `mosaic` and its parent processes (the shell you typed in) are left out.

Name (default: date and time), project path, time. Id `S-0001`.

### Storage
A `snapshots` table in the ledger database file (docs/08), with a version number in the stored JSON. Same file, so it is already protected from tools and covered by the CLI's folder lock.

### The report
| Saved | Now | Result |
|---|---|---|
| worktree | same branch and commit | unchanged |
| worktree | missing, branch exists and is free | **rebuild: add worktree** |
| worktree | missing, branch deleted, or checked out elsewhere | cannot: says which, and the saved commit |
| worktree | missing, was detached, or parent folder gone | cannot |
| worktree | missing, but Git's leftover record of it is locked, names another branch or detached commit, has staged changes (its index differs from both its HEAD and the last commit that worktree was at), an unfinished merge or rebase, submodule repositories, private refs, or commits no branch holds | cannot: clearing it would discard that |
| worktree | other branch, nothing uncommitted, saved branch exists and is free | **rebuild: switch branch** |
| worktree | other branch, anything uncommitted or untracked | cannot: commit or stash first |
| worktree | other branch, now detached | cannot: switching could strand commits |
| worktree | same branch, different commit | cannot: shows both commits; never reset |
| worktree was detached | anything different | cannot |
| uncommitted edit | same hash | still there |
| uncommitted edit | changed, gone or committed | cannot return: reported as that |
| program | a process with that name runs in that folder | running |
| program | none | cannot: not restarted |
| not in snapshot | extra worktree | listed, left alone |

Every row is judged against the state **now**. A branch that only another step of the same restore would free counts as checked out: it is reported, and running restore again picks it up. No step depends on another.

A missing worktree comes back at its branch's **current** commit; the report says if that differs from the saved one.

A worktree outside the `read` grant is named and marked "not checked". Every report ends with a fixed line: unsaved text inside programs is never captured. If the project folder itself is missing, the report says so and nothing is offered.

### Two new tools
Both class modify, reversible, argument lists only, same hardened git environment as slice 1. New names rather than a version 2 of `git.worktree.add`.

An approval pins what you saw. Each call also carries the commits shown in the prompt (`commit`: the target branch's tip; for a switch also `from_branch` and `from_commit`). If any differs at run time, the step is refused.

- `git.switch { repo, path, branch, commit, from_branch, from_commit }`: switch the worktree at `path` to an existing branch with `git switch --no-overwrite-ignore` (git overwrites ignored files by default). Refuses if anything is uncommitted or untracked, if files are marked assume-unchanged or skip-worktree, or if the worktree is detached. Ledger: before and after hold branch and commit. Undo switches back, only while the worktree is clean and still on the recorded branch and commit.
- `git.worktree.attach { repo, path, branch, commit }`: add a worktree for an existing branch. If `path` is still registered but its folder is gone, clear that one registration first (`git worktree remove`), never a blanket prune or `--force`; the prompt says so. It re-checks the leftover-record row of the table before clearing. Undo is the slice 1 worktree removal (clean, at the recorded commit, needs a `destructive` grant); the branch stays. Removal, here and for add, refuses when only that worktree holds something: an unfinished operation, submodule repositories, private refs, or commits no branch, tag or remote holds. If the add succeeds and reading the commit fails, the entry still records path and branch.

Slice 1's "never remove the main worktree" check also excludes the first porcelain entry, not only `repo` (deferred item: comparing with `repo` is weak when `repo` is a linked worktree).

### CLI
    mosaic snapshot save DIR [--name NAME]
    mosaic snapshot list
    mosaic plan restore S-0001     # report and steps; changes nothing
    mosaic apply restore S-0001    # report, then approval, then the steps

Restore is planned fresh each time. With nothing to rebuild it prints the report and asks nothing. Switches run before adds. The first failed step stops the rest, as in slice 1. `mosaic undo --group N` reverses the whole restore. Names, paths and branches are escaped before printing.

### Grants
Saving and reporting need `read` on each worktree and on the repository. Steps need `modify`. Undoing an added worktree also needs `destructive`.

## Testing
- Real temporary repositories. The report table above is a test list, one row each.
- Safety: ignored file that the target branch tracks; dirty, untracked, assume-unchanged; symlink and FIFO among uncommitted files; hostile branch and file names; secret in a process argument never reaches the database; worktree outside grants; state changed between approval and run.
- Round trip: save, disturb, apply restore, undo group; branches, commits and files are as they were after disturbing (the cleared record of a deleted worktree does not come back).
- `tests/demo-workspace.sh`, clippy `-D warnings`, `cargo fmt --check`, existing CI job.

## Parts (one plan, branch and PR each)
| Part | Builds | Done when |
|---|---|---|
| 2a Snapshot and report | `workspace` crate (capture, storage, compare), `snapshot save/list`, `plan restore` | the report table passes; nothing on disk changes |
| 2b Two tools | contracts, broker, executor and undo for `git.switch` and `git.worktree.attach`; main-worktree fix | safety tests and undo pass for both |
| 2c Restore | steps from the report, `apply restore`, group undo, demo, README, docs/09 | the round trip and demo pass |

2a is useful on its own. 2c needs both.

## Left to the builder
Crate-internal names, table columns, report wording, CLI flag spelling.

## Calls I made (check these)
- One snapshot covers one repository and its worktrees.
- Untracked files block a branch switch, not only edits.
- A deleted branch is reported with its commit, not recreated.
- Programs are recorded by name and folder only.
- Snapshots are not written to action history, and there is no delete command yet.
- Snapshots share the ledger's database file.
- Other deferred slice 1 items stay deferred.
