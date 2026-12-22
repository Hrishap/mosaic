//! `mosaic`: plan, approve, run and undo file moves from a terminal.
//!
//! Filenames are untrusted: every path and error goes through [`show`] or
//! [`escape`] before it is printed.

use clap::{Args, Parser, Subcommand};
use mosaic_broker::grants::Grants;
use mosaic_broker::{escape, render_prompt, Approver, Broker, Plan, PlanError};
use mosaic_contracts::{GroupId, ToolCall};
use mosaic_executor::{organise_plan, Executor, Rules, UndoReport};
use mosaic_ledger::{EntryId, Ledger};
use std::error::Error;
use std::ffi::OsString;
use std::fs::{self, File, TryLockError};
use std::io::{BufRead, Write};
use std::os::unix::ffi::OsStrExt;
use std::path::{Path, PathBuf};
use std::process::ExitCode;

/// Organise files, only after you approve, with history and undo.
#[derive(Parser)]
#[command(name = "mosaic", version)]
struct Cli {
    /// Action history database [default: ~/.local/share/mosaic/ledger.db]
    #[arg(long, global = true)]
    ledger: Option<PathBuf>,
    /// Folders that may be touched [default: ~/.config/mosaic/grants.toml]
    #[arg(long, global = true)]
    grants: Option<PathBuf>,
    #[command(subcommand)]
    command: Cmd,
}

#[derive(Subcommand)]
enum Cmd {
    /// Show what would change. Changes nothing
    #[command(subcommand)]
    Plan(Job),
    /// Show what would change, then do it if you type "yes"
    #[command(subcommand)]
    Apply(Job),
    /// List recorded actions
    History,
    /// Reverse one action or a whole group
    Undo(Target),
    /// Show the grants file
    Grants,
}

#[derive(Subcommand)]
enum Job {
    /// Move a folder's files into subfolders by extension
    Organise {
        dir: PathBuf,
        /// JSON file: {"rules":[{"ext":["pdf"],"to":"Documents"}]}
        #[arg(long)]
        rules: PathBuf,
    },
}

#[derive(Args)]
#[group(required = true, multiple = false)]
struct Target {
    /// Entry id, such as AH-0001
    id: Option<EntryId>,
    /// Group id, as printed by apply and history
    #[arg(long)]
    group: Option<u64>,
}

/// `Ok(false)`: refused or failed, already explained.
type Outcome = Result<bool, Box<dyn Error>>;

fn main() -> ExitCode {
    match run(Cli::parse()) {
        Ok(true) => ExitCode::SUCCESS,
        Ok(false) => ExitCode::FAILURE,
        Err(e) => {
            eprintln!("mosaic: {}", escape(e.to_string().as_bytes()));
            ExitCode::FAILURE
        }
    }
}

fn show(p: &Path) -> String {
    escape(p.as_os_str().as_bytes())
}

/// `flag`, or `rest` under HOME; always absolute.
fn path_or(flag: Option<PathBuf>, rest: &str) -> Result<PathBuf, Box<dyn Error>> {
    let p = match flag {
        Some(p) => p,
        None => match std::env::var_os("HOME") {
            Some(h) if Path::new(&h).is_absolute() => Path::new(&h).join(rest),
            _ => return Err("HOME is not set; pass --ledger and --grants".into()),
        },
    };
    Ok(std::path::absolute(p)?)
}

fn run(cli: Cli) -> Outcome {
    let db = path_or(cli.ledger, ".local/share/mosaic/ledger.db")?;
    let grants = path_or(cli.grants, ".config/mosaic/grants.toml")?;
    match cli.command {
        Cmd::Grants => show_grants(&grants),
        Cmd::Plan(job) => plan(&db, &grants, job),
        Cmd::Apply(job) => apply(&db, &grants, job),
        Cmd::History => history(&db),
        Cmd::Undo(t) => undo(&db, &grants, t),
    }
}

