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
