use mosaic_broker::grants::Grants;
use mosaic_contracts::ReadCall;
use mosaic_planner::scope::{Refusal, Scope};
use mosaic_planner::{run_read, Read};
use mosaic_workspace::{capture, Program, Store};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, Instant};
use tempfile::TempDir;

struct Fx {
    _tmp: TempDir,
    base: PathBuf,
}

impl Fx {
    fn new() -> Fx {
        let tmp = tempfile::tempdir().unwrap();
        let base = tmp.path().canonicalize().unwrap();
        Fx { _tmp: tmp, base }
    }
    fn write(&self, name: &str, text: &str) {
        let p = self.base.join(name);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(p, text).unwrap();
    }
    /// A repository at `name` with everything in it committed.
    fn repo(&self, name: &str, files: &[(&str, &str)]) -> PathBuf {
        let dir = self.base.join(name);
        for (f, text) in files {
            self.write(&format!("{name}/{f}"), text);
        }
        git(&dir, &["init", "-q", "-b", "main"]);
        git(&dir, &["add", "-f", "."]);
        git(&dir, &["commit", "-qm", "first commit"]);
        dir
    }
    fn grants(&self) -> Grants {
        let file = self.base.join("grants.toml");
        fs::write(&file, format!("[grants]\nread = [{:?}]\n", self.base)).unwrap();
        Grants::load(&file).unwrap()
    }
    fn db(&self) -> PathBuf {
        self.base.join("l.db")
    }
    fn scope(&self, dir: &str) -> Scope {
        Scope::new(self.grants(), &self.base.join(dir), &self.db()).unwrap()
    }
    fn save(&self, dir: &str, name: &str) {
        let s = capture(&self.grants(), &self.base.join(dir)).unwrap();
        Store::open(&self.db()).unwrap().save(name, 0, &s).unwrap();
    }
}

fn git(dir: &Path, args: &[&str]) {
    let ok = Command::new("git")
        .arg("-C")
        .arg(dir)
        .args(["-c", "user.name=t", "-c", "user.email=t@t"])
        .args(args)
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .output()
        .unwrap();
    assert!(ok.status.success(), "{ok:?}");
}

fn run(s: &Scope, call: ReadCall) -> Result<Read, Refusal> {
    run_read(s, &call, Instant::now() + Duration::from_secs(60))
}

fn ok(s: &Scope, call: ReadCall) -> Read {
    run(s, call).unwrap_or_else(|e| panic!("{e}"))
}

fn why(s: &Scope, call: ReadCall) -> String {
    match run(s, call) {
        Err(Refusal::Missing(w)) => w,
        Err(e) => panic!("{e}"),
        Ok(r) => panic!("read: {}", r.content),
    }
}

const GIT_CALLS: [ReadCall; 3] = [ReadCall::GitStatus, ReadCall::GitLog, ReadCall::GitDiff];

fn restore(id: &str) -> ReadCall {
    ReadCall::RestoreReport {
        snapshot: id.into(),
    }
}

#[test]
fn excluded_files_never_reach_the_model() {
    let fx = Fx::new();
    let secrets = [".env", "id_rsa", "sub/server.key"];
    let mut files = vec![("app.rs", "old\n")];
    files.extend(secrets.map(|f| (f, "SECRET-OLD\n")));
    let dir = fx.repo("p", &files);
    for f in secrets {
        fx.write(&format!("p/{f}"), "SECRET-NEW\n");
    }
    fx.write("p/app.rs", "changed line\n");
    fx.write("p/.env.local", "SECRET-UNTRACKED\n");
    let s = fx.scope("p");
    for call in GIT_CALLS {
        let r = ok(&s, call.clone());
        assert!(!r.content.contains("SECRET"), "{call:?}: {}", r.content);
        assert!(r.content.contains("app.rs"), "{call:?}: {}", r.content);
    }
    let diff = ok(&s, ReadCall::GitDiff);
    assert!(diff.content.contains("+changed line"));
    assert!(diff.content.contains("excluded, not shown: .env\n"));
    assert_eq!(diff.sources, ["git diff"]);
    for call in [ReadCall::GitStatus, ReadCall::GitLog] {
        let c = ok(&s, call).content;
        for f in [".env", "id_rsa", "server.key"] {
            assert!(!c.contains(f), "{c}");
        }
    }
    let status = ok(&s, ReadCall::GitStatus);
    assert!(status.content.starts_with("branch: main\n"));
    assert_eq!(status.sources, ["git status"]);
    let log = ok(&s, ReadCall::GitLog);
    assert!(log.content.contains("first commit"));
    assert_eq!(log.sources, ["git log"]);
    // Only excluded changes: no second git call, which would diff everything.
    git(&dir, &["checkout", "--", "app.rs"]);
    let c = ok(&s, ReadCall::GitDiff).content;
    assert!(!c.contains("SECRET") && !c.contains("@@"), "{c}");
}

