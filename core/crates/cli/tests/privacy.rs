mod common;
#[path = "common/fake_mise.rs"]
mod fake;
#[path = "../../executor/tests/common/mod.rs"]
mod mise_fake;

use common::{answering, fake as model, refusing_without_mise, says, unanswered};
use fake::fake_mise;
use mise_fake::script;
use mosaic_contracts::{GroupId, ToolCall};
use mosaic_executor::tools;
use mosaic_ledger::Ledger;
use mosaic_workspace::{Snapshot, Store};
use std::ffi::OsStr;
use std::fs::{self, Permissions};
use std::io::Read;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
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
    let shown = ok(&home, &["privacy"]);
    assert!(
        shown.starts_with("AI: off (no model is contacted)\nOffline: on ("),
        "{shown}"
    );
    assert!(
        shown.contains("AI is off, so none of this is given."),
        "{shown}"
    );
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

/// Makes the project a repository, so that it can be saved and restored.
fn repository(project: &Path) {
    let git = |args: &[&str]| {
        let done = Command::new("git")
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .env("GIT_CONFIG_GLOBAL", "/dev/null")
            .arg("-C")
            .arg(project)
            .args(["-c", "user.name=t", "-c", "user.email=t@t"])
            .args(args)
            .output()
            .unwrap();
        assert!(done.status.success(), "{args:?}: {}", text(&done));
    };
    git(&["init", "-q"]);
    git(&["add", "-A"]);
    git(&["commit", "-qm", "one"]);
}

/// Every command and subcommand, how it is run, and the code it ends with.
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
    let restore = |verb| vec![verb, "restore", "S-0001"];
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
        (vec!["snapshot", "save", project], false, 0),
        (restore("plan"), false, 0),
        (restore("apply"), true, 0),
        (vec!["index", "rebuild"], false, 0),
        (vec!["index", "exclude", rules], false, 0),
        (vec!["index", "include", rules], false, 0),
        (vec!["index", "remove", docs], false, 0),
        (vec!["index", "delete"], true, 0),
        (vec!["privacy", "ai", "off"], false, 0),
        (vec!["privacy", "offline", "on"], false, 0),
        (vec!["privacy", "erase", "history"], true, 0),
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
    repository(&project);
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

/// The commands that `mosaic args --help` lists.
fn listed(home: &PathBuf, args: &[&str]) -> Vec<String> {
    let help = ok(home, &[args, &["--help"]].concat());
    help.lines()
        .skip_while(|l| *l != "Commands:")
        .skip(1)
        .take_while(|l| !l.is_empty())
        // Lines that only continue a description are indented further.
        .filter(|l| !l.starts_with("   "))
        .filter_map(|l| l.split_whitespace().next())
        .filter(|name| *name != "help")
        .map(String::from)
        .collect()
}

