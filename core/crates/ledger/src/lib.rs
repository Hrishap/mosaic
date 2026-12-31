//! Action ledger: every tool call is written as `intent` before it runs,
//! then finished with its outcome. Rows left in `intent` after a crash are
//! flipped to `interrupted` and never retried.

use mosaic_contracts::{Class, GroupId, ToolCall};
use rusqlite::{params, Connection, OpenFlags, Row};
use serde_json::Value;
use std::fmt;
use std::path::Path;
use std::str::FromStr;
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("database: {0}")]
    Db(#[from] rusqlite::Error),
    #[error("json: {0}")]
    Json(#[from] serde_json::Error),
    #[error("invalid entry id: {0}")]
    BadId(String),
    #[error("{0}")]
    State(String),
    #[error("cannot keep {0:?} private: {1}")]
    Private(std::path::PathBuf, std::io::Error),
    #[error("cannot read {0:?}: {1}")]
    Read(std::path::PathBuf, std::io::Error),
}

pub type Result<T> = std::result::Result<T, Error>;

/// Ledger entry id, shown as `AH-0001`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct EntryId(u64);

impl EntryId {
    pub fn new(n: u64) -> Self {
        Self(n)
    }
    pub fn get(self) -> u64 {
        self.0
    }
}

impl fmt::Display for EntryId {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "AH-{:04}", self.0)
    }
}

impl FromStr for EntryId {
    type Err = Error;
    fn from_str(s: &str) -> Result<Self> {
        s.strip_prefix("AH-")
            .and_then(|n| n.parse().ok())
            .map(Self)
            .ok_or_else(|| Error::BadId(s.to_string()))
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Status {
    Intent,
    Done,
    Failed,
    Interrupted,
}

impl Status {
    fn as_str(self) -> &'static str {
        match self {
            Self::Intent => "intent",
            Self::Done => "done",
            Self::Failed => "failed",
            Self::Interrupted => "interrupted",
        }
    }
    fn from_db(s: &str) -> Option<Self> {
        [Self::Intent, Self::Done, Self::Failed, Self::Interrupted]
            .into_iter()
            .find(|v| v.as_str() == s)
    }
}

const CLASSES: [(Class, &str); 6] = [
    (Class::Read, "read"),
    (Class::Open, "open"),
    (Class::Modify, "modify"),
    (Class::Destructive, "destructive"),
    (Class::External, "external"),
    (Class::Privileged, "privileged"),
];

fn class_str(c: Class) -> &'static str {
    CLASSES
        .iter()
        .find(|(k, _)| *k == c)
        .expect("all classes listed")
        .1
}

/// What happened when a call ran.
#[derive(Clone, Debug, PartialEq)]
pub struct Outcome {
    pub status: Status,
    pub before: Value,
    pub after: Value,
    pub can_undo: bool,
    pub why_not: Option<String>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Entry {
    pub id: EntryId,
    pub group_id: GroupId,
    /// Unix seconds.
    pub time: i64,
    pub tool: String,
    /// The call in `ToolCall::to_json` form (non-UTF-8 paths survive).
    pub args: Value,
    pub class: Class,
    pub before: Value,
    pub after: Value,
    pub can_undo: bool,
    pub why_not: Option<String>,
    pub undone: bool,
    pub status: Status,
}

pub struct Ledger {
    db: Connection,
}

const COLS: &str =
    "id, group_id, time, tool, args, class, before, after, can_undo, why_not, undone, status";

fn bad(i: usize, what: &str) -> rusqlite::Error {
    rusqlite::Error::FromSqlConversionFailure(i, rusqlite::types::Type::Text, what.into())
}

fn json(row: &Row, i: usize) -> rusqlite::Result<Value> {
    serde_json::from_str(&row.get::<_, String>(i)?).map_err(|e| bad(i, &e.to_string()))
}

fn entry(row: &Row) -> rusqlite::Result<Entry> {
    let class: String = row.get(5)?;
    let status: String = row.get(11)?;
    Ok(Entry {
        id: EntryId(row.get::<_, i64>(0)? as u64),
        group_id: GroupId::new(row.get::<_, i64>(1)? as u64),
        time: row.get(2)?,
        tool: row.get(3)?,
        args: json(row, 4)?,
        class: CLASSES
            .iter()
            .find(|(_, s)| *s == class)
            .map(|(c, _)| *c)
            .ok_or_else(|| bad(5, "unknown class"))?,
        before: json(row, 6)?,
        after: json(row, 7)?,
        can_undo: row.get(8)?,
        why_not: row.get(9)?,
        undone: row.get(10)?,
        status: Status::from_db(&status).ok_or_else(|| bad(11, "unknown status"))?,
    })
}

impl Ledger {
    /// Open (creating if needed) the ledger database in WAL mode.
    pub fn open(path: &Path) -> Result<Self> {
        mosaic_contracts::owner_only(path).map_err(|e| Error::Private(path.into(), e))?;
        let db = Connection::open(path)?;
        db.busy_timeout(std::time::Duration::from_secs(5))?;
        // synchronous=FULL so a committed intent row survives a crash.
        db.execute_batch(
            "PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
             CREATE TABLE IF NOT EXISTS entries (
               id INTEGER PRIMARY KEY AUTOINCREMENT,
               group_id INTEGER NOT NULL,
               time INTEGER NOT NULL,
               tool TEXT NOT NULL,
               args TEXT NOT NULL,
               class TEXT NOT NULL,
               before TEXT NOT NULL DEFAULT 'null',
               after TEXT NOT NULL DEFAULT 'null',
               can_undo INTEGER NOT NULL DEFAULT 0,
               why_not TEXT,
               undone INTEGER NOT NULL DEFAULT 0,
               status TEXT NOT NULL
             );",
        )?;
        Ok(Self { db })
    }

