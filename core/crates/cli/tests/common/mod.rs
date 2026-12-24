//! `apply` asks only at a terminal, so the tests that approve need one.

use std::ffi::{OsStr, OsString};
use std::io::Write;
use std::os::unix::ffi::{OsStrExt, OsStringExt};
use std::path::Path;
use std::process::{Command, Output, Stdio};

/// Run `mosaic args` on a pseudo-terminal made by util-linux `script`, typing
/// `input`. stderr arrives merged into `stdout`, and so does the echo of `input`.
/// `redirect` is shell text put after the command.
pub fn on_terminal(home: &Path, args: &[&OsStr], redirect: &str, input: &str) -> Output {
    let mut line = Vec::new();
    for a in std::iter::once(OsStr::new(env!("CARGO_BIN_EXE_mosaic"))).chain(args.iter().copied()) {
        line.push(b'\'');
        for &b in a.as_bytes() {
            match b {
                b'\'' => line.extend_from_slice(br"'\''"),
                _ => line.push(b),
            }
        }
        line.extend_from_slice(b"' ");
    }
    line.extend_from_slice(redirect.as_bytes());
    let mut child = Command::new("script")
        .arg("-qec")
        .arg(OsString::from_vec(line))
        .arg("/dev/null")
        .env("HOME", home)
        .env("SHELL", "/bin/sh")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("util-linux script");
    // The child may exit without reading; a broken pipe is fine.
    let _ = child.stdin.take().unwrap().write_all(input.as_bytes());
    let mut o = child.wait_with_output().unwrap();
    o.stdout = String::from_utf8_lossy(&o.stdout)
        .replace("\r\n", "\n")
        .into_bytes();
    o
}
