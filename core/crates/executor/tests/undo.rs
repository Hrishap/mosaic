use mosaic_broker::grants::Grants;
use mosaic_broker::{Approver, Broker};
use mosaic_contracts::{GroupId, ToolCall};
use mosaic_executor::{Executor, UndoReport};
use mosaic_ledger::{Entry, EntryId, Ledger, Status};
use serde_json::{json, Value};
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
        .args(["-c", "user.name=t", "-c", "user.email=t@t"])
        .args(["-c", "commit.gpgsign=false"])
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
    let root = t.path().canonicalize().unwrap();
    let repo = root.join("repo");
    fs::create_dir(&repo).unwrap();
    git(&repo, &["init", "-q"]);
    fs::write(repo.join(".gitignore"), ".env\n").unwrap();
    git(&repo, &["add", ".gitignore"]);
    git(&repo, &["commit", "-q", "-m", "init"]);
    let gf = root.join("grants.toml");
    let r = root.to_str().unwrap();
    fs::write(
        &gf,
        format!("[grants]\nmodify = [{r:?}]\ndestructive = [{r:?}]\n"),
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

/// Approve and run one batch; returns its group and entry ids.
fn run(f: &Fx, calls: Vec<ToolCall>) -> (GroupId, Vec<EntryId>) {
    let plan = f.ex.broker().plan(calls).unwrap();
    let tokens = f.ex.broker().approve(&plan, &mut Yes).unwrap();
    let ids = tokens.into_iter().map(|t| f.ex.run(t).unwrap()).collect();
    (plan.group(), ids)
}

fn mv(from: &Path, to: &Path) -> ToolCall {
    ToolCall::FilesMove {
        from: from.into(),
        to: to.into(),
    }
}

/// `a` holding "hello", moved to `b`.
fn moved(f: &Fx) -> (PathBuf, PathBuf, EntryId) {
    let (a, b) = (f.root.join("a"), f.root.join("b"));
    fs::write(&a, "hello").unwrap();
    let id = run(f, vec![mv(&a, &b)]).1[0];
    (a, b, id)
}

fn added(f: &Fx) -> (PathBuf, EntryId) {
    let wt = f.root.join("wt");
    let call = ToolCall::WorktreeAdd {
        repo: f.repo.clone(),
        path: wt.clone(),
        branch: "feat".into(),
    };
    let id = run(f, vec![call]).1[0];
    (wt, id)
}

fn all(f: &Fx) -> Vec<Entry> {
    f.ex.ledger().list().unwrap()
}

fn entry(f: &Fx, id: EntryId) -> Entry {
    all(f).into_iter().find(|e| e.id == id).unwrap()
}

fn assert_undone(r: &UndoReport, id: EntryId) {
    assert_eq!(r.undone, vec![id], "{r:?}");
    assert!(r.refused.is_empty(), "{r:?}");
}

fn assert_refused(r: &UndoReport, id: EntryId, why: &str) {
    assert!(r.undone.is_empty(), "{r:?}");
    assert_eq!(r.refused.len(), 1, "{r:?}");
    assert_eq!(r.refused[0].0, id);
    assert!(r.refused[0].1.contains(why), "{r:?}");
}

/// A refused precondition leaves a failed undo entry; the original stays undoable.
fn assert_failed_attempt(f: &Fx, original: EntryId) {
    let o = entry(f, original);
    assert!(o.can_undo && !o.undone);
    let u = all(f).pop().unwrap();
    assert_ne!(u.id, original);
    assert_eq!(u.status, Status::Failed);
    assert!(!u.can_undo);
    assert!(u.why_not.is_some_and(|w| !w.is_empty()));
    assert_eq!(u.after, Value::Null);
}

#[test]
fn undo_move_restores_file() {
    let f = fixture();
    let (a, b, id) = moved(&f);
    let original = entry(&f, id);
    assert_undone(&f.ex.undo(id).unwrap(), id);
    assert_eq!(fs::read(&a).unwrap(), b"hello");
    assert!(!b.exists());

    let o = entry(&f, id);
    assert!(o.undone && o.can_undo);
    assert_eq!(o.status, Status::Done);
    let u = all(&f).pop().unwrap();
    assert_eq!(all(&f).len(), 2);
    assert_ne!(u.group_id, original.group_id);
    assert_eq!(u.tool, "files.move");
    assert_eq!(u.status, Status::Done);
    assert!(!u.can_undo && !u.undone);
    assert!(u.why_not.is_some());
    assert_eq!(u.before, json!({"path": b.to_str().unwrap()}));
    assert_eq!(u.after["path"], json!(a.to_str().unwrap()));
    assert_eq!(u.after["sha256"], original.after["sha256"]);
    assert_eq!(u.after["mtime"], original.after["mtime"]);

    // The undo entry itself cannot be undone.
    assert_refused(&f.ex.undo(u.id).unwrap(), u.id, "undo");
    assert_eq!(all(&f).len(), 2);
}

#[test]
fn undo_refused_when_destination_edited() {
    let f = fixture();
    let (a, b, id) = moved(&f);
    // Same size and mtime, different content: only the hash can tell.
    let mtime = fs::metadata(&b).unwrap().modified().unwrap();
    fs::write(&b, "HELLO").unwrap();
    let file = fs::File::options().write(true).open(&b).unwrap();
    file.set_modified(mtime).unwrap();
    assert_refused(&f.ex.undo(id).unwrap(), id, "changed");
    assert!(!a.exists());
    assert_eq!(fs::read(&b).unwrap(), b"HELLO");
    assert_failed_attempt(&f, id);
}

#[test]
fn undo_refused_when_source_path_taken() {
    let f = fixture();
    let (a, b, id) = moved(&f);
    fs::write(&a, "newer").unwrap();
    assert_refused(&f.ex.undo(id).unwrap(), id, "overwrite");
    assert_eq!(fs::read(&a).unwrap(), b"newer");
    assert_eq!(fs::read(&b).unwrap(), b"hello");
    assert_failed_attempt(&f, id);
}

#[test]
fn undo_refused_for_irreversible_entry_with_reason() {
    let f = fixture();
    let (wt, _) = added(&f);
    let call = ToolCall::WorktreeRemove {
        repo: f.repo.clone(),
        path: wt,
    };
    let id = run(&f, vec![call]).1[0];
    let n = all(&f).len();
    assert_refused(
        &f.ex.undo(id).unwrap(),
        id,
        "worktree removal cannot be undone",
    );
    assert_eq!(all(&f).len(), n);
    assert!(!entry(&f, id).undone);
    let missing = EntryId::new(999);
    assert_refused(&f.ex.undo(missing).unwrap(), missing, "no such entry");
}

#[test]
fn undo_of_another_interrupted_action_is_still_refused() {
    let f = fixture();
    let (a, b) = (f.root.join("a"), f.root.join("b"));
    fs::write(&a, "hello").unwrap();
    let id = f.ex.ledger().begin(GroupId::new(1), &mv(&a, &b)).unwrap();
    f.ex.ledger().recover_interrupted().unwrap();
    assert_refused(&f.ex.undo(id).unwrap(), id, "did not finish");
    assert!(!entry(&f, id).undone);
    assert!(a.exists() && !b.exists());
}

#[test]
fn undo_twice_refused() {
    let f = fixture();
    let (a, b, id) = moved(&f);
    assert_undone(&f.ex.undo(id).unwrap(), id);
    // Recreate the pre-undo state: still refused.
    fs::rename(&a, &b).unwrap();
    assert_refused(&f.ex.undo(id).unwrap(), id, "already undone");
    assert!(b.exists() && !a.exists());
    assert_eq!(all(&f).len(), 2);
}

#[test]
fn undo_worktree_add_removes_clean_worktree() {
    let f = fixture();
    let (wt, id) = added(&f);
    let commit = entry(&f, id).after["commit"].clone();
    assert_undone(&f.ex.undo(id).unwrap(), id);
    assert!(!wt.exists());
    assert!(entry(&f, id).undone);
    let u = all(&f).pop().unwrap();
    assert_eq!(u.tool, "git.worktree.remove");
    assert_eq!(u.status, Status::Done);
    assert!(!u.can_undo);
    let p = wt.to_str().unwrap();
    assert_eq!(u.before, json!({"path": p, "commit": commit}));
    assert_eq!(u.after, json!({"path": p, "removed": true}));
}

#[test]
fn undo_worktree_add_refused_when_dirty() {
    let f = fixture();
    let (wt, id) = added(&f);
    for name in ["untracked", ".env"] {
        fs::write(wt.join(name), "keep").unwrap();
        assert_refused(&f.ex.undo(id).unwrap(), id, "ignored");
        assert_eq!(fs::read(wt.join(name)).unwrap(), b"keep");
        assert_failed_attempt(&f, id);
        fs::remove_file(wt.join(name)).unwrap();
    }
    // Clean, but no longer at the recorded commit.
    git(&wt, &["commit", "-q", "--allow-empty", "-m", "more"]);
    assert_refused(&f.ex.undo(id).unwrap(), id, "commit");
    assert!(wt.exists());
    assert_failed_attempt(&f, id);
}

#[test]
fn undo_group_reverse_order_and_reports_partial() {
    let f = fixture();
    let names = ["1", "2", "3"];
    let calls = names
        .iter()
        .map(|n| {
            fs::write(f.root.join(n), n).unwrap();
            mv(&f.root.join(n), &f.root.join(format!("moved-{n}")))
        })
        .collect();
    let (g, ids) = run(&f, calls);
    fs::write(f.root.join("moved-2"), "edited").unwrap();

    let r = f.ex.undo_group(g).unwrap();
    assert_eq!(r.undone, vec![ids[2], ids[0]], "{r:?}");
    assert_eq!(r.refused.len(), 1);
    assert_eq!(r.refused[0].0, ids[1]);
    assert!(f.root.join("1").exists() && f.root.join("3").exists());
    assert!(!f.root.join("2").exists());
    assert!(entry(&f, ids[0]).undone && !entry(&f, ids[1]).undone && entry(&f, ids[2]).undone);
    let undos: Vec<Entry> = all(&f).split_off(3);
    assert_eq!(undos.len(), 3);
    assert!(undos.iter().all(|u| u.group_id == undos[0].group_id));
    assert_ne!(undos[0].group_id, g);
}

#[test]
fn undo_group_skips_failed_steps() {
    let f = fixture();
    let (a, b) = (f.root.join("a"), f.root.join("b"));
    fs::write(&a, "a").unwrap();
    fs::write(&b, "b").unwrap();
    fs::write(f.root.join("taken"), "t").unwrap();
    let plan =
        f.ex.broker()
            .plan(vec![
                mv(&a, &f.root.join("a2")),
                mv(&b, &f.root.join("taken")),
            ])
            .unwrap();
    let mut tokens = f.ex.broker().approve(&plan, &mut Yes).unwrap().into_iter();
    let ok = f.ex.run(tokens.next().unwrap()).unwrap();
    assert!(f.ex.run(tokens.next().unwrap()).is_err());
    assert_undone(&f.ex.undo_group(plan.group()).unwrap(), ok);
    assert!(a.exists());
}

#[test]
fn undo_non_utf8_names() {
    let f = fixture();
    let a = f.root.join(OsString::from_vec(b"caf\xe9".to_vec()));
    let b = f.root.join(OsString::from_vec(b"to\xff".to_vec()));
    fs::write(&a, "hello").unwrap();
    let id = run(&f, vec![mv(&a, &b)]).1[0];
    assert_undone(&f.ex.undo(id).unwrap(), id);
    assert_eq!(fs::read(&a).unwrap(), b"hello");
    let u = all(&f).pop().unwrap();
    assert_eq!(u.after["path"], entry(&f, id).before["path"]);
}

#[test]
fn undo_refused_when_path_now_leaves_grant() {
    let f = fixture();
    let outside = tempfile::tempdir().unwrap();
    let dir = f.root.join("dir");
    fs::create_dir(&dir).unwrap();
    let (a, b) = (dir.join("a"), f.root.join("b"));
    fs::write(&a, "hello").unwrap();
    let id = run(&f, vec![mv(&a, &b)]).1[0];
    fs::remove_dir(&dir).unwrap();
    std::os::unix::fs::symlink(outside.path(), &dir).unwrap();
    assert_refused(&f.ex.undo(id).unwrap(), id, "outside every grant");
    assert!(b.exists() && !outside.path().join("a").exists());
    assert_eq!(all(&f).len(), 1);
}

/// Make the ledger refuse to mark `id` undone, as a busy or full database would.
fn block_marking(f: &Fx, id: EntryId) {
    let db = rusqlite::Connection::open(f.root.join("ledger.db")).unwrap();
    db.execute_batch(&format!(
        "CREATE TRIGGER block BEFORE UPDATE OF undone ON entries WHEN old.id = {}
         BEGIN SELECT RAISE(ABORT, 'blocked'); END;",
        id.get()
    ))
    .unwrap();
}

#[test]
fn undo_outcome_and_mark_are_one_transaction() {
    let f = fixture();
    let (a, _, id) = moved(&f);
    block_marking(&f, id);
    let r = f.ex.undo(id).unwrap();
    assert!(a.exists());
    assert!(r.undone.is_empty());
    let err = r.error.unwrap();
    assert!(err.contains("could not be recorded"), "{err}");
    assert!(!entry(&f, id).undone);
    // Neither half is written: the undo entry is left for recovery.
    assert_eq!(all(&f).pop().unwrap().status, Status::Intent);
}

#[test]
fn undo_group_keeps_partial_report_on_ledger_error() {
    let f = fixture();
    let calls = ["1", "2", "3"]
        .iter()
        .map(|n| {
            fs::write(f.root.join(n), n).unwrap();
            mv(&f.root.join(n), &f.root.join(format!("moved-{n}")))
        })
        .collect();
    let (g, ids) = run(&f, calls);
    block_marking(&f, ids[1]);
    let r = f.ex.undo_group(g).unwrap();
    assert_eq!(r.undone, vec![ids[2]], "{r:?}");
    let err = r.error.unwrap();
    assert!(err.contains(&ids[1].to_string()), "{err}");
    assert!(err.contains("could not be recorded"), "{err}");
    // Stopped: the oldest step was not touched.
    assert!(f.root.join("moved-1").exists() && !f.root.join("1").exists());
}

#[test]
fn undo_refuses_after_filter_added() {
    let f = fixture();
    let (wt, id) = added(&f);
    let ran = f.root.join("ran");
    let command = format!("touch {}; cat", ran.display());
    git(&f.repo, &["config", "filter.bad.clean", &command]);
    assert_refused(&f.ex.undo(id).unwrap(), id, "filter.bad.clean");
    assert!(wt.exists() && !ran.exists());
    assert_failed_attempt(&f, id);
}
