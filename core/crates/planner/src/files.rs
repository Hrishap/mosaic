//! The list, read and search tools. Nothing here follows a link: every path
//! comes from [`Scope::resolve`] and is checked again on the open handle.

use crate::scope::{Refusal, Scope};
use mosaic_broker::escape;
use std::ffi::OsString;
use std::fs::{self, File};
use std::io;
use std::io::Read as _;
use std::os::fd::AsRawFd;
use std::os::unix::ffi::OsStrExt;
use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
use std::path::{Path, PathBuf};
use std::time::Instant;

pub(crate) const CAP: usize = 64 * 1024;
const SEARCH_FILE_CAP: usize = 1024 * 1024;
const CUT: &str = "[cut off]";

/// What a tool gives the model, and the files or folders it came from.
pub struct Read {
    pub content: String,
    pub sources: Vec<String>,
}

pub(crate) fn list_folder(s: &Scope, path: &str) -> Result<Read, Refusal> {
    let dir = s.resolve(path)?;
    let mut content = String::new();
    for (name, is_dir) in entries(&dir)? {
        let mut line = escape(name.as_bytes());
        if is_dir {
            line.push('/');
        }
        if matches!(s.resolve(dir.join(&name)), Err(Refusal::Excluded)) {
            line.push_str(" (excluded)");
        }
        if content.len() + line.len() + 1 > CAP {
            content.push_str(CUT);
            break;
        }
        content.push_str(&line);
        content.push('\n');
    }
    Ok(Read {
        content,
        sources: vec![source(s, &dir)],
    })
}

pub(crate) fn read_file(s: &Scope, path: &str) -> Result<Read, Refusal> {
    let file = s.resolve(path)?;
    let (content, cut) = text(&file, CAP)?;
    let mut content = content.ok_or_else(|| missing("not a text file"))?;
    if cut {
        content.push('\n');
        content.push_str(CUT);
    }
    Ok(Read {
        content,
        sources: vec![source(s, &file)],
    })
}

pub(crate) fn search_text(s: &Scope, query: &str, deadline: Instant) -> Result<Read, Refusal> {
    let query = query.to_lowercase();
    let (mut content, mut sources) = (String::new(), Vec::new());
    let (mut skipped, mut cut) = (0, false);
    // Popped from the end, so children go on in reverse to be read in order.
    let mut todo: Vec<(PathBuf, bool)> = vec![(s.dir().to_path_buf(), true)];
    'walk: while let Some((path, is_dir)) = todo.pop() {
        if Instant::now() >= deadline {
            cut = true;
            break;
        }
        // Excluded or gone: not searched, and not told apart.
        if !s.resolve(&path).is_ok_and(|p| p == path) {
            continue;
        }
        if is_dir {
            match entries(&path) {
                Ok(list) => todo.extend(
                    list.into_iter()
                        .rev()
                        .map(|(name, is_dir)| (path.join(name), is_dir)),
                ),
                Err(_) => skipped += 1,
            }
            continue;
        }
        // Links and special files stop here: they are never followed or opened.
        if !fs::symlink_metadata(&path).is_ok_and(|m| m.is_file()) {
            continue;
        }
        let Ok((Some(body), false)) = text(&path, SEARCH_FILE_CAP) else {
            skipped += 1;
            continue;
        };
        let name = source(s, &path);
        for (i, line) in body.lines().enumerate() {
            if !line.to_lowercase().contains(&query) {
                continue;
            }
            if sources.last() != Some(&name) {
                sources.push(name.clone());
            }
            let found = format!("{name}:{}: {line}\n", i + 1);
            let room = CAP - content.len();
            if found.len() > room {
                content.push_str(&found[..found.floor_char_boundary(room)]);
                cut = true;
                break 'walk;
            }
            content.push_str(&found);
        }
    }
    if !content.is_empty() && !content.ends_with('\n') {
        content.push('\n');
    }
    if skipped > 0 {
        content.push_str(&format!(
            "[{skipped} skipped: too large, not text or unreadable]\n"
        ));
    }
    if cut {
        content.push_str(CUT);
    }
    Ok(Read { content, sources })
}

