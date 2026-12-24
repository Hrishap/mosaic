//! The hardened git runner: git runs only via `Command` with an argument list, in
//! a clean environment, with hooks, fsmonitor, lazy fetch and every transport off
//! and user and system config ignored. Repo-local config is still read, so each
//! call first lists it and refuses a repository that sets a key which can run a
//! program. A submodule has its own config: run `check_submodules` before any
//! command that enters submodules (`status`, `switch`).

use crate::ExecError;
use std::ffi::OsStr;
use std::os::unix::ffi::OsStrExt;
use std::path::Path;
use std::process::{Command, Stdio};

/// Run git in `dir` and return stdout; any failure becomes a refusal with git's stderr.
pub fn run(dir: &Path, args: &[&OsStr]) -> Result<Vec<u8>, ExecError> {
    run_with_stderr(dir, args).map(|(out, _)| out)
}

/// Like [`run`], also returning stderr: git exits 0 after some warnings.
pub fn run_with_stderr(dir: &Path, args: &[&OsStr]) -> Result<(Vec<u8>, Vec<u8>), ExecError> {
    check_config(dir, args)?;
    spawn(dir, args)
}

/// Refuses if the local or worktree config git would read for this call sets a
/// key that can run a program. Included files are refused, not followed: a
/// conditional include can change what applies after a switch.
// shortcut: one extra git process per call, cache per folder if it shows up in timings
fn check_config(dir: &Path, args: &[&OsStr]) -> Result<(), ExecError> {
    // The same `--git-dir`, so the same `config.worktree` is read.
    let mut list: Vec<&OsStr> = args
        .iter()
        .copied()
        .take_while(|a| a.as_bytes().starts_with(b"--git-dir="))
        .collect();
    list.extend(["config", "--list", "-z", "--show-scope"].map(OsStr::new));
    let (out, _) = spawn(dir, &list)?;
    // `<scope>\0<key>\n<value>\0`, or `<scope>\0<key>\0` for a key without value.
    let mut fields = out.split(|b| *b == 0);
    while let (Some(scope), Some(entry)) = (fields.next(), fields.next()) {
        let key = entry.split(|b| *b == b'\n').next().unwrap_or(entry);
        let key = String::from_utf8_lossy(key);
        if matches!(scope, b"local" | b"worktree") && runs_a_program(&key) {
            return Err(ExecError::Refused(format!(
                "repository config sets {key}, which can run a program; not run"
            )));
        }
    }
    Ok(())
}

/// `key` as git lists it: section and name in lower case, the subsection (which
/// may contain dots) as written.
fn runs_a_program(key: &str) -> bool {
    let Some((section, rest)) = key.split_once('.') else {
        return false;
    };
    let (sub, name) = match rest.rsplit_once('.') {
        Some((sub, name)) => (Some(sub), name),
        None => (None, rest),
    };
    matches!(
        (section, sub, name),
        ("filter", Some(_), "clean" | "smudge" | "process")
            | ("diff", None, "external")
            | ("diff", Some(_), "command" | "textconv")
            | ("merge", Some(_), "driver")
            | (
                "core",
                None,
                "pager" | "sshcommand" | "gitproxy" | "alternaterefscommand"
            )
            | ("gpg", _, "program")
            | ("gpg", Some("ssh"), "defaultkeycommand")
            | ("include", None, "path")
            | ("includeif", Some(_), "path")
    )
}

fn spawn(dir: &Path, args: &[&OsStr]) -> Result<(Vec<u8>, Vec<u8>), ExecError> {
    let mut c = Command::new("git");
    c.env_clear()
        .env("PATH", std::env::var_os("PATH").unwrap_or_default())
        .env("LC_ALL", "C")
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_OPTIONAL_LOCKS", "0")
        // No tool needs the network: a partial clone must not start ssh or a helper.
        .env("GIT_NO_LAZY_FETCH", "1")
        // Beats a repository's `protocol.<name>.allow`, which `protocol.allow` does not.
        .env("GIT_ALLOW_PROTOCOL", "")
        .arg("-C")
        .arg(dir)
        .args([
            "-c",
            "core.hooksPath=/dev/null",
            "-c",
            "core.fsmonitor=false",
            "-c",
            "protocol.allow=never",
        ])
        .args(args)
        .stdin(Stdio::null());
    let o = c
        .output()
        .map_err(|e| ExecError::Io(dir.to_path_buf(), e))?;
    if o.status.success() {
        Ok((o.stdout, o.stderr))
    } else {
        let err = String::from_utf8_lossy(&o.stderr);
        Err(ExecError::Refused(format!("git failed: {}", err.trim())))
    }
}
