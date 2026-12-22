//! What a project looks like now. Read commands only; file content is hashed, never kept.

use crate::programs::programs;
use crate::{DirtyFile, Error, Head, Snapshot, State, Worktree, VERSION};
use mosaic_broker::grants::Grants;
use mosaic_contracts::Class;
use mosaic_executor::git;
use sha2::{Digest, Sha256};
use std::ffi::{OsStr, OsString};
use std::fs::{self, File};
use std::io::{self, ErrorKind, Read};
use std::os::unix::ffi::{OsStrExt, OsStringExt};
use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
use std::path::{Path, PathBuf};

/// Capture the project `dir` belongs to.
pub fn capture(grants: &Grants, dir: &Path) -> Result<Snapshot, Error> {
    // Checked before git runs in it: repo-local config can run commands.
    let dir = grants.check(Class::Read, dir)?;
    let not_plain = || {
        Error::Refused("not a plain git project (bare, submodule or separate git directory)".into())
    };
    // A symlinked `.git` would answer for whatever repository it points at.
    let top = line(run(&dir, &["rev-parse", "--show-toplevel"])?);
    let dot_git = Path::new(OsStr::from_bytes(&top)).join(".git");
    if fs::symlink_metadata(dot_git).map_or(true, |m| m.is_symlink()) {
        return Err(not_plain());
    }
    let mut records = records(&dir)?;
    let main = records
        .first()
        .filter(|r| fs::symlink_metadata(r.path.join(".git")).is_ok_and(|m| m.is_dir()))
        .ok_or_else(not_plain)?;
    let project = grants.check(Class::Read, &main.path)?;
    if main.commit.bytes().all(|b| b == b'0') {
        return Err(Error::Refused("repository has no commits yet".into()));
    }
    // A file or link where a worktree was stays, unchecked: it is not a missing folder.
    records
        .retain(|r| !fs::symlink_metadata(&r.path).is_err_and(|e| e.kind() == ErrorKind::NotFound));
    for r in &mut records {
        // Never through a link: it would record the target instead.
        if fs::symlink_metadata(&r.path).is_ok_and(|m| m.is_symlink()) {
            continue;
        }
        if let Ok(p) = r.path.canonicalize() {
            r.path = p;
        }
    }
    let paths: Vec<PathBuf> = records.iter().map(|r| r.path.clone()).collect();
    let mut worktrees = Vec::new();
    for (i, path) in paths.iter().enumerate() {
        let state = if i == 0 {
            Some(state(&project, &paths)?)
        } else if grants.check(Class::Read, path).is_ok_and(|c| &c == path)
            && links_into(path, &project)
        {
            state(path, &paths).ok()
        } else {
            None
        };
        worktrees.push(Worktree {
            path: path.clone().into_os_string(),
            state,
        });
    }
    // Every path is a root, so a program in an unchecked nested worktree is not counted for main.
    let found = programs(Path::new("/proc"), &paths, std::process::id());
    for (w, path) in worktrees.iter_mut().zip(&paths) {
        if let Some(state) = &mut w.state {
            let here = found.iter().filter(|(root, _)| root == path);
            state.programs = here.map(|(_, p)| p.clone()).collect();
        }
    }
    Ok(Snapshot {
        version: VERSION,
        project: project.into_os_string(),
        worktrees,
    })
}

/// Whether the `.git` file of the linked worktree at `path` leads into this
/// project. Read before git runs there, or it reports another repository.
pub(crate) fn links_into(path: &Path, project: &Path) -> bool {
    let file = path.join(".git");
    // A regular file only: a directory or symlink is something else, a FIFO would hang.
    if !fs::symlink_metadata(&file).is_ok_and(|m| m.is_file()) {
        return false;
    }
    let Ok(text) = fs::read(&file) else {
        return false;
    };
    let text = line(text);
    let Some(gitdir) = text.strip_prefix(b"gitdir: ") else {
        return false;
    };
    let gitdir = path.join(OsStr::from_bytes(gitdir)).canonicalize();
    gitdir.is_ok_and(|g| g.parent() == Some(&project.join(".git/worktrees")))
}

/// One entry of git's worktree list.
pub(crate) struct Record {
    pub path: PathBuf,
    pub head: Head,
    pub commit: String,
    pub locked: bool,
}

pub(crate) fn run(dir: &Path, args: &[&str]) -> Result<Vec<u8>, Error> {
    let args: Vec<&OsStr> = args.iter().map(OsStr::new).collect();
    Ok(git::run(dir, &args)?)
}

/// Git's one-line output without its newline.
fn line(mut out: Vec<u8>) -> Vec<u8> {
    if out.last() == Some(&b'\n') {
        out.pop();
    }
    out
}

fn head_of(name: &[u8]) -> Head {
    match name.strip_prefix(b"refs/heads/") {
        Some(b) => Head::Branch(OsString::from_vec(b.to_vec())),
        None => Head::Detached,
    }
}

