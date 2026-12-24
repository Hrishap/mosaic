mod common;

use common::Repo;
use mosaic_workspace::{capture, Head, Program, Snapshot, State};
use sha2::{Digest, Sha256};
use std::fs;
use std::os::unix::fs::{symlink, PermissionsExt};
use std::path::Path;
use std::process::{Child, Command};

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
    // A file or link where a worktree was is not a missing folder.
    fs::remove_dir_all(&broken).unwrap();
    std::os::unix::fs::symlink("nowhere", &broken).unwrap();
    let s = capture(&r.grants(), &r.dir).unwrap();
    assert_eq!(Path::new(&s.worktrees[1].path), broken);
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

/// A repository beside the project, outside a grant on the project.
fn other_repo(r: &Repo) -> std::path::PathBuf {
    let other = r.tmp.path().canonicalize().unwrap().join("other");
    fs::create_dir(&other).unwrap();
    r.git(&other, &["init", "-q", "-b", "main"]);
    fs::write(other.join("secret-name"), "x").unwrap();
    r.git(&other, &["add", "."]);
    r.git(&other, &["commit", "-q", "-m", "x"]);
    other
}

#[test]
fn linked_worktree_pointing_at_another_repository_is_not_checked() {
    let r = Repo::new();
    let w = r.add_worktree("../w", "f");
    let other = other_repo(&r);
    let gitdir = format!("gitdir: {}\n", other.join(".git").display());
    fs::write(w.join(".git"), gitdir).unwrap();
    let grants = r.grants_on(r.tmp.path());
    let s = capture(&grants, &r.dir).unwrap();
    assert_eq!(s.worktrees[1].state, None);
}

#[test]
fn linked_worktree_with_a_relative_gitdir_is_checked() {
    let r = Repo::new();
    let w = r.add_worktree("../w", "f");
    fs::write(w.join(".git"), "gitdir: ../repo/.git/worktrees/w\n").unwrap();
    let s = capture(&r.grants(), &r.dir).unwrap();
    assert!(s.worktrees[1].state.is_some());
}

#[test]
fn symlinked_git_directory_is_refused() {
    let r = Repo::new();
    let other = other_repo(&r);
    fs::remove_dir_all(r.dir.join(".git")).unwrap();
    symlink(other.join(".git"), r.dir.join(".git")).unwrap();
    assert!(capture(&r.grants(), &r.dir).is_err());
}

/// Run `f` while `dir` cannot be opened; permissions come back even on panic.
fn locked<T>(dir: &Path, f: impl FnOnce() -> T) -> T {
    struct Restore<'a>(&'a Path);
    impl Drop for Restore<'_> {
        fn drop(&mut self) {
            let _ = fs::set_permissions(self.0, fs::Permissions::from_mode(0o755));
        }
    }
    let _restore = Restore(dir);
    fs::set_permissions(dir, fs::Permissions::from_mode(0o000)).unwrap();
    f()
}

#[test]
fn unreadable_folder_fails_the_state() {
    let r = Repo::new();
    let w = r.add_worktree("../w", "f");
    for root in [&w, &r.dir] {
        fs::create_dir(root.join("private")).unwrap();
        fs::write(root.join("private/f"), "x").unwrap();
    }
    let s = locked(&w.join("private"), || {
        fs::remove_dir_all(r.dir.join("private")).unwrap();
        capture(&r.grants(), &r.dir)
    });
    assert_eq!(s.unwrap().worktrees[1].state, None);
    fs::create_dir(r.dir.join("private")).unwrap();
    r.write("private/f", "x");
    let e = locked(&r.dir.join("private"), || capture(&r.grants(), &r.dir));
    assert!(e.unwrap_err().to_string().contains("could not open"));
}

#[test]
fn submodule_ignored_by_config_is_still_recorded() {
    let r = Repo::new();
    let other = other_repo(&r);
    let url = other.to_str().unwrap();
    r.git(&r.dir, &["submodule", "add", "-q", url, "mod"]);
    r.git(&r.dir, &["commit", "-q", "-m", "sub"]);
    r.git(&r.dir, &["config", "submodule.mod.ignore", "all"]);
    r.write("mod/secret-name", "changed");
    let s = capture(&r.grants(), &r.dir).unwrap();
    assert_eq!(files(&s), [("mod".into(), None)]);
}

