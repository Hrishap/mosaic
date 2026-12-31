use mosaic_workspace::*;
use std::ffi::OsString;
use std::os::unix::ffi::OsStringExt;

fn snap() -> Snapshot {
    let odd = OsString::from_vec(vec![b'/', 0xff]);
    Snapshot {
        version: 1,
        project: odd.clone(),
        worktrees: vec![
            Worktree {
                path: odd.clone(),
                state: Some(State {
                    head: Head::Branch(odd.clone()),
                    commit: "abc".into(),
                    files: vec![DirtyFile {
                        path: odd.clone(),
                        status: "??".into(),
                        sha256: None,
                    }],
                    hidden: true,
                    programs: vec![Program {
                        name: odd.clone(),
                        folder: odd.clone(),
                    }],
                }),
            },
            Worktree {
                path: odd,
                state: None,
            },
        ],
    }
}

#[test]
fn round_trips_non_utf8_and_numbers_ids() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(&dir.path().join("db")).unwrap();
    let snap = snap();
    let a = store.save("one", 10, &snap).unwrap();
    let b = store.save("one", 11, &snap).unwrap();
    assert_eq!(
        (a.to_string(), b.to_string()),
        ("S-0001".into(), "S-0002".into())
    );
    assert_eq!("S-0002".parse::<SnapId>().unwrap(), b);
    assert_eq!(store.get(a).unwrap().unwrap().snapshot, snap);
    let all = store.list().unwrap();
    assert_eq!(all.len(), 2);
    assert_eq!(
        (all[1].id, all[1].name.as_str(), all[1].time),
        (b, "one", 11)
    );
    assert!("S-x".parse::<SnapId>().is_err());
}

#[test]
fn unknown_version_is_an_error() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(&dir.path().join("db")).unwrap();
    let mut s = snap();
    s.version = 2;
    let id = store.save("one", 10, &s).unwrap();
    match store.get(id) {
        Err(Error::Row(at, why)) => assert!(at == id && matches!(*why, Error::Version(2))),
        other => panic!("{other:?}"),
    }
    let all = store.list().unwrap_err().to_string();
    assert!(all.starts_with("snapshot S-0001:"), "{all}");
}

#[test]
fn the_file_is_readable_only_by_its_owner() {
    use std::os::unix::fs::PermissionsExt;
    let dir = tempfile::tempdir().unwrap();
    let db = dir.path().join("db");
    let mode = || std::fs::metadata(&db).unwrap().permissions().mode() & 0o777;
    drop(Store::open(&db).unwrap());
    assert_eq!(mode(), 0o600);
    std::fs::set_permissions(&db, std::fs::Permissions::from_mode(0o644)).unwrap();
    drop(Store::open(&db).unwrap());
    assert_eq!(mode(), 0o600);
}

#[test]
fn erased_text_is_not_left_in_the_file() {
    let dir = tempfile::tempdir().unwrap();
    let db = dir.path().join("db");
    let ledger = mosaic_ledger::Ledger::open(&db).unwrap();
    let call = mosaic_contracts::ToolCall::FilesMove {
        from: "/kept_marker".into(),
        to: "/b".into(),
    };
    ledger
        .begin(mosaic_contracts::GroupId::new(1), &call)
        .unwrap();
    let store = Store::open(&db).unwrap();
    store.save("erased_marker", 10, &snap()).unwrap();
    store.erase().unwrap();
    assert!(store.list().unwrap().is_empty());
    let mut bytes = Vec::new();
    for name in ["db", "db-wal", "db-shm", "db-journal"] {
        bytes.extend(std::fs::read(dir.path().join(name)).unwrap_or_default());
    }
    assert!(!String::from_utf8_lossy(&bytes).contains("erased_marker"));
    assert_eq!(ledger.list().unwrap().len(), 1);
}

#[test]
fn numbers_are_not_reused() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(&dir.path().join("db")).unwrap();
    store.save("one", 10, &snap()).unwrap();
    store.erase().unwrap();
    let id = store.save("two", 11, &snap()).unwrap();
    assert_eq!(id.to_string(), "S-0002");
}
