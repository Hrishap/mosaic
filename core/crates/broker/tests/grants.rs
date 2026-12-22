use mosaic_broker::grants::{Denied, Grants};
use mosaic_contracts::Class;
use std::ffi::OsString;
use std::fs;
use std::os::unix::ffi::OsStringExt;
use std::os::unix::fs::symlink;
use std::path::{Path, PathBuf};
use tempfile::TempDir;

fn grants_for(toml: &str, dir: &Path) -> Grants {
    let f = dir.join("grants.toml");
    fs::write(&f, toml).unwrap();
    Grants::load(&f).unwrap()
}

/// (tempdir, canonical root, grants allowing modify in root)
fn setup() -> (TempDir, PathBuf, Grants) {
    let t = tempfile::tempdir().unwrap();
    let root = t.path().join("root");
    fs::create_dir(&root).unwrap();
    let root = root.canonicalize().unwrap();
    let g = grants_for(
        &format!("[grants]\nmodify = [{:?}]\n", root.to_str().unwrap()),
        t.path(),
    );
    (t, root, g)
}

#[test]
fn missing_file_denies_everything() {
    let t = tempfile::tempdir().unwrap();
    let g = Grants::load(&t.path().join("nope.toml")).unwrap();
    assert!(g.check(Class::Read, t.path()).is_err());
    assert!(g.check(Class::Modify, t.path()).is_err());
}

#[test]
fn allows_inside_root() {
    let (_t, root, g) = setup();
    fs::write(root.join("a.txt"), "x").unwrap();
    assert_eq!(
        g.check(Class::Modify, &root.join("a.txt")).unwrap(),
        root.join("a.txt")
    );
    // not-yet-existing destination
    assert_eq!(
        g.check(Class::Modify, &root.join("new.txt")).unwrap(),
        root.join("new.txt")
    );
}

#[test]
fn denies_outside_root() {
    let (t, _root, g) = setup();
    let other = t.path().join("other.txt");
    fs::write(&other, "x").unwrap();
    assert!(matches!(
        g.check(Class::Modify, &other),
        Err(Denied::OutsideGrants(_))
    ));
}

#[test]
fn denies_prefix_sibling() {
    let (_t, root, g) = setup();
    let sib = PathBuf::from(format!("{}bc", root.display()));
    fs::create_dir(&sib).unwrap();
    fs::write(sib.join("f"), "x").unwrap();
    assert!(matches!(
        g.check(Class::Modify, &sib.join("f")),
        Err(Denied::OutsideGrants(_))
    ));
}

#[test]
fn denies_dotdot_escape() {
    let (t, root, g) = setup();
    fs::write(t.path().join("secret"), "x").unwrap();
    assert!(g.check(Class::Modify, &root.join("../secret")).is_err());
    // not-yet-existing leaf under a dotdot parent
    assert!(g.check(Class::Modify, &root.join("../new")).is_err());
    assert!(g.check(Class::Modify, &root.join("..")).is_err());
}

#[test]
fn denies_symlink_escape() {
    let (t, root, g) = setup();
    let out = t.path().join("outside");
    fs::create_dir(&out).unwrap();
    fs::write(out.join("f"), "x").unwrap();
    symlink(&out, root.join("dirlink")).unwrap();
    symlink(out.join("f"), root.join("filelink")).unwrap();
    assert!(g.check(Class::Modify, &root.join("dirlink/f")).is_err());
    assert!(g.check(Class::Modify, &root.join("dirlink/new")).is_err());
    assert!(g.check(Class::Modify, &root.join("filelink")).is_err());
}

#[test]
fn denies_dangling_symlink() {
    let (t, root, g) = setup();
    symlink(t.path().join("gone"), root.join("dangle")).unwrap();
    assert!(g.check(Class::Modify, &root.join("dangle")).is_err());
}

#[test]
fn symlinked_root_works() {
    let t = tempfile::tempdir().unwrap();
    let real = t.path().join("real");
    fs::create_dir(&real).unwrap();
    fs::write(real.join("f"), "x").unwrap();
    let link = t.path().join("link");
    symlink(&real, &link).unwrap();
    let g = grants_for(
        &format!("[grants]\nread = [{:?}]\n", link.to_str().unwrap()),
        t.path(),
    );
    assert!(g.check(Class::Read, &link.join("f")).is_ok());
}

