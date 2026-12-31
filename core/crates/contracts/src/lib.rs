//! Tool-call contracts: JSON Schema validation and typed tool calls.
//!
//! Wire form: `{"tool": "...", "version": 1, "args": {...}}`.
//! Paths: a JSON string when valid UTF-8, otherwise `{"bytes": [0-255, ...]}`
//! with the raw Linux path bytes, so no filename is altered or rejected.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::ffi::OsString;
use std::fs;
use std::io::{self, ErrorKind};
use std::os::unix::ffi::{OsStrExt, OsStringExt};
use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
use std::path::{Path, PathBuf};

mod action;
mod read;
mod report;
pub use action::{action_tool, parse_action, ActionCall, ACTION_TOOLS};
pub use read::{parse_read, read_tool, ReadCall, READ_TOOLS};
pub use report::{parse_report, report_tool, Kind, Report, REPORT_TOOLS};

/// Makes the database `db`, before SQLite would, readable by its owner only,
/// and takes the rights of group and others off it and its sidecars. Anything
/// but a regular file is left alone, as is a sidecar that is a link.
pub fn owner_only(db: &Path) -> io::Result<()> {
    // A database that is there is never opened here: closing that handle would
    // drop the locks SQLite holds on it in this process.
    if !db.exists() {
        let mut options = fs::File::options();
        options.append(true).create(true).mode(0o600).open(db)?;
    }
    // SQLite puts the sidecars beside the file a linked database points to.
    let db = db.canonicalize()?;
    if !fs::metadata(&db)?.is_file() {
        return Ok(());
    }
    for suffix in ["", "-wal", "-shm", "-journal"] {
        let mut name = OsString::from(&db);
        name.push(suffix);
        let mode = match fs::symlink_metadata(&name) {
            Ok(meta) if meta.is_symlink() => continue,
            Ok(meta) => meta.permissions().mode(),
            Err(e) if e.kind() == ErrorKind::NotFound => continue,
            Err(e) => return Err(e),
        };
        if mode & 0o077 != 0 {
            match fs::set_permissions(&name, fs::Permissions::from_mode(mode & !0o077)) {
                // SQLite removes a sidecar when the last connection closes.
                Err(e) if e.kind() != ErrorKind::NotFound => return Err(e),
                _ => {}
            }
        }
    }
    Ok(())
}

/// What to open, read-only and as a URI, to read the database `db` and leave
/// nothing behind: SQLite makes the sidecars of a WAL database even to read it.
// shortcut: with no sidecar it is read as immutable, so a write that starts in
// the middle of the read can show as an error or an old count; show again.
pub fn read_uri(db: &Path) -> io::Result<String> {
    let db = db.canonicalize()?;
    let mut uri = String::from("file:");
    for &b in db.as_os_str().as_bytes() {
        if b.is_ascii_alphanumeric() || b"/._-".contains(&b) {
            uri.push(char::from(b));
        } else {
            uri.push_str(&format!("%{b:02x}"));
        }
    }
    let beside = |suffix| {
        let mut name = OsString::from(&db);
        name.push(suffix);
        Path::new(&name).try_exists()
    };
    if !beside("-wal")? && !beside("-journal")? {
        uri.push_str("?immutable=1");
    }
    Ok(uri)
}

/// The download limit for one tool, as the prompt says it and mise enforces it.
pub const TOOL_LIMIT: u64 = 1_000_000_000;

/// The tool installer MOSAIC fetches.
pub const MISE_VERSION: &str = "2026.12.21";

/// Its archive's URL and size in bytes on this processor; None if there is none.
pub fn mise_download() -> Option<(&'static str, u64)> {
    if cfg!(target_arch = "x86_64") {
        Some((
            "https://github.com/jdx/mise/releases/download/v2026.12.21/mise-v2026.12.21-linux-x64.tar.gz",
            80_880_362,
        ))
    } else if cfg!(target_arch = "aarch64") {
        Some((
            "https://github.com/jdx/mise/releases/download/v2026.12.21/mise-v2026.12.21-linux-arm64.tar.gz",
            83_619_976,
        ))
    } else {
        None
    }
}

/// Identifier shared by all ledger entries of one batch.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct GroupId(u64);

