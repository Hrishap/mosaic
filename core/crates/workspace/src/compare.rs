//! Where a project stands now against a snapshot. Reads only.

use crate::capture::{capture, hash, records, run};
use crate::{DirtyFile, Error, Head, Program, Snapshot, State, Worktree};
use mosaic_broker::grants::Grants;
use mosaic_contracts::Class;
use mosaic_executor::git;
use std::ffi::OsStr;
use std::fs;
use std::io::ErrorKind;
use std::os::unix::ffi::OsStrExt;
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

pub fn compare(grants: &Grants, saved: &Snapshot) -> Result<Report, Error> {
    let project = Path::new(&saved.project);
    let mut report = Report {
        project_missing: false,
        worktrees: Vec::new(),
        added: Vec::new(),
    };
    if fs::symlink_metadata(project).is_err_and(|e| e.kind() == ErrorKind::NotFound) {
        report.project_missing = true;
        return Ok(report);
    }
    let unchecked = |why: &str| {
        let all = saved.worktrees.iter();
        all.map(|w| not_checked(w, why)).collect()
    };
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
    // shortcut: a branch held by a rebase in another worktree is not seen; `git switch` refuses it.
    let holder = |branch: &OsStr| {
        records
            .iter()
            .find(|r| matches!(&r.head, Head::Branch(b) if b == branch))
            .map(|r| r.path.clone())
    };
    for w in &saved.worktrees {
        let path = Path::new(&w.path);
        let Some(current) = now.worktrees.iter().find(|c| c.path == w.path) else {
            report.worktrees.push(not_checked(w, "missing"));
            continue;
        };
        let (Some(was), Some(is)) = (&w.state, &current.state) else {
            let why = if w.state.is_none() {
                "not checked when saved"
            } else if grants.check(Class::Read, path).is_err() {
                NO_GRANT
            } else {
                "could not be read"
            };
            report.worktrees.push(not_checked(w, why));
            continue;
        };
        report.worktrees.push(WorktreeReport {
            path: path.to_path_buf(),
            verdict: verdict(was, is, &tip, &holder),
            edits: was
                .files
                .iter()
                .map(|f| (PathBuf::from(&f.path), edit(path, f, &is.files)))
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
    was: &State,
    is: &State,
    tip: &dyn Fn(&OsStr) -> Option<String>,
    holder: &dyn Fn(&OsStr) -> Option<PathBuf>,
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
    if !is.files.is_empty() {
        return cannot(Cannot::Uncommitted);
    }
    if is.hidden {
        return cannot(Cannot::Hidden);
    }
    let Some(commit) = tip(branch) else {
        return cannot(Cannot::BranchGone { saved });
    };
    if let Some(at) = holder(branch) {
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

/// What became of the saved edit `f` in the worktree at `root`.
fn edit(root: &Path, f: &DirtyFile, listed: &[DirtyFile]) -> Edit {
    // `Some(None)`: no file there. `None`: there is something that could not be hashed.
    let was = match &f.sha256 {
        Some(h) => Some(Some(h.clone())),
        None => f.status.contains('D').then_some(None),
    };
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
        (false, true) if in_head(root, &f.path, was.is_some()) => Edit::Committed,
        (false, true) => Edit::NotCompared,
        (false, false) => Edit::Gone,
    }
}
