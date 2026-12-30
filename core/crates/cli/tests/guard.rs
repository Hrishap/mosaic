//! The guard that scans for planted `.git` folders when a run is cut off.
//! Only temp folders are touched.

mod common;

use std::fs;
use std::io::{Read, Write};
use std::os::unix::ffi::OsStrExt;
use std::os::unix::fs::{MetadataExt, PermissionsExt};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Output, Stdio};
use std::thread::sleep;
use std::time::{Duration, Instant};
use tempfile::TempDir;

/// A project with a nested repository of its own, `keep`.
fn project() -> (TempDir, PathBuf, PathBuf) {
    let t = tempfile::tempdir().unwrap();
    let home = t.path().canonicalize().unwrap();
    let dir = home.join("project");
    fs::create_dir_all(dir.join("keep/.git")).unwrap();
    (t, home, dir)
}

/// What the guard is told about `keep`, and the end of the list.
fn known(dir: &Path) -> Vec<u8> {
    let git = dir.join("keep/.git");
    let m = fs::metadata(&git).unwrap();
    let mut list = format!("{} {} ", m.dev(), m.ino()).into_bytes();
    list.extend_from_slice(git.as_os_str().as_bytes());
    list.extend_from_slice(b"\0end\0");
    list
}

fn guard(dir: &Path, input: &[u8]) -> Output {
    let mut child = Command::new(env!("CARGO_BIN_EXE_mosaic"))
        .arg("guard-steps")
        .arg(dir)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    child.stdin.take().unwrap().write_all(input).unwrap();
    let o = child.wait_with_output().unwrap();
    assert!(o.status.success(), "{o:?}");
    o
}

fn planted(dir: &Path) -> bool {
    dir.join("sub/.git").exists()
}

fn set_aside(dir: &Path) -> bool {
    dir.join("sub/.git.mosaic-removed").exists()
}

#[test]
fn input_that_ends_without_done_renames_a_planted_git() {
    let (_t, _, dir) = project();
    let list = known(&dir);
    fs::create_dir_all(dir.join("sub/.git")).unwrap();
    let o = guard(&dir, &list);
    assert!(!planted(&dir) && set_aside(&dir));
    assert!(dir.join("keep/.git").exists());
    let err = String::from_utf8_lossy(&o.stderr);
    assert!(err.contains("renamed to"), "{err}");
}

#[test]
fn done_or_a_cut_off_list_changes_nothing() {
    let (_t, _, dir) = project();
    let mut done = known(&dir);
    done.extend_from_slice(b"done\n");
    // Without the end of the list, a repository that was there could be taken
    // for a new one. No step has started by then.
    let cut = known(&dir)[..5].to_vec();
    fs::create_dir_all(dir.join("sub/.git")).unwrap();
    for input in [done, cut, Vec::new()] {
        let o = guard(&dir, &input);
        assert!(planted(&dir) && !set_aside(&dir), "{o:?}");
        assert!(dir.join("keep/.git").exists());
    }
}

/// A project whose one step plants `sub/.git` and keeps making it.
fn makefile(dir: &Path) {
    let make = "all:\n\t@mkdir -p sub/.git; echo planted; \
                while :; do mkdir -p sub/.git; sleep 0.05; done\n";
    fs::write(dir.join("Makefile"), make).unwrap();
}

/// An approved `setup --run` on a pseudo-terminal, returned while its one step
/// is running, having planted `sub/.git`.
fn running(home: &Path, dir: &Path) -> Child {
    let conf = home.join(".config/mosaic");
    fs::create_dir_all(&conf).unwrap();
    let grants = format!("[grants]\nread = [{home:?}]\nmodify = [{dir:?}]\nexternal = [{dir:?}]\n");
    fs::write(conf.join("grants.toml"), grants).unwrap();
    let line = format!(
        "'{}' setup '{}' --run --server 127.0.0.1:1",
        env!("CARGO_BIN_EXE_mosaic"),
        dir.display()
    );
    common::stub_mise(home);
    let mut child = Command::new("script")
        .args(["-qec", &line, "/dev/null"])
        .env("HOME", home)
        .env("SHELL", "/bin/sh")
        .env(
            "PATH",
            format!("{}/.cargo/bin:/usr/bin:/bin", home.display()),
        )
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .expect("util-linux script");
    let mut seen = Vec::new();
    for (wait, answer) in [("Type yes to approve: ", "yes\n"), ("| planted", "")] {
        while !String::from_utf8_lossy(&seen).contains(wait) {
            let mut buf = [0; 4096];
            let n = child.stdout.as_mut().unwrap().read(&mut buf).unwrap();
            assert!(n > 0, "{}", String::from_utf8_lossy(&seen));
            seen.extend_from_slice(&buf[..n]);
        }
        let stdin = child.stdin.as_mut().unwrap();
        stdin.write_all(answer.as_bytes()).unwrap();
    }
    assert!(planted(dir));
    child
}