impl GroupId {
    pub fn new(n: u64) -> Self {
        Self(n)
    }
    pub fn get(self) -> u64 {
        self.0
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Class {
    Read,
    Open,
    Modify,
    Destructive,
    External,
    Privileged,
}

#[derive(Debug, thiserror::Error)]
pub enum ContractError {
    #[error("unknown tool: {0}")]
    UnknownTool(String),
    #[error("unknown contract version: {0}")]
    UnknownVersion(String),
    #[error("invalid tool call: {0}")]
    Invalid(String),
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ToolCall {
    FilesMove {
        from: PathBuf,
        to: PathBuf,
    },
    WorktreeAdd {
        repo: PathBuf,
        path: PathBuf,
        branch: String,
    },
    WorktreeRemove {
        repo: PathBuf,
        path: PathBuf,
    },
    /// Add a worktree at `path` for the existing `branch`, pinned to `commit`.
    WorktreeAttach {
        repo: PathBuf,
        path: PathBuf,
        branch: String,
        commit: String,
    },
    /// Switch the worktree at `path` from `from_branch` to `branch`, both
    /// pinned to the commit they were at when the call was made.
    GitSwitch {
        repo: PathBuf,
        path: PathBuf,
        branch: String,
        commit: String,
        from_branch: String,
        from_commit: String,
    },
    /// Run one setup command in `dir`; `network` lets it reach outside.
    SetupStep {
        dir: PathBuf,
        argv: Vec<String>,
        network: bool,
    },
    /// Install `version` of `tool` for the project in `dir`; `mise` is the installer.
    ToolInstall {
        dir: PathBuf,
        tool: String,
        version: String,
    },
}

const MOVE: &str = include_str!("../../../../contracts/files.move.v1.schema.json");
const ADD: &str = include_str!("../../../../contracts/git.worktree.add.v1.schema.json");
const REMOVE: &str = include_str!("../../../../contracts/git.worktree.remove.v1.schema.json");
const ATTACH: &str = include_str!("../../../../contracts/git.worktree.attach.v1.schema.json");
const SWITCH: &str = include_str!("../../../../contracts/git.switch.v1.schema.json");
const STEP: &str = include_str!("../../../../contracts/setup.step.v1.schema.json");
const INSTALL: &str = include_str!("../../../../contracts/tool.install.v1.schema.json");

impl ToolCall {
    pub fn tool_name(&self) -> &'static str {
        match self {
            Self::FilesMove { .. } => "files.move",
            Self::WorktreeAdd { .. } => "git.worktree.add",
            Self::WorktreeRemove { .. } => "git.worktree.remove",
            Self::WorktreeAttach { .. } => "git.worktree.attach",
            Self::GitSwitch { .. } => "git.switch",
            Self::SetupStep { .. } => "setup.step",
            Self::ToolInstall { .. } => "tool.install",
        }
    }

    pub fn class(&self) -> Class {
        match self {
            Self::WorktreeRemove { .. } => Class::Destructive,
            Self::SetupStep { network: true, .. } | Self::ToolInstall { .. } => Class::External,
            _ => Class::Modify,
        }
    }

    pub fn reversible(&self) -> bool {
        !matches!(self, Self::WorktreeRemove { .. } | Self::SetupStep { .. })
    }

    /// The wire form accepted by [`parse`].
    pub fn to_json(&self) -> Value {
        let args = match self {
            Self::FilesMove { from, to } => json!({"from": enc(from), "to": enc(to)}),
            Self::WorktreeAdd { repo, path, branch } => {
                json!({"repo": enc(repo), "path": enc(path), "branch": branch})
            }
            Self::WorktreeRemove { repo, path } => json!({"repo": enc(repo), "path": enc(path)}),
            Self::WorktreeAttach {
                repo,
                path,
                branch,
                commit,
            } => {
                json!({"repo": enc(repo), "path": enc(path), "branch": branch, "commit": commit})
            }
            Self::GitSwitch {
                repo,
                path,
                branch,
                commit,
                from_branch,
                from_commit,
            } => json!({"repo": enc(repo), "path": enc(path), "branch": branch, "commit": commit,
                "from_branch": from_branch, "from_commit": from_commit}),
            Self::SetupStep { dir, argv, network } => {
                json!({"dir": enc(dir), "argv": argv, "network": network})
            }
            Self::ToolInstall { dir, tool, version } => {
                json!({"dir": enc(dir), "tool": tool, "version": version})
            }
        };
        json!({"tool": self.tool_name(), "version": 1, "args": args})
    }

    /// sha256 (lowercase hex) of the canonical JSON; serde_json sorts object keys.
    pub fn hash(&self) -> String {
        let canon = serde_json::to_string(&self.to_json()).expect("json serializes");
        Sha256::digest(canon.as_bytes())
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect()
    }
}

fn enc(p: &Path) -> Value {
    match p.to_str() {
        Some(s) => json!(s),
        None => json!({"bytes": p.as_os_str().as_bytes()}),
    }
}

fn dec(v: &Value) -> Result<PathBuf, ContractError> {
    if let Some(s) = v.as_str() {
        return Ok(PathBuf::from(s));
    }
    // The schema counts 97.0 as an integer; `as_u64` does not.
    v["bytes"]
        .as_array()
        .expect("validated")
        .iter()
        .map(|b| b.as_u64().and_then(|n| u8::try_from(n).ok()))
        .collect::<Option<Vec<u8>>>()
        .map(|bytes| PathBuf::from(OsString::from_vec(bytes)))
        .ok_or_else(|| ContractError::Invalid("path bytes must be integers 0-255".into()))
}

/// Validate `raw` against its tool's schema and build the typed call.
pub fn parse(raw: &Value) -> Result<ToolCall, ContractError> {
    let tool = raw["tool"].as_str().unwrap_or_default();
    let schema = match tool {
        "files.move" => MOVE,
        "git.worktree.add" => ADD,
        "git.worktree.remove" => REMOVE,
        "git.worktree.attach" => ATTACH,
        "git.switch" => SWITCH,
        "setup.step" => STEP,
        "tool.install" => INSTALL,
        other => return Err(ContractError::UnknownTool(other.to_string())),
    };
    if raw["version"] != json!(1) {
        return Err(ContractError::UnknownVersion(raw["version"].to_string()));
    }
    validate(schema, raw)?;
    let a = &raw["args"];
    let text = |key: &str| a[key].as_str().expect("validated").to_string();
    Ok(match tool {
        "files.move" => ToolCall::FilesMove {
            from: dec(&a["from"])?,
            to: dec(&a["to"])?,
        },
        "git.worktree.add" => ToolCall::WorktreeAdd {
            repo: dec(&a["repo"])?,
            path: dec(&a["path"])?,
            branch: text("branch"),
        },
        "git.worktree.attach" => ToolCall::WorktreeAttach {
            repo: dec(&a["repo"])?,
            path: dec(&a["path"])?,
            branch: text("branch"),
            commit: text("commit"),
        },
        "git.switch" => ToolCall::GitSwitch {
            repo: dec(&a["repo"])?,
            path: dec(&a["path"])?,
            branch: text("branch"),
            commit: text("commit"),
            from_branch: text("from_branch"),
            from_commit: text("from_commit"),
        },
        "setup.step" => ToolCall::SetupStep {
            dir: dec(&a["dir"])?,
            argv: a["argv"]
                .as_array()
                .expect("validated")
                .iter()
                .map(|s| s.as_str().expect("validated").to_string())
                .collect(),
            network: a["network"].as_bool().expect("validated"),
        },
        "tool.install" => ToolCall::ToolInstall {
            dir: dec(&a["dir"])?,
            tool: text("tool"),
            version: text("version"),
        },
        _ => ToolCall::WorktreeRemove {
            repo: dec(&a["repo"])?,
            path: dec(&a["path"])?,
        },
    })
}

fn validate(schema: &str, raw: &Value) -> Result<(), ContractError> {
    // shortcut: schema recompiled on every parse, cache it if parse becomes hot.
    let schema: Value = serde_json::from_str(schema).expect("embedded schema is JSON");
    let validator = jsonschema::validator_for(&schema).expect("embedded schema is valid");
    validator
        .validate(raw)
        .map_err(|e| ContractError::Invalid(e.to_string()))
}

/// Validate a model's arguments for the tool `name` and return them.
/// `Value::Null` counts as no arguments.
fn validate_args(schema: &str, name: &str, args: &Value) -> Result<Value, ContractError> {
    let args = if args.is_null() {
        json!({})
    } else {
        args.clone()
    };
    let mut raw = json!({"tool": name, "version": 1, "args": args});
    validate(schema, &raw)?;
    Ok(raw["args"].take())
}

/// (description, JSON Schema of `args`) of an embedded schema file.
fn description_and_args(schema: &str) -> (String, Value) {
    let mut schema: Value = serde_json::from_str(schema).expect("embedded schema is JSON");
    let description = schema["description"]
        .as_str()
        .expect("schema has a description")
        .to_string();
    (description, schema["properties"]["args"].take())
}
