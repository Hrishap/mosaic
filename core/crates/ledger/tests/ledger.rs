use mosaic_contracts::{parse, Class, GroupId, ToolCall};
use mosaic_ledger::{EntryId, Ledger, Outcome, Status};
use serde_json::json;
use std::ffi::OsString;
use std::os::unix::ffi::OsStringExt;
use std::path::PathBuf;

fn mv(a: &str, b: &str) -> ToolCall {
    ToolCall::FilesMove {
        from: a.into(),
        to: b.into(),
    }
}

fn done() -> Outcome {
    Outcome {
        status: Status::Done,
        before: json!({"at": "/a"}),
        after: json!({"at": "/b"}),
        can_undo: true,
        why_not: None,
    }
}

fn open() -> (tempfile::TempDir, Ledger) {
    let dir = tempfile::tempdir().unwrap();
    let l = Ledger::open(&dir.path().join("l.db")).unwrap();
    (dir, l)
}

#[test]
fn begin_writes_intent_before_finish() {
    let (_d, l) = open();
    let id = l.begin(GroupId::new(1), &mv("/a", "/b")).unwrap();
    let e = &l.list().unwrap()[0];
    assert_eq!(e.id, id);
    assert_eq!(e.status, Status::Intent);
    assert_eq!(e.tool, "files.move");
    assert_eq!(e.class, Class::Modify);
    assert_eq!(e.group_id, GroupId::new(1));
    assert!(!e.undone && !e.can_undo);
}

#[test]
fn finish_records_outcome() {
    let (_d, l) = open();
    let id = l.begin(GroupId::new(1), &mv("/a", "/b")).unwrap();
    l.finish(id, done()).unwrap();
    let e = &l.list().unwrap()[0];
    assert_eq!(e.status, Status::Done);
    assert_eq!(e.before, json!({"at": "/a"}));
    assert_eq!(e.after, json!({"at": "/b"}));
    assert!(e.can_undo);
    // a finished entry is never overwritten
    assert!(l.finish(id, done()).is_err());
}

#[test]
fn ids_are_sequential_ah_format() {
    let (_d, l) = open();
    let a = l.begin(GroupId::new(1), &mv("/a", "/b")).unwrap();
    let b = l.begin(GroupId::new(1), &mv("/b", "/c")).unwrap();
    assert_eq!(a.to_string(), "AH-0001");
    assert_eq!(b.to_string(), "AH-0002");
    assert_eq!("AH-0002".parse::<EntryId>().unwrap(), b);
    assert!("X-1".parse::<EntryId>().is_err());
    assert_eq!(EntryId::new(12345).to_string(), "AH-12345");
    assert_eq!(l.entries_in_group(GroupId::new(2)).unwrap().len(), 0);
    assert_eq!(l.entries_in_group(GroupId::new(1)).unwrap().len(), 2);
}

#[test]
fn interrupted_rows_found_on_reopen() {
    let dir = tempfile::tempdir().unwrap();
    let p = dir.path().join("l.db");
    let id = {
        let l = Ledger::open(&p).unwrap();
        l.begin(GroupId::new(1), &mv("/a", "/b")).unwrap()
    };
    let l = Ledger::open(&p).unwrap();
    let r = l.recover_interrupted().unwrap();
    assert_eq!(r.len(), 1);
    assert_eq!(r[0].id, id);
    assert_eq!(r[0].status, Status::Interrupted);
    assert!(l.recover_interrupted().unwrap().is_empty());
}

#[test]
fn mark_undone_sets_flag() {
    let (_d, l) = open();
    let id = l.begin(GroupId::new(1), &mv("/a", "/b")).unwrap();
    l.finish(id, done()).unwrap();
    l.mark_undone(id).unwrap();
    assert!(l.list().unwrap()[0].undone);
    assert!(l.mark_undone(id).is_err());
    let id2 = l.begin(GroupId::new(1), &mv("/c", "/d")).unwrap();
    let mut o = done();
    o.can_undo = false;
    o.why_not = Some("gone".into());
    l.finish(id2, o).unwrap();
    assert!(l.mark_undone(id2).is_err());
    assert_eq!(l.list().unwrap()[1].why_not.as_deref(), Some("gone"));
}

#[test]
fn only_an_interrupted_tool_install_is_marked_undone_without_an_outcome() {
    let (_d, l) = open();
    let tool = ToolCall::ToolInstall {
        dir: "/a".into(),
        tool: "go".into(),
        version: "1.0.0".into(),
    };
    let running = l.begin(GroupId::new(1), &tool).unwrap();
    assert!(l.mark_undone(running).is_err());
    let moved = l.begin(GroupId::new(1), &mv("/a", "/b")).unwrap();
    l.recover_interrupted().unwrap();
    assert!(l.mark_undone(moved).is_err());
    let failed = l.begin(GroupId::new(1), &tool).unwrap();
    let mut o = done();
    o.status = Status::Failed;
    o.can_undo = false;
    l.finish(failed, o).unwrap();
    assert!(l.mark_undone(failed).is_err());
    l.mark_undone(running).unwrap();
    assert!(l.mark_undone(running).is_err());
}

#[test]
fn survives_non_utf8_args() {
    let (_d, l) = open();
    let bad = PathBuf::from(OsString::from_vec(vec![b'/', b'a', 0xff, 0xfe]));
    let call = ToolCall::FilesMove {
        from: bad,
        to: "/ok".into(),
    };
    l.begin(GroupId::new(1), &call).unwrap();
    let e = &l.list().unwrap()[0];
    assert_eq!(parse(&e.args).unwrap(), call);
}

