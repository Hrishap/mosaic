//! Plans: grant-checked, conflict-free batches, and the prompt shown for approval.

use crate::grants::{Denied, Grants};
use mosaic_contracts::{mise_download, Class, GroupId, ToolCall, MISE_VERSION, TOOL_LIMIT};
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
    #[error("two moves share or nest the destination {0}")]
    CollidingDestinations(PathBuf),
    #[error("moves are chained through {0}")]
    Chain(PathBuf),
    #[error("source and destination are the same file: {0}")]
    SelfMove(PathBuf),
    #[error("destination {0} is inside its own source")]
    DestInsideSource(PathBuf),
    #[error("call {0} needs the network, and offline is on")]
    Offline(usize),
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
pub fn next_group() -> GroupId {
    static LAST: AtomicU64 = AtomicU64::new(0);
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos() as u64);
    let prev = LAST
        .try_update(Ordering::SeqCst, Ordering::SeqCst, |l| Some(now.max(l + 1)))
        .expect("closure always returns Some");
    GroupId::new(now.max(prev + 1))
}

/// Grant-check a call and rewrite its paths to the ones acted on: the repo is
/// fully canonical; every other path is canonical parent + raw final name (no
/// follow, as rename(2)), so a final symlink is the link itself.
pub(crate) fn canonicalise(grants: &Grants, call: &ToolCall) -> Result<ToolCall, Denied> {
    let class = call.class();
    let leaf = |p: &PathBuf| grants.check_nofollow(class, p);
    // git follows a final symlink and writes through it, so refuse one outright.
    // Test the rewritten path: a trailing "/" or "/." makes the OS follow the link.
    let wt = |p: &PathBuf| {
        let c = leaf(p)?;
        match std::fs::symlink_metadata(&c) {
            Ok(m) if m.file_type().is_symlink() => Err(Denied::Symlink(p.clone())),
            // Git rewrites the tracked files in it, MOSAIC's own included.
            _ if grants.holds_protected(&c) => Err(Denied::Protected(c)),
            _ => Ok(c),
        }
    };
    // A call that goes outside is class External, but it writes for the project too.
    let project = |dir: &PathBuf, network: bool| {
        let dir = grants.check(Class::Modify, dir)?;
        if network {
            grants.check(Class::External, &dir)?;
        }
        if !dir.is_dir() {
            return Err(Denied::NotAFolder(dir));
        }
        if grants.holds_protected(&dir) {
            return Err(Denied::Protected(dir));
        }
        Ok(dir)
    };
    Ok(match call {
        ToolCall::FilesMove { from, to } => ToolCall::FilesMove {
            from: leaf(from)?,
            to: grants.check_new(class, to)?,
        },
        ToolCall::WorktreeAdd { repo, path, branch } => ToolCall::WorktreeAdd {
            repo: grants.check(class, repo)?,
            path: wt(path)?,
            branch: branch.clone(),
        },
        ToolCall::WorktreeRemove { repo, path } => ToolCall::WorktreeRemove {
            repo: grants.check(class, repo)?,
            path: wt(path)?,
        },
        ToolCall::WorktreeAttach {
            repo,
            path,
            branch,
            commit,
        } => ToolCall::WorktreeAttach {
            repo: grants.check(class, repo)?,
            path: wt(path)?,
            branch: branch.clone(),
            commit: commit.clone(),
        },
        ToolCall::GitSwitch {
            repo,
            path,
            branch,
            commit,
            from_branch,
            from_commit,
        } => ToolCall::GitSwitch {
            repo: grants.check(class, repo)?,
            path: wt(path)?,
            branch: branch.clone(),
            commit: commit.clone(),
            from_branch: from_branch.clone(),
            from_commit: from_commit.clone(),
        },
        ToolCall::SetupStep { dir, argv, network } => ToolCall::SetupStep {
            dir: project(dir, *network)?,
            argv: argv.clone(),
            network: *network,
        },
        ToolCall::ToolInstall { dir, tool, version } => ToolCall::ToolInstall {
            dir: project(dir, true)?,
            tool: tool.clone(),
            version: version.clone(),
        },
    })
}

