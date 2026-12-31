use mosaic_broker::grants::Grants;
use mosaic_broker::settings::{path_beside, Settings};
use mosaic_broker::{Broker, PlanError};
use mosaic_contracts::ToolCall;
use std::fs;
use std::os::unix::fs::symlink;

#[test]
fn missing_file_and_missing_keys_are_the_defaults() {
    let t = tempfile::tempdir().unwrap();
    let file = path_beside(&t.path().join("grants.toml"));
    assert_eq!(file, t.path().join("settings.toml"));
    let both = |ai, offline| Settings { ai, offline };
    assert_eq!(Settings::default(), both(true, false));
    assert_eq!(Settings::load(&file).unwrap(), both(true, false));
    for (text, want) in [
        ("", both(true, false)),
        ("ai = false\n", both(false, false)),
        ("offline = true\n", both(true, true)),
    ] {
        fs::write(&file, text).unwrap();
        assert_eq!(Settings::load(&file).unwrap(), want, "{text:?}");
    }
}

#[test]
fn an_unknown_key_a_wrong_type_and_a_folder_are_errors() {
    let t = tempfile::tempdir().unwrap();
    let file = t.path().join("settings.toml");
    let fails = |why: &str| {
        let e = Settings::load(&file).expect_err(why).to_string();
        assert!(e.contains(file.to_str().unwrap()), "{why}: {e}");
        assert!(e.contains("correct it"), "{why}: {e}");
    };
    for text in ["aii = false\n", "ai = \"off\"\n", "ai = fal"] {
        fs::write(&file, text).unwrap();
        fails(text);
    }
    fs::remove_file(&file).unwrap();
    fs::create_dir(&file).unwrap();
    fails("a folder");
    fs::remove_dir(&file).unwrap();
    // A link to nothing is not "no file".
    symlink(t.path().join("gone"), &file).unwrap();
    fails("a dangling link");
}

#[test]
fn save_then_load_keeps_both() {
    let t = tempfile::tempdir().unwrap();
    let file = t.path().join("new/settings.toml");
    for ai in [true, false] {
        for offline in [true, false] {
            let s = Settings { ai, offline };
            s.save(&file).unwrap();
            assert_eq!(Settings::load(&file).unwrap(), s);
        }
    }
    let text = fs::read_to_string(&file).unwrap();
    assert!(text.starts_with("# Written by `mosaic privacy`"), "{text}");
    assert_eq!(fs::read_dir(t.path().join("new")).unwrap().count(), 1);

    let link = t.path().join("settings.toml");
    symlink(&file, &link).unwrap();
    let s = Settings {
        ai: false,
        offline: true,
    };
    s.save(&link).unwrap();
    assert!(fs::symlink_metadata(&link).unwrap().is_symlink());
    assert_eq!(Settings::load(&file).unwrap(), s);
}

#[test]
fn offline_refuses_network_calls_and_only_those() {
    let t = tempfile::tempdir().unwrap();
    let root = t.path().canonicalize().unwrap().join("root");
    fs::create_dir(&root).unwrap();
    fs::write(root.join("a"), "a").unwrap();
    let file = t.path().join("grants.toml");
    let r = root.to_str().unwrap();
    fs::write(
        &file,
        format!("[grants]\nmodify = [{r:?}]\nexternal = [{r:?}]\n"),
    )
    .unwrap();
    let mut grants = Grants::load(&file).unwrap();
    grants.set_offline(true);
    let broker = Broker::new(grants);
    let step = |network| ToolCall::SetupStep {
        dir: root.clone(),
        argv: vec!["true".into()],
        network,
    };
    let install = ToolCall::ToolInstall {
        dir: root.clone(),
        tool: "node".into(),
        version: "26.1.0".into(),
    };
    for call in [step(true), install.clone()] {
        let got = broker.plan(vec![step(false), call]);
        assert!(matches!(got, Err(PlanError::Offline(1))), "{got:?}");
    }
    broker.plan(vec![step(false)]).unwrap();
    let mv = ToolCall::FilesMove {
        from: root.join("a"),
        to: root.join("b"),
    };
    broker.plan(vec![mv]).unwrap();
    // Undo uses this, and removing a tool needs no network.
    broker.canonicalise(&install).unwrap();
}
