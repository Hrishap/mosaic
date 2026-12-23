//! `git.worktree` add and remove.

use crate::git::run as git;
use crate::inspect::{check_submodules, hides_edits, links_into, records};
use crate::ExecError;
use std::ffi::OsStr;
use std::os::unix::ffi::OsStrExt;
use std::path::Path;

pub(crate) fn refuse(msg: impl Into<String>) -> ExecError {
    ExecError::Refused(msg.into())
}

pub(crate) fn s(x: &str) -> &OsStr {
    OsStr::new(x)
}

/// `repo` must be the top level of a git work tree, not a plain or nested directory.
pub(crate) fn check_repo(repo: &Path) -> Result<(), ExecError> {
    let out = git(repo, &[s("rev-parse"), s("--show-toplevel")])?;
    let top = out.strip_suffix(b"\n").unwrap_or(&out);
    match Path::new(OsStr::from_bytes(top)).canonicalize() {
        Ok(t) if t == repo => Ok(()),
        _ => Err(refuse(format!(
            "not the root of a git repository: {}",
            repo.display()
        ))),
    }
}

pub(crate) fn head(dir: &Path) -> Result<String, ExecError> {
    let out = git(dir, &[s("rev-parse"), s("HEAD")])?;
    Ok(String::from_utf8_lossy(&out).trim().to_string())
}

/// Branch names become git arguments.
pub(crate) fn check_branch(branch: &str) -> Result<(), ExecError> {
    if branch.is_empty() || branch.starts_with('-') || branch.contains('\0') {
        return Err(refuse(format!("invalid branch name: {branch:?}")));
    }
    Ok(())
}

/// Create `path` as a new worktree on new branch `branch`; returns the commit it starts at.
pub(crate) fn add(repo: &Path, path: &Path, branch: &str) -> Result<String, ExecError> {
    check_branch(branch)?;
    if std::fs::symlink_metadata(path).is_ok() {
        return Err(refuse(format!("path already exists: {}", path.display())));
    }
    check_repo(repo)?;
    git(
        repo,
        &[
            s("worktree"),
            s("add"),
            s("-b"),
            s(branch),
            s("--"),
            path.as_os_str(),
        ],
    )?;
    head(path).map_err(|e| {
        refuse(format!(
            "worktree created at {} but its commit could not be read: {e}",
            path.display()
        ))
    })
}

/// Remove a clean worktree listed by the repo itself; returns the commit it was at.
/// With `expect` (undo), the worktree must still be at that commit.
pub(crate) fn remove(repo: &Path, path: &Path, expect: Option<&str>) -> Result<String, ExecError> {
    check_repo(repo)?;
    let records = records(repo)?;
    // git lists the main worktree first; it is never removable, whatever `repo` is.
    let linked = records
        .iter()
        .skip(1)
        .filter_map(|r| r.path.canonicalize().ok())
        .any(|p| p == path && p != repo);
    // The `.git` check comes before git runs in `path`.
    let ours = records
        .first()
        .and_then(|main| main.path.canonicalize().ok())
        .is_some_and(|main| linked && links_into(path, &main));
    if !ours {
        return Err(refuse(format!(
            "not a linked worktree of this repository: {}",
            path.display()
        )));
    }
    // Before `status`, which runs git inside submodules.
    check_submodules(path)?;
    let status = git(
        path,
        &[
            s("status"),
            s("--porcelain"),
            s("-z"),
            s("--untracked-files=all"),
            s("--ignored"),
        ],
    )?;
    if !status.is_empty() {
        return Err(refuse(format!(
            "worktree has uncommitted changes or ignored files (ignored files would be deleted): {}",
            path.display()
        )));
    }
    // `status` omits these edits, and removal would delete them.
    if hides_edits(path)? {
        return Err(refuse(format!(
            "worktree has files marked assume-unchanged or skip-worktree, whose edits git status hides: {}",
            path.display()
        )));
    }
    let commit = head(path)?;
    if expect.is_some_and(|c| c != commit) {
        return Err(refuse(format!(
            "worktree is no longer at the recorded commit: {}",
            path.display()
        )));
    }
    // No --force: git also refuses locked worktrees.
    git(
        repo,
        &[s("worktree"), s("remove"), s("--"), path.as_os_str()],
    )?;
    Ok(commit)
}
