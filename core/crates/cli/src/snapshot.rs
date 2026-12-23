//! `snapshot save`, `snapshot list` and the restore report. Nothing here writes to a
//! project. Names, paths, branches and program names are escaped before printing.

use crate::{load_grants, open_ledger, show, Outcome, BUSY};
use clap::Subcommand;
use mosaic_broker::escape;
use mosaic_broker::grants::Grants;
use mosaic_workspace::{
    capture, compare, Cannot, Edit, Report, SnapId, Store, Stored, Verdict, WorktreeReport,
};
use std::io::Write;
use std::os::unix::ffi::OsStrExt;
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

fn heading(s: &Stored) -> String {
    format!(
        "{} {} (saved {}) {}",
        s.id,
        escape(s.name.as_bytes()),
        utc(s.time),
        show(Path::new(&s.snapshot.project))
    )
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
    print(&report);
    Ok((stored.snapshot.project.into(), report))
}

pub fn plan_restore(db: &Path, grants: &Grants, id: SnapId) -> Outcome {
    report(db, grants, id)?;
    say!("Nothing was changed.");
    say!("{NOT_CAPTURED}");
    Ok(true)
}

fn print(r: &Report) {
    if r.project_missing {
        say!("the project folder is gone; nothing can be rebuilt");
    }
    for w in &r.worktrees {
        print_worktree(w);
    }
    for path in &r.added {
        say!("new since the snapshot: {} (left alone)", show(path));
    }
}

fn print_worktree(w: &WorktreeReport) {
    say!("{}: {}", show(&w.path), verdict(&w.verdict));
    for (path, edit) in &w.edits {
        let what = match edit {
            Edit::Kept => "still there",
            Edit::Changed => "cannot return: changed since",
            Edit::Committed => "cannot return: committed since",
            Edit::Gone => "cannot return: gone",
            Edit::NotCompared => "not checked",
        };
        say!("  edit {}: {what}", show(path));
    }
    for (p, running) in &w.programs {
        let what = if *running {
            "running"
        } else {
            "not found, and not restarted"
        };
        say!(
            "  program {} in {}: {what}",
            escape(p.name.as_bytes()),
            show(Path::new(&p.folder))
        );
    }
}

fn verdict(v: &Verdict) -> String {
    match v {
        Verdict::Unchanged => "branch and commit unchanged".into(),
        Verdict::Switch {
            branch,
            commit,
            saved_commit,
            from_branch,
            ..
        } => format!(
            "can rebuild: switch {} -> {}{}",
            escape(from_branch.as_bytes()),
            escape(branch.as_bytes()),
            moved(commit, saved_commit)
        ),
        Verdict::Attach {
            branch,
            commit,
            saved_commit,
        } => format!(
            "can rebuild: add worktree on {}{}",
            escape(branch.as_bytes()),
            moved(commit, saved_commit)
        ),
        Verdict::Cannot(why) => format!("cannot: {}", reason(why)),
        Verdict::NotChecked(why) => format!("not checked: {}", escape(why.as_bytes())),
    }
}

fn short(commit: &str) -> String {
    escape(commit.get(..12).unwrap_or(commit).as_bytes())
}

/// Said when the branch is no longer at the saved commit.
fn moved(now: &str, saved: &str) -> String {
    if now == saved {
        return String::new();
    }
    format!(
        " (the branch is now at {}, saved at {})",
        short(now),
        short(saved)
    )
}

fn reason(why: &Cannot) -> String {
    match why {
        Cannot::Uncommitted => "commit or stash the uncommitted and untracked files first".into(),
        Cannot::Hidden => "git is set to hide edits to some files \
                           (assume-unchanged or skip-worktree)"
            .into(),
        Cannot::NowDetached => "HEAD is now detached; switching could strand commits".into(),
        Cannot::Unfinished => "an unfinished merge, rebase or similar is in progress".into(),
        Cannot::WasDetached => "HEAD was detached when saved".into(),
        Cannot::NonUtf8Branch => "the branch name is not UTF-8".into(),
        Cannot::Moved { saved, now } => format!(
            "same branch, different commit (saved {}, now {}); it is never reset",
            short(saved),
            short(now)
        ),
        Cannot::BranchGone { saved } => {
            format!("the branch was deleted (saved commit {})", short(saved))
        }
        Cannot::BranchInUse { at, saved } => format!(
            "the branch is checked out at {} (saved commit {})",
            show(at),
            short(saved)
        ),
        Cannot::ParentGone => "the parent folder is gone".into(),
        Cannot::Occupied => "something else is where it was".into(),
        Cannot::RecordHoldsWork(what) => {
            let held = match *what {
                "locked" => "a lock on it",
                "unfinished operation" => "an unfinished merge, rebase or similar",
                "another branch" => "that it has another branch or commit checked out",
                "staged changes" => "staged changes",
                "submodule repositories" => "submodule repositories kept inside it",
                "private refs" => "refs that only this worktree has",
                "commits no branch holds" => "commits that no branch, tag or remote holds",
                other => other,
            };
            format!("clearing git's leftover record of it would discard {held}")
        }
    }
}

/// Unix seconds as `YYYY-MM-DD HH:MM UTC` (Howard Hinnant's civil-from-days).
fn utc(secs: i64) -> String {
    let (days, rest) = (secs.div_euclid(86_400), secs.rem_euclid(86_400));
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    // Months counted from March, so the leap day is last.
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!(
        "{year:04}-{month:02}-{day:02} {:02}:{:02} UTC",
        rest / 3600,
        rest % 3600 / 60
    )
}

#[cfg(test)]
mod tests {
    use super::utc;

    #[test]
    fn epoch_and_leap_day() {
        assert_eq!(utc(0), "1970-01-01 00:00 UTC");
        assert_eq!(utc(951_827_696), "2000-02-29 12:34 UTC");
        assert_eq!(utc(951_868_800), "2000-03-01 00:00 UTC");
    }
}
