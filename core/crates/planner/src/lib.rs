//! Answers questions about a folder with a local model. It reads; it never writes.

mod files;
mod repo;
pub mod scope;

pub use files::Read;
use mosaic_contracts::ReadCall;
use scope::{Refusal, Scope};
use std::time::Instant;

/// Runs one read the model asked for.
pub fn run_read(s: &Scope, call: &ReadCall, deadline: Instant) -> Result<Read, Refusal> {
    match call {
        ReadCall::ListFolder { path } => files::list_folder(s, path),
        ReadCall::ReadFile { path } => files::read_file(s, path),
        ReadCall::SearchText { query } => files::search_text(s, query, deadline),
        ReadCall::GitStatus => repo::status(s),
        ReadCall::GitLog => repo::log(s),
        ReadCall::GitDiff => repo::diff(s),
        ReadCall::SnapshotList => repo::snapshot_list(s),
        ReadCall::RestoreReport { snapshot } => repo::restore_report(s, snapshot),
    }
}
