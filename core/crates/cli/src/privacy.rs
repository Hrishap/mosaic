//! `mosaic privacy`: what the model may be given, what is kept, and the
//! switches for AI and offline.

use crate::{
    at_terminal, escape_lines, index as index_cmd, lock_ledger, recover, show, under_home,
    with_flags, Outcome, Terminal, BUSY,
};
use mosaic_broker::settings::{path_beside, Settings, SettingsError};
use mosaic_broker::{escape, Approver};
use mosaic_executor::mise::{self, Mise};
use mosaic_executor::tools;
use mosaic_ledger::{Ledger, Status};
use mosaic_planner::index;
use mosaic_workspace::Store;
use std::fs;
use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};

#[derive(clap::Subcommand)]
pub enum PrivacyCmd {
    /// Turn AI on or off
    Ai { state: Switch },
    /// Turn offline on or off
    Offline { state: Switch },
    /// Erase what is kept, after you type "yes"
    Erase { what: What },
}

#[derive(Clone, Copy, PartialEq, clap::ValueEnum)]
pub enum What {
    Index,
    History,
    Snapshots,
    Caches,
    Tools,
    All,
}

/// The order in which `all` erases.
const PARTS: [What; 5] = [
    What::Tools,
    What::Caches,
    What::Index,
    What::Snapshots,
    What::History,
];

impl What {
    fn name(self) -> &'static str {
        match self {
            What::Index => "index",
            What::History => "history",
            What::Snapshots => "snapshots",
            What::Caches => "caches",
            What::Tools => "tools",
            What::All => "all",
        }
    }

    /// What the prompt says stops working.
    fn goes(self) -> &'static str {
        match self {
            What::Index => index_cmd::GOES,
            What::History => {
                "Every recorded action goes. Those that can still be undone never can be again."
            }
            What::Snapshots => "They can no longer be restored; your projects are not touched.",
            What::Caches => "The next setup downloads again; logins that steps saved there go.",
            What::Tools => {
                "The tools MOSAIC installed, and mise, are removed. Projects that use them, such \
                 as a Python .venv, stop working until setup runs again."
            }
            What::All => "",
        }
    }
}

#[derive(Clone, Copy, PartialEq, clap::ValueEnum)]
pub enum Switch {
    On,
    Off,
}

impl Switch {
    fn of(on: bool) -> Switch {
        if on {
            Switch::On
        } else {
            Switch::Off
        }
    }

    fn word(self) -> &'static str {
        match self {
            Switch::On => "on",
            Switch::Off => "off",
        }
    }
}

pub fn run(
    db: &Path,
    grants: &Path,
    command: Option<PrivacyCmd>,
    flags: &[(&str, &Path)],
) -> Outcome {
    let file = path_beside(grants);
    let command = match command {
        None => return overview(db, &file, flags),
        // Whatever the switches say, and even if they cannot be read.
        Some(PrivacyCmd::Erase { what }) => return erase(db, what),
        Some(command) => command,
    };
    // Loaded before any change, so a file that cannot be read is never overwritten.
    let mut settings = Settings::load(&file)?;
    let (name, verb, value, state) = match command {
        PrivacyCmd::Ai { state } => ("AI", "ai", &mut settings.ai, state),
        PrivacyCmd::Offline { state } => ("Offline", "offline", &mut settings.offline, state),
        PrivacyCmd::Erase { .. } => unreachable!("handled above"),
    };
    let was = Switch::of(*value);
    if was == state {
        say!("{name} is already {}.", state.word());
        return Ok(true);
    }
    *value = state == Switch::On;
    settings.save(&file)?;
    say!("{name} is {}.", state.word());
    let undo = format!("Undo with: mosaic privacy {verb} {}", was.word());
    say!("{}", with_flags(undo, flags));
    Ok(true)
}

