//! Setup steps and tool installs through the executor, with the real `bwrap`
//! and a fake `mise`. Only temp folders are touched.

mod common;

use common::{archive, fake, good, lock, INSTALL, V};
use mosaic_broker::grants::Grants;
use mosaic_broker::{Approver, Broker, Plan, TokenError};
use mosaic_contracts::ToolCall;
use mosaic_executor::mise::{Mise, VERSION};
use mosaic_executor::sandbox::available;
use mosaic_executor::tools::{bins, installed_in};
use mosaic_executor::{ExecError, Executor, PlanReport, StepEnv};
use mosaic_ledger::{EntryId, Ledger, Outcome, Status};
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

fn env(root: &std::path::Path, tools: &[(&str, &str)]) -> StepEnv {
    StepEnv {
        cache: root.join("cache"),
        home: root.into(),
        path: vec!["/usr/bin".into(), "/bin".into()],
        tools: tools
            .iter()
            .map(|(n, v)| (n.to_string(), v.to_string()))
            .collect(),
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
        format!(
            "[grants]\nmodify = [{0:?}]\nexternal = [{0:?}]\n",
            dir.to_str().unwrap()
        ),
    )
    .unwrap();
    let db = root.join("ledger.db");
    let mut g = Grants::load(&gf).unwrap();
    g.protect(db.clone());
    let ex = Executor::new(Broker::with_clock(g, clock), Ledger::open(&db).unwrap())
        .with_steps(env(&root, &[]));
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

/// Installs a program `hello` that prints `hi`.
fn hello() -> String {
    format!(
        "{INSTALL}\nprintf '#!/bin/sh\\necho hi\\n' > \"$d/bin/hello\"; chmod +x \"$d/bin/hello\""
    )
}

impl Fx {
    fn root(&self) -> PathBuf {
        self.dir.parent().unwrap().to_path_buf()
    }

    fn with_fake(mut self, install: &str) -> Fx {
        let mise = fake(&self.root(), "", &lock(&good()), install);
        self.ex = self.ex.with_mise(mise);
        self
    }

    fn tool(&self, tool: &str, version: &str) -> ToolCall {
        ToolCall::ToolInstall {
            dir: self.dir.clone(),
            tool: tool.into(),
            version: version.into(),
        }
    }

    fn go(&self, calls: Vec<ToolCall>) -> (PlanReport, String) {
        let plan = self.ex.broker().plan(calls).unwrap();
        let mut out = Vec::new();
        let report = self
            .ex
            .run_plan_with(
                &plan,
                &mut Yes,
                &mut |b| out.extend_from_slice(b),
                &mut |_| {},
            )
            .unwrap();
        (report, String::from_utf8_lossy(&out).into_owned())
    }

    fn entry(&self) -> mosaic_ledger::Entry {
        self.ex.ledger().list().unwrap().remove(0)
    }

    fn tools(&self) -> PathBuf {
        self.root().join(".local/share/mosaic/tools")
    }
}

#[test]
fn install_is_recorded() {
    let f = fixture().with_fake(INSTALL);
    let (report, out) = f.go(vec![f.tool("python", V)]);
    assert!(report.failed.is_none(), "{:?}", report.failed);
    assert!(out.contains("installed"), "{out}");
    let e = f.entry();
    assert_eq!((e.status, e.can_undo), (Status::Done, true));
    assert_eq!(e.before, json!({"path": f.dir.to_str().unwrap()}));
    assert_eq!(
        e.after,
        json!({
            "url": "https://example.invalid/python.tar.gz",
            "checksum": format!("sha256:{}", "a".repeat(64)),
        })
    );
    assert_eq!(installed_in(&f.tools(), "python"), [V]);
}

#[test]
fn undo_removes_the_tool() {
    let f = fixture().with_fake(INSTALL);
    let (report, _) = f.go(vec![f.tool("python", V)]);
    let id = report.done[0];
    let undone = f.ex.undo(id).unwrap();
    assert_eq!(undone.undone, [id], "{:?}", undone.refused);
    assert!(!f.tools().join("installs/python").join(V).exists());
    assert!(installed_in(&f.tools(), "python").is_empty());
    assert!(f.entry().undone);
    let again = f.ex.undo(id).unwrap();
    assert!(again.undone.is_empty() && again.refused.len() == 1);
}

#[test]
fn undo_of_a_tool_already_gone_succeeds() {
    let f = fixture().with_fake(INSTALL);
    let (report, _) = f.go(vec![f.tool("python", V)]);
    fs::remove_dir_all(f.tools()).unwrap();
    let undone = f.ex.undo(report.done[0]).unwrap();
    assert_eq!(undone.undone, report.done, "{:?}", undone.refused);
    assert!(f.entry().undone);
}

#[test]
fn an_interrupted_install_can_be_undone() {
    let f = fixture().with_fake(INSTALL);
    let ledger = f.ex.ledger();
    let id = ledger
        .begin(mosaic_contracts::GroupId::new(1), &f.tool("python", V))
        .unwrap();
    ledger.recover_interrupted().unwrap();
    let half = f.tools().join("installs/python").join(V);
    fs::create_dir_all(&half).unwrap();
    let undone = f.ex.undo(id).unwrap();
    assert_eq!(
        undone.undone,
        [id],
        "{:?} {:?}",
        undone.refused,
        undone.error
    );
    assert!(!half.exists());
    assert!(f.entry().undone);
    let again = f.ex.undo(id).unwrap();
    assert!(again.undone.is_empty() && again.refused.len() == 1);
}

/// AH-0001 cut short, then the same version installed by AH-0002.
fn installed_again(f: &Fx, groups: [u64; 2]) -> [EntryId; 2] {
    let ledger = f.ex.ledger();
    let group = mosaic_contracts::GroupId::new;
    let first = ledger
        .begin(group(groups[0]), &f.tool("python", V))
        .unwrap();
    ledger.recover_interrupted().unwrap();
    let again = ledger
        .begin(group(groups[1]), &f.tool("python", V))
        .unwrap();
    ledger
        .finish(
            again,
            Outcome {
                status: Status::Done,
                before: json!({}),
                after: json!({}),
                can_undo: true,
                why_not: None,
            },
        )
        .unwrap();
    fs::create_dir_all(f.tools().join("installs/python").join(V)).unwrap();
    [first, again]
}

#[test]
fn undo_of_an_old_install_leaves_the_later_copy() {
    let f = fixture().with_fake(INSTALL);
    let [first, again] = installed_again(&f, [1, 2]);
    let copy = f.tools().join("installs/python").join(V);
    let report = f.ex.undo(first).unwrap();
    assert!(report.undone.is_empty(), "{:?}", report.undone);
    let why = format!("{again} installed it again; undo that one");
    assert!(report.refused[0].1.contains(&why), "{:?}", report.refused);
    assert!(copy.exists());
    assert!(!f.entry().undone);
    // Once the later one is undone, the old one can be.
    assert_eq!(f.ex.undo(again).unwrap().undone, [again]);
    assert_eq!(f.ex.undo(first).unwrap().undone, [first]);
}

#[test]
fn a_group_undoes_both_installs_of_one_tool() {
    let f = fixture().with_fake(INSTALL);
    let [first, again] = installed_again(&f, [1, 1]);
    let report = f.ex.undo_group(mosaic_contracts::GroupId::new(1)).unwrap();
    assert_eq!(report.undone, [again, first], "{:?}", report.refused);
}

#[test]
fn undo_without_mise_is_refused() {
    let mut f = fixture().with_fake(INSTALL);
    let (report, _) = f.go(vec![f.tool("python", V)]);
    let grants = Grants::load(&f.root().join("grants.toml")).unwrap();
    f.ex = Executor::new(Broker::new(grants), Ledger::open(&f.db).unwrap());
    let undone = f.ex.undo(report.done[0]).unwrap();
    assert!(undone.undone.is_empty());
    assert!(undone.refused[0].1.contains("HOME"), "{:?}", undone.refused);
    assert!(!f.entry().undone);
    assert_eq!(installed_in(&f.tools(), "python"), [V]);
}

#[test]
fn mise_is_installed_and_undone() {
    let mut f = fixture();
    let (url, sha, size) = archive(&f.root());
    let mise = Mise::new(&f.root()).with_source(url.clone(), sha.clone(), size);
    f.ex = f.ex.with_mise(mise);
    let program = f.root().join(format!(".local/share/mosaic/mise/{VERSION}"));
    let (report, _) = f.go(vec![f.tool("mise", "1.0.0")]);
    assert!(
        matches!(&report.failed, Some((0, ExecError::InstallFailed(_)))),
        "{:?}",
        report.failed
    );
    assert!(!program.exists());
    let (report, _) = f.go(vec![f.tool("mise", VERSION)]);
    assert!(report.failed.is_none(), "{:?}", report.failed);
    assert!(program.join("bin/mise").is_file());
    let e = f.ex.ledger().list().unwrap().remove(1);
    assert_eq!(
        e.after,
        json!({"url": url, "checksum": format!("sha256:{sha}")})
    );
    let undone = f.ex.undo(e.id).unwrap();
    assert_eq!(undone.undone, [e.id], "{:?}", undone.refused);
    assert!(!program.exists());
}

#[test]
fn failed_install_stops_the_steps() {
    let f = fixture().with_fake("echo broke here; exit 1");
    let step = f.plan(&["echo 1 > made"]).items()[0].call.clone();
    let (report, _) = f.go(vec![f.tool("python", V), step]);
    assert!(
        matches!(&report.failed, Some((0, ExecError::InstallFailed(m))) if m.contains("broke here")),
        "{:?}",
        report.failed
    );
    assert!(!f.dir.join("made").exists());
    let e = f.entry();
    assert_eq!((e.status, e.can_undo), (Status::Failed, false));
    assert_eq!(e.before, json!({"path": f.dir.to_str().unwrap()}));
}

#[test]
fn a_step_finds_a_tool_installed_before_it() {
    let mut f = fixture().with_fake(&hello());
    let root = f.root();
    f.ex = f.ex.with_steps(env(&root, &[("python", V)]));
    assert!(bins(&f.tools(), "python", V).is_empty());
    let step = f.plan(&["hello > made"]).items()[0].call.clone();
    let (report, out) = f.go(vec![f.tool("python", V), step]);
    assert!(report.failed.is_none(), "{:?} {out}", report.failed);
    assert_eq!(fs::read_to_string(f.dir.join("made")).unwrap(), "hi\n");
}

#[test]
fn a_tools_programs_come_before_the_path() {
    let mut f = fixture().with_fake(&hello());
    let root = f.root();
    let system = root.join(".cargo/bin");
    common::script(&system.join("hello"), "#!/bin/sh\necho system\n");
    let mut with = env(&root, &[("python", V)]);
    with.path.insert(0, system);
    f.ex = f.ex.with_steps(with);
    let step = f.plan(&["hello > made"]).items()[0].call.clone();
    let (report, out) = f.go(vec![f.tool("python", V), step]);
    assert!(report.failed.is_none(), "{:?} {out}", report.failed);
    assert_eq!(fs::read_to_string(f.dir.join("made")).unwrap(), "hi\n");
}

#[test]
fn without_mise_it_is_unsupported() {
    let f = fixture();
    let (report, _) = f.go(vec![f.tool("python", V)]);
    assert!(
        matches!(
            report.failed,
            Some((0, ExecError::Unsupported("tool.install")))
        ),
        "{:?}",
        report.failed
    );
    assert!(f.ex.ledger().list().unwrap().is_empty());
}
