mod common;

use common::on_terminal;
use mosaic_contracts::{GroupId, ToolCall};
use mosaic_ledger::{Ledger, Outcome, Status};
use std::ffi::{OsStr, OsString};
use std::fs;
use std::io::Write;
use std::os::unix::ffi::OsStringExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use tempfile::TempDir;

struct Fx {
    _t: TempDir,
    home: PathBuf,
    dir: PathBuf,
    rules: PathBuf,
}

const RULES: &str = r#"{"rules":[{"ext":["pdf"],"to":"Documents"}]}"#;

/// A temp HOME with `downloads/a.pdf` and, if `granted`, a grant over all of HOME.
fn fixture(granted: bool) -> Fx {
    let t = tempfile::tempdir().unwrap();
    let home = t.path().canonicalize().unwrap();
    let dir = home.join("downloads");
    fs::create_dir(&dir).unwrap();
    fs::write(dir.join("a.pdf"), "a").unwrap();
    let rules = home.join("rules.json");
    fs::write(&rules, RULES).unwrap();
    if granted {
        let conf = home.join(".config/mosaic");
        fs::create_dir_all(&conf).unwrap();
        let text = format!("[grants]\nmodify = [{:?}]\n", home.to_str().unwrap());
        fs::write(conf.join("grants.toml"), text).unwrap();
    }
    Fx {
        _t: t,
        home,
        dir,
        rules,
    }
}

fn mosaic(f: &Fx, args: &[&OsStr], stdin: &str) -> Output {
    let mut child = Command::new(env!("CARGO_BIN_EXE_mosaic"))
        .args(args)
        .env("HOME", &f.home)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    // The child may exit without reading; a broken pipe is fine.
    let _ = child.stdin.take().unwrap().write_all(stdin.as_bytes());
    child.wait_with_output().unwrap()
}

fn run(f: &Fx, args: &[&str], stdin: &str) -> Output {
    let args: Vec<&OsStr> = args.iter().map(OsStr::new).collect();
    mosaic(f, &args, stdin)
}

fn organise(f: &Fx, verb: &str, stdin: &str) -> Output {
    let args = [
        OsStr::new(verb),
        OsStr::new("organise"),
        f.dir.as_os_str(),
        OsStr::new("--rules"),
        f.rules.as_os_str(),
    ];
    mosaic(f, &args, stdin)
}

/// `apply organise` at a terminal, typing `answer` at the prompt.
fn approve(f: &Fx, redirect: &str, answer: &str) -> Output {
    let args = [
        OsStr::new("apply"),
        OsStr::new("organise"),
        f.dir.as_os_str(),
        OsStr::new("--rules"),
        f.rules.as_os_str(),
    ];
    on_terminal(&f.home, &args, redirect, answer)
}

fn text(o: &Output) -> String {
    String::from_utf8_lossy(&o.stdout).into_owned() + &String::from_utf8_lossy(&o.stderr)
}

fn code(o: &Output) -> i32 {
    o.status.code().expect("no signal")
}

/// The group id printed after a successful apply.
fn group(o: &Output) -> String {
    let t = text(o);
    let rest = t.split("undo --group ").nth(1).expect("undo hint");
    rest.split_whitespace().next().unwrap().to_string()
}

fn untouched(dir: &Path) -> bool {
    dir.join("a.pdf").is_file() && !dir.join("Documents").exists()
}

#[test]
fn plan_changes_nothing() {
    let f = fixture(true);
    let o = organise(&f, "plan", "yes\n");
    assert_eq!(code(&o), 0, "{}", text(&o));
    assert!(text(&o).contains("a.pdf") && text(&o).contains("creates folder"));
    assert!(untouched(&f.dir));
    assert!(
        !f.home.join(".local").exists(),
        "plan must not create a ledger"
    );
}

#[test]
fn apply_requires_typed_yes() {
    let f = fixture(true);
    for answer in [
        "",
        "\n",
        "y\n",
        "YES\n",
        "yes please\n",
        " yes\n",
        "no\nyes\n",
    ] {
        let o = approve(&f, "", answer);
        assert_eq!(code(&o), 1, "{answer:?}: {}", text(&o));
        assert!(text(&o).contains("Approve these"));
        assert!(untouched(&f.dir), "{answer:?}");
    }
    let o = run(&f, &["history"], "");
    assert!(text(&o).contains("no actions"), "{}", text(&o));
}

