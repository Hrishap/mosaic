//! Snapshot and restore-report text, shared so every command prints the same words.
//! Names, paths, branches and program names are escaped.

use crate::{Cannot, Edit, Report, Stored, Verdict, WorktreeReport};
use mosaic_broker::escape;
use std::fmt::Write;
use std::os::unix::ffi::OsStrExt;
use std::path::Path;

fn show(p: &Path) -> String {
    escape(p.as_os_str().as_bytes())
}

/// One line naming a saved snapshot.
pub fn heading(s: &Stored) -> String {
    format!(
        "{} {} (saved {}) {}",
        s.id,
        escape(s.name.as_bytes()),
        utc(s.time),
        show(Path::new(&s.snapshot.project))
    )
}

/// The lines of a restore report, each ending in `\n`.
pub fn report_text(r: &Report) -> String {
    let mut out = String::new();
    if r.project_missing {
        out.push_str("the project folder is gone; nothing can be rebuilt\n");
    }
    for w in &r.worktrees {
        print_worktree(&mut out, w);
    }
    for path in &r.added {
        let _ = writeln!(out, "new since the snapshot: {} (left alone)", show(path));
    }
    out
}

fn print_worktree(out: &mut String, w: &WorktreeReport) {
    let _ = writeln!(out, "{}: {}", show(&w.path), verdict(&w.verdict));
    for (path, edit) in &w.edits {
        let what = match edit {
            Edit::Kept => "still there",
            Edit::Changed => "cannot return: changed since",
            Edit::Committed => "cannot return: committed since",
            Edit::Gone => "cannot return: gone",
            Edit::NotCompared => "not checked",
        };
        let _ = writeln!(out, "  edit {}: {what}", show(path));
    }
    for (p, running) in &w.programs {
        let what = if *running {
            "running"
        } else {
            "not found, and not restarted"
        };
        let _ = writeln!(
            out,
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
pub fn utc(secs: i64) -> String {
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