/// Every worktree of `repo`, main first.
pub(crate) fn records(repo: &Path) -> Result<Vec<Record>, Error> {
    let out = run(repo, &["worktree", "list", "--porcelain", "-z"])?;
    let mut records: Vec<Record> = Vec::new();
    for field in out.split(|b| *b == 0) {
        if let Some(p) = field.strip_prefix(b"worktree ") {
            records.push(Record {
                path: PathBuf::from(OsString::from_vec(p.to_vec())),
                head: Head::Detached,
                commit: String::new(),
                locked: false,
            });
        } else if let Some(r) = records.last_mut() {
            if let Some(c) = field.strip_prefix(b"HEAD ") {
                r.commit = String::from_utf8_lossy(c).into_owned();
            } else if let Some(b) = field.strip_prefix(b"branch ") {
                r.head = head_of(b);
            } else if field == b"locked" || field.starts_with(b"locked ") {
                r.locked = true;
            }
        }
    }
    Ok(records)
}

/// The state of the worktree at canonical `path`; `others` is every worktree path.
pub(crate) fn state(path: &Path, others: &[PathBuf]) -> Result<State, Error> {
    // A folder that lost its `.git` would otherwise answer for an enclosing repository.
    let top = line(run(path, &["rev-parse", "--show-toplevel"])?);
    let top = Path::new(OsStr::from_bytes(&top)).canonicalize();
    if !top.is_ok_and(|t| t == path) {
        return Err(Error::Refused(format!(
            "not a worktree root: {}",
            path.display()
        )));
    }
    let commit = line(run(path, &["rev-parse", "HEAD"])?);
    let head = line(run(path, &["rev-parse", "--symbolic-full-name", "HEAD"])?);
    let args = [
        "status",
        "--porcelain",
        "-z",
        "--untracked-files=all",
        "--no-renames",
        // Config can otherwise hide a modified submodule.
        "--ignore-submodules=none",
    ]
    .map(OsStr::new);
    let (status, warnings) = git::run_with_stderr(path, &args)?;
    // git exits 0 here, leaving the folder's files out.
    let warnings = String::from_utf8_lossy(&warnings);
    if let Some(w) = warnings
        .lines()
        .find(|l| l.starts_with("warning: could not open directory"))
    {
        return Err(Error::Refused(w.into()));
    }
    let mut files = Vec::new();
    for entry in status.split(|b| *b == 0).filter(|e| e.len() > 3) {
        let (code, name) = (&entry[..2], Path::new(OsStr::from_bytes(&entry[3..])));
        let full = path.join(name);
        if code == b"??" && others.iter().any(|o| o != path && *o == full) {
            continue;
        }
        files.push(DirtyFile {
            path: name.as_os_str().to_owned(),
            status: String::from_utf8_lossy(code).into_owned(),
            sha256: hash(&full),
        });
    }
    // `status` omits edits to assume-unchanged (lowercase tag) and skip-worktree (`S`) files.
    let hidden = run(path, &["ls-files", "-v", "-z"])?
        .split(|b| *b == 0)
        .any(|f| {
            f.first()
                .is_some_and(|t| t.is_ascii_lowercase() || *t == b'S')
        });
    Ok(State {
        head: head_of(&head),
        commit: String::from_utf8_lossy(&commit).into_owned(),
        files,
        hidden,
        programs: Vec::new(),
    })
}

/// sha256 of a regular file, or of a symlink's target path. `None` for anything
/// else, anything unreadable, and anything reached through a symlinked folder.
pub(crate) fn hash(p: &Path) -> Option<String> {
    let parent = p.parent()?;
    if parent.canonicalize().ok()? != parent {
        return None;
    }
    let m = fs::symlink_metadata(p).ok()?;
    let mut h = Sha256::new();
    if m.is_symlink() {
        h.update(fs::read_link(p).ok()?.as_os_str().as_bytes());
    } else if m.is_file() {
        // O_NONBLOCK (Linux, x86 and arm): a FIFO swapped in after the stat must not hang.
        let file = File::options()
            .read(true)
            .custom_flags(0o4000)
            .open(p)
            .ok()?;
        // Refuse if the name was swapped between the stat and the open.
        let opened = file.metadata().ok()?;
        if (opened.dev(), opened.ino()) != (m.dev(), m.ino()) {
            return None;
        }
        update(&mut h, file).ok()?;
    } else {
        return None;
    }
    Some(h.finalize().iter().map(|b| format!("{b:02x}")).collect())
}

fn update(h: &mut Sha256, mut from: impl Read) -> io::Result<()> {
    let mut buf = vec![0; 64 * 1024];
    loop {
        match from.read(&mut buf)? {
            0 => return Ok(()),
            n => h.update(&buf[..n]),
        }
    }
}
