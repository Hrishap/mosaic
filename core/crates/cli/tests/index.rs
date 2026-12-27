mod common;
#[path = "../../planner/tests/common/mod.rs"]
mod sample;

use common::on_terminal;
use std::ffi::{OsStr, OsString};
use std::fs;
use std::os::unix::ffi::OsStringExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Output};
use tempfile::TempDir;

struct Fx {
    _t: TempDir,
    home: PathBuf,
    docs: PathBuf,
}

/// A temp HOME with `docs/rent.txt` and a read grant over all of HOME.
fn fixture() -> Fx {
    let t = tempfile::tempdir().unwrap();
    let home = t.path().canonicalize().unwrap();
    let docs = home.join("docs");
    fs::create_dir(&docs).unwrap();
    fs::write(docs.join("rent.txt"), "hello\nrent is due\n").unwrap();
    let conf = home.join(".config/mosaic");
    fs::create_dir_all(&conf).unwrap();
    let text = format!("[grants]\nread = [{:?}]\n", home.to_str().unwrap());
    fs::write(conf.join("grants.toml"), text).unwrap();
    Fx { _t: t, home, docs }
}

fn run(f: &Fx, args: &[&OsStr]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_mosaic"))
        .args(args)
        .env("HOME", &f.home)
        .current_dir(&f.home)
        .output()
        .unwrap()
}

fn mosaic(f: &Fx, args: &[&str]) -> Output {
    run(f, &args.iter().map(OsStr::new).collect::<Vec<_>>())
}

fn out(o: &Output) -> String {
    String::from_utf8_lossy(&o.stdout).into_owned()
}

fn err(o: &Output) -> String {
    String::from_utf8_lossy(&o.stderr).into_owned()
}

/// Runs, expects success and returns stdout.
fn ok(f: &Fx, args: &[&str]) -> String {
    let o = mosaic(f, args);
    assert_eq!(o.status.code(), Some(0), "{args:?}: {}", err(&o));
    out(&o)
}

fn db(f: &Fx) -> PathBuf {
    f.home.join(".local/share/mosaic/index.db")
}

fn show(p: &Path) -> &str {
    p.to_str().unwrap()
}

#[test]
fn with_nothing_indexed_no_database_is_made() {
    let f = fixture();
    for args in [
        &["index"][..],
        &["search", "rent"],
        &["index", "rebuild"],
        &["index", "delete"],
    ] {
        assert_eq!(ok(&f, args), "no folder is indexed\n", "{args:?}");
    }
    let o = mosaic(&f, &["index", "remove", "docs"]);
    assert_eq!(o.status.code(), Some(1));
    let o = mosaic(&f, &["index", "include", "docs"]);
    assert_eq!(o.status.code(), Some(1));
    assert!(!f.home.join(".local").exists());
}

#[test]
fn add_then_search_sees_later_changes_and_no_secret() {
    let f = fixture();
    fs::write(f.docs.join(".env"), "rent SECRET\n").unwrap();
    let docs = show(&f.docs);
    assert_eq!(
        ok(&f, &["index", "add", "docs"]),
        format!(
            "{docs}: up to date, 1 file(s), 0 skipped\nUndo with: mosaic index remove '{docs}'\n"
        )
    );
    assert_eq!(
        ok(&f, &["search", "rent"]),
        format!("{docs}/rent.txt:2: rent is due\n")
    );
    fs::write(f.docs.join("rent.txt"), "the rent is paid\n").unwrap();
    assert_eq!(
        ok(&f, &["search", "rent", "paid"]),
        format!("{docs}/rent.txt:1: the rent is paid\n")
    );
    assert_eq!(ok(&f, &["search", "due"]), "no matches\n");
    assert_eq!(ok(&f, &["search", "secret"]), "no matches\n");
    assert_eq!(
        ok(&f, &["index"]),
        format!("{docs}: up to date, 1 file(s), 0 skipped\n")
    );
    assert_eq!(
        ok(&f, &["index", "rebuild"]),
        format!("{docs}: up to date, 1 file(s), 0 skipped\n")
    );
}

#[test]
fn a_cut_result_says_so() {
    let f = fixture();
    fs::write(f.docs.join("many.txt"), "x\n".repeat(4)).unwrap();
    ok(&f, &["index", "add", "docs"]);
    assert!(ok(&f, &["search", "x"]).ends_with("more results not shown\n"));
}

