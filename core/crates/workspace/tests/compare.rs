mod common;

use common::Repo;
use mosaic_workspace::{capture, compare, Cannot, Edit, Report, Snapshot, Verdict};
use std::ffi::OsStr;
use std::fs;
use std::os::unix::ffi::OsStrExt;
use std::path::PathBuf;
use std::process::{Child, Command};

fn save(r: &Repo) -> Snapshot {
    capture(&r.grants(), &r.dir).unwrap()
}

fn report(r: &Repo, s: &Snapshot) -> Report {
    compare(&r.grants(), s).unwrap()
}

/// The main worktree's verdict.
fn verdict(r: &Repo, s: &Snapshot) -> Verdict {
    report(r, s).worktrees[0].verdict.clone()
}

fn git(r: &Repo, args: &[&str]) {
    r.git(&r.dir, args);
}

fn head(r: &Repo) -> String {
    let o = Command::new("git")
        .arg("-C")
        .arg(&r.dir)
        .args(["rev-parse", "HEAD"])
        .output()
        .unwrap();
    String::from_utf8(o.stdout).unwrap().trim().into()
}

fn commit(r: &Repo) {
    git(r, &["commit", "-q", "--allow-empty", "-m", "x"]);
}

#[test]
fn unchanged() {
    let r = Repo::new();
    let s = save(&r);
    let got = report(&r, &s);
    assert!(!got.project_missing && got.added.is_empty());
    assert_eq!(got.worktrees[0].path, r.dir);
    assert_eq!(got.worktrees[0].verdict, Verdict::Unchanged);
    git(&r, &["switch", "-q", "--detach"]);
    let s = save(&r);
    assert_eq!(verdict(&r, &s), Verdict::Unchanged);
}

#[test]
fn other_branch_clean_switches() {
    let r = Repo::new();
    let s = save(&r);
    let saved = head(&r);
    git(&r, &["switch", "-q", "-c", "f"]);
    commit(&r);
    assert_eq!(
        verdict(&r, &s),
        Verdict::Switch {
            branch: "main".into(),
            commit: saved.clone(),
            saved_commit: saved,
            from_branch: "f".into(),
            from_commit: head(&r),
        }
    );
}

#[test]
fn other_branch_dirty_or_untracked() {
    for file in ["a.txt", "new.txt"] {
        let r = Repo::new();
        let s = save(&r);
        git(&r, &["switch", "-q", "-c", "f"]);
        r.write(file, "changed");
        assert_eq!(verdict(&r, &s), Verdict::Cannot(Cannot::Uncommitted));
    }
}

#[test]
fn other_branch_hidden() {
    let r = Repo::new();
    let s = save(&r);
    git(&r, &["switch", "-q", "-c", "f"]);
    git(&r, &["update-index", "--assume-unchanged", "a.txt"]);
    r.write("a.txt", "changed");
    assert_eq!(verdict(&r, &s), Verdict::Cannot(Cannot::Hidden));
}

#[test]
fn now_detached() {
    let r = Repo::new();
    let s = save(&r);
    commit(&r);
    git(&r, &["switch", "-q", "--detach"]);
    assert_eq!(verdict(&r, &s), Verdict::Cannot(Cannot::NowDetached));
}

#[test]
fn was_detached() {
    let r = Repo::new();
    git(&r, &["switch", "-q", "--detach"]);
    let s = save(&r);
    git(&r, &["switch", "-q", "-c", "g"]);
    assert_eq!(verdict(&r, &s), Verdict::Cannot(Cannot::WasDetached));
}

#[test]
fn same_branch_moved() {
    let r = Repo::new();
    let s = save(&r);
    let saved = head(&r);
    commit(&r);
    let now = head(&r);
    assert_eq!(
        verdict(&r, &s),
        Verdict::Cannot(Cannot::Moved { saved, now })
    );
}

#[test]
fn saved_branch_deleted_or_in_use() {
    let r = Repo::new();
    let s = save(&r);
    let saved = head(&r);
    git(&r, &["switch", "-q", "-c", "f"]);
    git(&r, &["worktree", "add", "-q", "../w", "main"]);
    let w = r.tmp.path().canonicalize().unwrap().join("w");
    let in_use = Verdict::Cannot(Cannot::BranchInUse {
        at: w.clone(),
        saved: saved.clone(),
    });
    assert_eq!(verdict(&r, &s), in_use);
    // Git still counts the branch as checked out after the folder is gone.
    fs::remove_dir_all(&w).unwrap();
    assert_eq!(verdict(&r, &s), in_use);
    git(&r, &["worktree", "prune"]);
    git(&r, &["branch", "-q", "-D", "main"]);
    assert_eq!(
        verdict(&r, &s),
        Verdict::Cannot(Cannot::BranchGone { saved })
    );
}

#[test]
fn non_utf8_branch_is_not_offered() {
    let r = Repo::new();
    let s = save(&r);
    let status = Command::new("git")
        .arg("-C")
        .arg(&r.dir)
        .args(["switch", "-q", "-c"])
        .arg(OsStr::from_bytes(b"f\xff"))
        .status()
        .unwrap();
    assert!(status.success());
    assert_eq!(verdict(&r, &s), Verdict::Cannot(Cannot::NonUtf8Branch));
}

#[test]
fn nested_worktree_does_not_block_switch() {
    let r = Repo::new();
    r.add_worktree("nested", "n");
    let s = save(&r);
    git(&r, &["switch", "-q", "-c", "f"]);
    assert!(matches!(verdict(&r, &s), Verdict::Switch { .. }));
}

