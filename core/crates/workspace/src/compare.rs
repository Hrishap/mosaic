//! Where a project stands now against a snapshot. Reads only.

use crate::capture::{capture, hash, run};
use crate::{DirtyFile, Error, Head, Program, Snapshot, State, Worktree};
use mosaic_broker::grants::Grants;
use mosaic_contracts::Class;
use mosaic_executor::git;
use mosaic_executor::inspect::{links_into, record_holds, records, unfinished, Record};
use std::ffi::{OsStr, OsString};
use std::fs;
use std::io::ErrorKind;
use std::os::unix::ffi::{OsStrExt, OsStringExt};
use std::path::{Path, PathBuf};

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Report {
    pub project_missing: bool,
    pub worktrees: Vec<WorktreeReport>,
    /// Worktrees that are not in the snapshot.
    pub added: Vec<PathBuf>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WorktreeReport {
    pub path: PathBuf,
    pub verdict: Verdict,
    pub edits: Vec<(PathBuf, Edit)>,
    /// `true`: running. Empty when the worktree was not checked.
    pub programs: Vec<(Program, bool)>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Verdict {
    Unchanged,
    Switch {
        branch: String,
        commit: String,
        saved_commit: String,
        from_branch: String,
        from_commit: String,
    },
    Attach {
        branch: String,
        commit: String,
        saved_commit: String,
    },
    Cannot(Cannot),
    NotChecked(String),
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Cannot {
    Uncommitted,
    Hidden,
    NowDetached,
    Unfinished,
    WasDetached,
    NonUtf8Branch,
    Moved { saved: String, now: String },
    BranchGone { saved: String },
    BranchInUse { at: PathBuf, saved: String },
    ParentGone,
    Occupied,
    RecordHoldsWork(&'static str),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Edit {
    Kept,
    Changed,
    Committed,
    Gone,
    NotCompared,
}

const NO_GRANT: &str = "outside the read grant";
const NOT_READ: &str = "could not be read";
pub fn compare(grants: &Grants, saved: &Snapshot) -> Result<Report, Error> {
    let project = Path::new(&saved.project);
    let mut report = Report {
        project_missing: false,
        worktrees: Vec::new(),
        added: Vec::new(),
    };
    let found = fs::symlink_metadata(project);
    if found
        .as_ref()
        .is_err_and(|e| e.kind() == ErrorKind::NotFound)
    {
        report.project_missing = true;
        return Ok(report);
    }
    let unchecked = |why: &str| {
        let all = saved.worktrees.iter();
        all.map(|w| not_checked(w, why)).collect()
    };
    if found.is_ok_and(|m| !m.is_dir()) && grants.check_new(Class::Read, project).is_ok() {
        report.worktrees = unchecked("the project folder is occupied");
        if let Some(main) = report.worktrees.first_mut() {
            *main = gone(&saved.worktrees[0], Verdict::Cannot(Cannot::Occupied));
        }
        return Ok(report);
    }
    if grants.check(Class::Read, project).is_err() {
        report.worktrees = unchecked(NO_GRANT);
        return Ok(report);
    }
    // The same grant and `.git` checks as when saving.
    let now = capture(grants, project)?;
    if now.project != saved.project {
        report.worktrees = unchecked("the folder is no longer this project");
        return Ok(report);
    }
    // Includes worktrees whose folder is gone: git still counts their branch as checked out.
    let records = records(project)?;
    let out = run(
        project,
        &[
            "for-each-ref",
            "--format=%(objectname) %(refname)",
            "refs/heads",
        ],
    )?;
    let tip = |branch: &OsStr| {
        out.split(|b| *b == b'\n').find_map(|l| {
            let at = l.iter().position(|b| *b == b' ')?;
            let name = l[at + 1..].strip_prefix(b"refs/heads/")?;
            (name == branch.as_bytes()).then(|| String::from_utf8_lossy(&l[..at]).into_owned())
        })
    };
    let busy = busy(project);
    let holder = |branch: &OsStr, except: Option<&Path>| holder(&records, &busy, branch, except);
    for w in &saved.worktrees {
        let path = Path::new(&w.path);
        let current = now.worktrees.iter().find(|c| c.path == w.path);
        // The main folder is the project, already known to be there.
        let away = (path != project)
            .then(|| {
                let registered = current.is_some();
                away(grants, project, w, registered, &records, &tip, &holder)
            })
            .flatten();
        if let Some(verdict) = away {
            report.worktrees.push(gone(w, verdict));
            continue;
        }
        let Some(current) = current else {
            report.worktrees.push(not_checked(w, NOT_READ));
            continue;
        };
        let (Some(was), Some(is)) = (&w.state, &current.state) else {
            let why = if w.state.is_none() {
                "not checked when saved"
            } else if grants.check(Class::Read, path).is_err() {
                NO_GRANT
            } else {
                NOT_READ
            };
            report.worktrees.push(not_checked(w, why));
            continue;
        };
        report.worktrees.push(WorktreeReport {
            path: path.to_path_buf(),
            verdict: verdict(path, was, is, &tip, &holder),
            edits: was
                .files
                .iter()
                .map(|f| {
                    let advanced = was.commit != is.commit;
                    let what = edit(path, f, &is.files, advanced);
                    (PathBuf::from(&f.path), what)
                })
                .collect(),
            programs: was
                .programs
                .iter()
                .map(|p| (p.clone(), is.programs.contains(p)))
                .collect(),
        });
    }
    report.added = now
        .worktrees
        .iter()
        .filter(|c| saved.worktrees.iter().all(|w| w.path != c.path))
        .map(|c| PathBuf::from(&c.path))
        .collect();
    Ok(report)
}

/// The worktree, other than `except`, that has `branch` checked out or in use.
fn holder(
    records: &[Record],
    busy: &[(PathBuf, OsString)],
    branch: &OsStr,
    except: Option<&Path>,
) -> Option<PathBuf> {
    let checked_out = records.iter().filter_map(|r| {
        let name = r.branch.as_deref()?;
        Some((r.path.as_path(), name))
    });
    let in_use = busy.iter().map(|(p, b)| (p.as_path(), b.as_os_str()));
    checked_out
        .chain(in_use)
        .find(|(p, b)| *b == branch && Some(*p) != except)
        .map(|(p, _)| p.to_path_buf())
}

/// Branches held by a rebase or bisect, with the worktree holding each. Such a
/// worktree is listed as detached. Unreadable files are skipped: this only
/// informs the report, and git itself refuses a held branch.
fn busy(project: &Path) -> Vec<(PathBuf, OsString)> {
    // A regular file only: a FIFO would hang.
    let read = |file: PathBuf| {
        fs::symlink_metadata(&file)
            .is_ok_and(|m| m.is_file())
            .then(|| fs::read(&file).ok())
            .flatten()
    };
    let git_dir = project.join(".git");
    let linked = fs::read_dir(git_dir.join("worktrees"))
        .into_iter()
        .flatten()
        .filter_map(|e| {
            let folder = e.ok()?.path();
            let text = read(folder.join("gitdir"))?;
            let text = text.strip_suffix(b"\n").unwrap_or(&text);
            // Relative with `worktree.useRelativePaths`.
            let dot_git = folder.join(OsStr::from_bytes(text));
            let path = dot_git.parent()?;
            let path = path.canonicalize().unwrap_or_else(|_| path.into());
            Some((path, folder))
        });
    let mut busy = Vec::new();
    for (path, folder) in linked.chain([(project.to_path_buf(), git_dir.clone())]) {
        for (file, prefix) in [
            ("rebase-merge/head-name", "refs/heads/"),
            ("rebase-apply/head-name", "refs/heads/"),
            ("rebase-merge/update-refs", "refs/heads/"),
            // Holds the short name.
            ("BISECT_START", ""),
        ] {
            let text = read(folder.join(file)).unwrap_or_default();
            let names = text
                .split(|b| *b == b'\n')
                .filter_map(|l| l.strip_prefix(prefix.as_bytes()));
            for name in names.filter(|n| !n.is_empty()) {
                busy.push((path.clone(), OsString::from_vec(name.to_vec())));
            }
        }
    }
    busy
}

/// The verdict for a linked worktree that is not where it was. `None`: this
/// project's worktree is there, to be compared as usual.
fn away(
    grants: &Grants,
    project: &Path,
    w: &Worktree,
    registered: bool,
    records: &[Record],
    tip: &dyn Fn(&OsStr) -> Option<String>,
    holder: &dyn Fn(&OsStr, Option<&Path>) -> Option<PathBuf>,
) -> Option<Verdict> {
    let path = Path::new(&w.path);
    let not_checked = |why: &str| Some(Verdict::NotChecked(why.into()));
    let cannot = |why| Some(Verdict::Cannot(why));
    let parent = path.parent()?;
    let found = fs::symlink_metadata(path);
    let gone = found
        .as_ref()
        .is_err_and(|e| matches!(e.kind(), ErrorKind::NotFound | ErrorKind::NotADirectory));
    // A missing folder is judged by the grant on the one it would be made in.
    if grants
        .check_new(Class::Read, if gone { parent } else { path })
        .is_err()
    {
        return not_checked(NO_GRANT);
    }
    if !gone {
        let Ok(found) = found else {
            return not_checked(NOT_READ);
        };
        let ours = found.is_dir() && registered && links_into(path, project);
        return if ours { None } else { cannot(Cannot::Occupied) };
    }
    let Some(was) = &w.state else {
        return not_checked("not checked when saved");
    };
    let Head::Branch(branch) = &was.head else {
        return cannot(Cannot::WasDetached);
    };
    // Gone, or now reached through a link to somewhere else.
    if !parent
        .canonicalize()
        .is_ok_and(|p| p == parent && p.is_dir())
    {
        return cannot(Cannot::ParentGone);
    }
    let saved = was.commit.clone();
    let Some(commit) = tip(branch) else {
        return cannot(Cannot::BranchGone { saved });
    };
    if let Some(left) = records.iter().find(|r| r.path == path) {
        match record_holds(project, left, branch) {
            Ok(None) => {}
            Ok(Some(what)) => return cannot(Cannot::RecordHoldsWork(what)),
            Err(()) => return not_checked("git's record of it could not be read"),
        }
    }
    if let Some(at) = holder(branch, Some(path)) {
        return cannot(Cannot::BranchInUse { at, saved });
    }
    let Some(branch) = branch.to_str() else {
        return cannot(Cannot::NonUtf8Branch);
    };
    Some(Verdict::Attach {
        branch: branch.into(),
        commit,
        saved_commit: saved,
    })
}

/// A worktree that is not there: nothing saved for it is still running. In an
/// occupied folder, programs were never looked for.
fn gone(w: &Worktree, verdict: Verdict) -> WorktreeReport {
    let stopped = w.state.iter().flat_map(|s| &s.programs);
    let programs = match verdict {
        Verdict::NotChecked(_) | Verdict::Cannot(Cannot::Occupied) => Vec::new(),
        _ => stopped.map(|p| (p.clone(), false)).collect(),
    };
    WorktreeReport {
        verdict,
        programs,
        ..not_checked(w, "")
    }
}

fn not_checked(w: &Worktree, why: &str) -> WorktreeReport {
    let files = w.state.iter().flat_map(|s| &s.files);
    WorktreeReport {
        path: PathBuf::from(&w.path),
        verdict: Verdict::NotChecked(why.into()),
        edits: files
            .map(|f| (PathBuf::from(&f.path), Edit::NotCompared))
            .collect(),
        programs: Vec::new(),
    }
}

fn verdict(
    path: &Path,
    was: &State,
    is: &State,
    tip: &dyn Fn(&OsStr) -> Option<String>,
    holder: &dyn Fn(&OsStr, Option<&Path>) -> Option<PathBuf>,
) -> Verdict {
    if was.head == is.head && was.commit == is.commit {
        return Verdict::Unchanged;
    }
    let saved = was.commit.clone();
    let cannot = Verdict::Cannot;
    let (branch, from) = match (&was.head, &is.head) {
        (Head::Detached, _) => return cannot(Cannot::WasDetached),
        (_, Head::Detached) => return cannot(Cannot::NowDetached),
        (Head::Branch(a), Head::Branch(b)) => (a, b),
    };
    if branch == from {
        let now = is.commit.clone();
        return cannot(Cannot::Moved { saved, now });
    }
    if unfinished(path) {
        return cannot(Cannot::Unfinished);
    }
    if !is.files.is_empty() {
        return cannot(Cannot::Uncommitted);
    }
    if is.hidden {
        return cannot(Cannot::Hidden);
    }
    let Some(commit) = tip(branch) else {
        return cannot(Cannot::BranchGone { saved });
    };
    if let Some(at) = holder(branch, Some(path)) {
        return cannot(Cannot::BranchInUse { at, saved });
    }
    let (Some(branch), Some(from)) = (branch.to_str(), from.to_str()) else {
        return cannot(Cannot::NonUtf8Branch);
    };
    Verdict::Switch {
        branch: branch.into(),
        commit,
        saved_commit: saved,
        from_branch: from.into(),
        from_commit: is.commit.clone(),
    }
}

/// Whether HEAD holds what is at `path` now. Missing from `status` does not
/// prove it: the file may be ignored, assume-unchanged or skip-worktree.
fn in_head(root: &Path, path: &OsStr, exists: bool) -> bool {
    let command: &[&str] = if exists {
        &["ls-files", "-v", "-z"]
    } else {
        &["ls-tree", "-z", "HEAD"]
    };
    let mut args = vec![OsStr::new("--literal-pathspecs")];
    args.extend(command.iter().map(OsStr::new));
    args.extend([OsStr::new("--"), path]);
    git::run(root, &args).is_ok_and(|out| {
        if exists {
            // Tag `H`: tracked and not marked to hide edits.
            out == [b"H ", path.as_bytes(), b"\0"].concat()
        } else {
            out.is_empty()
        }
    })
}

/// What became of the saved edit `f` in the worktree at `root`. `advanced`:
/// its HEAD commit is no longer the saved one.
fn edit(root: &Path, f: &DirtyFile, listed: &[DirtyFile], advanced: bool) -> Edit {
    // Staged and unstaged parts (`MM`, `AM`, `MD`): the staged content was never hashed.
    if f.status != "??" && !f.status.contains(' ') {
        return Edit::NotCompared;
    }
    // `Some(None)`: no file there. `None`: there is something that could not be hashed.
    let was = match &f.sha256 {
        Some(h) => Some(Some(h.clone())),
        None => f.status.contains('D').then_some(None),
    };
    // A staged delete can be unstaged with the file left as it was.
    if f.status == "D " {
        return if listed.iter().any(|l| l.path == f.path && l.status == "D ") {
            Edit::Kept
        } else if advanced && in_head(root, &f.path, false) {
            Edit::Committed
        } else {
            Edit::Gone
        };
    }
    let full = root.join(&f.path);
    let is = match hash(&full) {
        Some(h) => Some(Some(h)),
        None => fs::symlink_metadata(&full)
            .is_err_and(|e| e.kind() == ErrorKind::NotFound)
            .then_some(None),
    };
    let (Some(was), Some(is)) = (was, is) else {
        return Edit::NotCompared;
    };
    match (listed.iter().any(|l| l.path == f.path), was == is) {
        (true, true) => Edit::Kept,
        (true, false) => Edit::Changed,
        (false, true) if in_head(root, &f.path, was.is_some()) => {
            // With HEAD where it was, nothing was committed: the edit was undone.
            if advanced {
                Edit::Committed
            } else {
                Edit::Gone
            }
        }
        (false, true) => Edit::NotCompared,
        (false, false) => Edit::Gone,
    }
}
