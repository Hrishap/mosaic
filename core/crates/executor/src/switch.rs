//! `git.switch`: move a clean worktree between two existing branches.

use crate::git::{run as git, run_with_stderr};
use crate::inspect::{check_submodules, hides_edits, links_into, records, unfinished, Record};
use crate::worktree::{check_branch, check_repo, head, refuse, s};
use crate::ExecError;
use std::ffi::OsStr;
use std::os::unix::ffi::OsStrExt;
use std::path::Path;

/// Starts the message of a failed git action that left something changed. The
/// ledger keeps only that message, so undo looks for this.
pub(crate) const PARTIAL: &str = "worktree partly changed";

/// Refused unless everything is still as the call says, and nothing in the
/// worktree would be overwritten or left behind.
pub(crate) fn run(
    repo: &Path,
    path: &Path,
    branch: &str,
    commit: &str,
    from_branch: &str,
    from_commit: &str,
) -> Result<(), ExecError> {
    check_branch(branch)?;
    check_branch(from_branch)?;
    check_repo(repo)?;
    let records = records(repo)?;
    check_worktree(&records, path)?;
    if !on(path, from_branch, from_commit)? {
        return Err(refuse(format!(
            "worktree is no longer on {from_branch} at {from_commit}"
        )));
    }
    let target = format!("refs/heads/{branch}");
    let tip = git(path, &["show-ref", "--verify", "--hash", &target].map(s))?;
    if tip.trim_ascii_end() != commit.as_bytes() {
        return Err(refuse(format!("{branch} is no longer at {commit}")));
    }
    if unfinished(path) {
        return Err(refuse(
            "an unfinished merge, rebase or similar is in progress",
        ));
    }
    // Before `status`, which runs git inside submodules.
    check_submodules(path)?;
    check_same_submodules(path, from_commit, commit)?;
    check_nested(path, commit, &records)?;
    check_clean(path, &records, &[])?;
    // These stay, and show as untracked if the target does not ignore them.
    let ignored = git(
        path,
        &["ls-files", "-o", "-i", "--exclude-standard", "-z"].map(s),
    )?;
    let ignored: Vec<&[u8]> = ignored.split(|b| *b == 0).collect();
    let args = [
        "switch",
        "--no-guess",
        "--no-overwrite-ignore",
        "--no-recurse-submodules",
        branch,
    ];
    // git can exit 0 with files it could not replace, and fail after replacing some.
    let switched = git(path, &args.map(s)).and_then(|_| {
        if !on(path, branch, commit)? {
            return Err(refuse(format!(
                "the worktree is not on {branch} at {commit}"
            )));
        }
        check_clean(path, &records, &ignored)
    });
    let Err(cause) = switched else {
        return Ok(());
    };
    // Not being able to tell counts as changed.
    let stayed = on(path, from_branch, from_commit).unwrap_or(false);
    if stayed && check_clean(path, &records, &ignored).is_ok() {
        return Err(cause);
    }
    // Not restored: that would be a change nobody approved.
    let head = if stayed { "did not move" } else { "moved" };
    Err(ExecError::Partial(format!(
        "{PARTIAL} by the switch to {branch}; HEAD {head}; it started on {from_branch} at {from_commit}: {cause}"
    )))
}

/// git would write the target's files into a worktree nested at their path.
fn check_nested(path: &Path, commit: &str, records: &[Record]) -> Result<(), ExecError> {
    for record in records {
        let Ok(inside) = record.path.strip_prefix(path) else {
            continue;
        };
        if inside.as_os_str().is_empty() {
            continue;
        }
        let mut args = ["--literal-pathspecs", "ls-tree", "-z", commit, "--"]
            .map(s)
            .to_vec();
        args.push(inside.as_os_str());
        if !git(path, &args)?.is_empty() {
            return Err(refuse(format!(
                "{commit} has files where another worktree is: {}",
                record.path.display()
            )));
        }
    }
    Ok(())
}

/// `path` is the main worktree or a linked one of the same repository.
fn check_worktree(records: &[Record], path: &Path) -> Result<(), ExecError> {
    let main = records.first().and_then(|m| m.path.canonicalize().ok());
    // The `.git` checks come before git runs in `path`.
    let ours = main.is_some_and(|main| {
        std::fs::symlink_metadata(main.join(".git")).is_ok_and(|m| m.is_dir())
            && (path == main
                || records
                    .iter()
                    .skip(1)
                    .any(|r| r.path.canonicalize().is_ok_and(|p| p == path))
                    && links_into(path, &main))
    });
    if !ours {
        return Err(refuse(format!(
            "not a worktree of this repository: {}",
            path.display()
        )));
    }
    // Config can point git's work tree somewhere else.
    check_repo(path)
}

/// Whether HEAD of the worktree is `branch` (not detached) at `commit`.
fn on(path: &Path, branch: &str, commit: &str) -> Result<bool, ExecError> {
    // Fails when detached.
    let name = git(path, &["symbolic-ref", "-q", "HEAD"].map(s))
        .map_err(|_| refuse("HEAD is detached"))?;
    Ok(name.trim_ascii_end() == format!("refs/heads/{branch}").as_bytes() && head(path)? == commit)
}

/// A switch leaves submodules behind, so the result would read dirty.
fn check_same_submodules(path: &Path, from: &str, to: &str) -> Result<(), ExecError> {
    let out = git(path, &["diff-tree", "-r", "-z", from, to].map(s))?;
    // `:<old mode> <new mode> <ids> <status>\0<path>\0`
    let submodule = out.split(|b| *b == 0).step_by(2).any(|meta| {
        meta.split(|b| matches!(b, b':' | b' '))
            .skip(1)
            .take(2)
            .any(|mode| mode == b"160000")
    });
    if submodule {
        return Err(refuse("the two branches differ in submodules"));
    }
    Ok(())
}

/// Nothing uncommitted or untracked, apart from other worktrees nested inside
/// and the untracked files in `ignored`.
pub(crate) fn check_clean(
    path: &Path,
    records: &[Record],
    ignored: &[&[u8]],
) -> Result<(), ExecError> {
    let args = [
        "status",
        "--porcelain",
        "-z",
        "--untracked-files=all",
        "--ignore-submodules=none",
    ];
    let (status, warnings) = run_with_stderr(path, &args.map(s))?;
    // git exits 0 here, leaving the folder's files out.
    if let Some(w) = String::from_utf8_lossy(&warnings)
        .lines()
        .find(|l| l.starts_with("warning: could not open directory"))
    {
        return Err(refuse(w));
    }
    let nested = |entry: &[u8]| {
        entry.strip_prefix(b"?? ").is_some_and(|name| {
            if ignored.contains(&name) {
                return true;
            }
            let dir = path.join(OsStr::from_bytes(name));
            dir.canonicalize()
                .is_ok_and(|d| d != path && records.iter().any(|r| r.path == d))
        })
    };
    if status
        .split(|b| *b == 0)
        .any(|e| !e.is_empty() && !nested(e))
    {
        return Err(refuse(format!(
            "worktree has uncommitted or untracked files: {}",
            path.display()
        )));
    }
    // `status` omits these edits.
    if hides_edits(path)? {
        return Err(refuse(
            "worktree has files marked assume-unchanged or skip-worktree, whose edits git status hides",
        ));
    }
    Ok(())
}
