//! The `snapshots` table, kept in the ledger database file.

use crate::{Error, Snapshot, VERSION};
use rusqlite::{params, Connection, OpenFlags};
use serde_json::Value;
use std::fmt;
use std::path::Path;
use std::str::FromStr;
use std::time::Duration;

/// Snapshot id, shown as `S-0001`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct SnapId(u64);

impl fmt::Display for SnapId {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "S-{:04}", self.0)
    }
}

impl FromStr for SnapId {
    type Err = Error;
    fn from_str(s: &str) -> Result<Self, Error> {
        s.strip_prefix("S-")
            .and_then(|n| n.parse().ok())
            .map(Self)
            .ok_or_else(|| Error::Refused(format!("invalid snapshot id: {s:?}")))
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Stored {
    pub id: SnapId,
    pub name: String,
    /// Unix seconds.
    pub time: i64,
    pub snapshot: Snapshot,
}

pub struct Store {
    db: Connection,
}

/// The version is checked first: a later format may not parse as this one.
fn decode(data: &str) -> Result<Snapshot, Error> {
    let v: Value = serde_json::from_str(data)?;
    match v["version"].as_u64() {
        Some(n) if n != u64::from(VERSION) => {
            Err(Error::Version(u32::try_from(n).unwrap_or(u32::MAX)))
        }
        _ => Ok(serde_json::from_value(v)?),
    }
}

impl Store {
    pub fn open(db: &Path) -> Result<Store, Error> {
        mosaic_contracts::owner_only(db).map_err(|e| Error::Io(db.into(), e))?;
        let db = Connection::open(db)?;
        db.busy_timeout(Duration::from_secs(5))?;
        db.execute_batch(
            "CREATE TABLE IF NOT EXISTS snapshots (
               id INTEGER PRIMARY KEY AUTOINCREMENT,
               name TEXT NOT NULL,
               time INTEGER NOT NULL,
               data TEXT NOT NULL
             );",
        )?;
        Ok(Store { db })
    }

    /// Every snapshot, changing nothing: the file is opened read-only, and one
    /// without the table holds none.
    pub fn read(db: &Path) -> Result<Vec<Stored>, Error> {
        let uri = mosaic_contracts::read_uri(db).map_err(|e| Error::Io(db.into(), e))?;
        let flags = OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_URI;
        let db = Connection::open_with_flags(uri, flags)?;
        db.busy_timeout(Duration::from_secs(5))?;
        if !db.table_exists(None, "snapshots")? {
            return Ok(Vec::new());
        }
        Store { db }.list()
    }

    pub fn save(&self, name: &str, time: i64, s: &Snapshot) -> Result<SnapId, Error> {
        self.db.execute(
            "INSERT INTO snapshots (name, time, data) VALUES (?, ?, ?)",
            params![name, time, serde_json::to_string(s)?],
        )?;
        Ok(SnapId(self.db.last_insert_rowid() as u64))
    }

    /// Deletes every snapshot so that no byte of it is left in the file or
    /// beside it. Numbers are not reused.
    pub fn erase(&self) -> Result<(), Error> {
        self.db
            .execute_batch("PRAGMA secure_delete = ON; DELETE FROM snapshots; VACUUM;")?;
        let busy: bool = self
            .db
            .query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |r| r.get(0))?;
        if busy {
            return Err(Error::Refused(
                "another program is reading the file, so erased text is still beside it".into(),
            ));
        }
        Ok(())
    }

    /// Oldest first.
    pub fn list(&self) -> Result<Vec<Stored>, Error> {
        self.query("SELECT id, name, time, data FROM snapshots ORDER BY id", [])
    }

    pub fn get(&self, id: SnapId) -> Result<Option<Stored>, Error> {
        let rows = self.query(
            "SELECT id, name, time, data FROM snapshots WHERE id=?",
            [id.0 as i64],
        )?;
        Ok(rows.into_iter().next())
    }

    fn query(&self, sql: &str, p: impl rusqlite::Params) -> Result<Vec<Stored>, Error> {
        let mut st = self.db.prepare(sql)?;
        let mut rows = st.query(p)?;
        let mut out = Vec::new();
        while let Some(r) = rows.next()? {
            let id = SnapId(r.get::<_, i64>(0)? as u64);
            let row = || -> Result<Stored, Error> {
                Ok(Stored {
                    id,
                    name: r.get(1)?,
                    time: r.get(2)?,
                    snapshot: decode(&r.get::<_, String>(3)?)?,
                })
            };
            out.push(row().map_err(|e| Error::Row(id, Box::new(e)))?);
        }
        Ok(out)
    }
}
