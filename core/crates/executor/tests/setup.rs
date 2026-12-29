//! Setup steps through the executor, with the real `bwrap`. Only temp folders
//! are touched.

use mosaic_broker::grants::Grants;
use mosaic_broker::{Approver, Broker};
use mosaic_contracts::ToolCall;
use mosaic_executor::sandbox::available;
use mosaic_executor::{ExecError, Executor, PlanReport, StepEnv};
use mosaic_ledger::{Ledger, Status};
use serde_json::json;
use std::fs;
use std::path::PathBuf;
use tempfile::TempDir;

struct Fx {
    _t: TempDir,
    dir: PathBuf,
    db: PathBuf,
    ex: Executor,
}

struct Yes;
impl Approver for Yes {
    fn approve(&mut self, _: &str) -> bool {
        true
    }
}

fn fixture() -> Fx {
    available().expect("these tests need bwrap");
    let t = tempfile::tempdir().unwrap();
    let root = t.path().canonicalize().unwrap();
    let dir = root.join("proj");
    fs::create_dir(&dir).unwrap();
    let gf = root.join("grants.toml");
    fs::write(
        &gf,
        format!("[grants]\nmodify = [{:?}]\n", dir.to_str().unwrap()),
    )
    .unwrap();
    let db = root.join("ledger.db");
    let mut g = Grants::load(&gf).unwrap();
    g.protect(db.clone());
    let ex = Executor::new(Broker::new(g), Ledger::open(&db).unwrap()).with_steps(StepEnv {
        cache: root.join("cache"),
        home: root,
        path: vec!["/usr/bin".into(), "/bin".into()],
    });
    Fx { _t: t, dir, db, ex }
}

impl Fx {
    /// Plan and run one `sh -c` step per script; returns the report, the output
    /// and the steps announced.
    fn run(&self, scripts: &[&str]) -> (PlanReport, String, Vec<usize>) {
        let calls = scripts
            .iter()
            .map(|s| ToolCall::SetupStep {
                dir: self.dir.clone(),
                argv: ["sh", "-c", s].map(String::from).to_vec(),
                network: false,
            })
            .collect();
        let plan = self.ex.broker().plan(calls).unwrap();
        let mut out = Vec::new();
        let mut started = Vec::new();
        let report = self
            .ex
            .run_plan_with(
                &plan,
                &mut Yes,
                &mut |b| out.extend_from_slice(b),
                &mut |i| started.push(i),
            )
            .unwrap();
        (report, String::from_utf8_lossy(&out).into_owned(), started)
    }
}

#[test]
fn step_is_recorded() {
    let f = fixture();
    let (report, _, started) = f.run(&["echo 1 > made"]);
    assert!(report.failed.is_none(), "{:?}", report.failed);
    assert_eq!(started, [0]);
    assert!(f.dir.join("made").exists());
    let e = f.ex.ledger().list().unwrap().remove(0);
    assert_eq!(e.id, report.done[0]);
    assert_eq!(e.status, Status::Done);
    assert_eq!(e.before, json!({"path": f.dir.to_str().unwrap()}));
    assert_eq!(e.after, json!({"exit": 0}));
    assert!(!e.can_undo);
}

#[test]
fn failed_step_stops_the_rest() {
    let f = fixture();
    let (report, _, started) = f.run(&["exit 2", "echo 1 > second"]);
    assert!(report.done.is_empty());
    assert!(
        matches!(&report.failed, Some((0, ExecError::StepFailed(m))) if m == "exit 2"),
        "{:?}",
        report.failed
    );
    assert_eq!(started, [0]);
    assert!(!f.dir.join("second").exists());
    let all = f.ex.ledger().list().unwrap();
    assert_eq!(all.len(), 1);
    assert_eq!(all[0].status, Status::Failed);
    assert!(all[0].why_not.as_deref().unwrap().contains("exit 2"));
}

#[test]
fn output_is_not_stored() {
    let f = fixture();
    // Split so that the marker is not in the stored arguments.
    let (report, out, _) = f.run(&["printf 'MARK%s\\n' ER; exit 1"]);
    assert!(out.contains("MARKER"), "{out}");
    assert!(report.failed.is_some());
    let db = rusqlite::Connection::open(&f.db).unwrap();
    let row: String = db
        .query_row(
            "SELECT group_concat(quote(tool) || quote(args) || quote(before) || quote(after)
                || quote(why_not)) FROM entries",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert!(
        row.contains("setup.step") && !row.contains("MARKER"),
        "{row}"
    );
}