#[test]
fn deleted_and_hard_linked_secrets_show_no_content() {
    let fx = Fx::new();
    let dir = fx.repo("p", &[(".env", "SECRET-ENV\n"), ("notes", "n\n")]);
    fs::remove_file(dir.join(".env")).unwrap();
    let c = ok(&fx.scope("p"), ReadCall::GitDiff).content;
    assert!(!c.contains("SECRET") && c.contains(".env"), "{c}");

    fx.write("p/.env", "SECRET-ENV\n");
    fs::remove_file(dir.join("notes")).unwrap();
    fs::hard_link(dir.join(".env"), dir.join("notes")).unwrap();
    let c = ok(&fx.scope("p"), ReadCall::GitDiff).content;
    assert!(!c.contains("SECRET"), "{c}");
}

/// A literal pathspec still matches everything under it, when it was a folder
/// or became one.
#[test]
fn a_file_and_folder_swap_does_not_carry_a_secret() {
    let fx = Fx::new();
    let dir = fx.repo("p", &[("a/.env", "SECRET-A\n"), ("b", "b\n")]);
    fs::remove_dir_all(dir.join("a")).unwrap();
    fx.write("p/a", "now a file\n");
    fs::remove_file(dir.join("b")).unwrap();
    fx.write("p/b/.env", "SECRET-B\n");
    git(&dir, &["add", "-Af", "."]);
    let c = ok(&fx.scope("p"), ReadCall::GitDiff).content;
    assert!(!c.contains("SECRET"), "{c}");
}

#[test]
fn pathspec_magic_in_a_name_is_literal() {
    let fx = Fx::new();
    let dir = fx.repo("p", &[(":(glob)**", "x\n"), (".env", "SECRET-OLD\n")]);
    fs::write(dir.join(":(glob)**"), "y\n").unwrap();
    fx.write("p/.env", "SECRET-NEW\n");
    let c = ok(&fx.scope("p"), ReadCall::GitDiff).content;
    assert!(c.contains("+y") && !c.contains("SECRET"), "{c}");
}

#[test]
fn a_config_that_runs_programs_is_named() {
    let fx = Fx::new();
    let dir = fx.repo("p", &[("a", "a\n")]);
    git(&dir, &["config", "diff.external", "touch ran"]);
    let s = fx.scope("p");
    for call in GIT_CALLS {
        assert!(why(&s, call).contains("diff.external"));
    }
    assert!(!dir.join("ran").exists());
}

#[test]
fn no_commits_and_plain_folders_explain() {
    let fx = Fx::new();
    let dir = fx.base.join("empty");
    fs::create_dir(&dir).unwrap();
    git(&dir, &["init", "-q"]);
    let s = fx.scope("empty");
    for call in GIT_CALLS {
        assert_eq!(why(&s, call), "repository has no commits yet");
    }
    fx.write("plain/a", "a");
    let s = fx.scope("plain");
    let more = [ReadCall::SnapshotList, restore("S-0001")];
    for call in GIT_CALLS.into_iter().chain(more) {
        assert_eq!(
            why(&s, call),
            "this folder is not the root of a git repository"
        );
    }
}

#[test]
fn status_names_other_worktrees_and_caps_a_long_diff() {
    let fx = Fx::new();
    let dir = fx.repo("p", &[("big", "x\n")]);
    git(&dir, &["worktree", "add", "-q", "-b", "side", "../side"]);
    fx.write("p/big", &"line\n".repeat(20_000));
    let s = fx.scope("p");
    let c = ok(&s, ReadCall::GitStatus).content;
    let side = format!("other worktree: {}\n", fx.base.join("side").display());
    assert!(c.contains(&side) && c.contains(" M big\n"), "{c}");
    let c = ok(&s, ReadCall::GitDiff).content;
    assert!(c.len() <= 64 * 1024 + 16 && c.ends_with("[cut off]"));
}

