//! A report turned into the tool calls that rebuild it.

use crate::{Report, Verdict};
use mosaic_contracts::ToolCall;
use std::path::Path;

/// Every switch in report order, then every attach: a switch can free the
/// branch an attach needs.
pub fn steps(project: &Path, report: &Report) -> Vec<ToolCall> {
    let switches = report.worktrees.iter().filter_map(|w| match &w.verdict {
        Verdict::Switch {
            branch,
            commit,
            from_branch,
            from_commit,
            ..
        } => Some(ToolCall::GitSwitch {
            repo: project.into(),
            path: w.path.clone(),
            branch: branch.clone(),
            commit: commit.clone(),
            from_branch: from_branch.clone(),
            from_commit: from_commit.clone(),
        }),
        _ => None,
    });
    let attaches = report.worktrees.iter().filter_map(|w| match &w.verdict {
        Verdict::Attach { branch, commit, .. } => Some(ToolCall::WorktreeAttach {
            repo: project.into(),
            path: w.path.clone(),
            branch: branch.clone(),
            commit: commit.clone(),
        }),
        _ => None,
    });
    switches.chain(attaches).collect()
}
