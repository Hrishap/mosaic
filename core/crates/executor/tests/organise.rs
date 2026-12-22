use mosaic_broker::grants::Grants;
use mosaic_broker::{render_prompt, Approver, Broker};
use mosaic_contracts::ToolCall;
use mosaic_executor::{organise_plan, ExecError, Executor, Rules};
use mosaic_ledger::Ledger;
use std::collections::BTreeMap;
use std::ffi::OsString;
use std::fs;
use std::os::unix::ffi::OsStringExt;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use tempfile::TempDir;

struct Fx {
    _t: TempDir,
    /// The organised directory; grants and ledger live beside it.
    dir: PathBuf,
    ex: Executor,
}

struct Yes;
impl Approver for Yes {
    fn approve(&mut self, _: &str) -> bool {
        true
    }
}

struct No;
impl Approver for No {
    fn approve(&mut self, _: &str) -> bool {
        false
    }
}

fn fixture() -> Fx {
    let t = tempfile::tempdir().unwrap();
    let root = t.path().canonicalize().unwrap();
    let dir = root.join("downloads");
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
    let ex = Executor::new(Broker::new(g), Ledger::open(&db).unwrap());
    Fx { _t: t, dir, ex }
}

const RULES: &str = r#"{"rules":[
    {"ext":["pdf"],"to":"Documents/Finance"},
    {"ext":["JPG","png"],"to":"Pictures"}
]}"#;

fn rules() -> Rules {
    Rules::parse(RULES.as_bytes()).unwrap()
}

fn write(dir: &Path, name: &str, body: &str) {
    let p = dir.join(name);
    fs::create_dir_all(p.parent().unwrap()).unwrap();
    fs::write(p, body).unwrap();
}

/// Every path under `dir`; `None` for directories, contents for files.
fn tree(dir: &Path) -> BTreeMap<PathBuf, Option<Vec<u8>>> {
    let mut out = BTreeMap::new();
    for e in fs::read_dir(dir).unwrap() {
        let p = e.unwrap().path();
        if p.is_dir() {
            out.extend(tree(&p));
            out.insert(p, None);
        } else {
            out.insert(p.clone(), Some(fs::read(p).unwrap()));
        }
    }
    out
}

/// `(from, to)` of each planned move, relative to the organised dir.
fn moves(dir: &Path, rules: &Rules) -> Vec<(PathBuf, PathBuf)> {
    organise_plan(dir, rules)
        .unwrap()
        .into_iter()
        .map(|c| match c {
            ToolCall::FilesMove { from, to } => (
                from.strip_prefix(dir).unwrap().into(),
                to.strip_prefix(dir).unwrap().into(),
            ),
            other => panic!("{other:?}"),
        })
        .collect()
}

fn pair(a: &str, b: &str) -> (PathBuf, PathBuf) {
    (a.into(), b.into())
}

#[test]
fn matches_by_extension_case_insensitive() {
    let f = fixture();
    for n in ["b.PDF", "a.pdf", "c.jpg", "d.Png"] {
        write(&f.dir, n, n);
    }
    assert_eq!(
        moves(&f.dir, &rules()),
        vec![
            pair("a.pdf", "Documents/Finance/a.pdf"),
            pair("b.PDF", "Documents/Finance/b.PDF"),
            pair("c.jpg", "Pictures/c.jpg"),
            pair("d.Png", "Pictures/d.Png"),
        ]
    );
}

#[test]
fn skips_directories_and_unmatched() {
    let f = fixture();
    fs::create_dir(f.dir.join("folder.pdf")).unwrap();
    for n in ["note.txt", "pdf", ".pdf", "x.pdf.part"] {
        write(&f.dir, n, n);
    }
    // Symlinks are not followed, whatever they point at.
    std::os::unix::fs::symlink(f.dir.join("note.txt"), f.dir.join("link.pdf")).unwrap();
    std::os::unix::fs::symlink(f.dir.join("folder.pdf"), f.dir.join("dirlink.pdf")).unwrap();
    assert!(moves(&f.dir, &rules()).is_empty());
}

#[test]
fn no_recursion() {
    let f = fixture();
    write(&f.dir, "sub/deep.pdf", "d");
    write(&f.dir, "top.pdf", "t");
    assert_eq!(
        moves(&f.dir, &rules()),
        vec![pair("top.pdf", "Documents/Finance/top.pdf")]
    );
}

