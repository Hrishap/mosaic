//! The two privacy switches, in `settings.toml` beside the grants file.
//!
//! No file, or a key left out, means the default. Anything else that cannot be
//! read is an error, never the default, as that would turn AI back on.

use serde::Deserialize;
use std::fs;
use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};

#[derive(Debug, thiserror::Error)]
pub enum SettingsError {
    #[error("cannot use settings file {0}, so correct it: {1}")]
    Io(PathBuf, std::io::Error),
    #[error("invalid settings file {0}, so correct it: {1}")]
    Parse(PathBuf, toml::de::Error),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Settings {
    pub ai: bool,
    pub offline: bool,
}

impl Default for Settings {
    fn default() -> Settings {
        Settings {
            ai: true,
            offline: false,
        }
    }
}

/// The settings file that goes with the grants file `grants`.
pub fn path_beside(grants: &Path) -> PathBuf {
    grants.with_file_name("settings.toml")
}

impl Settings {
    pub fn load(path: &Path) -> Result<Settings, SettingsError> {
        match fs::read_to_string(path) {
            Ok(text) => {
                toml::from_str(&text).map_err(|e| SettingsError::Parse(path.to_path_buf(), e))
            }
            // A link to nothing also reports NotFound, but there is something there.
            Err(e) if e.kind() == ErrorKind::NotFound && fs::symlink_metadata(path).is_err() => {
                Ok(Settings::default())
            }
            Err(e) => Err(SettingsError::Io(path.to_path_buf(), e)),
        }
    }

    /// Writes a new file and renames it over the old one, so a crash never
    /// leaves it empty or half written. A link at `path` stays a link.
    // shortcut: two switches run at the same moment keep only the later one;
    // lock the folder if anything but a person ever runs them.
    pub fn save(&self, path: &Path) -> Result<(), SettingsError> {
        let write = || -> std::io::Result<()> {
            let target = match fs::canonicalize(path) {
                Ok(t) => t,
                Err(e) if e.kind() == ErrorKind::NotFound => path.to_path_buf(),
                Err(e) => return Err(e),
            };
            if let Some(dir) = target.parent() {
                fs::create_dir_all(dir)?;
            }
            let new = target.with_extension(format!("toml.{}", std::process::id()));
            let written = fs::File::create(&new).and_then(|mut f| {
                write!(
                    f,
                    "# Written by `mosaic privacy`\nai = {}\noffline = {}\n",
                    self.ai, self.offline
                )?;
                f.sync_all()?;
                fs::rename(&new, &target)
            });
            if written.is_err() {
                let _ = fs::remove_file(&new);
            }
            written
        };
        write().map_err(|e| SettingsError::Io(path.to_path_buf(), e))
    }
}
