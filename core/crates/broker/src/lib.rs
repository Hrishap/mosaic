//! The permission broker: the only code that can mint an [`ApprovedCall`].

pub mod grants;
mod plan;
pub mod settings;
mod token;

pub use plan::{escape, needs_approval, next_group, render_prompt, Plan, PlanError, PlanItem};
pub use token::{ApprovedCall, TokenError};

use grants::Grants;
use mosaic_contracts::ToolCall;
use std::collections::HashSet;
use std::sync::Mutex;
use std::time::SystemTime;

/// Asks the person. Returns true only for an explicit yes.
pub trait Approver {
    fn approve(&mut self, prompt: &str) -> bool;
}

#[derive(Debug, PartialEq, Eq, thiserror::Error)]
#[error("the plan was declined")]
pub struct Declined;

pub struct Broker {
    grants: Grants,
    clock: Box<dyn Fn() -> SystemTime + Send + Sync>,
    used: Mutex<HashSet<String>>,
}

impl Broker {
    pub fn new(grants: Grants) -> Broker {
        Broker::with_clock(grants, SystemTime::now)
    }

    pub fn with_clock(
        grants: Grants,
        clock: impl Fn() -> SystemTime + Send + Sync + 'static,
    ) -> Broker {
        Broker {
            grants,
            clock: Box::new(clock),
            used: Mutex::new(HashSet::new()),
        }
    }

    /// For the executor, which re-checks grants right before acting.
    pub fn grants(&self) -> &Grants {
        &self.grants
    }

    /// The call as acted on: grant-checked, paths rewritten (see `plan::canonicalise`).
    /// `ApprovedCall::call()` is this form. The executor must run
    /// `canonicalise(consume(token)?)` again at execution time and refuse unless the
    /// result equals the approved call, which catches retargeted directory symlinks.
    pub fn canonicalise(&self, call: &ToolCall) -> Result<ToolCall, grants::Denied> {
        plan::canonicalise(&self.grants, call)
    }

    pub fn plan(&self, calls: Vec<ToolCall>) -> Result<Plan, PlanError> {
        plan::plan(&self.grants, calls)
    }

    /// One prompt for the whole plan, skipped only if nothing in it needs approval.
    pub fn approve(
        &self,
        plan: &Plan,
        a: &mut dyn Approver,
    ) -> Result<Vec<ApprovedCall>, Declined> {
        let ask = plan.items().iter().any(|i| needs_approval(i.class));
        if ask && !a.approve(&render_prompt(plan)) {
            return Err(Declined);
        }
        let now = (self.clock)();
        Ok(plan
            .items()
            .iter()
            .map(|i| ApprovedCall::new(i.call.clone(), plan.group(), now))
            .collect())
    }

    pub fn consume<'a>(&self, a: &'a ApprovedCall) -> Result<&'a ToolCall, TokenError> {
        let id = a.verify((self.clock)())?;
        let mut used = self.used.lock().unwrap_or_else(|e| e.into_inner());
        if !used.insert(id.to_string()) {
            return Err(TokenError::Reused);
        }
        Ok(a.call())
    }
}
