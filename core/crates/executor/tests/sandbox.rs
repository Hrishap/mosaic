//! The sandbox with the real `bwrap`. Each "blocked" test also shows that the
//! same thing works where it should. Only temp folders are touched.

use mosaic_executor::sandbox::{available, run, Spec};
use std::fs;
use std::net::TcpListener;
use std::path::PathBuf;
use tempfile::TempDir;

struct Fixture {
    _tmp: TempDir,
    home: PathBuf,
    dir: PathBuf,
    cache: PathBuf,
}

fn fixture() -> Fixture {
    available().expect("these tests need bwrap");
    let tmp = tempfile::tempdir().unwrap();
    let home = tmp.path().canonicalize().unwrap();
    let dir = home.join("proj");
    fs::create_dir(&dir).unwrap();
    let cache = home.join(".cache/mosaic/proj");
    Fixture {
        _tmp: tmp,
        home,
        dir,
        cache,
    }
}

impl Fixture {
    fn try_sh(&self, script: &str, network: bool) -> std::io::Result<(i32, String)> {
        let path = [PathBuf::from("/usr/bin"), PathBuf::from("/bin")];
        let argv = ["bash", "-c", script].map(String::from);
        let spec = Spec {
            dir: &self.dir,
            cache: &self.cache,
            home: &self.home,
            path: &path,
            argv: &argv,
            network,
        };
        let mut out = Vec::new();
        let status = run(&spec, &mut |b| out.extend_from_slice(b))?;
        Ok((
            status.code().unwrap_or(-1),
            String::from_utf8_lossy(&out).into_owned(),
        ))
    }

    fn sh(&self, script: &str) -> (i32, String) {
        self.try_sh(script, false).unwrap()
    }

    fn write(&self, rel: &str, text: &str) {
        let p = self.home.join(rel);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(p, text).unwrap();
    }
}

#[test]
fn writes_project_and_cache_only() {
    let f = fixture();
    let beside = f.home.join("beside");
    let (code, out) = f.sh(&format!(
        "echo 1 > in_dir && echo 2 > \"$HOME/in_cache\" && pwd; echo 3 > {}",
        beside.display()
    ));
    assert!(out.contains(f.dir.to_str().unwrap()), "{code} {out}");
    assert_eq!(fs::read_to_string(f.dir.join("in_dir")).unwrap(), "1\n");
    assert_eq!(fs::read_to_string(f.cache.join("in_cache")).unwrap(), "2\n");
    assert!(!beside.exists());
}

#[test]
fn home_ledger_and_cargo_credentials_are_hidden() {
    let f = fixture();
    f.write(".cargo/bin/x", "tool");
    for rel in [
        "secret",
        ".local/share/mosaic/ledger.db",
        ".cargo/credentials.toml",
    ] {
        f.write(rel, "private");
        let (code, out) = f.sh(&format!("cat {}", f.home.join(rel).display()));
        assert_ne!(code, 0, "{rel}: {out}");
        assert!(!out.contains("private"), "{rel}");
    }
    let bin = f.home.join(".cargo/bin/x");
    assert_eq!(f.sh(&format!("cat {}", bin.display())), (0, "tool".into()));
    assert_ne!(f.sh(&format!("echo y > {}", bin.display())).0, 0);
    assert_eq!(fs::read_to_string(bin).unwrap(), "tool");
}

#[test]
fn environment_is_cleared() {
    let f = fixture();
    std::env::set_var("MOSAIC_SANDBOX_PROBE", "leaked");
    // pid 1 is bwrap itself, which `--clearenv` does not cover.
    let (code, out) = f.sh(
        "echo \"[$MOSAIC_SANDBOX_PROBE]\"; tr '\\0' '\\n' </proc/1/environ; echo \"$HOME\"; cat /proc/self/environ | tr '\\0' '\\n'",
    );
    assert_eq!(code, 0, "{out}");
    assert!(out.starts_with("[]\n"), "{out}");
    assert!(out.contains(f.cache.to_str().unwrap()), "{out}");
    assert!(!out.contains("leaked"), "{out}");
}

