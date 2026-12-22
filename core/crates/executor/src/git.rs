//! The hardened git runner: git runs only via `Command` with an argument list, in
//! a clean environment, with hooks and fsmonitor off and user and system config
//! ignored. Repo-local config is still read and can run commands (for example
//! `filter.*.smudge` and `filter.*.clean`).

use crate::ExecError;
use std::ffi::OsStr;
use std::path::Path;
use std::process::{Command, Stdio};

/// Run git in `dir` and return stdout; any failure becomes a refusal with git's stderr.
pub fn run(dir: &Path, args: &[&OsStr]) -> Result<Vec<u8>, ExecError> {
    run_with_stderr(dir, args).map(|(out, _)| out)
}

/// Like [`run`], also returning stderr: git exits 0 after some warnings.
pub fn run_with_stderr(dir: &Path, args: &[&OsStr]) -> Result<(Vec<u8>, Vec<u8>), ExecError> {
    let mut c = Command::new("git");
    c.env_clear()
        .env("PATH", std::env::var_os("PATH").unwrap_or_default())
        .env("LC_ALL", "C")
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_OPTIONAL_LOCKS", "0")
        .arg("-C")
        .arg(dir)
        .args([
            "-c",
            "core.hooksPath=/dev/null",
            "-c",
            "core.fsmonitor=false",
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
