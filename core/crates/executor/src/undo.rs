//! Undo: run the inverse call, only while the world still matches the recorded
//! "after". No token: undo is asked for by the person, never by a planner.
//! The inverse passes the same grant and protected-file checks as `run`, and is
//! written to the ledger as its own entry under a new group. A tool install has
//! no inverse call: undo removes the copy and marks the original entry.

use crate::{files_move, switch, worktree, ExecError, Executor};
use mosaic_broker::next_group;
use mosaic_contracts::{GroupId, ToolCall};
use mosaic_ledger::{Entry, EntryId, Outcome, Status};
use serde_json::{json, Value};

/// Which entries (by original id) were undone, and which were not and why.
#[derive(Debug, Default)]
pub struct UndoReport {
    pub undone: Vec<EntryId>,
    pub refused: Vec<(EntryId, String)>,
    /// A ledger failure that stopped the undo; the lists above still hold.
    pub error: Option<String>,
}

impl Executor {
    pub fn undo(&self, id: EntryId) -> Result<UndoReport, ExecError> {
        let mut report = UndoReport::default();
        match self.ledger.list()?.into_iter().find(|e| e.id == id) {
            Some(e) => self.undo_into(&e, next_group(), &mut report),
            None => report.refused.push((id, "no such entry".into())),
        }
        Ok(report)
    }

    /// Newest first; a refused step is reported and the rest still run. Failed
    /// steps that changed nothing are skipped; one that left a partial change is
    /// reported as refused, for the person to sort out.
    pub fn undo_group(&self, g: GroupId) -> Result<UndoReport, ExecError> {
        let mut report = UndoReport::default();
        let group = next_group();
        for e in self.ledger.entries_in_group(g)?.iter().rev() {
            if e.status != Status::Failed || partial(e).is_some() {
                self.undo_into(e, group, &mut report);
                if report.error.is_some() {
                    break;
                }
            }
        }
        Ok(report)
    }

    /// A ledger error goes in `report.error`; anything else is a refused step.
    fn undo_into(&self, e: &Entry, group: GroupId, report: &mut UndoReport) {
        match self.undo_entry(e, group) {
            Ok(()) => report.undone.push(e.id),
            Err(err @ (ExecError::Ledger(_) | ExecError::Unrecorded(_))) => {
                report.error = Some(format!("{}: {err}", e.id));
            }
            Err(err) => report.refused.push((e.id, err.to_string())),
        }
    }

    /// A later install of the same tool and version that still stands.
    fn installed_since(
        &self,
        id: EntryId,
        tool: &str,
        version: &str,
    ) -> Result<Option<EntryId>, ExecError> {
        let same = |e: &Entry| {
            matches!(
                mosaic_contracts::parse(&e.args),
                Ok(ToolCall::ToolInstall { tool: t, version: v, .. }) if t == tool && v == version
            )
        };
        let later = self
            .ledger
            .list()?
            .into_iter()
            .find(|e| e.id > id && e.status == Status::Done && !e.undone && same(e));
        Ok(later.map(|e| e.id))
    }

