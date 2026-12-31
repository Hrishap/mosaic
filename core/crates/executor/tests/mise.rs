//! `mise` driven with a fake shell script and `file://` archives. No internet.

use mosaic_executor::mise::{Mise, VERSION};
mod common;

use common::*;
use mosaic_executor::tools::{bins, installed_in, want};
use std::fs;
use std::time::{Duration, Instant};

#[test]
fn fetch_checks_size_and_checksum() {
    let (_tmp, home) = home();
    let real = Mise::new(&home);
    assert!(real.source().unwrap().0.contains(VERSION));
    let (url, sha, size) = archive(&home);
    let beside = home.join(".local/share/mosaic/mise");
    for (sha, size) in [("0".repeat(64), size), (sha.clone(), size - 1)] {
        let mise = Mise::new(&home).with_source(url.clone(), sha, size);
        mise.fetch(&mut |_| {}).unwrap_err();
        assert!(!mise.present());
        let left: Vec<_> = fs::read_dir(&beside)
            .unwrap()
            .map(|e| e.unwrap().file_name())
            .collect();
        assert_eq!(left, ["lock"]);
    }
    let mise = Mise::new(&home).with_source(url.clone(), sha, size);
    assert_eq!(mise.source().unwrap(), (url.as_str(), size));
    assert!(!mise.present());
    let mut out = Vec::new();
    let got = mise.fetch(&mut |b| out.extend_from_slice(b)).unwrap();
    assert!(got.checksum.starts_with("sha256:"), "{}", got.checksum);
    let out = String::from_utf8_lossy(&out);
    let said = format!("from {}\nchecksum {}\n", got.url, got.checksum);
    assert!(out.contains(&said), "{out}");
    assert!(mise.present());
}

#[test]
fn latest_checks_the_answer() {
    let (_tmp, home) = home();
    let ask = |body: &str| fake(&home, body, "", "").latest("node", &want(Some("22")));
    assert_eq!(ask("echo 'mise WARN x'; echo 22.24.0").unwrap(), "22.24.0");
    for body in ["echo 20.1.0", "true", "echo ../x", "echo 22.24.0; exit 1"] {
        let e = ask(body).unwrap_err();
        assert!(e.contains("node@22"), "{body}: {e}");
    }
}

#[test]
fn install_records_programs_and_returns_the_lock_entry() {
    let (_tmp, home) = home();
    let mise = fake(&home, "", &lock(&good()), INSTALL);
    let mut out = Vec::new();
    let locked = mise
        .install("python", V, &mut |b| out.extend_from_slice(b))
        .unwrap();
    assert_eq!(locked.url, "https://example.invalid/python.tar.gz");
    assert_eq!(locked.checksum, format!("sha256:{}", "a".repeat(64)));
    let out = String::from_utf8_lossy(&out);
    // Said before the download, each on its own line.
    let said = format!("from {}\nchecksum {}\n", locked.url, locked.checksum);
    let (before, after) = out.split_once(&said).expect("address and checksum");
    assert!(
        after.contains("installed") && !before.contains("installed"),
        "{out}"
    );
    assert_eq!(installed_in(mise.tools(), "python"), [V]);
    let bin = mise.tools().join("installs/python").join(V).join("bin");
    assert_eq!(bins(mise.tools(), "python", V), [bin]);
    assert!(!home.join(".cache/mosaic/mise").exists());
    // A recorded copy is left alone.
    mise.install("python", V, &mut |_| {}).unwrap_err();
    assert_eq!(installed_in(mise.tools(), "python"), [V]);
}

#[test]
fn a_sha512_checksum_is_accepted() {
    let (_tmp, home) = home();
    let sum = format!("sha512:{}", "b".repeat(128));
    let text = entry(
        V,
        &format!("checksum = \"{sum}\""),
        "https://example.invalid/m",
    );
    let mise = fake(&home, "", &lock(&text), INSTALL);
    let mut out = Vec::new();
    let locked = mise
        .install("python", V, &mut |b| out.extend_from_slice(b))
        .unwrap();
    assert_eq!(locked.checksum, sum);
    let out = String::from_utf8_lossy(&out);
    assert!(out.contains(&format!("\nchecksum {sum}\n")), "{out}");
}

