use mosaic_broker::grants::Grants;
use mosaic_contracts::{ActionCall, ToolCall};
use mosaic_model::{Message, Model, ModelError, Reply, ToolDef, ToolRequest};
use mosaic_planner::actions::{propose, Proposal};
use mosaic_planner::scope::{Refusal, Scope};
use mosaic_planner::{ask, Limits};
use mosaic_workspace::{capture, Store};
use std::fs;
use std::os::unix::fs::symlink;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;
use tempfile::TempDir;

struct Fx {
    _tmp: TempDir,
    base: PathBuf,
}

impl Fx {
    fn new() -> Fx {
        let tmp = tempfile::tempdir().unwrap();
        let base = tmp.path().canonicalize().unwrap();
        fs::create_dir(base.join("dir")).unwrap();
        Fx { _tmp: tmp, base }
    }
    fn write(&self, name: &str) {
        let p = self.base.join(name);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(p, name).unwrap();
    }
    fn dir(&self) -> PathBuf {
        self.base.join("dir")
    }
    fn grants(&self, classes: &[&str]) -> Grants {
        let file = self.base.join("grants.toml");
        let lines: String = classes
            .iter()
            .map(|c| format!("{c} = [{:?}]\n", self.base))
            .collect();
        fs::write(&file, format!("[grants]\n{lines}")).unwrap();
        Grants::load(&file).unwrap()
    }
    fn db(&self) -> PathBuf {
        self.base.join("l.db")
    }
    fn scope(&self) -> Scope {
        Scope::new(self.grants(&["read", "modify"]), &self.dir(), &self.db()).unwrap()
    }
    fn repo(&self) {
        self.write("dir/a.txt");
        git(&self.dir(), &["init", "-q", "-b", "main"]);
        git(&self.dir(), &["add", "."]);
        git(&self.dir(), &["commit", "-qm", "one"]);
        git(&self.dir(), &["branch", "other"]);
        git(&self.dir(), &["commit", "-qm", "two", "--allow-empty"]);
    }
    fn save(&self, dir: &Path) -> String {
        let s = capture(&self.grants(&["read", "modify"]), dir).unwrap();
        let id = Store::open(&self.db()).unwrap().save("s", 0, &s).unwrap();
        id.to_string()
    }
}

fn git(dir: &Path, args: &[&str]) -> String {
    let out = Command::new("git")
        .arg("-C")
        .arg(dir)
        .args(["-c", "user.name=t", "-c", "user.email=t@t"])
        .args(args)
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .output()
        .unwrap();
    assert!(out.status.success(), "{out:?}");
    String::from_utf8(out.stdout).unwrap().trim().into()
}

fn mv(from: &str, to: &str) -> ActionCall {
    ActionCall::Move {
        from: from.into(),
        to: to.into(),
    }
}

fn why(r: Result<Proposal, Refusal>) -> String {
    match r {
        Err(e) => e.to_string(),
        Ok(p) => panic!("proposed: {:?}", p.calls),
    }
}

#[test]
fn moves_that_are_refused() {
    let f = Fx::new();
    for name in [
        "dir/.env",
        "dir/id_rsa",
        "dir/env/s.py",
        "dir/env/pyvenv.cfg",
        "dir/notes.txt",
        "dir/other.txt",
        "dir/secret",
        "dir/sub/f",
        "out/f",
    ] {
        f.write(name);
    }
    fs::create_dir(f.dir().join(".git")).unwrap();
    fs::hard_link(f.dir().join("secret"), f.dir().join("hardlink")).unwrap();
    symlink(f.base.join("out"), f.dir().join("link-out")).unwrap();
    symlink("gone", f.dir().join("dangling")).unwrap();
    let s = f.scope();
    let long = "a/".repeat(10_000);
    for (from, to) in [
        (".env", "a"),
        ("id_rsa", "a"),
        ("env/s.py", "a"),
        ("env/pyvenv.cfg", "a"),
        ("notes.txt", ".git/x"),
        ("notes.txt", ".env"),
        ("notes.txt", "venv/x"),
        ("notes.txt", "env/x"),
        ("notes.txt", "new/.ssh/x"),
        ("hardlink", "a"),
        ("notes.txt", "../out/a"),
        ("notes.txt", "../out"),
        ("notes.txt", "/tmp/out"),
        ("notes.txt", "new/../../a"),
        ("link-out/f", "a"),
        ("notes.txt", "link-out/f"),
        ("notes.txt", "link-out/new"),
        ("notes.txt", "dangling"),
        ("notes.txt", "dangling/a"),
        ("notes.txt", "other.txt/a"),
        ("sub", "b"),
        ("notes.txt", "other.txt"),
        ("notes.txt\0", "a"),
        ("notes.txt", "a\0"),
        ("notes.txt", "n/a\0"),
        ("", "a"),
        ("notes.txt", ""),
        ("..", "a"),
        ("../grants.toml", "a"),
        ("notes.txt", &long),
    ] {
        assert!(propose(&s, &mv(from, to)).is_err(), "{from} -> {to}");
    }
}

