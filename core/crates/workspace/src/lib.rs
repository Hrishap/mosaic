//! The workspace engine: what a Git project looked like, saved for comparison.
//! Paths and names are `OsString` so non-UTF-8 bytes survive serde.

mod capture;
mod compare;
mod programs;
mod steps;
mod store;
mod text;

pub use capture::capture;
pub use compare::{compare, Cannot, Edit, Report, Verdict, WorktreeReport};
pub use steps::steps;
pub use store::{SnapId, Store, Stored};
pub use text::{heading, report_text, utc};

use mosaic_broker::grants::Denied;
use mosaic_executor::ExecError;
use serde::{Deserialize, Serialize};
use std::ffi::OsString;
use std::path::PathBuf;

/// Version of the stored JSON.
pub const VERSION: u32 = 1;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Snapshot {
    pub version: u32,
    pub project: OsString,
    /// Main worktree first.
    pub worktrees: Vec<Worktree>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Worktree {
    pub path: OsString,
    /// `None`: not checked.
    pub state: Option<State>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct State {
    pub head: Head,
    pub commit: String,
    pub files: Vec<DirtyFile>,
    /// Some files are marked so that git hides their edits.
    pub hidden: bool,
    pub programs: Vec<Program>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum Head {
    Branch(OsString),
    Detached,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct DirtyFile {
    pub path: OsString,
    pub status: String,
    pub sha256: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub struct Program {
    pub name: OsString,
    pub folder: OsString,
}

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error(transparent)]
    Git(#[from] ExecError),
    #[error("not allowed: {0}")]
    Denied(#[from] Denied),
    #[error("database: {0}")]
    Db(#[from] rusqlite::Error),
    #[error("json: {0}")]
    Json(#[from] serde_json::Error),
    #[error("refused: {0}")]
    Refused(String),
    #[error("{0}: {1}")]
    Io(PathBuf, std::io::Error),
    #[error("unsupported snapshot version: {0}")]
    Version(u32),
    #[error("snapshot {0}: {1}")]
    Row(SnapId, Box<Error>),
}
