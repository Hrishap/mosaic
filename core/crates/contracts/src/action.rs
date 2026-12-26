//! What the model may ask to change. A request only: code turns it into a
//! [`ToolCall`](crate::ToolCall), so it has no wire form or hash.

use crate::{description_and_args, validate_args, ContractError};
use serde_json::Value;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ActionCall {
    Move { from: String, to: String },
    Switch { branch: String },
    WorktreeAdd { folder: String, branch: String },
    WorktreeAttach { folder: String, branch: String },
    Restore { snapshot: String },
}

pub const ACTION_TOOLS: [&str; 5] = [
    "files_move",
    "git_switch",
    "git_worktree_add",
    "git_worktree_attach",
    "snapshot_restore",
];

/// In [`ACTION_TOOLS`] order.
const SCHEMAS: [&str; 5] = [
    include_str!("../../../../contracts/ask.files_move.v1.schema.json"),
    include_str!("../../../../contracts/ask.git_switch.v1.schema.json"),
    include_str!("../../../../contracts/ask.git_worktree_add.v1.schema.json"),
    include_str!("../../../../contracts/ask.git_worktree_attach.v1.schema.json"),
    include_str!("../../../../contracts/ask.snapshot_restore.v1.schema.json"),
];

fn schema(name: &str) -> Option<&'static str> {
    ACTION_TOOLS
        .iter()
        .position(|t| *t == name)
        .map(|i| SCHEMAS[i])
}

/// Validate `args` against the tool's schema and build the typed request.
pub fn parse_action(name: &str, args: &Value) -> Result<ActionCall, ContractError> {
    let schema = schema(name).ok_or_else(|| ContractError::UnknownTool(name.to_string()))?;
    let args = validate_args(schema, name, args)?;
    let text = |key: &str| args[key].as_str().expect("validated").to_string();
    Ok(match name {
        "files_move" => ActionCall::Move {
            from: text("from"),
            to: text("to"),
        },
        "git_switch" => ActionCall::Switch {
            branch: text("branch"),
        },
        "git_worktree_add" => ActionCall::WorktreeAdd {
            folder: text("folder"),
            branch: text("branch"),
        },
        "git_worktree_attach" => ActionCall::WorktreeAttach {
            folder: text("folder"),
            branch: text("branch"),
        },
        _ => ActionCall::Restore {
            snapshot: text("snapshot"),
        },
    })
}

/// (description, JSON Schema of `args`), taken from the embedded schema file.
///
/// Panics if `name` is not in [`ACTION_TOOLS`].
pub fn action_tool(name: &str) -> (String, Value) {
    description_and_args(schema(name).expect("a name from ACTION_TOOLS"))
}
