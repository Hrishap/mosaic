//! `mosaic`: plan, approve, run and undo file moves, save project snapshots,
//! search allowed folders and ask a local model about a folder.
//!
//! Filenames are untrusted: every path and error goes through [`show`] or
//! [`escape`] before it is printed.

use clap::{Args, Parser, Subcommand};
use mosaic_broker::grants::{Grants, LoadError};
use mosaic_broker::settings::{self, Settings, SettingsError};
use mosaic_broker::{escape, render_prompt, Approver, Broker, Plan, PlanError};
use mosaic_contracts::{GroupId, ToolCall};
use mosaic_executor::mise::Mise;
use mosaic_executor::{organise_plan, Executor, Rules, UndoReport};
use mosaic_ledger::{EntryId, Ledger};
use mosaic_workspace::{steps, SnapId};
use std::error::Error;
use std::ffi::OsString;
use std::fs::{self, File, TryLockError};
use std::io::{BufRead, ErrorKind, IsTerminal, Read, Write};
use std::net::SocketAddr;
use std::os::unix::ffi::OsStrExt;
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::process::ExitCode;

/// `println!` panics when the reader has gone (`| head`); these do not, so
/// the exit code still reports what happened.
macro_rules! say {
    ($($t:tt)*) => {{
        let _ = writeln!(std::io::stdout(), $($t)*);
    }};
}
macro_rules! complain {
    ($($t:tt)*) => {{
        let _ = writeln!(std::io::stderr(), $($t)*);
    }};
}

mod ask;
mod explain;
mod guard;
mod index;
mod install;
mod privacy;
mod setup;
mod snapshot;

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
    /// Save or list what a Git project looked like
    #[command(subcommand)]
    Snapshot(snapshot::SnapshotCmd),
    /// Answer a question, or propose changes that need your yes
    Ask(ask::Ask),
    /// Choose the folders `search` reads; alone, list them
    Index {
        #[command(subcommand)]
        command: Option<index::IndexCmd>,
    },
    /// Find words in the indexed folders
    Search {
        #[arg(required = true)]
        words: Vec<String>,
    },
    /// Choose what MOSAIC may use
    Privacy {
        #[command(subcommand)]
        command: Option<privacy::PrivacyCmd>,
    },
    /// List recorded actions
    History,
    /// Reverse one action or a whole group
    Undo(Target),
    /// Show what a project needs and the steps to set it up. Changes nothing
    /// without --run
    Setup {
        #[arg(default_value = ".")]
        dir: PathBuf,
        /// Run the steps in a sandbox, after you type "yes"
        #[arg(long)]
        run: bool,
        /// Local Ollama model
        #[arg(long, default_value = "qwen3.5:4b")]
        model: String,
        /// Ollama address; loopback only
        #[arg(long, default_value = "127.0.0.1:11434")]
        server: SocketAddr,
    },
    /// Show the grants file
    Grants,
    /// Started by `setup --run`; see `guard.rs`.
    #[command(name = guard::COMMAND, hide = true)]
    Guard { dir: PathBuf },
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
    /// Rebuild a project as a saved snapshot recorded it
    Restore {
        /// Snapshot id, such as S-0001
        id: SnapId,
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
    let cli = match Cli::try_parse() {
        Ok(cli) => cli,
        // --help and --version.
        Err(e) if !e.use_stderr() => {
            let _ = e.print();
            return ExitCode::SUCCESS;
        }
        // Usage errors quote the arguments, which may be filenames from a glob.
        Err(e) => {
            let text = e.render().to_string();
            // An argument with a newline could forge a line, so keep none then.
            if std::env::args_os().any(|a| a.as_bytes().contains(&b'\n')) {
                complain!("{}", escape(text.as_bytes()));
            } else {
                complain!("{}", escape_lines(&text));
            }
            return ExitCode::from(2);
        }
    };
    match run(cli) {
        Ok(true) => ExitCode::SUCCESS,
        Ok(false) => ExitCode::FAILURE,
        Err(e) => {
            let text = e.to_string();
            // TOML errors point at a column, so they need their lines.
            if matches!(e.downcast_ref(), Some(LoadError::Parse(..)))
                || matches!(e.downcast_ref(), Some(SettingsError::Parse(..)))
            {
                complain!("mosaic: {}", escape_lines(&text));
            } else {
                complain!("mosaic: {}", escape(text.as_bytes()));
            }
            ExitCode::FAILURE
        }
    }
}

