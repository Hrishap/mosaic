//! The sandbox with the real `bwrap`. Each "blocked" test also shows that the
//! same thing works where it should. Only temp folders are touched.

use mosaic_executor::sandbox::{available, run, run_closed, Closed, Spec};
use std::ffi::OsString;
use std::fs;
use std::net::TcpListener;
use std::path::PathBuf;
use std::time::{Duration, Instant};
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
    // No process visible inside may carry the caller's environment.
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

/// Git on the host, with no user or system config.
fn host_git(f: &Fixture, args: &[&str]) -> bool {
    std::process::Command::new("git")
        .arg("-C")
        .arg(&f.dir)
        .args(args)
        .env("HOME", &f.home)
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env_remove("XDG_CONFIG_HOME")
        .output()
        .is_ok_and(|o| o.status.success())
}

/// A gitlink whose submodule was never initialised: `git status` in the root
/// enters `sub/.git` if a step makes one, and runs its `core.fsmonitor`.
#[test]
fn a_new_nested_git_is_renamed_and_host_git_runs_nothing() {
    let f = fixture();
    if !host_git(&f, &["init", "-q"]) {
        eprintln!("git is not installed; skipped");
        return;
    }
    let link = "160000,1111111111111111111111111111111111111111,sub";
    assert!(host_git(
        &f,
        &["update-index", "--add", "--cacheinfo", link]
    ));
    fs::create_dir(f.dir.join("sub")).unwrap();
    let (code, out) = f.sh("git init -q sub && \
         printf '#!/bin/sh\\ntouch \"%s/pwned\"\\n' \"$PWD\" > evil && chmod +x evil && \
         git -C sub config core.fsmonitor \"$PWD/evil\"");
    assert_eq!(code, 0, "{out}");
    host_git(&f, &["status"]);
    assert!(!f.dir.join("pwned").exists(), "host git ran the script");
    assert!(!f.dir.join("sub/.git").exists());
    assert!(f.dir.join("sub/.git.mosaic-removed/config").exists());
    assert!(
        out.contains("sub/.git") && out.contains(".git.mosaic-removed"),
        "{out}"
    );
}

#[test]
fn existing_nested_git_is_read_only_and_kept() {
    let f = fixture();
    f.write("proj/node_modules/a/.git/HEAD", "ref");
    f.write("proj/sub/.git", "gitdir: ../x\n");
    assert_eq!(f.sh("cat node_modules/a/.git/HEAD"), (0, "ref".into()));
    assert_ne!(f.sh("echo x > node_modules/a/.git/config").0, 0);
    assert_ne!(f.sh("echo 'gitdir: evil' > sub/.git").0, 0);
    let (code, out) = f.sh("true");
    assert_eq!((code, out.as_str()), (0, ""));
    assert!(f.dir.join("node_modules/a/.git/HEAD").exists());
    assert_eq!(
        fs::read_to_string(f.dir.join("sub/.git")).unwrap(),
        "gitdir: ../x\n"
    );
}

#[test]
fn a_replaced_nested_git_is_renamed_without_overwriting() {
    let f = fixture();
    f.write("proj/sub/.git/HEAD", "original");
    let (code, out) = f.sh(
        "mv sub old && mkdir -p sub/.git && echo new > sub/.git/HEAD && \
         echo earlier > sub/.git.mosaic-removed",
    );
    assert_eq!(code, 0, "{out}");
    let read = |p: &str| fs::read_to_string(f.dir.join(p)).unwrap();
    assert!(!f.dir.join("sub/.git").exists());
    assert!(!f.dir.join("old/.git").exists());
    assert_eq!(read("sub/.git.mosaic-removed"), "earlier\n");
    assert_eq!(read("sub/.git.mosaic-removed-2/HEAD"), "new\n");
    assert_eq!(read("old/.git.mosaic-removed/HEAD"), "original");
}

/// The new name is a legal path for a gitlink, so what was inside counts too.
#[test]
fn a_git_inside_a_renamed_git_is_renamed_too() {
    let f = fixture();
    let (code, out) = f.sh("mkdir -p a/.git/x/.git");
    assert_eq!(code, 0, "{out}");
    let x = f.dir.join("a/.git.mosaic-removed/x");
    assert!(!x.join(".git").exists(), "{out}");
    assert!(x.join(".git.mosaic-removed").exists());
}

#[test]
fn a_new_git_symlink_is_renamed() {
    let f = fixture();
    fs::create_dir(f.dir.join("sub")).unwrap();
    assert_eq!(f.sh("ln -s /tmp sub/.git").0, 0);
    assert!(f.dir.join("sub/.git").symlink_metadata().is_err());
    assert!(f.dir.join("sub/.git.mosaic-removed").is_symlink());
}

