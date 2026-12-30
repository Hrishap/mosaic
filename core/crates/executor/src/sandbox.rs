//! Runs a command from an untrusted project inside `bwrap`. There is no
//! unsandboxed fallback: if `bwrap` cannot do it, nothing runs.

use std::ffi::{OsStr, OsString};
use std::fs;
use std::io::{self, PipeReader, Read};
use std::os::fd::AsRawFd;
use std::os::unix::ffi::OsStrExt;
use std::os::unix::fs::{MetadataExt, PermissionsExt};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, ExitStatus, Stdio};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::time::{Duration, Instant};

pub struct Spec<'a> {
    /// Canonical project folder, writable.
    pub dir: &'a Path,
    /// Writable, becomes `HOME`; made if absent.
    pub cache: &'a Path,
    /// The real home, for the toolchain folders.
    pub home: &'a Path,
    /// `PATH` inside.
    pub path: &'a [PathBuf],
    pub argv: &'a [String],
    pub network: bool,
}

/// A run that sees only what is listed: no project, no home.
///
/// A listed path must not lie below a `write` folder, except as its direct child
/// listed in every run: the program could swap a folder above it for a link. A
/// `write` folder inside a `read` one ends up read-only.
pub struct Closed<'a> {
    /// Shown read-only.
    pub read: &'a [PathBuf],
    /// Writable; made if absent.
    pub write: &'a [PathBuf],
    /// The whole environment.
    pub env: &'a [(&'a str, OsString)],
    pub cwd: &'a Path,
    pub argv: &'a [String],
    pub network: bool,
}

/// The only parts of the real home that are visible, read-only.
pub const TOOL_HOMES: [&str; 5] = [".cargo/bin", ".rustup", ".nvm", ".pyenv", crate::tools::DIR];

const SYSTEM: [&str; 8] = [
    "/usr", "/bin", "/sbin", "/lib", "/lib32", "/lib64", "/etc", "/opt",
];

/// Whether `path`, with links resolved, is mounted for a user with `home`.
pub fn visible(path: &Path, home: &Path) -> bool {
    SYSTEM.iter().any(|p| path.starts_with(p))
        || TOOL_HOMES.iter().any(|t| path.starts_with(home.join(t)))
}

/// Where the sandbox gets the shell that is its pid 1. The step runs under it,
/// as whoever is pid 1 can clear the signal that ends the sandbox with `bwrap`.
const PID1: &str = "/.mosaic-pid1/sh";
/// The `exit` keeps the shell from `exec`ing the step in its own place. The
/// step's arguments are only ever `"$@"`.
const WAIT: &str = r#"exec </dev/null; "$@"; exit $?"#;

/// Cleared here as well as by `--clearenv`, which does not cover bwrap's own
/// processes: their environment can be read from `/proc` if one is inside.
fn bwrap() -> Command {
    let mut c = Command::new("bwrap");
    c.env_clear().env("PATH", "/usr/bin:/bin");
    c
}

pub fn available() -> Result<(), String> {
    let out = bwrap()
        .args(["--unshare-all", "--ro-bind", "/", "/", "true"])
        .stdin(Stdio::null())
        .output()
        .map_err(|e| format!("bwrap cannot be run: {e}"))?;
    if out.status.success() {
        return Ok(());
    }
    Err(format!(
        "bwrap cannot make a sandbox: {}",
        String::from_utf8_lossy(&out.stderr).trim()
    ))
}

fn refused(why: &str) -> io::Error {
    io::Error::other(why.to_string())
}

/// The refusals of [`run`] for the folder itself that can be told without
/// running or changing anything. `dir` is canonical.
pub fn check(dir: &Path, cache: &Path) -> io::Result<()> {
    apart(cache, dir)?;
    let git = OsStr::new(".git");
    match dir.join(git).symlink_metadata() {
        Ok(m) if m.is_symlink() => Err(refused(".git is a symlink; not run")),
        Ok(m) if !m.is_dir() && !m.is_file() => {
            Err(refused(".git is not a file or a folder; not run"))
        }
        Ok(_) => cased(dir, git),
        // Any name with a letter shows how the folder compares names.
        Err(e) if e.kind() == io::ErrorKind::NotFound => {
            fs::read_dir(dir)?.try_for_each(|e| cased(dir, &e?.file_name()))
        }
        Err(e) => Err(e),
    }
}

