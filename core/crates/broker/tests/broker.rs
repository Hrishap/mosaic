use mosaic_broker::grants::{Denied, Grants};
use mosaic_broker::{needs_approval, render_prompt, Approver, Broker, PlanError, TokenError};
use mosaic_contracts::{mise_download, Class, ToolCall, MISE_VERSION};
use std::ffi::OsString;
use std::fs;
use std::os::unix::ffi::OsStringExt;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime};
use tempfile::TempDir;

struct Fixture {
    _t: TempDir,
    root: PathBuf,
    now: Arc<Mutex<SystemTime>>,
    broker: Broker,
}

fn fixture() -> Fixture {
    let t = tempfile::tempdir().unwrap();
    let root = t.path().join("root");
    fs::create_dir(&root).unwrap();
    let root = root.canonicalize().unwrap();
    let f = t.path().join("grants.toml");
    let r = root.to_str().unwrap();
    fs::write(
        &f,
        format!("[grants]\nmodify = [{r:?}]\ndestructive = [{r:?}]\n"),
    )
    .unwrap();
    let now = Arc::new(Mutex::new(
        SystemTime::UNIX_EPOCH + Duration::from_secs(1_000_000),
    ));
    let n = now.clone();
    let broker = Broker::with_clock(Grants::load(&f).unwrap(), move || *n.lock().unwrap());
    Fixture {
        _t: t,
        root,
        now,
        broker,
    }
}

fn mv(from: &Path, to: &Path) -> ToolCall {
    ToolCall::FilesMove {
        from: from.into(),
        to: to.into(),
    }
}

fn touch(p: &Path) {
    fs::write(p, "x").unwrap();
}

struct Say {
    answer: bool,
    prompts: Vec<String>,
}
impl Approver for Say {
    fn approve(&mut self, prompt: &str) -> bool {
        self.prompts.push(prompt.to_string());
        self.answer
    }
}
fn say(answer: bool) -> Say {
    Say {
        answer,
        prompts: vec![],
    }
}

#[test]
fn plan_classifies_each_call() {
    let f = fixture();
    touch(&f.root.join("a"));
    fs::create_dir(f.root.join("repo")).unwrap();
    let plan = f
        .broker
        .plan(vec![
            mv(&f.root.join("a"), &f.root.join("b")),
            ToolCall::WorktreeRemove {
                repo: f.root.join("repo"),
                path: f.root.join("wt"),
            },
        ])
        .unwrap();
    let it = plan.items();
    assert_eq!(
        (it[0].class, it[0].reversible, it[0].needs_approval),
        (Class::Modify, true, true)
    );
    assert_eq!(
        (it[1].class, it[1].reversible, it[1].needs_approval),
        (Class::Destructive, false, true)
    );
}

#[test]
fn read_inside_grant_needs_no_approval() {
    assert!(!needs_approval(Class::Read));
    assert!(!needs_approval(Class::Open));
    for c in [
        Class::Modify,
        Class::Destructive,
        Class::External,
        Class::Privileged,
    ] {
        assert!(needs_approval(c));
    }
}

#[test]
fn plan_rejects_same_source_twice() {
    let f = fixture();
    touch(&f.root.join("a"));
    let r = f.broker.plan(vec![
        mv(&f.root.join("a"), &f.root.join("b")),
        mv(&f.root.join("a"), &f.root.join("c")),
    ]);
    assert!(matches!(r, Err(PlanError::SameSource(_))));
}

#[test]
fn plan_rejects_colliding_destinations() {
    let f = fixture();
    touch(&f.root.join("a"));
    touch(&f.root.join("b"));
    let r = f.broker.plan(vec![
        mv(&f.root.join("a"), &f.root.join("c")),
        mv(&f.root.join("b"), &f.root.join("c")),
    ]);
    assert!(matches!(r, Err(PlanError::CollidingDestinations(_))));
}

#[test]
fn plan_rejects_chain() {
    let f = fixture();
    touch(&f.root.join("a"));
    touch(&f.root.join("b"));
    for calls in [
        vec![
            mv(&f.root.join("a"), &f.root.join("b")),
            mv(&f.root.join("b"), &f.root.join("c")),
        ],
        vec![
            mv(&f.root.join("b"), &f.root.join("c")),
            mv(&f.root.join("a"), &f.root.join("b")),
        ],
    ] {
        assert!(matches!(f.broker.plan(calls), Err(PlanError::Chain(_))));
    }
}

