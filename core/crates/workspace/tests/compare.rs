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
    assert!(matches!(
        report(&r, &s).worktrees[1].verdict,
        Verdict::Attach { .. }
    ));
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

#[test]
fn staged_and_unstaged_parts_are_not_compared() {
    let r = Repo::new();
    for f in ["mm", "md"] {
        r.write(f, "old");
    }
    git(&r, &["add", "."]);
    git(&r, &["commit", "-q", "-m", "files"]);
    for f in ["mm", "md", "am"] {
        r.write(f, "staged");
    }
    git(&r, &["add", "."]);
    r.write("mm", "unstaged");
    r.write("am", "unstaged");
    fs::remove_file(r.dir.join("md")).unwrap();
    let s = save(&r);
    let mut got = report(&r, &s).worktrees[0].edits.clone();
    got.sort_by(|a, b| a.0.cmp(&b.0));
    let want = ["am", "md", "mm"].map(|p| (PathBuf::from(p), Edit::NotCompared));
    assert_eq!(got, want);
}

#[test]
fn reverted_mode_change_is_gone_not_committed() {
    use std::os::unix::fs::PermissionsExt;
    let r = Repo::new();
    let file = r.dir.join("a.txt");
    let mode = |m| fs::set_permissions(&file, fs::Permissions::from_mode(m)).unwrap();
    mode(0o755);
    let s = save(&r);
    mode(0o644);
    assert_eq!(
        report(&r, &s).worktrees[0].edits,
        [("a.txt".into(), Edit::Gone)]
    );
}

/// A saved worktree `../w` on branch `f`.
fn saved_w() -> (Repo, PathBuf, Snapshot) {
    let r = Repo::new();
    let w = r.add_worktree("../w", "f");
    let s = save(&r);
    (r, w, s)
}

/// The linked worktree's verdict.
fn linked(r: &Repo, s: &Snapshot) -> Verdict {
    report(r, s).worktrees[1].verdict.clone()
}

fn attach(commit: String, saved_commit: String) -> Verdict {
    Verdict::Attach {
        branch: "f".into(),
        commit,
        saved_commit,
    }
}

#[test]
fn missing_attaches() {
    let (r, w, s) = saved_w();
    fs::remove_dir_all(&w).unwrap();
    assert_eq!(linked(&r, &s), attach(head(&r), head(&r)));
    // With git's record of it cleared too.
    git(&r, &["worktree", "prune"]);
    assert_eq!(linked(&r, &s), attach(head(&r), head(&r)));
}

#[test]
fn missing_attaches_at_new_tip() {
    let (r, w, s) = saved_w();
    let saved = head(&r);
    fs::remove_dir_all(&w).unwrap();
    commit(&r);
    git(&r, &["update-ref", "refs/heads/f", "HEAD"]);
    assert_eq!(linked(&r, &s), attach(head(&r), saved));
}

#[test]
fn missing_branch_gone_or_in_use() {
    let (r, w, s) = saved_w();
    let saved = head(&r);
    fs::remove_dir_all(&w).unwrap();
    git(&r, &["worktree", "prune"]);
    let x = r.tmp.path().canonicalize().unwrap().join("x");
    git(&r, &["worktree", "add", "-q", "../x", "f"]);
    assert_eq!(
        linked(&r, &s),
        Verdict::Cannot(Cannot::BranchInUse {
            at: x.clone(),
            saved: saved.clone(),
        })
    );
    git(&r, &["update-ref", "-d", "refs/heads/f"]);
    assert_eq!(
        linked(&r, &s),
        Verdict::Cannot(Cannot::BranchGone { saved })
    );
}

#[test]
fn missing_was_detached() {
    let r = Repo::new();
    let w = r.add_worktree("../w", "f");
    r.git(&w, &["switch", "-q", "--detach"]);
    let s = save(&r);
    fs::remove_dir_all(&w).unwrap();
    assert_eq!(linked(&r, &s), Verdict::Cannot(Cannot::WasDetached));
}