/// A writable cache inside the project, or the reverse, could be swapped for a
/// link that the next step would follow out of the sandbox.
fn apart(cache: &Path, dir: &Path) -> io::Result<()> {
    if cache.starts_with(dir) || dir.starts_with(cache) {
        return Err(refused("the cache and the project folder overlap"));
    }
    Ok(())
}

/// Refuses if `name` in `dir` answers to another letter case: the mount that
/// protects `.git` covers only that exact name.
fn cased(dir: &Path, name: &OsStr) -> io::Result<()> {
    let other: Vec<u8> = name
        .as_bytes()
        .iter()
        .map(|b| match b.is_ascii_lowercase() {
            true => b.to_ascii_uppercase(),
            false => b.to_ascii_lowercase(),
        })
        .collect();
    if other == name.as_bytes() {
        return Ok(());
    }
    let real = dir.join(name).symlink_metadata()?;
    if let Ok(m) = dir.join(OsStr::from_bytes(&other)).symlink_metadata() {
        if id(&m) == id(&real) {
            return Err(refused(
                "this folder ignores letter case, so .git cannot be protected; not run",
            ));
        }
    }
    Ok(())
}

/// Run `spec.argv`, passing stdout and stderr to `out` in the order written.
pub fn run(spec: &Spec, out: &mut dyn FnMut(&[u8])) -> io::Result<ExitStatus> {
    fs::create_dir_all(spec.cache)?;
    let (cache, dir) = (spec.cache.canonicalize()?, spec.dir.canonicalize()?);
    apart(&cache, &dir)?;
    // Another run removing its empty `.git` would also remove the mount that
    // protects this one.
    let lock = fs::File::open(&dir)?;
    lock.try_lock()
        .map_err(|_| refused("another step is running in this project"))?;
    let status = locked(spec, out);
    // Closing alone is not enough: a child forked by another thread holds a
    // copy of the descriptor until it execs, and the lock with it.
    lock.unlock()?;
    status
}

fn locked(spec: &Spec, out: &mut dyn FnMut(&[u8])) -> io::Result<ExitStatus> {
    let git = spec.dir.join(".git");
    // Absent, or left empty by a run that was killed: ours to remove after.
    let ours = match git.symlink_metadata() {
        Ok(m) if m.is_symlink() => return Err(refused(".git is a symlink; not run")),
        Ok(m) if m.is_dir() => fs::read_dir(&git)?.next().is_none(),
        Ok(m) if m.is_file() => false,
        Ok(_) => return Err(refused(".git is not a file or a folder; not run")),
        Err(e) if e.kind() == io::ErrorKind::NotFound => {
            fs::create_dir(&git)?;
            true
        }
        Err(e) => return Err(e),
    };
    let status = repos(spec.dir, None, out).and_then(|found| {
        let status = sandboxed(spec, &git, ours, &found, out);
        // Whatever happened: a `.git` made or moved by the step would be run
        // by the next `git status` on the host (a gitlink is enough).
        repos(spec.dir, Some(&found), out)?;
        status
    });
    if ours {
        // Only removes an empty folder; a failed removal is retried next run.
        let _ = fs::remove_dir(&git);
    }
    status
}

/// A nested `.git` by path, device and inode.
pub type Repo = (PathBuf, u64, u64);