#[test]
fn edits() {
    let r = Repo::new();
    for f in ["keep", "change", "commit", "restore", "gone", "back"] {
        r.write(f, "old");
    }
    git(&r, &["add", "."]);
    git(&r, &["commit", "-q", "-m", "files"]);
    for f in ["keep", "change", "commit", "restore"] {
        r.write(f, "edited");
    }
    fs::remove_file(r.dir.join("gone")).unwrap();
    fs::remove_file(r.dir.join("back")).unwrap();
    // A nested repository is listed as a folder, which has no hash.
    fs::create_dir(r.dir.join("repo2")).unwrap();
    r.git(&r.dir.join("repo2"), &["init", "-q"]);
    let s = save(&r);
    r.write("change", "again");
    git(&r, &["add", "commit"]);
    git(&r, &["commit", "-q", "-m", "c"]);
    git(&r, &["checkout", "-q", "--", "restore"]);
    r.write("back", "other");
    let mut got = report(&r, &s).worktrees[0].edits.clone();
    got.sort_by(|a, b| a.0.cmp(&b.0));
    let want = [
        ("back", Edit::Changed),
        ("change", Edit::Changed),
        ("commit", Edit::Committed),
        ("gone", Edit::Kept),
        ("keep", Edit::Kept),
        ("repo2/", Edit::NotCompared),
        ("restore", Edit::Gone),
    ]
    .map(|(p, e)| (PathBuf::from(p), e));
    assert_eq!(got, want);
}

#[test]
fn programs() {
    struct Kill(Child);
    impl Drop for Kill {
        fn drop(&mut self) {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }
    let r = Repo::new();
    let child = Kill(
        Command::new("sleep")
            .arg("30")
            .current_dir(&r.dir)
            .spawn()
            .unwrap(),
    );
    let s = save(&r);
    let running = || {
        let w = report(&r, &s).worktrees.remove(0);
        w.programs.iter().map(|(_, up)| *up).collect::<Vec<_>>()
    };
    assert_eq!(running(), [true]);
    drop(child);
    assert_eq!(running(), [false]);
}

#[test]
fn added_worktree_listed() {
    let r = Repo::new();
    let s = save(&r);
    let w = r.add_worktree("../w", "f");
    assert_eq!(report(&r, &s).added, [w]);
}

fn reason(v: &Verdict) -> &str {
    match v {
        Verdict::NotChecked(why) => why,
        v => panic!("{v:?}"),
    }
}

#[test]
fn not_checked() {
    let r = Repo::new();
    let w = r.add_worktree("../w", "f");
    fs::write(w.join("new"), "x").unwrap();
    let s = save(&r);

    // Grant on the main folder only.
    let got = compare(&r.grants_on(&r.dir), &s).unwrap();
    assert_eq!(got.worktrees[0].verdict, Verdict::Unchanged);
    assert!(reason(&got.worktrees[1].verdict).contains("grant"));
    assert_eq!(got.worktrees[1].edits, [("new".into(), Edit::NotCompared)]);

    // No grant on the project.
    let got = compare(&r.grants_on(&w), &s).unwrap();
    for wt in &got.worktrees {
        assert!(reason(&wt.verdict).contains("grant"));
    }

    // Not checked when saved.
    let narrow = capture(&r.grants_on(&r.dir), &r.dir).unwrap();
    reason(&report(&r, &narrow).worktrees[1].verdict);

    let s = save(&r);
    fs::remove_dir_all(&w).unwrap();
    assert_eq!(reason(&report(&r, &s).worktrees[1].verdict), "missing");
}

#[test]
fn folder_that_is_now_another_project_or_gone() {
    let r = Repo::new();
    let s = save(&r);
    let tmp = r.tmp.path().canonicalize().unwrap();
    // Without its `.git`, the enclosing repository would answer for the folder.
    r.git(&tmp, &["init", "-q"]);
    r.git(&tmp, &["commit", "-q", "--allow-empty", "-m", "outer"]);
    fs::remove_dir_all(r.dir.join(".git")).unwrap();
    assert!(reason(&verdict(&r, &s)).contains("project"));

    fs::remove_dir_all(&r.dir).unwrap();
    let got = report(&r, &s);
    assert!(got.project_missing && got.worktrees.is_empty() && got.added.is_empty());
}

#[test]
fn committed_only_when_head_confirms_it() {
    let r = Repo::new();
    for f in ["gone", "skipped", "[x]", "x"] {
        r.write(f, "old");
    }
    git(&r, &["add", "."]);
    git(&r, &["commit", "-q", "-m", "files"]);
    r.write("a.txt", "edited");
    r.write("[x]", "edited");
    r.write("ignored", "fresh");
    fs::remove_file(r.dir.join("gone")).unwrap();
    fs::remove_file(r.dir.join("skipped")).unwrap();
    let s = save(&r);
    git(&r, &["update-index", "--assume-unchanged", "a.txt"]);
    git(&r, &["update-index", "--skip-worktree", "skipped"]);
    r.write(".git/info/exclude", "ignored\n");
    git(&r, &["--literal-pathspecs", "add", "--", "[x]"]);
    git(&r, &["rm", "-q", "--cached", "gone"]);
    git(&r, &["commit", "-q", "-m", "c"]);
    let mut got = report(&r, &s).worktrees[0].edits.clone();
    got.sort_by(|a, b| a.0.cmp(&b.0));
    let want = [
        ("[x]", Edit::Committed),
        ("a.txt", Edit::NotCompared),
        ("gone", Edit::Committed),
        ("ignored", Edit::NotCompared),
        ("skipped", Edit::NotCompared),
    ]
    .map(|(p, e)| (PathBuf::from(p), e));
    assert_eq!(got, want);
}