#[test]
fn parent_gone() {
    let r = Repo::new();
    let sub = r.tmp.path().canonicalize().unwrap().join("sub");
    fs::create_dir(&sub).unwrap();
    r.add_worktree("../sub/w", "f");
    let s = save(&r);
    fs::remove_dir_all(&sub).unwrap();
    assert_eq!(linked(&r, &s), Verdict::Cannot(Cannot::ParentGone));
    // A file where the parent folder was.
    fs::write(&sub, "x").unwrap();
    assert_eq!(linked(&r, &s), Verdict::Cannot(Cannot::ParentGone));
    // A link to another folder: the worktree would land somewhere else.
    fs::remove_file(&sub).unwrap();
    std::os::unix::fs::symlink(&r.dir, &sub).unwrap();
    assert_eq!(linked(&r, &s), Verdict::Cannot(Cannot::ParentGone));
}

#[test]
fn occupied() {
    use std::os::unix::fs::symlink;
    let put: [fn(&std::path::Path); 5] = [
        |w| fs::create_dir(w).unwrap(),
        |w| fs::write(w, "x").unwrap(),
        |w| symlink("nowhere", w).unwrap(),
        |w| symlink("repo", w).unwrap(),
        // Another repository.
        |w| {
            fs::create_dir(w).unwrap();
            fs::create_dir(w.join(".git")).unwrap();
        },
    ];
    for put in put {
        for prune in [false, true] {
            let (r, w, s) = saved_w();
            fs::remove_dir_all(&w).unwrap();
            if prune {
                git(&r, &["worktree", "prune"]);
            }
            put(&w);
            assert_eq!(linked(&r, &s), Verdict::Cannot(Cannot::Occupied));
        }
    }
}

#[test]
fn project_occupied() {
    let (r, _, s) = saved_w();
    fs::remove_dir_all(&r.dir).unwrap();
    std::os::unix::fs::symlink("nowhere", &r.dir).unwrap();
    assert_eq!(verdict(&r, &s), Verdict::Cannot(Cannot::Occupied));
    reason(&linked(&r, &s));
}

#[test]
fn missing_outside_grant() {
    let (r, w, s) = saved_w();
    fs::remove_dir_all(&w).unwrap();
    let got = compare(&r.grants_on(&r.dir), &s).unwrap();
    assert!(reason(&got.worktrees[1].verdict).contains("grant"));
}

/// The verdict after `before` runs, then the folder of `w` is deleted.
fn record(before: impl FnOnce(&Repo, &std::path::Path)) -> Verdict {
    let (r, w, s) = saved_w();
    before(&r, &w);
    fs::remove_dir_all(&w).unwrap();
    linked(&r, &s)
}

fn holds(why: &'static str) -> Verdict {
    Verdict::Cannot(Cannot::RecordHoldsWork(why))
}

#[test]
fn record_holds_work() {
    let got = record(|r, _| git(r, &["worktree", "lock", "../w"]));
    assert_eq!(got, holds("locked"));
    let got = record(|r, w| r.git(w, &["switch", "-q", "-c", "g"]));
    assert_eq!(got, holds("another branch"));
    let got = record(|r, w| r.git(w, &["switch", "-q", "--detach"]));
    assert_eq!(got, holds("another branch"));
    let got = record(|r, w| {
        fs::write(w.join("a.txt"), "staged").unwrap();
        r.git(w, &["add", "a.txt"]);
    });
    assert_eq!(got, holds("staged changes"));
    for mark in [
        "MERGE_HEAD",
        "CHERRY_PICK_HEAD",
        "REVERT_HEAD",
        "BISECT_LOG",
        "rebase-merge",
        "rebase-apply",
        "sequencer",
        "NOTES_MERGE_REF",
        "NOTES_MERGE_WORKTREE",
    ] {
        let got = record(|r, _| r.write(&format!(".git/worktrees/w/{mark}"), "x"));
        assert_eq!(got, holds("unfinished operation"), "{mark}");
    }
    // A record that cannot be read is not offered.
    let got = record(|r, _| r.write(".git/worktrees/w/index", "junk"));
    reason(&got);
}

