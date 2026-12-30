use mosaic_executor::tools::*;
use std::fs;
use std::io::ErrorKind;
use std::os::unix::fs::symlink;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};

fn s(v: &[&str]) -> Vec<String> {
    v.iter().map(|s| s.to_string()).collect()
}

#[test]
fn names_map() {
    for (tool, mise) in [
        ("node", &["node"][..]),
        ("npm", &["node"]),
        ("python3", &["python"]),
        ("mvn", &["maven"]),
        ("bundle", &["ruby"]),
        ("erl", &["erlang"]),
        ("mix", &["erlang", "elixir"]),
        ("go", &["go"]),
        ("terraform", &["terraform"]),
    ] {
        assert_eq!(names(tool), Some(s(mise)), "{tool}");
    }
    let long = "a".repeat(33);
    for tool in [
        "php",
        "composer",
        "conda",
        "cargo",
        "dotnet",
        "pipenv",
        "meson",
        "mise",
        "../x",
        "npm:left-pad",
        "Node",
        "",
        "-x",
        "a@1",
        &long,
    ] {
        assert_eq!(names(tool), None, "{tool}");
    }
}

#[test]
fn want_parses() {
    assert_eq!(want(None), Want::Any);
    assert_eq!(want(Some("22")), Want::Prefix(vec![22]));
    assert_eq!(want(Some("22.x")), Want::Prefix(vec![22]));
    assert_eq!(want(Some(">=1.22")), Want::AtLeast(vec![1, 22]));
    assert_eq!(want(Some(">= 1.22")), Want::AtLeast(vec![1, 22]));
    for text in ["^18", ">=18 <21", "temurin-21", "", "x", "22.", "+2"] {
        assert_eq!(want(Some(text)), Want::Unjudged, "{text}");
    }
}

#[test]
fn fits_compares_parts() {
    assert!(!fits(&Want::Prefix(vec![2]), "22.0.0"));
    assert!(!fits(&Want::Prefix(vec![22, 0]), "22"));
    assert!(fits(&Want::Prefix(vec![21]), "21.0.13.1+2.0.LTS"));
    let least = Want::AtLeast(vec![1, 22]);
    assert!(fits(&least, "1.22"));
    assert!(fits(&least, "1.100.0"));
    assert!(!fits(&least, "1.9.5"));
    assert!(fits(&Want::AtLeast(vec![22, 0]), "22"));
    assert!(fits(&Want::Any, "?"));
    assert!(fits(&Want::Unjudged, "?"));
}

#[test]
fn choose_order() {
    let w = Want::Prefix(vec![22]);
    let ours = s(&["20.1.0", "22.4.0", "22.10.0"]);
    assert_eq!(choose(&w, Some(Some("22.1.0")), &ours), Choice::System);
    assert_eq!(choose(&w, Some(None), &ours), Choice::System);
    let newest = Choice::Ours("22.10.0".into());
    assert_eq!(choose(&w, Some(Some("18.0.0")), &ours), newest);
    assert_eq!(choose(&w, None, &ours), newest);
    assert_eq!(
        choose(&w, Some(Some("18.0.0")), &s(&["20.1.0"])),
        Choice::Install
    );
    assert_eq!(choose(&Want::Any, None, &[]), Choice::Install);
    assert_eq!(
        choose(&Want::Any, None, &s(&["20.1.0"])),
        Choice::Ours("20.1.0".into())
    );
}

#[test]
fn request_forms() {
    for w in [Want::Any, Want::AtLeast(vec![18]), Want::Unjudged] {
        assert_eq!(request("node", &w), "node@lts");
    }
    assert_eq!(request("node", &Want::Prefix(vec![22, 3])), "node@22.3");
    assert_eq!(request("go", &Want::AtLeast(vec![1, 22])), "go");
}

fn folder(tools: &Path, version: &str) -> PathBuf {
    let dir = tools.join("installs/node").join(version);
    fs::create_dir_all(dir.join("bin")).unwrap();
    dir
}

#[test]
fn an_unrecorded_folder_is_not_installed() {
    let t = tempfile::tempdir().unwrap();
    folder(t.path(), "22.4.0");
    assert!(installed_in(t.path(), "node").is_empty());
    assert!(bins(t.path(), "node", "22.4.0").is_empty());
}

#[test]
fn a_record_without_its_folder_is_not_installed() {
    let t = tempfile::tempdir().unwrap();
    let bin = t.path().join("installs/node/22.4.0/bin");
    record(t.path(), "node", "22.4.0", &[bin]).unwrap();
    assert!(installed_in(t.path(), "node").is_empty());
    assert!(bins(t.path(), "node", "22.4.0").is_empty());
}