#[test]
fn the_file_is_readable_only_by_its_owner() {
    use std::os::unix::fs::PermissionsExt;
    let dir = tempfile::tempdir().unwrap();
    let db = dir.path().join("l.db");
    let mode = |name: &str| {
        let meta = std::fs::metadata(dir.path().join(name)).unwrap();
        meta.permissions().mode() & 0o777
    };
    let l = Ledger::open(&db).unwrap();
    l.begin(GroupId::new(1), &mv("/a", "/b")).unwrap();
    for name in ["l.db", "l.db-wal", "l.db-shm"] {
        assert_eq!(mode(name), 0o600, "{name}");
    }
    // Files left by an earlier version, opened while another has them open.
    for name in ["l.db", "l.db-wal", "l.db-shm"] {
        let open = std::fs::Permissions::from_mode(0o644);
        std::fs::set_permissions(dir.path().join(name), open).unwrap();
    }
    let _again = Ledger::open(&db).unwrap();
    for name in ["l.db", "l.db-wal", "l.db-shm"] {
        assert_eq!(mode(name), 0o600, "{name}");
    }
}

#[test]
fn only_a_file_and_its_own_sidecars_lose_rights() {
    use std::os::unix::fs::{symlink, PermissionsExt};
    let dir = tempfile::tempdir().unwrap();
    let mode = |name: &str| {
        let meta = std::fs::metadata(dir.path().join(name)).unwrap();
        meta.permissions().mode() & 0o777
    };
    let set = |name: &str, mode: u32| {
        let p = std::fs::Permissions::from_mode(mode);
        std::fs::set_permissions(dir.path().join(name), p).unwrap();
    };
    std::fs::create_dir(dir.path().join("folder")).unwrap();
    set("folder", 0o755);
    mosaic_contracts::owner_only(&dir.path().join("folder")).unwrap();
    assert_eq!(mode("folder"), 0o755);
    std::fs::write(dir.path().join("other"), "x").unwrap();
    set("other", 0o644);
    symlink("other", dir.path().join("l.db-wal")).unwrap();
    mosaic_contracts::owner_only(&dir.path().join("l.db")).unwrap();
    assert_eq!((mode("l.db"), mode("other")), (0o600, 0o644));
}

/// The bytes of the database and every sidecar.
fn bytes_of(db: &std::path::Path) -> String {
    let mut all = String::new();
    for suffix in ["", "-wal", "-shm", "-journal"] {
        let mut name = db.as_os_str().to_owned();
        name.push(suffix);
        all += &String::from_utf8_lossy(&std::fs::read(name).unwrap_or_default());
    }
    all
}

#[test]
fn erased_text_is_not_left_in_the_file() {
    let (dir, l) = open();
    let db = dir.path().join("l.db");
    let other = rusqlite::Connection::open(&db).unwrap();
    other
        .execute_batch("CREATE TABLE other (v TEXT); INSERT INTO other VALUES ('kept_marker');")
        .unwrap();
    for _ in 0..200 {
        l.begin(GroupId::new(1), &mv("/erased_marker", "/b"))
            .unwrap();
    }
    assert!(bytes_of(&db).contains("erased_marker"));
    l.erase().unwrap();
    assert!(l.list().unwrap().is_empty());
    assert!(!bytes_of(&db).contains("erased_marker"));
    let kept: String = other
        .query_row("SELECT v FROM other", [], |r| r.get(0))
        .unwrap();
    assert_eq!(kept, "kept_marker");
}

#[test]
fn numbers_are_not_reused() {
    let (dir, l) = open();
    l.begin(GroupId::new(1), &mv("/a", "/b")).unwrap();
    l.erase().unwrap();
    drop(l);
    let l = Ledger::open(&dir.path().join("l.db")).unwrap();
    let id = l.begin(GroupId::new(1), &mv("/a", "/b")).unwrap();
    assert_eq!(id, EntryId::new(2));
}

#[test]
fn an_erase_that_cannot_empty_the_side_file_says_so() {
    let (dir, l) = open();
    l.begin(GroupId::new(1), &mv("/a", "/b")).unwrap();
    let reader = rusqlite::Connection::open(dir.path().join("l.db")).unwrap();
    reader
        .execute_batch("BEGIN; SELECT count(*) FROM entries;")
        .unwrap();
    assert!(l.erase().is_err());
}

#[test]
fn erased_tools_leave_nothing_to_undo() {
    let (_d, l) = open();
    let install = ToolCall::ToolInstall {
        dir: "/p".into(),
        tool: "go".into(),
        version: "1".into(),
    };
    let finished = l.begin(GroupId::new(1), &install).unwrap();
    l.finish(finished, done()).unwrap();
    let cut_short = l.begin(GroupId::new(1), &install).unwrap();
    let failed = l.begin(GroupId::new(1), &install).unwrap();
    let outcome = Outcome {
        status: Status::Failed,
        can_undo: false,
        ..done()
    };
    l.finish(failed, outcome).unwrap();
    let moved = l.begin(GroupId::new(1), &mv("/a", "/b")).unwrap();
    l.finish(moved, done()).unwrap();
    l.recover_interrupted().unwrap();
    l.tools_erased().unwrap();
    let undone: Vec<_> = l
        .list()
        .unwrap()
        .into_iter()
        .filter(|e| e.undone)
        .map(|e| e.id)
        .collect();
    assert_eq!(undone, [finished, cut_short]);
}
