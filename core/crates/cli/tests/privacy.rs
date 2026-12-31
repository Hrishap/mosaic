mod common;

use common::{answering, unanswered};
use std::ffi::OsStr;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Output};
use std::sync::atomic::Ordering;
use tempfile::TempDir;

/// A temp HOME.
fn home() -> (TempDir, PathBuf) {
    let t = tempfile::tempdir().unwrap();
    let home = t.path().canonicalize().unwrap();
    (t, home)
}

fn run(home: &PathBuf, args: &[&str]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_mosaic"))
        .args(args)
        .env("HOME", home)
        .output()
        .unwrap()
}

fn text(o: &Output) -> String {
    String::from_utf8_lossy(&o.stdout).into_owned() + &String::from_utf8_lossy(&o.stderr)
}

fn ok(home: &PathBuf, args: &[&str]) -> String {
    let o = run(home, args);
    assert_eq!(o.status.code(), Some(0), "{args:?}: {}", text(&o));
    text(&o)
}

#[test]
fn switches_are_saved_and_say_how_to_go_back() {
    let (_t, home) = home();
    let file = home.join(".config/mosaic/settings.toml");
    // Already as asked: nothing is written.
    assert_eq!(ok(&home, &["privacy", "ai", "on"]), "AI is already on.\n");
    assert!(!file.exists());
    assert_eq!(
        ok(&home, &["privacy", "ai", "off"]),
        "AI is off.\nUndo with: mosaic privacy ai on\n"
    );
    assert_eq!(
        ok(&home, &["privacy", "offline", "on"]),
        "Offline is on.\nUndo with: mosaic privacy offline off\n"
    );
    let saved = fs::read_to_string(&file).unwrap();
    assert!(saved.contains("ai = false\noffline = true\n"), "{saved}");
    assert_eq!(ok(&home, &["privacy", "ai", "off"]), "AI is already off.\n");
    assert_eq!(ok(&home, &["privacy"]), "AI: off\nOffline: on\n");
    assert_eq!(
        ok(&home, &["privacy", "offline", "off"]),
        "Offline is off.\nUndo with: mosaic privacy offline on\n"
    );
    assert_eq!(
        ok(&home, &["privacy", "ai", "on"]),
        "AI is on.\nUndo with: mosaic privacy ai off\n"
    );
}

#[test]
fn a_switch_does_not_overwrite_a_broken_file() {
    let (_t, home) = home();
    let conf = home.join(".config/mosaic");
    fs::create_dir_all(&conf).unwrap();
    let broken = "ai = false\nofline = true\n";
    fs::write(conf.join("settings.toml"), broken).unwrap();
    for args in [
        &["privacy"][..],
        &["privacy", "ai", "on"],
        &["privacy", "offline", "on"],
    ] {
        let o = run(&home, args);
        assert_eq!(o.status.code(), Some(1), "{args:?}");
        let said = text(&o);
        assert!(
            said.contains("settings.toml") && said.contains("ofline"),
            "{said}"
        );
        // TOML errors keep their lines.
        assert!(
            said.lines().count() > 2 && !said.contains("\\x0a"),
            "{said}"
        );
    }
    assert_eq!(
        fs::read_to_string(conf.join("settings.toml")).unwrap(),
        broken
    );
}

#[test]
fn another_grants_file_has_its_own_settings() {
    let (_t, home) = home();
    let grants = home.join("x/grants.toml");
    let grants = grants.to_str().unwrap();
    assert_eq!(
        ok(&home, &["--grants", grants, "privacy", "ai", "off"]),
        format!("AI is off.\nUndo with: mosaic privacy ai on --grants '{grants}'\n")
    );
    assert!(home.join("x/settings.toml").is_file());
    assert!(!home.join(".config/mosaic/settings.toml").exists());
}