#[test]
fn no_checksum_no_install() {
    let (_tmp, home) = home();
    let url = "https://example.invalid/p";
    let bad = |kind: &str, hex: String| entry(V, &format!("checksum = \"{kind}:{hex}\""), url);
    let other = "[[tools.node]]\nversion = \"1\"\n";
    for text in [
        entry(V, "", url),
        bad("blake3", "a".repeat(64)),
        bad("md5", "a".repeat(32)),
        bad("sha256", "a".repeat(63)),
        bad("sha256", "a".repeat(128)),
        bad("sha512", "a".repeat(64)),
        bad("sha512", "a".repeat(129)),
        bad("sha512", "g".repeat(128)),
        entry(V, &format!("checksum = \"{}\"", "a".repeat(64)), url),
        entry(V, &sum(), "http://example.invalid/p"),
        entry("3.12.15", &sum(), url),
        format!("{}{}", good(), good()),
        format!("{}{other}", good()),
        // It is printed, so it cannot hold a line of its own.
        entry(V, &sum(), "https://example.invalid/p\\nsha256 0"),
    ] {
        let mise = fake(&home, "", &lock(&text), INSTALL);
        mise.install("python", V, &mut |_| {}).unwrap_err();
        assert!(!mise.tools().join("ran").exists(), "{text}");
    }
    // A link planted in place of the lock file is not read.
    fs::write(home.join("real.lock"), good()).unwrap();
    let link = format!("ln -s {} mise.lock", home.join("real.lock").display());
    let mise = fake(&home, "", &link, INSTALL);
    mise.install("python", V, &mut |_| {}).unwrap_err();
    assert!(!mise.tools().join("ran").exists());
}

#[test]
fn over_the_limit_is_stopped() {
    let (_tmp, home) = home();
    let flood = "head -c 5000 /dev/zero > \"$MISE_DOWNLOADS_DIR.part\"; sleep 30";
    let mise = fake(&home, "", flood, INSTALL).with_limit(1000);
    let start = Instant::now();
    let e = mise.install("python", V, &mut |_| {}).unwrap_err();
    assert!(e.contains("limit of 1000 bytes"), "{e}");
    assert!(start.elapsed() < Duration::from_secs(5));
    assert!(!home.join(".cache/mosaic/mise").exists());
    // What is staged in TMPDIR counts too.
    let staged = "head -c 5000 /dev/zero > \"$TMPDIR/part\" && sleep 30";
    let mise = fake(&home, "", staged, INSTALL).with_limit(1000);
    let e = mise.install("python", V, &mut |_| {}).unwrap_err();
    assert!(e.contains("limit of 1000 bytes"), "{e}");
}

#[test]
fn a_failed_install_leaves_nothing() {
    let (_tmp, home) = home();
    let fails = format!("{INSTALL}\necho broke here; exit 1");
    let mise = fake(&home, "", &lock(&good()), &fails);
    let e = mise.install("python", V, &mut |_| {}).unwrap_err();
    assert!(e.contains("broke here"), "{e}");
    assert!(!mise.tools().join("installs/python").join(V).exists());
    assert!(installed_in(mise.tools(), "python").is_empty());
}

#[test]
fn programs_must_be_inside_the_version_folder() {
    let (_tmp, home) = home();
    let linked = r#"d="$MISE_DATA_DIR/installs/python/3.12.16"
mkdir -p "$d"; ln -s /usr/bin "$d/bin""#;
    let mise = fake(&home, "", &lock(&good()), linked);
    mise.install("python", V, &mut |_| {}).unwrap_err();
    assert!(installed_in(mise.tools(), "python").is_empty());
}

#[test]
fn half_an_install_is_replaced() {
    let (_tmp, home) = home();
    let mise = fake(&home, "", &lock(&good()), INSTALL);
    let folder = mise.tools().join("installs/python").join(V);
    fs::create_dir_all(&folder).unwrap();
    fs::write(folder.join("junk"), "").unwrap();
    mise.install("python", V, &mut |_| {}).unwrap();
    assert!(!folder.join("junk").exists());
    assert_eq!(installed_in(mise.tools(), "python"), [V]);
}

