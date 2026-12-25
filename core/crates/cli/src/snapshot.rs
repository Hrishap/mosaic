//! `snapshot save`, `snapshot list` and the restore report. Nothing here writes to a
//! project. Names, paths, branches and program names are escaped before printing.

use crate::{load_grants, open_ledger, show, Outcome, BUSY};
use clap::Subcommand;
use mosaic_broker::escape;
use mosaic_broker::grants::Grants;
use mosaic_workspace::{capture, compare, heading, report_text, utc, Report, SnapId, Store};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

pub const NOT_CAPTURED: &str = "Note: unsaved text inside programs is never captured.";

#[derive(Subcommand)]
pub enum SnapshotCmd {
    /// Record where a Git project stands. Changes nothing in it
    Save {
        dir: PathBuf,
        /// [default: the date and time, in UTC]
        #[arg(long)]
        name: Option<String>,
    },
    /// List saved snapshots
    List,
}

pub fn run(db: &Path, grants: &Path, cmd: SnapshotCmd) -> Outcome {
    match cmd {
        SnapshotCmd::Save { dir, name } => save(db, grants, &dir, name),
        SnapshotCmd::List => list(db),
    }
}

fn save(db: &Path, grants: &Path, dir: &Path, name: Option<String>) -> Outcome {
    // Checked first so a missing grants file leaves no database behind.
    if load_grants(grants, db)?.is_none() {
        return Ok(false);
    }
    let ledger = open_ledger(db)?;
    if ledger.lock.is_none() {
        return Err(BUSY.into());
    }
    // Loaded again now that the ledger exists and its real path is known.
    let Some(g) = load_grants(grants, db)? else {
        return Ok(false);
    };
    let snapshot = capture(&g, &std::path::absolute(dir)?)?;
    let time = i64::try_from(SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs())?;
    let name = name.unwrap_or_else(|| utc(time));
    let id = Store::open(db)?.save(&name, time, &snapshot)?;
    say!("saved {id} {}", escape(name.as_bytes()));
    for w in snapshot.worktrees.iter().filter(|w| w.state.is_none()) {
        say!("not checked: {}", show(Path::new(&w.path)));
    }
    Ok(true)
}

/// The store, or `None` without creating a database.
fn existing(db: &Path) -> Result<Option<Store>, mosaic_workspace::Error> {
    if matches!(db.try_exists(), Ok(false)) {
        return Ok(None);
    }
    Store::open(db).map(Some)
}

fn list(db: &Path) -> Outcome {
    let all = match existing(db)? {
        Some(store) => store.list()?,
        None => Vec::new(),
    };
    if all.is_empty() {
        say!("no snapshots saved");
    }
    for s in all {
        say!("{}", heading(&s));
    }
    Ok(true)
}

/// Compare the project with snapshot `id` and print what was found.
pub fn report(
    db: &Path,
    grants: &Grants,
    id: SnapId,
) -> Result<(PathBuf, Report), Box<dyn std::error::Error>> {
    let found = match existing(db)? {
        Some(store) => store.get(id)?,
        None => None,
    };
    let stored = found.ok_or_else(|| format!("no snapshot {id}"))?;
    let report = compare(grants, &stored.snapshot)?;
    say!("{}", heading(&stored));
    let _ = write!(std::io::stdout(), "{}", report_text(&report));
    Ok((stored.snapshot.project.into(), report))
}

pub fn plan_restore(db: &Path, grants: &Grants, id: SnapId) -> Outcome {
    report(db, grants, id)?;
    say!("Nothing was changed.");
    say!("{NOT_CAPTURED}");
    Ok(true)
}