#[test]
fn the_table_names_every_command() {
    let (_t, home) = home();
    let table = commands("", "", "", "");
    let mut all = Vec::new();
    let mut tabled = Vec::new();
    for name in listed(&home, &[]) {
        let subs = listed(&home, &[&name]);
        let rows = table.iter().map(|c| &c.0).filter(|c| c[0] == name);
        if subs.is_empty() {
            tabled.extend(rows.map(|c| c[0].to_string()));
            all.push(name);
        } else {
            // A command alone, such as `privacy`, is not one of its subcommands.
            tabled.extend(rows.filter(|c| c.len() > 1).map(|c| c[..2].join(" ")));
            all.extend(subs.iter().map(|sub| format!("{name} {sub}")));
        }
    }
    let known: Vec<&str> = table.iter().map(|c| c.0[0]).collect();
    assert!(
        known
            .iter()
            .all(|k| all.iter().any(|a| a.split(' ').next() == Some(k))),
        "{known:?}"
    );
    for names in [&mut all, &mut tabled] {
        names.sort_unstable();
        names.dedup();
    }
    assert_eq!(all, tabled);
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
    let project = home.join("project");
    let project = project.to_str().unwrap();
    let ask = [
        "ask",
        "what is here?",
        "--dir",
        project,
        "--server",
        &server,
    ];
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

/// `granted`, with a project whose `go` must be installed and whose `npm` steps
/// are there to be started: `npm` notes each start in the project's `went`, and
/// the fake mise notes each call. Returns the PATH that has `node` and `npm`.
fn needs_network() -> (TempDir, PathBuf, String) {
    let (t, home) = granted();
    let project = home.join("project");
    fs::write(project.join("package.json"), "{}").unwrap();
    fs::write(project.join("go.mod"), "module x\n").unwrap();
    let bin = home.join(".cargo/bin");
    fs::create_dir_all(&bin).unwrap();
    script(&bin.join("node"), "#!/bin/sh\necho v22.1.0\n");
    let npm = "#!/bin/sh\n[ \"$1\" = --version ] && echo 10.0.0 && exit\necho \"$@\" >> went\n";
    script(&bin.join("npm"), npm);
    fake_mise(&home);
    let path = bin.to_str().unwrap().to_string();
    (t, home, path)
}

fn tools_dir(home: &Path) -> PathBuf {
    home.join(".local/share/mosaic/tools")
}

#[test]
fn offline_starts_nothing_that_needs_the_network() {
    let (_t, home, path) = needs_network();
    let (server, _) = unanswered();
    let (project, docs) = (home.join("project"), home.join("docs"));
    let rules = home.join("rules.json");
    fs::write(&rules, r#"{"rules":[{"ext":["txt"],"to":"Text"}]}"#).unwrap();
    ok(&home, &["privacy", "offline", "on"]);
    repository(&project);
    let nothing_started = |args: &[&str], o: &Output| {
        assert!(!project.join("went").exists(), "{args:?}: {}", text(o));
        assert!(
            !tools_dir(&home).join("asked").exists(),
            "{args:?}: {}",
            text(o)
        );
    };
    let [project, docs, rules] = [&project, &docs, &rules].map(|p| p.to_str().unwrap());
    for (mut args, terminal, code) in commands(project, docs, rules, &server) {
        // `setup --run` recorded nothing, so the apply is the first entry.
        if args[0] == "undo" {
            args[1] = "AH-0001";
        }
        let o = match terminal {
            true => {
                let args: Vec<&OsStr> = args.iter().map(OsStr::new).collect();
                // A restore needs git, which the project's own PATH lacks.
                let restore = args[1] == OsStr::new("restore");
                let path = if restore { PATH } else { &path };
                answering(&home, &args, path.as_ref(), &["yes\n"])
            }
            false => run(&home, &args),
        };
        assert_eq!(o.status.code(), Some(code), "{args:?}: {}", text(&o));
        nothing_started(&args, &o);
    }

    // Without the table's history, so that no ledger is there before.
    let ledger = home.join(".local/share/mosaic/ledger.db");
    fs::remove_file(&ledger).unwrap();
    let args = ["setup", project, "--run", "--server", &server];
    let os: Vec<&OsStr> = args.iter().map(OsStr::new).collect();
    let o = answering(&home, &os, path.as_ref(), &["yes\n"]);
    let out = text(&o);
    assert_eq!(o.status.code(), Some(1), "{out}");
    for part in [
        "mosaic: offline is on, and these need the network: go, step 1 (npm install), \
         step 2 (go mod download); nothing was run. Turn it off with: \
         mosaic privacy offline off\n",
        "Nothing was changed.",
    ] {
        assert!(out.contains(part), "{part}: {out}");
    }
    assert!(!out.contains("Type yes"), "{out}");
    assert!(!out.contains("To look up"), "{out}");
    assert!(!ledger.exists());
    nothing_started(&args, &o);
}

#[test]
fn the_plan_marks_what_offline_blocks() {
    let (_t, home, path) = needs_network();
    let project = home.join("project");
    let plan = |args: &[&str]| {
        let o = Command::new(env!("CARGO_BIN_EXE_mosaic"))
            .arg("setup")
            .arg(&project)
            .args(["--server", "127.0.0.1:1"])
            .args(args)
            .env("HOME", &home)
            .env("PATH", &path)
            .output()
            .unwrap();
        text(&o)
    };
    let online = plan(&[]);
    assert!(online.contains("missing; --run installs it"), "{online}");
    assert!(!online.contains("offline"), "{online}");
    ok(&home, &["privacy", "offline", "on"]);
    let out = plan(&[]);
    for part in [
        "missing; not installed: offline is on",
        "  Install go\n",
        "needs network, blocked: offline is on",
    ] {
        assert!(out.contains(part), "{part}: {out}");
    }
    assert!(!out.contains("--run installs it"), "{out}");
    assert!(!out.contains("network, cannot be undone"), "{out}");
}

#[test]
fn a_project_without_network_steps_runs_offline() {
    let (_t, home) = granted();
    let project = home.join("project");
    fs::write(project.join("Makefile"), "all:\n\ttouch went\n").unwrap();
    ok(&home, &["privacy", "offline", "on"]);
    let o = yes(&home, &["setup", project.to_str().unwrap(), "--run"]);
    assert_eq!(o.status.code(), Some(0), "{}", text(&o));
    assert!(project.join("went").exists(), "{}", text(&o));
}

#[test]
fn mosaics_copy_is_used_offline() {
    let (_t, home) = granted();
    let project = home.join("project");
    fs::write(project.join(".tool-versions"), "go 1.27.5\n").unwrap();
    fs::write(project.join("Makefile"), "all:\n\tgo used\n").unwrap();
    let bin = tools_dir(&home).join("installs/go/1.27.5/bin");
    fs::create_dir_all(&bin).unwrap();
    script(&bin.join("go"), "#!/bin/sh\necho \"$@\" >> went\n");
    tools::record(&tools_dir(&home), "go", "1.27.5", &[bin]).unwrap();
    ok(&home, &["privacy", "offline", "on"]);
    let o = yes(&home, &["setup", project.to_str().unwrap(), "--run"]);
    assert_eq!(o.status.code(), Some(0), "{}", text(&o));
    assert!(!text(&o).contains("To look up"), "{}", text(&o));
    assert_eq!(fs::read_to_string(project.join("went")).unwrap(), "used\n");
    assert!(!tools_dir(&home).join("asked").exists());
}

#[test]
fn undo_of_an_install_works_offline() {
    let (_t, home) = granted();
    let project = home.join("project");
    fs::remove_file(project.join("Makefile")).unwrap();
    fs::write(project.join("go.mod"), "module x\n").unwrap();
    fake_mise(&home);
    let empty = home.join("bin");
    fs::create_dir(&empty).unwrap();
    let args = [
        "setup".as_ref(),
        project.as_os_str(),
        "--run".as_ref(),
        "--server".as_ref(),
        "127.0.0.1:1".as_ref(),
    ];
    let o = answering(&home, &args, empty.as_os_str(), &["yes\n", "yes\n"]);
    assert_eq!(o.status.code(), Some(0), "{}", text(&o));
    let copy = tools_dir(&home).join("installs/go/1.27.5");
    assert!(copy.exists(), "{}", text(&o));
    ok(&home, &["privacy", "offline", "on"]);
    ok(&home, &["undo", "AH-0001"]);
    assert!(!copy.exists());
}

#[test]
fn ask_works_offline() {
    let (_t, home) = granted();
    let (server, _requests) = model(vec![says("rent is due")]);
    let project = home.join("project");
    ok(&home, &["privacy", "offline", "on"]);
    let ask = [
        "ask",
        "what is here?",
        "--dir",
        project.to_str().unwrap(),
        "--server",
        &server,
    ];
    let out = ok(&home, &ask);
    assert!(out.contains("rent is due"), "{out}");
}

#[test]
fn a_broken_settings_file_counts_as_offline() {
    let (_t, home, path) = needs_network();
    // `setup` stops on a file that is broken when it starts, so the version
    // check of `node` breaks it, before the grants are loaded to plan the run.
    let settings = home.join(".config/mosaic/settings.toml");
    let node = format!(
        "#!/bin/sh\necho 'ai = maybe' > '{}'\necho v22.1.0\n",
        settings.display()
    );
    script(&home.join(".cargo/bin/node"), &node);
    let project = home.join("project");
    let args = ["setup", project.to_str().unwrap(), "--run"];
    let args: Vec<&OsStr> = args.iter().map(OsStr::new).collect();
    let out = text(&answering(&home, &args, path.as_ref(), &["yes\n"]));
    assert!(
        out.contains("offline is on, and these need the network: go, "),
        "{out}"
    );
    assert!(!out.contains("Type yes"), "{out}");
    assert!(!tools_dir(&home).join("asked").exists(), "{out}");
}

/// Every file and folder under `dir`, with what the files hold.
fn listing(dir: &Path) -> Vec<(PathBuf, Vec<u8>)> {
    let mut all = Vec::new();
    for entry in fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            all.extend(listing(&path));
            all.push((path, Vec::new()));
        } else {
            let held = fs::read(&path).unwrap();
            all.push((path, held));
        }
    }
    all.sort();
    all
}