#[test]
fn a_move_is_one_call_and_creates_nothing() {
    let f = Fx::new();
    f.write("dir/notes.txt");
    let p = propose(&f.scope(), &mv("./notes.txt", "Documents/notes.txt")).unwrap();
    let [ToolCall::FilesMove { from, to }] = &p.calls[..] else {
        panic!("{:?}", p.calls);
    };
    assert_eq!(from, &f.dir().join("notes.txt"));
    assert_eq!(to, &f.dir().join("Documents/notes.txt"));
    assert!(p.note.is_none() && !f.dir().join("Documents").exists());

    let read_only = Scope::new(f.grants(&["read"]), &f.dir(), &f.db()).unwrap();
    assert!(propose(&read_only, &mv("notes.txt", "a")).is_err());
}

#[test]
fn git_actions_need_a_repository() {
    let f = Fx::new();
    let call = ActionCall::Switch {
        branch: "main".into(),
    };
    assert!(why(propose(&f.scope(), &call)).contains("not the root of a git repository"));
}

#[test]
fn a_switch_takes_its_commits_from_the_repository() {
    let f = Fx::new();
    f.repo();
    let switch = |b: &str| propose(&f.scope(), &ActionCall::Switch { branch: b.into() });
    let p = switch("other").unwrap();
    let [ToolCall::GitSwitch {
        repo,
        path,
        branch,
        commit,
        from_branch,
        from_commit,
    }] = &p.calls[..]
    else {
        panic!("{:?}", p.calls);
    };
    assert_eq!((repo, path), (&f.dir(), &f.dir()));
    assert_eq!((branch.as_str(), from_branch.as_str()), ("other", "main"));
    assert_eq!(commit, &git(&f.dir(), &["rev-parse", "other"]));
    assert_eq!(from_commit, &git(&f.dir(), &["rev-parse", "main"]));

    for bad in ["missing", "-f", "main^", "a\0b", ""] {
        assert!(switch(bad).is_err(), "{bad}");
    }
    git(&f.dir(), &["checkout", "-q", "--detach"]);
    assert!(why(switch("other")).contains("detached"));
}

#[test]
fn a_new_worktree_goes_beside_the_repository() {
    let f = Fx::new();
    f.repo();
    fs::create_dir(f.base.join("taken")).unwrap();
    let add = |folder: &str, branch: &str| {
        let (folder, branch) = (folder.into(), branch.into());
        propose(&f.scope(), &ActionCall::WorktreeAdd { folder, branch })
    };
    let attach = |folder: &str, branch: &str| {
        let (folder, branch) = (folder.into(), branch.into());
        propose(&f.scope(), &ActionCall::WorktreeAttach { folder, branch })
    };
    let p = add("side", "new").unwrap();
    let [ToolCall::WorktreeAdd { repo, path, branch }] = &p.calls[..] else {
        panic!("{:?}", p.calls);
    };
    assert_eq!((repo, path), (&f.dir(), &f.base.join("side")));
    assert_eq!(branch, "new");

    let p = attach("side", "other").unwrap();
    let [ToolCall::WorktreeAttach { path, commit, .. }] = &p.calls[..] else {
        panic!("{:?}", p.calls);
    };
    assert_eq!(path, &f.base.join("side"));
    assert_eq!(commit, &git(&f.dir(), &["rev-parse", "other"]));

    for bad in [
        "a/b", "..", ".", "", ".env", "venv", "taken", "a\0", "/tmp/x",
    ] {
        assert!(add(bad, "new").is_err(), "{bad}");
        assert!(attach(bad, "other").is_err(), "{bad}");
    }
    for bad in ["other", "-x", "a..b", "a b", ""] {
        assert!(add("side", bad).is_err(), "{bad}");
    }
    assert!(attach("side", "missing").is_err());
    let read_only = Scope::new(f.grants(&["read"]), &f.dir(), &f.db()).unwrap();
    let call = ActionCall::WorktreeAdd {
        folder: "side".into(),
        branch: "new".into(),
    };
    assert!(propose(&read_only, &call).is_err());
}