#[test]
fn mise_sees_no_project_or_home() {
    let (_tmp, home) = home();
    let project = home.join("proj/mise.toml");
    fs::create_dir_all(project.parent().unwrap()).unwrap();
    fs::write(&project, "[hooks]\n").unwrap();
    fs::write(home.join("secret"), "s").unwrap();
    let peek = format!(
        "if cat {}; then echo 1.0.1; elif cat {}; then echo 1.0.2; else echo 1.0.0; fi",
        project.display(),
        home.join("secret").display()
    );
    let mise = fake(&home, &peek, "", "");
    assert_eq!(mise.latest("go", &want(None)).unwrap(), "1.0.0");
}

/// Leaves a folder that cannot be written to, holding a file.
const LOCKED: &str = r#"mkdir -p "$d/ro"; touch "$d/ro/f"; chmod 555 "$d/ro""#;

#[test]
fn read_only_folders_left_behind_are_removed() {
    let (_tmp, home) = home();
    let fails =
        format!("{INSTALL}\n{LOCKED}\nd=\"$MISE_CACHE_DIR\"\n{LOCKED}\necho broke here; exit 1");
    let mise = fake(&home, "", &lock(&good()), &fails);
    let e = mise.install("python", V, &mut |_| {}).unwrap_err();
    assert!(
        e.contains("broke here") && !e.contains("clearing up"),
        "{e}"
    );
    assert!(!mise.tools().join("installs/python").join(V).exists());
    assert!(!home.join(".cache/mosaic/mise").exists());
}

#[test]
fn a_file_where_a_folder_belongs_is_replaced() {
    for at in [
        "installs/python".to_string(),
        format!("installs/python/{V}"),
    ] {
        let (_tmp, home) = home();
        let mise = fake(&home, "", &lock(&good()), INSTALL);
        let file = mise.tools().join(at);
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(&file, "junk").unwrap();
        mise.install("python", V, &mut |_| {}).unwrap();
        assert_eq!(installed_in(mise.tools(), "python"), [V]);
    }
}

#[test]
fn the_downloads_folder_of_the_tools_counts_and_is_emptied() {
    let (_tmp, home) = home();
    let flood = format!(
        "{INSTALL}\nmkdir -p \"$MISE_DATA_DIR/downloads\"\n\
         head -c 5000 /dev/zero > \"$MISE_DATA_DIR/downloads/part\"; sleep 30"
    );
    // The lock step passes: the limit is met only during `install`.
    let mise = fake(&home, "", &lock(&good()), &flood).with_limit(1000);
    let downloads = mise.tools().join("downloads");
    let start = Instant::now();
    let e = mise.install("python", V, &mut |_| {}).unwrap_err();
    assert!(e.contains("mise install stopped"), "{e}");
    assert!(e.contains("limit of 1000 bytes"), "{e}");
    assert!(start.elapsed() < Duration::from_secs(5));
    assert!(!mise.tools().join("installs/python").join(V).exists());
    assert!(!downloads.exists());
    // What an earlier run left is neither counted nor kept.
    fs::create_dir_all(&downloads).unwrap();
    fs::write(downloads.join("old"), [0; 5000]).unwrap();
    let mise = fake(&home, "", &lock(&good()), INSTALL).with_limit(1000);
    mise.install("python", V, &mut |_| {}).unwrap();
    assert!(!downloads.exists());
}

#[test]
fn a_linked_downloads_folder_is_not_followed() {
    let (_tmp, home) = home();
    let away = home.join("away");
    fs::create_dir(&away).unwrap();
    fs::write(away.join("keep"), [0; 5000]).unwrap();
    let mise = fake(&home, "", &lock(&good()), INSTALL).with_limit(1000);
    fs::create_dir_all(mise.tools()).unwrap();
    std::os::unix::fs::symlink(&away, mise.tools().join("downloads")).unwrap();
    mise.install("python", V, &mut |_| {}).unwrap();
    assert!(fs::symlink_metadata(mise.tools().join("downloads")).is_err());
    assert!(away.join("keep").exists());
}