/// The line that starts with `name`, its columns joined by one space.
fn line(out: &str, name: &str) -> String {
    let line = out
        .lines()
        .find(|l| l.starts_with(&format!("  {name} ")))
        .unwrap_or_else(|| panic!("{name}: {out}"));
    line.split_whitespace().collect::<Vec<_>>().join(" ")
}

const PARTS: [&str; 5] = ["history", "snapshots", "index", "caches", "tools"];

#[test]
fn shows_nothing_and_makes_nothing_in_an_empty_home() {
    let (_t, home) = home();
    let out = ok(&home, &["privacy"]);
    let start = "AI: on (a local model, only on this computer)\n\
                 Offline: off (setup --run can download, after your yes)\n\
                 What the model can be given\n";
    assert!(out.starts_with(start), "{out}");
    for name in PARTS {
        assert_eq!(line(&out, name), format!("{name} nothing"), "{out}");
    }
    assert!(!out.contains("AI is off"), "{out}");
    for part in [
        "Kept on this computer, not encrypted\n",
        "Erase with: mosaic privacy erase <name>\n",
        "Offline does not cover",
    ] {
        assert!(out.contains(part), "{part}: {out}");
    }
    assert_eq!(listing(&home), []);
}

#[test]
fn shows_counts_sizes_and_places() {
    let (_t, home) = granted();
    let docs = home.join("docs");
    fs::write(docs.join("tax.txt"), "tax\n").unwrap();
    let rules = home.join("rules.json");
    fs::write(&rules, r#"{"rules":[{"ext":["txt"],"to":"Text"}]}"#).unwrap();
    let [docs_arg, rules] = [&docs, &rules].map(|p| p.to_str().unwrap());
    let o = yes(&home, &["apply", "organise", docs_arg, "--rules", rules]);
    assert_eq!(o.status.code(), Some(0), "{}", text(&o));
    ok(&home, &["undo", "AH-0001"]);
    let data = home.join(".local/share/mosaic");
    let snapshot = Snapshot {
        version: 1,
        project: "/p".into(),
        worktrees: Vec::new(),
    };
    let store = Store::open(&data.join("ledger.db")).unwrap();
    store.save("one", 10, &snapshot).unwrap();
    drop(store);
    let o = yes(&home, &["index", "add", docs_arg]);
    assert_eq!(o.status.code(), Some(0), "{}", text(&o));
    let bin = tools_dir(&home).join("installs/go/1.27.5/bin");
    fs::create_dir_all(&bin).unwrap();
    fs::write(bin.join("go"), vec![0; 84_000]).unwrap();
    tools::record(&tools_dir(&home), "go", "1.27.5", &[bin]).unwrap();
    let cache = home.join(".cache/mosaic/setup");
    fs::create_dir_all(&cache).unwrap();
    fs::write(cache.join("a"), vec![0; 8_100_000]).unwrap();

    let out = ok(&home, &["privacy"]);
    let history = line(&out, "history");
    // Two moves and the undo of one; the other move and the undo can be undone.
    let entries = ok(&home, &["history"]).lines().count();
    assert_eq!(entries, 3);
    assert!(history.starts_with("history 3 actions, "), "{out}");
    assert!(
        history.ends_with("KB ~/.local/share/mosaic/ledger.db"),
        "{out}"
    );
    assert!(history.contains(" can be undone "), "{out}");
    assert_eq!(line(&out, "snapshots"), "snapshots 1 (in the same file)");
    let index = line(&out, "index");
    assert!(index.starts_with("index 1 folder, 2 files "), "{out}");
    assert!(
        index.ends_with("KB ~/.local/share/mosaic/index.db"),
        "{out}"
    );
    assert_eq!(
        line(&out, "caches"),
        "caches setup downloads, logins 8.1 MB ~/.cache/mosaic"
    );
    // The stub mise counts too.
    assert_eq!(
        line(&out, "tools"),
        "tools go 1.27.5 84 KB ~/.local/share/mosaic/tools"
    );
}

#[test]
fn a_damaged_part_does_not_hide_the_rest() {
    let (_t, home) = home();
    let data = home.join(".local/share/mosaic");
    fs::create_dir_all(&data).unwrap();
    fs::write(
        data.join("index.db"),
        "not a database, only words ".repeat(99),
    )
    .unwrap();
    let cache = home.join(".cache/mosaic");
    fs::create_dir_all(&cache).unwrap();
    fs::write(cache.join("a"), "a").unwrap();
    let o = run(&home, &["privacy"]);
    let out = text(&o);
    assert_eq!(o.status.code(), Some(1), "{out}");
    assert!(
        line(&out, "index").starts_with("index cannot be read: "),
        "{out}"
    );
    assert_eq!(line(&out, "history"), "history nothing");
    assert!(line(&out, "caches").contains(" 1 B "), "{out}");
    assert!(out.contains("Erase with: "), "{out}");
}

#[test]
fn a_linked_folder_is_not_shown_as_empty() {
    let (_t, home) = home();
    let elsewhere = home.join("elsewhere");
    fs::create_dir(&elsewhere).unwrap();
    fs::create_dir(home.join(".cache")).unwrap();
    std::os::unix::fs::symlink(&elsewhere, home.join(".cache/mosaic")).unwrap();
    let out = ok(&home, &["privacy"]);
    assert!(line(&out, "caches").contains("size unknown"), "{out}");
}

#[test]
fn showing_does_not_refresh_the_index() {
    let (_t, home) = granted();
    let docs = home.join("docs");
    let o = yes(&home, &["index", "add", docs.to_str().unwrap()]);
    assert_eq!(o.status.code(), Some(0), "{}", text(&o));
    fs::write(docs.join("new.txt"), "a new file\n").unwrap();
    let index = home.join(".local/share/mosaic/index.db");
    let before = fs::read(&index).unwrap();
    let out = ok(&home, &["privacy"]);
    assert!(line(&out, "index").contains("1 folder, 1 file "), "{out}");
    assert!(fs::read(&index).unwrap() == before, "the index was changed");
}

#[test]
fn names_kept_are_escaped() {
    let (_t, home) = home();
    let ledger = home.join("a\x1bb.db");
    fs::write(&ledger, "not a database, only words ".repeat(99)).unwrap();
    let o = run(&home, &["--ledger", ledger.to_str().unwrap(), "privacy"]);
    let out = text(&o);
    assert_eq!(o.status.code(), Some(1), "{out}");
    assert!(!out.contains('\x1b'), "{out:?}");
    assert!(line(&out, "history").ends_with("~/a\\x1bb.db"), "{out}");
}

#[test]
fn showing_does_not_change_the_ledger() {
    let schema = |ledger: &Path| {
        let db = fs::read(ledger).unwrap();
        let text = String::from_utf8_lossy(&db).into_owned();
        (
            text.contains("CREATE TABLE entries"),
            text.contains("CREATE TABLE snapshots"),
        )
    };
    for history in [true, false] {
        let (_t, home) = home();
        let data = home.join(".local/share/mosaic");
        fs::create_dir_all(&data).unwrap();
        let ledger = data.join("ledger.db");
        if history {
            let l = Ledger::open(&ledger).unwrap();
            let call = ToolCall::FilesMove {
                from: "/a".into(),
                to: "/b".into(),
            };
            l.begin(GroupId::new(1), &call).unwrap();
        } else {
            let snapshot = Snapshot {
                version: 1,
                project: "/p".into(),
                worktrees: Vec::new(),
            };
            let store = Store::open(&ledger).unwrap();
            store.save("one", 10, &snapshot).unwrap();
        }
        // Showing does not take the rights of others off it either.
        fs::set_permissions(&ledger, Permissions::from_mode(0o644)).unwrap();
        let before = listing(&home);
        let out = ok(&home, &["privacy"]);
        assert!(listing(&home) == before, "{out}");
        assert_eq!(schema(&ledger), (history, !history));
        let mode = fs::metadata(&ledger).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o644);
        if history {
            assert!(line(&out, "history").starts_with("history 1 action, "));
            assert_eq!(line(&out, "snapshots"), "snapshots nothing");
        } else {
            assert_eq!(line(&out, "history"), "history nothing");
            let row = line(&out, "snapshots");
            assert!(row.starts_with("snapshots 1 "), "{out}");
            assert!(row.ends_with("KB ~/.local/share/mosaic/ledger.db"), "{out}");
        }
    }
}