#[test]
fn denies_symlink_swapped_after_check_when_rechecked() {
    let (t, root, g) = setup();
    let f = root.join("a.txt");
    fs::write(&f, "x").unwrap();
    assert!(g.check(Class::Modify, &f).is_ok());
    let out = t.path().join("outside.txt");
    fs::write(&out, "y").unwrap();
    fs::remove_file(&f).unwrap();
    symlink(&out, &f).unwrap();
    assert!(g.check(Class::Modify, &f).is_err());
}

#[test]
fn denies_protected_file_inside_grant() {
    let (_t, root, mut g) = setup();
    let db = root.join("ledger.db");
    fs::write(&db, "x").unwrap();
    g.protect(db.clone());
    assert!(matches!(
        g.check(Class::Modify, &db),
        Err(Denied::Protected(_))
    ));
    // protected path that does not exist yet
    g.protect(root.join("future.toml"));
    assert!(matches!(
        g.check(Class::Modify, &root.join("future.toml")),
        Err(Denied::Protected(_))
    ));
}

#[test]
fn protected_denied_through_symlink_alias() {
    let (_t, root, mut g) = setup();
    let db = root.join("ledger.db");
    fs::write(&db, "x").unwrap();
    g.protect(db.clone());
    fs::create_dir(root.join("sub")).unwrap();
    symlink(&db, root.join("sub/alias")).unwrap();
    assert!(g.check(Class::Modify, &root.join("sub/alias")).is_err());
    assert!(matches!(
        g.check(Class::Modify, &root.join("sub/../ledger.db")),
        Err(Denied::Protected(_))
    ));
}

#[test]
fn class_scoped_grant() {
    let (_t, root, g) = setup();
    let f = root.join("a.txt");
    fs::write(&f, "x").unwrap();
    assert!(g.check(Class::Modify, &f).is_ok());
    assert!(g.check(Class::Destructive, &f).is_err());
    assert!(g.check(Class::Read, &f).is_err());
}

#[test]
fn denies_empty_path() {
    let (_t, _r, g) = setup();
    assert!(matches!(
        g.check(Class::Modify, Path::new("")),
        Err(Denied::Empty)
    ));
}

#[test]
fn denies_relative_path() {
    let (_t, _r, g) = setup();
    assert!(matches!(
        g.check(Class::Modify, Path::new("a/b")),
        Err(Denied::NotAbsolute(_))
    ));
}

#[test]
fn denies_nul_in_path() {
    let (_t, root, g) = setup();
    let mut b = root.as_os_str().to_owned().into_vec();
    b.extend_from_slice(b"/a\0b");
    let p = PathBuf::from(OsString::from_vec(b));
    assert!(matches!(
        g.check(Class::Modify, &p),
        Err(Denied::ContainsNul)
    ));
}

#[test]
fn load_rejects_bad_files() {
    let t = tempfile::tempdir().unwrap();
    let load = |s: &str| {
        let f = t.path().join("g.toml");
        fs::write(&f, s).unwrap();
        Grants::load(&f)
    };
    assert!(load("[grants]\nread = [\"relative/dir\"]\n").is_err());
    assert!(load("[grants]\nbogus = [\"/tmp\"]\n").is_err());
    assert!(load("[nope]\n").is_err());
    assert!(load("this is not toml = = =").is_err());
    assert!(load("[grants]\nread = \"/tmp\"\n").is_err());
    assert!(load("[grants]\nread = [\"/tmp\"]\n").is_ok());
}

#[test]
fn unresolvable_protected_path_fails_closed() {
    let (_t, root, mut g) = setup();
    fs::write(root.join("a.txt"), "x").unwrap();
    g.protect(root.join("no_such_dir/ledger.db"));
    assert!(matches!(
        g.check(Class::Modify, &root.join("a.txt")),
        Err(Denied::ProtectedUnresolvable(_))
    ));
}

#[test]
fn load_protects_its_own_file() {
    let (t, root, _g) = setup();
    let f = t.path().join("grants.toml");
    // grants file placed inside its own grant
    let toml = format!("[grants]\nmodify = [{:?}]\n", t.path().to_str().unwrap());
    fs::write(&f, toml).unwrap();
    let g = Grants::load(&f).unwrap();
    assert!(matches!(
        g.check(Class::Modify, &f),
        Err(Denied::Protected(_))
    ));
    assert!(g.check(Class::Modify, &root.join("ok.txt")).is_ok());
}

