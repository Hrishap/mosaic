//! The list, read and search tools. Nothing here follows a link: every path
//! comes from [`Scope::resolve`] and is checked again on the open handle.

use crate::pdf::{self, Pdf};
use crate::scope::{Refusal, Scope};
use mosaic_broker::escape;
use std::ffi::{OsStr, OsString};
use std::fs::{self, File};
use std::io;
use std::io::Read as _;
use std::os::fd::AsRawFd;
use std::os::unix::ffi::OsStrExt;
use std::os::unix::fs::{FileExt, MetadataExt, OpenOptionsExt};
use std::path::{Path, PathBuf};
use std::time::Instant;

pub(crate) const CAP: usize = 64 * 1024;
pub(crate) const SEARCH_FILE_CAP: usize = 1024 * 1024;
pub(crate) const CUT: &str = "[cut off]";

/// What a tool gives the model, and the files or folders it came from.
#[derive(Default)]
pub struct Read {
    pub content: String,
    pub sources: Vec<String>,
    /// How many bytes of `content` must survive a cut for each source to
    /// count; one not listed here needs any byte at all.
    pub(crate) ends: Vec<usize>,
    /// Excluded files with changes, for the user to be told of.
    pub(crate) excluded: usize,
    /// Something was left out without the cut mark at the end.
    pub(crate) partial: bool,
}

impl Read {
    pub(crate) fn new(content: String, source: String) -> Read {
        Read {
            content,
            sources: vec![source],
            ..Read::default()
        }
    }

    /// Holds `content` and its mark to `limit` bytes and drops the sources the
    /// cut took away.
    pub(crate) fn cap(&mut self, limit: usize) {
        if self.content.len() <= limit {
            return;
        }
        let room = limit.saturating_sub(CUT.len() + 1);
        let kept = self.content.floor_char_boundary(room);
        self.content.truncate(kept);
        if kept > 0 {
            self.content.push('\n');
        }
        self.content.push_str(CUT);
        let mut i = 0;
        let ends = &self.ends;
        self.sources.retain(|_| {
            i += 1;
            ends.get(i - 1).copied().unwrap_or(1) <= kept
        });
        // Kept sources are a prefix: ends only grow.
        self.ends.truncate(self.sources.len());
    }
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
    Ok(Read::new(content, source(s, &dir)))
}

pub(crate) fn read_file(s: &Scope, path: &str) -> Result<Read, Refusal> {
    read_resolved(s, &s.resolve(path)?)
}

/// `read_file` of a path [`Scope::resolve`] has already returned.
pub(crate) fn read_resolved(s: &Scope, file: &Path) -> Result<Read, Refusal> {
    let (mut content, cut) = match pdf(file)? {
        Some(open) => match pdf::extract(open, OsStr::new("pdftotext"), CAP, pdf::TIME) {
            Pdf::Text(content, cut) => (content, cut),
            Pdf::Failed => return Err(missing("no text could be read from this PDF")),
            Pdf::TooLarge => return Err(missing("this PDF is too large")),
            Pdf::Missing => return Err(missing("install poppler-utils to read PDFs")),
        },
        None => {
            let (content, cut) = text(file, CAP)?;
            (content.ok_or_else(|| missing("not a text file"))?, cut)
        }
    };
    if cut {
        content.push('\n');
        content.push_str(CUT);
    }
    Ok(Read::new(content, source(s, file)))
}

/// What [`walk`] could not give its visitor.
pub(crate) struct Walked {
    /// Too large, not text or unreadable.
    pub(crate) skipped: usize,
    /// Entries still waiting when the deadline passed.
    pub(crate) left: usize,
}