/// Shows both switches, what the model may be given and what is kept. Changes
/// nothing, and opens no file of a project.
fn overview(db: &Path, settings: &Path, flags: &[(&str, &Path)]) -> Outcome {
    let mut whole = true;
    let mut ai = true;
    match Settings::load(settings) {
        Ok(s) => {
            ai = s.ai;
            say!(
                "AI: {}",
                if s.ai {
                    "on (a local model, only on this computer)"
                } else {
                    "off (no model is contacted)"
                }
            );
            say!(
                "Offline: {}",
                if s.offline {
                    "on (setup --run refuses whatever needs the network)"
                } else {
                    "off (setup --run can download, after your yes)"
                }
            );
        }
        Err(e) => {
            whole = false;
            // TOML errors point at a column, so they need their lines.
            match e {
                SettingsError::Parse(..) => say!("{}", escape_lines(&e.to_string())),
                SettingsError::Io(..) => say!("{}", escape(e.to_string().as_bytes())),
            }
        }
    }
    say!("What the model can be given");
    say!("  ask    files in the folder you name, and matching text from indexed folders");
    say!("  setup  project files, and the end of a failed step's output with known secrets hidden");
    say!("  Files such as .env and private keys are not opened for it. A secret inside another file can reach it.");
    if !ai {
        say!("  AI is off, so none of this is given.");
    }

    let home = under_home("");
    say!("Kept on this computer, not encrypted");
    // With no history to show it, the file is shown with the snapshots.
    let alone = matches!(history(db), Ok(None));
    for what in [
        What::History,
        What::Snapshots,
        What::Index,
        What::Caches,
        What::Tools,
    ] {
        let (kept, path) = look(what, db, home.as_deref(), alone);
        whole &= row(what.name(), &kept, &path, home.as_deref());
        if what == What::Index {
            let interrupted = index::IndexError::Interrupted.to_string();
            if matches!(&kept, Err(why) if *why == interrupted) {
                let repair = with_flags("Repair it with: mosaic index".into(), flags);
                say!("{repair}");
            }
            // Erasing keeps them, so they are said even with nothing else there.
            if index::stats(&path).is_ok_and(|s| s.is_some_and(|s| s.excluded > 0)) {
                let at = place(&path, home.as_deref());
                say!("              Index exclusions are kept, in {at}");
            }
        }
    }
    say!(
        "{}",
        with_flags("Erase with: mosaic privacy erase <name>".into(), flags)
    );
    say!("Offline does not cover: services on the host, which a step with no network can still reach");
    say!("on WSL or a virtual machine; Ollama, which is another program; and the version checks setup");
    say!(
        "makes outside the sandbox, where a version manager's stand-in could go online by itself."
    );
    Ok(whole)
}