#[test]
fn git_is_read_only() {
    let f = fixture();
    fs::create_dir_all(f.dir.join(".git/hooks")).unwrap();
    fs::write(f.dir.join(".git/HEAD"), "ref").unwrap();
    assert_eq!(f.sh("cat .git/HEAD"), (0, "ref".into()));
    assert_ne!(f.sh("echo x > .git/hooks/pre-commit").0, 0);
    assert_ne!(f.sh("mv .git moved").0, 0);
    assert!(!f.dir.join(".git/hooks/pre-commit").exists());
    assert!(f.dir.join(".git/HEAD").exists());
}

#[test]
fn git_file_is_read_only() {
    let f = fixture();
    fs::write(f.dir.join(".git"), "gitdir: /x\n").unwrap();
    assert_eq!(f.sh("cat .git"), (0, "gitdir: /x\n".into()));
    assert_ne!(f.sh("echo 'gitdir: evil' > .git").0, 0);
    assert_eq!(
        fs::read_to_string(f.dir.join(".git")).unwrap(),
        "gitdir: /x\n"
    );
}

#[test]
fn no_git_stays_no_git() {
    let f = fixture();
    assert_eq!(f.sh("mkdir -p other/hooks && echo x > other/hooks/h").0, 0);
    let (code, _) = f.sh("mkdir -p .git/hooks && echo x > .git/hooks/h");
    assert_ne!(code, 0);
    assert!(!f.dir.join(".git").exists());
}

/// A run killed before it could clean up leaves an empty `.git`.
#[test]
fn leftover_empty_git_is_removed() {
    let f = fixture();
    fs::create_dir(f.dir.join(".git")).unwrap();
    assert_eq!(f.sh("true").0, 0);
    assert!(!f.dir.join(".git").exists());
}

#[test]
fn git_symlink_is_refused() {
    let f = fixture();
    fs::create_dir(f.dir.join("real")).unwrap();
    std::os::unix::fs::symlink("real", f.dir.join(".git")).unwrap();
    let e = f.try_sh("touch ran", false).unwrap_err();
    assert!(e.to_string().contains("symlink"), "{e}");
    assert!(!f.dir.join("ran").exists());
}

/// On a case-insensitive folder (`/mnt/c`) `.GIT` is the real `.git` but is
/// not covered by the mount. A hard link gives the same shape here.
#[test]
fn case_insensitive_git_is_refused() {
    let f = fixture();
    fs::write(f.dir.join(".git"), "gitdir: /x\n").unwrap();
    fs::hard_link(f.dir.join(".git"), f.dir.join(".GIT")).unwrap();
    let e = f.try_sh("touch ran", false).unwrap_err();
    assert!(e.to_string().contains("case"), "{e}");
    assert!(!f.dir.join("ran").exists());
}

#[test]
fn cache_inside_the_project_is_refused() {
    let mut f = fixture();
    f.cache = f.dir.join("cache");
    assert!(f.try_sh("touch ran", false).is_err());
    assert!(!f.dir.join("ran").exists());
}

/// A second run would remove `.git` from under the first one's mount.
#[test]
fn a_second_run_in_the_same_project_is_refused() {
    let f = fixture();
    let held = fs::File::open(&f.dir).unwrap();
    held.lock().unwrap();
    assert!(f.try_sh("touch ran", false).is_err());
    assert!(!f.dir.join("ran").exists());
    held.unlock().unwrap(); // not drop: see `run`
    assert_eq!(f.sh("true").0, 0);
}

#[test]
fn network_only_when_marked() {
    let f = fixture();
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let script = format!("echo > /dev/tcp/127.0.0.1/{port}");
    assert_ne!(f.try_sh(&script, false).unwrap().0, 0);
    let (code, out) = f.try_sh(&script, true).unwrap();
    assert_eq!(code, 0, "{out}");
}

#[test]
fn resolv_conf_readable_with_network() {
    let f = fixture();
    let (code, out) = f.try_sh("cat /etc/resolv.conf", true).unwrap();
    assert_eq!(code, 0, "{out}");
}

#[test]
fn exit_status_and_output() {
    let f = fixture();
    assert_eq!(f.sh("echo a; echo b >&2; exit 3"), (3, "a\nb\n".into()));
    // A process left in the background must not keep the step open.
    let started = std::time::Instant::now();
    assert_eq!(f.sh("sleep 30 & echo done"), (0, "done\n".into()));
    assert!(started.elapsed().as_secs() < 20);
}
