//! `mosaic privacy`: the switches for AI and offline.

use crate::{with_flags, Outcome};
use mosaic_broker::settings::{path_beside, Settings};
use std::io::Write;
use std::path::Path;

#[derive(clap::Subcommand)]
pub enum PrivacyCmd {
    /// Turn AI on or off
    Ai { state: Switch },
    /// Turn offline on or off
    Offline { state: Switch },
}

#[derive(Clone, Copy, PartialEq, clap::ValueEnum)]
pub enum Switch {
    On,
    Off,
}

impl Switch {
    fn of(on: bool) -> Switch {
        if on {
            Switch::On
        } else {
            Switch::Off
        }
    }

    fn word(self) -> &'static str {
        match self {
            Switch::On => "on",
            Switch::Off => "off",
        }
    }
}

pub fn run(grants: &Path, command: Option<PrivacyCmd>, flags: &[(&str, &Path)]) -> Outcome {
    let file = path_beside(grants);
    // Loaded before any change, so a file that cannot be read is never overwritten.
    let mut settings = Settings::load(&file)?;
    let (name, verb, value, state) = match command {
        None => {
            say!("AI: {}", Switch::of(settings.ai).word());
            say!("Offline: {}", Switch::of(settings.offline).word());
            return Ok(true);
        }
        Some(PrivacyCmd::Ai { state }) => ("AI", "ai", &mut settings.ai, state),
        Some(PrivacyCmd::Offline { state }) => ("Offline", "offline", &mut settings.offline, state),
    };
    let was = Switch::of(*value);
    if was == state {
        say!("{name} is already {}.", state.word());
        return Ok(true);
    }
    *value = state == Switch::On;
    settings.save(&file)?;
    say!("{name} is {}.", state.word());
    let undo = format!("Undo with: mosaic privacy {verb} {}", was.word());
    say!("{}", with_flags(undo, flags));
    Ok(true)
}
