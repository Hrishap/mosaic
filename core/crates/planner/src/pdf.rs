//! The text of a PDF, from poppler's `pdftotext`, within size and time limits.

use crate::files;
use std::ffi::OsStr;
use std::fs::File;
use std::io::{self, Read as _};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant};

pub(crate) const PDF_CAP: u64 = 20 * 1024 * 1024;
pub(crate) const TIME: Duration = Duration::from_secs(10);
/// A small file of compressed text can otherwise take gigabytes.
const MEMORY: &str = "--as=1073741824";
/// Seconds. Ends the program if `mosaic` is killed and no longer times it.
const CPU: &str = "--cpu=10";

pub(crate) enum Pdf {
    /// The text, and whether it was cut at the cap.
    Text(String, bool),
    Failed,
    TooLarge,
    Missing,
}

/// Gives `program` the open file on standard input, never a path, and reads at
/// most `cap` bytes of text from it.
pub(crate) fn extract(file: File, program: &OsStr, cap: usize, time: Duration) -> Pdf {
    match file.metadata() {
        Ok(meta) if meta.len() > PDF_CAP => return Pdf::TooLarge,
        Ok(_) => {}
        Err(_) => return Pdf::Failed,
    }
    // prlimit execs the program, so the child to kill is the program itself.
    let mut command = Command::new("prlimit");
    command
        .args([MEMORY, CPU, "--"])
        .arg(program)
        .args(["-q", "-enc", "UTF-8", "-", "-"])
        .env_clear()
        .env("LC_ALL", "C")
        .stdin(file)
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    if let Some(path) = std::env::var_os("PATH") {
        command.env("PATH", path);
    }
    let mut child = match command.spawn() {
        Ok(child) => child,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Pdf::Missing,
        Err(_) => return Pdf::Failed,
    };
    let got = output(&mut child, cap, time);
    // Does nothing to a child that has been waited for.
    let _ = child.kill();
    let _ = child.wait();
    let mut bytes = match got {
        Ok(bytes) => bytes,
        Err(why) => return why,
    };
    let cut = bytes.len() > cap;
    bytes.truncate(cap);
    match files::utf8(bytes, cut).map(|t| t.replace('\x0c', "")) {
        Some(text) if !text.trim().is_empty() => Pdf::Text(text, cut),
        _ => Pdf::Failed,
    }
}

/// Up to `cap + 1` bytes of the child's output, or why there is none. Output
/// over `cap` is returned without waiting for the child.
fn output(child: &mut Child, cap: usize, time: Duration) -> Result<Vec<u8>, Pdf> {
    let deadline = Instant::now() + time;
    let stdout = child.stdout.take().ok_or(Pdf::Failed)?;
    let (send, receive) = mpsc::channel();
    // Never joined: a process the child started may hold the pipe open.
    thread::spawn(move || {
        let mut bytes = Vec::new();
        let read = stdout.take(cap as u64 + 1).read_to_end(&mut bytes);
        let _ = send.send(read.map(|_| bytes));
    });
    let got = receive.recv_timeout(time).ok().and_then(Result::ok);
    let bytes = got.ok_or(Pdf::Failed)?;
    if bytes.len() > cap {
        return Ok(bytes);
    }
    loop {
        match child.try_wait().map_err(|_| Pdf::Failed)? {
            Some(status) if status.success() => return Ok(bytes),
            // prlimit's status when it cannot find the program.
            Some(status) if status.code() == Some(127) => return Err(Pdf::Missing),
            Some(_) => return Err(Pdf::Failed),
            None if Instant::now() >= deadline => return Err(Pdf::Failed),
            None => thread::sleep(Duration::from_millis(5)),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Runs `body` as the program. A child shell writes the script: a write
    /// handle of ours could be inherited by another test's process, and running
    /// the script would then fail with "text file busy".
    fn fake(body: &str, cap: usize, time: Duration) -> Pdf {
        let tmp = tempfile::tempdir().unwrap();
        let script = tmp.path().join("pdftotext");
        let made = Command::new("sh")
            .args([
                "-c",
                r#"printf '#!/bin/sh\n%s\n' "$1" > "$0" && chmod +x "$0""#,
            ])
            .arg(&script)
            .arg(body)
            .status();
        assert!(made.unwrap().success());
        extract(tempfile::tempfile().unwrap(), script.as_os_str(), cap, time)
    }

    fn text(body: &str) -> Pdf {
        fake(body, 100, TIME)
    }

    #[test]
    fn a_slow_program_is_killed() {
        let start = Instant::now();
        // The second closes its output first: the wait for its exit is limited too.
        for body in ["exec sleep 60", "echo a; exec sleep 60 >&-"] {
            assert!(matches!(
                fake(body, 100, Duration::from_secs(1)),
                Pdf::Failed
            ));
        }
        assert!(start.elapsed() < Duration::from_secs(5));
    }

    /// So it ends even if `mosaic` is killed and no longer times it.
    #[test]
    fn the_program_has_a_cpu_limit() {
        assert!(matches!(text("ulimit -t"), Pdf::Text(t, false) if t == "10\n"));
    }

    #[test]
    fn a_failed_or_absent_program_is_told_apart() {
        assert!(matches!(text("echo partial; exit 1"), Pdf::Failed));
        let none = extract(
            tempfile::tempfile().unwrap(),
            OsStr::new("/no/such/pdftotext"),
            100,
            TIME,
        );
        assert!(matches!(none, Pdf::Missing));
    }

    #[test]
    fn the_program_runs_with_limited_memory_as_the_child_itself() {
        // `ulimit -v` is in KiB. Our own child, so the time limit kills it.
        let want = format!("1048576\n{}\n", std::process::id());
        assert!(matches!(text("ulimit -v; echo $PPID"), Pdf::Text(t, false) if t == want));
    }

    #[test]
    fn output_stops_at_the_cap() {
        let start = Instant::now();
        assert!(matches!(text("exec yes"), Pdf::Text(t, true) if t.len() <= 100));
        assert!(start.elapsed() < Duration::from_secs(5));
        // A character the cap splits is not a failure.
        assert!(matches!(fake("printf 'aé'", 2, TIME), Pdf::Text(t, true) if t == "a"));
    }

    #[test]
    fn page_breaks_are_removed_and_blank_output_fails() {
        assert!(matches!(text(r"printf 'a\n\fb\n'"), Pdf::Text(t, false) if t == "a\nb\n"));
        assert!(matches!(text(r"printf '\f\f'"), Pdf::Failed));
        assert!(matches!(text(r"printf 'a\0'"), Pdf::Failed));
    }

    #[test]
    fn a_huge_file_is_not_run() {
        let file = tempfile::tempfile().unwrap();
        file.set_len(PDF_CAP + 1).unwrap();
        let got = extract(file, OsStr::new("/no/such/pdftotext"), 100, TIME);
        assert!(matches!(got, Pdf::TooLarge));
    }
}