#[test]
fn protected_symlink_path_cannot_be_moved_by_link_name() {
    let (_t, root, mut g) = setup();
    fs::create_dir(root.join("data")).unwrap();
    fs::write(root.join("data/ledger.db"), "x").unwrap();
    symlink(root.join("data/ledger.db"), root.join("ledger.db")).unwrap();
    g.protect(root.join("ledger.db"));
    assert!(matches!(
        g.check_nofollow(Class::Modify, &root.join("ledger.db")),
        Err(Denied::Protected(_))
    ));
}

#[test]
fn protected_symlink_target_still_denied() {
    let (_t, root, mut g) = setup();
    fs::create_dir(root.join("data")).unwrap();
    fs::write(root.join("data/ledger.db"), "x").unwrap();
    symlink(root.join("data/ledger.db"), root.join("ledger.db")).unwrap();
    g.protect(root.join("ledger.db"));
    assert!(matches!(
        g.check_nofollow(Class::Modify, &root.join("data/ledger.db")),
        Err(Denied::Protected(_))
    ));
    assert!(matches!(
        g.check(Class::Modify, &root.join("ledger.db")),
        Err(Denied::Protected(_))
    ));
}

#[test]
fn protected_grants_file_symlink_cannot_be_replaced() {
    let (t, root, _g) = setup();
    let real = root.join("real.toml");
    let toml = format!("[grants]\nmodify = [{:?}]\n", root.to_str().unwrap());
    fs::write(&real, toml).unwrap();
    let link = t.path().join("link.toml");
    symlink(&real, &link).unwrap();
    // load through the link, then grant the link's own directory too
    let g = Grants::load(&link).unwrap();
    assert!(matches!(
        g.check_nofollow(Class::Modify, &real),
        Err(Denied::Protected(_))
    ));
    let g2 = {
        let l2 = root.join("cfg.toml");
        symlink(&real, &l2).unwrap();
        Grants::load(&l2).unwrap()
    };
    assert!(matches!(
        g2.check_nofollow(Class::Modify, &root.join("cfg.toml")),
        Err(Denied::Protected(_))
    ));
}

#[test]
fn new_destination_allows_missing_folders_but_no_escape() {
    let (t, root, g) = setup();
    let new = |p: PathBuf| g.check_new(Class::Modify, &p);
    assert_eq!(new(root.join("a/b/f")).unwrap(), root.join("a/b/f"));
    assert!(new(root.join("a/../../f")).is_err());
    assert!(new(root.join("a/b/../../../f")).is_err());
    assert!(new(t.path().join("elsewhere/f")).is_err());
    symlink(t.path(), root.join("out")).unwrap();
    assert!(new(root.join("out/a/f")).is_err());
    symlink(root.join("gone"), root.join("dangling")).unwrap();
    assert!(new(root.join("dangling/a/f")).is_err());
}

#[test]
fn new_destination_beneath_a_protected_path_is_denied() {
    let (_t, root, mut g) = setup();
    g.protect(root.join("ledger.db"));
    for p in ["ledger.db/x", "ledger.db/x/f"] {
        let r = g.check_new(Class::Modify, &root.join(p));
        assert!(matches!(r, Err(Denied::Protected(_))), "{p}: {r:?}");
    }
    assert!(g
        .check_new(Class::Modify, &root.join("ledger.dbx/f"))
        .is_ok());
}

#[test]
fn symlinks_leading_to_a_protected_file_cannot_be_moved() {
    let t = tempfile::tempdir().unwrap();
    let root = t.path().canonicalize().unwrap();
    std::fs::create_dir(root.join("real")).unwrap();
    // cfg -> hop -> real, and the protected path goes through cfg.
    std::os::unix::fs::symlink("real", root.join("hop")).unwrap();
    std::os::unix::fs::symlink(root.join("hop"), root.join("cfg")).unwrap();
    let gf = root.join("g.toml");
    std::fs::write(&gf, format!("[grants]\nmodify = [{:?}]\n", root)).unwrap();
    let mut g = Grants::load(&gf).unwrap();
    g.protect(root.join("cfg/ledger.db"));
    for link in ["cfg", "hop"] {
        let r = g.check_nofollow(Class::Modify, &root.join(link));
        assert!(matches!(r, Err(Denied::Protected(_))), "{link}: {r:?}");
    }
    // Only the links themselves: neighbours and the folder they lead to stay usable.
    assert!(g
        .check_new(Class::Modify, &root.join("real/other.txt"))
        .is_ok());
}