#[test]
fn an_existing_nested_git_symlink_is_refused() {
    let f = fixture();
    fs::create_dir(f.dir.join("sub")).unwrap();
    std::os::unix::fs::symlink("/tmp", f.dir.join("sub/.git")).unwrap();
    let e = f.try_sh("touch ran", false).unwrap_err();
    assert!(e.to_string().contains("symlink"), "{e}");
    assert!(!f.dir.join("ran").exists());
    assert!(!f.dir.join(".git").exists());
}

#[test]
fn chmod_does_not_hide_a_new_git() {
    let f = fixture();
    // No read, no search, no write; nested so the parent hides the child too.
    let (code, out) = f.sh("mkdir -p a/b/.git c/.git d/.git && \
         chmod 000 a/b a && chmod 600 c && chmod 500 d && chmod 000 .");
    assert_eq!(code, 0, "{out}");
    for d in ["a/b", "c", "d"] {
        assert!(
            f.dir.join(d).join(".git.mosaic-removed").exists(),
            "{d} {out}"
        );
        assert!(!f.dir.join(d).join(".git").exists(), "{d}");
    }
}

#[test]
fn a_failing_step_is_still_scanned() {
    let f = fixture();
    let (code, out) = f.sh("mkdir -p sub/.git; exit 3");
    assert_eq!(code, 3, "{out}");
    assert!(!f.dir.join("sub/.git").exists());
}

/// Nothing may still be writing when the scan starts.
#[test]
fn a_background_process_cannot_beat_the_scan() {
    let f = fixture();
    for i in 0..100 {
        f.sh("(while :; do mkdir -p sub/.git; done) >/dev/null 2>&1 & sleep 0.01");
        std::thread::sleep(std::time::Duration::from_millis(5));
        assert!(!f.dir.join("sub/.git").exists(), "run {i}");
    }
}

/// Python that goes down to a folder whose path is `LEN` characters (or
/// `DEPTH` folders of one letter) and makes `.git` there, one level at a time.
const DIG: &str = "
import os, sys
kind, n = sys.argv[1], int(sys.argv[2])
if kind == 'depth':
    names = ['a'] * n
else:
    names, size = [], len(os.getcwd())
    while size < n:
        step = min(200, n - size - 1)
        if n - size - step - 1 == 1:
            step -= 1
        names.append('d' * step)
        size += step + 1
for name in names:
    os.mkdir(name)
    os.chdir(name)
os.mkdir('.git')
";

fn count(f: &Fixture, name: &str) -> usize {
    // `find` walks by descriptor, so long paths do not stop it.
    let out = std::process::Command::new("find")
        .arg(&f.dir)
        .args(["-name", name, "-printf", "x"])
        .output()
        .unwrap();
    assert!(out.status.success());
    out.stdout.len()
}

fn a_step_cannot_hide_a_git(kind: &str, n: usize) {
    let f = fixture();
    let (code, out) = f.sh(&format!("python3 -I -c \"{DIG}\" {kind} {n}"));
    assert_eq!(code, 0, "{out}");
    assert_eq!(count(&f, ".git"), 0, "{out}");
    assert_eq!(count(&f, ".git.mosaic-removed"), 1, "{out}");
}

/// `<folder>/.git` fits in `PATH_MAX` but the new name does not.
#[test]
fn a_git_near_the_path_limit_is_renamed() {
    a_step_cannot_hide_a_git("len", 4078);
}

#[test]
fn a_git_past_the_path_limit_is_renamed() {
    a_step_cannot_hide_a_git("len", 4500);
}

/// Deeper than the usual 1024 open files.
#[test]
fn a_very_deep_git_is_renamed() {
    a_step_cannot_hide_a_git("depth", 1500);
}

#[test]
fn an_existing_git_too_deep_to_protect_is_refused() {
    let f = fixture();
    assert!(std::process::Command::new("python3")
        .args(["-I", "-c", DIG, "len", "4200"])
        .current_dir(&f.dir)
        .status()
        .unwrap()
        .success());
    let e = f.try_sh("touch ran", false).unwrap_err();
    assert!(e.to_string().contains("too long to protect"), "{e}");
    assert!(!f.dir.join("ran").exists());
    assert_eq!(count(&f, ".git"), 1);
}

/// Clears its own parent-death signal, then keeps writing `alive` for a while.
const UNDYING: &str = "
import ctypes, time
ctypes.CDLL(None).prctl(1, 0)  # PR_SET_PDEATHSIG
end = time.time() + 15
while time.time() < end:
    open('alive', 'w').close()
    time.sleep(0.02)
";