/// Every `.git` below `dir` except the root's own, following no links. Without
/// `known`, a `.git` symlink is an error. With it, any `.git` not in `known` is
/// renamed, never deleted. A failure is returned after the rest is walked.
///
/// One folder is held open at a time and its entries are named through it, so
/// neither the length of a path nor the depth of the tree limits the walk. Only
/// call this while nothing is running in the sandbox.
pub fn repos(
    dir: &Path,
    known: Option<&[Repo]>,
    out: &mut dyn FnMut(&[u8]),
) -> io::Result<Vec<Repo>> {
    let mut found = Vec::new();
    let mut failed = None;
    let root = fs::symlink_metadata(dir)?;
    let mut here = enter(dir, id(&root)).map_err(|e| hidden(dir, e))?;
    // The real path of `here`, for messages, `known` and the mounts.
    let mut path = dir.to_path_buf();
    // For `here` and each folder above it: its id and the folders still to walk.
    let mut levels = vec![(id(&root), Vec::new())];
    let mut entered = true;
    while let Some((_, todo)) = levels.last_mut() {
        if entered {
            entered = false;
            let entries = list(&through(&here)).unwrap_or_else(|e| {
                failed.get_or_insert_with(|| hidden(&path, e));
                Vec::new()
            });
            for (name, meta) in entries {
                if name != ".git" {
                    if meta.is_dir() {
                        todo.push((name, id(&meta)));
                    }
                    continue;
                }
                if path == dir {
                    continue;
                }
                let repo = (path.join(&name), meta.dev(), meta.ino());
                match known {
                    None if meta.is_symlink() => {
                        failed.get_or_insert_with(|| {
                            at(&repo.0, refused(".git is a symlink; not run"))
                        });
                    }
                    Some(known) if !known.contains(&repo) => match set_aside(&through(&here)) {
                        Ok(new) => {
                            let renamed = path.join(&new);
                            out(format!(
                                "mosaic: the step made {:?}; renamed to {renamed:?}\n",
                                repo.0
                            )
                            .as_bytes());
                            // The new name is a legal path, so look inside as well.
                            if meta.is_dir() {
                                todo.push((new, id(&meta)));
                            }
                        }
                        Err(e) => {
                            failed.get_or_insert_with(|| hidden(&repo.0, e));
                        }
                    },
                    _ => found.push(repo),
                }
            }
        }
        if let Some((name, child)) = todo.pop() {
            match enter(&through(&here).join(&name), child) {
                Ok(folder) => {
                    here = folder;
                    path.push(name);
                    levels.push((child, Vec::new()));
                    entered = true;
                }
                Err(e) => {
                    failed.get_or_insert_with(|| hidden(&path.join(name), e));
                }
            }
        } else {
            levels.pop();
            if let Some((parent, _)) = levels.last() {
                here = enter(&through(&here).join(".."), *parent).map_err(|e| hidden(&path, e))?;
                path.pop();
            }
        }
    }
    failed.map_or(Ok(found), Err)
}

fn id(m: &fs::Metadata) -> (u64, u64) {
    (m.dev(), m.ino())
}

/// A short name for an open folder, whatever the length of its real path.
fn through(folder: &fs::File) -> PathBuf {
    PathBuf::from(format!("/proc/self/fd/{}", folder.as_raw_fd()))
}

/// Open a folder and check it is the one expected, so no link was followed.
fn enter(folder: &Path, expected: (u64, u64)) -> io::Result<fs::File> {
    let file = fs::File::open(folder).or_else(|_| {
        unlock(folder)?;
        fs::File::open(folder)
    })?;
    let m = file.metadata()?;
    if !m.is_dir() || id(&m) != expected {
        return Err(refused("the folder changed while it was being checked"));
    }
    Ok(file)
}

fn at(path: &Path, e: io::Error) -> io::Error {
    io::Error::new(e.kind(), format!("{path:?}: {e}"))
}

fn hidden(path: &Path, e: io::Error) -> io::Error {
    let why = "steps cannot run because a hidden .git could not be ruled out";
    io::Error::new(e.kind(), format!("{why}: {path:?}: {e}"))
}

/// Give the owner back the rights a step may have taken away.
pub(crate) fn unlock(folder: &Path) -> io::Result<()> {
    let mut p = fs::metadata(folder)?.permissions();
    p.set_mode(p.mode() | 0o700);
    fs::set_permissions(folder, p)
}

