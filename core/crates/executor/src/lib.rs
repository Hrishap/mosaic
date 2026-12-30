//! The executor: runs only broker-approved calls and records each in the ledger.
//!
//! Pipeline for every call: consume the token, re-check grants and paths at
//! execution time, write the ledger intent, act, then always finish the entry.
//!
//! `files.move` ledger shapes: `before = {path}`, `after = {path, size, mtime,
//! sha256, created?}` (`created`: destination folders the move made) with `mtime` in nanoseconds since the epoch and paths in the
//! contracts wire form (non-UTF-8 as `{"bytes": [...]}`).

mod files_move;
pub mod git;
pub mod inspect;
pub mod mise;
mod organise;
pub mod sandbox;
mod switch;
pub mod tools;
mod undo;
mod worktree;

pub use organise::{organise_plan, OrganiseError, PlanReport, Rules};
pub use undo::UndoReport;

use mise::Mise;
use mosaic_broker::grants::Denied;
use mosaic_broker::{ApprovedCall, Broker, TokenError};
use mosaic_contracts::{GroupId, ToolCall};
use mosaic_ledger::{EntryId, Ledger, Outcome, Status};
use serde_json::{json, Value};
use std::path::PathBuf;

/// Where setup steps run; see [`sandbox::Spec`].
pub struct StepEnv {
    pub cache: PathBuf,
    pub home: PathBuf,
    pub path: Vec<PathBuf>,
    /// (name, version) of installed tools whose programs come before `path`.
    pub tools: Vec<(String, String)>,
}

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
    #[error("reverted on disk but could not be recorded: {0}")]
    Unrecorded(mosaic_ledger::Error),
    #[error("only files and symlinks can be moved, not: {0}")]
    NotAFile(PathBuf),
    #[error("destination exists, refusing to overwrite: {0}")]
    DestinationExists(PathBuf),
    #[error("refusing to move across filesystems: {0} to {1}")]
    CrossFilesystem(PathBuf, PathBuf),
    #[error("refused: {0}")]
    Refused(String),
    /// The repository's own config sets this key.
    #[error("refused: repository config sets {0}, which can run a program; not run")]
    ConfigRunsProgram(String),
    /// The action failed after changing something.
    #[error("{0}")]
    Partial(String),
    /// A setup step ran and did not exit with 0.
    #[error("{0}")]
    StepFailed(String),
    #[error("{0}")]
    InstallFailed(String),
    #[error("{0}: {1}")]
    Io(PathBuf, std::io::Error),
}

pub struct Executor {
    broker: Broker,
    ledger: Ledger,
    steps: Option<StepEnv>,
    mise: Option<Mise>,
}

impl Executor {
    pub fn new(broker: Broker, ledger: Ledger) -> Executor {
        Executor {
            broker,
            ledger,
            steps: None,
            mise: None,
        }
    }

    /// Allow setup steps, which are otherwise unsupported.
    pub fn with_steps(mut self, env: StepEnv) -> Executor {
        self.steps = Some(env);
        self
    }

    /// Allow tool installs and their undo.
    pub fn with_mise(mut self, m: Mise) -> Executor {
        self.mise = Some(m);
        self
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
        self.execute(call, a.group(), &mut |_| {})
    }