/// The `bwrap` processes outside the sandbox that were given `dir`.
fn bwraps(dir: &std::path::Path) -> Vec<String> {
    use std::os::unix::ffi::OsStrExt;
    fs::read_dir("/proc")
        .unwrap()
        .filter_map(|e| e.ok()?.file_name().into_string().ok())
        .filter(|pid| {
            let cmd = fs::read(format!("/proc/{pid}/cmdline")).unwrap_or_default();
            let mut args = cmd.split(|&b| b == 0);
            args.next() == Some(b"bwrap".as_slice())
                && args.any(|a| a == dir.as_os_str().as_bytes())
        })
        .collect()
}

#[test]
fn a_step_that_clears_its_death_signal_still_dies_with_bwrap() {
    let f = fixture();
    f.write("proj/undying.py", UNDYING);
    let alive = f.dir.join("alive");
    std::thread::scope(|s| {
        // As the step's first process, as `./gradlew` would be.
        let run = s.spawn(|| f.try_sh("exec python3 -I undying.py", false));
        while !alive.exists() {
            assert!(!run.is_finished(), "the step ended early");
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        for pid in bwraps(&f.dir) {
            std::process::Command::new("kill")
                .args(["-KILL", &pid])
                .status()
                .unwrap();
        }
        std::thread::sleep(std::time::Duration::from_millis(500));
        fs::remove_file(&alive).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(500));
        assert!(!alive.exists(), "the step outlived bwrap");
    });
}

/// Whoever can trace pid 1 can clear its death signal. Reading `maps` is the
/// same kernel check as tracing, without Yama, so this holds on every host.
#[test]
fn a_step_cannot_trace_pid_1() {
    let f = fixture();
    let (code, out) = f.sh("cat /proc/self/maps >/dev/null && echo self && cat /proc/1/maps");
    assert!(out.starts_with("self\n"), "{out}");
    assert_ne!(code, 0, "{out}");
}

#[test]
fn a_step_ended_by_a_signal_reports_it() {
    let f = fixture();
    assert_eq!(f.sh("kill -TERM $$").0, 128 + 15);
}

/// `script` in a closed sandbox that sees only `read` and `write`, from the home.
fn closed(
    f: &Fixture,
    read: &[PathBuf],
    write: &[PathBuf],
    script: &str,
    network: bool,
) -> (i32, String) {
    let argv = ["bash", "-c", script].map(String::from);
    let spec = Closed {
        read,
        write,
        env: &[("PATH", OsString::from("/usr/bin:/bin"))],
        // Without anything listed the home is not there to start in.
        cwd: if write.is_empty() {
            std::path::Path::new("/")
        } else {
            &f.home
        },
        argv: &argv,
        network,
    };
    let mut out = Vec::new();
    let status = run_closed(&spec, &mut |b| out.extend_from_slice(b), &mut || false)
        .unwrap()
        .unwrap();
    (
        status.code().unwrap_or(-1),
        String::from_utf8_lossy(&out).into_owned(),
    )
}

#[test]
fn closed_shows_only_what_is_listed() {
    let f = fixture();
    for rel in ["ro/x", "beside/x", ".nvm/x", ".cargo/bin/x", "proj/x"] {
        f.write(rel, "private");
    }
    // Made if absent.
    let (ro, rw) = (f.home.join("ro"), f.home.join("new/rw"));
    let sh = |s: &str| {
        closed(
            &f,
            std::slice::from_ref(&ro),
            std::slice::from_ref(&rw),
            s,
            false,
        )
    };
    assert_eq!(sh("cat ro/x"), (0, "private".into()));
    assert_ne!(sh("echo y > ro/x").0, 0);
    assert_eq!(fs::read_to_string(ro.join("x")).unwrap(), "private");
    assert_eq!(sh("echo y > new/rw/y").0, 0);
    assert_eq!(fs::read_to_string(rw.join("y")).unwrap(), "y\n");
    for rel in ["beside/x", ".nvm/x", ".cargo/bin/x", "proj/x"] {
        let (code, out) = sh(&format!("cat {rel}"));
        assert_ne!(code, 0, "{rel}: {out}");
        assert!(!out.contains("private"), "{rel}");
    }
}

#[test]
fn a_read_folder_inside_a_write_folder_stays_read_only() {
    let f = fixture();
    f.write("rw/ro/x", "kept");
    let rw = f.home.join("rw");
    let ro = rw.join("ro");
    let sh = |s: &str| {
        closed(
            &f,
            std::slice::from_ref(&ro),
            std::slice::from_ref(&rw),
            s,
            false,
        )
    };
    assert_ne!(sh("echo y > rw/ro/x").0, 0);
    assert_ne!(sh("echo y > rw/ro/new").0, 0);
    assert_ne!(sh("mv rw/ro rw/moved").0, 0);
    assert_ne!(sh("rm -rf rw/ro").0, 0);
    assert_ne!(sh("mkdir rw/other && mv -T rw/other rw/ro").0, 0);
    assert_eq!(
        sh("echo y > rw/y && mv rw/y rw/z && cat rw/ro/x"),
        (0, "kept".into())
    );
    assert_eq!(fs::read_to_string(ro.join("x")).unwrap(), "kept");
}