fn escape_lines(s: &str) -> String {
    let lines: Vec<String> = s.lines().map(|l| escape(l.as_bytes())).collect();
    lines.join("\n")
}

fn show(p: &Path) -> String {
    escape(p.as_os_str().as_bytes())
}

const DEFAULT_LEDGER: &str = ".local/share/mosaic/ledger.db";
const DEFAULT_GRANTS: &str = ".config/mosaic/grants.toml";

/// `rest` under HOME, if HOME is usable.
fn under_home(rest: &str) -> Option<PathBuf> {
    let h = PathBuf::from(std::env::var_os("HOME")?);
    h.is_absolute().then(|| h.join(rest))
}

/// `flag`, or the default; always absolute.
fn path_or(flag: Option<PathBuf>, rest: &str) -> Result<PathBuf, Box<dyn Error>> {
    let p = flag
        .or_else(|| under_home(rest))
        .ok_or("HOME is not set; pass --ledger and --grants")?;
    Ok(std::path::absolute(p)?)
}

fn run(cli: Cli) -> Outcome {
    let flags = [
        ("--ledger", cli.ledger.is_some()),
        ("--grants", cli.grants.is_some()),
    ];
    let db = path_or(cli.ledger, DEFAULT_LEDGER)?;
    let grants = path_or(cli.grants, DEFAULT_GRANTS)?;
    // For the undo hint of whatever runs changes.
    let given: Vec<(&str, &Path)> = flags
        .into_iter()
        .zip([&db, &grants])
        .filter(|((_, given), _)| *given)
        .map(|((flag, _), p)| (flag, p.as_path()))
        .collect();
    match cli.command {
        Cmd::Grants => show_grants(&grants),
        Cmd::Guard { dir } => guard::watch(&dir),
        Cmd::Setup {
            dir,
            run,
            model,
            server,
        } => setup::run(&db, &grants, &dir, server, &model, run, &given),
        Cmd::Plan(job) => plan(&db, &grants, job),
        Cmd::Apply(job) => apply(&db, &grants, job, &given),
        Cmd::Snapshot(cmd) => snapshot::run(&db, &grants, cmd),
        Cmd::Ask(a) => ask::run(&db, &grants, a, &given),
        Cmd::Index { command } => index::run(&db, &grants, command, &given),
        Cmd::Search { words } => index::search(&db, &grants, &words),
        Cmd::Privacy { command } => privacy::run(&db, &grants, command, &given),
        Cmd::History => history(&db),
        Cmd::Undo(t) => undo(&db, &grants, t),
    }
}