/// Asks once, then erases what `what` names.
fn erase(db: &Path, what: What) -> Outcome {
    at_terminal()?;
    // Held to the end, so that the counts stay true and nothing runs meanwhile.
    let there = db.try_exists()?;
    let _lock = match there {
        true => Some(lock_ledger(db)?.ok_or(BUSY)?),
        false => None,
    };
    // A ledger that cannot be opened stops only what needs it.
    let ledger: Result<Option<Ledger>, String> = match there {
        true => Ledger::open(db)
            .map_err(Into::into)
            .and_then(|l| recover(&l).map(|()| Some(l)))
            .map_err(|e| e.to_string()),
        false => Ok(None),
    };
    let home = under_home("");
    let parts = match what {
        What::All => PARTS.to_vec(),
        one => vec![one],
    };
    let alone = matches!(history(db), Ok(None));
    if parts.contains(&What::Index) {
        // Opening it for writing rolls back a killed run's journal, which a
        // read-only look cannot. What else is wrong with it, `look` says.
        let _ = index_cmd::existing(db);
    }
    let looked: Vec<(What, Kept, PathBuf)> = parts
        .iter()
        .map(|&part| {
            let (kept, path) = look(part, db, home.as_deref(), alone);
            (part, kept, path)
        })
        .collect();
    // What cannot be read is not nothing.
    if looked.iter().all(|(_, kept, _)| matches!(kept, Ok(None))) {
        // No row is left, but the text of an erased one may be.
        let rows: Vec<What> = parts
            .iter()
            .copied()
            .filter(|p| matches!(p, What::History | What::Snapshots))
            .collect();
        let emptied = match &ledger {
            _ if rows.is_empty() => Ok(()),
            Ok(Some(l)) => l.checkpoint().map_err(|e| e.to_string()),
            Ok(None) => Ok(()),
            Err(why) => Err(why.clone()),
        };
        let Err(why) = emptied else {
            say!("Nothing to erase.");
            return Ok(true);
        };
        for part in rows {
            not_erased(part, &why);
        }
        return Ok(false);
    }
    // What cannot be counted is not deleted, so there may be nothing to ask.
    let stuck = |part: &What, kept: &Kept| {
        matches!(part, What::Index | What::History | What::Snapshots) && kept.is_err()
    };
    if looked
        .iter()
        .all(|(part, kept, _)| matches!(kept, Ok(None)) || stuck(part, kept))
    {
        for (part, kept, path) in looked.iter().filter(|(p, k, _)| stuck(p, k)) {
            row(part.name(), kept, path, home.as_deref());
        }
        say!("Nothing was erased.");
        return Ok(false);
    }
    say!("Erase {}?", what.name());
    for (part, kept, path) in &looked {
        if matches!(kept, Ok(None)) {
            continue;
        }
        row(part.name(), kept, path, home.as_deref());
        say!("      {}", part.goes());
    }
    let mut prompt = String::new();
    if parts
        .iter()
        .any(|p| matches!(p, What::Caches | What::Tools))
    {
        prompt.push_str("First stop any mosaic started with another --ledger.\n");
    }
    prompt.push_str(
        "This cannot be undone. Your own files, folder permissions, switches and index \
         exclusions stay.\n",
    );
    if !Terminal.approve(&prompt) {
        say!("Nothing was erased.");
        return Ok(false);
    }
    let mut whole = true;
    for (part, kept, _) in looked {
        let result = match (part, kept) {
            // What the prompt could not count is not deleted.
            (What::Index | What::History | What::Snapshots, Err(why)) => Err(why),
            _ => erase_part(part, db, &ledger, home.as_deref()),
        };
        match result {
            Ok(None) => say!("erased: {}", part.name()),
            Ok(Some(but)) => {
                whole = false;
                say!("erased: {}, {}", part.name(), escape(but.as_bytes()));
            }
            Err(why) => {
                whole = false;
                not_erased(part, &why);
            }
        }
    }
    Ok(whole)
}

fn not_erased(part: What, why: &str) {
    say!("not erased: {}: {}", part.name(), escape(why.as_bytes()));
}

/// `ledger`: `Ok(None)` if there is none, and then none is made. `Ok(Some)`:
/// the part is gone, but this went wrong.
fn erase_part(
    part: What,
    db: &Path,
    ledger: &Result<Option<Ledger>, String>,
    home: Option<&Path>,
) -> Result<Option<String>, String> {
    let said = |e: &dyn std::fmt::Display| e.to_string();
    let mise = || home.map(Mise::new).ok_or("HOME is not set".to_string());
    match part {
        What::Tools => {
            mise()?.erase_tools()?;
            // Only the `--ledger` given is marked; another is not known of.
            let marked = match ledger {
                Ok(Some(l)) => l.tools_erased().map_err(|e| said(&e)),
                Ok(None) => Ok(()),
                Err(why) => Err(why.clone()),
            };
            return Ok(marked
                .err()
                .map(|e| format!("but the history could not be marked: {e}")));
        }
        What::Caches => mise()?.erase_caches()?,
        What::Index => {
            if let Some(mut index) = index_cmd::existing(db).map_err(|e| said(&e))? {
                index.delete().map_err(|e| said(&e))?;
            }
        }
        What::Snapshots => {
            if ledger.as_ref().map_err(Clone::clone)?.is_some() {
                let store = Store::open(db).map_err(|e| said(&e))?;
                store.erase().map_err(|e| said(&e))?;
            }
        }
        What::History => {
            if let Some(l) = ledger.as_ref().map_err(Clone::clone)? {
                l.erase().map_err(|e| said(&e))?;
            }
        }
        What::All => unreachable!("split into its parts"),
    }
    Ok(None)
}