/// `content` held to `limit` bytes, and marked if it was cut.
pub(crate) fn cap(mut content: String, limit: usize) -> String {
    if content.len() > limit {
        content.truncate(content.floor_char_boundary(limit));
        content.push('\n');
        content.push_str(CUT);
    }
    content
}

fn missing(why: impl ToString) -> Refusal {
    Refusal::Missing(why.to_string())
}

/// `path` relative to the scoped folder; a linked worktree stays absolute.
fn source(s: &Scope, path: &Path) -> String {
    let rel = path.strip_prefix(s.dir()).unwrap_or(path);
    if rel.as_os_str().is_empty() {
        return "./".into();
    }
    escape(rel.as_os_str().as_bytes())
}

/// Opens a resolved path without blocking. The path may have changed since it
/// was checked, so the handle must be at exactly that path (no link was
/// followed) and, if a file, have no other name.
fn open(canon: &Path) -> Result<(File, fs::Metadata), Refusal> {
    // O_NONBLOCK (Linux, x86 and arm): a FIFO must not hang.
    let file = File::options()
        .read(true)
        .custom_flags(0o4000)
        .open(canon)
        .map_err(missing)?;
    let meta = file.metadata().map_err(missing)?;
    let at = fs::read_link(handle(&file)).map_err(missing)?;
    if at != canon || (meta.is_file() && meta.nlink() != 1) {
        return Err(Refusal::Excluded);
    }
    Ok((file, meta))
}

fn handle(file: &File) -> String {
    format!("/proc/self/fd/{}", file.as_raw_fd())
}

/// (name, is a real folder) of everything in `dir`, sorted.
fn entries(dir: &Path) -> Result<Vec<(OsString, bool)>, Refusal> {
    let (file, meta) = open(dir)?;
    if !meta.is_dir() {
        return Err(missing("not a folder"));
    }
    // Read through the handle, not the name.
    let mut list = fs::read_dir(handle(&file))
        .and_then(|d| {
            d.map(|e| e.and_then(|e| Ok((e.file_name(), e.file_type()?.is_dir()))))
                .collect::<io::Result<Vec<_>>>()
        })
        .map_err(missing)?;
    list.sort();
    Ok(list)
}

/// The first `cap` bytes of a regular file, `None` if they are not text, and
/// whether there was more.
fn text(path: &Path, cap: usize) -> Result<(Option<String>, bool), Refusal> {
    let (file, meta) = open(path)?;
    if !meta.is_file() {
        return Err(missing("not a regular file"));
    }
    let mut bytes = Vec::new();
    file.take(cap as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(missing)?;
    let cut = bytes.len() > cap;
    bytes.truncate(cap);
    // The cap may split a character; that alone does not make it binary.
    if let Err(e) = std::str::from_utf8(&bytes) {
        if cut && e.error_len().is_none() {
            bytes.truncate(e.valid_up_to());
        }
    }
    let text = String::from_utf8(bytes).ok().filter(|t| !t.contains('\0'));
    Ok((text, cut))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::symlink;

    /// What `open` is for: a link swapped in after `resolve` is not followed.
    #[test]
    fn open_refuses_a_path_through_a_link() {
        let tmp = tempfile::tempdir().unwrap();
        let base = tmp.path().canonicalize().unwrap();
        fs::create_dir(base.join("real")).unwrap();
        fs::write(base.join("real/a"), "x").unwrap();
        symlink("real", base.join("dir-link")).unwrap();
        symlink("real/a", base.join("file-link")).unwrap();
        assert!(open(&base.join("real/a")).is_ok());
        for name in ["dir-link", "dir-link/a", "file-link"] {
            assert!(
                matches!(open(&base.join(name)), Err(Refusal::Excluded)),
                "{name}"
            );
        }
    }
}
