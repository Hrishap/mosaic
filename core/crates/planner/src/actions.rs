//! A model's request to change something, turned into typed tool calls. Every
//! string in it is untrusted. Nothing is changed here.

use crate::repo::{missing, repo, restore};
use crate::scope::{excluded, Refusal, Scope};
use mosaic_broker::escape;
use mosaic_broker::grants::Denied;
use mosaic_contracts::{ActionCall, Class, ToolCall};
use mosaic_executor::git;
use mosaic_workspace::{steps, Verdict};
use std::ffi::OsStr;
use std::fs;
use std::io::ErrorKind;
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};

pub struct Proposal {
    pub calls: Vec<ToolCall>,
    /// The restore report.
    pub note: Option<String>,
}

pub fn propose(s: &Scope, call: &ActionCall) -> Result<Proposal, Refusal> {
    // Checks shared with reads word their refusals for reads.
    build(s, call).map_err(|e| match e {
        Refusal::Missing(why) => Refusal::Action(why),
        e => e,
    })
}

fn build(s: &Scope, call: &ActionCall) -> Result<Proposal, Refusal> {
    let calls = match call {
        ActionCall::Move { from, to } => {
            let from = source(s, short(from)?)?;
            let to = destination(s, short(to)?, from.file_name())?;
            vec![ToolCall::FilesMove { from, to }]
        }
        ActionCall::Switch { branch } => vec![switch(s, short(branch)?)?],
        ActionCall::WorktreeAdd { folder, branch } => {
            repo(s)?;
            let path = beside(s, short(folder)?)?;
            let branch = valid(s, short(branch)?)?;
            plain(&branch)?;
            if tip(s, &branch).is_ok() {
                return Err(refused("this branch already exists", &branch));
            }
            vec![ToolCall::WorktreeAdd {
                repo: s.dir().into(),
                path,
                branch,
            }]
        }
        ActionCall::WorktreeAttach { folder, branch } => {
            repo(s)?;
            let path = beside(s, short(folder)?)?;
            let branch = valid(s, short(branch)?)?;
            let commit = tip(s, &branch)?;
            vec![ToolCall::WorktreeAttach {
                repo: s.dir().into(),
                path,
                branch,
                commit,
            }]
        }
        ActionCall::Restore { snapshot } => {
            let (read, report) = restore(s, short(snapshot)?)?;
            let calls = steps(s.dir(), &report);
            if calls.is_empty() {
                let blocked = report
                    .worktrees
                    .iter()
                    .any(|w| w.verdict != Verdict::Unchanged);
                return Err(Refusal::Missing(if blocked {
                    format!("nothing can be rebuilt:\n{}", read.content)
                } else {
                    "nothing to rebuild".into()
                }));
            }
            return Ok(Proposal {
                calls,
                note: Some(read.content),
            });
        }
    };
    Ok(Proposal { calls, note: None })
}

/// PATH_MAX: nothing longer can name anything, and walking it costs.
fn short(text: &str) -> Result<&str, Refusal> {
    if text.len() > 4096 || text.contains('\0') {
        return Err(Refusal::Missing("not a usable name".into()));
    }
    Ok(text)
}

/// The file or link to move: its folder is resolved, the link itself is not
/// followed.
fn source(s: &Scope, from: &str) -> Result<PathBuf, Refusal> {
    let full = s.dir().join(from);
    let (Some(parent), Some(name)) = (full.parent(), full.file_name()) else {
        return Err(refused("not a file name", from));
    };
    let path = s.resolve(parent)?.join(name);
    if !path.starts_with(s.dir()) {
        return Err(Refusal::Outside);
    }
    if excluded(Path::new(name)) || s.hides(&path) {
        return Err(Refusal::Excluded);
    }
    let meta = fs::symlink_metadata(&path).map_err(missing)?;
    if !meta.is_file() && !meta.is_symlink() {
        return Err(refused("only a file can be moved", from));
    }
    // Another name of a hard-linked file may be an excluded one.
    if meta.is_file() && meta.nlink() > 1 {
        return Err(Refusal::Excluded);
    }
    s.grants()
        .check_nofollow(Class::Modify, &path)
        .map_err(denied)
}

/// A path that does not exist yet: the folders that do are resolved, and the
/// names that do not are plain and not excluded. `kept` is the name the file has
/// now, which it may keep however it reads.
fn destination(s: &Scope, to: &str, kept: Option<&OsStr>) -> Result<PathBuf, Refusal> {
    // `Path` drops a trailing `/` or `/.`, which would make a file of a folder's name.
    if to == "." || to.ends_with('/') || to.ends_with("/.") {
        return Err(Refusal::Missing(
            "give the new path including the file name".into(),
        ));
    }
    let full = s.dir().join(to);
    let mut names = Vec::new();
    let mut at = full.as_path();
    loop {
        // `None` for `..`.
        let (Some(parent), Some(name)) = (at.parent(), at.file_name()) else {
            return Err(refused("not a file name", to));
        };
        names.push(name);
        at = parent;
        if !fs::symlink_metadata(at).is_err_and(|e| e.kind() == ErrorKind::NotFound) {
            break;
        }
    }
    let mut path = s.resolve(at)?;
    path.extend(names.iter().rev());
    if !path.starts_with(s.dir()) {
        return Err(Refusal::Outside);
    }
    if names.iter().any(|n| barred(n)) || s.hides(&path) {
        return Err(Refusal::Excluded);
    }
    let renamed = usize::from(kept == names.first().copied());
    readable(&path, &names[renamed..])?;
    free(&path)?;
    s.grants().check_new(Class::Modify, &path).map_err(denied)
}