#[test]
fn apply_refuses_a_pipe() {
    let f = fixture(true);
    let refused = |o: Output| {
        let t = text(&o);
        assert!(
            t.contains("approval needs a terminal; run this yourself, not through a pipe"),
            "{t}"
        );
        assert!(!t.contains("Type yes"), "{t}");
        assert!(untouched(&f.dir));
        o
    };
    assert_eq!(code(&refused(organise(&f, "apply", "yes\n"))), 1);
    // Half a terminal is not enough: input piped, then output piped.
    assert_eq!(code(&refused(approve(&f, "< /dev/null", "yes\n"))), 1);
    refused(approve(&f, "| cat", "yes\n"));
    let o = run(&f, &["history"], "");
    assert!(text(&o).contains("no actions"), "{}", text(&o));
}

#[test]
fn there_is_no_flag_that_skips_approval() {
    let f = fixture(true);
    for flag in ["--yes-i-reviewed", "--yes", "-y"] {
        let args = [
            OsStr::new("apply"),
            OsStr::new("organise"),
            f.dir.as_os_str(),
            OsStr::new("--rules"),
            f.rules.as_os_str(),
            OsStr::new(flag),
        ];
        assert_eq!(code(&mosaic(&f, &args, "")), 2, "{flag}");
        assert!(untouched(&f.dir));
    }
}

#[test]
fn apply_then_history_lists_moves() {
    let f = fixture(true);
    let o = approve(&f, "", "yes\n");
    assert_eq!(code(&o), 0, "{}", text(&o));
    assert!(f.dir.join("Documents/a.pdf").is_file());
    let h = run(&f, &["history"], "");
    assert_eq!(code(&h), 0);
    let t = text(&h);
    for want in ["AH-0001", "done", "files.move", "Documents/a.pdf"] {
        assert!(t.contains(want), "{want}: {t}");
    }
}

#[test]
fn undo_group_restores() {
    let f = fixture(true);
    let g = group(&approve(&f, "", "yes\n"));
    let o = run(&f, &["undo", "--group", &g], "");
    assert_eq!(code(&o), 0, "{}", text(&o));
    assert!(untouched(&f.dir));
    // A second undo is refused, and must not look like success.
    let again = run(&f, &["undo", "--group", &g], "");
    assert_eq!(code(&again), 1, "{}", text(&again));
    assert!(text(&again).contains("already undone"));
}

#[test]
fn undo_by_id_and_unknown_targets() {
    let f = fixture(true);
    approve(&f, "", "yes\n");
    for args in [&["undo", "AH-0099"][..], &["undo", "--group", "7"][..]] {
        let o = run(&f, args, "");
        assert_eq!(code(&o), 1, "{args:?}: {}", text(&o));
    }
    assert_eq!(code(&run(&f, &["undo"], "")), 2);
    assert_eq!(code(&run(&f, &["undo", "one"], "")), 2);
    let o = run(&f, &["undo", "AH-0001"], "");
    assert_eq!(code(&o), 0, "{}", text(&o));
    assert!(f.dir.join("a.pdf").is_file());
}

#[test]
fn a_failed_step_exits_1_and_says_how_to_undo() {
    let f = fixture(true);
    fs::write(f.dir.join("b.pdf"), "b").unwrap();
    fs::create_dir(f.dir.join("Documents")).unwrap();
    fs::write(f.dir.join("Documents/b.pdf"), "keep").unwrap();
    let o = approve(&f, "", "yes\n");
    assert_eq!(code(&o), 1, "{}", text(&o));
    assert!(text(&o).contains("step 2"), "{}", text(&o));
    assert!(text(&o).contains("undo --group "));
    assert_eq!(fs::read(f.dir.join("Documents/b.pdf")).unwrap(), b"keep");
}

