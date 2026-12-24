mod common;

use common::on_terminal;
use std::ffi::OsStr;
use std::fs;
use std::io::Write;
use std::path::PathBuf;
use std::process::{Command, Output, Stdio};
use tempfile::TempDir;

struct Fx {
    _t: TempDir,
    home: PathBuf,
    repo: PathBuf,
}

/// A temp HOME with a one-commit repository on `main` and, if `granted`, a read grant.
fn fixture(granted: bool) -> Fx {
    let t = tempfile::tempdir().unwrap();
    let home = t.path().canonicalize().unwrap();
    let repo = home.join("repo");
    fs::create_dir(&repo).unwrap();
    let f = Fx { _t: t, home, repo };
    git(&f, &["init", "-q", "-b", "main"]);
    fs::write(f.repo.join("a.txt"), "hi").unwrap();
    git(&f, &["add", "."]);
    git(&f, &["commit", "-q", "-m", "init"]);
    if granted {
        let conf = f.home.join(".config/mosaic");
        fs::create_dir_all(&conf).unwrap();
        let text = format!("[grants]\nread = [{:?}]\n", f.home.to_str().unwrap());
        fs::write(conf.join("grants.toml"), text).unwrap();
    }
    f
}

fn git(f: &Fx, args: &[&str]) -> String {
    let o = Command::new("git")
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .arg("-C")
        .arg(&f.repo)
        .args(["-c", "user.name=t", "-c", "user.email=t@t"])
        .args(args)
        .output()
        .unwrap();
    assert!(o.status.success(), "git {args:?}: {}", text(&o));
    String::from_utf8_lossy(&o.stdout).into_owned()
}

fn mosaic(f: &Fx, args: &[&str]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_mosaic"))
        .args(args)
        .env("HOME", &f.home)
        .output()
        .unwrap()
}

fn text(o: &Output) -> String {
    String::from_utf8_lossy(&o.stdout).into_owned() + &String::from_utf8_lossy(&o.stderr)
}

fn ok(f: &Fx, args: &[&str]) -> String {
    let o = mosaic(f, args);
    assert!(o.status.success(), "{args:?}: {}", text(&o));
    text(&o)
}

fn fails(f: &Fx, args: &[&str]) -> String {
    let o = mosaic(f, args);
    assert_eq!(o.status.code(), Some(1), "{args:?}: {}", text(&o));
    text(&o)
}

#[test]
fn save_list_plan() {
    let f = fixture(true);
    let repo = f.repo.to_str().unwrap();
    let out = ok(&f, &["snapshot", "save", repo, "--name", "before lunch"]);
    assert!(out.contains("saved S-0001"), "{out}");
    let list = ok(&f, &["snapshot", "list"]);
    for part in ["S-0001", "before lunch", repo] {
        assert!(list.contains(part), "{list}");
    }
    let same = ok(&f, &["plan", "restore", "S-0001"]);
    assert!(same.contains("branch and commit unchanged"), "{same}");

    git(&f, &["switch", "-q", "-c", "f"]);
    let out = ok(&f, &["plan", "restore", "S-0001"]);
    assert!(out.contains("can rebuild: switch f -> main"), "{out}");
    assert!(out.contains("Nothing was changed."), "{out}");
    assert!(
        out.trim_end()
            .ends_with("unsaved text inside programs is never captured."),
        "{out}"
    );
    assert_eq!(git(&f, &["branch", "--show-current"]).trim(), "f");
}

#[test]
fn default_name_is_a_utc_time() {
    let f = fixture(true);
    ok(&f, &["snapshot", "save", f.repo.to_str().unwrap()]);
    let list = ok(&f, &["snapshot", "list"]);
    let name = list.split_once("S-0001 ").expect("a row").1;
    let shape: String = name
        .chars()
        .take(20)
        .map(|c| if c.is_ascii_digit() { '0' } else { c })
        .collect();
    assert_eq!(shape, "0000-00-00 00:00 UTC", "{list}");
}

#[test]
fn hostile_names_are_escaped() {
    let f = fixture(true);
    fs::write(f.repo.join("x\nS-9999 forged"), "x").unwrap();
    let repo = f.repo.to_str().unwrap();
    ok(
        &f,
        &["snapshot", "save", repo, "--name", "n\nS-9999 forged"],
    );
    for args in [&["snapshot", "list"][..], &["plan", "restore", "S-0001"]] {
        let out = ok(&f, args);
        assert!(out.contains("\\x0aS-9999"), "{out}");
        assert!(!out.lines().any(|l| l.starts_with("S-9999")), "{out}");
    }
}

#[test]
fn save_names_worktrees_it_did_not_check() {
    let f = fixture(true);
    let w = f.home.join("w\nsaved S-9999");
    git(
        &f,
        &["worktree", "add", "-q", "-b", "f", w.to_str().unwrap()],
    );
    // A file where the folder was: it cannot be captured.
    fs::remove_dir_all(&w).unwrap();
    fs::write(&w, "x").unwrap();
    let out = ok(&f, &["snapshot", "save", f.repo.to_str().unwrap()]);
    let lines: Vec<&str> = out.lines().collect();
    assert_eq!(lines.len(), 2, "{out}");
    assert!(lines[0].starts_with("saved S-0001 "), "{out}");
    assert!(lines[1].starts_with("not checked: "), "{out}");
    assert!(lines[1].contains("w\\x0asaved S-9999"), "{out}");
}