/// Grants with the ledger, its SQLite sidecars and the grants file protected.
/// `None`, already explained, when there is no grants file.
fn load_grants(path: &Path, db: &Path) -> Result<Option<Grants>, Box<dyn Error>> {
    if matches!(path.try_exists(), Ok(false)) {
        eprintln!(
            "mosaic: no grants file at {}, so everything is denied",
            show(path)
        );
        return Ok(None);
    }
    let mut g = Grants::load(path)?;
    // With no ledger folder there is nothing to protect yet, and registering it
    // would deny everything (only `plan` gets here without one).
    if db.parent().is_some_and(Path::exists) {
        // SQLite puts the sidecars beside the file a symlinked ledger points to.
        let real = fs::canonicalize(db).unwrap_or_else(|_| db.to_path_buf());
        for base in [db, &real] {
            for suffix in ["", "-wal", "-shm", "-journal"] {
                let mut name = OsString::from(base);
                name.push(suffix);
                g.protect(name.into());
            }
        }
    }
    Ok(Some(g))
}

struct Store {
    ledger: Ledger,
    /// Held while this process may write entries.
    lock: Option<File>,
}

/// Open the ledger. Entries left unfinished by a crash are marked and printed,
/// but only under the lock: without it they may belong to a running `apply`.
fn open_ledger(db: &Path) -> Result<Store, Box<dyn Error>> {
    if let Some(dir) = db.parent() {
        fs::create_dir_all(dir)?;
    }
    let ledger = Ledger::open(db)?;
    // Lock the folder, not the database: closing a second handle on the
    // database would drop SQLite's own locks.
    let real = fs::canonicalize(db)?;
    let dir = File::open(real.parent().ok_or("the ledger has no folder")?)?;
    let lock = match dir.try_lock() {
        Ok(()) => Some(dir),
        Err(TryLockError::WouldBlock) => None,
        Err(TryLockError::Error(e)) => return Err(e.into()),
    };
    if lock.is_some() {
        for e in ledger.recover_interrupted()? {
            println!(
                "interrupted: {} {} (not retried; check the files yourself)",
                e.id,
                describe(&e.args)
            );
        }
    }
    Ok(Store { ledger, lock })
}

const BUSY: &str = "another mosaic is using this ledger; try again when it has finished";

fn describe(args: &serde_json::Value) -> String {
    match mosaic_contracts::parse(args) {
        Ok(ToolCall::FilesMove { from, to }) => {
            format!("files.move {} -> {}", show(&from), show(&to))
        }
        Ok(ToolCall::WorktreeAdd { path, .. }) => format!("git.worktree.add {}", show(&path)),
        Ok(ToolCall::WorktreeRemove { path, .. }) => {
            format!("git.worktree.remove {}", show(&path))
        }
        Err(_) => escape(args.to_string().as_bytes()),
    }
}

/// `None` when no file matched a rule.
fn planned(broker: &Broker, job: Job) -> Result<Option<Plan>, Box<dyn Error>> {
    let Job::Organise { dir, rules } = job;
    let text = fs::read(&rules).map_err(|e| format!("cannot read {}: {e}", rules.display()))?;
    let calls = organise_plan(&std::path::absolute(dir)?, &Rules::parse(&text)?)?;
    match broker.plan(calls) {
        Ok(p) => Ok(Some(p)),
        Err(PlanError::Empty) => {
            println!("nothing to organise");
            Ok(None)
        }
        Err(e) => Err(e.into()),
    }
}

fn plan(db: &Path, grants: &Path, job: Job) -> Outcome {
    let Some(g) = load_grants(grants, db)? else {
        return Ok(false);
    };
    if let Some(p) = planned(&Broker::new(g), job)? {
        print!("{}", render_prompt(&p));
        println!("Nothing was changed.");
    }
    Ok(true)
}

/// Asks on the terminal. Only the exact word `yes` approves.
struct Terminal;