/// Gives `visit` the name and text of every file that may be read, in order,
/// until it returns false. Folders named in `skip` are not entered.
pub(crate) fn walk(
    s: &Scope,
    deadline: Instant,
    skip: &[&str],
    visit: &mut dyn FnMut(&str, &str) -> bool,
) -> Walked {
    let mut walked = Walked {
        skipped: 0,
        left: 0,
    };
    // Popped from the end, so children go on in reverse to be read in order.
    let mut todo: Vec<(PathBuf, bool)> = vec![(s.dir().to_path_buf(), true)];
    while let Some((path, is_dir)) = todo.pop() {
        if Instant::now() >= deadline {
            walked.left = todo.len() + 1;
            break;
        }
        // Excluded or gone: not searched, and not told apart.
        if !s.resolve(&path).is_ok_and(|p| p == path) {
            continue;
        }
        if is_dir {
            let named = path.file_name();
            if path != s.dir() && named.is_some_and(|n| skip.iter().any(|k| n == *k)) {
                continue;
            }
            match entries(&path) {
                Ok(list) => todo.extend(
                    list.into_iter()
                        .rev()
                        .map(|(name, is_dir)| (path.join(name), is_dir)),
                ),
                Err(_) => walked.skipped += 1,
            }
            continue;
        }
        // Links and special files stop here: they are never followed or opened.
        if !fs::symlink_metadata(&path).is_ok_and(|m| m.is_file()) {
            continue;
        }
        let Ok((Some(body), false)) = text(&path, SEARCH_FILE_CAP) else {
            walked.skipped += 1;
            continue;
        };
        // A PDF in plain ASCII reads as text; its syntax is not searched.
        if body.starts_with("%PDF-") {
            walked.skipped += 1;
            continue;
        }
        if !visit(&source(s, &path), &body) {
            break;
        }
    }
    walked
}

pub(crate) fn search_text(s: &Scope, query: &str, deadline: Instant) -> Result<Read, Refusal> {
    let query = query.to_lowercase();
    let (mut content, mut sources, mut ends) = (String::new(), Vec::<String>::new(), Vec::new());
    let mut full = false;
    let walked = walk(s, deadline, &[], &mut |name, body| {
        for (i, line) in body.lines().enumerate() {
            if !line.to_lowercase().contains(&query) {
                continue;
            }
            let prefix = format!("{name}:{}:", i + 1);
            let found = format!("{prefix} {line}\n");
            let room = CAP - content.len();
            if sources.last().is_none_or(|last| last != name) && prefix.len() <= room {
                sources.push(name.to_string());
                ends.push(content.len() + prefix.len());
            }
            if found.len() > room {
                content.push_str(&found[..found.floor_char_boundary(room)]);
                full = true;
                return false;
            }
            content.push_str(&found);
        }
        true
    });
    let (skipped, cut) = (walked.skipped, full || walked.left > 0);
    if !content.is_empty() && !content.ends_with('\n') {
        content.push('\n');
    }
    // A search that was cut short cannot say this.
    if content.is_empty() && !cut {
        content.push_str("no matches; excluded files are not searched\n");
    }
    if skipped > 0 {
        content.push_str(&format!(
            "[{skipped} skipped: too large, not text or unreadable]\n"
        ));
    }
    if cut {
        content.push_str(CUT);
    }
    Ok(Read {
        content,
        sources,
        ends,
        ..Read::default()
    })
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
pub(crate) fn entries(dir: &Path) -> Result<Vec<(OsString, bool)>, Refusal> {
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
pub(crate) fn text(path: &Path, cap: usize) -> Result<(Option<String>, bool), Refusal> {
    let file = regular(path)?;
    let mut bytes = Vec::new();
    file.take(cap as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(missing)?;
    let cut = bytes.len() > cap;
    bytes.truncate(cap);
    Ok((utf8(bytes, cut), cut))
}

/// `bytes` as text, `None` if they are not.
pub(crate) fn utf8(mut bytes: Vec<u8>, cut: bool) -> Option<String> {
    // The cap may split a character; that alone does not make it binary.
    if let Err(e) = std::str::from_utf8(&bytes) {
        if cut && e.error_len().is_none() {
            bytes.truncate(e.valid_up_to());
        }
    }
    String::from_utf8(bytes).ok().filter(|t| !t.contains('\0'))
}

fn regular(path: &Path) -> Result<File, Refusal> {
    let (file, meta) = open(path)?;
    if !meta.is_file() {
        return Err(missing("not a regular file"));
    }
    Ok(file)
}

/// The open file, at its start, if `path` passes `open`'s checks and starts with `%PDF-`.
pub(crate) fn pdf(path: &Path) -> Result<Option<File>, Refusal> {
    let file = regular(path)?;
    // Reading at an offset leaves the file at its start.
    let mut magic = [0; 5];
    let is_pdf = file.read_exact_at(&mut magic, 0).is_ok() && &magic == b"%PDF-";
    Ok(is_pdf.then_some(file))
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
