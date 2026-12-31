//! Prints why a step of `setup --run` failed, after the output it left.

use crate::setup::{find, MANAGERS, MARK};
use mosaic_broker::escape;
use mosaic_model::Model;
use mosaic_planner::explain::{ask_why, known, plain, KEEP};
use mosaic_planner::scope::Scope;
use std::collections::VecDeque;
use std::io::Write;
use std::path::PathBuf;

/// Characters of the output line that is quoted.
const QUOTED: usize = 200;

/// The step or install that failed.
pub(crate) struct Failure {
    /// None for a tool install.
    pub argv: Option<Vec<&'static str>>,
    pub network: bool,
    pub status: String,
    pub output: Vec<u8>,
}

/// Keeps in `tail` exactly the last [`KEEP`] bytes of all it was given:
/// [`ask_why`] reads a full length as a start that may be half a secret.
pub(crate) fn keep(tail: &mut VecDeque<u8>, bytes: &[u8]) {
    let bytes = &bytes[bytes.len().saturating_sub(KEEP)..];
    tail.drain(..(tail.len() + bytes.len()).saturating_sub(KEEP));
    tail.extend(bytes);
}

/// One space for each run of white space, so that padding cannot wrap text onto
/// a line of its own.
fn flat(line: &str) -> String {
    line.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// A known cause, or else for a step the model's guess. `dirs` is where a
/// package manager is looked for.
/// `model` is None with AI off.
pub(crate) fn explain(
    failure: &Failure,
    model: Option<&mut dyn Model>,
    scope: &Scope,
    dirs: &[PathBuf],
) {
    let shown = |text: &str| escape(text.as_bytes());
    let output = plain(&failure.output);
    if let Some(cause) = known(&output, failure.network, &failure.status) {
        say!("Why");
        say!("  {}", shown(&cause.text));
        let line: String = flat(&cause.line).chars().take(QUOTED).collect();
        say!("  From: {}", shown(&line));
        let install = cause.packages.and_then(|packages| {
            MANAGERS
                .iter()
                .zip(packages)
                // Run by the person, outside the sandbox.
                .find(|((tool, _), _)| find(tool, dirs, scope.dir(), None).is_some())
        });
        if let Some(((_, words), packages)) = install {
            say!("  You could run: sudo {words} {packages}");
        }
        return;
    }
    let Some(argv) = &failure.argv else {
        return;
    };
    let Some(model) = model else {
        say!("No known cause was found, and AI is off.");
        return;
    };
    say!("Asking the local model why this step failed");
    match ask_why(model, scope, argv, failure.network, &failure.output) {
        Ok(answer) => {
            say!("Why ({MARK})");
            for line in answer.lines().map(flat).filter(|line| !line.is_empty()) {
                say!("  | {}", shown(&line));
            }
        }
        Err(why) => say!(
            "No known cause was found, and the local model was not used ({}).",
            shown(&why)
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exactly_the_last_bytes_are_kept() {
        let all: Vec<u8> = (0..3 * KEEP + 7).map(|i| (i % 251) as u8).collect();
        for size in [1, 8192, KEEP, KEEP + 3, all.len()] {
            let mut tail = VecDeque::new();
            all.chunks(size).for_each(|chunk| keep(&mut tail, chunk));
            assert!(tail.iter().eq(&all[all.len() - KEEP..]), "{size}");
        }
        let mut tail = VecDeque::new();
        keep(&mut tail, b"short");
        assert_eq!(Vec::from(tail), b"short");
    }
}