#[test]
fn snapshots_of_this_project_only() {
    let fx = Fx::new();
    fx.repo("p", &[("app.rs", "a\n"), (".env", "e\n")]);
    fx.repo("q", &[("q", "q\n")]);
    let s = fx.scope("p");

    let r = ok(&s, ReadCall::SnapshotList);
    assert_eq!(r.content, "no snapshots saved\n");
    assert_eq!(r.sources, ["snapshot list"]);
    assert!(why(&s, restore("S-0001")).contains("no snapshot"));
    assert!(!fx.db().exists());

    fx.write("p/app.rs", "changed\n");
    fx.write("p/.env", "changed\n");
    fx.save("p", "mine");
    fx.save("q", "theirs");

    let r = ok(&s, ReadCall::SnapshotList);
    assert!(
        r.content.contains("mine") && !r.content.contains("theirs"),
        "{}",
        r.content
    );
    assert_eq!(r.sources, ["S-0001"]);

    let r = ok(&s, restore("S-0001"));
    assert!(
        r.content.contains("edit app.rs: still there"),
        "{}",
        r.content
    );
    assert!(!r.content.contains(".env"), "{}", r.content);
    assert_eq!(r.sources, ["S-0001"]);

    // Another project's snapshot reads like a missing one.
    assert_eq!(
        why(&s, restore("S-0002")),
        "no snapshot S-0002 of this project"
    );
    assert_eq!(
        why(&s, restore("S-0009")),
        "no snapshot S-0009 of this project"
    );
    assert!(why(&s, restore("x\u{1b}")).contains("invalid snapshot id"));
}

#[test]
fn a_virtual_environment_stays_hidden_after_its_files_are_gone() {
    let fx = Fx::new();
    let files = [
        ("env/pyvenv.cfg", "home = x\n"),
        ("env/s.py", "SECRET-VENV\n"),
        ("app.rs", "a\n"),
    ];
    let dir = fx.repo("p", &files);
    fx.write("p/env/s.py", "SECRET-VENV edited\n");
    fx.save("p", "mine");
    fs::remove_file(dir.join("env/s.py")).unwrap();
    let c = ok(&fx.scope("p"), ReadCall::GitDiff).content;
    assert!(!c.contains("SECRET"), "{c}");
    let c = ok(&fx.scope("p"), restore("S-0001")).content;
    assert!(!c.contains("s.py"), "{c}");

    fs::remove_dir_all(dir.join("env")).unwrap();
    let c = ok(&fx.scope("p"), ReadCall::GitDiff).content;
    assert!(!c.contains("SECRET"), "{c}");
    for call in [ReadCall::GitStatus, restore("S-0001")] {
        let c = ok(&fx.scope("p"), call.clone()).content;
        assert!(!c.contains("s.py"), "{call:?}: {c}");
    }

    // pyvenv.cfg gone but the file still there, changed.
    fx.write("p/env/s.py", "SECRET-NEW\n");
    let c = ok(&fx.scope("p"), ReadCall::GitDiff).content;
    assert!(!c.contains("SECRET"), "{c}");
}

#[test]
fn a_deleted_ledger_or_grants_file_shows_no_content() {
    let fx = Fx::new();
    let files = [
        ("state/ledger.db", "SECRET-LEDGER\n"),
        ("grants.toml", "[grants]\n# SECRET-GRANTS\n"),
        ("app.rs", "a\n"),
    ];
    let dir = fx.repo("p", &files);
    let text = format!("[grants]\nread = [{:?}]\n# SECRET-GRANTS\n", fx.base);
    fs::write(dir.join("grants.toml"), text).unwrap();
    let mut grants = Grants::load(&dir.join("grants.toml")).unwrap();
    grants.protect(dir.join("state/ledger.db"));
    fs::remove_file(dir.join("grants.toml")).unwrap();
    fs::remove_file(dir.join("state/ledger.db")).unwrap();
    let s = Scope::new(grants, &dir, &fx.db()).unwrap();
    let c = ok(&s, ReadCall::GitDiff).content;
    assert!(!c.contains("SECRET"), "{c}");
}