#[test]
fn restore_rebuilds_this_project_only() {
    let f = Fx::new();
    f.repo();
    let id = f.save(&f.dir());
    let restore = |snapshot: &str| {
        let snapshot = snapshot.into();
        propose(&f.scope(), &ActionCall::Restore { snapshot })
    };
    assert!(why(restore(&id)).contains("nothing to rebuild"));
    assert!(restore("999").is_err());
    assert!(restore("x").is_err());

    git(&f.dir(), &["switch", "-q", "other"]);
    let p = restore(&id).unwrap();
    assert!(matches!(&p.calls[..], [ToolCall::GitSwitch { branch, .. }] if branch == "main"));
    assert!(p.note.unwrap().contains("main"));

    let theirs = f.base.join("theirs");
    f.write("theirs/a");
    git(&theirs, &["init", "-q", "-b", "main"]);
    git(&theirs, &["add", "."]);
    git(&theirs, &["commit", "-qm", "one"]);
    let id = f.save(&theirs);
    assert!(why(restore(&id)).contains("of this project"));
}

#[test]
fn nothing_may_be_named_pyvenv_cfg() {
    let f = Fx::new();
    f.repo();
    for to in ["pyvenv.cfg", "sub/PyVenv.CFG", "pyvenv.cfg/a"] {
        let e = why(propose(&f.scope(), &mv("a.txt", to)));
        assert!(e.contains("excluded"), "{to}: {e}");
    }
    let (folder, branch) = ("Pyvenv.cfg".to_string(), "other".to_string());
    let call = ActionCall::WorktreeAttach { folder, branch };
    assert!(why(propose(&f.scope(), &call)).contains("excluded"));
}

#[test]
fn a_destination_names_the_file() {
    let f = Fx::new();
    f.write("dir/notes.txt");
    for to in ["Documents/", "Documents/.", "a//", "."] {
        let e = why(propose(&f.scope(), &mv("notes.txt", to)));
        assert_eq!(
            e, "cannot be done: give the new path including the file name",
            "{to}"
        );
    }
}

#[test]
fn a_switch_needs_modify_and_another_branch() {
    let f = Fx::new();
    f.repo();
    let switch = |s: &Scope, b: &str| {
        let branch = b.into();
        why(propose(s, &ActionCall::Switch { branch }))
    };
    assert!(switch(&f.scope(), "main").contains("already on that branch"));
    let read_only = Scope::new(f.grants(&["read"]), &f.dir(), &f.db()).unwrap();
    let e = switch(&read_only, "other");
    assert!(
        e.starts_with("cannot be done: changing this folder is not allowed"),
        "{e}"
    );
}

#[test]
fn a_restore_that_cannot_rebuild_says_why() {
    let f = Fx::new();
    f.repo();
    let snapshot = f.save(&f.dir());
    git(&f.dir(), &["switch", "-q", "other"]);
    fs::write(f.dir().join("untracked"), "x").unwrap();
    let e = why(propose(&f.scope(), &ActionCall::Restore { snapshot }));
    assert!(
        e.starts_with("cannot be done: nothing can be rebuilt"),
        "{e}"
    );
    assert!(e.contains("commit or stash"), "{e}");
}