#[test]
fn a_folder_that_cannot_be_read_says_so() {
    let data = ".local/share/mosaic";
    for (locked, name) in [
        (format!("{data}/tools"), "tools"),
        (format!("{data}/tools/done"), "tools"),
        (format!("{data}/mise"), "tools"),
        (".cache/mosaic".into(), "caches"),
    ] {
        let (_t, home) = home();
        let folder = home.join(&locked);
        fs::create_dir_all(&folder).unwrap();
        fs::set_permissions(&folder, Permissions::from_mode(0o000)).unwrap();
        let o = run(&home, &["privacy"]);
        fs::set_permissions(&folder, Permissions::from_mode(0o700)).unwrap();
        let out = text(&o);
        assert_eq!(o.status.code(), Some(1), "{locked}: {out}");
        let cannot = format!("{name} cannot be read: ");
        assert!(line(&out, name).starts_with(&cannot), "{locked}: {out}");
    }
    // A file where the folder belongs.
    let (_t, home) = home();
    fs::create_dir(home.join(".cache")).unwrap();
    fs::write(home.join(".cache/mosaic"), "a").unwrap();
    let o = run(&home, &["privacy"]);
    assert_eq!(o.status.code(), Some(1), "{}", text(&o));
    let row = line(&text(&o), "caches");
    assert!(row.starts_with("caches cannot be read: "), "{row}");
}