#[test]
fn plan_rejects_self_move() {
    let f = fixture();
    touch(&f.root.join("a"));
    // same file through a different spelling
    let r = f
        .broker
        .plan(vec![mv(&f.root.join("a"), &f.root.join("./a"))]);
    assert!(matches!(r, Err(PlanError::SelfMove(_))));
}

#[test]
fn plan_rejects_dest_inside_source() {
    let f = fixture();
    fs::create_dir(f.root.join("d")).unwrap();
    let r = f
        .broker
        .plan(vec![mv(&f.root.join("d"), &f.root.join("d/x"))]);
    assert!(matches!(r, Err(PlanError::DestInsideSource(_))));
}

#[test]
fn plan_denies_outside_grant_and_plans_nothing() {
    let f = fixture();
    touch(&f.root.join("a"));
    let outside = f._t.path().join("out.txt");
    let r = f.broker.plan(vec![
        mv(&f.root.join("a"), &f.root.join("b")),
        mv(&f.root.join("b"), &outside),
    ]);
    assert!(matches!(
        r,
        Err(PlanError::Denied(1, Denied::OutsideGrants(_)))
    ));
    let r = f.broker.plan(vec![ToolCall::WorktreeAdd {
        repo: f.root.clone(),
        path: outside,
        branch: "x".into(),
    }]);
    assert!(matches!(r, Err(PlanError::Denied(0, _))));
    assert!(matches!(f.broker.plan(vec![]), Err(PlanError::Empty)));
}

#[test]
fn plan_group_is_fresh() {
    let f = fixture();
    touch(&f.root.join("a"));
    let g = |n: &str| {
        f.broker
            .plan(vec![mv(&f.root.join("a"), &f.root.join(n))])
            .unwrap()
            .group()
    };
    assert_ne!(g("b"), g("b"));
}

#[test]
fn prompt_marks_irreversible() {
    let f = fixture();
    touch(&f.root.join("a"));
    fs::create_dir(f.root.join("repo")).unwrap();
    let p = f
        .broker
        .plan(vec![ToolCall::WorktreeRemove {
            repo: f.root.join("repo"),
            path: f.root.join("wt"),
        }])
        .unwrap();
    let text = render_prompt(&p);
    assert!(text.contains("cannot be undone"));
    assert!(text.contains("git.worktree.remove") && text.contains("Destructive"));
    assert!(text.contains(f.root.join("repo").to_str().unwrap()));
    let p = f
        .broker
        .plan(vec![mv(&f.root.join("a"), &f.root.join("b"))])
        .unwrap();
    assert!(!render_prompt(&p).contains("cannot be undone"));
}

#[test]
fn prompt_escapes_control_characters() {
    let f = fixture();
    let name = OsString::from_vec(b"a\nFAKE: approved \x1b[2J\xff".to_vec());
    let src = f.root.join(&name);
    touch(&src);
    let p = f.broker.plan(vec![mv(&src, &f.root.join("b"))]).unwrap();
    let text = render_prompt(&p);
    assert!(!text.contains('\x1b'));
    assert!(text.contains("\\x0a") && text.contains("\\x1b") && text.contains("\\xff"));
    assert!(text.lines().all(|l| !l.starts_with("FAKE")));
}

#[test]
fn approve_prompts_once_and_mints_in_order() {
    let f = fixture();
    touch(&f.root.join("a"));
    touch(&f.root.join("b"));
    let c0 = mv(&f.root.join("a"), &f.root.join("c"));
    let c1 = mv(&f.root.join("b"), &f.root.join("d"));
    let plan = f.broker.plan(vec![c0.clone(), c1.clone()]).unwrap();
    let mut a = say(true);
    let toks = f.broker.approve(&plan, &mut a).unwrap();
    assert_eq!(a.prompts.len(), 1);
    assert_eq!(toks.len(), 2);
    assert_eq!((toks[0].call(), toks[1].call()), (&c0, &c1));
    assert_eq!(toks[0].group(), plan.group());
}

#[test]
fn declined_mints_no_tokens() {
    let f = fixture();
    touch(&f.root.join("a"));
    let plan = f
        .broker
        .plan(vec![mv(&f.root.join("a"), &f.root.join("b"))])
        .unwrap();
    let mut a = say(false);
    assert!(f.broker.approve(&plan, &mut a).is_err());
    assert_eq!(a.prompts.len(), 1);
}