#[test]
fn a_refused_restore_reaches_the_terminal_in_lines() {
    struct Once(Option<Reply>);
    impl Model for Once {
        fn next(&mut self, _: &[Message], _: &[ToolDef], _: Duration) -> Result<Reply, ModelError> {
            Ok(self.0.take().unwrap_or_else(|| Reply::Text("x".into())))
        }
    }
    let f = Fx::new();
    f.repo();
    git(
        &f.dir(),
        &["worktree", "add", "-q", "../second", "-b", "b2"],
    );
    let snapshot = f.save(&f.dir());
    fs::write(f.dir().join("../second/untracked"), "x").unwrap();
    git(&f.dir(), &["switch", "-q", "other"]);
    fs::write(f.dir().join("untracked"), "x").unwrap();
    let mut model = Once(Some(Reply::Tools(vec![ToolRequest {
        name: "snapshot_restore".into(),
        args: serde_json::json!({ "snapshot": snapshot }),
    }])));
    let mut lines = Vec::new();
    let out = ask(
        &mut model,
        &f.scope(),
        None,
        "?",
        &Limits::default(),
        &mut |l| lines.push(l.to_string()),
    )
    .unwrap();
    assert!(out.actions.is_empty());
    assert!(
        lines[0].starts_with("refused: snapshot_restore"),
        "{lines:?}"
    );
    assert!(!lines.concat().contains("\\x0a"), "{lines:?}");
    let report = &lines[1];
    assert!(
        report.contains('\n') && report.contains("commit or stash"),
        "{report}"
    );
}

#[test]
fn new_names_cannot_mislead_the_prompt() {
    let f = Fx::new();
    f.write("dir/a.txt");
    f.write("dir/odd   \u{200b}name");
    let s = f.scope();
    let long = format!("{}a.txt", "d/".repeat(520));
    let mut bad = vec![
        "a   b".to_string(),
        "a \t b/a.txt".into(),
        "a\u{a0}b".into(),
        "a\u{3000}b/a.txt".into(),
        long,
    ];
    for c in "\u{ad}\u{200b}\u{200f}\u{2028}\u{202e}\u{202f}\u{2060}\u{2064}\u{2800}\u{3164}\u{feff}\u{e0000}\u{e007f}\u{34f}\u{115f}\u{1160}\u{180e}\u{206a}\u{206f}\u{ffa0}\u{fff9}\u{fffb}".chars() {
        bad.push(format!("a{c}b"));
    }
    for to in &bad {
        let e = why(propose(&s, &mv("a.txt", to)));
        assert!(
            e.contains("mislead") || e.contains("too long"),
            "{to:?}: {e}"
        );
    }
    // Two spaces and ordinary non-ASCII are fine.
    assert!(propose(&s, &mv("a.txt", "r\u{e9}sum\u{e9}  1.txt")).is_ok());
    // A kept name is exempt, a changed one is not, and nor are new folders.
    let odd = "odd   \u{200b}name";
    assert!(propose(&s, &mv(odd, &format!("kept/{odd}"))).is_ok());
    assert!(propose(&s, &mv(odd, &format!("kept/{odd}2"))).is_err());
    assert!(propose(&s, &mv(odd, &format!("{odd}/{odd}"))).is_err());

    f.repo();
    let s = f.scope();
    for folder in ["a   b", "a\u{2800}b", &"x".repeat(1100)] {
        let add = ActionCall::WorktreeAdd {
            folder: folder.into(),
            branch: "new".into(),
        };
        let e = why(propose(&s, &add));
        assert!(
            e.contains("mislead") || e.contains("too long"),
            "{folder:?}: {e}"
        );
    }
    for branch in ["a\u{a0}b", "a\u{3000}b", "a\u{200b}b", "a\u{115f}b"] {
        let add = ActionCall::WorktreeAdd {
            folder: "side".into(),
            branch: branch.into(),
        };
        let e = why(propose(&s, &add));
        assert!(e.contains("mislead"), "{branch:?}: {e}");
    }
}

#[test]
fn a_move_cannot_touch_a_user_exclusion() {
    let f = Fx::new();
    for name in ["dir/secret.txt", "dir/private/a", "dir/notes.txt"] {
        f.write(name);
    }
    let mut s = f.scope();
    s.exclude(vec![
        f.dir().join("secret.txt"),
        f.dir().join("private"),
        f.dir().join("later"),
    ]);
    for (from, to) in [
        ("secret.txt", "b"),
        ("private/a", "b"),
        ("notes.txt", "private/b"),
        ("notes.txt", "private/new/b"),
        ("notes.txt", "later"),
        ("notes.txt", "later/b"),
    ] {
        let got = propose(&s, &mv(from, to));
        assert!(matches!(got, Err(Refusal::Excluded)), "{from} -> {to}");
    }
    assert!(propose(&s, &mv("notes.txt", "b")).is_ok());
}