#[test]
fn a_broken_settings_file_still_shows_the_rest() {
    let (_t, home) = home();
    let conf = home.join(".config/mosaic");
    fs::create_dir_all(&conf).unwrap();
    fs::write(conf.join("settings.toml"), "ofline = true\n").unwrap();
    let o = run(&home, &["privacy"]);
    let out = text(&o);
    assert_eq!(o.status.code(), Some(1), "{out}");
    for part in ["settings.toml", "ofline", "What the model can be given\n"] {
        assert!(out.contains(part), "{part}: {out}");
    }
    assert!(!out.contains("AI: "), "{out}");
    for name in PARTS {
        assert_eq!(line(&out, name), format!("{name} nothing"), "{out}");
    }
}

#[test]
fn showing_reads_what_is_still_in_the_side_file() {
    let (_t, home) = home();
    // Characters that mean something in a URI.
    let ledger = home.join("a b?c#d%41.db");
    let l = Ledger::open(&ledger).unwrap();
    let call = ToolCall::FilesMove {
        from: "/a".into(),
        to: "/b".into(),
    };
    l.begin(GroupId::new(1), &call).unwrap();
    let args = ["--ledger", ledger.to_str().unwrap(), "privacy"];
    let held = ok(&home, &args);
    assert!(line(&held, "history").contains("1 action, "), "{held}");
    drop(l);
    let closed = ok(&home, &args);
    assert!(line(&closed, "history").contains("1 action, "), "{closed}");
}

/// Each part with the word that only its files hold.
const MARKED: [(&str, &str); 5] = [
    ("history", "histmark"),
    ("snapshots", "snapmark"),
    ("index", "indexmark"),
    ("caches", "cachemark"),
    ("tools", "toolmark"),
];

/// Whether a name or a byte below MOSAIC's folders holds `word`.
fn kept(home: &Path, word: &str) -> bool {
    [".local/share/mosaic", ".cache/mosaic"]
        .iter()
        .map(|d| home.join(d))
        .filter(|d| d.is_dir())
        .flat_map(|d| listing(&d))
        .any(|(path, held)| {
            path.to_string_lossy().contains(word) || String::from_utf8_lossy(&held).contains(word)
        })
}

/// `granted`, with every part filled.
fn filled() -> (TempDir, PathBuf) {
    let (t, home) = granted();
    let docs = home.join("docs");
    fs::write(docs.join("rent.txt"), "indexmark is due\n").unwrap();
    let o = yes(&home, &["index", "add", docs.to_str().unwrap()]);
    assert_eq!(o.status.code(), Some(0), "{}", text(&o));
    let data = home.join(".local/share/mosaic");
    let ledger = Ledger::open(&data.join("ledger.db")).unwrap();
    let call = ToolCall::FilesMove {
        from: "/a/histmark".into(),
        to: "/b".into(),
    };
    record(&ledger, &call, true);
    let snapshot = Snapshot {
        version: 1,
        project: "/p".into(),
        worktrees: Vec::new(),
    };
    let store = Store::open(&data.join("ledger.db")).unwrap();
    store.save("snapmark", 10, &snapshot).unwrap();
    let cache = home.join(".cache/mosaic/setup");
    fs::create_dir_all(&cache).unwrap();
    fs::write(cache.join("cachemark"), "cachemark").unwrap();
    let bin = tools_dir(&home).join("installs/go/1.27.5/bin");
    fs::create_dir_all(&bin).unwrap();
    fs::write(bin.join("go"), "toolmark").unwrap();
    tools::record(&tools_dir(&home), "go", "1.27.5", &[bin]).unwrap();
    for (_, word) in MARKED {
        assert!(kept(&home, word), "{word} was never there");
    }
    (t, home)
}

fn record(ledger: &Ledger, call: &ToolCall, finished: bool) {
    let id = ledger.begin(GroupId::new(1), call).unwrap();
    if finished {
        let outcome = mosaic_ledger::Outcome {
            status: mosaic_ledger::Status::Done,
            before: serde_json::Value::Null,
            after: serde_json::Value::Null,
            can_undo: true,
            why_not: None,
        };
        ledger.finish(id, outcome).unwrap();
    }
}

/// `privacy erase <what>` on a terminal, typing `answer`.
fn erase(home: &Path, what: &str, answer: &str) -> Output {
    let args = ["privacy", "erase", what].map(OsStr::new);
    answering(home, &args, PATH.as_ref(), &[answer])
}

fn said_line(out: &str, line: &str) -> bool {
    out.lines().any(|l| l == line)
}

#[test]
fn each_part_goes_and_the_others_stay() {
    for (part, word) in MARKED {
        let (_t, home) = filled();
        let o = erase(&home, part, "yes\n");
        let out = text(&o);
        assert_eq!(o.status.code(), Some(0), "{part}: {out}");
        assert!(said_line(&out, &format!("erased: {part}")), "{out}");
        for (other, held) in MARKED {
            assert_eq!(kept(&home, held), held != word, "{part}, {other}: {out}");
        }
        let shown = ok(&home, &["privacy"]);
        for (other, _) in MARKED {
            let gone = line(&shown, other) == format!("{other} nothing");
            assert_eq!(gone, other == part, "{part}, {other}: {shown}");
        }
    }
}