#[test]
fn project_gone() {
    let (r, w, s) = saved_w();
    fs::remove_dir_all(&w).unwrap();
    fs::remove_dir_all(&r.dir).unwrap();
    let got = report(&r, &s);
    assert!(got.project_missing && got.worktrees.is_empty());
}

#[test]
fn branch_advanced_with_file_changes_attaches() {
    let (r, w, s) = saved_w();
    let saved = head(&r);
    fs::remove_dir_all(&w).unwrap();
    r.write("a.txt", "newer");
    git(&r, &["commit", "-q", "-a", "-m", "newer"]);
    git(&r, &["update-ref", "refs/heads/f", "HEAD"]);
    assert_eq!(linked(&r, &s), attach(head(&r), saved));
}

#[test]
fn only_missing_lists_saved_programs_as_stopped() {
    let r = Repo::new();
    let w = r.add_worktree("../w", "f");
    let mut child = Command::new("sleep")
        .arg("30")
        .current_dir(&w)
        .spawn()
        .unwrap();
    let s = save(&r);
    child.kill().unwrap();
    child.wait().unwrap();
    let running = || {
        let w = report(&r, &s).worktrees.remove(1);
        w.programs.iter().map(|(_, up)| *up).collect::<Vec<_>>()
    };
    fs::remove_dir_all(&w).unwrap();
    assert_eq!(running(), [false]);
    // Occupied: programs were never looked for.
    fs::write(&w, "x").unwrap();
    assert_eq!(running(), [false; 0]);
}

#[test]
fn record_holds_submodule_repositories() {
    let r = Repo::new();
    let src = r.tmp.path().canonicalize().unwrap().join("src");
    fs::create_dir(&src).unwrap();
    r.git(&src, &["init", "-q"]);
    r.git(&src, &["commit", "-q", "--allow-empty", "-m", "s"]);
    git(
        &r,
        &["submodule", "add", "-q", src.to_str().unwrap(), "mod"],
    );
    git(&r, &["commit", "-q", "-m", "mod"]);
    let w = r.add_worktree("../w", "f");
    r.git(&w, &["submodule", "update", "-q", "--init"]);
    let s = save(&r);
    // This commit exists only under the record folder.
    r.git(
        &w.join("mod"),
        &["commit", "-q", "--allow-empty", "-m", "only"],
    );
    fs::remove_dir_all(&w).unwrap();
    assert_eq!(linked(&r, &s), holds("submodule repositories"));
}

#[test]
fn record_holds_commits_or_refs() {
    let got = record(|r, w| {
        r.git(w, &["switch", "-q", "--detach"]);
        r.git(w, &["commit", "-q", "--allow-empty", "-m", "only"]);
        r.git(w, &["switch", "-q", "f"]);
    });
    assert_eq!(got, holds("commits no branch holds"));
    let got = record(|r, w| r.git(w, &["update-ref", "refs/worktree/keep", "HEAD"]));
    assert_eq!(got, holds("private refs"));
}

#[test]
fn record_holds_orig_head_commit() {
    // No ref and no log names this commit: only ORIG_HEAD does.
    let got = record(|r, w| {
        let out = Command::new("git")
            .arg("-C")
            .arg(w)
            .args(["-c", "user.name=t", "-c", "user.email=t@t"])
            .args(["commit-tree", "HEAD^{tree}", "-m", "only"])
            .output()
            .unwrap();
        assert!(out.status.success());
        r.write(
            ".git/worktrees/w/ORIG_HEAD",
            std::str::from_utf8(&out.stdout).unwrap(),
        );
    });
    assert_eq!(got, holds("commits no branch holds"));
}