#[test]
fn rules_are_untrusted() {
    for bad in [
        "",
        "{",
        "[]",
        r#"{"rules":[{"ext":["pdf"]}]}"#,
        r#"{"rules":[{"ext":["pdf"],"to":"a","x":1}]}"#,
        r#"{"rules":[{"ext":["pdf"],"to":""}]}"#,
        r#"{"rules":[{"ext":["pdf"],"to":"/etc"}]}"#,
        r#"{"rules":[{"ext":["pdf"],"to":"a/../.."}]}"#,
        r#"{"rules":[{"ext":["pdf"],"to":"."}]}"#,
        r#"{"rules":[{"ext":[".pdf"],"to":"a"}]}"#,
        r#"{"rules":[{"ext":["tar.gz"],"to":"a"}]}"#,
    ] {
        assert!(Rules::parse(bad.as_bytes()).is_err(), "{bad}");
    }
    assert!(Rules::parse(b"\xff\xfe").is_err());
}

#[test]
fn non_utf8_names_round_trip() {
    let f = fixture();
    let name = OsString::from_vec(b"caf\xe9.pdf".to_vec());
    fs::write(f.dir.join(&name), "x").unwrap();
    let before = tree(&f.dir);
    let plan =
        f.ex.broker()
            .plan(organise_plan(&f.dir, &rules()).unwrap())
            .unwrap();
    let r = f.ex.run_plan(&plan, &mut Yes).unwrap();
    assert!(r.failed.is_none(), "{:?}", r.failed);
    assert!(f.dir.join("Documents/Finance").join(&name).exists());
    let u = f.ex.undo_group(plan.group()).unwrap();
    assert!(u.error.is_none() && u.refused.is_empty(), "{u:?}");
    assert_eq!(tree(&f.dir), before);
}

#[test]
fn planning_and_declining_change_nothing_and_prompt_names_new_folders() {
    let f = fixture();
    write(&f.dir, "a.pdf", "a");
    write(&f.dir, "b.pdf", "b");
    let before = tree(&f.dir);
    let plan =
        f.ex.broker()
            .plan(organise_plan(&f.dir, &rules()).unwrap())
            .unwrap();
    let prompt = render_prompt(&plan);
    let outer = f.dir.join("Documents");
    let both = format!(
        "   creates folder: {}\n   creates folder: {}\n",
        outer.display(),
        outer.join("Finance").display()
    );
    assert!(prompt.contains(&both), "{prompt}");
    assert!(f.ex.run_plan(&plan, &mut No).is_err());
    assert_eq!(tree(&f.dir), before);
    assert!(f.ex.ledger().list().unwrap().is_empty());
}

#[test]
fn fifty_file_round_trip() {
    let f = fixture();
    // One destination already exists and must survive the undo.
    fs::create_dir(f.dir.join("Pictures")).unwrap();
    for i in 0..50 {
        let ext = ["pdf", "jpg", "png", "PDF", "txt"][i % 5];
        write(&f.dir, &format!("f{i:02}.{ext}"), &format!("body {i}"));
    }
    let before = tree(&f.dir);
    let plan =
        f.ex.broker()
            .plan(organise_plan(&f.dir, &rules()).unwrap())
            .unwrap();
    assert_eq!(tree(&f.dir), before);
    let r = f.ex.run_plan(&plan, &mut Yes).unwrap();
    assert!(r.failed.is_none(), "{:?}", r.failed);
    assert_eq!(r.done.len(), 40);
    assert_ne!(tree(&f.dir), before);
    let u = f.ex.undo_group(plan.group()).unwrap();
    assert!(u.error.is_none(), "{u:?}");
    assert!(u.refused.is_empty(), "{u:?}");
    assert_eq!(u.undone.len(), 40);
    assert_eq!(tree(&f.dir), before);
}

#[test]
fn mid_batch_failure_keeps_completed_undoable() {
    let f = fixture();
    write(&f.dir, "a.pdf", "a");
    write(&f.dir, "b.jpg", "b");
    write(&f.dir, "c.pdf", "c");
    let locked = f.dir.join("Pictures");
    fs::create_dir(&locked).unwrap();
    fs::set_permissions(&locked, fs::Permissions::from_mode(0o555)).unwrap();
    let before = tree(&f.dir);
    let plan =
        f.ex.broker()
            .plan(organise_plan(&f.dir, &rules()).unwrap())
            .unwrap();
    let r = f.ex.run_plan(&plan, &mut Yes).unwrap();
    assert_eq!(r.done.len(), 1);
    assert_eq!(r.failed.as_ref().unwrap().0, 1, "{:?}", r.failed);
    // Stopped: the third step never ran, and nothing was retried.
    assert!(f.dir.join("c.pdf").exists() && f.dir.join("b.jpg").exists());
    assert_eq!(f.ex.ledger().list().unwrap().len(), 2);
    let u = f.ex.undo_group(plan.group()).unwrap();
    assert!(u.error.is_none() && u.refused.is_empty(), "{u:?}");
    assert_eq!(u.undone, r.done);
    assert_eq!(tree(&f.dir), before);
}