#[test]
fn all_erases_everything_but_what_protects_you() {
    let (_t, home) = filled();
    let secret = home.join("docs/secret");
    ok(&home, &["index", "exclude", secret.to_str().unwrap()]);
    ok(&home, &["privacy", "ai", "off"]);
    ok(&home, &["privacy", "offline", "on"]);
    let conf = listing(&home.join(".config/mosaic"));
    let project = listing(&home.join("project"));
    let docs = listing(&home.join("docs"));
    let shown = ok(&home, &["privacy"]);

    let o = erase(&home, "all", "yes\n");
    let out = text(&o);
    assert_eq!(o.status.code(), Some(0), "{out}");
    // The prompt counts and measures what `privacy` showed.
    for part in ["history", "index"] {
        assert_eq!(line(&out, part), line(&shown, part), "{out}");
    }
    for part in [
        "Projects that use them",
        "logins that steps saved there go",
        "They can no longer be restored",
        "your files and exclusions stay",
        "stop any mosaic started with another --ledger.",
        "This cannot be undone. Your own files, folder permissions, switches and index \
         exclusions stay.",
        "The tools MOSAIC installed, and mise, are removed.",
    ] {
        assert!(out.contains(part), "{part}: {out}");
    }
    for (part, word) in MARKED {
        assert!(said_line(&out, &format!("erased: {part}")), "{out}");
        assert!(!kept(&home, word), "{word}: {out}");
    }
    assert_eq!(listing(&home.join(".config/mosaic")), conf);
    assert_eq!(listing(&home.join("project")), project);
    assert_eq!(listing(&home.join("docs")), docs);
    let listed = ok(&home, &["index"]);
    assert!(listed.contains("excluded: "), "{listed}");
}

#[test]
fn anything_but_yes_erases_nothing() {
    let (_t, home) = filled();
    for answer in ["y\n", "YES\n", " yes\n", "\n", "no\n"] {
        let o = erase(&home, "all", answer);
        let out = text(&o);
        assert_eq!(o.status.code(), Some(1), "{answer:?}: {out}");
        assert!(out.contains("Nothing was erased."), "{out}");
        for (_, word) in MARKED {
            assert!(kept(&home, word), "{answer:?}, {word}");
        }
    }
}

#[test]
fn a_pipe_cannot_erase() {
    let (_t, home) = filled();
    let o = run(&home, &["privacy", "erase", "all"]);
    assert_eq!(o.status.code(), Some(1), "{}", text(&o));
    assert!(text(&o).contains("needs a terminal"), "{}", text(&o));
    for (_, word) in MARKED {
        assert!(kept(&home, word), "{word}");
    }
}

#[test]
fn nothing_to_erase_asks_nothing() {
    let (_t, home) = home();
    for what in ["index", "history", "snapshots", "caches", "tools", "all"] {
        // No stub mise, which would be something to erase.
        let args = ["privacy", "erase", what].map(OsStr::new);
        let o = refusing_without_mise(&home, &args, PATH.as_ref());
        let out = text(&o);
        assert_eq!(o.status.code(), Some(0), "{what}: {out}");
        assert_eq!(out, "Nothing to erase.\n", "{what}");
    }
    assert_eq!(listing(&home), []);
}

#[test]
fn a_running_mosaic_stops_an_erase() {
    let (_t, home) = filled();
    let held = fs::File::open(home.join(".local/share/mosaic")).unwrap();
    held.lock().unwrap();
    for what in ["index", "history", "snapshots", "caches", "tools", "all"] {
        let o = erase(&home, what, "yes\n");
        let out = text(&o);
        assert_eq!(o.status.code(), Some(1), "{what}: {out}");
        assert!(out.contains("another mosaic"), "{out}");
        assert!(!out.contains("Type yes"), "{out}");
    }
    for (_, word) in MARKED {
        assert!(kept(&home, word), "{word}");
    }
}

fn install() -> ToolCall {
    ToolCall::ToolInstall {
        dir: "/p".into(),
        tool: "go".into(),
        version: "1.27.5".into(),
    }
}

#[test]
fn the_prompt_says_how_many_actions_can_still_be_undone() {
    let (_t, home) = home();
    let data = home.join(".local/share/mosaic");
    fs::create_dir_all(&data).unwrap();
    let ledger = Ledger::open(&data.join("ledger.db")).unwrap();
    let call = ToolCall::FilesMove {
        from: "/a".into(),
        to: "/b".into(),
    };
    record(&ledger, &call, true);
    // Left unfinished: a move cannot be undone then, an install can.
    record(&ledger, &call, false);
    record(&ledger, &install(), false);
    drop(ledger);
    let o = erase(&home, "history", "no\n");
    let out = text(&o);
    assert!(out.contains("3 actions, 2 can be undone"), "{out}");
    assert!(out.contains("never can be again"), "{out}");
    // Only what is there is listed.
    assert!(!out.contains("snapshots"), "{out}");
}

#[test]
fn undo_after_erased_tools_says_already_undone() {
    let (_t, home) = filled();
    let data = home.join(".local/share/mosaic");
    let ledger = Ledger::open(&data.join("ledger.db")).unwrap();
    record(&ledger, &install(), true);
    record(&ledger, &install(), false);
    drop(ledger);
    let o = erase(&home, "tools", "yes\n");
    assert_eq!(o.status.code(), Some(0), "{}", text(&o));
    for id in ["AH-0002", "AH-0003"] {
        let o = run(&home, &["undo", id]);
        assert_eq!(o.status.code(), Some(1), "{}", text(&o));
        assert!(text(&o).contains("already undone"), "{id}: {}", text(&o));
    }
}

