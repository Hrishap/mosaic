use mosaic_broker::grants::Grants;
use mosaic_broker::{ApprovedCall, Approver, Broker};
use mosaic_contracts::ToolCall;
use mosaic_executor::{ExecError, Executor};
use mosaic_ledger::{Entry, EntryId, Ledger, Status};
use serde_json::json;
use std::ffi::OsString;
use std::fs;
use std::os::unix::ffi::OsStringExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use tempfile::TempDir;

struct Fx {
    _t: TempDir,
    root: PathBuf,
    repo: PathBuf,
    ex: Executor,
}

struct Yes;
impl Approver for Yes {
    fn approve(&mut self, _: &str) -> bool {
        true
    }
}

fn git(dir: &Path, args: &[&str]) -> String {
    let o = Command::new("git")
        .arg("-C")
        .arg(dir)
        .args([
            "-c",
            "user.name=t",
            "-c",
            "user.email=t@t",
            "-c",
            "commit.gpgsign=false",
        ])
        .args(args)
        .output()
        .unwrap();
    assert!(
        o.status.success(),
        "git {args:?}: {}",
        String::from_utf8_lossy(&o.stderr)
    );
    String::from_utf8_lossy(&o.stdout).trim().to_string()
}

fn fixture() -> Fx {
    let t = tempfile::tempdir().unwrap();
    let root = t.path().join("root");
    fs::create_dir(&root).unwrap();
    let root = root.canonicalize().unwrap();
    let repo = root.join("repo");
    fs::create_dir(&repo).unwrap();
    git(&repo, &["init", "-q"]);
    fs::write(repo.join("a.txt"), "hi").unwrap();
    git(&repo, &["add", "a.txt"]);
    git(&repo, &["commit", "-q", "-m", "init"]);
    let gf = root.join("grants.toml");
    fs::write(
        &gf,
        format!(
            "[grants]\nmodify = [{:?}]\ndestructive = [{:?}]\n",
            root.to_str().unwrap(),
            root.to_str().unwrap()
        ),
    )
    .unwrap();
    let db = root.join("ledger.db");
    let mut g = Grants::load(&gf).unwrap();
    g.protect(db.clone());
    let ex = Executor::new(Broker::new(g), Ledger::open(&db).unwrap());
    Fx {
        _t: t,
        root,
        repo,
        ex,
    }
}

fn approve(ex: &Executor, c: ToolCall) -> ApprovedCall {
    let plan = ex.broker().plan(vec![c]).unwrap();
    ex.broker().approve(&plan, &mut Yes).unwrap().pop().unwrap()
}

fn add(f: &Fx, path: &Path, branch: &str) -> Result<EntryId, ExecError> {
    let a = approve(
        &f.ex,
        ToolCall::WorktreeAdd {
            repo: f.repo.clone(),
            path: path.into(),
            branch: branch.into(),
        },
    );
    f.ex.run(a)
}

fn remove(f: &Fx, path: &Path) -> Result<EntryId, ExecError> {
    let a = approve(
        &f.ex,
        ToolCall::WorktreeRemove {
            repo: f.repo.clone(),
            path: path.into(),
        },
    );
    f.ex.run(a)
}

fn entry(f: &Fx, id: EntryId) -> Entry {
    f.ex.ledger()
        .list()
        .unwrap()
        .into_iter()
        .find(|e| e.id == id)
        .unwrap()
}

fn last(f: &Fx) -> Entry {
    f.ex.ledger().list().unwrap().pop().unwrap()
}

fn assert_failed(e: &Entry) {
    assert_eq!(e.status, Status::Failed);
    assert!(!e.can_undo);
    assert!(e.why_not.is_some());
}

#[test]
fn add_creates_worktree_and_ledger_entry() {
    let f = fixture();
    let wt = f.root.join("wt");
    let id = add(&f, &wt, "feat").unwrap();
    assert!(wt.join("a.txt").exists());
    let head = git(&f.repo, &["rev-parse", "HEAD"]);
    assert_eq!(git(&wt, &["rev-parse", "--abbrev-ref", "HEAD"]), "feat");
    let e = entry(&f, id);
    assert_eq!(e.status, Status::Done);
    assert!(e.can_undo);
    assert_eq!(e.why_not, None);
    assert_eq!(e.tool, "git.worktree.add");
    assert_eq!(
        e.after,
        json!({"commit": head, "path": wt.to_str().unwrap(), "branch": "feat"})
    );
    assert_eq!(e.before, json!({"path": wt.to_str().unwrap()}));
}

#[test]
fn add_refuses_existing_path() {
    let f = fixture();
    let wt = f.root.join("wt");
    fs::create_dir(&wt).unwrap();
    assert!(add(&f, &wt, "feat").is_err());
    assert_failed(&last(&f));
    assert!(fs::read_dir(&wt).unwrap().next().is_none());
    assert!(git(&f.repo, &["branch", "--list", "feat"]).is_empty());
}

#[test]
fn add_refuses_non_git_directory() {
    let mut f = fixture();
    let plain = f.root.join("plain");
    fs::create_dir(&plain).unwrap();
    // a subdirectory of a repo is not a repo root either
    let sub = f.repo.join("sub");
    fs::create_dir(&sub).unwrap();
    for r in [plain, sub] {
        f.repo = r;
        let wt = f.root.join("wt");
        assert!(add(&f, &wt, "feat").is_err());
        assert_failed(&last(&f));
        assert!(!wt.exists());
    }
}

#[test]
fn add_refuses_option_like_branch() {
    let f = fixture();
    for b in ["--upload-pack=touch pwned", "-x", "-"] {
        let wt = f.root.join("wt");
        assert!(add(&f, &wt, b).is_err(), "{b}");
        assert_failed(&last(&f));
        assert!(!wt.exists());
    }
}

#[test]
fn path_name_starting_with_dash_is_inert() {
    let f = fixture();
    let wt = f.root.join("--detach");
    add(&f, &wt, "feat").unwrap();
    assert!(wt.join("a.txt").exists());
}