fn list(folder: &Path) -> io::Result<Vec<(OsString, fs::Metadata)>> {
    let read = || {
        // Fails without search permission, even when the folder is empty; the
        // walk needs it to come back up.
        fs::metadata(folder.join("."))?;
        fs::read_dir(folder)?
            .map(|e| {
                let e = e?;
                Ok((e.file_name(), e.metadata()?))
            })
            .collect::<io::Result<Vec<_>>>()
    };
    read().or_else(|_| {
        unlock(folder)?;
        read()
    })
}

/// Rename `folder/.git` to the first free `.git.mosaic-removed` name.
fn set_aside(folder: &Path) -> io::Result<OsString> {
    let mut name = String::from(".git.mosaic-removed");
    let mut n = 1;
    while folder.join(&name).symlink_metadata().is_ok() {
        n += 1;
        name = format!(".git.mosaic-removed-{n}");
    }
    let rename = || fs::rename(folder.join(".git"), folder.join(&name));
    rename().or_else(|_| {
        unlock(folder)?;
        rename()
    })?;
    Ok(name.into())
}

fn sandboxed(
    spec: &Spec,
    git: &Path,
    ours: bool,
    nested: &[Repo],
    out: &mut dyn FnMut(&[u8]),
) -> io::Result<ExitStatus> {
    cased(spec.dir, OsStr::new(".git"))?;

    let mut c = sandbox(spec.network);
    let mut bind = |flag: &str, p: &Path| {
        c.arg(flag).arg(p).arg(p);
    };
    for t in TOOL_HOMES {
        bind("--ro-bind-try", &spec.home.join(t));
    }
    bind("--bind", spec.dir);
    bind("--bind", spec.cache);
    bind("--ro-bind", git);
    for (path, ..) in nested {
        // `PATH_MAX`, less room for the prefix bwrap puts in front.
        if path.as_os_str().len() > 4000 {
            return Err(at(path, refused("path is too long to protect; not run")));
        }
        bind("--ro-bind", path);
    }

    let mut java = OsString::from("-Duser.home=");
    java.push(spec.cache);
    let path = std::env::join_paths(spec.path).map_err(io::Error::other)?;
    for (name, value) in [
        ("HOME", spec.cache.as_os_str()),
        ("PATH", &path),
        ("LANG", OsStr::new("C.UTF-8")),
        ("CARGO_HOME", spec.cache.join("cargo").as_os_str()),
        ("RUSTUP_HOME", spec.home.join(".rustup").as_os_str()),
        ("RUSTUP_AUTO_INSTALL", OsStr::new("0")),
        ("GOTOOLCHAIN", OsStr::new("local")),
        ("JAVA_TOOL_OPTIONS", &java),
    ] {
        c.arg("--setenv").arg(name).arg(value);
    }
    // Go would ask git about the empty `.git` made here, and fail the build.
    if ours {
        c.args(["--setenv", "GOFLAGS", "-buildvcs=false"]);
    }
    let (mut read, mut child) = start(c, spec.dir, spec.argv)?;
    let mut buf = [0; 8192];
    loop {
        match read.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => out(&buf[..n]),
            Err(e) if e.kind() == io::ErrorKind::Interrupted => {}
            Err(e) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(e);
            }
        }
    }
    child.wait()
}

/// Run `spec.argv` in a sandbox of only what `spec` lists. `stop` is asked
/// about twice a second; true kills everything inside and gives `Ok(None)`.
pub fn run_closed(
    spec: &Closed,
    out: &mut dyn FnMut(&[u8]),
    stop: &mut dyn FnMut() -> bool,
) -> io::Result<Option<ExitStatus>> {
    let real = |p: &PathBuf| p.canonicalize().map_err(|e| at(p, e));
    let mut c = sandbox(spec.network);
    // `read` last: one inside a `write` folder stays read-only.
    for p in spec.write {
        fs::create_dir_all(p).map_err(|e| at(p, e))?;
        let p = real(p)?;
        c.arg("--bind").arg(&p).arg(&p);
    }
    for p in spec.read {
        let p = real(p)?;
        c.arg("--ro-bind").arg(&p).arg(&p);
    }
    for (name, value) in spec.env {
        c.arg("--setenv").arg(name).arg(value);
    }
    let (read, mut child) = start(c, &spec.cwd.canonicalize()?, spec.argv)?;
    watch(read, &mut child, out, stop)
}