    /// Every entry, changing nothing: the file is opened read-only, and one
    /// without the table holds none.
    pub fn read(path: &Path) -> Result<Vec<Entry>> {
        let uri = mosaic_contracts::read_uri(path).map_err(|e| Error::Read(path.into(), e))?;
        let flags = OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_URI;
        let db = Connection::open_with_flags(uri, flags)?;
        db.busy_timeout(std::time::Duration::from_secs(5))?;
        if !db.table_exists(None, "entries")? {
            return Ok(Vec::new());
        }
        Self { db }.list()
    }

    /// Record the intent (committed before returning) ahead of running `call`.
    pub fn begin(&self, group: GroupId, call: &ToolCall) -> Result<EntryId> {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |d| d.as_secs() as i64);
        self.db.execute(
            "INSERT INTO entries (group_id, time, tool, args, class, status)
             VALUES (?, ?, ?, ?, ?, 'intent')",
            params![
                group.get() as i64,
                now,
                call.tool_name(),
                serde_json::to_string(&call.to_json())?,
                class_str(call.class()),
            ],
        )?;
        Ok(EntryId(self.db.last_insert_rowid() as u64))
    }

    /// Record the outcome. Only an `intent` entry can be finished.
    pub fn finish(&self, id: EntryId, r: Outcome) -> Result<()> {
        if r.status == Status::Intent {
            return Err(Error::State("outcome status cannot be intent".into()));
        }
        let n = self.db.execute(
            "UPDATE entries SET status=?, before=?, after=?, can_undo=?, why_not=?
             WHERE id=? AND status='intent'",
            params![
                r.status.as_str(),
                serde_json::to_string(&r.before)?,
                serde_json::to_string(&r.after)?,
                r.can_undo,
                r.why_not,
                id.0 as i64,
            ],
        )?;
        if n == 0 {
            return Err(Error::State(format!("{id} is not awaiting an outcome")));
        }
        Ok(())
    }

    /// Deletes every entry so that no byte of it is left in the file or beside
    /// it. Numbers are not reused.
    pub fn erase(&self) -> Result<()> {
        self.db
            .execute_batch("PRAGMA secure_delete = ON; DELETE FROM entries; VACUUM;")?;
        self.checkpoint()
    }

    /// Empties the side file, where deleted text stays until then.
    pub fn checkpoint(&self) -> Result<()> {
        let busy: bool = self
            .db
            .query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |r| r.get(0))?;
        if busy {
            return Err(Error::State(
                "another program is reading the file, so erased text is still beside it".into(),
            ));
        }
        Ok(())
    }

    /// Marks every tool install that `undo` would still act on as undone.
    pub fn tools_erased(&self) -> Result<()> {
        self.db.execute(
            "UPDATE entries SET undone=1 WHERE tool='tool.install' AND undone=0
             AND (status='done' AND can_undo=1 OR status='interrupted')",
            [],
        )?;
        Ok(())
    }

    pub fn list(&self) -> Result<Vec<Entry>> {
        self.query(&format!("SELECT {COLS} FROM entries ORDER BY id"), [])
    }

    pub fn entries_in_group(&self, g: GroupId) -> Result<Vec<Entry>> {
        self.query(
            &format!("SELECT {COLS} FROM entries WHERE group_id=? ORDER BY id"),
            [g.get() as i64],
        )
    }

    /// Mark an entry undone. Errors if it is already undone or cannot be undone;
    /// an interrupted tool install can be.
    pub fn mark_undone(&self, id: EntryId) -> Result<()> {
        let n = self.db.execute(
            "UPDATE entries SET undone=1 WHERE id=? AND undone=0
             AND (can_undo=1 OR status='interrupted' AND tool='tool.install')",
            [id.0 as i64],
        )?;
        if n == 0 {
            return Err(Error::State(format!("{id} cannot be marked undone")));
        }
        Ok(())
    }

    /// Finish an undo entry and mark `original` undone in one transaction, so
    /// an original is never left undoable after its undo was recorded.
    pub fn finish_undo(&self, id: EntryId, r: Outcome, original: EntryId) -> Result<()> {
        let tx = self.db.unchecked_transaction()?;
        self.finish(id, r)?;
        self.mark_undone(original)?;
        tx.commit()?;
        Ok(())
    }

    /// Flip every `intent` row to `interrupted` and return them. Never retries.
    pub fn recover_interrupted(&self) -> Result<Vec<Entry>> {
        let tx = self.db.unchecked_transaction()?;
        let mut rows = self.query(
            &format!("SELECT {COLS} FROM entries WHERE status='intent' ORDER BY id"),
            [],
        )?;
        tx.execute(
            "UPDATE entries SET status='interrupted' WHERE status='intent'",
            [],
        )?;
        tx.commit()?;
        rows.iter_mut().for_each(|e| e.status = Status::Interrupted);
        Ok(rows)
    }

    fn query(&self, sql: &str, p: impl rusqlite::Params) -> Result<Vec<Entry>> {
        let mut st = self.db.prepare(sql)?;
        let rows = st.query_map(p, entry)?.collect::<rusqlite::Result<_>>()?;
        Ok(rows)
    }
}