#[test]
fn failed_move_removes_the_folders_it_made() {
    let f = fixture();
    write(&f.dir, "a.pdf", "a");
    // A source that cannot be renamed, after planning: its directory is read-only,
    // while the destination parents are still creatable.
    write(&f.dir, "locked/a", "a");
    let locked = f.dir.join("locked");
    fs::set_permissions(&locked, fs::Permissions::from_mode(0o555)).unwrap();
    let other =
        f.ex.broker()
            .plan(vec![ToolCall::FilesMove {
                from: locked.join("a"),
                to: f.dir.join("new/er/a"),
            }])
            .unwrap();
    let before = tree(&f.dir);
    let r = f.ex.run_plan(&other, &mut Yes).unwrap();
    assert!(r.failed.is_some());
    assert_eq!(tree(&f.dir), before);
    fs::set_permissions(&locked, fs::Permissions::from_mode(0o755)).unwrap();
}

#[test]
fn undo_after_editing_one_file_refuses_only_that_step() {
    let f = fixture();
    for n in ["a.pdf", "b.pdf", "c.pdf"] {
        write(&f.dir, n, n);
    }
    let plan =
        f.ex.broker()
            .plan(organise_plan(&f.dir, &rules()).unwrap())
            .unwrap();
    let r = f.ex.run_plan(&plan, &mut Yes).unwrap();
    let new = f.dir.join("Documents/Finance");
    fs::write(new.join("b.pdf"), "edited").unwrap();
    let u = f.ex.undo_group(plan.group()).unwrap();
    assert!(u.error.is_none(), "{u:?}");
    assert_eq!(u.undone, vec![r.done[2], r.done[0]]);
    assert_eq!(u.refused.len(), 1);
    assert_eq!(u.refused[0].0, r.done[1]);
    assert!(f.dir.join("a.pdf").exists() && f.dir.join("c.pdf").exists());
    // The edited file, and so its folder, stays.
    assert_eq!(fs::read(new.join("b.pdf")).unwrap(), b"edited");
}

#[test]
fn undo_never_removes_a_grant_root_whatever_the_ledger_says() {
    let t = tempfile::tempdir().unwrap();
    let root = t.path().canonicalize().unwrap();
    let (src, dst) = (root.join("src"), root.join("dst"));
    fs::create_dir(&src).unwrap();
    fs::create_dir(&dst).unwrap();
    let gf = root.join("grants.toml");
    fs::write(
        &gf,
        format!(
            "[grants]\nmodify = [{:?}, {:?}]\n",
            src.to_str().unwrap(),
            dst.to_str().unwrap()
        ),
    )
    .unwrap();
    let db = root.join("ledger.db");
    let g = Grants::load(&gf).unwrap();
    let ex = Executor::new(Broker::new(g), Ledger::open(&db).unwrap());
    write(&src, "a", "a");
    let plan = ex
        .broker()
        .plan(vec![ToolCall::FilesMove {
            from: src.join("a"),
            to: dst.join("new/a"),
        }])
        .unwrap();
    let id = ex.run_plan(&plan, &mut Yes).unwrap().done[0];
    rusqlite::Connection::open(&db)
        .unwrap()
        .execute_batch(r#"UPDATE entries SET "after" = json_set("after", '$.created', 99)"#)
        .unwrap();
    let u = ex.undo(id).unwrap();
    assert_eq!(u.undone, vec![id], "{u:?}");
    assert!(!dst.join("new").exists());
    assert!(dst.is_dir(), "grant root was removed");
}

#[test]
fn symlink_planted_in_a_missing_folder_after_approval_is_refused() {
    let f = fixture();
    write(&f.dir, "a.pdf", "a");
    fs::create_dir(f.dir.join("elsewhere")).unwrap();
    let plan =
        f.ex.broker()
            .plan(organise_plan(&f.dir, &rules()).unwrap())
            .unwrap();
    let token = f.ex.broker().approve(&plan, &mut Yes).unwrap().remove(0);
    std::os::unix::fs::symlink(f.dir.join("elsewhere"), f.dir.join("Documents")).unwrap();
    assert!(matches!(f.ex.run(token), Err(ExecError::PathsChanged)));
    assert!(f.dir.join("a.pdf").exists());
    assert!(tree(&f.dir.join("elsewhere")).is_empty());
}
