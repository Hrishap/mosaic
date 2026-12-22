//! Where a project stands now against a snapshot. Reads only.

use crate::capture::{capture, hash, links_into, records, run, Record};
use crate::{DirtyFile, Error, Head, Program, Snapshot, State, Worktree};
use mosaic_broker::grants::Grants;
use mosaic_contracts::Class;
use mosaic_executor::git;
use std::collections::BTreeSet;
use std::ffi::{OsStr, OsString};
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
const NOT_READ: &str = "could not be read";
/// Files in a worktree's record folder that mean git is in the middle of something.
const UNFINISHED: [&str; 9] = [
    "MERGE_HEAD",
    "CHERRY_PICK_HEAD",
    "REVERT_HEAD",
    "BISECT_LOG",
    "rebase-merge",
    "rebase-apply",
    "sequencer",
    "NOTES_MERGE_REF",
    "NOTES_MERGE_WORKTREE",
];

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
    // shortcut: a branch held by a rebase in another worktree is not seen; `git switch` refuses it.
    let holder = |branch: &OsStr| {
        records
            .iter()
            .find(|r| matches!(&r.head, Head::Branch(b) if b == branch))
            .map(|r| r.path.clone())
    };
    for w in &saved.worktrees {
        let path = Path::new(&w.path);
        let current = now.worktrees.iter().find(|c| c.path == w.path);
        // The main folder is the project, already known to be there.
        let away = (path != project)
            .then(|| away(grants, project, w, current.is_some(), &records, &tip))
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
            verdict: verdict(was, is, &tip, &holder),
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

/// The verdict for a linked worktree that is not where it was. `None`: this
/// project's worktree is there, to be compared as usual.
fn away(
    grants: &Grants,
    project: &Path,
    w: &Worktree,
    registered: bool,
    records: &[Record],
    tip: &dyn Fn(&OsStr) -> Option<String>,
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
        match held(project, left, branch, &saved) {
            Ok(None) => {}
            Ok(Some(what)) => return cannot(Cannot::RecordHoldsWork(what)),
            Err(()) => return not_checked("git's record of it could not be read"),
        }
    }
    // shortcut: as for a switch, a branch held by a rebase elsewhere is not seen.
    let other = records
        .iter()
        .find(|r| r.path != path && matches!(&r.head, Head::Branch(b) if b == branch));
    if let Some(at) = other.map(|r| r.path.clone()) {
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

/// What clearing git's leftover record of a missing worktree would discard.
/// `Err`: it could not be read.
fn held(
    project: &Path,
    left: &Record,
    branch: &OsStr,
    saved: &str,
) -> Result<Option<&'static str>, ()> {
    if left.locked {
        return Ok(Some("locked"));
    }
    let dot_git = left.path.join(".git");
    let names_it = |folder: &Path| {
        let file = folder.join("gitdir");
        // A regular file only: a FIFO would hang.
        fs::symlink_metadata(&file).is_ok_and(|m| m.is_file())
            && fs::read(&file).is_ok_and(|t| {
                t.strip_suffix(b"\n").unwrap_or(&t) == dot_git.as_os_str().as_bytes()
            })
    };
    let folder = fs::read_dir(project.join(".git/worktrees"))
        .map_err(drop)?
        .filter_map(|e| Some(e.ok()?.path()))
        .find(|f| names_it(f))
        .ok_or(())?;
    for mark in UNFINISHED {
        if exists(&folder.join(mark))? {
            return Ok(Some("unfinished operation"));
        }
    }
    if !matches!(&left.head, Head::Branch(b) if b == branch) {
        return Ok(Some("another branch"));
    }
    if exists(&folder.join("modules"))? {
        return Ok(Some("submodule repositories"));
    }
    if holds_a_file(&folder.join("refs"))? {
        return Ok(Some("private refs"));
    }
    if unheld_commits(project, &folder.join("logs/HEAD"))? {
        return Ok(Some("commits no branch holds"));
    }
    let mut git_dir = OsString::from("--git-dir=");
    git_dir.push(&folder);
    let mut args = vec![git_dir.as_os_str()];
    // Config can otherwise hide a staged submodule.
    let diff = [
        "diff",
        "--cached",
        "--name-only",
        "--ignore-submodules=none",
    ];
    args.extend(diff.map(OsStr::new));
    // A branch that advanced elsewhere leaves the index at the saved commit: nothing staged.
    let differs = |from: &str| {
        let mut args = args.clone();
        args.push(OsStr::new(from));
        git::run(project, &args)
            .map(|out| !out.is_empty())
            .map_err(drop)
    };
    Ok((differs("HEAD")? && differs(saved)?).then_some("staged changes"))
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

/// `Err`: cannot tell.
fn exists(p: &Path) -> Result<bool, ()> {
    match fs::symlink_metadata(p) {
        Ok(_) => Ok(true),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(false),
        Err(_) => Err(()),
    }
}

/// Whether anything but folders is at or under `p`. Links are not followed.
fn holds_a_file(p: &Path) -> Result<bool, ()> {
    if !exists(p)? {
        return Ok(false);
    }
    if !fs::symlink_metadata(p).map_err(drop)?.is_dir() {
        return Ok(true);
    }
    for entry in fs::read_dir(p).map_err(drop)? {
        if holds_a_file(&entry.map_err(drop)?.path())? {
            return Ok(true);
        }
    }
    Ok(false)
}

/// Whether the record's HEAD log names a commit that no branch, tag or remote reaches.
fn unheld_commits(project: &Path, log: &Path) -> Result<bool, ()> {
    if !exists(log)? {
        return Ok(false);
    }
    // A regular file only: a FIFO would hang.
    if !fs::symlink_metadata(log).map_err(drop)?.is_file() {
        return Err(());
    }
    let text = fs::read(log).map_err(drop)?;
    let mut commits = BTreeSet::new();
    for line in text.split(|b| *b == b'\n') {
        // `<old> <new> <who> ...`; all zeros stands for no commit.
        for id in line
            .split(|b| *b == b' ')
            .take(2)
            .filter(|_| !line.is_empty())
        {
            // Checked: these become git arguments.
            if !matches!(id.len(), 40 | 64) || !id.iter().all(u8::is_ascii_hexdigit) {
                return Err(());
            }
            if id.iter().any(|b| *b != b'0') {
                commits.insert(OsStr::from_bytes(id));
            }
        }
    }
    // With no commits given, `--not` alone is a usage error.
    if commits.is_empty() {
        return Ok(false);
    }
    // shortcut: a log too long for one command line reads as not checked.
    let mut args = vec![OsStr::new("rev-list"), OsStr::new("--max-count=1")];
    args.extend(commits.iter().copied());
    args.extend(["--not", "--branches", "--tags", "--remotes"].map(OsStr::new));
    git::run(project, &args)
        .map(|out| !out.is_empty())
        .map_err(drop)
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