fn one_token(f: &Fixture) -> mosaic_broker::ApprovedCall {
    let n = format!("n{}", f.root.read_dir().unwrap().count());
    touch(&f.root.join(format!("s{n}")));
    let plan = f
        .broker
        .plan(vec![mv(
            &f.root.join(format!("s{n}")),
            &f.root.join(format!("d{n}")),
        )])
        .unwrap();
    f.broker.approve(&plan, &mut say(true)).unwrap().remove(0)
}

#[test]
fn token_single_use() {
    let f = fixture();
    let t = one_token(&f);
    assert_eq!(f.broker.consume(&t).unwrap(), t.call());
    assert!(matches!(f.broker.consume(&t), Err(TokenError::Reused)));
}

#[test]
fn token_expires_after_ten_minutes() {
    let f = fixture();
    let (on_time, late) = (one_token(&f), one_token(&f));
    *f.now.lock().unwrap() += Duration::from_secs(600);
    assert!(f.broker.consume(&on_time).is_ok());
    *f.now.lock().unwrap() += Duration::from_secs(1);
    assert!(matches!(f.broker.consume(&late), Err(TokenError::Expired)));
}

use std::os::unix::fs::symlink;

fn approved(f: &Fixture, c: ToolCall) -> mosaic_broker::ApprovedCall {
    let plan = f.broker.plan(vec![c]).unwrap();
    f.broker.approve(&plan, &mut say(true)).unwrap().remove(0)
}

#[test]
fn source_symlink_outside_grant_is_denied() {
    let f = fixture();
    touch(&f.root.join("x"));
    let link = f._t.path().join("link");
    symlink(f.root.join("x"), &link).unwrap();
    let r = f.broker.plan(vec![mv(&link, &f.root.join("y"))]);
    assert!(matches!(
        r,
        Err(PlanError::Denied(0, Denied::OutsideGrants(_)))
    ));
}

#[test]
fn source_symlink_inside_grant_pointing_outside_is_moved_as_link_and_shown_as_the_link() {
    let f = fixture();
    let target = f._t.path().join("target.txt");
    touch(&target);
    let link = f.root.join("link");
    symlink(&target, &link).unwrap();
    let plan = f.broker.plan(vec![mv(&link, &f.root.join("y"))]).unwrap();
    assert_eq!(plan.items()[0].paths[0].1, link);
    let text = render_prompt(&plan);
    assert!(text.contains(link.to_str().unwrap()));
    assert!(!text.contains(target.to_str().unwrap()));
}

#[test]
fn approved_call_is_canonical() {
    let f = fixture();
    touch(&f.root.join("a"));
    fs::create_dir(f.root.join("sub")).unwrap();
    let t = approved(&f, mv(&f.root.join("sub/../a"), &f.root.join("./b")));
    assert_eq!(t.call(), &mv(&f.root.join("a"), &f.root.join("b")));
}

#[test]
fn prompt_shows_exact_paths_in_approved_call() {
    let f = fixture();
    touch(&f.root.join("a"));
    fs::create_dir(f.root.join("d")).unwrap();
    let plan = f
        .broker
        .plan(vec![mv(&f.root.join("d/../a"), &f.root.join("d/./b"))])
        .unwrap();
    let text = render_prompt(&plan);
    let t = f.broker.approve(&plan, &mut say(true)).unwrap().remove(0);
    let ToolCall::FilesMove { from, to } = t.call() else {
        panic!()
    };
    assert!(text.contains(&format!("from: {}\n", from.display())));
    assert!(text.contains(&format!("to: {}\n", to.display())));
}

#[test]
fn retargeted_parent_symlink_changes_canonical_call() {
    let f = fixture();
    for d in ["a", "b"] {
        fs::create_dir(f.root.join(d)).unwrap();
        touch(&f.root.join(d).join("file"));
    }
    let sub = f.root.join("sub");
    symlink(f.root.join("a"), &sub).unwrap();
    let raw = mv(&sub.join("file"), &f.root.join("out"));
    let before = f.broker.canonicalise(&raw).unwrap();
    assert_eq!(before, mv(&f.root.join("a/file"), &f.root.join("out")));
    fs::remove_file(&sub).unwrap();
    symlink(f.root.join("b"), &sub).unwrap();
    assert_ne!(f.broker.canonicalise(&raw).unwrap(), before);
}

