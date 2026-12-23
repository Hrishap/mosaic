mod common;

use common::Repo;
use mosaic_broker::grants::Grants;
use mosaic_broker::{Approver, Broker, PlanError};
use mosaic_contracts::ToolCall;
use mosaic_executor::Executor;
use mosaic_ledger::Ledger;
use mosaic_workspace::{capture, compare, steps, Snapshot};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

/// Main on `main`, `../side` on `side`, saved; then main is switched to `off`
/// (one commit ahead) and the `side` folder is deleted.
fn disturbed() -> (Repo, PathBuf, Snapshot) {
    let r = Repo::new();
    let side = r.add_worktree("../side", "side");
    let snap = capture(&r.grants(), &r.dir).unwrap();
    r.git(&r.dir, &["switch", "-q", "-c", "off"]);
    r.write("a.txt", "off");
    r.git(&r.dir, &["commit", "-q", "-a", "-m", "off"]);
    fs::remove_dir_all(&side).unwrap();
    (r, side, snap)
}

fn calls(r: &Repo, snap: &Snapshot) -> Vec<ToolCall> {
    steps(&r.dir, &compare(&r.grants(), snap).unwrap())
}

fn grants(r: &Repo, modify: &Path) -> Grants {
    let file = r.tmp.path().join("grants.toml");
    let modify = modify.to_str().unwrap();
    let text = format!("[grants]\nmodify = [{modify:?}]\ndestructive = [{modify:?}]\n");
    fs::write(&file, text).unwrap();
    Grants::load(&file).unwrap()
}

fn executor(r: &Repo) -> Executor {
    let ledger = Ledger::open(&r.tmp.path().join("ledger.db")).unwrap();
    Executor::new(Broker::new(grants(r, r.tmp.path())), ledger)
}

fn out(r: &Repo, args: &[&str]) -> String {
    let o = Command::new("git")
        .arg("-C")
        .arg(&r.dir)
        .args(args)
        .output()
        .unwrap();
    assert!(o.status.success(), "git {args:?}");
    String::from_utf8(o.stdout).unwrap().trim().into()
}

/// Branches with their commits, main's branch and main's file.
fn state(r: &Repo) -> [String; 3] {
    [
        out(r, &["for-each-ref", "refs/heads"]),
        out(r, &["branch", "--show-current"]),
        fs::read_to_string(r.dir.join("a.txt")).unwrap(),
    ]
}

struct Yes<F: FnMut()>(F);

impl<F: FnMut()> Approver for Yes<F> {
    fn approve(&mut self, _: &str) -> bool {
        (self.0)();
        true
    }
}

#[test]
fn steps_put_switches_before_adds() {
    let r = Repo::new();
    let a = r.add_worktree("../a", "a");
    let b = r.add_worktree("../b", "b");
    let snap = capture(&r.grants(), &r.dir).unwrap();
    fs::remove_dir_all(&a).unwrap();
    r.git(&b, &["switch", "-q", "-c", "off"]);
    let report = compare(&r.grants(), &snap).unwrap();
    // The one to attach is listed first, so report order alone would be wrong.
    assert_eq!(report.worktrees[1].path, a);
    let tip = out(&r, &["rev-parse", "main"]);
    assert_eq!(
        steps(&r.dir, &report),
        [
            ToolCall::GitSwitch {
                repo: r.dir.clone(),
                path: b,
                branch: "b".into(),
                commit: tip.clone(),
                from_branch: "off".into(),
                from_commit: tip.clone(),
            },
            ToolCall::WorktreeAttach {
                repo: r.dir.clone(),
                path: a,
                branch: "a".into(),
                commit: tip,
            },
        ]
    );
}

#[test]
fn round_trip() {
    let (r, side, snap) = disturbed();
    let before = state(&r);
    let ex = executor(&r);
    let plan = ex.broker().plan(calls(&r, &snap)).unwrap();
    let report = ex.run_plan(&plan, &mut Yes(|| {})).unwrap();
    assert!(report.failed.is_none(), "{:?}", report.failed);
    assert_eq!(out(&r, &["branch", "--show-current"]), "main");
    assert!(side.join("a.txt").exists());

    let undo = ex.undo_group(plan.group()).unwrap();
    assert!(undo.refused.is_empty() && undo.error.is_none(), "{undo:?}");
    assert_eq!(state(&r), before);
    assert!(!side.exists());
}

#[test]
fn moved_tip_stops_at_that_step() {
    // Three steps: switch main, attach `a`, attach `b`. `a`'s branch moves.
    let r = Repo::new();
    let a = r.add_worktree("../a", "a");
    let b = r.add_worktree("../b", "b");
    let snap = capture(&r.grants(), &r.dir).unwrap();
    r.git(&r.dir, &["switch", "-q", "-c", "off"]);
    r.write("a.txt", "off");
    r.git(&r.dir, &["commit", "-q", "-a", "-m", "off"]);
    fs::remove_dir_all(&a).unwrap();
    fs::remove_dir_all(&b).unwrap();
    let ex = executor(&r);
    let plan = ex.broker().plan(calls(&r, &snap)).unwrap();
    assert_eq!(plan.items().len(), 3);
    let mut move_tip = Yes(|| r.git(&r.dir, &["update-ref", "refs/heads/a", "refs/heads/off"]));
    let report = ex.run_plan(&plan, &mut move_tip).unwrap();
    assert_eq!(report.done.len(), 1);
    assert!(matches!(report.failed, Some((1, _))), "{:?}", report.failed);
    assert_eq!(out(&r, &["branch", "--show-current"]), "main");
    assert!(!a.exists() && !b.exists());
}

#[test]
fn ungranted_worktree_refuses_the_plan() {
    let (r, _, snap) = disturbed();
    let broker = Broker::new(grants(&r, &r.dir));
    let got = broker.plan(calls(&r, &snap));
    assert!(matches!(got, Err(PlanError::Denied(1, _))), "{got:?}");
}