/// Grants with the ledger, the index, their SQLite sidecars, the grants file and
/// the settings file protected, both the ones in use and the default ones.
/// Offline is taken from the settings, and is on if they cannot be read.
/// `None`, already explained, when there is no grants file.
fn load_grants(path: &Path, db: &Path) -> Result<Option<Grants>, Box<dyn Error>> {
    if matches!(path.try_exists(), Ok(false)) {
        complain!(
            "mosaic: no grants file at {}, so everything is denied",
            show(path)
        );
        return Ok(None);
    }
    let mut g = Grants::load(path)?;
    let own = settings::path_beside(path);
    g.set_offline(Settings::load(&own).map_or(true, |s| s.offline));
    g.protect_absent_ok(own);
    if let Some(p) = under_home(DEFAULT_GRANTS) {
        g.protect_absent_ok(settings::path_beside(&p));
        g.protect_absent_ok(p);
    }
    for db in [Some(db.to_path_buf()), under_home(DEFAULT_LEDGER)]
        .into_iter()
        .flatten()
    {
        for file in [mosaic_planner::index::path_beside(&db), db] {
            // SQLite puts the sidecars beside the file a symlinked database points to.
            let real = fs::canonicalize(&file).unwrap_or_else(|_| file.clone());
            for base in [file, real] {
                for suffix in ["", "-wal", "-shm", "-journal"] {
                    let mut name = OsString::from(&base);
                    name.push(suffix);
                    g.protect_absent_ok(name.into());
                }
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
    let lock = lock_ledger(db)?;
    if lock.is_some() {
        recover(&ledger)?;
    }
    Ok(Store { ledger, lock })
}

/// The lock of the ledger at `db`, which must be there; `None` if it is held.
fn lock_ledger(db: &Path) -> Result<Option<File>, Box<dyn Error>> {
    // Lock the folder, not the database: closing a second handle on the
    // database would drop SQLite's own locks.
    let real = fs::canonicalize(db)?;
    let dir = File::open(real.parent().ok_or("the ledger has no folder")?)?;
    match dir.try_lock() {
        Ok(()) => Ok(Some(dir)),
        Err(TryLockError::WouldBlock) => Ok(None),
        Err(TryLockError::Error(e)) => Err(e.into()),
    }
}

/// Marks and prints what a crash left unfinished. Only under the lock.
fn recover(ledger: &Ledger) -> Result<(), Box<dyn Error>> {
    for e in ledger.recover_interrupted()? {
        say!(
            "interrupted: {} {} (not retried; check the files yourself)",
            e.id,
            describe(&e.args)
        );
    }
    Ok(())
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
        Ok(ToolCall::WorktreeAttach { path, branch, .. }) => {
            format!(
                "git.worktree.attach {} <- {}",
                show(&path),
                escape(branch.as_bytes())
            )
        }
        Ok(ToolCall::GitSwitch { path, branch, .. }) => {
            format!(
                "git.switch {} -> {}",
                show(&path),
                escape(branch.as_bytes())
            )
        }
        Ok(ToolCall::SetupStep { dir, argv, .. }) => {
            format!(
                "setup.step {} in {}",
                escape(argv.join(" ").as_bytes()),
                show(&dir)
            )
        }
        Ok(ToolCall::ToolInstall { tool, version, .. }) => {
            format!(
                "tool.install {} {}",
                escape(tool.as_bytes()),
                escape(version.as_bytes())
            )
        }
        Err(_) => escape(args.to_string().as_bytes()),
    }
}

/// `None` when no file matched a rule.
fn organise(broker: &Broker, dir: PathBuf, rules: PathBuf) -> Result<Option<Plan>, Box<dyn Error>> {
    let text = fs::read(&rules).map_err(|e| format!("cannot read {}: {e}", rules.display()))?;
    let calls = organise_plan(&std::path::absolute(dir)?, &Rules::parse(&text)?)?;
    match broker.plan(calls) {
        Ok(p) => Ok(Some(p)),
        Err(PlanError::Empty) => {
            say!("nothing to organise");
            Ok(None)
        }
        Err(e) => Err(e.into()),
    }
}

fn plan(db: &Path, grants: &Path, job: Job) -> Outcome {
    let Some(g) = load_grants(grants, db)? else {
        return Ok(false);
    };
    match job {
        Job::Restore { id } => snapshot::plan_restore(db, &g, id),
        Job::Organise { dir, rules } => {
            if let Some(p) = organise(&Broker::new(g), dir, rules)? {
                say!("{}", render_prompt(&p).trim_end());
                say!("Nothing was changed.");
            }
            Ok(true)
        }
    }
}

/// Throws away what was typed before the question, so that it cannot answer it.
/// Opened anew: stdin's own flags are shared with the shell and stay as they are.
// shortcut: a line typed without Enter stays in the terminal's line buffer and
// joins the answer; flushing that needs tcflush, so `libc` or `rustix`.
fn drain_stdin() -> std::io::Result<()> {
    const O_NONBLOCK: i32 = 0o4000;
    let mut input = fs::OpenOptions::new()
        .read(true)
        .custom_flags(O_NONBLOCK)
        .open("/proc/self/fd/0")?;
    let mut buf = [0; 1024];
    loop {
        match input.read(&mut buf) {
            // End of input typed ahead, or the terminal has gone.
            Ok(0) => return Err(ErrorKind::UnexpectedEof.into()),
            Ok(_) => {}
            Err(e) if e.kind() == ErrorKind::WouldBlock => return Ok(()),
            Err(e) if e.kind() == ErrorKind::Interrupted => {}
            Err(e) => return Err(e),
        }
    }
}

/// Asks on the terminal. Only the exact word `yes` approves.
struct Terminal;

impl Approver for Terminal {
    fn approve(&mut self, prompt: &str) -> bool {
        // Before the prompt, so that nothing typed in reply to it is lost.
        if let Err(e) = drain_stdin() {
            complain!("mosaic: cannot clear what was typed early: {e}");
            return false;
        }
        // A prompt that cannot be shown is not approved.
        let mut out = std::io::stdout();
        if write!(out, "{prompt}Type yes to approve: ")
            .and_then(|()| out.flush())
            .is_err()
        {
            return false;
        }
        let mut line = String::new();
        let read = std::io::stdin().lock().read_line(&mut line);
        say!();
        read.is_ok() && line.trim_end_matches(['\r', '\n']) == "yes"
    }
}

/// `p` quoted for a shell. `None`: it has to be escaped for display, so it
/// cannot also be pasted back.
fn quoted(p: &Path) -> Option<String> {
    let p = p.to_str().filter(|p| escape(p.as_bytes()) == *p)?;
    Some(format!("'{}'", p.replace('\'', r"'\''")))
}

/// `command`, repeating the file flags this run was given.
fn with_flags(command: String, flags: &[(&str, &Path)]) -> String {
    let mut hint = command.clone();
    for (flag, p) in flags {
        let Some(p) = quoted(p) else {
            let names: Vec<&str> = flags.iter().map(|f| f.0).collect();
            return format!(
                "{command}\nAlso repeat the same {} as this run.",
                names.join(" and ")
            );
        };
        hint.push_str(&format!(" {flag} {p}"));
    }
    hint
}

/// The command that undoes `group`.
fn undo_hint(group: u64, flags: &[(&str, &Path)]) -> String {
    with_flags(format!("Undo with: mosaic undo --group {group}"), flags)
}

fn apply(db: &Path, grants: &Path, job: Job, flags: &[(&str, &Path)]) -> Outcome {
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
    let plan = match job {
        Job::Organise { dir, rules } => organise(ex.broker(), dir, rules)?,
        Job::Restore { id } => {
            let (project, report) = snapshot::report(db, ex.broker().grants(), id)?;
            say!("{}", snapshot::NOT_CAPTURED);
            let calls = steps(&project, &report);
            if calls.is_empty() {
                say!("nothing to rebuild");
                None
            } else {
                Some(ex.broker().plan(calls)?)
            }
        }
    };
    match plan {
        Some(plan) => run_approved(&ex, &plan, flags),
        None => Ok(true),
    }
}

/// A pipe is not a person. No flag or variable skips this.
fn at_terminal() -> Result<(), Box<dyn Error>> {
    if std::io::stdin().is_terminal() && std::io::stdout().is_terminal() {
        Ok(())
    } else {
        Err("approval needs a terminal; run this yourself, not through a pipe".into())
    }
}

fn run_approved(ex: &Executor, plan: &Plan, flags: &[(&str, &Path)]) -> Outcome {
    at_terminal()?;
    let report = ex.run_plan(plan, &mut Terminal)?;
    say!(
        "{} of {} change(s) done.",
        report.done.len(),
        plan.items().len()
    );
    if !report.done.is_empty() {
        say!("{}", undo_hint(plan.group().get(), flags));
    }
    match report.failed {
        None => Ok(true),
        Some((i, e)) => {
            complain!(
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
        say!("no actions recorded");
    }
    for e in entries {
        let status = format!("{:?}", e.status).to_lowercase();
        let undone = if e.undone { ", undone" } else { "" };
        let why = match &e.why_not {
            Some(w) => format!(" ({})", escape(w.as_bytes())),
            None => String::new(),
        };
        say!(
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
    let mut ex = Executor::new(Broker::new(g), store.ledger);
    // Only undoing a tool install needs HOME.
    if let Some(home) = under_home("") {
        ex = ex.with_mise(Mise::new(&home));
    }
    let report = match (t.id, t.group) {
        (Some(id), _) => ex.undo(id)?,
        (None, Some(g)) => ex.undo_group(GroupId::new(g))?,
        (None, None) => return Err("give an entry id or --group".into()),
    };
    Ok(print_undo(report))
}

fn print_undo(r: UndoReport) -> bool {
    for id in &r.undone {
        say!("undone: {id}");
    }
    for (id, why) in &r.refused {
        complain!("mosaic: not undone: {id}: {}", escape(why.as_bytes()));
    }
    if let Some(e) = &r.error {
        complain!("mosaic: undo stopped: {}", escape(e.as_bytes()));
    }
    let clean = r.refused.is_empty() && r.error.is_none();
    if clean && r.undone.is_empty() {
        complain!("mosaic: nothing to undo there");
        return false;
    }
    clean
}

fn show_grants(path: &Path) -> Outcome {
    if matches!(path.try_exists(), Ok(false)) {
        say!("no grants file at {}, so everything is denied", show(path));
        return Ok(true);
    }
    Grants::load(path)?;
    say!("{}:", show(path));
    for line in fs::read_to_string(path)?.lines() {
        say!("  {}", escape(line.as_bytes()));
    }
    Ok(true)
}
