//! `git.worktree` add and remove.

use crate::git::run as git;
use crate::git::run_with_stderr;
use crate::inspect::{
    busy, check_submodules, git_dir, hides_edits, links_into, record_holds, records, would_discard,
};
use crate::switch::{check_clean, PARTIAL};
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

/// Add a worktree at `path` for the existing `branch` at `commit`, first clearing
/// git's leftover record of that folder if it holds no work.
pub(crate) fn attach(
    repo: &Path,
    path: &Path,
    branch: &str,
    commit: &str,
) -> Result<(), ExecError> {
    check_branch(branch)?;
    check_repo(repo)?;
    let exists = || std::fs::symlink_metadata(path).is_ok();
    if exists() {
        return Err(refuse(format!("path already exists: {}", path.display())));
    }
    let target = format!("refs/heads/{branch}");
    let tip = git(
        repo,
        &[s("show-ref"), s("--verify"), s("--hash"), s(&target)],
    )?;
    if tip.trim_ascii_end() != commit.as_bytes() {
        return Err(refuse(format!("{branch} is no longer at {commit}")));
    }
    let records = records(repo)?;
    // Checked before clearing: `worktree add` would refuse only afterwards.
    // A rebase or bisect holds its branch while the worktree lists as detached.
    let checked_out = records
        .iter()
        .filter_map(|r| Some((r.path.clone(), r.branch.clone()?)));
    if let Some((at, _)) = checked_out
        .chain(busy(&records[0].path))
        .find(|(p, b)| p != path && b == s(branch))
    {
        return Err(refuse(format!(
            "{branch} is already checked out at {}",
            at.display()
        )));
    }
    let mut cleared = false;
    // The first record is the main worktree, never cleared.
    if let Some(left) = records.iter().skip(1).find(|r| r.path == path) {
        match record_holds(&records[0].path, left, s(branch)) {
            Ok(None) => {}
            Ok(Some(what)) => {
                return Err(refuse(format!(
                    "git's record of {} holds {what}",
                    path.display()
                )))
            }
            Err(Some(e)) => return Err(e),
            Err(None) => {
                return Err(refuse(format!(
                    "git's record of {} could not be read",
                    path.display()
                )))
            }
        }
        git(
            repo,
            &[s("worktree"), s("remove"), s("--"), path.as_os_str()],
        )?;
        cleared = true;
    }
    let add = [
        s("worktree"),
        s("add"),
        s("--"),
        path.as_os_str(),
        s(branch),
    ];
    let added = run_with_stderr(repo, &add).and_then(|(_, warnings)| {
        // git exits 0 after some checkout errors, such as a failed filter.
        if let Some(e) = String::from_utf8_lossy(&warnings)
            .lines()
            .find(|l| l.starts_with("error:"))
        {
            return Err(refuse(e));
        }
        let name = git(path, &[s("symbolic-ref"), s("-q"), s("HEAD")])?;
        if name.trim_ascii_end() != target.as_bytes() || head(path)? != commit {
            return Err(refuse(format!("HEAD is not {branch} at {commit}")));
        }
        check_clean(path, &records, &[])
    });
    let Err(cause) = added else {
        return Ok(());
    };
    let mut changed = Vec::new();
    if cleared {
        changed.push("git's leftover record of this folder was cleared".to_string());
    }
    if exists() {
        changed.push("its folder was created".to_string());
    }
    if changed.is_empty() {
        return Err(cause);
    }
    Err(ExecError::Partial(format!(
        "{PARTIAL} by attaching {branch} at {}: {}: {cause}",
        path.display(),
        changed.join("; ")
    )))
}

/// Remove a clean worktree listed by the repo itself, holding nothing of its own; returns the commit it was at.
/// With `expect` (undo), the worktree must still be at that commit.
pub(crate) fn remove(repo: &Path, path: &Path, expect: Option<&str>) -> Result<String, ExecError> {
    check_repo(repo)?;
    let records = records(repo)?;
    // git lists the main worktree first; it is never removable, whatever `repo` is.
    let main = records.first().and_then(|r| r.path.canonicalize().ok());
    let linked = records
        .iter()
        .skip(1)
        .filter_map(|r| r.path.canonicalize().ok())
        .any(|p| p == path && p != repo);
    // The `.git` check comes before git runs in `path`.
    let Some(main) = main.filter(|main| linked && links_into(path, main)) else {
        return Err(refuse(format!(
            "not a linked worktree of this repository: {}",
            path.display()
        )));
    };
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
    // git's record goes with the folder, and with it anything only it names.
    match git_dir(path)
        .ok_or(None)
        .and_then(|g| would_discard(&main, &g))
    {
        Ok(None) => {}
        Ok(Some(what)) => {
            return Err(refuse(format!(
                "removing {} would discard {what}",
                path.display()
            )))
        }
        Err(Some(e)) => return Err(e),
        Err(None) => {
            return Err(refuse(format!(
                "git's record of {} could not be read",
                path.display()
            )))
        }
    }
    // No --force: git also refuses locked worktrees.
    git(
        repo,
        &[s("worktree"), s("remove"), s("--"), path.as_os_str()],
    )?;
    Ok(commit)
}
