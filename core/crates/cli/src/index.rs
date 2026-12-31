//! `mosaic index` and `mosaic search`: the local full-text index. Nothing here
//! is written to the action ledger.

use crate::{at_terminal, load_grants, quoted, show, under_home, with_flags, Outcome, Terminal};
use mosaic_broker::grants::Grants;
use mosaic_broker::{escape, Approver};
use mosaic_planner::index::{path_beside, Folder, Index, State};
use std::error::Error;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

#[derive(clap::Subcommand)]
pub enum IndexCmd {
    /// Allow a folder and read it
    Add { folder: PathBuf },
    /// Forget a folder and erase its text
    Remove { folder: PathBuf },
    /// Keep a file or folder out of the index and of `ask`
    Exclude { path: PathBuf },
    /// Lift your own exclusion
    Include { path: PathBuf },
    /// Read every allowed folder again from nothing
    Rebuild,
    /// Erase the indexed text and the folder list
    Delete,
}

const NOTHING: &str = "no folder is indexed";

/// What erasing the index takes, as `index delete` and `privacy erase` say it.
pub(crate) const GOES: &str =
    "The indexed text and the folder list are erased; your files and exclusions stay.";

/// The index beside `db`, or `None` without making one.
pub(crate) fn existing(db: &Path) -> Result<Option<Index>, Box<dyn Error>> {
    let path = path_beside(db);
    Ok(match path.try_exists()? {
        true => Some(Index::open(&path)?),
        false => None,
    })
}

fn created(db: &Path) -> Result<Index, Box<dyn Error>> {
    let path = path_beside(db);
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    Ok(Index::open(&path)?)
}

/// `Undo with: mosaic index <verb> <path>`, ready to paste.
fn reverse(verb: &str, path: &Path, flags: &[(&str, &Path)]) -> String {
    let command = format!("Undo with: mosaic index {verb}");
    match quoted(path) {
        Some(p) => with_flags(format!("{command} {p}"), flags),
        None => with_flags(
            format!("{command}, giving the same path as this run"),
            flags,
        ),
    }
}

fn state(state: &State) -> String {
    match state {
        State::UpToDate => "up to date".into(),
        State::PermissionRequired => "permission required".into(),
        State::Unavailable => "unavailable".into(),
        // Already escaped by the index.
        State::Failed(why) => format!("failed: {why}"),
    }
}

fn line(f: &Folder) -> String {
    format!(
        "{}: {}, {} file(s), {} skipped",
        show(&f.path),
        state(&f.state),
        f.files,
        f.skipped
    )
}

pub fn run(db: &Path, grants: &Path, cmd: Option<IndexCmd>, flags: &[(&str, &Path)]) -> Outcome {
    let Some(cmd) = cmd else {
        return list(db, grants, false);
    };
    match cmd {
        IndexCmd::Add { folder } => {
            let Some(g) = load_grants(grants, db)? else {
                return Ok(false);
            };
            let home = under_home("").ok_or("HOME is not set")?;
            let added = created(db)?.add(&g, db, &home, &folder)?;
            say!("{}", line(&added));
            warn_unread_pdfs(std::slice::from_ref(&added));
            say!("{}", reverse("remove", &added.path, flags));
        }
        IndexCmd::Remove { folder } => {
            let folder = std::path::absolute(folder)?;
            if !match existing(db)? {
                Some(mut index) => index.remove(&folder)?,
                None => false,
            } {
                complain!("mosaic: not indexed: {}", show(&folder));
                return Ok(false);
            }
            say!("removed: {}", show(&folder));
            say!("{}", reverse("add", &folder, flags));
        }
        IndexCmd::Exclude { path } => {
            let stored = created(db)?.exclude(&path)?;
            // Likely a typo, though excluding ahead of time is allowed.
            let absent = match stored.try_exists() {
                Ok(false) => " (nothing is there now)",
                _ => "",
            };
            say!("excluded: {}{absent}", show(&stored));
            say!("{}", reverse("include", &stored, flags));
        }
        IndexCmd::Include { path } => {
            let path = std::path::absolute(path)?;
            if !match existing(db)? {
                Some(mut index) => index.include(&path)?,
                None => false,
            } {
                complain!("mosaic: not excluded by you: {}", show(&path));
                return Ok(false);
            }
            say!("no longer excluded: {}", show(&path));
            say!("{}", reverse("exclude", &path, flags));
        }
        IndexCmd::Rebuild => return list(db, grants, true),
        IndexCmd::Delete => return delete(db),
    }
    Ok(true)
}