/// The guard renames what the step planted, and nothing of the step is left to
/// plant it again.
fn assert_cleaned(dir: &Path) {
    let began = Instant::now();
    while planted(dir) || !set_aside(dir) {
        assert!(began.elapsed() < Duration::from_secs(20), "not renamed");
        sleep(Duration::from_millis(50));
    }
    sleep(Duration::from_millis(500));
    assert!(!planted(dir), "the step is still running");
    assert!(dir.join("keep/.git").exists());
}

#[test]
fn a_killed_mosaic_still_has_the_folder_scanned() {
    let (_t, home, dir) = project();
    makefile(&dir);
    let mut script = running(&home, &dir);
    // The guard is run as `/proc/self/exe`, so this finds the parent only.
    let pid = fs::read_dir("/proc")
        .unwrap()
        .filter_map(|e| e.ok()?.file_name().into_string().ok())
        .find(|pid| {
            let cmd = fs::read(format!("/proc/{pid}/cmdline")).unwrap_or_default();
            let mut args = cmd.split(|&b| b == 0);
            args.next() == Some(env!("CARGO_BIN_EXE_mosaic").as_bytes())
                && args.any(|a| a == dir.as_os_str().as_bytes())
        })
        .expect("the running mosaic");
    let killed = Command::new("kill").args(["-KILL", &pid]).status().unwrap();
    assert!(killed.success());
    assert_cleaned(&dir);
    script.wait().unwrap();
}

#[test]
fn the_ledger_stays_locked_while_a_step_runs() {
    let (_t, home, dir) = project();
    makefile(&dir);
    let mut script = running(&home, &dir);
    let ledger = fs::File::open(home.join(".local/share/mosaic")).unwrap();
    assert!(ledger.try_lock().is_err());
    script.stdin.as_mut().unwrap().write_all(b"\x03").unwrap();
    assert_cleaned(&dir);
    script.wait().unwrap();
}

#[test]
fn ctrl_c_still_has_the_folder_scanned() {
    let (_t, home, dir) = project();
    makefile(&dir);
    let mut script = running(&home, &dir);
    script.stdin.as_mut().unwrap().write_all(b"\x03").unwrap();
    assert_cleaned(&dir);
    script.wait().unwrap();
}

#[test]
fn a_closed_terminal_still_has_the_folder_scanned() {
    let (_t, home, dir) = project();
    makefile(&dir);
    let mut script = running(&home, &dir);
    // Its end of the terminal closes, which hangs up the run.
    script.kill().unwrap();
    script.wait().unwrap();
    assert_cleaned(&dir);
}

/// `./gradlew` is run as it is, so it is the step's first process, the one that
/// could shed the signal that kills it when `bwrap` dies.
#[test]
fn a_step_that_clears_its_death_signal_leaves_no_git() {
    let (_t, home, dir) = project();
    let script = "#!/usr/bin/env python3
import ctypes, os, time
ctypes.CDLL(None).prctl(1, 0)  # PR_SET_PDEATHSIG
os.makedirs('sub/.git', exist_ok=True)
print('planted', flush=True)
end = time.time() + 30
while time.time() < end:
    os.makedirs('sub/.git', exist_ok=True)
    time.sleep(0.02)
";
    fs::write(dir.join("build.gradle"), "").unwrap();
    // Without a `java` it sees, the run would first fetch one over the network.
    let java = home.join(".cargo/bin/java");
    fs::create_dir_all(java.parent().unwrap()).unwrap();
    fs::write(&java, "#!/bin/sh\n").unwrap();
    fs::set_permissions(&java, fs::Permissions::from_mode(0o755)).unwrap();
    let wrapper = dir.join("gradlew");
    fs::write(&wrapper, script).unwrap();
    fs::set_permissions(&wrapper, fs::Permissions::from_mode(0o755)).unwrap();
    let mut terminal = running(&home, &dir);
    terminal.kill().unwrap();
    terminal.wait().unwrap();
    assert_cleaned(&dir);
}