#[test]
fn the_settings_file_is_protected() {
    let (_t, home) = home();
    let conf = home.join(".config/mosaic");
    let other = home.join("other");
    fs::create_dir_all(&conf).unwrap();
    fs::create_dir_all(&other).unwrap();
    // Not .toml, so only the settings file can be what is refused.
    let grants = other.join("grants.conf");
    fs::write(
        &grants,
        format!("[grants]\nmodify = [{:?}]\n", home.to_str().unwrap()),
    )
    .unwrap();
    let rules = home.join("rules.json");
    let apply = |dir: &PathBuf, ext: &str, to: &str| {
        fs::write(
            &rules,
            format!(r#"{{"rules":[{{"ext":["{ext}"],"to":"{to}"}}]}}"#),
        )
        .unwrap();
        let o = run(
            &home,
            &[
                "--grants",
                grants.to_str().unwrap(),
                "apply",
                "organise",
                dir.to_str().unwrap(),
                "--rules",
                rules.to_str().unwrap(),
            ],
        );
        assert_eq!(o.status.code(), Some(1), "{}", text(&o));
        assert!(text(&o).contains("protected"), "{}", text(&o));
    };
    // Both the one in use and the default one.
    for dir in [&other, &conf] {
        // Before it exists, nothing can be put where it belongs.
        fs::write(dir.join("a.pdf"), "a").unwrap();
        apply(dir, "pdf", "settings.toml");
        assert!(!dir.join("settings.toml").exists());
        fs::remove_file(dir.join("a.pdf")).unwrap();
        fs::write(dir.join("settings.toml"), "ai = false\n").unwrap();
        apply(dir, "toml", "moved");
        assert!(dir.join("settings.toml").is_file());
    }
}

const AI_OFF: &str = "AI is off. Turn it on with: mosaic privacy ai on. To find words in \
                      indexed folders: mosaic search\n";
const PATH: &str = "/usr/bin:/bin";

/// A temp HOME with `docs/rent.txt`, a `project` whose one step fails for no
/// known cause, and every grant over both.
fn granted() -> (TempDir, PathBuf) {
    let (t, home) = home();
    let (docs, project) = (home.join("docs"), home.join("project"));
    fs::create_dir(&docs).unwrap();
    fs::create_dir(&project).unwrap();
    fs::write(docs.join("rent.txt"), "rent is due\n").unwrap();
    fs::write(project.join("Makefile"), "all:\n\t@exit 1\n").unwrap();
    let conf = home.join(".config/mosaic");
    fs::create_dir_all(&conf).unwrap();
    let text = format!(
        "[grants]\nread = [{home:?}]\nmodify = [{project:?}, {docs:?}]\nexternal = [{project:?}]\n"
    );
    fs::write(conf.join("grants.toml"), text).unwrap();
    (t, home)
}

/// Runs on a terminal with `PATH`, typing `yes` if asked.
fn yes(home: &Path, args: &[&str]) -> Output {
    let args: Vec<&OsStr> = args.iter().map(OsStr::new).collect();
    answering(home, &args, PATH.as_ref(), &["yes\n"])
}

/// Every command, how it is run, and the code it ends with.
fn commands<'a>(
    project: &'a str,
    docs: &'a str,
    rules: &'a str,
    server: &'a str,
) -> Vec<(Vec<&'a str>, bool, i32)> {
    let ask = vec!["ask", "what is here?", "--dir", project, "--server", server];
    let setup = vec!["setup", project, "--server", server];
    let run = vec!["setup", project, "--run", "--server", server];
    let organise = |verb| vec![verb, "organise", docs, "--rules", rules];
    vec![
        (vec!["grants"], false, 0),
        (vec!["privacy"], false, 0),
        (vec!["index", "add", docs], true, 0),
        (vec!["search", "rent"], false, 0),
        (ask, false, 1),
        (setup, false, 0),
        (run, true, 1),
        (vec!["snapshot", "list"], false, 0),
        (organise("plan"), false, 0),
        (organise("apply"), true, 0),
        (vec!["history"], false, 0),
        (vec!["undo", "AH-0002"], false, 0),
    ]
}