/// `load_grants`, erasing all indexed text when there is no grants file, as
/// then nothing is granted.
fn granted(index: &mut Index, grants: &Path, db: &Path) -> Result<Option<Grants>, Box<dyn Error>> {
    let loaded = load_grants(grants, db)?;
    if loaded.is_none() {
        index.refresh(&Grants::default(), db)?;
    }
    Ok(loaded)
}

/// Refreshes, or rebuilds, then lists folders and exclusions.
fn list(db: &Path, grants: &Path, rebuild: bool) -> Outcome {
    let Some(mut index) = existing(db)? else {
        say!("{NOTHING}");
        return Ok(true);
    };
    let Some(g) = granted(&mut index, grants, db)? else {
        return Ok(false);
    };
    let folders = if rebuild {
        index.rebuild(&g, db)?
    } else {
        index.refresh(&g, db)?
    };
    if folders.is_empty() {
        say!("{NOTHING}");
    }
    for f in &folders {
        say!("{}", line(f));
    }
    warn_unread_pdfs(&folders);
    for path in index.excluded()? {
        say!("excluded: {}", show(&path));
    }
    Ok(true)
}

fn delete(db: &Path) -> Outcome {
    let Some(mut index) = existing(db)? else {
        say!("{NOTHING}");
        return Ok(true);
    };
    at_terminal()?;
    let prompt = format!("Delete the index? {GOES}\nThis cannot be undone.\n");
    if !Terminal.approve(&prompt) {
        say!("Nothing was deleted.");
        return Ok(false);
    }
    index.delete()?;
    say!("The index was deleted.");
    Ok(true)
}

/// Says which folders are not up to date and how many files were not read.
pub(crate) fn warn_unsearched(folders: &[Folder]) {
    for f in folders.iter().filter(|f| f.state != State::UpToDate) {
        complain!("mosaic: {}: {}", show(&f.path), state(&f.state));
    }
    let skipped: usize = folders
        .iter()
        .map(|f| f.skipped - f.no_pdftotext - f.not_read)
        .sum();
    if skipped > 0 {
        complain!("mosaic: {skipped} file(s) not searched (too large, not text or unreadable)");
    }
    warn_unread_pdfs(folders);
}

fn warn_unread_pdfs(folders: &[Folder]) {
    let pdfs: usize = folders.iter().map(|f| f.no_pdftotext).sum();
    if pdfs > 0 {
        complain!("mosaic: {pdfs} PDF(s) not searched: install poppler-utils");
    }
    let later: usize = folders.iter().map(|f| f.not_read).sum();
    if later > 0 {
        complain!("mosaic: {later} PDF(s) not read yet: run `mosaic index` again");
    }
}

pub fn search(db: &Path, grants: &Path, words: &[String]) -> Outcome {
    let Some(mut index) = existing(db)? else {
        say!("{NOTHING}");
        return Ok(true);
    };
    let Some(g) = granted(&mut index, grants, db)? else {
        return Ok(false);
    };
    let folders = index.refresh(&g, db)?;
    if folders.is_empty() {
        say!("{NOTHING}");
        return Ok(true);
    }
    warn_unsearched(&folders);
    let results = index.search(&g, db, &words.join(" "))?;
    for hit in &results.hits {
        for (n, text) in &hit.lines {
            say!("{}:{n}: {}", show(&hit.path), escape(text.as_bytes()));
        }
    }
    if results.more {
        say!("more results not shown");
    }
    if results.hits.is_empty() {
        say!("no matches");
    }
    Ok(true)
}