#[test]
fn no_grants_file_denies_with_message() {
    let f = fixture(false);
    for verb in ["plan", "apply"] {
        let o = organise(&f, verb, "yes\n");
        assert_eq!(code(&o), 1, "{}", text(&o));
        assert!(text(&o).contains("no grants file"), "{}", text(&o));
        assert!(untouched(&f.dir));
    }
    let o = run(&f, &["grants"], "");
    assert_eq!(code(&o), 0);
    assert!(text(&o).contains("everything is denied"));
}

#[test]
fn ledger_and_grants_files_are_protected() {
    let f = fixture(true);
    let grants = f.dir.join("grants.toml");
    fs::copy(f.home.join(".config/mosaic/grants.toml"), &grants).unwrap();
    let db = f.dir.join("ledger.db");
    for name in [
        "ledger.db",
        "ledger.db-wal",
        "ledger.db-shm",
        "ledger.db-journal",
        "grants.toml",
    ] {
        let ext = Path::new(name).extension().unwrap().to_str().unwrap();
        let rules = format!(r#"{{"rules":[{{"ext":["{ext}"],"to":"Moved"}}]}}"#);
        fs::write(&f.rules, rules).unwrap();
        // Planting a file under a sidecar name, so organise would pick it up.
        if !f.dir.join(name).exists() {
            fs::write(f.dir.join(name), "").unwrap();
        }
        let args = [
            OsStr::new("--ledger"),
            db.as_os_str(),
            OsStr::new("--grants"),
            grants.as_os_str(),
            OsStr::new("plan"),
            OsStr::new("organise"),
            f.dir.as_os_str(),
            OsStr::new("--rules"),
            f.rules.as_os_str(),
        ];
        let o = mosaic(&f, &args, "");
        assert_eq!(code(&o), 1, "{name}: {}", text(&o));
        assert!(text(&o).contains("protected"), "{name}: {}", text(&o));
        if name != "ledger.db" && name != "grants.toml" {
            fs::remove_file(f.dir.join(name)).unwrap();
        }
    }
    // Missing sidecars deny nothing else.
    fs::write(&f.rules, RULES).unwrap();
    let args = [
        OsStr::new("--ledger"),
        OsStr::new("downloads/new.db"),
        OsStr::new("plan"),
        OsStr::new("organise"),
        f.dir.as_os_str(),
        OsStr::new("--rules"),
        f.rules.as_os_str(),
    ];
    let o = mosaic(&f, &args, "");
    assert_eq!(code(&o), 0, "{}", text(&o));
}

#[test]
fn sidecars_beside_a_symlinked_ledger_are_protected() {
    let f = fixture(true);
    let real = f.dir.join("real.db");
    fs::write(&real, "").unwrap();
    let link = f.home.join("ledger.db");
    std::os::unix::fs::symlink(&real, &link).unwrap();
    // SQLite puts the sidecars beside the target, not beside the link.
    fs::write(f.dir.join("real.db-journal"), "").unwrap();
    fs::write(
        &f.rules,
        r#"{"rules":[{"ext":["db-journal"],"to":"Moved"}]}"#,
    )
    .unwrap();
    let args = [
        OsStr::new("--ledger"),
        link.as_os_str(),
        OsStr::new("plan"),
        OsStr::new("organise"),
        f.dir.as_os_str(),
        OsStr::new("--rules"),
        f.rules.as_os_str(),
    ];
    let o = mosaic(&f, &args, "");
    assert_eq!(code(&o), 1, "{}", text(&o));
    assert!(text(&o).contains("protected"), "{}", text(&o));
}

#[test]
fn interrupted_entries_are_reported_at_startup() {
    let f = fixture(true);
    let db = f.home.join("ledger.db");
    let call = ToolCall::FilesMove {
        from: "/x/from".into(),
        to: "/x/to".into(),
    };
    Ledger::open(&db)
        .unwrap()
        .begin(GroupId::new(1), &call)
        .unwrap();
    let args = [
        OsStr::new("--ledger"),
        db.as_os_str(),
        OsStr::new("history"),
    ];
    let o = mosaic(&f, &args, "");
    assert_eq!(code(&o), 0, "{}", text(&o));
    assert!(text(&o).contains("interrupted: AH-0001"), "{}", text(&o));
}

#[test]
fn untrusted_names_are_escaped_and_non_utf8_paths_work() {
    let mut f = fixture(true);
    let odd = f.home.join(OsString::from_vec(b"d\xff".to_vec()));
    fs::rename(&f.dir, &odd).unwrap();
    f.dir = odd;
    fs::remove_file(f.dir.join("a.pdf")).unwrap();
    let name = "e\u{1b}[2J\n\u{202e}\u{61c}.pdf";
    fs::write(f.dir.join(name), "x").unwrap();
    let clean = |o: &Output| {
        let t = text(o);
        assert!(!t.contains(['\u{1b}', '\u{202e}', '\u{61c}']), "{t:?}");
        assert!(t.contains("\\x1b") && t.contains("\\xff"), "{t:?}");
    };
    clean(&organise(&f, "plan", ""));
    let o = approve(&f, "", "yes\n");
    assert_eq!(code(&o), 0, "{}", text(&o));
    clean(&o);
    clean(&run(&f, &["history"], ""));
    assert!(f.dir.join("Documents").join(name).is_file());
    let g = group(&o);
    // Make the undo fail so the refusal message carries the name.
    fs::write(f.dir.join("Documents").join(name), "changed").unwrap();
    let u = run(&f, &["undo", "--group", &g], "");
    assert_eq!(code(&u), 1, "{}", text(&u));
    let t = text(&u);
    assert!(!t.contains(['\u{1b}', '\u{202e}', '\u{61c}']), "{t:?}");
}

#[test]
fn help_lists_no_ai_or_network_options() {
    let f = fixture(false);
    let mut all = String::new();
    for args in [
        &["--help"][..],
        &["plan", "organise", "--help"],
        &["apply", "organise", "--help"],
        &["history", "--help"],
        &["undo", "--help"],
        &["grants", "--help"],
    ] {
        let o = run(&f, args, "");
        assert_eq!(code(&o), 0, "{args:?}");
        all += &text(&o).to_lowercase();
    }
    let words: Vec<&str> = all.split(|c: char| !c.is_alphanumeric()).collect();
    for bad in [
        "ai", "model", "llm", "prompt", "network", "url", "http", "server", "token", "key", "yes-i",
    ] {
        assert!(!words.contains(&bad), "{bad}: {all}");
    }
}

#[test]
fn usage_errors_are_escaped_and_exit_2() {
    let f = fixture(true);
    let bad = "x\u{1b}[31m\u{202e}y";
    for args in [
        &["plan", "organise", "d", bad, "--rules", "r"][..],
        &["undo", bad],
        &[bad],
    ] {
        let o = run(&f, args, "");
        assert_eq!(code(&o), 2, "{args:?}");
        let t = text(&o);
        assert!(!t.contains(['\u{1b}', '\u{202e}']), "{t:?}");
        assert!(t.contains("\\u{202e}") && t.lines().count() > 1, "{t:?}");
    }
    // A newline in an argument cannot start a line of its own.
    let o = run(&f, &["undo", "x\nundone: AH-0001"], "");
    assert_eq!(code(&o), 2);
    assert!(!text(&o).lines().any(|l| l.starts_with("undone")));
}

#[test]
fn a_broken_grants_file_is_reported_line_by_line() {
    let f = fixture(true);
    fs::write(
        f.home.join(".config/mosaic/grants.toml"),
        "[grants\u{202e}\n",
    )
    .unwrap();
    let o = organise(&f, "plan", "");
    assert_eq!(code(&o), 1);
    let t = text(&o);
    assert!(t.lines().count() > 2 && !t.contains("\\x0a"), "{t:?}");
    assert!(!t.contains('\u{202e}'), "{t:?}");
}

#[test]
fn a_held_ledger_lock_blocks_writers_and_recovery() {
    let f = fixture(true);
    let data = f.home.join(".local/share/mosaic");
    fs::create_dir_all(&data).unwrap();
    let call = ToolCall::FilesMove {
        from: "/x/from".into(),
        to: "/x/to".into(),
    };
    Ledger::open(&data.join("ledger.db"))
        .unwrap()
        .begin(GroupId::new(1), &call)
        .unwrap();
    let held = fs::File::open(&data).unwrap();
    held.lock().unwrap();
    for o in [approve(&f, "", "yes\n"), run(&f, &["undo", "AH-0001"], "")] {
        assert_eq!(code(&o), 1, "{}", text(&o));
        assert!(text(&o).contains("another mosaic"), "{}", text(&o));
    }
    assert!(untouched(&f.dir));
    let h = run(&f, &["history"], "");
    assert_eq!(code(&h), 0, "{}", text(&h));
    assert!(text(&h).contains(" intent: "), "{}", text(&h));
    assert!(!text(&h).contains("interrupted"), "{}", text(&h));
}

/// `plan` of `dir` by extension, with both default paths overridden.
fn plan_elsewhere(f: &Fx, dir: &Path, ext: &str, to: &str) -> Output {
    let grants = f.home.join("other-grants.toml");
    fs::copy(f.home.join(".config/mosaic/grants.toml"), &grants).unwrap();
    let rules = format!(r#"{{"rules":[{{"ext":["{ext}"],"to":"{to}"}}]}}"#);
    fs::write(&f.rules, rules).unwrap();
    let db = f.home.join("other.db");
    let args = [
        OsStr::new("--ledger"),
        db.as_os_str(),
        OsStr::new("--grants"),
        grants.as_os_str(),
        OsStr::new("plan"),
        OsStr::new("organise"),
        dir.as_os_str(),
        OsStr::new("--rules"),
        f.rules.as_os_str(),
    ];
    mosaic(f, &args, "")
}

#[test]
fn default_files_stay_protected_when_overridden() {
    let f = fixture(true);
    let data = f.home.join(".local/share/mosaic");
    // Nothing exists there yet: that denies nothing else...
    let o = plan_elsewhere(&f, &f.dir, "pdf", "Documents");
    assert_eq!(code(&o), 0, "{}", text(&o));
    // ...but a file still cannot be planted where the default ledger belongs.
    fs::write(f.home.join("ledger.db"), "planted").unwrap();
    let o = plan_elsewhere(&f, &f.home, "db", ".local/share/mosaic");
    assert_eq!(code(&o), 1, "{}", text(&o));
    assert!(text(&o).contains("protected"), "{}", text(&o));

    fs::create_dir_all(&data).unwrap();
    for name in [
        "ledger.db",
        "ledger.db-wal",
        "ledger.db-shm",
        "ledger.db-journal",
    ] {
        fs::write(data.join(name), "").unwrap();
        let ext = Path::new(name).extension().unwrap().to_str().unwrap();
        let o = plan_elsewhere(&f, &data, ext, "Moved");
        assert_eq!(code(&o), 1, "{name}: {}", text(&o));
        assert!(text(&o).contains("protected"), "{name}: {}", text(&o));
        fs::remove_file(data.join(name)).unwrap();
    }
    let o = plan_elsewhere(&f, &f.home.join(".config/mosaic"), "toml", "Moved");
    assert_eq!(code(&o), 1, "{}", text(&o));
    assert!(text(&o).contains("protected"), "{}", text(&o));
}

/// Run with stdout (and stderr) already closed by the reader.
fn closed(f: &Fx, args: &[&str]) -> i32 {
    let (r, w) = std::io::pipe().unwrap();
    drop(r);
    Command::new(env!("CARGO_BIN_EXE_mosaic"))
        .args(args)
        .env("HOME", &f.home)
        .stdin(Stdio::null())
        .stdout(w.try_clone().unwrap())
        .stderr(w)
        .status()
        .unwrap()
        .code()
        .expect("no signal")
}

#[test]
fn closed_output_never_panics() {
    let f = fixture(true);
    let dir = f.dir.to_str().unwrap();
    let rules = f.rules.to_str().unwrap();
    assert_eq!(closed(&f, &["--help"]), 0);
    assert_eq!(closed(&f, &["nonsense"]), 2);
    assert_eq!(closed(&f, &["grants"]), 0);
    assert_eq!(closed(&f, &["history"]), 0);
    assert_eq!(closed(&f, &["plan", "organise", dir, "--rules", rules]), 0);
    // Not a terminal, so refused.
    assert_eq!(closed(&f, &["apply", "organise", dir, "--rules", rules]), 1);
    assert!(untouched(&f.dir));

    // Not covered: output closed between "yes" and the report. The prompt needs
    // a terminal, and a test cannot close one without also hanging up `mosaic`.
    assert_eq!(code(&approve(&f, "", "yes\n")), 0);
    assert!(f.dir.join("Documents/a.pdf").is_file());
    assert_eq!(closed(&f, &["undo", "AH-0001"]), 0);
    assert!(f.dir.join("a.pdf").is_file());
}

fn apply_with_files(f: &Fx, db: &Path, grants: &Path) -> String {
    let args = [
        OsStr::new("apply"),
        OsStr::new("organise"),
        f.dir.as_os_str(),
        OsStr::new("--rules"),
        f.rules.as_os_str(),
        OsStr::new("--ledger"),
        db.as_os_str(),
        OsStr::new("--grants"),
        grants.as_os_str(),
    ];
    let o = on_terminal(&f.home, &args, "", "yes\n");
    assert_eq!(code(&o), 0, "{}", text(&o));
    text(&o)
}

#[test]
fn undo_hint_keeps_ledger_and_grants_flags_shell_safe() {
    let f = fixture(true);
    let db = f.home.join("my ledger's $(touch pwned).db");
    let grants = f.home.join("other grants.toml");
    fs::rename(f.home.join(".config/mosaic/grants.toml"), &grants).unwrap();
    let out = apply_with_files(&f, &db, &grants);
    let hint = out
        .lines()
        .find_map(|l| l.strip_prefix("Undo with: mosaic "))
        .expect("undo hint");
    let o = Command::new("sh")
        .arg("-c")
        .arg(format!("\"$0\" {hint}"))
        .arg(env!("CARGO_BIN_EXE_mosaic"))
        .env("HOME", &f.home)
        .current_dir(&f.home)
        .output()
        .unwrap();
    assert!(o.status.success(), "{hint}: {}", text(&o));
    assert!(untouched(&f.dir));
    assert!(!f.home.join("pwned").exists());
}

#[test]
fn undo_hint_says_to_repeat_flags_it_cannot_print() {
    let f = fixture(true);
    let db = f.home.join("led\nger.db");
    let grants = f.home.join(".config/mosaic/grants.toml");
    let out = apply_with_files(&f, &db, &grants);
    assert!(
        out.contains("repeat the same --ledger and --grants"),
        "{out}"
    );
}

#[test]
fn a_tool_install_is_listed_and_undone() {
    let f = fixture(true);
    let grants = f.home.join(".config/mosaic/grants.toml");
    let home = f.home.to_str().unwrap();
    fs::write(
        &grants,
        format!("[grants]\nmodify = [{home:?}]\nexternal = [{home:?}]\n"),
    )
    .unwrap();
    // What an install leaves: a ledger entry, the folder and its record.
    let folder = f
        .home
        .join(".local/share/mosaic/tools/installs/node/22.24.0");
    fs::create_dir_all(&folder).unwrap();
    let db = f.home.join("ledger.db");
    let ledger = Ledger::open(&db).unwrap();
    let call = ToolCall::ToolInstall {
        dir: f.dir.clone(),
        tool: "node".into(),
        version: "22.24.0".into(),
    };
    let id = ledger.begin(GroupId::new(1), &call).unwrap();
    let done = Outcome {
        status: Status::Done,
        before: serde_json::Value::Null,
        after: serde_json::Value::Null,
        can_undo: true,
        why_not: None,
    };
    ledger.finish(id, done).unwrap();
    drop(ledger);
    let db = db.to_str().unwrap();
    let o = run(&f, &["--ledger", db, "history"], "");
    assert!(
        text(&o).contains("tool.install node 22.24.0"),
        "{}",
        text(&o)
    );
    let o = run(&f, &["--ledger", db, "undo", "AH-0001"], "");
    assert_eq!(code(&o), 0, "{}", text(&o));
    assert!(!folder.exists());
}