#[test]
fn a_search_says_how_many_files_it_could_not_search() {
    let f = fixture();
    fs::write(f.docs.join("bin"), [0u8]).unwrap();
    ok(&f, &["index", "add", "docs"]);
    let o = mosaic(&f, &["search", "absent"]);
    assert_eq!(o.status.code(), Some(0));
    assert_eq!(out(&o), "no matches\n");
    assert_eq!(
        err(&o),
        "mosaic: 1 file(s) not searched (too large, not text or unreadable)\n"
    );
}

#[test]
fn excluding_what_is_not_there_says_so() {
    let f = fixture();
    let docs = show(&f.docs);
    let o = ok(&f, &["index", "exclude", "docs/typo"]);
    assert!(
        o.starts_with(&format!("excluded: {docs}/typo (nothing is there now)\n")),
        "{o}"
    );
}

#[test]
fn a_folder_that_is_not_up_to_date_is_reported() {
    let f = fixture();
    ok(&f, &["index", "add", "docs"]);
    fs::remove_dir_all(&f.docs).unwrap();
    let o = mosaic(&f, &["search", "rent"]);
    assert_eq!(o.status.code(), Some(0));
    assert_eq!(out(&o), "no matches\n");
    assert_eq!(err(&o), format!("mosaic: {}: unavailable\n", show(&f.docs)));
}

#[test]
fn names_and_lines_cannot_forge_output() {
    let f = fixture();
    let name = OsString::from_vec(b"a\nb\xff.txt".to_vec());
    fs::write(f.docs.join(name), "zebra\x1b[2J\n").unwrap();
    ok(&f, &["index", "add", "docs"]);
    assert_eq!(
        ok(&f, &["search", "zebra"]),
        format!("{}/a\\x0ab\\xff.txt:1: zebra\\x1b[2J\n", show(&f.docs))
    );
}

#[test]
fn exclude_include_and_remove_print_their_reverse() {
    let f = fixture();
    ok(&f, &["index", "add", "docs"]);
    let docs = show(&f.docs);
    assert_eq!(
        ok(&f, &["index", "exclude", "docs/rent.txt"]),
        format!("excluded: {docs}/rent.txt\nUndo with: mosaic index include '{docs}/rent.txt'\n")
    );
    assert_eq!(ok(&f, &["search", "rent"]), "no matches\n");
    assert!(ok(&f, &["index"]).ends_with(&format!("excluded: {docs}/rent.txt\n")));
    assert_eq!(
        ok(&f, &["index", "include", "docs/rent.txt"]),
        format!(
            "no longer excluded: {docs}/rent.txt\n\
             Undo with: mosaic index exclude '{docs}/rent.txt'\n"
        )
    );
    assert!(ok(&f, &["search", "rent"]).contains("rent.txt:2:"));
    assert_eq!(
        ok(&f, &["index", "remove", "docs"]),
        format!("removed: {docs}\nUndo with: mosaic index add '{docs}'\n")
    );
    assert_eq!(ok(&f, &["search", "rent"]), "no folder is indexed\n");
}

/// The hint repeats the file flags, and `index.db` and its sidecars beside the
/// ledger in use are not read, even from an indexed folder.
#[test]
fn the_index_of_a_given_ledger_is_protected() {
    let f = fixture();
    let ledger = f.docs.join("ledger.db");
    fs::write(f.docs.join("index.db-shm"), "private\n").unwrap();
    let docs = show(&f.docs);
    let o = ok(&f, &["index", "add", "docs", "--ledger", show(&ledger)]);
    assert_eq!(
        o,
        format!(
            "{docs}: up to date, 1 file(s), 0 skipped\n\
             Undo with: mosaic index remove '{docs}' --ledger '{}'\n",
            show(&ledger)
        )
    );
    assert!(f.docs.join("index.db").is_file());
    let o = ok(&f, &["search", "private", "--ledger", show(&ledger)]);
    assert_eq!(o, "no matches\n");
}

