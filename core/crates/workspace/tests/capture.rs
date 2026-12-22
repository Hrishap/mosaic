mod common;

use common::Repo;
use mosaic_workspace::{capture, Head, Snapshot, State};
use sha2::{Digest, Sha256};
use std::fs;
use std::os::unix::fs::symlink;
use std::path::Path;

fn hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

fn main_state(s: &Snapshot) -> &State {
    s.worktrees[0].state.as_ref().unwrap()
}

/// `(path, sha256)` of the main worktree's files, sorted by path.
fn files(s: &Snapshot) -> Vec<(String, Option<String>)> {
    let mut v: Vec<_> = main_state(s)
        .files
        .iter()
        .map(|f| (f.path.to_str().unwrap().into(), f.sha256.clone()))
        .collect();
    v.sort();
    v
}

#[test]
fn records_main_first_from_a_linked_worktree() {
    let r = Repo::new();
    let w = r.add_worktree("../w", "f");
    let s = capture(&r.grants(), &w).unwrap();
    assert_eq!(s.project, r.dir.as_os_str());
    let paths: Vec<_> = s.worktrees.iter().map(|w| Path::new(&w.path)).collect();
    assert_eq!(paths, [r.dir.as_path(), w.as_path()]);
    let heads: Vec<_> = s
        .worktrees
        .iter()
        .map(|w| w.state.as_ref().unwrap().head.clone())
        .collect();
    assert_eq!(
        heads,
        [Head::Branch("main".into()), Head::Branch("f".into())]
    );
    assert_eq!(main_state(&s).commit.len(), 40);
}

#[test]
fn records_dirty_and_untracked_not_ignored() {
    let r = Repo::new();
    r.write("a.txt", "changed");
    r.write("new.txt", "fresh");
    r.write(".env", "SECRET=hunter2");
    let s = capture(&r.grants(), &r.dir).unwrap();
    assert_eq!(
        files(&s),
        [
            ("a.txt".into(), Some(hex(b"changed"))),
            ("new.txt".into(), Some(hex(b"fresh"))),
        ]
    );
    let json = serde_json::to_string(&s).unwrap();
    assert!(!json.contains("hunter2") && !json.contains(".env"));
}

#[test]
fn symlink_is_hashed_as_its_target() {
    let r = Repo::new();
    let outside = r.tmp.path().join("outside");
    fs::write(&outside, "do not read").unwrap();
    symlink(&outside, r.dir.join("link")).unwrap();
    let s = capture(&r.grants(), &r.dir).unwrap();
    let target = outside.to_str().unwrap().as_bytes();
    assert_eq!(files(&s), [("link".into(), Some(hex(target)))]);
}

#[test]
fn file_behind_a_symlinked_folder_is_not_read() {
    let r = Repo::new();
    fs::create_dir(r.dir.join("sub")).unwrap();
    r.write("sub/f", "inside");
    r.git(&r.dir, &["add", "sub"]);
    r.git(&r.dir, &["commit", "-q", "-m", "sub"]);
    let outside = r.tmp.path().join("out");
    fs::create_dir(&outside).unwrap();
    fs::write(outside.join("f"), "do not read").unwrap();
    fs::remove_dir_all(r.dir.join("sub")).unwrap();
    symlink(&outside, r.dir.join("sub")).unwrap();
    let s = capture(&r.grants(), &r.dir).unwrap();
    assert!(files(&s).contains(&("sub/f".into(), None)));
}

#[test]
fn detached_and_hidden() {
    let r = Repo::new();
    assert!(!main_state(&capture(&r.grants(), &r.dir).unwrap()).hidden);
    r.git(&r.dir, &["switch", "-q", "--detach"]);
    r.git(&r.dir, &["update-index", "--assume-unchanged", "a.txt"]);
    let s = capture(&r.grants(), &r.dir).unwrap();
    assert_eq!(main_state(&s).head, Head::Detached);
    assert!(main_state(&s).hidden);
}

#[test]
fn nested_worktree_is_not_an_edit() {
    let r = Repo::new();
    r.add_worktree("nested", "f");
    let s = capture(&r.grants(), &r.dir).unwrap();
    assert_eq!(s.worktrees.len(), 2);
    assert_eq!(files(&s), []);
}

#[test]
fn outside_grant_worktree_is_named_only() {
    let r = Repo::new();
    let w = r.add_worktree("../w", "f");
    let s = capture(&r.grants_on(&r.dir), &r.dir).unwrap();
    assert_eq!(Path::new(&s.worktrees[1].path), w);
    assert_eq!(s.worktrees[1].state, None);
}

#[test]
fn missing_folder_is_not_recorded_and_broken_one_is_not_checked() {
    let r = Repo::new();
    let gone = r.add_worktree("../gone", "g");
    fs::remove_dir_all(gone).unwrap();
    // Without its `.git` file, git run here would answer for the main worktree.
    let broken = r.add_worktree("broken", "b");
    fs::remove_file(broken.join(".git")).unwrap();
    let s = capture(&r.grants(), &r.dir).unwrap();
    assert_eq!(s.worktrees.len(), 2);
    assert_eq!(s.worktrees[1].state, None);
}

#[test]
fn refuses() {
    let r = Repo::new();
    let tmp = r.tmp.path().canonicalize().unwrap();
    let err = |dir: &Path| capture(&r.grants(), dir).unwrap_err().to_string();

    let plain = tmp.join("plain");
    fs::create_dir(&plain).unwrap();
    err(&plain);

    assert!(capture(&r.grants_on(&plain), &r.dir).is_err());

    let empty = tmp.join("empty");
    fs::create_dir(&empty).unwrap();
    r.git(&empty, &["init", "-q"]);
    assert!(err(&empty).contains("no commits"));

    let bare = tmp.join("bare");
    fs::create_dir(&bare).unwrap();
    r.git(&bare, &["init", "-q", "--bare"]);
    err(&bare);

    let sep = tmp.join("sep");
    fs::create_dir(&sep).unwrap();
    r.git(&sep, &["init", "-q", "--separate-git-dir", "../sep.git"]);
    r.git(&sep, &["commit", "-q", "--allow-empty", "-m", "x"]);
    err(&sep);

    let src = r.dir.to_str().unwrap();
    let sup = tmp.join("super");
    fs::create_dir(&sup).unwrap();
    r.git(&sup, &["init", "-q"]);
    r.git(&sup, &["submodule", "add", "-q", src, "mod"]);
    err(&sup.join("mod"));
}