/// What one part holds, and where it is. `alone`: no history is shown.
fn look(what: What, db: &Path, home: Option<&Path>, alone: bool) -> (Kept, PathBuf) {
    let no_home = || (Err("HOME is not set".to_string()), PathBuf::new());
    match what {
        What::History => (history(db), db.into()),
        What::Snapshots => (snapshots(db, alone), db.into()),
        What::Index => {
            let index = index::path_beside(db);
            (indexed(&index), index)
        }
        What::Caches => match home {
            Some(h) => {
                let cache = h.join(".cache/mosaic");
                (caches(&cache), cache)
            }
            None => no_home(),
        },
        What::Tools => match home {
            Some(h) => {
                let tools = Mise::new(h).tools().to_path_buf();
                (installed(&tools), tools)
            }
            None => no_home(),
        },
        What::All => unreachable!("split into its parts"),
    }
}

/// What one kept part holds.
struct Part {
    what: String,
    /// Bytes; `None`: it has no file of its own to measure.
    size: Option<u64>,
    /// Whether its path is shown, or this in its place.
    place: Option<&'static str>,
}

/// `Ok(None)`: nothing is kept.
type Kept = Result<Option<Part>, String>;

/// `path` for display, from `~` if it is in the home folder.
fn place(path: &Path, home: Option<&Path>) -> String {
    match home.and_then(|h| path.strip_prefix(h).ok()) {
        Some(rest) => format!("~/{}", show(rest)),
        None => show(path),
    }
}

/// Prints the line of one part; `false` if it could not be read.
fn row(name: &str, kept: &Kept, path: &Path, home: Option<&Path>) -> bool {
    let place = place(path, home);
    match kept {
        Ok(None) => say!("  {name:<12}nothing"),
        Ok(Some(p)) => {
            let size = p.size.map(shown_size).unwrap_or_default();
            let place = p.place.map_or(place, String::from);
            say!("  {name:<12}{:<34} {size:<8} {place}", p.what);
        }
        Err(why) => {
            let at = match place.is_empty() {
                true => place,
                false => format!("    {place}"),
            };
            say!("  {name:<12}cannot be read: {}{at}", escape(why.as_bytes()));
            return false;
        }
    }
    true
}

/// Whether there is something at `path`; it is not made.
fn there(path: &Path) -> Result<bool, String> {
    path.try_exists().map_err(|e| e.to_string())
}

fn count(n: usize, one: &str) -> String {
    format!("{n} {one}{}", if n == 1 { "" } else { "s" })
}

fn history(db: &Path) -> Kept {
    if !there(db)? {
        return Ok(None);
    }
    // Read-only, as showing changes nothing: no lock, nothing recovered.
    let entries = Ledger::read(db).map_err(|e| e.to_string())?;
    if entries.is_empty() {
        return Ok(None);
    }
    let undoable = entries
        .iter()
        .filter(|e| {
            let done = e.status == Status::Done && e.can_undo;
            // Removing a half-installed tool is undoing it.
            let cut_short = e.status == Status::Interrupted && e.tool == "tool.install";
            !e.undone && (done || cut_short)
        })
        .count();
    Ok(Some(Part {
        what: format!(
            "{}, {undoable} can be undone",
            count(entries.len(), "action")
        ),
        size: Some(database_size(db)),
        place: None,
    }))
}

/// `alone`: nothing else in the file is shown.
fn snapshots(db: &Path, alone: bool) -> Kept {
    if !there(db)? {
        return Ok(None);
    }
    let all = Store::read(db).map_err(|e| e.to_string())?;
    Ok((!all.is_empty()).then(|| Part {
        what: all.len().to_string(),
        size: alone.then(|| database_size(db)),
        place: (!alone).then_some("(in the same file)"),
    }))
}

