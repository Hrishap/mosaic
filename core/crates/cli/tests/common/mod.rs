//! `apply` asks only at a terminal, so the tests that approve need one.
//! And a fake model server, so that no test reaches a real one.

// Each test binary uses its own part of this.
#![allow(dead_code)]

use std::ffi::{OsStr, OsString};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::os::unix::ffi::{OsStrExt, OsStringExt};
use std::path::Path;
use std::process::{ChildStdout, Command, Output, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::thread;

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
    stub_mise(home);
    talk(home, args, redirect, early, &[input], None)
}

/// [`on_terminal`] with only `path` as PATH, typing one answer at each prompt.
pub fn answering(home: &Path, args: &[&OsStr], path: &OsStr, answers: &[&str]) -> Output {
    stub_mise(home);
    talk(home, args, "", None, answers, Some(path))
}

/// The one way to run without a mise: it can only say no, so nothing is fetched.
pub fn refusing_without_mise(home: &Path, args: &[&OsStr], path: &OsStr) -> Output {
    talk(home, args, "", None, &["no\n"], Some(path))
}

/// A mise that only fails, unless one is there: without it, a yes to a missing
/// tool would download the real one. Whatever can answer a prompt needs this.
pub fn stub_mise(home: &Path) {
    let program = home
        .join(".local/share/mosaic/mise")
        .join(mosaic_executor::mise::VERSION)
        .join("bin/mise");
    if program.exists() {
        return;
    }
    std::fs::create_dir_all(program.parent().unwrap()).unwrap();
    // Written by a child, so no test thread holds it open for writing when it runs.
    let written = Command::new("/bin/sh")
        .args([
            "-c",
            "printf '#!/bin/sh\\nexit 1\\n' > \"$1\" && chmod 755 \"$1\"",
            "sh",
        ])
        .arg(&program)
        .status()
        .unwrap();
    assert!(written.success());
}

fn talk(
    home: &Path,
    args: &[&OsStr],
    redirect: &str,
    early: Option<Early>,
    answers: &[&str],
    path: Option<&OsStr>,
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
    let mut command = Command::new("/usr/bin/script");
    if let Some(path) = path {
        command.env("PATH", path);
    }
    let mut child = command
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
        assert!(read_until(&mut stdout, &mut seen, text.trim_end(), 1));
        typed();
    }
    // Without a prompt the child ends by itself, and there is nothing to type.
    for (i, answer) in answers.iter().enumerate() {
        if !read_until(&mut stdout, &mut seen, PROMPT, i + 1) {
            break;
        }
        let _ = stdin.write_all(answer.as_bytes());
    }
    drop(stdin);
    stdout.read_to_end(&mut seen).unwrap();
    let mut o = child.wait_with_output().unwrap();
    o.stdout = String::from_utf8_lossy(&seen)
        .replace("\r\n", "\n")
        .into_bytes();
    o
}

/// Until `text` was seen `times` times; `false` if the output ended first.
fn read_until(from: &mut ChildStdout, seen: &mut Vec<u8>, text: &str, times: usize) -> bool {
    let mut buf = [0; 4096];
    while String::from_utf8_lossy(seen).matches(text).count() < times {
        match from.read(&mut buf).unwrap() {
            0 => return false,
            n => seen.extend_from_slice(&buf[..n]),
        }
    }
    true
}

/// A model server that answers each request with the next reply. It returns
/// the address and the request bodies received so far.
pub fn fake(replies: Vec<String>) -> (String, std::sync::mpsc::Receiver<String>) {
    // The sender is dropped here, so nothing is held.
    fake_held(replies, std::sync::mpsc::channel().1)
}

/// `fake`, holding the last reply until `release` hears something.
pub fn fake_held(
    replies: Vec<String>,
    release: std::sync::mpsc::Receiver<()>,
) -> (String, std::sync::mpsc::Receiver<String>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap().to_string();
    let (sent, received) = std::sync::mpsc::channel();
    thread::spawn(move || {
        let last = replies.len() - 1;
        for (i, body) in replies.into_iter().enumerate() {
            let mut reader = BufReader::new(listener.accept().unwrap().0);
            let mut length = 0;
            loop {
                let mut line = String::new();
                reader.read_line(&mut line).unwrap();
                let line = line.to_ascii_lowercase();
                if let Some(v) = line.strip_prefix("content-length:") {
                    length = v.trim().parse().unwrap();
                }
                if line == "\r\n" {
                    break;
                }
            }
            let mut request = vec![0; length];
            reader.read_exact(&mut request).unwrap();
            let _ = sent.send(String::from_utf8(request).unwrap());
            if i == last {
                let _ = release.recv();
            }
            write!(
                reader.get_mut(),
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            )
            .unwrap();
        }
    });
    (addr, received)
}

/// A model server that only counts the connections made to it, and closes each.
pub fn unanswered() -> (String, Arc<AtomicUsize>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap().to_string();
    let count = Arc::new(AtomicUsize::new(0));
    let counted = count.clone();
    thread::spawn(move || {
        for connection in listener.incoming() {
            // Before the close, so a client that waits for it is already counted.
            counted.fetch_add(1, Ordering::SeqCst);
            drop(connection);
        }
    });
    (addr, count)
}

pub fn says(text: &str) -> String {
    serde_json::json!({"message": {"content": text}}).to_string()
}

pub fn calls(name: &str, args: serde_json::Value) -> String {
    serde_json::json!({"message": {"tool_calls": [{"function": {"name": name, "arguments": args}}]}})
        .to_string()
}