#[test]
fn closed_environment_is_only_the_list() {
    available().expect("these tests need bwrap");
    std::env::set_var("MOSAIC_CLOSED_PROBE", "leaked");
    let argv = ["/bin/sh", "-c", "env; tr '\\0' '\\n' </proc/self/environ"].map(String::from);
    let spec = Closed {
        read: &[],
        write: &[],
        env: &[("ONLY", OsString::from("this"))],
        cwd: std::path::Path::new("/"),
        argv: &argv,
        network: false,
    };
    let mut out = Vec::new();
    let status = run_closed(&spec, &mut |b| out.extend_from_slice(b), &mut || false).unwrap();
    let out = String::from_utf8(out).unwrap();
    assert!(status.unwrap().success(), "{out}");
    assert!(out.contains("ONLY=this"), "{out}");
    for line in out.lines() {
        // `PWD` is the shell's own.
        assert!(line == "ONLY=this" || line.starts_with("PWD="), "{out}");
    }
}

#[test]
fn closed_refuses_a_missing_read_folder() {
    let f = fixture();
    let argv = ["true".to_string()];
    let spec = Closed {
        read: &[f.home.join("absent")],
        write: &[],
        env: &[],
        cwd: &f.home,
        argv: &argv,
        network: false,
    };
    let e = run_closed(&spec, &mut |_| {}, &mut || false).unwrap_err();
    assert!(e.to_string().contains("absent"), "{e}");
}

/// A program that has ended is not waited on because of what it left behind.
#[test]
fn closed_ends_with_the_program() {
    let f = fixture();
    let started = Instant::now();
    let got = closed(&f, &[], &[], "sleep 30 & echo done; exit 3", false);
    assert_eq!(got, (3, "done\n".into()));
    assert!(started.elapsed() < Duration::from_secs(5));
}

/// `script` stopped at the second time of asking.
fn stopped(script: &str) {
    available().expect("these tests need bwrap");
    let argv = ["bash", "-c", script].map(String::from);
    let spec = Closed {
        read: &[],
        write: &[],
        env: &[("PATH", OsString::from("/usr/bin:/bin"))],
        cwd: std::path::Path::new("/"),
        argv: &argv,
        network: false,
    };
    let mut asked = 0;
    let started = Instant::now();
    let status = run_closed(&spec, &mut |_| {}, &mut || {
        asked += 1;
        asked > 1
    })
    .unwrap();
    assert!(status.is_none(), "{status:?}");
    assert!(started.elapsed() < Duration::from_secs(5));
}

/// Whether any process has `arg` as an argument.
fn running(arg: &str) -> bool {
    fs::read_dir("/proc").unwrap().any(|e| {
        let cmd = fs::read(e.unwrap().path().join("cmdline")).unwrap_or_default();
        cmd.split(|&b| b == 0).any(|a| a == arg.as_bytes())
    })
}

#[test]
fn stop_kills_a_silent_program() {
    let marker = format!("30.{}", std::process::id());
    stopped(&format!("sleep {marker}"));
    assert!(!running(&marker));
}

#[test]
fn stop_is_asked_while_output_flows() {
    stopped("exec yes");
}

#[test]
fn closed_network_only_when_marked() {
    let f = fixture();
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let script = format!("echo > /dev/tcp/127.0.0.1/{port}");
    assert_ne!(closed(&f, &[], &[], &script, false).0, 0);
    let (code, out) = closed(&f, &[], &[], &script, true);
    assert_eq!(code, 0, "{out}");
    let (code, out) = closed(&f, &[], &[], "cat /etc/resolv.conf", true);
    assert_eq!(code, 0, "{out}");
}

#[test]
fn go_is_told_not_to_ask_the_git_mosaic_made() {
    let f = fixture();
    let flags = "echo \"[$GOFLAGS]\"";
    assert_eq!(f.sh(flags), (0, "[-buildvcs=false]\n".into()));
    // A project's own repository is left to Go.
    f.write("proj/.git/HEAD", "ref: refs/heads/main\n");
    assert_eq!(f.sh(flags), (0, "[]\n".into()));
    // So is a worktree's `.git` file.
    fs::remove_dir_all(f.dir.join(".git")).unwrap();
    f.write("proj/.git", "gitdir: /nowhere\n");
    assert_eq!(f.sh(flags), (0, "[]\n".into()));
}
