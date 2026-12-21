//! Plans: grant-checked, conflict-free batches, and the prompt shown for approval.

use crate::grants::{Denied, Grants};
use mosaic_contracts::{Class, GroupId, ToolCall};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Debug, thiserror::Error)]
pub enum PlanError {
    #[error("nothing to plan")]
    Empty,
    #[error("call {0} is not allowed: {1}")]
    Denied(usize, Denied),
    #[error("the same source is moved twice: {0}")]
    SameSource(PathBuf),
    #[error("two moves share the destination {0}")]
    CollidingDestinations(PathBuf),
    #[error("moves are chained through {0}")]
    Chain(PathBuf),
    #[error("source and destination are the same file: {0}")]
    SelfMove(PathBuf),
    #[error("destination {0} is inside its own source")]
    DestInsideSource(PathBuf),
}

#[derive(Debug)]
pub struct PlanItem {
    pub call: ToolCall,
    pub class: Class,
    pub reversible: bool,
    pub needs_approval: bool,
    /// Canonical paths from the grant check, labelled for display.
    pub paths: Vec<(&'static str, PathBuf)>,
}

/// A validated batch. Fields are private so a plan cannot be forged outside this crate.
#[derive(Debug)]
pub struct Plan {
    group: GroupId,
    items: Vec<PlanItem>,
}

impl Plan {
    pub fn group(&self) -> GroupId {
        self.group
    }
    pub fn items(&self) -> &[PlanItem] {
        &self.items
    }
}

pub fn needs_approval(class: Class) -> bool {
    !matches!(class, Class::Read | Class::Open)
}

/// Group ids are nanoseconds since the epoch, forced strictly increasing within the
/// process, so they stay unique across restarts as well as within one run.
fn next_group() -> GroupId {
    static LAST: AtomicU64 = AtomicU64::new(0);
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos() as u64);
    let prev = LAST
        .try_update(Ordering::SeqCst, Ordering::SeqCst, |l| Some(now.max(l + 1)))
        .expect("closure always returns Some");
    GroupId::new(now.max(prev + 1))
}

pub(crate) fn plan(grants: &Grants, calls: Vec<ToolCall>) -> Result<Plan, PlanError> {
    if calls.is_empty() {
        return Err(PlanError::Empty);
    }
    let mut items = Vec::new();
    for (i, call) in calls.into_iter().enumerate() {
        let class = call.class();
        let check = |p: &PathBuf| grants.check(class, p).map_err(|d| PlanError::Denied(i, d));
        let paths = match &call {
            ToolCall::FilesMove { from, to } => vec![("from", check(from)?), ("to", check(to)?)],
            ToolCall::WorktreeAdd { repo, path, .. } | ToolCall::WorktreeRemove { repo, path } => {
                vec![("repo", check(repo)?), ("path", check(path)?)]
            }
        };
        items.push(PlanItem {
            reversible: call.reversible(),
            needs_approval: needs_approval(class),
            class,
            call,
            paths,
        });
    }
    conflicts(&items)?;
    Ok(Plan {
        group: next_group(),
        items,
    })
}

fn conflicts(items: &[PlanItem]) -> Result<(), PlanError> {
    let moves: Vec<(&PathBuf, &PathBuf)> = items
        .iter()
        .filter(|i| matches!(i.call, ToolCall::FilesMove { .. }))
        .map(|i| (&i.paths[0].1, &i.paths[1].1))
        .collect();
    for (a, (from, to)) in moves.iter().enumerate() {
        if from == to {
            return Err(PlanError::SelfMove((*from).clone()));
        }
        if to.starts_with(from) {
            return Err(PlanError::DestInsideSource((*to).clone()));
        }
        for (other_from, other_to) in &moves[a + 1..] {
            if from == other_from {
                return Err(PlanError::SameSource((*from).clone()));
            }
            if to == other_to {
                return Err(PlanError::CollidingDestinations((*to).clone()));
            }
            if to == other_from {
                return Err(PlanError::Chain((*to).clone()));
            }
            if from == other_to {
                return Err(PlanError::Chain((*from).clone()));
            }
        }
    }
    Ok(())
}

/// Escape anything that could spoof prompt lines or terminal sequences.
fn esc(bytes: &[u8]) -> String {
    let mut out = String::new();
    for chunk in bytes.utf8_chunks() {
        for c in chunk.valid().chars() {
            let spoof = c.is_control()
                || matches!(c, '\u{200b}'..='\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2066}'..='\u{2069}');
            match (spoof, c as u32) {
                (false, _) => out.push(c),
                (true, n) if n <= 0xff => out.push_str(&format!("\\x{n:02x}")),
                (true, n) => out.push_str(&format!("\\u{{{n:x}}}")),
            }
        }
        for b in chunk.invalid() {
            out.push_str(&format!("\\x{b:02x}"));
        }
    }
    out
}

pub fn render_prompt(plan: &Plan) -> String {
    use std::os::unix::ffi::OsStrExt;
    let mut s = format!(
        "Approve these {} change(s)? (group {})\n",
        plan.items.len(),
        plan.group.get()
    );
    for (n, it) in plan.items.iter().enumerate() {
        s.push_str(&format!(
            "{}. {} [{:?}]\n",
            n + 1,
            it.call.tool_name(),
            it.class
        ));
        for (label, p) in &it.paths {
            s.push_str(&format!("   {label}: {}\n", esc(p.as_os_str().as_bytes())));
        }
        if let ToolCall::WorktreeAdd { branch, .. } = &it.call {
            s.push_str(&format!("   branch: {}\n", esc(branch.as_bytes())));
        }
        if !it.reversible {
            s.push_str("   WARNING: this cannot be undone.\n");
        }
    }
    s
}
