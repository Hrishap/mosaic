//! Approval tokens: one per call, bound to the call hash, single-use, 10 minutes.

use mosaic_contracts::{GroupId, ToolCall};
use sha2::{Digest, Sha256};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

pub(crate) const LIFETIME: Duration = Duration::from_secs(600);

#[derive(Debug, PartialEq, Eq, thiserror::Error)]
pub enum TokenError {
    #[error("approval was already used")]
    Reused,
    #[error("approval expired")]
    Expired,
    #[error("the call no longer matches what was approved")]
    Tampered,
}

/// Proof that a person approved exactly this call. Fields are private and the
/// constructor is `pub(crate)`, so only the broker can mint one.
///
/// Stated limit: the token id is derived from the call hash, a counter and the
/// clock, so it is not unguessable. In-process it is a type-level guard, not a
/// security boundary until the daemon exists.
///
/// ```compile_fail
/// use mosaic_broker::ApprovedCall;
/// use mosaic_contracts::ToolCall;
/// let _ = ApprovedCall { call: ToolCall::FilesMove { from: "/a".into(), to: "/b".into() } };
/// ```
///
/// ```compile_fail
/// use mosaic_broker::ApprovedCall;
/// use mosaic_contracts::{GroupId, ToolCall};
/// let c = ToolCall::FilesMove { from: "/a".into(), to: "/b".into() };
/// let _ = ApprovedCall::new(c, GroupId::new(1), std::time::SystemTime::now());
/// ```
#[derive(Debug)]
pub struct ApprovedCall {
    call: ToolCall,
    group: GroupId,
    bound_hash: String,
    id: String,
    expires: SystemTime,
}

impl ApprovedCall {
    pub(crate) fn new(call: ToolCall, group: GroupId, now: SystemTime) -> ApprovedCall {
        static COUNTER: AtomicU64 = AtomicU64::new(0);
        let bound_hash = call.hash();
        let nanos = now.duration_since(UNIX_EPOCH).map_or(0, |d| d.as_nanos());
        let mut h = Sha256::new();
        h.update(bound_hash.as_bytes());
        h.update(COUNTER.fetch_add(1, Ordering::SeqCst).to_be_bytes());
        h.update(nanos.to_be_bytes());
        let id = h.finalize().iter().map(|b| format!("{b:02x}")).collect();
        ApprovedCall {
            call,
            group,
            bound_hash,
            id,
            expires: now + LIFETIME,
        }
    }

    pub fn call(&self) -> &ToolCall {
        &self.call
    }

    pub fn group(&self) -> GroupId {
        self.group
    }

    /// Hash, then expiry; the caller marks the id used only after both pass.
    pub(crate) fn verify(&self, now: SystemTime) -> Result<&str, TokenError> {
        if self.call.hash() != self.bound_hash {
            return Err(TokenError::Tampered);
        }
        if now > self.expires {
            return Err(TokenError::Expired);
        }
        Ok(&self.id)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{grants::Grants, Broker};

    #[test]
    fn token_bound_to_call_hash() {
        let b = Broker::new(Grants::default());
        let call = ToolCall::FilesMove {
            from: "/a".into(),
            to: "/b".into(),
        };
        let mut t = ApprovedCall::new(call, GroupId::new(1), SystemTime::now());
        t.call = ToolCall::FilesMove {
            from: "/a".into(),
            to: "/evil".into(),
        };
        assert_eq!(b.consume(&t).unwrap_err(), TokenError::Tampered);
    }
}
