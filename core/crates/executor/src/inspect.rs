//! Read-only checks on a repository and its worktrees, shared by the restore
//! report and the executor so the two cannot disagree.

use crate::git::run as git;
use crate::ExecError;
use std::collections::BTreeSet;
use std::ffi::{OsStr, OsString};
use std::fs;
use std::io::ErrorKind;
use std::os::unix::ffi::{OsStrExt, OsStringExt};
use std::path::{Path, PathBuf};

/// Files in a worktree's record folder that mean git is in the middle of something.
pub const UNFINISHED: [&str; 9] = [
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

/// One entry of git's worktree list.
pub struct Record {
    pub path: PathBuf,
    /// `None`: detached.
    pub branch: Option<OsString>,
    pub commit: String,
    pub locked: bool,
}

/// Every worktree of `repo`, main first.
pub fn records(repo: &Path) -> Result<Vec<Record>, ExecError> {
    let args = ["worktree", "list", "--porcelain", "-z"].map(OsStr::new);
    let out = git(repo, &args)?;
    let mut records: Vec<Record> = Vec::new();
    for field in out.split(|b| *b == 0) {
        if let Some(p) = field.strip_prefix(b"worktree ") {
            records.push(Record {
                path: PathBuf::from(OsString::from_vec(p.to_vec())),
                branch: None,
                commit: String::new(),
                locked: false,
            });
        } else if let Some(r) = records.last_mut() {
            if let Some(c) = field.strip_prefix(b"HEAD ") {
                r.commit = String::from_utf8_lossy(c).into_owned();
            } else if let Some(b) = field.strip_prefix(b"branch refs/heads/") {
                r.branch = Some(OsString::from_vec(b.to_vec()));
            } else if field == b"locked" || field.starts_with(b"locked ") {
                r.locked = true;
            }
        }
    }
    Ok(records)
}

/// Branches held by a rebase or bisect, with the worktree holding each. Such a
/// worktree is listed as detached. Unreadable files are skipped: git itself
/// refuses a held branch.
pub fn busy(project: &Path) -> Vec<(PathBuf, OsString)> {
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

/// Whether the `.git` file of the linked worktree at `path` leads into this
/// project. Read before git runs there, or it reports another repository.
pub fn links_into(path: &Path, project: &Path) -> bool {
    let gitdir = git_dir(path).and_then(|g| g.canonicalize().ok());
    gitdir.is_some_and(|g| g.parent() == Some(&project.join(".git/worktrees")))
}

/// The git folder of the worktree at `path`: its `.git` folder, or the one its
/// `.git` file names. `None`: there is neither, or it could not be read.
pub fn git_dir(path: &Path) -> Option<PathBuf> {
    let file = path.join(".git");
    let found = fs::symlink_metadata(&file).ok()?;
    if found.is_dir() {
        return Some(file);
    }
    // A regular file only: a symlink is something else, a FIFO would hang.
    if !found.is_file() {
        return None;
    }
    let text = fs::read(&file).ok()?;
    // git strips every trailing CR and LF.
    let end = text.iter().rposition(|b| !matches!(b, b'\r' | b'\n'))?;
    let gitdir = text[..=end].strip_prefix(b"gitdir: ")?;
    Some(path.join(OsStr::from_bytes(gitdir)))
}

/// Whether git is in the middle of something in the worktree at `path`. Cannot
/// tell counts as unfinished.
pub fn unfinished(path: &Path) -> bool {
    let Some(dir) = git_dir(path) else {
        return true;
    };
    UNFINISHED
        .iter()
        .any(|mark| exists(&dir.join(mark)) != Ok(false))
}

/// Whether the work tree at `root` has files marked assume-unchanged (lowercase
/// tag) or skip-worktree (`S`): `status` omits their edits.
pub fn hides_edits(root: &Path) -> Result<bool, ExecError> {
    let out = git(root, &["ls-files", "-v", "-z"].map(OsStr::new))?;
    Ok(out.split(|b| *b == 0).any(|f| {
        f.first()
            .is_some_and(|t| t.is_ascii_lowercase() || *t == b'S')
    }))
}

/// Refuses if a submodule of `root`, at any depth, leads outside the
/// repository: git run there would read that other one. `root` is canonical.
pub fn check_submodules(root: &Path) -> Result<(), ExecError> {
    let common = rev_parse(root, "--git-common-dir")?;
    submodules_within(root, root, &common)
}

/// A folder `rev-parse` names, canonical.
fn rev_parse(dir: &Path, what: &str) -> Result<PathBuf, ExecError> {
    let args = ["rev-parse", "--path-format=absolute", what].map(OsStr::new);
    let out = git(dir, &args)?;
    let path = Path::new(OsStr::from_bytes(out.strip_suffix(b"\n").unwrap_or(&out)));
    path.canonicalize()
        .map_err(|e| ExecError::Io(path.to_path_buf(), e))
}

/// Whether git run in the submodule at `sub` stays there and in this repository.
fn stays_inside(sub: &Path, common: &Path) -> Result<bool, ExecError> {
    let own = sub.join(".git");
    // Read first; `None` for a symlinked `.git` or anything but a file or folder.
    let dir = git_dir(sub).and_then(|g| g.canonicalize().ok());
    if !dir.is_some_and(|g| g == own || g.starts_with(common)) {
        return Ok(false);
    }
    // Then ask git: `core.worktree`, a `commondir` file, or a `.git` folder it
    // does not accept (it then searches upwards) all lead elsewhere.
    let top = rev_parse(sub, "--show-toplevel")?;
    let shared = rev_parse(sub, "--git-common-dir")?;
    Ok(top == sub && (shared == own || shared.starts_with(common)))
}

fn submodules_within(root: &Path, dir: &Path, common: &Path) -> Result<(), ExecError> {
    let out = git(dir, &["ls-files", "-s", "-z"].map(OsStr::new))?;
    for entry in out.split(|b| *b == 0) {
        // `<mode> <id> <stage>\t<path>`
        let Some(tab) = entry.iter().position(|b| *b == b'\t') else {
            continue;
        };
        if !entry.starts_with(b"160000 ") {
            continue;
        }
        let sub = dir.join(OsStr::from_bytes(&entry[tab + 1..]));
        // Only a hand-written index names "."; entering it would never end.
        if sub == dir {
            return Err(ExecError::Refused(
                "the index names a folder as its own submodule".into(),
            ));
        }
        // Missing, or reached through a symlink: git does not enter it.
        if !sub.canonicalize().is_ok_and(|c| c == sub) {
            continue;
        }
        // No `.git`: git does not enter it.
        if fs::symlink_metadata(sub.join(".git")).is_err_and(|e| e.kind() == ErrorKind::NotFound) {
            continue;
        }
        if !stays_inside(&sub, common)? {
            let name = sub.strip_prefix(root).unwrap_or(&sub);
            return Err(ExecError::Refused(format!(
                "submodule {} points outside this repository",
                name.display()
            )));
        }
        submodules_within(root, &sub, common)?;
    }
    Ok(())
}

/// What clearing git's leftover record of a missing worktree would discard.
/// `Err(Some)`: the record's config is refused. `Err(None)`: it could not be read.
pub fn record_holds(
    project: &Path,
    left: &Record,
    branch: &OsStr,
) -> Result<Option<&'static str>, Option<ExecError>> {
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
        .map_err(|_| None)?
        .filter_map(|e| Some(e.ok()?.path()))
        .find(|f| names_it(f))
        .ok_or(None)?;
    // An unfinished operation is named even over another branch: a rebase detaches.
    let discards = would_discard(project, &folder);
    if matches!(discards, Ok(Some("unfinished operation"))) {
        return discards;
    }
    if left.branch.as_deref() != Some(branch) {
        return Ok(Some("another branch"));
    }
    if let Some(what) = discards? {
        return Ok(Some(what));
    }
    let (_, last) = logged(&folder.join("logs/HEAD")).map_err(|()| None)?;
    let mut git_dir = OsString::from("--git-dir=");
    git_dir.push(&folder);
    let mut args = vec![git_dir.as_os_str()];
    // Config can otherwise hide a staged submodule.
    let diff = [
        "diff",
        "--cached",
        "--name-only",
        "--ignore-submodules=none",
        "--no-ext-diff",
        "--no-textconv",
    ];
    args.extend(diff.map(OsStr::new));
    let differs = |from: &OsStr| {
        let mut args = args.clone();
        args.push(from);
        git(project, &args)
            .map(|out| !out.is_empty())
            .map_err(config_refusal)
    };
    // A branch that advanced elsewhere leaves the index at the last commit made
    // or checked out here: nothing staged.
    let staged = differs(OsStr::new("HEAD"))?
        && match &last {
            Some(id) => differs(id)?,
            None => true,
        };
    Ok(staged.then_some("staged changes"))
}

/// What only the worktree whose git folder is `git_dir` holds, so removing it
/// would discard. `Err(Some)`: a config is refused. `Err(None)`: cannot tell.
pub fn would_discard(
    project: &Path,
    git_dir: &Path,
) -> Result<Option<&'static str>, Option<ExecError>> {
    let cannot_tell = |()| None;
    for mark in UNFINISHED {
        if exists(&git_dir.join(mark)).map_err(cannot_tell)? {
            return Ok(Some("unfinished operation"));
        }
    }
    if exists(&git_dir.join("modules")).map_err(cannot_tell)? {
        return Ok(Some("submodule repositories"));
    }
    if holds_a_file(&git_dir.join("refs")).map_err(cannot_tell)? {
        return Ok(Some("private refs"));
    }
    let (mut commits, _) = logged(&git_dir.join("logs/HEAD")).map_err(cannot_tell)?;
    commits.extend(orig_head(&git_dir.join("ORIG_HEAD")).map_err(cannot_tell)?);
    // A detached HEAD is in no log when logging is off.
    let head = read_if_there(&git_dir.join("HEAD"))
        .map_err(cannot_tell)?
        .ok_or(None)?;
    if !head.starts_with(b"ref: ") {
        commits.extend(commit_id(head.trim_ascii_end()).map_err(cannot_tell)?);
    }
    Ok(unheld(project, &commits)?.then_some("commits no branch holds"))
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

/// The text of `p`; `None` if there is no such file.
fn read_if_there(p: &Path) -> Result<Option<Vec<u8>>, ()> {
    if !exists(p)? {
        return Ok(None);
    }
    // A regular file only: a FIFO would hang.
    if !fs::symlink_metadata(p).map_err(drop)?.is_file() {
        return Err(());
    }
    fs::read(p).map(Some).map_err(drop)
}

/// A commit id from a record file; `None` for all zeros, which stands for no commit.
fn commit_id(id: &[u8]) -> Result<Option<OsString>, ()> {
    // Checked: these become git arguments.
    if !matches!(id.len(), 40 | 64) || !id.iter().all(u8::is_ascii_hexdigit) {
        return Err(());
    }
    Ok(id
        .iter()
        .any(|b| *b != b'0')
        .then(|| OsString::from_vec(id.to_vec())))
}

/// Every commit the HEAD log names, and the one its last entry moved to.
fn logged(log: &Path) -> Result<(BTreeSet<OsString>, Option<OsString>), ()> {
    let mut commits = BTreeSet::new();
    let mut last = None;
    let text = read_if_there(log)?.unwrap_or_default();
    for line in text.split(|b| *b == b'\n').filter(|l| !l.is_empty()) {
        // `<old> <new> <who> ...`
        for (i, id) in line.split(|b| *b == b' ').take(2).enumerate() {
            let id = commit_id(id)?;
            if i == 1 {
                last.clone_from(&id);
            }
            commits.extend(id);
        }
    }
    Ok((commits, last))
}

/// The commit `ORIG_HEAD` names, if the file is there.
fn orig_head(file: &Path) -> Result<Option<OsString>, ()> {
    match read_if_there(file)? {
        Some(text) => commit_id(text.strip_suffix(b"\n").unwrap_or(&text)),
        None => Ok(None),
    }
}

/// Whether any of `commits` is reached by no branch, tag or remote.
fn unheld(project: &Path, commits: &BTreeSet<OsString>) -> Result<bool, Option<ExecError>> {
    // With no commits given, `--not` alone is a usage error.
    if commits.is_empty() {
        return Ok(false);
    }
    // shortcut: a log too long for one command line reads as not checked.
    let mut args = vec![OsStr::new("rev-list"), OsStr::new("--max-count=1")];
    args.extend(commits.iter().map(OsString::as_os_str));
    args.extend(["--not", "--branches", "--tags", "--remotes"].map(OsStr::new));
    git(project, &args)
        .map(|out| !out.is_empty())
        .map_err(config_refusal)
}

/// Keeps a config refusal, so the key is named; other errors read as "cannot tell".
fn config_refusal(e: ExecError) -> Option<ExecError> {
    matches!(e, ExecError::ConfigRunsProgram(_)).then_some(e)
}
