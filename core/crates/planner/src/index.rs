//! A local full-text index of allowed folders. It keeps a copy of the user's
//! text, so whatever leaves the index is erased from the file, not only unlisted.

use crate::files::{self, Read, SEARCH_FILE_CAP};
use crate::pdf::{self, Pdf};
use crate::scope::{Refusal, Scope, ScopeError};
use mosaic_broker::escape;
use mosaic_broker::grants::{Denied, Grants};
use rusqlite::{ffi, params, Connection, OpenFlags, Transaction, TransactionBehavior};
use std::cmp::Reverse;
use std::collections::{BTreeSet, HashMap, HashSet};
use std::ffi::{OsStr, OsString};
use std::fs::{self, Permissions};
use std::io::{self, ErrorKind};
use std::os::unix::ffi::{OsStrExt, OsStringExt};
use std::os::unix::fs::{MetadataExt, OpenOptionsExt, PermissionsExt};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

/// The pragma zeroes what SQLite frees. FTS5 keeps deleted words until the
/// `rebuild` in `finish`; its own `secure-delete` is too slow per row.
const SCHEMA: &str = "
    PRAGMA secure_delete = ON;
    PRAGMA temp_store = MEMORY;
    CREATE TABLE IF NOT EXISTS folders (path BLOB PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS excludes (path BLOB PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS files (
        id INTEGER PRIMARY KEY, path BLOB UNIQUE NOT NULL, size INTEGER NOT NULL,
        mtime_ns INTEGER NOT NULL, ctime_ns INTEGER NOT NULL, skipped INTEGER NOT NULL);
    CREATE VIRTUAL TABLE IF NOT EXISTS docs
        USING fts5(body, tokenize = 'unicode61 remove_diacritics 0');
";

#[derive(Debug, thiserror::Error)]
pub enum IndexError {
    #[error("index database: {0}")]
    Db(#[from] rusqlite::Error),
    #[error("an interrupted write was found")]
    Interrupted,
    #[error("cannot use {0}: {1}")]
    Io(PathBuf, io::Error),
    #[error(transparent)]
    Folder(#[from] ScopeError),
    #[error("the home folder, and any folder holding it, cannot be indexed: {0}")]
    Home(PathBuf),
    #[error("nothing to search for")]
    NoWords,
}

/// At most this many files, and lines of each, are shown.
const HITS: usize = 20;
const LINES: usize = 3;
const LINE_CHARS: usize = 500;
/// No further PDF is started once one refresh has spent this long on them.
const PDF_BUDGET: Duration = Duration::from_secs(60);

/// A file that matched: it holds every word of the query, or in a partial match
/// some of them. Neither field is escaped.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Hit {
    pub path: PathBuf,
    /// Line numbers, from 1, and the lines.
    pub lines: Vec<(usize, String)>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Results {
    pub hits: Vec<Hit>,
    /// Whether files, lines or parts of lines were left out.
    pub more: bool,
    /// `Some`: these are partial matches, and the query words none of them holds.
    pub missing: Option<Vec<String>>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Folder {
    pub path: PathBuf,
    pub state: State,
    pub files: usize,
    pub skipped: usize,
    /// Of `skipped`, the PDFs left unread because `pdftotext` is missing.
    pub no_pdftotext: usize,
    /// Of `skipped`, the PDFs left for the next run: this one's time was spent.
    pub not_read: usize,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum State {
    UpToDate,
    PermissionRequired,
    Unavailable,
    Failed(String),
}

/// Where the index of the ledger at `ledger` is kept.
pub fn path_beside(ledger: &Path) -> PathBuf {
    ledger.with_file_name("index.db")
}

/// The user's exclusions. None, and nothing made, if there is no index.
pub fn exclusions(path: &Path) -> Result<Vec<PathBuf>, IndexError> {
    if !path
        .try_exists()
        .map_err(|e| IndexError::Io(path.into(), e))?
    {
        return Ok(Vec::new());
    }
    Index::open(path)?.excluded()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Stats {
    pub folders: usize,
    /// Files whose text is held.
    pub files: usize,
    /// The user's exclusions.
    pub excluded: usize,
}

/// What the index holds; `None` if there is none. Opened read-only, and not
/// through [`Index::open`], which can erase old text.
pub fn stats(path: &Path) -> Result<Option<Stats>, IndexError> {
    if !path
        .try_exists()
        .map_err(|e| IndexError::Io(path.into(), e))?
    {
        return Ok(None);
    }
    let db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    db.busy_timeout(Duration::from_secs(5))?;
    let count = |sql: &str| {
        db.query_row(sql, [], |r| r.get::<_, i64>(0))
            .map_err(|e| match e.sqlite_error() {
                // A hot journal, which only a writer may roll back.
                Some(f) if f.extended_code.get() == ffi::SQLITE_READONLY_ROLLBACK => {
                    IndexError::Interrupted
                }
                _ => e.into(),
            })
    };
    Ok(Some(Stats {
        folders: count("SELECT count(*) FROM folders")? as usize,
        files: count("SELECT count(*) FROM files WHERE skipped = 0")? as usize,
        excluded: count("SELECT count(*) FROM excludes")? as usize,
    }))
}

pub struct Index {
    db: Connection,
    also_excluded: Vec<PathBuf>,
    pdf_budget: Duration,
}

/// What a file's row says about it; a change in any of these rereads it.
type Stamp = (u64, i64, i64);

struct Row {
    id: i64,
    stamp: Stamp,
    skipped: bool,
}

impl Index {
    pub fn open(path: &Path) -> Result<Index, IndexError> {
        // Made before SQLite would, so it is never readable by others. SQLite
        // gives its journal the same mode.
        fs::File::options()
            .append(true)
            .create(true)
            .mode(0o600)
            .open(path)
            .and_then(|f| f.set_permissions(Permissions::from_mode(0o600)))
            .map_err(|e| IndexError::Io(path.into(), e))?;
        let db = Connection::open(path)?;
        // A long refresh holds the write lock; wait for it instead of failing.
        db.busy_timeout(Duration::from_secs(600))?;
        db.execute_batch(SCHEMA)?;
        upgrade(&db)?;
        Ok(Index {
            db,
            also_excluded: Vec::new(),
            pdf_budget: PDF_BUDGET,
        })
    }

    /// Allows `folder` and reads it.
    pub fn add(
        &mut self,
        grants: &Grants,
        ledger: &Path,
        home: &Path,
        folder: &Path,
    ) -> Result<Folder, IndexError> {
        let mut scope = Scope::new(grants.clone(), folder, ledger)?;
        let dir = scope.dir().to_path_buf();
        let home = home
            .canonicalize()
            .map_err(|e| IndexError::Io(home.into(), e))?;
        if home.starts_with(&dir) {
            return Err(IndexError::Home(dir));
        }
        scope.exclude(self.excluded()?);
        if scope.resolve(&dir).is_err() {
            return Err(ScopeError::Excluded(dir).into());
        }
        self.db.execute(
            "INSERT OR IGNORE INTO folders (path) VALUES (?1)",
            [bytes(&dir)],
        )?;
        let folders = self.refresh(grants, ledger)?;
        // Only another process removing it just now could make it absent.
        let added = folders.into_iter().find(|f| f.path == dir);
        added.ok_or_else(|| IndexError::Io(dir, ErrorKind::NotFound.into()))
    }

    /// Forgets `folder` and erases its text. `false`: it was not added.
    pub fn remove(&mut self, folder: &Path) -> Result<bool, IndexError> {
        let spellings = spellings(folder)?;
        let tx = write(&self.db)?;
        let mut found = false;
        for path in &spellings {
            found |= tx.execute("DELETE FROM folders WHERE path = ?1", [bytes(path)])? > 0;
        }
        if !found {
            return Ok(false);
        }
        // What another added folder still holds stays.
        let kept = paths(&tx, "folders")?;
        let mut erased = false;
        for (path, row) in rows(&tx)? {
            if spellings.iter().any(|s| path.starts_with(s))
                && !kept.iter().any(|k| path.starts_with(k))
            {
                erased |= erase(&tx, row.id)?;
            }
        }
        finish(&self.db, tx, erased)?;
        Ok(true)
    }

    /// Keeps `path`, and all below it, out, and erases what is held of it.
    /// Returns what was stored.
    pub fn exclude(&mut self, path: &Path) -> Result<PathBuf, IndexError> {
        // The resolved form, as `Scope` compares resolved paths.
        let stored = resolved(path)?;
        let tx = write(&self.db)?;
        tx.execute(
            "INSERT OR IGNORE INTO excludes (path) VALUES (?1)",
            [bytes(&stored)],
        )?;
        let mut erased = false;
        for (file, row) in rows(&tx)? {
            if file.starts_with(&stored) {
                erased |= erase(&tx, row.id)?;
            }
        }
        finish(&self.db, tx, erased)?;
        Ok(stored)
    }

    /// Lifts the user's exclusion of `path`. `false`: there was none.
    pub fn include(&mut self, path: &Path) -> Result<bool, IndexError> {
        let mut found = false;
        for spelling in spellings(path)? {
            let sql = "DELETE FROM excludes WHERE path = ?1";
            found |= self.db.execute(sql, [bytes(&spelling)])? > 0;
        }
        Ok(found)
    }

    pub fn excluded(&self) -> Result<Vec<PathBuf>, IndexError> {
        Ok(paths(&self.db, "excludes")?)
    }

    /// Also keeps these out of `refresh`, `search` and `read`, for this handle only.
    pub fn also_exclude(&mut self, paths: Vec<PathBuf>) {
        self.also_excluded.extend(paths);
    }

    /// Replaces the time one `refresh` may spend reading PDFs.
    pub fn set_pdf_budget(&mut self, budget: Duration) {
        self.pdf_budget = budget;
    }

    /// The user's exclusions and this handle's.
    fn hidden(&self, db: &Connection) -> rusqlite::Result<Vec<PathBuf>> {
        let mut hidden = paths(db, "excludes")?;
        hidden.extend(self.also_excluded.iter().cloned());
        Ok(hidden)
    }

    /// The scopes of the added folders that may be read now.
    fn scopes(
        &self,
        db: &Connection,
        grants: &Grants,
        ledger: &Path,
    ) -> rusqlite::Result<Vec<Scope>> {
        let hidden = self.hidden(db)?;
        let scopes = paths(db, "folders")?.into_iter().filter_map(|folder| {
            let mut scope = Scope::new(grants.clone(), &folder, ledger).ok()?;
            scope.exclude(hidden.clone());
            // A link put where the folder was is not followed.
            (scope.dir() == folder).then_some(scope)
        });
        Ok(scopes.collect())
    }

    /// The text of an indexed file, checked as a direct read is. The source is
    /// its escaped absolute path.
    pub fn read(&self, grants: &Grants, ledger: &Path, path: &Path) -> Result<Read, Refusal> {
        let scopes = self
            .scopes(&self.db, grants, ledger)
            .map_err(|e| Refusal::Missing(e.to_string()))?;
        let scope = scopes
            .iter()
            .find(|s| path.starts_with(s.dir()))
            .ok_or(Refusal::Outside)?;
        // As in `current`: a link put in the file's place is not followed.
        if scope.resolve(path)? != path {
            return Err(Refusal::Excluded);
        }
        let mut read = files::read_resolved(scope, path)?;
        read.sources = vec![escape(bytes(path))];
        Ok(read)
    }

    /// Reads what is new or changed and erases all that is no longer there or
    /// may no longer be read.
    pub fn refresh(&mut self, grants: &Grants, ledger: &Path) -> Result<Vec<Folder>, IndexError> {
        let tx = write(&self.db)?;
        let excluded = self.hidden(&tx)?;
        let mut old = rows(&tx)?;
        let mut seen = HashSet::new();
        let mut erased = false;
        let mut folders = Vec::new();
        let mut budget = self.pdf_budget;
        for path in paths(&tx, "folders")? {
            let mut folder = Folder {
                path,
                state: State::UpToDate,
                files: 0,
                skipped: 0,
                no_pdftotext: 0,
                not_read: 0,
            };
            match Scope::new(grants.clone(), &folder.path, ledger) {
                // A link put where the folder was is not followed.
                Ok(scope) if scope.dir() != folder.path => folder.state = State::Unavailable,
                Ok(mut scope) => {
                    scope.exclude(excluded.clone());
                    walk(
                        &tx,
                        &scope,
                        &mut folder,
                        &mut old,
                        &mut seen,
                        &mut erased,
                        &mut budget,
                    )?;
                }
                Err(e) => folder.state = state(e),
            }
            folders.push(folder);
        }
        for (path, row) in &old {
            if !seen.contains(path) {
                erased |= erase(&tx, row.id)?;
            }
        }
        finish(&self.db, tx, erased)?;
        Ok(folders)
    }

    /// The files that hold every word of `query`, best first. Does not
    /// refresh: a hit that has changed, or may no longer be read, is erased.
    pub fn search(
        &mut self,
        grants: &Grants,
        ledger: &Path,
        query: &str,
    ) -> Result<Results, IndexError> {
        self.matches(grants, ledger, query, false)
    }

    /// `search`, but when no file holds every word, the files that hold any of
    /// them: those holding more first.
    pub fn search_or_partial(
        &mut self,
        grants: &Grants,
        ledger: &Path,
        query: &str,
    ) -> Result<Results, IndexError> {
        let results = self.search(grants, ledger, query)?;
        if !results.hits.is_empty() {
            return Ok(results);
        }
        self.matches(grants, ledger, query, true)
    }

    fn matches(
        &mut self,
        grants: &Grants,
        ledger: &Path,
        query: &str,
        any: bool,
    ) -> Result<Results, IndexError> {
        let wanted: Vec<String> = words(query).collect();
        if wanted.is_empty() {
            return Err(IndexError::NoWords);
        }
        // Words hold no quote, so each is a plain FTS5 string.
        let expr: Vec<String> = wanted.iter().map(|w| format!("\"{w}\"")).collect();
        let distinct: BTreeSet<&str> = wanted.iter().map(String::as_str).collect();
        let tx = write(&self.db)?;
        let scopes = self.scopes(&tx, grants, ledger)?;
        let mut found: Vec<(usize, i64, PathBuf, Stamp)> = tx
            .prepare(
                "SELECT f.id, f.path, f.size, f.mtime_ns, f.ctime_ns
                 FROM docs JOIN files f ON f.id = docs.rowid
                 WHERE docs MATCH ?1 ORDER BY bm25(docs), f.path",
            )?
            .query_map([expr.join(if any { " OR " } else { " " })], |r| {
                let stamp = (r.get::<_, i64>(2)? as u64, r.get(3)?, r.get(4)?);
                Ok((0, r.get(0)?, path(r.get(1)?), stamp))
            })?
            .collect::<rusqlite::Result<_>>()?;
        if any {
            // How many of the words the stored text holds, to order by. One
            // body at a time: all of them at once may not fit in memory.
            let mut body = tx.prepare("SELECT body FROM docs WHERE rowid = ?1")?;
            for (count, id, ..) in &mut found {
                let held: HashSet<String> =
                    words(&body.query_row([*id], |r| r.get::<_, String>(0))?).collect();
                *count = distinct.iter().filter(|w| held.contains(**w)).count();
            }
            // Stable: equal counts keep the rank order.
            found.sort_by_key(|f| Reverse(f.0));
        }
        let mut unheld = distinct.clone();
        let mut results = Results::default();
        let mut erased = false;
        for (_, id, path, stamp) in found {
            let Some(body) = current(&tx, &scopes, &path, id, stamp)? else {
                erased |= erase(&tx, id)?;
                continue;
            };
            // FTS5 also splits at combining marks, so it may match only parts
            // of a word. Nothing is wrong with such a file: it is not erased.
            let held: HashSet<String> = words(&body).collect();
            let holds = |w: &&str| held.contains(*w);
            let matched = if any {
                distinct.iter().any(holds)
            } else {
                distinct.iter().all(holds)
            };
            if !matched {
                continue;
            }
            if results.hits.len() == HITS {
                results.more = true;
                break;
            }
            let mut lines: Vec<(usize, &str)> = body
                .lines()
                .enumerate()
                .filter(|(_, line)| words(line).any(|w| wanted.contains(&w)))
                .take(LINES + 1)
                .map(|(i, line)| (i + 1, line))
                .collect();
            results.more |= lines.len() > LINES;
            lines.truncate(LINES);
            let lines = lines
                .into_iter()
                .map(|(n, line)| {
                    let (shown, cut) = window(line, &wanted);
                    results.more |= cut;
                    (n, shown)
                })
                .collect();
            unheld.retain(|w| !held.contains(*w));
            results.hits.push(Hit { path, lines });
        }
        if any && !results.hits.is_empty() {
            results.missing = Some(unheld.into_iter().map(String::from).collect());
        }
        finish(&self.db, tx, erased)?;
        Ok(results)
    }

    /// Reads every allowed folder again from nothing.
    pub fn rebuild(&mut self, grants: &Grants, ledger: &Path) -> Result<Vec<Folder>, IndexError> {
        let tx = write(&self.db)?;
        tx.execute_batch("DELETE FROM docs; DELETE FROM files;")?;
        finish(&self.db, tx, true)?;
        self.refresh(grants, ledger)
    }

    /// Erases all text and the folder list. Exclusions stay.
    pub fn delete(&mut self) -> Result<(), IndexError> {
        let tx = write(&self.db)?;
        tx.execute_batch("DELETE FROM docs; DELETE FROM files; DELETE FROM folders;")?;
        finish(&self.db, tx, true)
    }
}

/// The alphanumeric runs of `text`, lowercased.
fn words(text: &str) -> impl Iterator<Item = String> + '_ {
    runs(text).map(str::to_lowercase)
}

fn runs(text: &str) -> impl Iterator<Item = &str> {
    text.split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
}

/// At most `LINE_CHARS` characters of `line`, holding its first wanted word,
/// with `…` on each cut side. Whether it was cut.
fn window(line: &str, wanted: &[String]) -> (String, bool) {
    let total = line.chars().count();
    if total <= LINE_CHARS {
        return (line.into(), false);
    }
    // Found in `line` itself: lowercasing may change lengths.
    let word = runs(line).find(|w| wanted.contains(&w.to_lowercase()));
    let (at, len) = word.map_or((0, 0), |w| {
        let byte = w.as_ptr() as usize - line.as_ptr() as usize;
        (line[..byte].chars().count(), w.chars().count())
    });
    let start = if at + len <= LINE_CHARS {
        0
    } else {
        let lead = LINE_CHARS.saturating_sub(len).min(LINE_CHARS / 5);
        at.saturating_sub(lead).min(total - LINE_CHARS)
    };
    let mut shown = String::from(if start > 0 { "…" } else { "" });
    shown.extend(line.chars().skip(start).take(LINE_CHARS));
    if start + LINE_CHARS < total {
        shown.push('…');
    }
    (shown, true)
}

/// The text of `path`, if an added folder may still read it and it is as it
/// was when indexed. That of a PDF is the stored one, not extracted again.
fn current(
    db: &Connection,
    scopes: &[Scope],
    path: &Path,
    id: i64,
    indexed: Stamp,
) -> rusqlite::Result<Option<String>> {
    let may = scopes
        .iter()
        .any(|s| path.starts_with(s.dir()) && s.resolve(path).is_ok_and(|p| p == path));
    if !may || !fs::symlink_metadata(path).is_ok_and(|m| stamp(&m) == indexed) {
        return Ok(None);
    }
    match files::pdf(path) {
        Ok(Some(_)) => {
            let sql = "SELECT body FROM docs WHERE rowid = ?1";
            db.query_row(sql, [id], |r| r.get(0)).map(Some)
        }
        Ok(None) => {
            let text = files::text(path, SEARCH_FILE_CAP).ok();
            Ok(text.and_then(|(text, cut)| text.filter(|_| !cut)))
        }
        Err(_) => Ok(None),
    }
}

/// Before version 1, a PDF in plain ASCII was stored as its raw bytes, and
/// before version 2 `.envrc` was indexed: all text is erased, to be read again.
fn upgrade(db: &Connection) -> Result<(), IndexError> {
    let old = |db: &Connection| {
        db.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))
            .map(|v| v < 2)
    };
    if !old(db)? {
        return Ok(());
    }
    let tx = write(db)?;
    // Another process may have done it while this one waited for the lock.
    if !old(&tx)? {
        return Ok(());
    }
    tx.execute_batch("DELETE FROM docs; DELETE FROM files; PRAGMA user_version = 2;")?;
    finish(db, tx, true)
}

fn stamp(meta: &fs::Metadata) -> Stamp {
    let ns = |s: i64, n: i64| s.saturating_mul(1_000_000_000).saturating_add(n);
    (
        meta.len(),
        ns(meta.mtime(), meta.mtime_nsec()),
        ns(meta.ctime(), meta.ctime_nsec()),
    )
}

/// Commits. If text was erased, also writes the index and then the file anew:
/// FTS5 otherwise keeps erased words, and their starts as page keys.
// shortcut: rebuilds the whole index after any erasure, a changed file
// included; erase in batches or split the index if searches get slow.
fn finish(db: &Connection, tx: Transaction, erased: bool) -> Result<(), IndexError> {
    if erased {
        tx.execute("INSERT INTO docs (docs) VALUES ('rebuild')", [])?;
    }
    tx.commit()?;
    if erased {
        db.execute_batch("VACUUM")?;
    }
    Ok(())
}

/// Takes the write lock at once, so that what is read stays true until commit.
fn write(db: &Connection) -> rusqlite::Result<Transaction<'_>> {
    Transaction::new_unchecked(db, TransactionBehavior::Immediate)
}

/// Walks `folder`, keeping the rows of unchanged files and reading the rest.
fn walk(
    tx: &Connection,
    scope: &Scope,
    folder: &mut Folder,
    old: &mut HashMap<PathBuf, Row>,
    seen: &mut HashSet<PathBuf>,
    erased: &mut bool,
    pdf_budget: &mut Duration,
) -> Result<(), IndexError> {
    let mut todo = vec![scope.dir().to_path_buf()];
    while let Some(dir) = todo.pop() {
        // Excluded, a virtual environment or gone: nothing below it is seen.
        match scope.resolve(&dir) {
            Ok(p) if p == dir => {}
            refused => {
                if dir == scope.dir() {
                    folder.state = State::Failed("this folder is excluded".into());
                } else if matches!(refused, Err(Refusal::Missing(_))) {
                    folder.skipped += 1;
                }
                continue;
            }
        }
        let entries = match files::entries(&dir) {
            Ok(entries) => entries,
            Err(e) if dir == scope.dir() => {
                folder.state = State::Failed(escape(e.to_string().as_bytes()));
                continue;
            }
            Err(_) => {
                folder.skipped += 1;
                continue;
            }
        };
        for (name, is_dir) in entries {
            let path = dir.join(name);
            if is_dir {
                todo.push(path);
                continue;
            }
            let meta = match fs::symlink_metadata(&path) {
                Ok(meta) => meta,
                Err(e) => {
                    // Gone since it was listed, or excluded, is not skipped.
                    if e.kind() != ErrorKind::NotFound
                        && !matches!(scope.resolve(&path), Err(Refusal::Excluded))
                    {
                        folder.skipped += 1;
                    }
                    continue;
                }
            };
            // Links, special files and files with another name are left out.
            if !meta.is_file() || meta.nlink() > 1 || scope.hides(&path) {
                continue;
            }
            let stamp = stamp(&meta);
            let skipped = match old.get(&path) {
                Some(row) if row.stamp == stamp => row.skipped,
                _ => {
                    // A new or changed file passes every check of a direct read.
                    match scope.resolve(&path) {
                        Ok(p) if p == path => {}
                        refused => {
                            if matches!(refused, Err(Refusal::Missing(_))) {
                                folder.skipped += 1;
                            }
                            continue;
                        }
                    }
                    // shortcut: PDFs are extracted inside the refresh write
                    // transaction, which holds the lock for the PDF budget plus
                    // one file's limit, and an interrupt loses the run; commit
                    // in batches if that bites.
                    let text = match files::pdf(&path) {
                        Ok(Some(_)) if pdf_budget.is_zero() => {
                            folder.not_read += 1;
                            Err(())
                        }
                        Ok(Some(file)) => {
                            let program = OsStr::new("pdftotext");
                            let start = Instant::now();
                            // Not cut to what is left of the budget: a timeout
                            // is stored as unreadable and not tried again.
                            let got = pdf::extract(file, program, SEARCH_FILE_CAP, pdf::TIME);
                            *pdf_budget = pdf_budget.saturating_sub(start.elapsed());
                            match got {
                                Pdf::Text(text, false) => Ok(Some(text)),
                                Pdf::Missing => {
                                    folder.no_pdftotext += 1;
                                    Err(())
                                }
                                _ => Ok(None),
                            }
                        }
                        Ok(None) => files::text(&path, SEARCH_FILE_CAP)
                            .map(|(text, cut)| text.filter(|_| !cut))
                            .map_err(drop),
                        Err(_) => Err(()),
                    };
                    // Unreadable, no `pdftotext` or no time left: no row, so it
                    // is tried again next time and an old row is erased.
                    let Ok(text) = text else {
                        folder.skipped += 1;
                        continue;
                    };
                    if let Some(row) = old.get(&path) {
                        *erased |= erase(tx, row.id)?;
                    }
                    let row = put(tx, &path, stamp, text)?;
                    let skipped = row.skipped;
                    old.insert(path.clone(), row);
                    skipped
                }
            };
            if skipped {
                folder.skipped += 1;
            } else {
                folder.files += 1;
            }
            seen.insert(path);
        }
    }
    Ok(())
}

/// Adds the row of `path`. No text: the file is counted as skipped.
fn put(tx: &Connection, path: &Path, stamp: Stamp, text: Option<String>) -> rusqlite::Result<Row> {
    let skipped = text.is_none();
    tx.prepare_cached(
        "INSERT INTO files (path, size, mtime_ns, ctime_ns, skipped) VALUES (?1, ?2, ?3, ?4, ?5)",
    )?
    .execute(params![
        bytes(path),
        stamp.0 as i64,
        stamp.1,
        stamp.2,
        skipped
    ])?;
    let id = tx.last_insert_rowid();
    if let Some(text) = text {
        tx.prepare_cached("INSERT INTO docs (rowid, body) VALUES (?1, ?2)")?
            .execute(params![id, text])?;
    }
    Ok(Row { id, stamp, skipped })
}

/// Whether there was text to erase.
fn erase(tx: &Connection, id: i64) -> rusqlite::Result<bool> {
    let text = tx
        .prepare_cached("DELETE FROM docs WHERE rowid = ?1")?
        .execute([id])?;
    tx.prepare_cached("DELETE FROM files WHERE id = ?1")?
        .execute([id])?;
    Ok(text > 0)
}

fn rows(db: &Connection) -> rusqlite::Result<HashMap<PathBuf, Row>> {
    let mut st = db.prepare("SELECT id, path, size, mtime_ns, ctime_ns, skipped FROM files")?;
    let rows = st.query_map([], |r| {
        let row = Row {
            id: r.get(0)?,
            stamp: (r.get::<_, i64>(2)? as u64, r.get(3)?, r.get(4)?),
            skipped: r.get(5)?,
        };
        Ok((path(r.get(1)?), row))
    })?;
    rows.collect()
}

/// The paths in `table`, sorted.
fn paths(db: &Connection, table: &str) -> rusqlite::Result<Vec<PathBuf>> {
    let mut st = db.prepare(&format!("SELECT path FROM {table} ORDER BY path"))?;
    let paths = st.query_map([], |r| Ok(path(r.get(0)?)))?;
    paths.collect()
}

fn path(bytes: Vec<u8>) -> PathBuf {
    OsString::from_vec(bytes).into()
}

fn bytes(path: &Path) -> &[u8] {
    path.as_os_str().as_bytes()
}

/// `path` as given, made absolute. Collected, so that a trailing slash does not
/// change the stored bytes.
fn absolute(path: &Path) -> Result<PathBuf, IndexError> {
    let bad = |e| IndexError::Io(path.into(), e);
    Ok(std::path::absolute(path)
        .map_err(bad)?
        .components()
        .collect())
}

/// `path` with its nearest existing ancestor resolved and the names that are not
/// there yet appended. `..` among those is refused.
fn resolved(path: &Path) -> Result<PathBuf, IndexError> {
    let bad = |e| IndexError::Io(path.into(), e);
    let given = absolute(path)?;
    let mut at = given.as_path();
    let mut names = Vec::new();
    loop {
        match at.canonicalize() {
            Ok(mut canon) => {
                canon.extend(names.iter().rev());
                return Ok(canon);
            }
            // A link that leads nowhere is there, and is not passed over.
            Err(e) if e.kind() == ErrorKind::NotFound && fs::symlink_metadata(at).is_err() => {
                let (Some(name), Some(parent)) = (at.file_name(), at.parent()) else {
                    return Err(bad(e));
                };
                names.push(name);
                at = parent;
            }
            Err(e) => return Err(bad(e)),
        }
    }
}

/// Every form `path` may be stored in: as given, and resolved if it can be.
fn spellings(path: &Path) -> Result<Vec<PathBuf>, IndexError> {
    let mut all = vec![absolute(path)?];
    all.extend(resolved(path).ok().filter(|r| *r != all[0]));
    Ok(all)
}

fn state(e: ScopeError) -> State {
    match e {
        ScopeError::Denied(Denied::OutsideGrants(_)) => State::PermissionRequired,
        ScopeError::Io(_, e)
            if matches!(e.kind(), ErrorKind::NotFound | ErrorKind::NotADirectory) =>
        {
            State::Unavailable
        }
        e => State::Failed(escape(e.to_string().as_bytes())),
    }
}