fn add_at(f: &Fixture, path: &Path) -> ToolCall {
    ToolCall::WorktreeAdd {
        repo: f.root.clone(),
        path: path.into(),
        branch: "b".into(),
    }
}

#[test]
fn worktree_path_symlink_to_outside_is_denied() {
    let f = fixture();
    let out = f._t.path().join("empty");
    fs::create_dir(&out).unwrap();
    symlink(&out, f.root.join("wt")).unwrap();
    let r = f.broker.plan(vec![add_at(&f, &f.root.join("wt"))]);
    assert!(matches!(r, Err(PlanError::Denied(0, Denied::Symlink(_)))));
}

#[test]
fn worktree_path_symlink_inside_grant_is_also_denied() {
    let f = fixture();
    fs::create_dir(f.root.join("real")).unwrap();
    symlink(f.root.join("real"), f.root.join("wt")).unwrap();
    let r = f.broker.plan(vec![add_at(&f, &f.root.join("wt"))]);
    assert!(matches!(r, Err(PlanError::Denied(0, Denied::Symlink(_)))));
    let r = f.broker.plan(vec![ToolCall::WorktreeRemove {
        repo: f.root.clone(),
        path: f.root.join("wt"),
    }]);
    assert!(matches!(r, Err(PlanError::Denied(0, Denied::Symlink(_)))));
}

#[test]
fn worktree_path_plain_nonexistent_is_allowed() {
    let f = fixture();
    assert!(f.broker.plan(vec![add_at(&f, &f.root.join("wt"))]).is_ok());
}

#[test]
fn worktree_symlink_denied_with_trailing_slash_spellings() {
    let f = fixture();
    let out = f._t.path().join("empty");
    fs::create_dir(&out).unwrap();
    fs::create_dir(f.root.join("real")).unwrap();
    symlink(&out, f.root.join("wt_out")).unwrap();
    symlink(f.root.join("real"), f.root.join("wt_in")).unwrap();
    for name in ["wt_out", "wt_in"] {
        for suffix in ["", "/", "/."] {
            let p = PathBuf::from(format!("{}/{name}{suffix}", f.root.display()));
            let add = f.broker.plan(vec![add_at(&f, &p)]);
            assert!(
                matches!(add, Err(PlanError::Denied(0, Denied::Symlink(_)))),
                "{p:?}"
            );
            let rm = f.broker.plan(vec![ToolCall::WorktreeRemove {
                repo: f.root.clone(),
                path: p.clone(),
            }]);
            assert!(
                matches!(rm, Err(PlanError::Denied(0, Denied::Symlink(_)))),
                "{p:?}"
            );
        }
    }
}

#[test]
fn worktree_path_nonexistent_with_trailing_slash_plans_without_it() {
    let f = fixture();
    let p = PathBuf::from(format!("{}/wt/", f.root.display()));
    let plan = f.broker.plan(vec![add_at(&f, &p)]).unwrap();
    assert_eq!(plan.items()[0].paths[1].1, f.root.join("wt"));
}

#[test]
fn plan_rejects_nested_destinations() {
    let f = fixture();
    touch(&f.root.join("a"));
    touch(&f.root.join("b"));
    fs::create_dir(f.root.join("d")).unwrap();
    let outer = mv(&f.root.join("b"), &f.root.join("d/new"));
    let inner = mv(&f.root.join("a"), &f.root.join("d/new/x"));
    for calls in [vec![inner.clone(), outer.clone()], vec![outer, inner]] {
        let r = f.broker.plan(calls);
        assert!(
            matches!(r, Err(PlanError::CollidingDestinations(_))),
            "{r:?}"
        );
    }
}

#[test]
fn switch_prompt_names_both_commits() {
    let f = fixture();
    fs::create_dir(f.root.join("repo")).unwrap();
    let (a, b) = ("a".repeat(40), "b".repeat(40));
    let plan = f
        .broker
        .plan(vec![ToolCall::GitSwitch {
            repo: f.root.join("repo"),
            path: f.root.join("repo"),
            branch: "target\n".into(),
            commit: b.clone(),
            from_branch: "start".into(),
            from_commit: a.clone(),
        }])
        .unwrap();
    let p = render_prompt(&plan);
    assert!(p.contains(&format!("from: start at {a}\n")), "{p}");
    assert!(p.contains(&format!("to: target\\x0a at {b}\n")), "{p}");
    assert!(p.contains("repo: ") && p.contains("path: "), "{p}");
}

