//! Organise: turn a rule file into one `files.move` batch, and run a plan.

use crate::{ExecError, Executor};
use mosaic_broker::{Approver, Declined, Plan};
use mosaic_contracts::ToolCall;
use mosaic_ledger::EntryId;
use serde::Deserialize;
use std::fs;
use std::io;
use std::path::{Component, Path, PathBuf};

#[derive(Debug, thiserror::Error)]
pub enum OrganiseError {
    #[error("invalid rules: {0}")]
    Json(#[from] serde_json::Error),
    #[error("invalid rules: `to` must be a folder inside the organised one, not {0:?}")]
    Destination(PathBuf),
    #[error("invalid rules: an extension is written without dots, not {0:?}")]
    Extension(String),
    #[error("{0}: {1}")]
    Io(PathBuf, io::Error),
}

/// `{"rules":[{"ext":["pdf"],"to":"Documents/Finance"}]}`. The first match wins.
/// Fields are private so every value has passed [`Rules::parse`].
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Rules {
    rules: Vec<Rule>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Rule {
    ext: Vec<String>,
    to: PathBuf,
}

impl Rules {
    pub fn parse(json: &[u8]) -> Result<Rules, OrganiseError> {
        let r: Rules = serde_json::from_slice(json)?;
        for rule in &r.rules {
            let mut parts = rule.to.components().peekable();
            if parts.peek().is_none() || !parts.all(|c| matches!(c, Component::Normal(_))) {
                return Err(OrganiseError::Destination(rule.to.clone()));
            }
            if let Some(e) = rule.ext.iter().find(|e| e.is_empty() || e.contains('.')) {
                return Err(OrganiseError::Extension(e.clone()));
            }
        }
        Ok(r)
    }
}

/// Moves for the matching regular files directly in `dir`, sorted by name.
/// Directories and symlinks are skipped. Reads only; changes nothing.
pub fn organise_plan(dir: &Path, rules: &Rules) -> Result<Vec<ToolCall>, OrganiseError> {
    let err = |e| OrganiseError::Io(dir.to_path_buf(), e);
    let mut names = Vec::new();
    for entry in fs::read_dir(dir).map_err(err)? {
        let entry = entry.map_err(err)?;
        if entry.file_type().map_err(err)?.is_file() {
            names.push(entry.file_name());
        }
    }
    names.sort();
    Ok(names
        .iter()
        .filter_map(|name| {
            let ext = Path::new(name).extension()?;
            let rule = rules
                .rules
                .iter()
                .find(|r| r.ext.iter().any(|e| ext.eq_ignore_ascii_case(e)))?;
            Some(ToolCall::FilesMove {
                from: dir.join(name),
                to: dir.join(&rule.to).join(name),
            })
        })
        .collect())
}

/// What a batch did. `done` entries are undoable with the plan's group id.
#[derive(Debug)]
pub struct PlanReport {
    pub done: Vec<EntryId>,
    /// Index of the step that failed and why; later steps were not run.
    pub failed: Option<(usize, ExecError)>,
}

impl Executor {
    /// Ask once for the whole plan, then run it in order, stopping at the first failure.
    pub fn run_plan(&self, plan: &Plan, a: &mut dyn Approver) -> Result<PlanReport, Declined> {
        self.run_plan_with(plan, a, &mut |_| {}, &mut |_| {})
    }

    /// [`Executor::run_plan`], telling `starting` each step's index before it
    /// runs and passing its output to `out`.
    pub fn run_plan_with(
        &self,
        plan: &Plan,
        a: &mut dyn Approver,
        out: &mut dyn FnMut(&[u8]),
        starting: &mut dyn FnMut(usize),
    ) -> Result<PlanReport, Declined> {
        let mut report = PlanReport {
            done: Vec::new(),
            failed: None,
        };
        let approved = self.broker().approve(plan, a)?;
        // Tokens expire: use them all now, so a long step cannot expire the next.
        let mut calls = Vec::new();
        for (i, a) in approved.iter().enumerate() {
            match self.broker().consume(a) {
                Ok(call) => calls.push((call, a.group())),
                Err(e) => {
                    report.failed = Some((i, e.into()));
                    return Ok(report);
                }
            }
        }
        for (i, (call, group)) in calls.into_iter().enumerate() {
            starting(i);
            match self.execute(call, group, out) {
                Ok(id) => report.done.push(id),
                Err(e) => {
                    report.failed = Some((i, e));
                    break;
                }
            }
        }
        Ok(report)
    }
}