#[test]
fn branch_name_with_metacharacters_is_inert() {
    let f = fixture();
    let wt = f.root.join("wt");
    let b = "x;touch pwned";
    let r = add(&f, &wt, b);
    let _ = r; // git may accept or reject the name; either way nothing executes
    assert!(!f.root.join("pwned").exists());
    assert!(!f.repo.join("pwned").exists());
    assert!(!Path::new("pwned").exists());
    assert_ne!(last(&f).status, Status::Intent);
    let wt2 = f.root.join("wt2");
    add(&f, &wt2, "a$(touch${IFS}pwned)`b`|c").unwrap();
    assert!(!f.root.join("pwned").exists());
    assert_eq!(
        git(&wt2, &["rev-parse", "--abbrev-ref", "HEAD"]),
        "a$(touch${IFS}pwned)`b`|c"
    );
}

#[test]
fn non_utf8_path_round_trips() {
    let f = fixture();
    let mut name = f.root.clone().into_os_string().into_vec();
    name.extend_from_slice(b"/wt\xff");
    let wt = PathBuf::from(OsString::from_vec(name));
    let id = add(&f, &wt, "feat").unwrap();
    assert!(wt.join("a.txt").exists());
    let e = entry(&f, id);
    assert!(e.after["path"]["bytes"].is_array());
    let id = remove(&f, &wt).unwrap();
    assert!(!wt.exists());
    assert_eq!(entry(&f, id).status, Status::Done);
}

#[test]
fn hostile_git_config_has_no_effect() {
    let f = fixture();
    let hook = f.repo.join(".git/hooks/post-checkout");
    fs::write(
        &hook,
        format!("#!/bin/sh\ntouch {}/hooked\n", f.root.display()),
    )
    .unwrap();
    use std::os::unix::fs::PermissionsExt;
    fs::set_permissions(&hook, fs::Permissions::from_mode(0o755)).unwrap();
    git(
        &f.repo,
        &[
            "config",
            "core.fsmonitor",
            &format!("touch {}/fsm; echo", f.root.display()),
        ],
    );
    let wt = f.root.join("wt");
    add(&f, &wt, "feat").unwrap();
    remove(&f, &wt).unwrap();
    assert!(!f.root.join("hooked").exists());
    assert!(!f.root.join("fsm").exists());
}

#[test]
fn remove_refuses_dirty_worktree() {
    let f = fixture();
    let wt = f.root.join("wt");
    add(&f, &wt, "feat").unwrap();
    fs::write(wt.join("new.txt"), "x").unwrap(); // untracked
    assert!(remove(&f, &wt).is_err());
    assert_failed(&last(&f));
    assert!(wt.join("new.txt").exists());
    fs::remove_file(wt.join("new.txt")).unwrap();
    fs::write(wt.join("a.txt"), "changed").unwrap(); // tracked edit
    assert!(remove(&f, &wt).is_err());
    assert_failed(&last(&f));
    assert!(wt.exists());
}

#[test]
fn remove_refuses_path_not_in_worktree_list() {
    let f = fixture();
    let other = f.root.join("other");
    fs::create_dir(&other).unwrap();
    fs::write(other.join("keep"), "x").unwrap();
    assert!(remove(&f, &other).is_err());
    assert_failed(&last(&f));
    assert!(other.join("keep").exists());
    // the main worktree itself is never removable
    assert!(remove(&f, &f.repo.clone()).is_err());
    assert_failed(&last(&f));
    assert!(f.repo.join(".git").exists());
}

#[test]
fn remove_marks_irreversible() {
    let f = fixture();
    let wt = f.root.join("wt");
    add(&f, &wt, "feat").unwrap();
    let head = git(&f.repo, &["rev-parse", "HEAD"]);
    let id = remove(&f, &wt).unwrap();
    assert!(!wt.exists());
    let e = entry(&f, id);
    assert_eq!(e.status, Status::Done);
    assert!(!e.can_undo);
    assert_eq!(
        e.why_not.as_deref(),
        Some("worktree removal cannot be undone")
    );
    assert_eq!(
        e.before,
        json!({"path": wt.to_str().unwrap(), "commit": head})
    );
    assert_eq!(
        e.after,
        json!({"path": wt.to_str().unwrap(), "removed": true})
    );
}

#[test]
fn remove_refuses_ignored_files() {
    let f = fixture();
    fs::write(f.repo.join(".gitignore"), ".env\n").unwrap();
    git(&f.repo, &["add", ".gitignore"]);
    git(&f.repo, &["commit", "-q", "-m", "ignore"]);
    let wt = f.root.join("wt");
    add(&f, &wt, "feat").unwrap();
    fs::write(wt.join(".env"), "SECRET=1").unwrap();
    let e = remove(&f, &wt);
    assert!(
        matches!(&e, Err(ExecError::Refused(m)) if m.contains("ignored")),
        "{e:?}"
    );
    let en = last(&f);
    assert_failed(&en);
    assert!(en.why_not.unwrap().contains("ignored"));
    assert_eq!(fs::read_to_string(wt.join(".env")).unwrap(), "SECRET=1");
}

/// `git status` omits edits under these index bits, so removal would delete them.
fn assert_hidden_edit_survives(bit: &str) {
    let f = fixture();
    let wt = f.root.join("wt");
    let id = add(&f, &wt, "feat").unwrap();
    git(&wt, &["update-index", bit, "a.txt"]);
    fs::write(wt.join("a.txt"), "hidden edit").unwrap();
    assert_eq!(git(&wt, &["status", "--porcelain"]), "");
    assert!(remove(&f, &wt).is_err());
    assert_failed(&last(&f));
    let r = f.ex.undo(id).unwrap();
    assert!(r.undone.is_empty() && r.refused.len() == 1, "{r:?}");
    assert_eq!(fs::read_to_string(wt.join("a.txt")).unwrap(), "hidden edit");
}

#[test]
fn remove_refuses_assume_unchanged_edits() {
    assert_hidden_edit_survives("--assume-unchanged");
}

