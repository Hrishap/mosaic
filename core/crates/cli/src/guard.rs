//! The sandbox scans for planted nested `.git` folders after each step, but not
//! if this process is killed first (Ctrl-C, SIGTERM, a closed terminal). So a
//! second `mosaic`, in its own process group, waits on a pipe: if the pipe
//! closes before it is told the run ended, it does the scan itself.
//!
//! Sent to it: `dev ino path\0` for each `.git` there before the run, `end\0`,
//! then `done\n`.

use crate::Outcome;
use mosaic_broker::escape;
use mosaic_executor::sandbox::{repos, Repo};
use std::ffi::OsStr;
use std::io::{self, Read, Write};
use std::os::unix::ffi::OsStrExt;
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::thread::sleep;
use std::time::Duration;

/// The hidden subcommand.
pub const COMMAND: &str = "guard-steps";
/// For the sandbox to die (`--die-with-parent`) before the scan.
const PAUSE: Duration = Duration::from_secs(1);

/// Dropped without [`Guard::done`], as by any kind of death, it scans.
pub struct Guard(Child);

impl Guard {
    /// Call before the first step. Fails, as the step would, on a `.git` the
    /// sandbox refuses.
    pub fn start(dir: &Path) -> io::Result<Guard> {
        let mut list = Vec::new();
        for (path, dev, ino) in repos(dir, None, &mut |_| {})? {
            write!(list, "{dev} {ino} ")?;
            list.extend_from_slice(path.as_os_str().as_bytes());
            list.push(0);
        }
        list.extend_from_slice(b"end\0");
        // This binary, even if the file has been replaced since. A group of
        // its own keeps the terminal's signals from it.
        let mut child = Command::new("/proc/self/exe")
            .arg(COMMAND)
            .arg(dir)
            .process_group(0)
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .spawn()?;
        child
            .stdin
            .as_mut()
            .expect("piped above")
            .write_all(&list)?;
        Ok(Guard(child))
    }

    /// Every step has ended and been scanned after.
    pub fn done(mut self) {
        if let Some(mut pipe) = self.0.stdin.take() {
            let _ = pipe.write_all(b"done\n");
        }
        let _ = self.0.wait();
    }
}

/// The list, unless it was cut off or the run ended as it should.
fn unfinished(input: &[u8]) -> Option<Vec<Repo>> {
    let mut known = Vec::new();
    let mut rest = input;
    loop {
        let end = rest.iter().position(|&b| b == 0)?;
        let (record, after) = (&rest[..end], &rest[end + 1..]);
        rest = after;
        if record == b"end" {
            return (rest != b"done\n").then_some(known);
        }
        let mut parts = record.splitn(3, |&b| b == b' ');
        let mut number = || std::str::from_utf8(parts.next()?).ok()?.parse().ok();
        let (dev, ino) = (number()?, number()?);
        let path = PathBuf::from(OsStr::from_bytes(parts.next()?));
        known.push((path, dev, ino));
    }
}

/// The guard itself.
pub fn watch(dir: &Path) -> Outcome {
    let mut input = Vec::new();
    // What was read before an error is still good.
    let _ = io::stdin().read_to_end(&mut input);
    let Some(known) = unfinished(&input) else {
        return Ok(true);
    };
    // Said only at the end: the terminal may be gone, and nothing may stop the
    // scan halfway.
    let mut said = Vec::new();
    let mut ok = true;
    for _ in 0..2 {
        sleep(PAUSE);
        if let Err(e) = repos(dir, Some(&known), &mut |b| said.extend_from_slice(b)) {
            let why = format!("mosaic: {}\n", escape(e.to_string().as_bytes()));
            said.extend_from_slice(why.as_bytes());
            ok = false;
        }
    }
    let _ = io::stderr().write_all(&said);
    Ok(ok)
}