impl Approver for Terminal {
    fn approve(&mut self, prompt: &str) -> bool {
        print!("{prompt}Type yes to approve: ");
        if std::io::stdout().flush().is_err() {
            return false;
        }
        let mut line = String::new();
        let read = std::io::stdin().lock().read_line(&mut line);
        println!();
        read.is_ok() && line.trim_end_matches(['\r', '\n']) == "yes"
    }
}

fn apply(db: &Path, grants: &Path, job: Job) -> Outcome {
    // Checked first so a missing grants file leaves no ledger behind.
    if load_grants(grants, db)?.is_none() {
        return Ok(false);
    }
    let store = open_ledger(db)?;
    if store.lock.is_none() {
        return Err(BUSY.into());
    }
    // Loaded again now that the ledger exists and its real path is known.
    let Some(g) = load_grants(grants, db)? else {
        return Ok(false);
    };
    let ex = Executor::new(Broker::new(g), store.ledger);
    let Some(plan) = planned(ex.broker(), job)? else {
        return Ok(true);
    };
    let report = ex.run_plan(&plan, &mut Terminal)?;
    println!(
        "{} of {} change(s) done.",
        report.done.len(),
        plan.items().len()
    );
    if !report.done.is_empty() {
        println!("Undo with: mosaic undo --group {}", plan.group().get());
    }
    match report.failed {
        None => Ok(true),
        Some((i, e)) => {
            eprintln!(
                "mosaic: step {} failed, later steps were not run: {}",
                i + 1,
                escape(e.to_string().as_bytes())
            );
            Ok(false)
        }
    }
}

fn history(db: &Path) -> Outcome {
    let entries = if matches!(db.try_exists(), Ok(false)) {
        Vec::new()
    } else {
        open_ledger(db)?.ledger.list()?
    };
    if entries.is_empty() {
        println!("no actions recorded");
    }
    for e in entries {
        let status = format!("{:?}", e.status).to_lowercase();
        let undone = if e.undone { ", undone" } else { "" };
        let why = match &e.why_not {
            Some(w) => format!(" ({})", escape(w.as_bytes())),
            None => String::new(),
        };
        println!(
            "{} group {} time {} {status}{undone}: {}{why}",
            e.id,
            e.group_id.get(),
            e.time,
            describe(&e.args)
        );
    }
    Ok(true)
}

fn undo(db: &Path, grants: &Path, t: Target) -> Outcome {
    if matches!(db.try_exists(), Ok(false)) {
        return Err("no actions recorded, so there is nothing to undo".into());
    }
    let store = open_ledger(db)?;
    if store.lock.is_none() {
        return Err(BUSY.into());
    }
    let Some(g) = load_grants(grants, db)? else {
        return Ok(false);
    };
    let ex = Executor::new(Broker::new(g), store.ledger);
    let report = match (t.id, t.group) {
        (Some(id), _) => ex.undo(id)?,
        (None, Some(g)) => ex.undo_group(GroupId::new(g))?,
        (None, None) => return Err("give an entry id or --group".into()),
    };
    Ok(print_undo(report))
}

fn print_undo(r: UndoReport) -> bool {
    for id in &r.undone {
        println!("undone: {id}");
    }
    for (id, why) in &r.refused {
        eprintln!("mosaic: not undone: {id}: {}", escape(why.as_bytes()));
    }
    if let Some(e) = &r.error {
        eprintln!("mosaic: undo stopped: {}", escape(e.as_bytes()));
    }
    let clean = r.refused.is_empty() && r.error.is_none();
    if clean && r.undone.is_empty() {
        eprintln!("mosaic: nothing to undo there");
        return false;
    }
    clean
}

fn show_grants(path: &Path) -> Outcome {
    if matches!(path.try_exists(), Ok(false)) {
        println!("no grants file at {}, so everything is denied", show(path));
        return Ok(true);
    }
    Grants::load(path)?;
    println!("{}:", show(path));
    for line in fs::read_to_string(path)?.lines() {
        println!("  {}", escape(line.as_bytes()));
    }
    Ok(true)
}