    fn undo_entry(&self, e: &Entry, group: GroupId) -> Result<(), ExecError> {
        let refuse = |why: &str| Err(ExecError::Refused(why.to_string()));
        if e.undone {
            return refuse("already undone");
        }
        if let Some(why) = partial(e) {
            return refuse(why);
        }
        // Removing a copy is safe to repeat, however far its install got.
        let cut_short = e.status == Status::Interrupted
            && matches!(
                mosaic_contracts::parse(&e.args),
                Ok(ToolCall::ToolInstall { .. })
            );
        if e.status != Status::Done && !cut_short {
            return refuse("the action did not finish, so its result is unknown");
        }
        if !e.can_undo && !cut_short {
            return refuse(e.why_not.as_deref().unwrap_or("cannot be undone"));
        }
        let call = mosaic_contracts::parse(&e.args)
            .map_err(|err| ExecError::Refused(format!("unreadable ledger entry: {err}")))?;
        // No inverse call: the installed copy is taken away.
        if let ToolCall::ToolInstall { tool, version, .. } = &call {
            if self.broker.canonicalise(&call)? != call {
                return Err(ExecError::PathsChanged);
            }
            // The copy on disk is the later install's now.
            if let Some(later) = self.installed_since(e.id, tool, version)? {
                return refuse(&format!("{later} installed it again; undo that one"));
            }
            let Some(mise) = &self.mise else {
                return refuse("there is no installer to remove it with; is HOME set?");
            };
            mise.uninstall(tool, version)
                .map_err(ExecError::InstallFailed)?;
            return self.ledger.mark_undone(e.id).map_err(ExecError::Unrecorded);
        }
        let inverse = match call {
            ToolCall::FilesMove { from, to } => ToolCall::FilesMove { from: to, to: from },
            ToolCall::WorktreeAdd { repo, path, .. }
            | ToolCall::WorktreeAttach { repo, path, .. } => {
                ToolCall::WorktreeRemove { repo, path }
            }
            ToolCall::WorktreeRemove { .. } => return refuse("worktree removal cannot be undone"),
            ToolCall::GitSwitch {
                repo,
                path,
                branch,
                commit,
                from_branch,
                from_commit,
            } => ToolCall::GitSwitch {
                repo,
                path,
                branch: from_branch,
                commit: from_commit,
                from_branch: branch,
                from_commit: commit,
            },
            ToolCall::SetupStep { .. } => return refuse("a setup step cannot be undone"),
            ToolCall::ToolInstall { .. } => unreachable!("handled above"),
        };
        if self.broker.canonicalise(&inverse)? != inverse {
            return Err(ExecError::PathsChanged);
        }
        let id = self.ledger.begin(group, &inverse)?;
        // From here the entry is always finished, done or failed.
        let wire = inverse.to_json();
        let args = &wire["args"];
        let (key, result) = match &inverse {
            ToolCall::FilesMove { from, to } => (
                "from",
                files_move::run(from, to, Some(&e.after)).map(|mut after| {
                    let made = e.after["created"].as_u64().unwrap_or(0);
                    // `created` is stored data, so each folder is re-checked. rmdir
                    // only: a folder that gained anything stays, as do those above.
                    for dir in from.ancestors().skip(1).take(made as usize) {
                        if !self.broker.grants().may_remove_dir(dir)
                            || std::fs::remove_dir(dir).is_err()
                        {
                            break;
                        }
                    }
                    after["path"] = args["to"].clone();
                    (json!({"path": args["from"]}), after)
                }),
            ),
            ToolCall::WorktreeRemove { repo, path } => (
                "path",
                // A missing commit matches nothing, so it refuses.
                worktree::remove(repo, path, Some(e.after["commit"].as_str().unwrap_or(""))).map(
                    |commit| {
                        (
                            json!({"path": args["path"], "commit": commit}),
                            json!({"path": args["path"], "removed": true}),
                        )
                    },
                ),
            ),
            ToolCall::WorktreeAdd { .. }
            | ToolCall::WorktreeAttach { .. }
            | ToolCall::SetupStep { .. }
            | ToolCall::ToolInstall { .. } => ("path", Err(ExecError::Unsupported("redo"))),
            ToolCall::GitSwitch {
                repo,
                path,
                branch,
                commit,
                from_branch,
                from_commit,
            } => (
                "path",
                switch::run(repo, path, branch, commit, from_branch, from_commit).map(|()| {
                    (
                        json!({"path": args["path"], "branch": from_branch, "commit": from_commit}),
                        json!({"path": args["path"], "branch": branch, "commit": commit}),
                    )
                }),
            ),
        };
        let outcome = match &result {
            Ok((before, after)) => Outcome {
                status: Status::Done,
                before: before.clone(),
                after: after.clone(),
                can_undo: false,
                why_not: Some("an undo cannot itself be undone".into()),
            },
            Err(err) => Outcome {
                status: Status::Failed,
                before: json!({"path": args[key]}),
                after: Value::Null,
                can_undo: false,
                why_not: Some(err.to_string()),
            },
        };
        match result {
            Ok(_) => self
                .ledger
                .finish_undo(id, outcome, e.id)
                .map_err(ExecError::Unrecorded),
            Err(err) => {
                self.ledger.finish(id, outcome)?;
                Err(err)
            }
        }
    }
}

/// Why, if the entry is a failure that left something changed.
fn partial(e: &Entry) -> Option<&str> {
    e.why_not
        .as_deref()
        .filter(|why| e.status == Status::Failed && why.starts_with(switch::PARTIAL))
}