#[test]
fn log_output_encoding_cannot_hide_a_name() {
    let fx = Fx::new();
    let dir = fx.repo("p", &[(".env", "e\n"), ("app.rs", "a\n")]);
    git(&dir, &["config", "i18n.logOutputEncoding", "UTF-16LE"]);
    let c = ok(&fx.scope("p"), ReadCall::GitLog).content;
    assert!(!c.contains(".env"), "{c:?}");
    assert!(
        c.contains("first commit") && c.contains("  app.rs\n"),
        "{c:?}"
    );
}

#[test]
fn restore_report_leaves_out_excluded_folders() {
    let fx = Fx::new();
    let dir = fx.repo("p", &[("app.rs", "a\n")]);
    let mut s = capture(&fx.grants(), &dir).unwrap();
    let programs = &mut s.worktrees[0].state.as_mut().unwrap().programs;
    for (name, folder) in [("hidden-one", "p/.ssh"), ("shown-one", "p/src")] {
        programs.push(Program {
            name: name.into(),
            folder: fx.base.join(folder).into(),
        });
    }
    Store::open(&fx.db()).unwrap().save("x", 0, &s).unwrap();
    git(&dir, &["worktree", "add", "-q", "-b", "a", "../.aws/wt"]);
    git(&dir, &["worktree", "add", "-q", "-b", "b", "../side"]);
    let c = ok(&fx.scope("p"), restore("S-0001")).content;
    assert!(c.contains("shown-one") && c.contains("side"), "{c}");
    assert!(!c.contains("hidden-one") && !c.contains(".aws"), "{c}");
}

#[test]
fn a_cut_snapshot_line_is_not_a_source() {
    let fx = Fx::new();
    fx.repo("p", &[("app.rs", "a\n")]);
    let name = "n".repeat(3000);
    for _ in 0..30 {
        fx.save("p", &name);
    }
    let r = ok(&fx.scope("p"), ReadCall::SnapshotList);
    assert!(r.content.ends_with("[cut off]"));
    let whole = r.content.lines().filter(|l| l.ends_with("/p")).count();
    assert_eq!(r.sources.len(), whole);
}

#[test]
fn a_virtual_environment_removed_from_a_linked_worktree_stays_hidden() {
    let fx = Fx::new();
    let files = [("env/pyvenv.cfg", "home = x\n"), ("env/s.py", "a\n")];
    let dir = fx.repo("p", &files);
    git(&dir, &["worktree", "add", "-q", "-b", "side", "../side"]);
    fx.write("side/env/s.py", "edited\n");
    fx.save("p", "mine");
    fs::remove_dir_all(fx.base.join("side/env")).unwrap();
    let c = ok(&fx.scope("p"), restore("S-0001")).content;
    assert!(!c.contains("s.py"), "{c}");
}

#[test]
fn an_untracked_file_is_a_change() {
    let fx = Fx::new();
    fx.repo("p", &[("a", "a\n")]);
    fx.write("p/new\u{1b}.rs", "x\n");
    let c = ok(&fx.scope("p"), ReadCall::GitDiff).content;
    assert!(!c.contains("no changes") && !c.contains('\u{1b}'), "{c}");
    assert!(
        c.starts_with("new untracked files, not in the diff:\n  new"),
        "{c}"
    );
}

#[test]
fn changed_names_come_before_any_patch() {
    let fx = Fx::new();
    fx.repo("p", &[("a", "a\n"), ("z", "z\n")]);
    fx.write("p/a", &"long line\n".repeat(20_000));
    fx.write("p/z", "new\n");
    let c = ok(&fx.scope("p"), ReadCall::GitDiff).content;
    assert!(c.starts_with("changed files:\n  a\n  z\n"), "{}", &c[..200]);
    assert!(c.ends_with("[cut off]"));
}

#[test]
fn excluded_changes_are_never_no_changes() {
    let fx = Fx::new();
    fx.repo("p", &[(".env", "SECRET-OLD\n")]);
    fx.write("p/.env", "SECRET-NEW\n");
    fx.write("p/.env.local", "SECRET-UNTRACKED\n");
    let s = fx.scope("p");
    for call in [ReadCall::GitStatus, ReadCall::GitDiff] {
        let c = ok(&s, call).content;
        assert!(
            c.contains("2 excluded files have changes, not shown\n"),
            "{c}"
        );
        assert!(!c.contains("no changes") && !c.contains("SECRET"), "{c}");
    }
    assert!(!ok(&s, ReadCall::GitStatus).content.contains(".env"));
}