/// Puts a link to a folder with one file where the caches belong.
fn linked_cache(home: &Path) -> PathBuf {
    let elsewhere = home.join("elsewhere");
    fs::create_dir(&elsewhere).unwrap();
    fs::write(elsewhere.join("mine"), "mine").unwrap();
    fs::create_dir_all(home.join(".cache")).unwrap();
    std::os::unix::fs::symlink(&elsewhere, home.join(".cache/mosaic")).unwrap();
    elsewhere
}

#[test]
fn a_linked_cache_is_not_followed() {
    let (_t, home) = home();
    let elsewhere = linked_cache(&home);
    let o = erase(&home, "caches", "yes\n");
    let out = text(&o);
    assert_eq!(o.status.code(), Some(1), "{out}");
    let why = format!(
        "not erased: caches: {} is a link; erase what it leads to yourself",
        home.join(".cache/mosaic").display()
    );
    assert!(said_line(&out, &why), "{out}");
    assert!(!said_line(&out, "erased: caches"), "{out}");
    assert_eq!(fs::read_to_string(elsewhere.join("mine")).unwrap(), "mine");
}

#[test]
fn all_goes_on_after_a_failure() {
    let (_t, home) = filled();
    fs::remove_dir_all(home.join(".cache/mosaic")).unwrap();
    linked_cache(&home);
    let o = erase(&home, "all", "yes\n");
    let out = text(&o);
    assert_eq!(o.status.code(), Some(1), "{out}");
    assert!(out.contains("\nnot erased: caches: "), "{out}");
    for (part, word) in MARKED {
        if part != "caches" {
            assert!(said_line(&out, &format!("erased: {part}")), "{out}");
            assert!(!kept(&home, word), "{word}: {out}");
        }
    }
}

/// A process of its own on the ledger: `sql`, then it holds a read until dropped.
struct Sql(std::process::Child);

impl Sql {
    fn hold(home: &Path, sql: &str) -> Sql {
        let code = "import sqlite3, sys\n\
                    c = sqlite3.connect(sys.argv[1], isolation_level=None)\n\
                    c.executescript(sys.argv[2])\n\
                    c.execute('BEGIN')\n\
                    c.execute('SELECT count(*) FROM entries').fetchone()\n\
                    print(flush=True)\n\
                    sys.stdin.read()\n";
        let mut child = Command::new("/usr/bin/python3")
            .args(["-I", "-c", code])
            .arg(home.join(".local/share/mosaic/ledger.db"))
            .arg(sql)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .expect("python3");
        let mut ready = [0];
        child
            .stdout
            .as_mut()
            .unwrap()
            .read_exact(&mut ready)
            .unwrap();
        Sql(child)
    }
}

impl Drop for Sql {
    fn drop(&mut self) {
        drop(self.0.stdin.take());
        let _ = self.0.wait();
    }
}

#[test]
fn a_damaged_ledger_does_not_stop_the_other_parts() {
    let (_t, home) = filled();
    let data = home.join(".local/share/mosaic");
    for side in ["ledger.db-wal", "ledger.db-shm"] {
        let _ = fs::remove_file(data.join(side));
    }
    let damaged = "not a database, only words ".repeat(99);
    fs::write(data.join("ledger.db"), &damaged).unwrap();

    let held = fs::File::open(&data).unwrap();
    held.lock().unwrap();
    let out = text(&erase(&home, "all", "yes\n"));
    assert!(out.contains("another mosaic"), "{out}");
    assert!(!out.contains("erased: "), "{out}");
    drop(held);

    let o = erase(&home, "all", "yes\n");
    let out = text(&o);
    assert_eq!(o.status.code(), Some(1), "{out}");
    for part in ["caches", "index"] {
        assert!(said_line(&out, &format!("erased: {part}")), "{out}");
    }
    for part in [
        "\nnot erased: history: ",
        "\nnot erased: snapshots: ",
        "\nerased: tools, but the history could not be marked: ",
    ] {
        assert!(out.contains(part), "{part}: {out}");
    }
    for word in ["cachemark", "indexmark", "toolmark"] {
        assert!(!kept(&home, word), "{word}: {out}");
    }
    assert_eq!(fs::read_to_string(data.join("ledger.db")).unwrap(), damaged);
}

#[test]
fn what_cannot_be_counted_is_not_erased() {
    let (_t, home) = filled();
    drop(Sql::hold(&home, "UPDATE snapshots SET data = 'x';"));
    let index = home.join(".local/share/mosaic/index.db");
    let damaged = "not a database, only words ".repeat(99);
    fs::write(&index, &damaged).unwrap();
    for part in ["snapshots", "index"] {
        let o = erase(&home, part, "yes\n");
        let out = text(&o);
        assert_eq!(o.status.code(), Some(1), "{out}");
        assert!(!out.contains("Type yes"), "{out}");
        assert!(line(&out, part).contains(" cannot be read: "), "{out}");
        assert!(said_line(&out, "Nothing was erased."), "{out}");
    }
    assert!(kept(&home, "snapmark"));
    assert_eq!(fs::read_to_string(&index).unwrap(), damaged);
}

#[test]
fn text_left_beside_the_ledger_is_not_called_nothing() {
    for (part, word) in [("history", "histmark"), ("snapshots", "snapmark")] {
        let (_t, home) = filled();
        let reader = Sql::hold(&home, "");
        for run in ["first", "again"] {
            let o = erase(&home, part, "yes\n");
            let out = text(&o);
            assert_eq!(o.status.code(), Some(1), "{part}, {run}: {out}");
            assert!(out.contains(&format!("not erased: {part}: ")), "{out}");
            assert!(out.contains("still beside it"), "{out}");
            assert!(!out.contains("Nothing to erase"), "{out}");
        }
        drop(reader);
        let o = erase(&home, part, "yes\n");
        assert_eq!(o.status.code(), Some(0), "{}", text(&o));
        assert!(text(&o).contains("Nothing to erase."), "{}", text(&o));
        assert!(!kept(&home, word), "{word}");
    }
}