#[test]
fn staged_delete_then_unstaged_is_gone() {
    let r = Repo::new();
    git(&r, &["rm", "-q", "--cached", "a.txt"]);
    // Differs from HEAD, so the path is still listed once the delete is unstaged.
    r.write("a.txt", "edited");
    let s = save(&r);
    let deleted = |s: &Snapshot| {
        let files = &s.worktrees[0].state.as_ref().unwrap().files;
        files.iter().position(|f| f.status == "D ").unwrap()
    };
    let what = || report(&r, &s).worktrees[0].edits[deleted(&s)].1;
    assert_eq!(what(), Edit::Kept);
    git(&r, &["reset", "-q"]);
    assert_eq!(what(), Edit::Gone);
}

#[test]
fn branch_held_by_rebase_or_bisect_is_in_use() {
    let rebase: &[&str] = &["rebase", "main"];
    let apply: &[&str] = &["rebase", "--apply", "main"];
    let update_refs: &[&str] = &["rebase", "--update-refs", "main"];
    // With revisions, so that HEAD detaches.
    let bisect: &[&str] = &["bisect", "start", "HEAD", "HEAD~2"];
    for (op, held) in [
        (rebase, "feat"),
        (apply, "feat"),
        (update_refs, "mid"),
        (bisect, "feat"),
    ] {
        let r = Repo::new();
        git(&r, &["switch", "-q", "-c", "feat"]);
        commit(&r);
        git(&r, &["branch", "mid"]);
        r.write("a.txt", "feat");
        git(&r, &["commit", "-q", "-a", "-m", "feat"]);
        git(&r, &["switch", "-q", held]);
        let s_main = save(&r);
        let saved = head(&r);
        git(&r, &["switch", "-q", "main"]);
        r.write("a.txt", "main");
        git(&r, &["commit", "-q", "-a", "-m", "main"]);
        git(&r, &["worktree", "add", "-q", "../g", held]);
        let s_gone = save(&r);
        git(&r, &["worktree", "remove", "../g"]);
        git(&r, &["worktree", "add", "-q", "../w", "feat"]);
        let w = r.tmp.path().canonicalize().unwrap().join("w");
        // A conflicting rebase stops with a failure status, so not `r.git`.
        let out = Command::new("git")
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .env("GIT_CONFIG_GLOBAL", "/dev/null")
            .arg("-C")
            .arg(&w)
            .args(["-c", "user.name=t", "-c", "user.email=t@t"])
            .args(op)
            .output()
            .unwrap();
        assert_eq!(out.status.success(), op == bisect, "{op:?}");
        let in_use = Verdict::Cannot(Cannot::BranchInUse { at: w, saved });
        assert_eq!(verdict(&r, &s_main), in_use, "{op:?}");
        assert_eq!(linked(&r, &s_gone), in_use, "{op:?}");
    }
}

#[test]
fn unfinished_operation_is_not_offered_a_switch() {
    let unfinished = Verdict::Cannot(Cannot::Unfinished);
    // Begun on the saved branch itself, then switched off: it is not "in use".
    let r = Repo::new();
    let s = save(&r);
    git(&r, &["bisect", "start"]);
    git(&r, &["switch", "-q", "-c", "f"]);
    assert_eq!(verdict(&r, &s), unfinished);

    let (r, w, s) = saved_w();
    r.git(&w, &["switch", "-q", "-c", "g"]);
    assert!(matches!(linked(&r, &s), Verdict::Switch { .. }));
    r.write(".git/worktrees/w/MERGE_HEAD", &head(&r));
    assert_eq!(linked(&r, &s), unfinished);
}

#[test]
fn record_config_refusal_names_the_key() {
    let got = record(|r, _| {
        git(r, &["config", "extensions.worktreeConfig", "true"]);
        let file = r.dir.join(".git/worktrees/w/config.worktree");
        let file = file.to_str().unwrap();
        git(r, &["config", "--file", file, "filter.bad.clean", "cat"]);
    });
    let Verdict::NotChecked(why) = got else {
        panic!("{got:?}");
    };
    assert!(why.contains("filter.bad.clean"), "{why}");
}
