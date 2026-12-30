//! A fake `mise` script and `file://` archives, shared by the tests that drive it.

// Each test file uses its own part.
#![allow(dead_code)]

use mosaic_executor::mise::{Mise, VERSION};
use mosaic_executor::sandbox::available;
use sha2::{Digest, Sha256};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use tempfile::TempDir;

pub const V: &str = "3.12.16";

pub fn home() -> (TempDir, PathBuf) {
    available().expect("these tests need bwrap");
    let tmp = tempfile::tempdir().unwrap();
    let home = tmp.path().canonicalize().unwrap();
    (tmp, home)
}

/// Written by a child, so no test thread holds it open for writing when it runs.
pub fn script(path: &Path, text: &str) {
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

pub fn entry(version: &str, checksum: &str, url: &str) -> String {
    format!(
        "[[tools.python]]\nversion = \"{version}\"\nbackend = \"core:python\"\n\n\
         [tools.python.\"platforms.linux-x64\"]\n{checksum}\nurl = \"{url}\"\n"
    )
}

pub fn sum() -> String {
    format!("checksum = \"sha256:{}\"", "a".repeat(64))
}

pub fn good() -> String {
    entry(V, &sum(), "https://example.invalid/python.tar.gz")
}

pub fn lock(entry: &str) -> String {
    format!("cat > mise.lock <<'END'\n{entry}END")
}

pub const INSTALL: &str = r#"d="$MISE_DATA_DIR/installs/python/3.12.16"
mkdir -p "$d/bin"; touch "$MISE_DATA_DIR/ran"; echo installed"#;
pub const BINS: &str = r#"echo "warning: noise"
echo "$MISE_DATA_DIR/installs/python/3.12.16/bin"; echo /usr/bin"#;

pub fn fake(home: &Path, latest: &str, lock: &str, install: &str) -> Mise {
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

pub fn archive(home: &Path) -> (String, String, u64) {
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