#[test]
fn attach_prompt_says_record_is_cleared() {
    let f = fixture();
    let commit = "c".repeat(40);
    let p = f
        .broker
        .plan(vec![ToolCall::WorktreeAttach {
            repo: f.root.clone(),
            path: f.root.join("wt"),
            branch: "feat".into(),
            commit: commit.clone(),
        }])
        .unwrap();
    let text = render_prompt(&p);
    assert!(
        text.contains("git's leftover record of this folder, if any, is cleared first"),
        "{text}"
    );
    assert!(
        text.contains(&format!("branch: feat at {commit}")),
        "{text}"
    );
}

fn step(dir: &Path, network: bool) -> ToolCall {
    ToolCall::SetupStep {
        dir: dir.into(),
        argv: vec!["npm".into(), "ci".into()],
        network,
    }
}

#[test]
fn setup_step_needs_modify_and_external() {
    let f = fixture();
    let r = f.root.to_str().unwrap();
    let file = f._t.path().join("g2.toml");
    let broker = |classes: &[&str]| {
        let text: String = classes.iter().map(|c| format!("{c} = [{r:?}]\n")).collect();
        fs::write(&file, format!("[grants]\n{text}")).unwrap();
        Broker::new(Grants::load(&file).unwrap())
    };
    let denied = |b: Broker| {
        matches!(
            b.plan(vec![step(&f.root, true)]),
            Err(PlanError::Denied(0, Denied::OutsideGrants(_)))
        )
    };
    assert!(denied(broker(&["modify"])));
    assert!(denied(broker(&["external"])));
    let plan = broker(&["modify", "external"])
        .plan(vec![step(&f.root, true)])
        .unwrap();
    assert_eq!(plan.items()[0].class, Class::External);
    let local = broker(&["modify"])
        .plan(vec![step(&f.root, false)])
        .unwrap();
    assert_eq!(local.items()[0].class, Class::Modify);
    assert!(local.items()[0].needs_approval);
}

#[test]
fn setup_step_needs_a_folder() {
    let f = fixture();
    touch(&f.root.join("a"));
    for dir in [f.root.join("a"), f.root.join("missing")] {
        let r = f.broker.plan(vec![step(&dir, false)]);
        assert!(
            matches!(r, Err(PlanError::Denied(0, Denied::NotAFolder(_)))),
            "{r:?}"
        );
    }
}

#[test]
fn setup_step_refuses_a_folder_holding_protected_files() {
    let f = fixture();
    let dir = f.root.join("p");
    fs::create_dir_all(dir.join("x")).unwrap();
    let outside = f.root.join("outside");
    fs::create_dir(&outside).unwrap();
    // The file itself, one that does not exist yet, one behind a link out of
    // the folder, and one reached from outside through a link into it.
    std::os::unix::fs::symlink(&outside, dir.join("link")).unwrap();
    std::os::unix::fs::symlink(&dir, outside.join("in")).unwrap();
    touch(&dir.join("x/ledger.db"));
    for protected in [
        dir.join("x/ledger.db"),
        dir.join("x/later.db"),
        dir.join("link/ledger.db"),
        outside.join("in/x/ledger.db"),
    ] {
        let file = f._t.path().join("g3.toml");
        fs::write(&file, format!("[grants]\nmodify = [{:?}]\n", f.root)).unwrap();
        let mut g = Grants::load(&file).unwrap();
        g.protect(protected.clone());
        let r = Broker::new(g).plan(vec![step(&dir, false)]);
        assert!(
            matches!(r, Err(PlanError::Denied(0, Denied::Protected(_)))),
            "{protected:?} {r:?}"
        );
    }
}

#[test]
fn setup_step_prompt() {
    let f = fixture();
    let dir = f.root.join("p\n");
    fs::create_dir(&dir).unwrap();
    let p = render_prompt(&f.broker.plan(vec![step(&dir, false)]).unwrap());
    assert!(
        p.contains(&format!("folder: {}/p\\x0a\n", f.root.display())),
        "{p}"
    );
    assert!(p.contains("run: npm ci\n"), "{p}");
    assert!(p.contains("network: no\n"), "{p}");
    assert!(p.contains("WARNING: this cannot be undone."), "{p}");
    fs::write(
        f._t.path().join("g4.toml"),
        format!("[grants]\nmodify = [{0:?}]\nexternal = [{0:?}]\n", f.root),
    )
    .unwrap();
    let b = Broker::new(Grants::load(&f._t.path().join("g4.toml")).unwrap());
    let p = render_prompt(&b.plan(vec![step(&dir, true)]).unwrap());
    assert!(p.contains("network: yes\n"), "{p}");
}