#[test]
fn remove_refuses_skip_worktree_edits() {
    assert_hidden_edit_survives("--skip-worktree");
}

#[test]
fn remove_refuses_main_worktree_through_linked_repo() {
    let f = fixture();
    let wt = f.root.join("wt");
    add(&f, &wt, "feat").unwrap();
    let a = approve(
        &f.ex,
        ToolCall::WorktreeRemove {
            repo: wt,
            path: f.repo.clone(),
        },
    );
    match f.ex.run(a) {
        Err(ExecError::Refused(m)) => assert!(m.contains("not a linked worktree"), "{m}"),
        other => panic!("{other:?}"),
    }
    assert!(f.repo.join("a.txt").exists());
}

#[test]
fn remove_refuses_redirected_submodule() {
    let f = fixture();
    let w = f.root.join("w");
    add(&f, &w, "feature").unwrap();
    let sub = w.join("mod");
    fs::create_dir(&sub).unwrap();
    git(&sub, &["init", "-q"]);
    git(&sub, &["commit", "-q", "--allow-empty", "-m", "x"]);
    git(&w, &["add", "mod"]);
    fs::remove_dir_all(sub.join(".git")).unwrap();
    let gitdir = format!("gitdir: {}\n", f.repo.join("..").display());
    fs::write(sub.join(".git"), gitdir).unwrap();
    let e = remove(&f, &w).unwrap_err().to_string();
    assert!(e.contains("submodule mod points outside"), "{e}");
    assert!(w.exists());
}

fn current(dir: &Path) -> (String, String) {
    (
        git(dir, &["rev-parse", "--abbrev-ref", "HEAD"]),
        git(dir, &["rev-parse", "HEAD"]),
    )
}

/// Commit `files` on a new branch `other`, then go back.
fn other_branch(f: &Fx, files: &[(&str, &str)]) {
    let start = current(&f.repo).0;
    git(&f.repo, &["switch", "-q", "-c", "other"]);
    for (name, text) in files {
        let p = f.repo.join(name);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(p, text).unwrap();
        git(&f.repo, &["add", "-f", name]);
    }
    git(&f.repo, &["commit", "-q", "--allow-empty", "-m", "other"]);
    git(&f.repo, &["switch", "-q", &start]);
}

/// The call that switches `path` from where it is now to `branch`.
fn switch_call(f: &Fx, path: &Path, branch: &str) -> ToolCall {
    let (from_branch, from_commit) = current(&f.repo);
    ToolCall::GitSwitch {
        repo: f.repo.clone(),
        path: path.into(),
        branch: branch.into(),
        commit: git(&f.repo, &["rev-parse", &format!("refs/heads/{branch}")]),
        from_branch,
        from_commit,
    }
}

fn run_refused(f: &Fx, a: ApprovedCall) {
    let r = f.ex.run(a);
    assert!(matches!(r, Err(ExecError::Refused(_))), "{r:?}");
    assert_failed(&last(f));
}

#[test]
fn switch_and_undo() {
    let f = fixture();
    other_branch(&f, &[("b.txt", "b")]);
    let start = current(&f.repo);
    let call = switch_call(&f, &f.repo, "other");
    let target = git(&f.repo, &["rev-parse", "other"]);
    let id = f.ex.run(approve(&f.ex, call)).unwrap();
    assert_eq!(current(&f.repo), ("other".into(), target.clone()));
    let e = entry(&f, id);
    assert_eq!((e.status, e.can_undo), (Status::Done, true));
    let path = f.repo.to_str().unwrap();
    assert_eq!(
        e.before,
        json!({"path": path, "branch": start.0, "commit": start.1})
    );
    assert_eq!(
        e.after,
        json!({"path": path, "branch": "other", "commit": target})
    );
    let r = f.ex.undo(id).unwrap();
    assert_eq!(r.undone, vec![id], "{r:?}");
    assert_eq!(current(&f.repo), start);
    assert!(!f.repo.join("b.txt").exists());
}

#[test]
fn switch_keeps_ignored_file() {
    // a file over a file, and a file over an ignored folder
    for (tracked, ignored) in [(".env", ".env"), ("build", "build/x")] {
        let f = fixture();
        fs::write(f.repo.join(".gitignore"), ".env\nbuild\n").unwrap();
        git(&f.repo, &["add", ".gitignore"]);
        git(&f.repo, &["commit", "-q", "-m", "ignore"]);
        other_branch(&f, &[(tracked, "theirs")]);
        let kept = f.repo.join(ignored);
        fs::create_dir_all(kept.parent().unwrap()).unwrap();
        fs::write(&kept, "secret").unwrap();
        let start = current(&f.repo);
        run_refused(&f, approve(&f.ex, switch_call(&f, &f.repo, "other")));
        assert_eq!(current(&f.repo), start);
        assert_eq!(fs::read_to_string(kept).unwrap(), "secret");
    }
}

#[test]
fn switch_refuses() {
    type Spoil = fn(&Fx);
    let cases: [(&str, &str, Spoil); 8] = [
        ("modified", "uncommitted or untracked", |f| {
            fs::write(f.repo.join("a.txt"), "x").unwrap()
        }),
        ("untracked", "uncommitted or untracked", |f| {
            fs::write(f.repo.join("new"), "x").unwrap()
        }),
        ("assume-unchanged", "assume-unchanged", |f| {
            git(&f.repo, &["update-index", "--assume-unchanged", "a.txt"]);
            fs::write(f.repo.join("a.txt"), "x").unwrap();
        }),
        ("detached", "detached", |f| {
            git(&f.repo, &["switch", "-q", "--detach"]);
        }),
        ("HEAD moved", "worktree is no longer on", |f| {
            git(&f.repo, &["commit", "-q", "--allow-empty", "-m", "n"]);
        }),
        ("target moved", "other is no longer at", |f| {
            git(&f.repo, &["branch", "-f", "other", "HEAD"]);
        }),
        ("merging", "unfinished", |f| {
            // git switches straight through a bisect, so only our check stops it
            fs::write(f.repo.join(".git/BISECT_LOG"), "").unwrap();
        }),
        ("checked out elsewhere", "already used by worktree", |f| {
            let wt = f.root.join("wt");
            git(
                &f.repo,
                &["worktree", "add", "-q", wt.to_str().unwrap(), "other"],
            );
        }),
    ];
    for (name, reason, spoil) in cases {
        let f = fixture();
        other_branch(&f, &[("b.txt", "b")]);
        let a = approve(&f.ex, switch_call(&f, &f.repo, "other"));
        spoil(&f);
        let before = current(&f.repo);
        let r = f.ex.run(a);
        assert!(
            matches!(&r, Err(ExecError::Refused(m)) if m.contains(reason)),
            "{name}: {r:?}"
        );
        assert_eq!(current(&f.repo), before, "{name}");
    }
}