pub(crate) fn plan(grants: &Grants, calls: Vec<ToolCall>) -> Result<Plan, PlanError> {
    if calls.is_empty() {
        return Err(PlanError::Empty);
    }
    let mut items = Vec::new();
    for (i, call) in calls.into_iter().enumerate() {
        let class = call.class();
        if grants.offline() && class == Class::External {
            return Err(PlanError::Offline(i));
        }
        // The approved call, the prompt and the conflict checks all use these paths.
        let call = canonicalise(grants, &call).map_err(|d| PlanError::Denied(i, d))?;
        let paths = match &call {
            ToolCall::FilesMove { from, to } => {
                let mut v = vec![("from", from.clone()), ("to", to.clone())];
                // The approval must say that the move also makes folders.
                let missing: Vec<_> = to.ancestors().skip(1).take_while(|d| !d.exists()).collect();
                v.extend(
                    missing
                        .iter()
                        .rev()
                        .map(|d| ("creates folder", d.to_path_buf())),
                );
                v
            }
            ToolCall::WorktreeAdd { repo, path, .. }
            | ToolCall::WorktreeRemove { repo, path }
            | ToolCall::WorktreeAttach { repo, path, .. }
            | ToolCall::GitSwitch { repo, path, .. } => {
                vec![("repo", repo.clone()), ("path", path.clone())]
            }
            ToolCall::SetupStep { dir, .. } | ToolCall::ToolInstall { dir, .. } => {
                vec![("folder", dir.clone())]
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
            if to.starts_with(other_to) || other_to.starts_with(to) {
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
/// For anything untrusted that is shown to the person.
pub fn escape(bytes: &[u8]) -> String {
    let mut out = String::new();
    for chunk in bytes.utf8_chunks() {
        for c in chunk.valid().chars() {
            let spoof = c.is_control()
                || matches!(c, '\u{061c}' | '\u{200b}'..='\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2066}'..='\u{2069}');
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
            s.push_str(&format!(
                "   {label}: {}\n",
                escape(p.as_os_str().as_bytes())
            ));
        }
        if let ToolCall::WorktreeAdd { branch, .. } = &it.call {
            s.push_str(&format!("   branch: {}\n", escape(branch.as_bytes())));
        }
        if let ToolCall::WorktreeAttach { branch, commit, .. } = &it.call {
            s.push_str(&format!(
                "   branch: {} at {}\n   git's leftover record of this folder, if any, is cleared first\n",
                escape(branch.as_bytes()),
                escape(commit.as_bytes())
            ));
        }
        if let ToolCall::GitSwitch {
            branch,
            commit,
            from_branch,
            from_commit,
            ..
        } = &it.call
        {
            for (label, b, c) in [("from", from_branch, from_commit), ("to", branch, commit)] {
                s.push_str(&format!(
                    "   {label}: {} at {}\n",
                    escape(b.as_bytes()),
                    escape(c.as_bytes())
                ));
            }
        }
        if let ToolCall::SetupStep { argv, network, .. } = &it.call {
            let run: Vec<String> = argv.iter().map(|a| escape(a.as_bytes())).collect();
            s.push_str(&format!(
                "   run: {}\n   network: {}\n",
                run.join(" "),
                if *network { "yes" } else { "no" }
            ));
        }
        if let ToolCall::ToolInstall { tool, version, .. } = &it.call {
            s.push_str(&format!(
                "   install: {} {}\n",
                escape(tool.as_bytes()),
                escape(version.as_bytes())
            ));
            match mise_download().filter(|_| tool == "mise" && version == MISE_VERSION) {
                Some((url, size)) => s.push_str(&format!(
                    "   from: {url}\n   size: {} MB\n",
                    (size + 500_000) / 1_000_000
                )),
                None => s.push_str(&format!(
                    "   limit: {} GB\n   The size and address are not known yet.\n",
                    TOOL_LIMIT / 1_000_000_000
                )),
            }
        }
        if !it.reversible {
            s.push_str("   WARNING: this cannot be undone.\n");
        }
    }
    s
}
