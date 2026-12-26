//! `apply` asks only at a terminal, so the tests that approve need one.

use std::ffi::{OsStr, OsString};
use std::io::{Read, Write};
use std::os::unix::ffi::{OsStrExt, OsStringExt};
use std::path::Path;
use std::process::{ChildStdout, Command, Output, Stdio};

const PROMPT: &str = "Type yes to approve: ";

/// Run `mosaic args` on a pseudo-terminal made by util-linux `script`, typing
/// `input` once the approval prompt appears. stderr arrives merged into `stdout`,
/// and so does the echo of `input`. `redirect` is shell text put after the command.
pub fn on_terminal(home: &Path, args: &[&OsStr], redirect: &str, input: &str) -> Output {
    terminal(home, args, redirect, None, input)
}

/// Text typed before the prompt, and what to call once the terminal has it.
type Early<'a> = (&'a str, &'a dyn Fn());

pub fn terminal(
    home: &Path,
    args: &[&OsStr],
    redirect: &str,
    early: Option<Early>,
    input: &str,
) -> Output {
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
    let mut stdin = child.stdin.take().unwrap();
    let mut stdout = child.stdout.take().unwrap();
    let mut seen = Vec::new();
    if let Some((text, typed)) = early {
        stdin.write_all(text.as_bytes()).unwrap();
        // The echo shows that the terminal holds the text.
        assert!(read_until(&mut stdout, &mut seen, text.trim_end()));
        typed();
    }
    // Without a prompt the child ends by itself, and there is nothing to type.
    if read_until(&mut stdout, &mut seen, PROMPT) {
        let _ = stdin.write_all(input.as_bytes());
    }
    drop(stdin);
    stdout.read_to_end(&mut seen).unwrap();
    let mut o = child.wait_with_output().unwrap();
    o.stdout = String::from_utf8_lossy(&seen)
        .replace("\r\n", "\n")
        .into_bytes();
    o
}

/// `false` if the output ended first.
fn read_until(from: &mut ChildStdout, seen: &mut Vec<u8>, text: &str) -> bool {
    let mut buf = [0; 4096];
    while !String::from_utf8_lossy(seen).contains(text) {
        match from.read(&mut buf).unwrap() {
            0 => return false,
            n => seen.extend_from_slice(&buf[..n]),
        }
    }
    true
}