#[test]
fn switch_refuses_submodule_difference() {
    let f = fixture();
    let start = current(&f.repo);
    git(&f.repo, &["switch", "-q", "-c", "other"]);
    let link = format!("160000,{},mod", start.1);
    git(&f.repo, &["update-index", "--add", "--cacheinfo", &link]);
    git(&f.repo, &["commit", "-q", "-m", "sub"]);
    git(&f.repo, &["switch", "-q", &start.0]);
    let a = approve(&f.ex, switch_call(&f, &f.repo, "other"));
    let e = f.ex.run(a).unwrap_err().to_string();
    assert!(e.contains("submodule"), "{e}");
    assert_eq!(current(&f.repo), start);
}

#[test]
fn switch_refuses_path_that_is_not_a_worktree() {
    let f = fixture();
    other_branch(&f, &[]);
    // a separate repository that the switch would work in
    let clone = f.root.join("clone");
    git(&f.root, &["clone", "-q", "repo", "clone"]);
    git(&clone, &["branch", "other", "origin/other"]);
    let start = current(&clone);
    let e = refusal(&f, approve(&f.ex, switch_call(&f, &clone, "other")));
    assert!(e.contains("not a worktree"), "{e}");
    assert_eq!(current(&clone), start);
}

#[test]
fn switch_refuses_bad_branch_names() {
    let f = fixture();
    let head = current(&f.repo).1;
    for bad in ["", "-f", "a\0b"] {
        let mut call = switch_call(&f, &f.repo, &current(&f.repo).0);
        if let ToolCall::GitSwitch { branch, commit, .. } = &mut call {
            *branch = bad.into();
            *commit = head.clone();
        }
        let e = f.ex.run(approve(&f.ex, call)).unwrap_err().to_string();
        assert!(e.contains("invalid branch name"), "{e}");
    }
}

#[test]
fn switch_with_nested_worktree() {
    let f = fixture();
    other_branch(&f, &[("b.txt", "b")]);
    fs::create_dir(f.repo.join("nested")).unwrap();
    add(&f, &f.repo.join("nested/wt"), "feat").unwrap();
    let a = approve(&f.ex, switch_call(&f, &f.repo, "other"));
    f.ex.run(a).unwrap();
    assert_eq!(current(&f.repo).0, "other");
}

#[test]
fn switch_in_linked_worktree() {
    let f = fixture();
    let wt = f.root.join("wt");
    add(&f, &wt, "feat").unwrap();
    other_branch(&f, &[("b.txt", "b")]);
    let commit = git(&f.repo, &["rev-parse", "other"]);
    let call = ToolCall::GitSwitch {
        repo: f.repo.clone(),
        path: wt.clone(),
        branch: "other".into(),
        commit: commit.clone(),
        from_branch: "feat".into(),
        from_commit: current(&wt).1,
    };
    f.ex.run(approve(&f.ex, call)).unwrap();
    assert_eq!(current(&wt), ("other".into(), commit));
}

#[test]
fn undo_switch_refuses_leftover_untracked() {
    let f = fixture();
    other_branch(&f, &[]);
    fs::write(f.repo.join(".gitignore"), "build/\n").unwrap();
    git(&f.repo, &["add", ".gitignore"]);
    git(&f.repo, &["commit", "-q", "-m", "ignore"]);
    fs::create_dir(f.repo.join("build")).unwrap();
    fs::write(f.repo.join("build/x"), "x").unwrap();
    let id =
        f.ex.run(approve(&f.ex, switch_call(&f, &f.repo, "other")))
            .unwrap();
    let r = f.ex.undo(id).unwrap();
    assert!(r.undone.is_empty() && r.refused.len() == 1, "{r:?}");
    assert_eq!(current(&f.repo).0, "other");
    assert!(f.repo.join("build/x").exists());
}

#[test]
fn undo_switch_refuses_moved_old_branch() {
    let f = fixture();
    other_branch(&f, &[("b.txt", "b")]);
    let from = current(&f.repo).0;
    let id =
        f.ex.run(approve(&f.ex, switch_call(&f, &f.repo, "other")))
            .unwrap();
    git(&f.repo, &["branch", "-f", &from, "other"]);
    let r = f.ex.undo(id).unwrap();
    assert!(r.undone.is_empty() && r.refused.len() == 1, "{r:?}");
    assert_eq!(current(&f.repo).0, "other");
}

fn refusal(f: &Fx, a: ApprovedCall) -> String {
    let r = f.ex.run(a);
    assert_failed(&last(f));
    match r {
        Err(ExecError::Refused(m)) => m,
        other => panic!("{other:?}"),
    }
}

fn mode(path: &Path, mode: u32) {
    use std::os::unix::fs::PermissionsExt;
    fs::set_permissions(path, fs::Permissions::from_mode(mode)).unwrap();
}