fn indexed(path: &Path) -> Kept {
    let stats = index::stats(path).map_err(|e| e.to_string())?;
    Ok(stats.filter(|s| s.folders + s.files > 0).map(|s| Part {
        what: format!("{}, {}", count(s.folders, "folder"), count(s.files, "file")),
        size: Some(database_size(path)),
        place: None,
    }))
}

/// Bytes below `path`. A link is not followed, so what it leads to is unknown.
fn folder_size(path: &Path) -> u64 {
    if fs::symlink_metadata(path).is_ok_and(|m| m.is_symlink()) {
        return u64::MAX;
    }
    mise::size(path)
}

/// An error if the folder is there and cannot be listed. A link is not
/// followed: its size is shown as unknown.
fn listable(path: &Path) -> Result<(), String> {
    if fs::symlink_metadata(path).is_ok_and(|m| m.is_symlink()) {
        return Ok(());
    }
    match fs::read_dir(path) {
        Err(e) if e.kind() != ErrorKind::NotFound => Err(e.to_string()),
        _ => Ok(()),
    }
}

fn caches(cache: &Path) -> Kept {
    listable(cache)?;
    let size = folder_size(cache);
    Ok((size > 0).then(|| Part {
        what: "setup downloads, logins".into(),
        size: Some(size),
        place: None,
    }))
}

/// The installed tools, and mise, which installed them.
fn installed(tools: &Path) -> Kept {
    let mise = tools.with_file_name("mise");
    listable(tools)?;
    listable(&mise)?;
    let names: Vec<String> = tools::all_installed(tools)
        .map_err(|e| e.to_string())?
        .into_iter()
        .map(|(name, version)| format!("{name} {version}"))
        .collect();
    let size = folder_size(tools).saturating_add(folder_size(&mise));
    Ok((size > 0 || !names.is_empty()).then(|| Part {
        what: if names.is_empty() {
            "no whole tool, only mise or parts".into()
        } else {
            names.join(", ")
        },
        size: Some(size),
        place: None,
    }))
}

/// A database with its sidecars.
fn database_size(db: &Path) -> u64 {
    // SQLite puts the sidecars beside the file a linked database points to.
    let db = fs::canonicalize(db).unwrap_or_else(|_| PathBuf::from(db));
    // Not -shm: it holds nothing kept, and is there only while the file is open.
    ["", "-wal", "-journal"]
        .iter()
        .map(|suffix| {
            let mut name = db.clone().into_os_string();
            name.push(suffix);
            match fs::metadata(name) {
                Ok(m) => m.len(),
                Err(e) if e.kind() == ErrorKind::NotFound => 0,
                Err(_) => u64::MAX,
            }
        })
        .fold(0, u64::saturating_add)
}

/// `84 KB`, `8.1 MB`, `1.2 GB`, in steps of 1000.
fn shown_size(bytes: u64) -> String {
    if bytes == u64::MAX {
        return "size unknown".into();
    }
    if bytes < 1000 {
        return format!("{bytes} B");
    }
    let mut size = bytes as f64 / 1000.0;
    let mut units = ["KB", "MB", "GB", "TB"].into_iter();
    let mut unit = units.next().expect("has units");
    while size >= 999.5 {
        let Some(next) = units.next() else {
            break;
        };
        (size, unit) = (size / 1000.0, next);
    }
    if size < 9.95 {
        format!("{size:.1} {unit}")
    } else {
        format!("{size:.0} {unit}")
    }
}

#[cfg(test)]
mod tests {
    use super::shown_size;

    #[test]
    fn sizes_are_rounded_in_steps_of_1000() {
        for (bytes, text) in [
            (0, "0 B"),
            (999, "999 B"),
            (84_000, "84 KB"),
            (9_960, "10 KB"),
            (999_600, "1.0 MB"),
            (8_100_000, "8.1 MB"),
            (1_200_000_000, "1.2 GB"),
            (u64::MAX, "size unknown"),
        ] {
            assert_eq!(shown_size(bytes), text, "{bytes}");
        }
    }
}
