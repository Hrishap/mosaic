//! `git.worktree` add and remove. git runs only via `Command` with an argument
//! list, in a clean environment, with hooks and fsmonitor off and user and system
//! config ignored. Repo-local config is still read and can run commands (for
//! example `filter.*.smudge` and `filter.*.clean`).

use crate::ExecError;
use std::ffi::OsStr;
use std::os::unix::ffi::OsStrExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

fn refuse(msg: impl Into<String>) -> ExecError {
    ExecError::Refused(msg.into())
}

/// Run git in `dir` and return stdout; any failure becomes a refusal with git's stderr.
fn git(dir: &Path, args: &[&OsStr]) -> Result<Vec<u8>, ExecError> {
    let mut c = Command::new("git");
    c.env_clear()
        .env("PATH", std::env::var_os("PATH").unwrap_or_default())
        .env("LC_ALL", "C")
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_OPTIONAL_LOCKS", "0")
        .arg("-C")
        .arg(dir)
        .args([
            "-c",
            "core.hooksPath=/dev/null",
            "-c",
            "core.fsmonitor=false",
        ])
        .args(args)
        .stdin(Stdio::null());
    let o = c
        .output()
        .map_err(|e| ExecError::Io(dir.to_path_buf(), e))?;
    if o.status.success() {
        Ok(o.stdout)
    } else {
        let err = String::from_utf8_lossy(&o.stderr);
        Err(refuse(format!("git failed: {}", err.trim())))
    }
}

fn s(x: &str) -> &OsStr {
    OsStr::new(x)
}

/// `repo` must be the top level of a git work tree, not a plain or nested directory.
fn check_repo(repo: &Path) -> Result<(), ExecError> {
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

fn head(dir: &Path) -> Result<String, ExecError> {
    let out = git(dir, &[s("rev-parse"), s("HEAD")])?;
    Ok(String::from_utf8_lossy(&out).trim().to_string())
}

/// Create `path` as a new worktree on new branch `branch`; returns the commit it starts at.
pub(crate) fn add(repo: &Path, path: &Path, branch: &str) -> Result<String, ExecError> {
    if branch.is_empty() || branch.starts_with('-') || branch.contains('\0') {
        return Err(refuse(format!("invalid branch name: {branch:?}")));
    }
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
    let list = git(repo, &[s("worktree"), s("list"), s("--porcelain"), s("-z")])?;
    let listed: Vec<PathBuf> = list
        .split(|b| *b == 0)
        .filter_map(|f| f.strip_prefix(b"worktree "))
        .filter_map(|p| Path::new(OsStr::from_bytes(p)).canonicalize().ok())
        .filter(|p| p != repo) // the main worktree is never removable
        .collect();
    if !listed.iter().any(|p| p == path) {
        return Err(refuse(format!(
            "not a linked worktree of this repository: {}",
            path.display()
        )));
    }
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
    // `status` omits edits to assume-unchanged (lowercase tag) and skip-worktree
    // (`S`) files, and removal would delete them.
    let files = git(path, &[s("ls-files"), s("-v"), s("-z")])?;
    if files.split(|b| *b == 0).any(|f| {
        f.first()
            .is_some_and(|t| t.is_ascii_lowercase() || *t == b'S')
    }) {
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