/// A partial switch is an error, recorded as such, and never undone for the person.
fn assert_partial(f: &Fx, a: ApprovedCall, start: &(String, String), moved: &str) {
    let group = a.group();
    let e = f.ex.run(a).unwrap_err();
    assert!(matches!(e, ExecError::Partial(_)), "{e:?}");
    let e = e.to_string();
    let from = format!("started on {} at {}", start.0, start.1);
    for want in ["partly changed", &from, moved] {
        assert!(e.contains(want), "{want}: {e}");
    }
    let entry = last(f);
    assert_failed(&entry);
    assert_eq!(entry.why_not.as_deref(), Some(e.as_str()));
    let left = current(&f.repo);
    for r in [f.ex.undo(entry.id), f.ex.undo_group(group)] {
        let r = r.unwrap();
        assert!(r.undone.is_empty(), "{r:?}");
        assert_eq!(r.refused, vec![(entry.id, format!("refused: {e}"))]);
    }
    assert_eq!(current(&f.repo), left);
}

#[test]
fn switch_that_git_half_does_is_not_success() {
    let f = fixture();
    let sub = f.repo.join("sub");
    fs::create_dir(&sub).unwrap();
    fs::write(sub.join("s.txt"), "old").unwrap();
    git(&f.repo, &["add", "sub"]);
    git(&f.repo, &["commit", "-q", "-m", "sub"]);
    other_branch(&f, &[("sub/s.txt", "new")]);
    let start = current(&f.repo);
    let a = approve(&f.ex, switch_call(&f, &f.repo, "other"));
    mode(&sub, 0o555); // git warns that it cannot replace the file, and exits 0
    assert_partial(&f, a, &start, "HEAD moved");
    mode(&sub, 0o755);
    assert_eq!(fs::read_to_string(sub.join("s.txt")).unwrap(), "old");
}

#[test]
fn switch_that_fails_midway_says_so() {
    let f = fixture();
    other_branch(&f, &[("a.txt", "new")]);
    // git replaces the files, then cannot move HEAD
    fs::write(f.repo.join(".git/HEAD.lock"), "").unwrap();
    let start = current(&f.repo);
    let a = approve(&f.ex, switch_call(&f, &f.repo, "other"));
    assert_partial(&f, a, &start, "HEAD did not move");
}

#[test]
fn switch_refuses_target_tracking_a_nested_worktree_path() {
    for tracked in ["nested/wt/new", "nested/wt"] {
        let f = fixture();
        other_branch(&f, &[(tracked, "theirs")]);
        fs::create_dir(f.repo.join("nested")).unwrap();
        add(&f, &f.repo.join("nested/wt"), "feat").unwrap();
        let start = current(&f.repo);
        let e = refusal(&f, approve(&f.ex, switch_call(&f, &f.repo, "other")));
        assert!(e.contains("another worktree"), "{e}");
        assert_eq!(current(&f.repo), start);
        assert!(!f.repo.join("nested/wt/new").exists());
    }
}

#[test]
fn switch_refuses_unreadable_directory() {
    let f = fixture();
    other_branch(&f, &[]);
    let dir = f.repo.join("closed");
    fs::create_dir(&dir).unwrap();
    fs::write(dir.join("x"), "x").unwrap();
    mode(&dir, 0o000);
    let e = refusal(&f, approve(&f.ex, switch_call(&f, &f.repo, "other")));
    mode(&dir, 0o755);
    assert!(e.contains("could not open directory"), "{e}");
}

#[test]
fn switch_refuses_redirected_work_tree() {
    let f = fixture();
    let wt = f.root.join("wt");
    add(&f, &wt, "feat").unwrap();
    other_branch(&f, &[]);
    let call = ToolCall::GitSwitch {
        repo: f.repo.clone(),
        path: wt.clone(),
        branch: "other".into(),
        commit: git(&f.repo, &["rev-parse", "other"]),
        from_branch: "feat".into(),
        from_commit: current(&wt).1,
    };
    let a = approve(&f.ex, call);
    let elsewhere = f.root.join("elsewhere");
    fs::create_dir(&elsewhere).unwrap();
    git(&f.repo, &["config", "extensions.worktreeConfig", "true"]);
    let to = elsewhere.to_str().unwrap();
    git(&wt, &["config", "--worktree", "core.worktree", to]);
    let e = refusal(&f, a);
    assert!(e.contains("not the root"), "{e}");
}

#[test]
fn switch_refuses_separate_git_dir() {
    let f = fixture();
    other_branch(&f, &[]);
    let call = switch_call(&f, &f.repo, "other");
    let store = f.root.join("store");
    let to = format!("--separate-git-dir={}", store.display());
    git(&f.repo, &["init", "-q", &to]);
    let e = refusal(&f, approve(&f.ex, call));
    assert!(e.contains("not a worktree"), "{e}");
}

#[test]
fn switch_refuses_unregistered_nested_repository() {
    let f = fixture();
    other_branch(&f, &[]);
    let inner = f.repo.join("inner");
    fs::create_dir(&inner).unwrap();
    git(&inner, &["init", "-q"]);
    fs::write(inner.join("x"), "x").unwrap();
    let e = refusal(&f, approve(&f.ex, switch_call(&f, &f.repo, "other")));
    assert!(e.contains("untracked"), "{e}");
}

/// The call that attaches `branch` at its present tip to `path`.
fn attach_call(f: &Fx, path: &Path, branch: &str) -> ToolCall {
    ToolCall::WorktreeAttach {
        repo: f.repo.clone(),
        path: path.into(),
        branch: branch.into(),
        commit: git(&f.repo, &["rev-parse", &format!("refs/heads/{branch}")]),
    }
}

/// A linked worktree `name` on new branch `branch`, its folder then deleted.
fn leftover(f: &Fx, name: &str, branch: &str) -> PathBuf {
    let wt = f.root.join(name);
    let path = wt.to_str().unwrap();
    git(&f.repo, &["worktree", "add", "-q", "-b", branch, path]);
    fs::remove_dir_all(&wt).unwrap();
    wt
}

fn listed(f: &Fx) -> String {
    git(&f.repo, &["worktree", "list", "--porcelain"])
}

