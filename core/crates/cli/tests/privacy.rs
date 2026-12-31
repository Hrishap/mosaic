use std::fs;
use std::path::PathBuf;
use std::process::{Command, Output};
use tempfile::TempDir;

/// A temp HOME. Nothing here reaches a prompt.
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