#[test]
fn delete_needs_a_person_to_type_yes() {
    let f = fixture();
    ok(&f, &["index", "add", "docs"]);
    ok(&f, &["index", "exclude", "docs/other"]);
    let piped = mosaic(&f, &["index", "delete"]);
    assert_eq!(piped.status.code(), Some(1), "{}", out(&piped));
    assert!(err(&piped).contains("needs a terminal"), "{}", err(&piped));
    assert!(ok(&f, &["search", "rent"]).contains("rent.txt:2:"));

    let args = ["index", "delete"].map(OsStr::new);
    let o = on_terminal(&f.home, &args, "", "no\n");
    assert_eq!(o.status.code(), Some(1), "{}", out(&o));
    assert!(out(&o).contains("cannot be undone"), "{}", out(&o));
    assert!(ok(&f, &["search", "rent"]).contains("rent.txt:2:"));

    let o = on_terminal(&f.home, &args, "", "yes\n");
    assert_eq!(o.status.code(), Some(0), "{}", out(&o));
    assert_eq!(
        ok(&f, &["index"]),
        format!("no folder is indexed\nexcluded: {}/other\n", show(&f.docs))
    );
    assert!(f.docs.join("rent.txt").is_file());
    let raw = fs::read(db(&f)).unwrap();
    assert!(!raw.windows(6).any(|w| w == b"is due"));
}

#[test]
fn without_a_grants_file_the_text_is_erased() {
    let f = fixture();
    ok(&f, &["index", "add", "docs"]);
    let holds = || {
        let raw = fs::read(db(&f)).unwrap();
        raw.windows(6).any(|w| w == b"is due")
    };
    for args in [&["search", "rent"][..], &["index"]] {
        assert!(holds());
        fs::rename(
            f.home.join(".config/mosaic/grants.toml"),
            f.home.join("aside"),
        )
        .unwrap();
        let o = mosaic(&f, args);
        assert_eq!(o.status.code(), Some(1), "{}", out(&o));
        assert!(err(&o).contains("everything is denied"), "{}", err(&o));
        assert!(!holds(), "{args:?}");
        fs::rename(
            f.home.join("aside"),
            f.home.join(".config/mosaic/grants.toml"),
        )
        .unwrap();
        ok(&f, &["index"]);
    }
}

/// Runs with only `path` as `PATH`.
fn with_path(f: &Fx, path: &Path, args: &[&str]) -> Output {
    let o = Command::new(env!("CARGO_BIN_EXE_mosaic"))
        .args(args)
        .env("HOME", &f.home)
        .env("PATH", path)
        .current_dir(&f.home)
        .output()
        .unwrap();
    assert_eq!(o.status.code(), Some(0), "{args:?}: {}", err(&o));
    o
}

#[test]
fn a_missing_pdftotext_is_named_and_the_old_text_erased() {
    const INSTALL: &str = "mosaic: 1 PDF(s) not searched: install poppler-utils\n";
    // Without `prlimit` as well, and with it alone.
    for with_prlimit in [false, true] {
        let f = fixture();
        let bin = f.home.join("bin");
        fs::create_dir(&bin).unwrap();
        if with_prlimit {
            let path = std::env::var_os("PATH").unwrap();
            let mut dirs = std::env::split_paths(&path);
            let prlimit = dirs.find_map(|d| d.join("prlimit").canonicalize().ok());
            std::os::unix::fs::symlink(prlimit.unwrap(), bin.join("prlimit")).unwrap();
        }
        let file = f.docs.join("lease.pdf");
        fs::write(&file, sample::pdf(&["qoldword"])).unwrap();
        let o = with_path(&f, &bin, &["index", "add", "docs"]);
        assert_eq!(err(&o), INSTALL, "{with_prlimit}");
        assert!(out(&o).contains("1 file(s), 1 skipped"), "{}", out(&o));

        assert!(ok(&f, &["search", "qoldword"]).contains("qoldword"));
        fs::write(&file, sample::pdf(&["first", "qnewword"])).unwrap();
        for args in [
            &["search", "qoldword"][..],
            &["index"],
            &["index", "rebuild"],
        ] {
            let o = with_path(&f, &bin, args);
            assert_eq!(err(&o), INSTALL, "{args:?}");
            assert!(!out(&o).contains("qoldword"), "{}", out(&o));
            let raw = fs::read(db(&f)).unwrap();
            assert!(!raw.windows(8).any(|w| w == b"qoldword"), "{args:?}");
        }
        // Read once `pdftotext` is back, with no `rebuild`.
        assert_eq!(
            ok(&f, &["search", "qnewword"]),
            format!("{}:3: qnewword\n", show(&file))
        );
    }
}