#[test]
fn attach_existing_branch_and_undo() {
    let f = fixture();
    other_branch(&f, &[("b.txt", "b")]);
    let commit = git(&f.repo, &["rev-parse", "other"]);
    let wt = f.root.join("wt");
    let id =
        f.ex.run(approve(&f.ex, attach_call(&f, &wt, "other")))
            .unwrap();
    assert_eq!(current(&wt), ("other".into(), commit.clone()));
    let e = entry(&f, id);
    assert_eq!((e.status, e.can_undo), (Status::Done, true));
    let path = wt.to_str().unwrap();
    assert_eq!(e.before, json!({"path": path}));
    assert_eq!(
        e.after,
        json!({"path": path, "branch": "other", "commit": commit})
    );

    // undo removes a folder, so it needs the destructive grant
    let gf = f.root.join("modify.toml");
    let root = f.root.to_str().unwrap();
    fs::write(&gf, format!("[grants]\nmodify = [{root:?}]\n")).unwrap();
    let db = f.root.join("ledger.db");
    let modify_only = Executor::new(
        Broker::new(Grants::load(&gf).unwrap()),
        Ledger::open(&db).unwrap(),
    );
    let r = modify_only.undo(id).unwrap();
    assert!(r.undone.is_empty(), "{r:?}");
    assert!(r.refused[0].1.contains("no longer allowed"), "{r:?}");
    assert!(wt.exists());

    let r = f.ex.undo(id).unwrap();
    assert_eq!(r.undone, vec![id], "{r:?}");
    assert!(!wt.exists());
    assert_eq!(git(&f.repo, &["rev-parse", "other"]), commit);
}

#[test]
fn attach_clears_only_its_record() {
    let f = fixture();
    let one = leftover(&f, "one", "one");
    let two = leftover(&f, "two", "two");
    f.ex.run(approve(&f.ex, attach_call(&f, &one, "one")))
        .unwrap();
    assert_eq!(current(&one).0, "one");
    assert!(listed(&f).contains(two.to_str().unwrap()));
}

#[test]
fn attach_refuses() {
    type Spoil = fn(&Fx, &Path);
    let cases: [(&str, &str, Spoil); 7] = [
        ("staged", "holds staged changes", |f, _| {
            let blob = git(&f.repo, &["rev-parse", "HEAD:a.txt"]);
            let info = format!("100644,{blob},new");
            let dir = format!("--git-dir={}", f.repo.join(".git/worktrees/wt").display());
            git(
                &f.repo,
                &[&dir, "update-index", "--add", "--cacheinfo", &info],
            );
        }),
        ("locked", "holds locked", |f, wt| {
            git(&f.repo, &["worktree", "lock", wt.to_str().unwrap()]);
        }),
        ("another branch", "holds another branch", |f, _| {
            git(&f.repo, &["branch", "elsewhere"]);
            let head = f.repo.join(".git/worktrees/wt/HEAD");
            fs::write(head, "ref: refs/heads/elsewhere\n").unwrap();
        }),
        ("ORIG_HEAD", "holds commits no branch holds", |f, _| {
            let tree = git(&f.repo, &["rev-parse", "HEAD^{tree}"]);
            let lost = git(&f.repo, &["commit-tree", "-m", "lost", &tree]);
            fs::write(f.repo.join(".git/worktrees/wt/ORIG_HEAD"), lost).unwrap();
        }),
        ("tip moved", "feat is no longer at", |f, _| {
            let tree = git(&f.repo, &["rev-parse", "HEAD^{tree}"]);
            let next = git(&f.repo, &["commit-tree", "-m", "n", "-p", "HEAD", &tree]);
            git(&f.repo, &["update-ref", "refs/heads/feat", &next]);
        }),
        ("in use", "feat is already checked out", |f, _| {
            let two = f.root.join("two");
            let two = two.to_str().unwrap();
            git(&f.repo, &["worktree", "add", "-q", "-f", two, "feat"]);
        }),
        ("path exists", "path already exists", |_, wt| {
            fs::create_dir(wt).unwrap()
        }),
    ];
    for (name, reason, spoil) in cases {
        let f = fixture();
        let wt = leftover(&f, "wt", "feat");
        let a = approve(&f.ex, attach_call(&f, &wt, "feat"));
        spoil(&f, &wt);
        let state = || (listed(&f), git(&f.repo, &["for-each-ref"]));
        let before = state();
        let e = refusal(&f, a);
        assert!(e.contains(reason), "{name}: {e}");
        assert_eq!(state(), before, "{name}");
        assert!(f.repo.join(".git/worktrees/wt").exists(), "{name}");
    }
}

#[test]
fn attach_with_tag_of_same_name() {
    let f = fixture();
    other_branch(&f, &[("b.txt", "b")]);
    git(&f.repo, &["tag", "other", "HEAD"]);
    let wt = f.root.join("wt");
    f.ex.run(approve(&f.ex, attach_call(&f, &wt, "other")))
        .unwrap();
    assert_eq!(git(&wt, &["symbolic-ref", "HEAD"]), "refs/heads/other");
    assert!(wt.join("b.txt").exists());
}

/// Branch `other` whose checkout fails: a file name too long for any file system.
fn unwritable_branch() -> Fx {
    let f = fixture();
    let blob = git(&f.repo, &["rev-parse", "HEAD:a.txt"]);
    let name = "n".repeat(300);
    let info = format!("100644,{blob},{name}");
    git(&f.repo, &["update-index", "--add", "--cacheinfo", &info]);
    let tree = git(&f.repo, &["write-tree"]);
    let commit = git(&f.repo, &["commit-tree", "-m", "long", "-p", "HEAD", &tree]);
    git(&f.repo, &["branch", "other", &commit]);
    git(&f.repo, &["update-index", "--force-remove", &name]);
    f
}

