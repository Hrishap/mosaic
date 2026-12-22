//! What a project looks like now. Read commands only; file content is hashed, never kept.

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

/// Capture the project `dir` belongs to. Programs are left empty.
pub fn capture(grants: &Grants, dir: &Path) -> Result<Snapshot, Error> {
    // Checked before git runs in it: repo-local config can run commands.
    let dir = grants.check(Class::Read, dir)?;
    let mut records = records(&dir)?;
    let main = records
        .first()
        .filter(|r| r.path.join(".git").is_dir())
        .ok_or_else(|| {
            Error::Refused(
                "not a plain git project (bare, submodule or separate git directory)".into(),
            )
        })?;
    let project = grants.check(Class::Read, &main.path)?;
    if main.commit.bytes().all(|b| b == b'0') {
        return Err(Error::Refused("repository has no commits yet".into()));
    }
    records.retain(|r| match fs::symlink_metadata(&r.path) {
        Ok(m) => m.is_dir(),
        Err(e) => e.kind() != ErrorKind::NotFound,
    });
    for r in &mut records {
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
            // A linked worktree has a `.git` file; a directory is some other repository.
            && !path.join(".git").is_dir()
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
    Ok(Snapshot {
        version: VERSION,
        project: project.into_os_string(),
        worktrees,
    })
}

/// One entry of git's worktree list.
// shortcut: `head` and `locked` are unread until the restore plan (part 2a, task 5).
#[allow(dead_code)]
pub(crate) struct Record {
    pub path: PathBuf,
    pub head: Head,
    pub commit: String,
    pub locked: bool,
}

fn run(dir: &Path, args: &[&str]) -> Result<Vec<u8>, Error> {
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
    let status = run(
        path,
        &[
            "status",
            "--porcelain",
            "-z",
            "--untracked-files=all",
            "--no-renames",
        ],
    )?;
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
fn hash(p: &Path) -> Option<String> {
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