fn install(dir: &Path, tool: &str, version: &str) -> ToolCall {
    ToolCall::ToolInstall {
        dir: dir.into(),
        tool: tool.into(),
        version: version.into(),
    }
}

/// A broker granting `classes` over `root`.
fn granting(f: &Fixture, classes: &[&str]) -> Broker {
    let file = f._t.path().join("g5.toml");
    let r = f.root.to_str().unwrap();
    let text: String = classes.iter().map(|c| format!("{c} = [{r:?}]\n")).collect();
    fs::write(&file, format!("[grants]\n{text}")).unwrap();
    Broker::new(Grants::load(&file).unwrap())
}

#[test]
fn tool_install_needs_modify_and_external() {
    let f = fixture();
    let call = install(&f.root, "node", "22.24.0");
    for classes in [&["modify"][..], &["external"]] {
        let r = granting(&f, classes).plan(vec![call.clone()]);
        assert!(
            matches!(r, Err(PlanError::Denied(0, Denied::OutsideGrants(_)))),
            "{r:?}"
        );
    }
    let b = granting(&f, &["modify", "external"]);
    let plan = b.plan(vec![call]).unwrap();
    assert_eq!(plan.items()[0].class, Class::External);
    assert!(plan.items()[0].needs_approval);
    let file = f.root.join("a");
    touch(&file);
    let r = b.plan(vec![install(&file, "node", "1")]);
    assert!(
        matches!(r, Err(PlanError::Denied(0, Denied::NotAFolder(_)))),
        "{r:?}"
    );
    let mut g = Grants::load(&f._t.path().join("g5.toml")).unwrap();
    g.protect(f.root.join("ledger.db"));
    let r = Broker::new(g).plan(vec![install(&f.root, "node", "1")]);
    assert!(
        matches!(r, Err(PlanError::Denied(0, Denied::Protected(_)))),
        "{r:?}"
    );
}

#[test]
fn tool_install_prompt() {
    let f = fixture();
    let b = granting(&f, &["modify", "external"]);
    let prompt = |tool: &str, version: &str| {
        let plan = b.plan(vec![install(&f.root, tool, version)]).unwrap();
        render_prompt(&plan)
    };
    let p = prompt("node", "22.24.0");
    for line in [
        format!("folder: {}\n", f.root.display()),
        "install: node 22.24.0\n".into(),
        "limit: 1 GB\n".into(),
        "The size and address are not known yet.\n".into(),
    ] {
        assert!(p.contains(&line), "{line}: {p}");
    }
    assert!(!p.contains("cannot be undone"), "{p}");
    let p = prompt("mise", MISE_VERSION);
    let (url, _) = mise_download().unwrap();
    assert!(p.contains("install: mise 2026.12.21\n"), "{p}");
    assert!(p.contains(url), "{p}");
    assert!(p.contains(" MB\n") && !p.contains("limit"), "{p}");
    #[cfg(target_arch = "x86_64")]
    assert!(p.contains("size: 81 MB\n"), "{p}");
    assert!(!p.contains("cannot be undone"), "{p}");
}

#[test]
fn switch_and_worktree_refuse_a_folder_holding_the_settings_file() {
    let f = fixture();
    let repo = f.root.join("repo");
    fs::create_dir(&repo).unwrap();
    let file = f._t.path().join("g4.toml");
    fs::write(
        &file,
        format!("[grants]\nmodify = [{:?}]\ndestructive = [{0:?}]\n", f.root),
    )
    .unwrap();
    let mut g = Grants::load(&file).unwrap();
    g.protect_absent_ok(repo.join("settings.toml"));
    let broker = Broker::new(g);
    for call in [
        ToolCall::GitSwitch {
            repo: repo.clone(),
            path: repo.clone(),
            branch: "a".into(),
            commit: "b".repeat(40),
            from_branch: "c".into(),
            from_commit: "d".repeat(40),
        },
        ToolCall::WorktreeRemove {
            repo: repo.clone(),
            path: repo.clone(),
        },
    ] {
        let r = broker.plan(vec![call]);
        assert!(
            matches!(r, Err(PlanError::Denied(0, Denied::Protected(_)))),
            "{r:?}"
        );
    }
}
