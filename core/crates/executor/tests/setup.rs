//! Setup steps through the executor, with the real `bwrap`. Only temp folders
//! are touched.

use mosaic_broker::grants::Grants;
use mosaic_broker::{Approver, Broker, Plan, TokenError};
use mosaic_contracts::ToolCall;
use mosaic_executor::sandbox::available;
use mosaic_executor::{ExecError, Executor, PlanReport, StepEnv};
use mosaic_ledger::{Ledger, Status};
use serde_json::json;
use std::fs;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime};
use tempfile::TempDir;

struct Fx {
    _t: TempDir,
    dir: PathBuf,
    db: PathBuf,
    ex: Executor,
    now: Arc<Mutex<SystemTime>>,
}

struct Yes;
impl Approver for Yes {
    fn approve(&mut self, _: &str) -> bool {
        true
    }
}

fn fixture() -> Fx {
    let now = Arc::new(Mutex::new(SystemTime::now()));
    let n = now.clone();
    fixture_at(now, move || *n.lock().unwrap())
}

fn fixture_at(
    now: Arc<Mutex<SystemTime>>,
    clock: impl Fn() -> SystemTime + Send + Sync + 'static,
) -> Fx {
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
    let ex = Executor::new(Broker::with_clock(g, clock), Ledger::open(&db).unwrap()).with_steps(
        StepEnv {
            cache: root.join("cache"),
            home: root,
            path: vec!["/usr/bin".into(), "/bin".into()],
        },
    );
    Fx {
        _t: t,
        dir,
        db,
        ex,
        now,
    }
}

impl Fx {
    /// One `sh -c` step per script.
    fn plan(&self, scripts: &[&str]) -> Plan {
        let calls = scripts
            .iter()
            .map(|s| ToolCall::SetupStep {
                dir: self.dir.clone(),
                argv: ["sh", "-c", s].map(String::from).to_vec(),
                network: false,
            })
            .collect();
        self.ex.broker().plan(calls).unwrap()
    }

    /// Plan and run one `sh -c` step per script; returns the report, the output
    /// and the steps announced.
    fn run(&self, scripts: &[&str]) -> (PlanReport, String, Vec<usize>) {
        let plan = self.plan(scripts);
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

#[test]
fn a_long_step_does_not_expire_the_rest() {
    let f = fixture();
    let plan = f.plan(&["true", "echo 1 > second"]);
    let report =
        f.ex.run_plan_with(&plan, &mut Yes, &mut |_| {}, &mut |i| {
            if i == 1 {
                *f.now.lock().unwrap() += Duration::from_secs(700);
            }
        })
        .unwrap();
    assert!(report.failed.is_none(), "{:?}", report.failed);
    assert_eq!(report.done.len(), 2);
    assert!(f.dir.join("second").exists());
}

#[test]
fn an_approval_expired_at_the_start_runs_nothing() {
    let start = SystemTime::now();
    let ticks = Mutex::new(0);
    // The first reading stamps the approval; every later one is past its life.
    let f = fixture_at(Arc::new(Mutex::new(start)), move || {
        let mut n = ticks.lock().unwrap();
        *n += 1;
        start + Duration::from_secs(if *n == 1 { 0 } else { 700 })
    });
    let (report, _, started) = f.run(&["echo 1 > made"]);
    assert!(
        matches!(
            report.failed,
            Some((0, ExecError::Token(TokenError::Expired)))
        ),
        "{:?}",
        report.failed
    );
    assert!(started.is_empty() && !f.dir.join("made").exists());
    assert!(f.ex.ledger().list().unwrap().is_empty());
}

#[test]
fn without_with_steps_a_step_is_unsupported_and_not_recorded() {
    let mut f = fixture();
    let root = f.dir.parent().unwrap().to_path_buf();
    let grants = Grants::load(&root.join("grants.toml")).unwrap();
    f.ex = Executor::new(Broker::new(grants), Ledger::open(&f.db).unwrap());
    let (report, _, _) = f.run(&["echo 1 > made"]);
    assert!(
        matches!(
            report.failed,
            Some((0, ExecError::Unsupported("setup.step")))
        ),
        "{:?}",
        report.failed
    );
    assert!(!f.dir.join("made").exists());
    assert!(f.ex.ledger().list().unwrap().is_empty());
}

#[test]
fn a_failed_step_still_reports_the_renamed_git_folder() {
    let f = fixture();
    let (report, out, _) = f.run(&["mkdir -p sub/.git; exit 1"]);
    assert!(report.failed.is_some());
    assert!(out.contains("mosaic: the step made"), "{out}");
}
