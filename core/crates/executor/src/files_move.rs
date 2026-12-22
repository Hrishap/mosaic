//! `files.move`: rename(2) without overwrite, files and symlinks only.

use crate::ExecError;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::ffi::CString;
use std::fs::{self, File};
use std::io::{self, ErrorKind, Read};
use std::os::unix::ffi::OsStrExt;
use std::os::unix::fs::MetadataExt;
use std::path::Path;

/// Move `from` to `to` and return `{size, mtime, sha256}` of what was moved.
/// A final symlink is moved as the link itself. Never overwrites, never copies.
/// With `expect` (undo), nothing moves unless the file still matches that fingerprint.
/// Without it, missing destination folders are created and counted in `created`.
pub(crate) fn run(from: &Path, to: &Path, expect: Option<&Value>) -> Result<Value, ExecError> {
    let err = |e| ExecError::Io(from.to_path_buf(), e);
    let m = fs::symlink_metadata(from).map_err(err)?;
    let digest = if m.file_type().is_symlink() {
        Sha256::digest(fs::read_link(from).map_err(err)?.as_os_str().as_bytes())
    } else if m.file_type().is_file() {
        let mut file = File::open(from).map_err(err)?;
        // Refuse if the name was swapped between the stat and the open.
        let opened = file.metadata().map_err(err)?;
        if (opened.dev(), opened.ino()) != (m.dev(), m.ino()) {
            return Err(ExecError::Io(
                from.to_path_buf(),
                io::Error::other("file changed while being read"),
            ));
        }
        let mut h = Sha256::new();
        let mut buf = vec![0; 64 * 1024];
        loop {
            match file.read(&mut buf).map_err(err)? {
                0 => break,
                n => h.update(&buf[..n]),
            }
        }
        h.finalize()
    } else {
        return Err(ExecError::NotAFile(from.to_path_buf()));
    };
    // i64 nanoseconds cover 1677-2262; outside that, fail before moving (no wrap, no panic).
    let mtime = m
        .mtime()
        .checked_mul(1_000_000_000)
        .and_then(|s| s.checked_add(m.mtime_nsec()))
        .ok_or_else(|| err(io::Error::other("modification time out of range")))?;
    // rename keeps size and mtime, so the pre-move stat describes the destination.
    let mut fp = json!({
        "size": m.len(),
        "mtime": mtime,
        "sha256": digest.iter().map(|b| format!("{b:02x}")).collect::<String>(),
    });
    if let Some(want) = expect {
        if ["size", "mtime", "sha256"].iter().any(|k| want[k] != fp[k]) {
            return Err(ExecError::Refused(format!(
                "file changed since it was moved: {}",
                from.display()
            )));
        }
    }
    let made = match expect {
        None => create_parents(to)?,
        Some(_) => 0,
    };
    let moved = rename_noreplace(from, to);
    if moved.is_err() {
        remove_parents(to, made);
    }
    match moved {
        Ok(()) => {
            if made > 0 {
                fp["created"] = json!(made);
            }
            Ok(fp)
        }
        Err(e) if e.kind() == ErrorKind::AlreadyExists => {
            Err(ExecError::DestinationExists(to.to_path_buf()))
        }
        // shortcut: no copy-and-verify yet, add when a real folder needs it.
        Err(e) if e.kind() == ErrorKind::CrossesDevices => Err(ExecError::CrossFilesystem(
            from.to_path_buf(),
            to.to_path_buf(),
        )),
        Err(e) => Err(ExecError::Io(to.to_path_buf(), e)),
    }
}

/// Create the missing ancestors of `p`, outermost first; returns how many.
fn create_parents(p: &Path) -> Result<usize, ExecError> {
    let missing: Vec<&Path> = p
        .ancestors()
        .skip(1)
        .take_while(
            |d| matches!(fs::symlink_metadata(d), Err(e) if e.kind() == ErrorKind::NotFound),
        )
        .collect();
    for (i, dir) in missing.iter().enumerate().rev() {
        if let Err(e) = fs::create_dir(dir) {
            remove_parents(missing[i], missing.len() - i - 1);
            return Err(ExecError::Io(dir.to_path_buf(), e));
        }
    }
    Ok(missing.len())
}

/// Remove up to `n` nearest ancestors of `p`. rmdir only, so a folder that has
/// gained anything since stays, and so do those above it.
pub(crate) fn remove_parents(p: &Path, n: usize) {
    for dir in p.ancestors().skip(1).take(n) {
        if fs::remove_dir(dir).is_err() {
            break;
        }
    }
}

/// renameat2(RENAME_NOREPLACE): atomic, fails with EEXIST instead of replacing.
/// std has no binding and libc is not an approved dependency, so declare it here.
/// A filesystem without RENAME_NOREPLACE support fails with EINVAL (fail closed).
fn rename_noreplace(from: &Path, to: &Path) -> io::Result<()> {
    use std::ffi::{c_char, c_int, c_uint};
    extern "C" {
        fn renameat2(
            olddirfd: c_int,
            oldpath: *const c_char,
            newdirfd: c_int,
            newpath: *const c_char,
            flags: c_uint,
        ) -> c_int;
    }
    const AT_FDCWD: c_int = -100;
    const RENAME_NOREPLACE: c_uint = 1;
    let from = CString::new(from.as_os_str().as_bytes())?;
    let to = CString::new(to.as_os_str().as_bytes())?;
    // SAFETY: both pointers are NUL-terminated strings that outlive the call;
    // renameat2 (glibc >= 2.28) only reads them.
    let r = unsafe {
        renameat2(
            AT_FDCWD,
            from.as_ptr(),
            AT_FDCWD,
            to.as_ptr(),
            RENAME_NOREPLACE,
        )
    };
    if r == 0 {
        Ok(())
    } else {
        Err(io::Error::last_os_error())
    }
}