#[test]
fn ai_off_reaches_no_model() {
    let (_t, home) = granted();
    let (server, count) = unanswered();
    let (project, docs) = (home.join("project"), home.join("docs"));
    let rules = home.join("rules.json");
    fs::write(&rules, r#"{"rules":[{"ext":["txt"],"to":"Text"}]}"#).unwrap();
    ok(&home, &["privacy", "ai", "off"]);
    let [project, docs, rules] = [&project, &docs, &rules].map(|p| p.to_str().unwrap());
    for (args, terminal, code) in commands(project, docs, rules, &server) {
        let o = match terminal {
            true => yes(&home, &args),
            false => run(&home, &args),
        };
        assert_eq!(o.status.code(), Some(code), "{args:?}: {}", text(&o));
        assert_eq!(count.load(Ordering::SeqCst), 0, "{args:?}: {}", text(&o));
    }
}

#[test]
fn the_table_names_every_command() {
    let (_t, home) = home();
    let help = ok(&home, &["--help"]);
    let mut listed: Vec<&str> = help
        .lines()
        .skip_while(|l| *l != "Commands:")
        .skip(1)
        .take_while(|l| !l.is_empty())
        // Lines that only continue a description are indented further.
        .filter(|l| !l.starts_with("   "))
        .filter_map(|l| l.split_whitespace().next())
        .filter(|name| *name != "help")
        .collect();
    let mut tabled: Vec<&str> = commands("", "", "", "").iter().map(|c| c.0[0]).collect();
    for names in [&mut listed, &mut tabled] {
        names.sort_unstable();
        names.dedup();
    }
    assert_eq!(listed, tabled, "{help}");
}

#[test]
fn ask_with_ai_off_reads_nothing() {
    let (_t, home) = granted();
    let (server, count) = unanswered();
    let docs = home.join("docs");
    let o = yes(&home, &["index", "add", docs.to_str().unwrap()]);
    assert_eq!(o.status.code(), Some(0), "{}", text(&o));
    fs::write(docs.join("new.txt"), "a new file\n").unwrap();
    let index = home.join(".local/share/mosaic/index.db");
    let before = fs::read(&index).unwrap();
    ok(&home, &["privacy", "ai", "off"]);
    let ask = ["ask", "what is here?", "--server", &server];
    let refused = |o: Output| {
        assert_eq!(o.status.code(), Some(1), "{}", text(&o));
        assert_eq!(text(&o), AI_OFF);
        assert!(o.stdout.is_empty());
    };
    refused(run(&home, &ask));
    assert!(
        fs::read(&index).unwrap() == before,
        "the index was refreshed"
    );
    // Said before the grants are looked at.
    fs::remove_file(home.join(".config/mosaic/grants.toml")).unwrap();
    refused(run(&home, &ask));
    assert_eq!(count.load(Ordering::SeqCst), 0);
}

#[test]
fn setup_with_ai_off_still_plans() {
    let (_t, home) = granted();
    let project = home.join("project");
    let project = project.to_str().unwrap();
    // Port 1: nothing answers.
    let without = ok(&home, &["setup", project, "--server", "127.0.0.1:1"]);
    ok(&home, &["privacy", "ai", "off"]);
    // Neither the address nor the model is looked at.
    let off = ok(&home, &["setup", project, "--server", "192.0.2.1:1"]);
    let not_used = without
        .lines()
        .find(|l| l.contains("ollama serve"))
        .unwrap_or_else(|| panic!("{without}"));
    let said = "  AI is off: README, Dockerfile and code were not checked";
    // Nor is there a line about the model's search.
    let planned = without.replace("searching the folder for settings and services\n", "");
    assert_eq!(off, planned.replace(not_used, said));
    assert!(off.contains("1. make"), "{off}");
}

#[test]
fn a_failed_step_with_ai_off_says_so() {
    let (_t, home) = granted();
    let (server, count) = unanswered();
    let project = home.join("project");
    ok(&home, &["privacy", "ai", "off"]);
    let setup = [
        "setup",
        project.to_str().unwrap(),
        "--run",
        "--server",
        &server,
    ];
    let out = text(&yes(&home, &setup));
    let unknown = "later steps were not run\nNo known cause was found, and AI is off.\n";
    assert!(out.ends_with(unknown), "{out}");
    assert!(!out.contains("Asking the local model"), "{out}");
    let full = "all:\n\t@echo ENOSPC; exit 1\n";
    fs::write(project.join("Makefile"), full).unwrap();
    let out = text(&yes(&home, &setup));
    assert!(out.contains("later steps were not run\nWhy\n  "), "{out}");
    assert!(out.ends_with("From: ENOSPC\n"), "{out}");
    assert_eq!(count.load(Ordering::SeqCst), 0);
}

#[test]
fn a_broken_settings_file_stops_ask_and_setup() {
    let (_t, home) = granted();
    let (server, count) = unanswered();
    let project = home.join("project");
    let project = project.to_str().unwrap();
    fs::write(home.join(".config/mosaic/settings.toml"), "ai = maybe\n").unwrap();
    for args in [
        &[
            "ask",
            "what is here?",
            "--dir",
            project,
            "--server",
            &server,
        ][..],
        &["setup", project, "--server", &server],
    ] {
        let o = run(&home, args);
        assert_eq!(o.status.code(), Some(1), "{args:?}: {}", text(&o));
        assert!(text(&o).contains("settings.toml"), "{}", text(&o));
        assert!(o.stdout.is_empty(), "{}", text(&o));
    }
    assert_eq!(count.load(Ordering::SeqCst), 0);
}
