//! `mise` driven with a fake shell script and `file://` archives. No internet.

use mosaic_executor::mise::{Mise, VERSION};
use mosaic_executor::sandbox::available;
use mosaic_executor::tools::{bins, installed_in, want};
use sha2::{Digest, Sha256};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};
use tempfile::TempDir;

const V: &str = "3.12.16";

fn home() -> (TempDir, PathBuf) {
    available().expect("these tests need bwrap");
    let tmp = tempfile::tempdir().unwrap();
    let home = tmp.path().canonicalize().unwrap();
    (tmp, home)
}

/// Written by a child, so no test thread holds it open for writing when it runs.
fn script(path: &Path, text: &str) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    let mut child = Command::new("sh")
        .args(["-c", "cat > \"$1\" && chmod 755 \"$1\"", "sh"])
        .arg(path)
        .stdin(Stdio::piped())
        .spawn()
        .unwrap();
    child
        .stdin
        .take()
        .unwrap()
        .write_all(text.as_bytes())
        .unwrap();
    assert!(child.wait().unwrap().success());
}

fn entry(version: &str, checksum: &str, url: &str) -> String {
    format!(
        "[[tools.python]]\nversion = \"{version}\"\nbackend = \"core:python\"\n\n\
         [tools.python.\"platforms.linux-x64\"]\n{checksum}\nurl = \"{url}\"\n"
    )
}

fn sum() -> String {
    format!("checksum = \"sha256:{}\"", "a".repeat(64))
}

fn good() -> String {
    entry(V, &sum(), "https://example.invalid/python.tar.gz")
}

fn lock(entry: &str) -> String {
    format!("cat > mise.lock <<'END'\n{entry}END")
}

const INSTALL: &str = r#"d="$MISE_DATA_DIR/installs/python/3.12.16"
mkdir -p "$d/bin"; touch "$MISE_DATA_DIR/ran"; echo installed"#;
const BINS: &str = r#"echo "warning: noise"
echo "$MISE_DATA_DIR/installs/python/3.12.16/bin"; echo /usr/bin"#;

fn fake(home: &Path, latest: &str, lock: &str, install: &str) -> Mise {
    let program = home.join(format!(".local/share/mosaic/mise/{VERSION}/bin/mise"));
    script(
        &program,
        &format!(
            "#!/bin/sh\ncase \"$1\" in\nlatest)\n{latest}\n;;\nlock)\n{lock}\n;;\n\
             install)\n{install}\n;;\nbin-paths)\n{BINS}\n;;\nesac\n"
        ),
    );
    Mise::new(home)
}

fn archive(home: &Path) -> (String, String, u64) {
    let from = home.join("from");
    script(&from.join("mise/bin/mise"), "#!/bin/sh\n");
    let file = home.join("mise.tar.gz");
    let status = Command::new("tar")
        .arg("-czf")
        .arg(&file)
        .arg("-C")
        .arg(&from)
        .arg("mise")
        .status()
        .unwrap();
    assert!(status.success());
    let bytes = fs::read(&file).unwrap();
    let sha = Sha256::digest(&bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    (
        format!("file://{}", file.display()),
        sha,
        bytes.len() as u64,
    )
}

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
    mise.fetch(&mut |_| {}).unwrap();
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
    assert_eq!(locked.sha256, "a".repeat(64));
    assert!(String::from_utf8_lossy(&out).contains("installed"));
    assert_eq!(installed_in(mise.tools(), "python"), [V]);
    let bin = mise.tools().join("installs/python").join(V).join("bin");
    assert_eq!(bins(mise.tools(), "python", V), [bin]);
    assert!(!home.join(".cache/mosaic/mise").exists());
    // A recorded copy is left alone.
    mise.install("python", V, &mut |_| {}).unwrap_err();
    assert_eq!(installed_in(mise.tools(), "python"), [V]);
}

#[test]
fn no_checksum_no_install() {
    let (_tmp, home) = home();
    let url = "https://example.invalid/p";
    let blake = format!("checksum = \"blake3:{}\"", "a".repeat(64));
    let other = "[[tools.node]]\nversion = \"1\"\n";
    for text in [
        entry(V, "", url),
        entry(V, &blake, url),
        entry(V, &sum(), "http://example.invalid/p"),
        entry("3.12.15", &sum(), url),
        format!("{}{}", good(), good()),
        format!("{}{other}", good()),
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