/// A new folder named `folder` beside the repository.
fn beside(s: &Scope, folder: &str) -> Result<PathBuf, Refusal> {
    if matches!(folder, "" | "." | "..") || folder.contains('/') {
        return Err(refused("not a plain folder name", folder));
    }
    if barred(OsStr::new(folder)) {
        return Err(Refusal::Excluded);
    }
    let parent = s.dir().parent().ok_or(Refusal::Outside)?;
    let path = parent.join(folder);
    readable(&path, &[OsStr::new(folder)])?;
    let path = s.grants().check_new(Class::Modify, &path).map_err(denied)?;
    free(&path)?;
    Ok(path)
}

/// A name nothing may be given: `pyvenv.cfg` would make its folder a virtual
/// environment, hiding all of it.
fn barred(name: &OsStr) -> bool {
    excluded(Path::new(name)) || name.eq_ignore_ascii_case("pyvenv.cfg")
}

/// The model chooses new names: one must not look like something else in the
/// approval prompt.
fn readable(path: &Path, names: &[&OsStr]) -> Result<(), Refusal> {
    if path.as_os_str().len() > 1024 {
        return Err(Refusal::Missing("the new path is too long".into()));
    }
    for name in names {
        plain(&name.to_string_lossy())?;
    }
    Ok(())
}

/// Refuses blank and invisible characters.
fn plain(name: &str) -> Result<(), Refusal> {
    let mut run = 0;
    let misleading = name.chars().any(|c| {
        run = if c.is_whitespace() { run + 1 } else { 0 };
        run >= 3
            || (c.is_whitespace() && !c.is_ascii())
            || matches!(c, '\u{ad}' | '\u{34f}' | '\u{115f}' | '\u{1160}' | '\u{180e}'
                | '\u{200b}'..='\u{200f}' | '\u{2028}'..='\u{202f}'
                | '\u{2060}'..='\u{2064}' | '\u{206a}'..='\u{206f}' | '\u{2800}'
                | '\u{3164}' | '\u{feff}' | '\u{ffa0}' | '\u{fff9}'..='\u{fffb}'
                | '\u{e0000}'..='\u{e007f}')
    });
    if misleading {
        return Err(refused("this name could mislead the approval prompt", name));
    }
    Ok(())
}

fn free(path: &Path) -> Result<(), Refusal> {
    match fs::symlink_metadata(path) {
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(()),
        Err(e) => Err(missing(e)),
        Ok(_) => Err(Refusal::Missing("the destination already exists".into())),
    }
}

fn switch(s: &Scope, branch: &str) -> Result<ToolCall, Refusal> {
    repo(s)?;
    s.grants()
        .check(Class::Modify, s.dir())
        .map_err(|e| Refusal::Missing(format!("changing this folder is not allowed: {e}")))?;
    let branch = valid(s, branch)?;
    let commit = tip(s, &branch)?;
    let head = out(s, &["symbolic-ref", "-q", "HEAD"])
        .map_err(|_| Refusal::Missing("HEAD is detached".into()))?;
    let from_branch = head
        .strip_prefix("refs/heads/")
        .ok_or_else(|| Refusal::Missing("HEAD is not on a branch".into()))?
        .to_string();
    if branch == from_branch {
        return Err(refused("already on that branch", &branch));
    }
    let from_commit = tip(s, &from_branch)?;
    Ok(ToolCall::GitSwitch {
        repo: s.dir().into(),
        path: s.dir().into(),
        branch,
        commit,
        from_branch,
        from_commit,
    })
}

/// A branch name that is safe as a git argument.
fn valid(s: &Scope, branch: &str) -> Result<String, Refusal> {
    let full = format!("refs/heads/{branch}");
    if branch.starts_with('-') || out(s, &["check-ref-format", &full]).is_err() {
        return Err(refused("not a branch name", branch));
    }
    Ok(branch.into())
}

/// The commit an existing branch is at.
fn tip(s: &Scope, branch: &str) -> Result<String, Refusal> {
    let full = format!("refs/heads/{branch}");
    out(s, &["show-ref", "--verify", "--hash", &full])
        .map_err(|_| refused("there is no such branch or commit", branch))
}

fn out(s: &Scope, args: &[&str]) -> Result<String, Refusal> {
    let args: Vec<&OsStr> = args.iter().map(OsStr::new).collect();
    let mut out = git::run(s.dir(), &args).map_err(missing)?;
    if out.last() == Some(&b'\n') {
        out.pop();
    }
    String::from_utf8(out).map_err(|_| Refusal::Missing("a branch name is not UTF-8".into()))
}

fn refused(why: &str, what: &str) -> Refusal {
    Refusal::Missing(format!("{why}: {}", escape(what.as_bytes())))
}

fn denied(e: Denied) -> Refusal {
    match e {
        Denied::Protected(_) | Denied::ProtectedUnresolvable(_) => Refusal::Excluded,
        e => missing(e),
    }
}