#[test]
fn finds_a_running_child() {
    struct Kill(Child);
    impl Drop for Kill {
        fn drop(&mut self) {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }
    let r = Repo::new();
    let _child = Kill(
        Command::new("sleep")
            .arg("30")
            .current_dir(&r.dir)
            .spawn()
            .unwrap(),
    );
    let s = capture(&r.grants(), &r.dir).unwrap();
    let sleep = Program {
        name: "sleep".into(),
        folder: r.dir.clone().into(),
    };
    assert_eq!(main_state(&s).programs, [sleep]);
}

#[test]
fn redirected_submodule_is_not_entered() {
    let r = Repo::new();
    let other = other_repo(&r);
    let url = other.to_str().unwrap();
    // A submodule with a submodule of its own.
    let mid = r.tmp.path().canonicalize().unwrap().join("mid");
    fs::create_dir(&mid).unwrap();
    r.git(&mid, &["init", "-q", "-b", "main"]);
    r.git(&mid, &["submodule", "add", "-q", url, "inner"]);
    r.git(&mid, &["commit", "-q", "-m", "x"]);
    let mid = mid.to_str().unwrap();
    r.git(&r.dir, &["submodule", "add", "-q", mid, "mod"]);
    r.git(&r.dir, &["commit", "-q", "-m", "sub"]);
    let w = r.add_worktree("../w", "f");
    let update = ["submodule", "update", "-q", "--init", "--recursive"];
    r.git(&r.dir, &update);
    r.git(&w, &update);
    let grants = r.grants_on(r.tmp.path());
    let s = capture(&grants, &r.dir).unwrap();
    assert_eq!(files(&s), []);
    assert!(s.worktrees[1].state.is_some());

    let gitdir = format!("gitdir: {}\n", other.join(".git").display());
    for sub in ["mod", "mod/inner"] {
        for (root, linked) in [(&w, true), (&r.dir, false)] {
            let file = root.join(sub).join(".git");
            let good = fs::read(&file).unwrap();
            fs::write(&file, &gitdir).unwrap();
            let s = capture(&grants, &r.dir);
            if linked {
                assert_eq!(s.unwrap().worktrees[1].state, None, "{sub}");
            } else {
                let e = s.unwrap_err().to_string();
                let want = format!("submodule {sub} points outside this repository");
                assert!(e.contains(&want), "{e}");
            }
            fs::write(&file, good).unwrap();
        }
    }
}

#[test]
fn submodule_git_folder_leading_elsewhere_is_not_entered() {
    let r = Repo::new();
    let other = other_repo(&r);
    let outside = other.to_str().unwrap();
    let sub = r.dir.join("mod");
    let init = || {
        fs::create_dir_all(&sub).unwrap();
        r.git(&sub, &["init", "-q"]);
        r.git(&sub, &["commit", "-q", "--allow-empty", "-m", "x"]);
    };
    init();
    r.git(&r.dir, &["add", "mod"]);
    let refused = |case: &str| {
        let e = capture(&r.grants(), &r.dir).unwrap_err().to_string();
        let want = "submodule mod points outside this repository";
        assert!(e.contains(want), "{case}: {e}");
    };
    assert!(capture(&r.grants(), &r.dir).is_ok());

    r.git(&sub, &["config", "core.worktree", outside]);
    refused("core.worktree");
    r.git(&sub, &["config", "--unset", "core.worktree"]);

    let commondir = format!("{outside}/.git\n");
    fs::write(sub.join(".git/commondir"), commondir).unwrap();
    refused("commondir");

    // git run here would find the project's own `.git`.
    fs::remove_dir_all(sub.join(".git")).unwrap();
    fs::create_dir(sub.join(".git")).unwrap();
    refused("empty .git");

    // No `.git`: git does not enter it.
    fs::remove_dir(sub.join(".git")).unwrap();
    assert!(capture(&r.grants(), &r.dir).is_ok());
}

#[test]
fn gitdir_line_endings_are_stripped_as_git_does() {
    let r = Repo::new();
    let w = r.add_worktree("../w", "f");
    fs::write(w.join(".git"), "gitdir: ../repo/.git/worktrees/w\r\n\n\r\n").unwrap();
    let s = capture(&r.grants(), &r.dir).unwrap();
    assert!(s.worktrees[1].state.is_some());
}

/// The parent's 'status' would run a filter set only in the submodule's config.
#[test]
fn submodule_filter_is_refused() {
    let r = Repo::new();
    let other = other_repo(&r);
    let url = other.to_str().unwrap();
    r.git(&r.dir, &["submodule", "add", "-q", url, "mod"]);
    r.git(&r.dir, &["commit", "-q", "-m", "sub"]);
    let sub = r.dir.join("mod");
    let ran = r.tmp.path().join("ran");
    let command = format!("touch {}; cat", ran.display());
    r.git(&sub, &["config", "filter.bad.clean", &command]);
    fs::write(sub.join(".gitattributes"), "* filter=bad\n").unwrap();
    // same size, other content: status has to run the filter to compare
    fs::write(sub.join("secret-name"), "y").unwrap();
    let e = capture(&r.grants(), &r.dir).unwrap_err().to_string();
    assert!(e.contains("repository config sets filter.bad.clean"), "{e}");
    assert!(!ran.exists());
}

#[test]
fn linked_worktree_filter_is_refused_not_skipped() {
    let r = Repo::new();
    let w = r.add_worktree("../w", "f");
    r.git(&r.dir, &["config", "extensions.worktreeConfig", "true"]);
    let ran = r.tmp.path().join("ran");
    let command = format!("touch {}; cat", ran.display());
    r.git(&w, &["config", "--worktree", "filter.bad.clean", &command]);
    let e = capture(&r.grants(), &r.dir).unwrap_err().to_string();
    assert!(e.contains("repository config sets filter.bad.clean"), "{e}");
    assert!(!ran.exists());
}