/// An error that names what changed, and that undo reports rather than acts on.
fn assert_partial_attach(f: &Fx, a: ApprovedCall, want: &str) {
    let e = f.ex.run(a).unwrap_err();
    assert!(matches!(e, ExecError::Partial(_)), "{e:?}");
    let e = e.to_string();
    assert!(e.contains("partly changed") && e.contains(want), "{e}");
    let entry = last(f);
    assert_failed(&entry);
    let r = f.ex.undo(entry.id).unwrap();
    assert_eq!(r.refused, vec![(entry.id, format!("refused: {e}"))]);
}

#[test]
fn attach_that_fails_after_clearing_says_so() {
    let f = unwritable_branch();
    let wt = f.root.join("wt");
    let path = wt.to_str().unwrap();
    let args = ["worktree", "add", "-q", "--no-checkout", path, "other"];
    git(&f.repo, &args);
    fs::remove_dir_all(&wt).unwrap();
    // nothing checked out, so clear the index that would read as staged changes
    git(
        &f.repo,
        &["--git-dir=.git/worktrees/wt", "read-tree", "other"],
    );
    let a = approve(&f.ex, attach_call(&f, &wt, "other"));
    assert_partial_attach(&f, a, "leftover record of this folder was cleared");
    assert!(!listed(&f).contains(path));
}

#[test]
fn attach_with_silent_checkout_error_is_not_success() {
    let f = fixture();
    // git reports the failed conversion, checks out anyway and exits 0
    let attributes = "*.x working-tree-encoding=nonsense\n";
    // added first, so that adding it does not convert it
    other_branch(&f, &[("z.x", "z"), (".gitattributes", attributes)]);
    let wt = f.root.join("wt");
    let a = approve(&f.ex, attach_call(&f, &wt, "other"));
    assert_partial_attach(&f, a, "was created");
    assert!(wt.exists());
}

#[test]
fn attach_that_changes_nothing_is_a_plain_refusal() {
    let f = unwritable_branch();
    let wt = f.root.join("wt");
    let e = refusal(&f, approve(&f.ex, attach_call(&f, &wt, "other")));
    assert!(e.contains("git failed"), "{e}");
    assert!(!wt.exists());
}

/// git drops a record's rebased branch from its list, but still holds it.
#[test]
fn attach_refuses_branch_held_by_a_rebase_elsewhere() {
    let f = fixture();
    let wt = leftover(&f, "wt", "feat");
    let a = approve(&f.ex, attach_call(&f, &wt, "feat"));
    let two = f.root.join("two");
    let path = two.to_str().unwrap();
    git(&f.repo, &["worktree", "add", "-q", "--detach", path]);
    let state = f.repo.join(".git/worktrees/two/rebase-merge");
    fs::create_dir(&state).unwrap();
    fs::write(state.join("head-name"), "refs/heads/feat\n").unwrap();
    let before = listed(&f);
    let e = refusal(&f, a);
    assert!(e.contains("feat is already checked out"), "{e}");
    assert_eq!(listed(&f), before);
}

/// Only a hand-written index can name a submodule ".".
#[test]
fn submodule_check_refuses_a_gitlink_to_its_own_folder() {
    let f = fixture();
    // header, one 64-byte entry, and the all-zero checksum git accepts
    let mut index = b"DIRC\0\0\0\x02\0\0\0\x01".to_vec();
    index.extend([0; 24]);
    index.extend(0o160000u32.to_be_bytes());
    index.extend([0; 12]);
    index.extend([1; 20]);
    index.extend(b"\0\x01.\0");
    index.extend([0; 20]);
    fs::write(f.repo.join(".git/index"), index).unwrap();
    let e = mosaic_executor::inspect::check_submodules(&f.repo)
        .unwrap_err()
        .to_string();
    assert!(e.contains("its own submodule"), "{e}");
}

/// A commit made detached in the worktree at `wt`, then `branch` checked out again.
fn detached_commit(wt: &Path, branch: &str) -> String {
    git(wt, &["switch", "-q", "--detach"]);
    git(wt, &["commit", "-q", "--allow-empty", "-m", "lost"]);
    let id = git(wt, &["rev-parse", "HEAD"]);
    git(wt, &["switch", "-q", branch]);
    id
}

/// Undo of `id` is refused for `want`; the folder and `commit` stay.
fn assert_undo_refused(f: &Fx, id: EntryId, wt: &Path, commit: &str, want: &str) {
    let r = f.ex.undo(id).unwrap();
    assert!(r.undone.is_empty(), "{r:?}");
    assert!(r.refused[0].1.contains(want), "{r:?}");
    assert!(wt.exists());
    assert_eq!(git(&f.repo, &["cat-file", "-t", commit]), "commit");
}

#[test]
fn undo_add_refuses_detached_commit() {
    let f = fixture();
    let wt = f.root.join("wt");
    let id = add(&f, &wt, "feat").unwrap();
    let lost = detached_commit(&wt, "feat");
    assert_undo_refused(&f, id, &wt, &lost, "commits no branch holds");

    git(&f.repo, &["branch", "keep", &lost]);
    let r = f.ex.undo(id).unwrap();
    assert_eq!(r.undone, vec![id], "{r:?}");
    assert!(!wt.exists());
    assert_eq!(git(&f.repo, &["rev-parse", "keep"]), lost);
}

#[test]
fn undo_add_refuses_private_ref() {
    let f = fixture();
    let wt = f.root.join("wt");
    let id = add(&f, &wt, "feat").unwrap();
    git(&wt, &["update-ref", "refs/worktree/x", "HEAD"]);
    let head = git(&wt, &["rev-parse", "HEAD"]);
    assert_undo_refused(&f, id, &wt, &head, "private refs");
}

#[test]
fn undo_attach_refuses_detached_commit() {
    let f = fixture();
    other_branch(&f, &[("b.txt", "b")]);
    let wt = f.root.join("wt");
    let id =
        f.ex.run(approve(&f.ex, attach_call(&f, &wt, "other")))
            .unwrap();
    let lost = detached_commit(&wt, "other");
    assert_undo_refused(&f, id, &wt, &lost, "commits no branch holds");
}