#[test]
fn hints_repeat_the_file_flags() {
    let (_t, home, path) = needs_network();
    let grants = home.join(".config/mosaic/grants.toml");
    let grants = grants.to_str().unwrap();
    ok(&home, &["privacy", "ai", "off"]);
    ok(&home, &["privacy", "offline", "on"]);
    let o = run(&home, &["--grants", grants, "ask", "what?"]);
    assert_eq!(
        text(&o),
        format!(
            "AI is off. Turn it on with: mosaic privacy ai on --grants '{grants}'. To find \
             words in indexed folders: mosaic search --grants '{grants}'\n"
        )
    );
    let project = home.join("project");
    let args = [
        "--grants",
        grants,
        "setup",
        project.to_str().unwrap(),
        "--run",
    ];
    let args: Vec<&OsStr> = args.iter().map(OsStr::new).collect();
    let out = text(&answering(&home, &args, path.as_ref(), &["yes\n"]));
    let hint = format!("Turn it off with: mosaic privacy offline off --grants '{grants}'\n");
    assert!(out.contains(&hint), "{out}");
}

#[test]
fn offline_turned_off_during_a_run_still_blocks_it() {
    let (_t, home, path) = needs_network();
    ok(&home, &["privacy", "offline", "on"]);
    let settings = home.join(".config/mosaic/settings.toml");
    let node = format!(
        "#!/bin/sh\necho 'offline = false' > '{}'\necho v22.1.0\n",
        settings.display()
    );
    script(&home.join(".cargo/bin/node"), &node);
    let project = home.join("project");
    let args = ["setup", project.to_str().unwrap(), "--run"];
    let args: Vec<&OsStr> = args.iter().map(OsStr::new).collect();
    let out = text(&answering(&home, &args, path.as_ref(), &["yes\n"]));
    assert!(
        out.contains("offline is on, and these need the network: go, "),
        "{out}"
    );
    assert!(!out.contains("Type yes"), "{out}");
    assert!(!tools_dir(&home).join("asked").exists(), "{out}");
}

/// What a killed `index add` leaves: a hot journal beside the index.
fn interrupt(index: &Path) {
    let code = "import os, sqlite3, sys\n\
                c = sqlite3.connect(sys.argv[1], isolation_level=None)\n\
                c.execute('PRAGMA cache_size=1')\n\
                c.execute('BEGIN')\n\
                c.execute('CREATE TABLE half(x)')\n\
                c.executemany('INSERT INTO half VALUES (?)', [('x' * 4000,)] * 200)\n\
                os._exit(0)\n";
    let done = Command::new("/usr/bin/python3")
        .args(["-I", "-c", code])
        .arg(index)
        .status()
        .expect("python3");
    assert!(done.success());
    assert!(index.with_file_name("index.db-journal").exists());
}

#[test]
fn an_interrupted_index_is_said_and_can_be_erased() {
    let (_t, home) = filled();
    let index = home.join(".local/share/mosaic/index.db");
    interrupt(&index);
    let o = run(&home, &["privacy"]);
    let out = text(&o);
    assert_eq!(o.status.code(), Some(1), "{out}");
    assert!(
        line(&out, "index").starts_with("index cannot be read: an interrupted write was found "),
        "{out}"
    );
    assert!(said_line(&out, "Repair it with: mosaic index"), "{out}");
    let o = erase(&home, "index", "yes\n");
    let out = text(&o);
    assert_eq!(o.status.code(), Some(0), "{out}");
    assert!(said_line(&out, "erased: index"), "{out}");
    assert!(!kept(&home, "indexmark"), "{out}");

    let (_t, home) = filled();
    interrupt(&home.join(".local/share/mosaic/index.db"));
    ok(&home, &["index"]);
    let shown = ok(&home, &["privacy"]);
    assert!(
        line(&shown, "index").starts_with("index 1 folder"),
        "{shown}"
    );
}

#[test]
fn nothing_but_unreadable_databases_is_not_asked_about() {
    let (_t, home) = home();
    let data = home.join(".local/share/mosaic");
    fs::create_dir_all(&data).unwrap();
    let damaged = "not a database, only words ".repeat(99);
    fs::write(data.join("index.db"), &damaged).unwrap();
    let o = erase(&home, "index", "yes\n");
    let out = text(&o);
    assert_eq!(o.status.code(), Some(1), "{out}");
    assert!(!out.contains("Type yes"), "{out}");
    for part in [
        "  index       cannot be read: ",
        "~/.local/share/mosaic/index.db\n",
        "Nothing was erased.",
    ] {
        assert!(out.contains(part), "{part}: {out}");
    }
    assert_eq!(fs::read_to_string(data.join("index.db")).unwrap(), damaged);
}

#[test]
fn kept_exclusions_are_said() {
    let (_t, home) = filled();
    let said = "Index exclusions are kept, in ~/.local/share/mosaic/index.db";
    let shown = ok(&home, &["privacy"]);
    assert!(!shown.contains("exclusions are kept"), "{shown}");
    let docs = home.join("docs/private");
    ok(&home, &["index", "exclude", docs.to_str().unwrap()]);
    let shown = ok(&home, &["privacy"]);
    assert!(shown.contains(said), "{shown}");
    let o = erase(&home, "index", "yes\n");
    assert_eq!(o.status.code(), Some(0), "{}", text(&o));
    let shown = ok(&home, &["privacy"]);
    assert_eq!(line(&shown, "index"), "index nothing");
    assert!(shown.contains(said), "{shown}");
}
