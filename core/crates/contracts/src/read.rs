//! Typed read calls. They change nothing, so they have no wire form or hash.

use crate::{description_and_args, validate_args, ContractError};
use serde_json::Value;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ReadCall {
    ListFolder { path: String },
    ReadFile { path: String },
    SearchText { query: String },
    GitStatus,
    GitLog,
    GitDiff,
    SnapshotList,
    RestoreReport { snapshot: String },
    SearchIndex { query: String },
}

pub const READ_TOOLS: [&str; 9] = [
    "list_folder",
    "read_file",
    "search_text",
    "git_status",
    "git_log",
    "git_diff",
    "snapshot_list",
    "restore_report",
    "search_index",
];

/// In [`READ_TOOLS`] order.
const SCHEMAS: [&str; 9] = [
    include_str!("../../../../contracts/list_folder.v1.schema.json"),
    include_str!("../../../../contracts/read_file.v1.schema.json"),
    include_str!("../../../../contracts/search_text.v1.schema.json"),
    include_str!("../../../../contracts/git_status.v1.schema.json"),
    include_str!("../../../../contracts/git_log.v1.schema.json"),
    include_str!("../../../../contracts/git_diff.v1.schema.json"),
    include_str!("../../../../contracts/snapshot_list.v1.schema.json"),
    include_str!("../../../../contracts/restore_report.v1.schema.json"),
    include_str!("../../../../contracts/search_index.v1.schema.json"),
];

fn schema(name: &str) -> Option<&'static str> {
    READ_TOOLS
        .iter()
        .position(|t| *t == name)
        .map(|i| SCHEMAS[i])
}

/// Validate `args` against the tool's schema and build the typed call.
/// `Value::Null` counts as no arguments.
pub fn parse_read(name: &str, args: &Value) -> Result<ReadCall, ContractError> {
    let schema = schema(name).ok_or_else(|| ContractError::UnknownTool(name.to_string()))?;
    let args = validate_args(schema, name, args)?;
    let text = |key: &str| args[key].as_str().expect("validated").to_string();
    Ok(match name {
        "list_folder" => ReadCall::ListFolder { path: text("path") },
        "read_file" => ReadCall::ReadFile { path: text("path") },
        "search_text" => ReadCall::SearchText {
            query: text("query"),
        },
        "git_status" => ReadCall::GitStatus,
        "git_log" => ReadCall::GitLog,
        "git_diff" => ReadCall::GitDiff,
        "snapshot_list" => ReadCall::SnapshotList,
        "search_index" => ReadCall::SearchIndex {
            query: text("query"),
        },
        _ => ReadCall::RestoreReport {
            snapshot: text("snapshot"),
        },
    })
}

/// (description, JSON Schema of `args`), taken from the embedded schema file.
///
/// Panics if `name` is not in [`READ_TOOLS`].
pub fn read_tool(name: &str) -> (String, Value) {
    description_and_args(schema(name).expect("a name from READ_TOOLS"))
}
