//! Runs a command from an untrusted project inside `bwrap`. There is no
//! unsandboxed fallback: if `bwrap` cannot do it, nothing runs.

use std::ffi::OsStr;
use std::fs;
use std::io::{self, Read};
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::process::{Command, ExitStatus, Stdio};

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

/// The only parts of the real home that are visible, read-only.
pub const TOOL_HOMES: [&str; 5] = [
    ".cargo/bin",
    ".rustup",
    ".nvm",
    ".pyenv",
    ".local/share/mosaic/tools",
];

const SYSTEM: [&str; 8] = [
    "/usr", "/bin", "/sbin", "/lib", "/lib32", "/lib64", "/etc", "/opt",
];

/// Cleared here as well as by `--clearenv`: that flag does not cover bwrap's own
/// pid 1, whose environment the sandboxed command can read from `/proc`.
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

/// Run `spec.argv`, passing stdout and stderr to `out` in the order written.
pub fn run(spec: &Spec, out: &mut dyn FnMut(&[u8])) -> io::Result<ExitStatus> {
    fs::create_dir_all(spec.cache)?;
    // A writable cache inside the project, or the reverse, could be swapped
    // for a link that the next step would follow out of the sandbox.
    let (cache, dir) = (spec.cache.canonicalize()?, spec.dir.canonicalize()?);
    if cache.starts_with(&dir) || dir.starts_with(&cache) {
        return Err(refused("the cache and the project folder overlap"));
    }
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
    let status = sandboxed(spec, &git, out);
    if ours {
        // Only removes an empty folder; a failed removal is retried next run.
        let _ = fs::remove_dir(&git);
    }
    status
}

fn sandboxed(spec: &Spec, git: &Path, out: &mut dyn FnMut(&[u8])) -> io::Result<ExitStatus> {
    // The mount covers `.git` only under that exact name.
    let real = git.symlink_metadata()?;
    if let Ok(other) = spec.dir.join(".GIT").symlink_metadata() {
        if (other.dev(), other.ino()) == (real.dev(), real.ino()) {
            return Err(refused(
                "this folder ignores letter case, so .git cannot be protected; not run",
            ));
        }
    }

    let mut c = bwrap();
    c.args([
        "--unshare-all",
        "--die-with-parent",
        "--new-session",
        "--clearenv",
    ]);
    if spec.network {
        c.arg("--share-net");
    }
    c.args(["--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp"]);
    let mut bind = |flag: &str, p: &Path| {
        c.arg(flag).arg(p).arg(p);
    };
    for p in SYSTEM {
        bind("--ro-bind-try", Path::new(p));
    }
    // On WSL and systemd hosts it is a link to a file outside `/etc`.
    if spec.network {
        if let Ok(target) = fs::canonicalize("/etc/resolv.conf") {
            if !target.starts_with("/etc") {
                bind("--ro-bind-try", &target);
            }
        }
    }
    for t in TOOL_HOMES {
        bind("--ro-bind-try", &spec.home.join(t));
    }
    bind("--bind", spec.dir);
    bind("--bind", spec.cache);
    bind("--ro-bind", git);

    let mut java = std::ffi::OsString::from("-Duser.home=");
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
    c.arg("--chdir").arg(spec.dir).arg("--").args(spec.argv);

    let (mut read, write) = io::pipe()?;
    c.stdin(Stdio::null())
        .stdout(write.try_clone()?)
        .stderr(write);
    let mut child = c.spawn()?;
    // The command still holds the write end; the read would never end.
    drop(c);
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