#[test]
fn a_recorded_bin_outside_the_folder_is_dropped() {
    let t = tempfile::tempdir().unwrap();
    let dir = folder(t.path(), "22.4.0");
    let good = dir.join("bin");
    let all = [
        good.clone(),
        "/usr/bin".into(),
        dir.join("../../.."),
        good.clone(),
    ];
    record(t.path(), "node", "22.4.0", &all).unwrap();
    assert_eq!(installed_in(t.path(), "node"), ["22.4.0"]);
    assert_eq!(bins(t.path(), "node", "22.4.0"), [good.clone(), good]);
}

#[test]
fn a_version_without_a_program_folder_is_not_installed() {
    let t = tempfile::tempdir().unwrap();
    folder(t.path(), "22.4.0");
    // As after the home folder was renamed: the record names the old place.
    let old = "/elsewhere/installs/node/22.4.0/bin".into();
    record(t.path(), "node", "22.4.0", &[old]).unwrap();
    assert!(installed_in(t.path(), "node").is_empty());
}

#[test]
fn hostile_names_never_reach_the_disk() {
    let t = tempfile::tempdir().unwrap();
    let tools = t.path().join("tools");
    folder(&tools, "1");
    for (name, version) in [
        ("..", "1"),
        ("node", ".."),
        ("node", "a/b"),
        ("a/b", "1"),
        ("node", ""),
    ] {
        let e = record(&tools, name, version, &[]).unwrap_err();
        assert_eq!(e.kind(), ErrorKind::InvalidInput);
        let e = remove(&tools, name, version).unwrap_err();
        assert_eq!(e.kind(), ErrorKind::InvalidInput);
        assert!(bins(&tools, name, version).is_empty());
    }
    assert!(installed_in(&tools, "..").is_empty());
    assert!(!tools.join("done").exists());
    assert!(tools.join("installs/node/1").exists());
}

#[test]
fn remove_takes_only_that_version_and_its_links() {
    let t = tempfile::tempdir().unwrap();
    let tools = t.path();
    for v in ["22.4.0", "20.1.0"] {
        let bin = folder(tools, v).join("bin");
        record(tools, "node", v, &[bin]).unwrap();
    }
    let dir = tools.join("installs/node");
    symlink("./22.4.0", dir.join("22")).unwrap();
    symlink("22", dir.join("lts")).unwrap();
    symlink(dir.join("22.4.0"), dir.join("latest")).unwrap();
    symlink("./20.1.0", dir.join("20")).unwrap();

    remove(tools, "node", "22.4.0").unwrap();
    let mut left: Vec<_> = fs::read_dir(&dir)
        .unwrap()
        .map(|e| e.unwrap().file_name().into_string().unwrap())
        .collect();
    left.sort();
    assert_eq!(left, ["20", "20.1.0"]);
    assert_eq!(installed_in(tools, "node"), ["20.1.0"]);
    // Again, and after a removal cut short, is not an error.
    symlink("./22.4.0", dir.join("22")).unwrap();
    remove(tools, "node", "22.4.0").unwrap();
    assert!(fs::symlink_metadata(dir.join("22")).is_err());
}

#[test]
fn a_linked_installs_folder_is_not_followed() {
    for linked in ["installs", "installs/node"] {
        let t = tempfile::tempdir().unwrap();
        let tools = t.path().join("tools");
        let bin = folder(&tools, "22.4.0").join("bin");
        record(&tools, "node", "22.4.0", &[bin]).unwrap();
        // The same tree, but reached through a planted link.
        let link = tools.join(linked);
        let away = t.path().join("away");
        fs::rename(&link, &away).unwrap();
        symlink(&away, &link).unwrap();
        assert!(installed_in(&tools, "node").is_empty(), "{linked}");
        assert!(bins(&tools, "node", "22.4.0").is_empty(), "{linked}");
        let before = fs::read_dir(&away).unwrap().count();
        remove(&tools, "node", "22.4.0").unwrap();
        assert!(fs::symlink_metadata(&link).is_err(), "{linked}");
        assert_eq!(fs::read_dir(&away).unwrap().count(), before, "{linked}");
    }
}

#[test]
fn removal_copes_with_read_only_folders_and_follows_no_link() {
    let tmp = tempfile::tempdir().unwrap();
    let (tools, outside) = (tmp.path().join("tools"), tmp.path().join("outside"));
    let ro = tools.join("installs/node/1.0.0/ro");
    let mode = |p: &std::path::Path, m| fs::set_permissions(p, fs::Permissions::from_mode(m));
    for folder in [&ro, &outside] {
        fs::create_dir_all(folder).unwrap();
        fs::write(folder.join("f"), "").unwrap();
    }
    std::os::unix::fs::symlink(&outside, ro.join("link")).unwrap();
    mode(&ro, 0o555).unwrap();
    mode(&outside, 0o555).unwrap();
    remove(&tools, "node", "1.0.0").unwrap();
    assert!(!tools.join("installs/node/1.0.0").exists());
    assert_eq!(
        fs::metadata(&outside).unwrap().permissions().mode() & 0o777,
        0o555
    );
    assert!(outside.join("f").exists());
    mode(&outside, 0o755).unwrap();
}