#[test]
fn unknown_id() {
    let f = fixture(true);
    let out = fails(&f, &["plan", "restore", "S-0009"]);
    assert!(out.contains("no snapshot S-0009"), "{out}");
    assert!(ok(&f, &["snapshot", "list"]).contains("no snapshots saved"));
    assert!(!f.home.join(".local").exists(), "no database");
    ok(&f, &["snapshot", "save", f.repo.to_str().unwrap()]);
    let out = fails(&f, &["plan", "restore", "S-0009"]);
    assert!(out.contains("no snapshot S-0009"), "{out}");
}

#[test]
fn no_grants() {
    let f = fixture(false);
    let repo = f.repo.to_str().unwrap();
    for args in [
        &["snapshot", "save", repo][..],
        &["plan", "restore", "S-0001"],
    ] {
        let out = fails(&f, args);
        assert!(out.contains("everything is denied"), "{out}");
    }
    assert!(!f.home.join(".local").exists(), "no database");
}

/// `mosaic apply restore S-0001` at a terminal, answering the prompt.
fn apply(f: &Fx, answer: &str) -> Output {
    let args = ["apply", "restore", "S-0001"].map(OsStr::new);
    on_terminal(&f.home, &args, "", &format!("{answer}\n"))
}

/// Saved on `main`, now on `f`, with a modify grant.
fn switched_away() -> Fx {
    let f = fixture(true);
    let home = f.home.to_str().unwrap();
    let grants = format!("[grants]\nread = [{home:?}]\nmodify = [{home:?}]\n");
    fs::write(f.home.join(".config/mosaic/grants.toml"), grants).unwrap();
    ok(&f, &["snapshot", "save", f.repo.to_str().unwrap()]);
    git(&f, &["switch", "-q", "-c", "f"]);
    f
}

#[test]
fn apply_refuses_a_pipe() {
    let f = switched_away();
    let mut child = Command::new(env!("CARGO_BIN_EXE_mosaic"))
        .args(["apply", "restore", "S-0001"])
        .env("HOME", &f.home)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    // The child may exit without reading; a broken pipe is fine.
    let _ = child.stdin.take().unwrap().write_all(b"yes\n");
    let o = child.wait_with_output().unwrap();
    let out = text(&o);
    assert_eq!(o.status.code(), Some(1), "{out}");
    assert!(
        out.contains("approval needs a terminal; run this yourself, not through a pipe"),
        "{out}"
    );
    assert!(!out.contains("Type yes"), "{out}");
    assert_eq!(git(&f, &["branch", "--show-current"]).trim(), "f");
    assert!(ok(&f, &["history"]).contains("no actions recorded"));
}

#[test]
fn apply_restore_asks_then_rebuilds() {
    let f = switched_away();
    let out = text(&apply(&f, "no"));
    assert!(out.contains("can rebuild: switch f -> main"), "{out}");
    let note = out.find("unsaved text inside programs is never captured.");
    assert!(note.is_some() && note < out.find("Type yes"), "{out}");
    assert_eq!(git(&f, &["branch", "--show-current"]).trim(), "f");
    assert!(ok(&f, &["history"]).contains("no actions recorded"));

    let o = apply(&f, "yes");
    let out = text(&o);
    assert!(o.status.success(), "{out}");
    assert!(out.contains("1 of 1 change(s) done."), "{out}");
    assert!(out.contains("Undo with: mosaic undo --group "), "{out}");
    assert_eq!(git(&f, &["branch", "--show-current"]).trim(), "main");
}

#[test]
fn apply_restore_without_modify_on_a_worktree_changes_nothing() {
    let f = fixture(true);
    let side = f.home.join("side");
    git(
        &f,
        &[
            "worktree",
            "add",
            "-q",
            "-b",
            "side",
            side.to_str().unwrap(),
        ],
    );
    let (home, repo) = (f.home.to_str().unwrap(), f.repo.to_str().unwrap());
    let grants = format!("[grants]\nread = [{home:?}]\nmodify = [{repo:?}]\n");
    fs::write(f.home.join(".config/mosaic/grants.toml"), grants).unwrap();
    ok(&f, &["snapshot", "save", repo]);
    // The switch alone would be allowed; it must not run either.
    git(&f, &["switch", "-q", "-c", "f"]);
    fs::remove_dir_all(&side).unwrap();

    let o = apply(&f, "yes");
    let out = text(&o);
    assert_eq!(o.status.code(), Some(1), "{out}");
    assert!(out.contains("is not allowed"), "{out}");
    assert!(out.contains(side.to_str().unwrap()), "{out}");
    assert!(!out.contains("Type yes"), "{out}");
    assert_eq!(git(&f, &["branch", "--show-current"]).trim(), "f");
    assert!(!side.exists());
    assert!(ok(&f, &["history"]).contains("no actions recorded"));
}

#[test]
fn apply_restore_twice_asks_nothing() {
    let f = switched_away();
    assert!(apply(&f, "yes").status.success());
    let o = apply(&f, "yes");
    let out = text(&o);
    assert!(o.status.success(), "{out}");
    let note = out.find("unsaved text inside programs is never captured.");
    assert!(
        note.is_some() && note < out.find("nothing to rebuild"),
        "{out}"
    );
    assert!(!out.contains("Type yes"), "{out}");
}