    /// A consumed call. A step's output goes to `out` and is never stored.
    fn execute(
        &self,
        call: &ToolCall,
        group: GroupId,
        out: &mut dyn FnMut(&[u8]),
    ) -> Result<EntryId, ExecError> {
        // The world may have changed since approval: same grant check, same paths.
        if self.broker.canonicalise(call)? != *call {
            return Err(ExecError::PathsChanged);
        }
        // Refused before the ledger: nothing was attempted.
        if matches!(call, ToolCall::SetupStep { .. }) && self.steps.is_none() {
            return Err(ExecError::Unsupported("setup.step"));
        }
        if matches!(call, ToolCall::ToolInstall { .. }) && self.mise.is_none() {
            return Err(ExecError::Unsupported("tool.install"));
        }
        let id = self.ledger.begin(group, call)?;
        // From here the entry is always finished, done or failed.
        let wire = call.to_json();
        let args = &wire["args"];
        let key = match call {
            ToolCall::FilesMove { .. } => "from",
            ToolCall::SetupStep { .. } | ToolCall::ToolInstall { .. } => "dir",
            _ => "path",
        };
        let result: Result<(Value, Value, bool, Option<&str>), ExecError> = match call {
            ToolCall::FilesMove { from, to } => files_move::run(from, to, None).map(|mut after| {
                after["path"] = args["to"].clone();
                (json!({"path": args["from"]}), after, true, None)
            }),
            ToolCall::WorktreeAdd { repo, path, branch } => {
                worktree::add(repo, path, branch).map(|commit| {
                    let after = json!({"commit": commit, "path": args["path"], "branch": branch});
                    (json!({"path": args["path"]}), after, true, None)
                })
            }
            ToolCall::WorktreeRemove { repo, path } => {
                worktree::remove(repo, path, None).map(|commit| {
                    (
                        json!({"path": args["path"], "commit": commit}),
                        json!({"path": args["path"], "removed": true}),
                        false,
                        Some("worktree removal cannot be undone"),
                    )
                })
            }
            ToolCall::WorktreeAttach {
                repo,
                path,
                branch,
                commit,
            } => worktree::attach(repo, path, branch, commit).map(|()| {
                let after = json!({"path": args["path"], "branch": branch, "commit": commit});
                (json!({"path": args["path"]}), after, true, None)
            }),
            ToolCall::GitSwitch {
                repo,
                path,
                branch,
                commit,
                from_branch,
                from_commit,
            } => switch::run(repo, path, branch, commit, from_branch, from_commit).map(|()| {
                let before =
                    json!({"path": args["path"], "branch": from_branch, "commit": from_commit});
                let after = json!({"path": args["path"], "branch": branch, "commit": commit});
                (before, after, true, None)
            }),
            ToolCall::SetupStep { dir, argv, network } => {
                let env = self.steps.as_ref().expect("refused above");
                // Looked up now: an earlier call of this plan may have installed one.
                let installed = env.home.join(tools::DIR);
                let mut path: Vec<PathBuf> = env
                    .tools
                    .iter()
                    .flat_map(|(name, version)| tools::bins(&installed, name, version))
                    .collect();
                path.extend_from_slice(&env.path);
                let spec = sandbox::Spec {
                    dir,
                    cache: &env.cache,
                    home: &env.home,
                    path: &path,
                    argv,
                    network: *network,
                };
                sandbox::run(&spec, out)
                    .map_err(|e| ExecError::Io(dir.clone(), e))
                    .and_then(|status| match status.code() {
                        Some(0) => Ok((
                            json!({"path": args["dir"]}),
                            json!({"exit": 0}),
                            false,
                            Some("a setup step cannot be undone"),
                        )),
                        Some(n) => Err(ExecError::StepFailed(format!("exit {n}"))),
                        None => Err(ExecError::StepFailed("stopped by a signal".into())),
                    })
            }
            ToolCall::ToolInstall { tool, version, .. } => {
                let mise = self.mise.as_ref().expect("refused above");
                let installed = match tool.as_str() {
                    "mise" if version != mise::VERSION => {
                        Err(format!("only mise {} can be installed", mise::VERSION))
                    }
                    "mise" => mise.fetch(out),
                    _ => mise.install(tool, version, out),
                };
                installed.map_err(ExecError::InstallFailed).map(|got| {
                    let after = json!({"url": got.url, "checksum": got.checksum});
                    (json!({"path": args["dir"]}), after, true, None)
                })
            }
        };
        let outcome = match &result {
            Ok((before, after, can_undo, why_not)) => Outcome {
                status: Status::Done,
                before: before.clone(),
                after: after.clone(),
                can_undo: *can_undo,
                why_not: why_not.map(String::from),
            },
            Err(e) => Outcome {
                status: Status::Failed,
                before: json!({"path": args[key]}),
                after: Value::Null,
                can_undo: false,
                why_not: Some(e.to_string()),
            },
        };
        self.ledger.finish(id, outcome)?;
        result.map(|_| id)
    }
}
