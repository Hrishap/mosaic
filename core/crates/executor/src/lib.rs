//! The executor: runs only broker-approved calls and records each in the ledger.
//!
//! Pipeline for every call: consume the token, re-check grants and paths at
//! execution time, write the ledger intent, act, then always finish the entry.
//!
//! `files.move` ledger shapes: `before = {path}`, `after = {path, size, mtime,
//! sha256}` with `mtime` in nanoseconds since the epoch and paths in the
//! contracts wire form (non-UTF-8 as `{"bytes": [...]}`).

mod files_move;

use mosaic_broker::grants::Denied;
use mosaic_broker::{ApprovedCall, Broker, TokenError};
use mosaic_contracts::ToolCall;
use mosaic_ledger::{EntryId, Ledger, Outcome, Status};
use serde_json::{json, Value};
use std::path::PathBuf;

#[derive(Debug, thiserror::Error)]
pub enum ExecError {
    #[error("approval refused: {0}")]
    Token(#[from] TokenError),
    #[error("no longer allowed: {0}")]
    Denied(#[from] Denied),
    #[error("paths changed since approval (a directory symlink may have been swapped)")]
    PathsChanged,
    #[error("{0} is not supported yet")]
    Unsupported(&'static str),
    #[error("ledger: {0}")]
    Ledger(#[from] mosaic_ledger::Error),
    #[error("only files and symlinks can be moved, not: {0}")]
    NotAFile(PathBuf),
    #[error("destination exists, refusing to overwrite: {0}")]
    DestinationExists(PathBuf),
    #[error("refusing to move across filesystems: {0} to {1}")]
    CrossFilesystem(PathBuf, PathBuf),
    #[error("{0}: {1}")]
    Io(PathBuf, std::io::Error),
}

pub struct Executor {
    broker: Broker,
    ledger: Ledger,
}

impl Executor {
    pub fn new(broker: Broker, ledger: Ledger) -> Executor {
        Executor { broker, ledger }
    }

    /// For planning and approval: the executor owns the only broker.
    pub fn broker(&self) -> &Broker {
        &self.broker
    }

    pub fn ledger(&self) -> &Ledger {
        &self.ledger
    }

    /// Run one approved call. The token is taken by value, so it cannot be run twice:
    ///
    /// ```compile_fail
    /// fn twice(ex: &mosaic_executor::Executor, a: mosaic_broker::ApprovedCall) {
    ///     let _ = ex.run(a);
    ///     let _ = ex.run(a);
    /// }
    /// ```
    pub fn run(&self, a: ApprovedCall) -> Result<EntryId, ExecError> {
        let call = self.broker.consume(&a)?;
        // The world may have changed since approval: same grant check, same paths.
        if self.broker.canonicalise(call)? != *call {
            return Err(ExecError::PathsChanged);
        }
        let (from, to) = match call {
            ToolCall::FilesMove { from, to } => (from, to),
            ToolCall::WorktreeAdd { .. } => return Err(ExecError::Unsupported("git.worktree.add")),
            ToolCall::WorktreeRemove { .. } => {
                return Err(ExecError::Unsupported("git.worktree.remove"))
            }
        };
        let id = self.ledger.begin(a.group(), call)?;
        // From here the entry is always finished, done or failed.
        let wire = call.to_json();
        let args = &wire["args"];
        let before = json!({"path": args["from"]});
        let result = files_move::run(from, to);
        let outcome = match &result {
            Ok(fp) => {
                let mut after = fp.clone();
                after["path"] = args["to"].clone();
                Outcome {
                    status: Status::Done,
                    before,
                    after,
                    can_undo: true,
                    why_not: None,
                }
            }
            Err(e) => Outcome {
                status: Status::Failed,
                before,
                after: Value::Null,
                can_undo: false,
                why_not: Some(e.to_string()),
            },
        };
        self.ledger.finish(id, outcome)?;
        result.map(|_| id)
    }
}