/// What every sandbox has: its namespaces and the system folders.
fn sandbox(network: bool) -> Command {
    let mut c = bwrap();
    c.args([
        "--unshare-all",
        "--die-with-parent",
        // Without bwrap's own pid 1, `wait` returns only once every process in
        // the sandbox is dead, so nothing can write behind the scan. Our own
        // pid 1 is `PID1`.
        "--as-pid-1",
        "--new-session",
        "--clearenv",
    ]);
    if network {
        c.arg("--share-net");
    }
    c.args(["--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp"]);
    // Execute-only, so the kernel lets nothing in the sandbox trace it, whatever
    // the host's Yama setting. Copied from stdin.
    c.args(["--perms", "0111", "--file", "0", PID1]);
    let mut bind = |p: &Path| {
        c.arg("--ro-bind-try").arg(p).arg(p);
    };
    for p in SYSTEM {
        bind(Path::new(p));
    }
    // On WSL and systemd hosts it is a link to a file outside `/etc`.
    if network {
        if let Ok(target) = fs::canonicalize("/etc/resolv.conf") {
            if !target.starts_with("/etc") {
                bind(&target);
            }
        }
    }
    c
}

/// Start `argv` under pid 1 in the sandbox `c`; the reader gets its stdout and
/// stderr.
fn start(mut c: Command, cwd: &Path, argv: &[String]) -> io::Result<(PipeReader, Child)> {
    c.arg("--chdir").arg(cwd);
    // Ubuntu's AppArmor drops the `--die-with-parent` signal when pid 1 is
    // started, so `setpriv` asks for it again before the step runs.
    c.args(["--", "/usr/bin/setpriv", "--pdeathsig", "KILL", "--"])
        .args([PID1, "-c", WAIT, "sh"])
        .args(argv);

    let (read, write) = io::pipe()?;
    c.stdin(fs::File::open("/bin/sh")?)
        .stdout(write.try_clone()?)
        .stderr(write);
    let child = c.spawn()?;
    // The command still holds the write end; the read would never end.
    drop(c);
    Ok((read, child))
}

/// Reads on a thread, so `stop` is asked while nothing comes.
fn watch(
    mut read: PipeReader,
    child: &mut Child,
    out: &mut dyn FnMut(&[u8]),
    stop: &mut dyn FnMut() -> bool,
) -> io::Result<Option<ExitStatus>> {
    // Bounded, so a flood waits in the pipe and not in memory.
    let (send, chunks) = mpsc::sync_channel(8);
    std::thread::spawn(move || {
        let mut buf = [0; 8192];
        loop {
            let chunk = match read.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => Ok(buf[..n].to_vec()),
                Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
                Err(e) => Err(e),
            };
            let failed = chunk.is_err();
            if send.send(chunk).is_err() || failed {
                break;
            }
        }
    });
    let every = Duration::from_millis(500);
    let mut ask = Instant::now() + every;
    loop {
        match chunks.recv_timeout(ask.saturating_duration_since(Instant::now())) {
            Ok(Ok(chunk)) => out(&chunk),
            Ok(Err(e)) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(e);
            }
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => return child.wait().map(Some),
        }
        if Instant::now() >= ask {
            if stop() {
                let _ = child.kill();
                child.wait()?;
                // The pipe closes once everything inside is dead.
                chunks.iter().for_each(drop);
                return Ok(None);
            }
            ask = Instant::now() + every;
        }
    }
}