#[test]
fn source_builds_are_off_and_the_callers_environment_is_left_out() {
    let (_tmp, home) = home();
    let dump = "env > \"$MISE_DATA_DIR/env\"; echo 1.0.0";
    let mise = fake(&home, dump, "", "");
    // cargo sets this for every test.
    assert!(std::env::var_os("CARGO_MANIFEST_DIR").is_some());
    mise.latest("go", &want(None)).unwrap();
    let env = fs::read_to_string(mise.tools().join("env")).unwrap();
    for name in ["PYTHON", "RUBY", "NODE", "ERLANG", "ALL"] {
        let line = format!("MISE_{name}_COMPILE=false");
        assert!(env.lines().any(|l| l == line), "{line}: {env}");
    }
    assert!(!env.contains("CARGO_"), "{env}");
}

/// A HOME with a tool, two versions of mise, a cache, and a folder outside them
/// that links inside lead to.
fn kept() -> (tempfile::TempDir, std::path::PathBuf) {
    let (tmp, home) = home();
    let data = home.join(".local/share/mosaic");
    let outside = home.join("outside");
    for folder in [
        data.join("tools/installs/go/1/bin"),
        data.join(format!("mise/{VERSION}/bin")),
        data.join("mise/2000.1.1"),
        home.join(".cache/mosaic/setup"),
        outside.clone(),
    ] {
        fs::create_dir_all(folder).unwrap();
    }
    fs::write(outside.join("keep"), "keep").unwrap();
    for dir in [data.join("tools"), home.join(".cache/mosaic")] {
        std::os::unix::fs::symlink(&outside, dir.join("link")).unwrap();
    }
    // As some installers leave them.
    let locked = data.join("tools/installs/go/1");
    fs::set_permissions(locked, std::os::unix::fs::PermissionsExt::from_mode(0o500)).unwrap();
    (tmp, home)
}

#[test]
fn erasing_tools_takes_every_mise_and_keeps_the_lock() {
    let (_tmp, home) = kept();
    let data = home.join(".local/share/mosaic");
    Mise::new(&home).erase_tools().unwrap();
    assert!(!data.join("tools").exists());
    let left: Vec<_> = fs::read_dir(data.join("mise"))
        .unwrap()
        .map(|e| e.unwrap().file_name())
        .collect();
    assert_eq!(left, ["lock"]);
    assert!(home.join("outside/keep").exists());
    assert!(home.join(".cache/mosaic/setup").exists());
}

#[test]
fn erasing_caches_takes_only_the_cache() {
    let (_tmp, home) = kept();
    Mise::new(&home).erase_caches().unwrap();
    assert!(!home.join(".cache/mosaic").exists());
    assert!(home.join("outside/keep").exists());
    assert!(home.join(".local/share/mosaic/tools/installs").exists());
}

#[test]
fn a_linked_folder_is_not_erased() {
    for linked in [
        ".local/share/mosaic/tools",
        ".local/share/mosaic/mise",
        ".cache/mosaic",
    ] {
        let (_tmp, home) = home();
        let outside = home.join("outside");
        fs::create_dir_all(outside.join("v")).unwrap();
        fs::write(outside.join("lock"), "keep").unwrap();
        let link = home.join(linked);
        fs::create_dir_all(link.parent().unwrap()).unwrap();
        std::os::unix::fs::symlink(&outside, &link).unwrap();
        let mise = Mise::new(&home);
        let result = match linked {
            ".cache/mosaic" => mise.erase_caches(),
            _ => mise.erase_tools(),
        };
        let why = result.unwrap_err();
        let said = format!(
            "{} is a link; erase what it leads to yourself",
            link.display()
        );
        assert_eq!(why, said);
        // Not even the lock file is made through a linked mise folder.
        if linked == ".local/share/mosaic/mise" {
            mise.erase_caches().unwrap_err();
        }
        assert_eq!(fs::read_to_string(outside.join("lock")).unwrap(), "keep");
        assert!(outside.join("v").exists(), "{linked}");
    }
}

#[test]
fn erasing_waits_for_another_run_of_mise() {
    let (_tmp, home) = kept();
    let lock = fs::File::create(home.join(".local/share/mosaic/mise/lock")).unwrap();
    lock.lock().unwrap();
    let mise = Mise::new(&home);
    for result in [mise.erase_tools(), mise.erase_caches()] {
        assert_eq!(result.unwrap_err(), "another run is using mise");
    }
    assert!(home.join(".local/share/mosaic/tools/installs").exists());
    assert!(home.join(".cache/mosaic/setup").exists());
}
