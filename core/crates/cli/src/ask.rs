//! `mosaic ask`: a local model reads the folder and answers. Changes it asks for run only
//! after `yes`, as with `apply`.

use crate::index::{existing, warn_unsearched};
use crate::{
    load_grants, open_ledger, run_approved, under_home, with_flags, Outcome, BUSY, DEFAULT_LEDGER,
};
use mosaic_broker::grants::Grants;
use mosaic_broker::settings::{self, Settings};
use mosaic_broker::{escape, Broker};
use mosaic_executor::Executor;
use mosaic_model::Ollama;
use mosaic_planner::index;
use mosaic_planner::scope::{Scope, ScopeError};
use mosaic_planner::{ask, Indexed, Limits, Stop};
use std::error::Error;
use std::io::Write;
use std::net::SocketAddr;
use std::path::{Path, PathBuf};

#[derive(clap::Args)]
pub struct Ask {
    /// The question, in quotes
    request: String,
    /// Folder the question is about
    #[arg(long, default_value = ".")]
    dir: PathBuf,
    /// Local Ollama model
    #[arg(long, default_value = "qwen3.5:4b")]
    model: String,
    /// Ollama address; loopback only
    #[arg(long, default_value = "127.0.0.1:11434")]
    server: SocketAddr,
}

type Scoped = (Grants, Scope, Vec<PathBuf>);

/// The grants, what may be read of `dir`, and the exclusions applied to it.
/// `None`, already explained, when there is no grants file.
pub(crate) fn scoped(
    db: &Path,
    grants: &Path,
    dir: &Path,
) -> Result<Option<Scoped>, Box<dyn Error>> {
    // Protects the ledger and the grants file before anything can be read.
    let Some(g) = load_grants(grants, db)? else {
        return Ok(None);
    };
    let mut scope = Scope::new(g.clone(), dir, db)?;
    // Unreadable exclusions stop everything: nothing may be read without them.
    // The default ledger's too: a plain `mosaic index exclude` puts them there.
    let mut hidden = Vec::new();
    for db in [Some(db.to_path_buf()), under_home(DEFAULT_LEDGER)]
        .into_iter()
        .flatten()
    {
        hidden.extend(index::exclusions(&index::path_beside(&db))?);
    }
    scope.exclude(hidden.clone());
    // An excluded folder would still show its branch and log.
    if scope.resolve(scope.dir()).is_err() {
        return Err(ScopeError::Excluded(scope.dir().to_path_buf()).into());
    }
    Ok(Some((g, scope, hidden)))
}

pub fn run(db: &Path, grants: &Path, a: Ask, flags: &[(&str, &Path)]) -> Outcome {
    // Before anything else: with AI off nothing is read for the model.
    if !Settings::load(&settings::path_beside(grants))?.ai {
        let on = with_flags("mosaic privacy ai on".into(), flags);
        let search = with_flags("mosaic search".into(), flags);
        // A flag that cannot be quoted adds a line of its own, said once, last.
        let (on, note) = on.split_at(on.find('\n').unwrap_or(on.len()));
        let search = search.lines().next().unwrap_or_default();
        complain!(
            "AI is off. Turn it on with: {on}. To find words in indexed folders: {search}{note}"
        );
        return Ok(false);
    }
    let Some((g, scope, hidden)) = scoped(db, grants, &a.dir)? else {
        return Ok(false);
    };
    // Refreshed before the question, so it does not count against its time limit.
    let mut index = existing(db)?;
    let mut folders = Vec::new();
    if let Some(index) = &mut index {
        index.also_exclude(hidden);
        folders = index.refresh(&g, db)?;
    }
    warn_unsearched(&folders);
    let indexed = index
        .as_mut()
        .filter(|_| !folders.is_empty())
        .map(|index| Indexed {
            index,
            grants: &g,
            ledger: db,
        });
    let mut model = Ollama::new(a.server, &a.model)?;
    let out = ask(
        &mut model,
        &scope,
        indexed,
        &a.request,
        &Limits::default(),
        &mut |line| say!("{line}"),
    )?;
    say!();
    match &out.answer {
        // Marked, so that the model cannot forge the lines the program prints.
        Some(answer) => {
            for line in answer.lines() {
                say!("  | {}", escape(line.as_bytes()));
            }
        }
        None => complain!("mosaic: the model gave no answer"),
    }
    if let Some(stop) = out.stopped {
        let limit = match stop {
            Stop::Rounds => "round",
            Stop::Bytes => "size",
            Stop::Time => "time",
        };
        say!("Stopped: {limit} limit reached.");
    }
    if !out.not_read.is_empty() {
        say!("Not run: {}", out.not_read.join(", "));
    }
    if !out.cut.is_empty() {
        say!("Seen only in part: {}", out.cut.join(", "));
    }
    if out.sources.is_empty() {
        say!("Sources: none; this answer is from the model alone");
    } else {
        say!("Sources:");
        for source in &out.sources {
            say!("  {source}");
        }
    }
    if out.actions.is_empty() {
        // The model may claim a change after a refused call, or after none.
        say!("Nothing was changed.");
        return Ok(out.answer.is_some());
    }
    // Said by code: the model's answer may claim the changes are done.
    say!(
        "{} change(s) proposed. Nothing has changed yet.",
        out.actions.len()
    );
    let store = open_ledger(db)?;
    if store.lock.is_none() {
        return Err(BUSY.into());
    }
    // Loaded again now that the ledger exists and its real path is known.
    let Some(g) = load_grants(grants, db)? else {
        return Ok(false);
    };
    let ex = Executor::new(Broker::new(g), store.ledger);
    let plan = ex.broker().plan(out.actions)?;
    run_approved(&ex, &plan, flags)
}