/// Without a HEAD log, only HEAD itself names a detached commit.
#[test]
fn remove_refuses_unlogged_detached_head() {
    let f = fixture();
    git(&f.repo, &["config", "core.logAllRefUpdates", "false"]);
    let wt = f.root.join("wt");
    add(&f, &wt, "feat").unwrap();
    git(&wt, &["switch", "-q", "--detach"]);
    git(&wt, &["commit", "-q", "--allow-empty", "-m", "lost"]);
    let e = remove(&f, &wt).unwrap_err().to_string();
    assert!(e.contains("commits no branch holds"), "{e}");
    assert!(wt.exists());
}

/// A config command that would leave `ran` behind if anything ran it.
fn marker(f: &Fx) -> String {
    format!("touch {}/ran; cat", f.root.display())
}

/// The refusal names `key`, and nothing ran.
fn assert_config_refused(f: &Fx, r: Result<impl std::fmt::Debug, ExecError>, key: &str) {
    assert!(
        matches!(&r, Err(ExecError::ConfigRunsProgram(k)) if k == key),
        "{key}: {r:?}"
    );
    assert!(!f.root.join("ran").exists(), "{key}");
}

fn status(dir: &Path) -> Result<Vec<u8>, ExecError> {
    mosaic_executor::git::run(dir, &["status".as_ref()])
}

#[test]
fn repo_filter_is_refused_and_never_runs() {
    let f = fixture();
    other_branch(&f, &[(".gitattributes", "*.x filter=bad\n"), ("z.x", "z")]);
    let start = current(&f.repo);
    let a = approve(&f.ex, switch_call(&f, &f.repo, "other"));
    git(&f.repo, &["config", "filter.bad.smudge", &marker(&f)]);
    assert_config_refused(&f, f.ex.run(a), "filter.bad.smudge");
    assert_failed(&last(&f));
    assert_eq!(current(&f.repo), start);
    assert!(!f.repo.join("z.x").exists());
}

#[test]
fn every_program_key_is_refused() {
    for key in [
        "filter.a.B.clean",
        "filter.bad.smudge",
        "filter.bad.process",
        "diff.external",
        "diff.bad.command",
        "diff.bad.textconv",
        "merge.bad.driver",
        "core.pager",
        "core.sshcommand",
        "core.gitproxy",
        "core.alternaterefscommand",
        "gpg.program",
        "gpg.ssh.program",
        "gpg.ssh.defaultkeycommand",
        "include.path",
        "includeif.gitdir:/x.y/.path",
        "hook.a.b.command",
    ] {
        let f = fixture();
        status(&f.repo).unwrap();
        git(&f.repo, &["config", key, &marker(&f)]);
        assert_config_refused(&f, status(&f.repo), key);
    }
}

#[test]
fn worktree_config_filter_is_refused() {
    let f = fixture();
    other_branch(&f, &[(".gitattributes", "*.x filter=bad\n"), ("z.x", "z")]);
    let wt = f.root.join("wt");
    add(&f, &wt, "feat").unwrap();
    let call = ToolCall::GitSwitch {
        repo: f.repo.clone(),
        path: wt.clone(),
        branch: "other".into(),
        commit: git(&f.repo, &["rev-parse", "other"]),
        from_branch: "feat".into(),
        from_commit: current(&wt).1,
    };
    let a = approve(&f.ex, call);
    git(&f.repo, &["config", "extensions.worktreeConfig", "true"]);
    let key = "filter.bad.smudge";
    git(&wt, &["config", "--worktree", key, &marker(&f)]);
    assert_config_refused(&f, f.ex.run(a), key);
    assert_config_refused(&f, status(&wt), key);
    assert_eq!(current(&wt).0, "feat");
    // the main worktree does not read it
    status(&f.repo).unwrap();
}

#[test]
fn repo_cannot_switch_a_transport_back_on() {
    let f = fixture();
    git(&f.repo, &["config", "protocol.ext.allow", "always"]);
    let ran = f.root.join("ran");
    let url = format!("ext::sh -c touch% {}", ran.display());
    let r = mosaic_executor::git::run(&f.repo, &["ls-remote".as_ref(), url.as_ref()]);
    assert!(r.is_err(), "{r:?}");
    assert!(!ran.exists());
}

#[test]
fn attach_names_the_key_set_in_the_leftover_record() {
    let f = fixture();
    let wt = leftover(&f, "wt", "feat");
    let a = approve(&f.ex, attach_call(&f, &wt, "feat"));
    git(&f.repo, &["config", "extensions.worktreeConfig", "true"]);
    let file = f.repo.join(".git/worktrees/wt/config.worktree");
    let file = file.to_str().unwrap();
    let key = "filter.bad.smudge";
    git(&f.repo, &["config", "--file", file, key, &marker(&f)]);
    assert_config_refused(&f, f.ex.run(a), key);
    assert!(listed(&f).contains(wt.to_str().unwrap()));
}

/// Asked through a linked worktree, only the check for unheld commits runs git
/// in the main one, which alone reads its `config.worktree`.
#[test]
fn main_worktree_config_is_named_when_asked_through_a_linked_one() {
    let f = fixture();
    let (asker, wt) = (f.root.join("asker"), f.root.join("wt"));
    add(&f, &asker, "asker").unwrap();
    add(&f, &wt, "feat").unwrap();
    let left = leftover(&f, "left", "gone");
    let through = |call| approve(&f.ex, call);
    let remove = through(ToolCall::WorktreeRemove {
        repo: asker.clone(),
        path: wt.clone(),
    });
    let mut call = attach_call(&f, &left, "gone");
    if let ToolCall::WorktreeAttach { repo, .. } = &mut call {
        repo.clone_from(&asker);
    }
    let attach = through(call);
    git(&f.repo, &["config", "extensions.worktreeConfig", "true"]);
    let key = "filter.bad.smudge";
    git(&f.repo, &["config", "--worktree", key, &marker(&f)]);
    assert_config_refused(&f, f.ex.run(remove), key);
    assert_config_refused(&f, f.ex.run(attach), key);
    assert!(wt.exists());
}
