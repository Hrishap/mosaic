//! What may be read. Paths come from a model, so they are untrusted: a read
//! tool gets only the canonical path [`Scope::resolve`] returns.

use crate::files;
use mosaic_broker::escape;
use mosaic_broker::grants::{Denied, Grants};
use mosaic_contracts::Class;
use mosaic_executor::git;
use mosaic_executor::inspect::{links_into, records};
use std::ffi::{OsStr, OsString};
use std::fs;
use std::io::{self, ErrorKind};
use std::os::unix::ffi::OsStrExt;
use std::os::unix::fs::MetadataExt;
use std::path::{Component, Path, PathBuf};

pub struct Scope {
    dir: PathBuf,
    is_repo: bool,
    worktrees: Vec<PathBuf>,
    grants: Grants,
    db: PathBuf,
    excluded: Vec<PathBuf>,
}

/// Why a path may not be read.
#[derive(Debug, thiserror::Error)]
pub enum Refusal {
    #[error("this file is excluded and is never read")]
    Excluded,
    #[error("outside the folders that may be read")]
    Outside,
    #[error("cannot be read: {0}")]
    Missing(String),
    /// Why an action is not proposed.
    #[error("cannot be done: {0}")]
    Action(String),
}

#[derive(Debug, thiserror::Error)]
pub enum ScopeError {
    #[error(transparent)]
    Denied(#[from] Denied),
    #[error("this folder is excluded and is never read: {0}")]
    Excluded(PathBuf),
    #[error("cannot use folder {0}: {1}")]
    Io(PathBuf, io::Error),
}

impl Scope {
    pub fn new(grants: Grants, dir: &Path, db: &Path) -> Result<Scope, ScopeError> {
        let io = |e| ScopeError::Io(dir.to_path_buf(), e);
        let canon = dir.canonicalize().map_err(io)?;
        let canon = grants.check(Class::Read, &canon)?;
        if !canon.is_dir() {
            return Err(io(ErrorKind::NotADirectory.into()));
        }
        if excluded_root(&canon) {
            return Err(ScopeError::Excluded(canon));
        }
        let is_repo = plain_repo(&canon);
        // The main worktree is `dir` itself and does not pass `links_into`.
        let worktrees = if is_repo {
            records(&canon)
                .unwrap_or_default()
                .into_iter()
                .map(|r| r.path)
                .filter(|p| {
                    p.canonicalize().is_ok_and(|c| &c == p)
                        && links_into(p, &canon)
                        && !excluded_root(p)
                        && grants.check(Class::Read, p).is_ok_and(|c| &c == p)
                })
                .collect()
        } else {
            Vec::new()
        };
        Ok(Scope {
            dir: canon,
            is_repo,
            worktrees,
            grants,
            db: db.to_path_buf(),
            excluded: Vec::new(),
        })
    }

    /// Also hides each of `paths`, and everything below it. They are matched by
    /// name, so give them absolute and canonical.
    pub fn exclude(&mut self, paths: Vec<PathBuf>) {
        self.excluded.extend(paths);
    }

    /// Whether the user excluded `path`, an absolute path with no links in it
    /// except perhaps its last name.
    pub(crate) fn hides(&self, path: &Path) -> bool {
        self.excluded.iter().any(|e| path.starts_with(e))
    }

    /// The path of an env file at the top of `dir` whose key names may be
    /// listed. [`Scope::resolve`] still refuses it.
    pub(crate) fn env_file(&self, name: &'static str) -> Option<PathBuf> {
        if ![".env", ".env.example", ".env.sample", ".env.template"].contains(&name) {
            return None;
        }
        let path = self.dir.join(name);
        self.plain_file(&path).then_some(path)
    }

    /// `.env` and every `.env.*` at the top of `dir`, whose values are hidden
    /// from the model. An error if one of them may not be read.
    pub(crate) fn env_files(&self) -> Result<Vec<PathBuf>, String> {
        let entries = files::entries(&self.dir).map_err(|_| {
            "the project folder could not be listed, so secrets could not be hidden"
        })?;
        let mut found = Vec::new();
        for (name, is_dir) in entries {
            let lower = name.as_bytes().to_ascii_lowercase();
            // A folder named `.env` is a Python virtual environment.
            if is_dir || !(lower == b".env" || lower.starts_with(b".env.")) {
                continue;
            }
            let path = self.dir.join(&name);
            if !self.plain_file(&path) {
                return Err(unread_env(&path));
            }
            found.push(path);
        }
        Ok(found)
    }

    /// A file with one name, not excluded and granted.
    fn plain_file(&self, path: &Path) -> bool {
        let plain = fs::symlink_metadata(path).is_ok_and(|m| m.is_file() && m.nlink() == 1);
        let granted = || {
            self.grants
                .check(Class::Read, path)
                .is_ok_and(|c| c == path)
        };
        plain && !self.hides(path) && granted()
    }

    pub fn dir(&self) -> &Path {
        &self.dir
    }

    pub fn is_repo(&self) -> bool {
        self.is_repo
    }

    /// The linked worktrees that may be read.
    pub(crate) fn worktrees(&self) -> &[PathBuf] {
        &self.worktrees
    }

    pub fn grants(&self) -> &Grants {
        &self.grants
    }

    pub fn db(&self) -> &Path {
        &self.db
    }

    /// The canonical path of `path` (relative to `dir`, or absolute) if it may
    /// be read. A check is not a lock: open the result without following links.
    pub fn resolve(&self, path: impl AsRef<Path>) -> Result<PathBuf, Refusal> {
        let full = self.dir.join(path);
        let at = self.walk(&full)?;
        // A NUL byte fails here, as an error.
        let canon = match full.canonicalize() {
            Ok(c) if c == at => c,
            // Only a path that plainly stays inside may say what is wrong with it:
            // anything else would tell what exists outside.
            Err(e)
                if self.inside(&full)
                    && self.inside(&at)
                    && !full.components().any(|c| c == Component::ParentDir) =>
            {
                return Err(Refusal::Missing(e.to_string()))
            }
            _ => return Err(Refusal::Outside),
        };
        if !self.inside(&canon) {
            return Err(Refusal::Outside);
        }
        // Every root that holds it: a worktree inside `dir` hides nothing above it.
        let in_venv = self.roots().any(|root| {
            canon
                .ancestors()
                .take_while(|a| a.starts_with(root))
                .any(holds_venv)
        });
        if in_venv {
            return Err(Refusal::Excluded);
        }
        let canon = self
            .grants
            .check(Class::Read, &canon)
            .map_err(|e| match e {
                Denied::Protected(_) | Denied::ProtectedUnresolvable(_) => Refusal::Excluded,
                Denied::OutsideGrants(_) => Refusal::Outside,
                e => Refusal::Missing(e.to_string()),
            })?;
        let meta = fs::symlink_metadata(&canon).map_err(|e| Refusal::Missing(e.to_string()))?;
        // Another name of a hard-linked file may be an excluded one.
        if meta.is_file() && meta.nlink() > 1 {
            return Err(Refusal::Excluded);
        }
        Ok(canon)
    }

    fn roots(&self) -> impl Iterator<Item = &PathBuf> {
        std::iter::once(&self.dir).chain(&self.worktrees)
    }

    fn inside(&self, path: &Path) -> bool {
        self.roots().any(|root| path.starts_with(root))
    }

    /// Follows `full` one name at a time, link targets included, and refuses an
    /// excluded name below a root at any hop: canonicalising alone forgets the
    /// names of the links it went through. Returns where the path leads, with
    /// names that do not exist kept.
    fn walk(&self, full: &Path) -> Result<PathBuf, Refusal> {
        let parts = |p: &Path| -> Vec<OsString> {
            p.components()
                .rev()
                .map(|c| c.as_os_str().to_owned())
                .collect()
        };
        let (mut todo, mut at, mut links) = (parts(full), PathBuf::new(), 0);
        while let Some(part) = todo.pop() {
            if part == "." {
                continue;
            }
            if part == ".." {
                at.pop();
                continue;
            }
            if self.inside(&at) && excluded_name(&part) {
                return Err(Refusal::Excluded);
            }
            let next = at.join(part); // "/" replaces, so an absolute target restarts.
            if self.hides(&next) {
                return Err(Refusal::Excluded);
            }
            match fs::read_link(&next) {
                // The kernel stops at 40 links too, so canonicalising then fails.
                Ok(target) if links < 40 => {
                    links += 1;
                    todo.extend(parts(&target));
                }
                _ => at = next,
            }
        }
        Ok(at)
    }
}

/// Why the model is not asked: the name, never anything from inside the file.
pub(crate) fn unread_env(path: &Path) -> String {
    let name = path.file_name().unwrap_or_default();
    let name = escape(name.as_bytes());
    format!("{name} could not be read in full, so secrets could not be hidden")
}

/// Whether any component of a relative path is excluded by name.
pub fn excluded(rel: &Path) -> bool {
    rel.components().any(|c| match c {
        Component::Normal(name) => excluded_name(name),
        _ => false,
    })
}

fn excluded_name(name: &OsStr) -> bool {
    let name = name.as_bytes().to_ascii_lowercase();
    matches!(
        name.as_slice(),
        b".env" | b".envrc" | b".ssh" | b".gnupg" | b".aws" | b".netrc" | b"node_modules" | b".git"
    ) || is_venv_name(&name)
        || name.starts_with(b".env.")
        || name.starts_with(b"id_")
        || [&b".pem"[..], b".key", b".kdbx"]
            .iter()
            .any(|end| name.ends_with(end))
}

fn is_venv_name(lowercase: &[u8]) -> bool {
    matches!(lowercase, b".venv" | b"venv")
}

pub(crate) fn holds_venv(folder: &Path) -> bool {
    fs::symlink_metadata(folder.join("pyvenv.cfg")).is_ok()
}

/// Whether a canonical folder may not be a root. A folder above it that is only
/// named like a virtual environment is fine; one that is one is not.
pub(crate) fn excluded_root(root: &Path) -> bool {
    let above = root.parent().is_some_and(|p| {
        p.components().any(|c| match c {
            Component::Normal(n) => {
                excluded_name(n) && !is_venv_name(&n.as_bytes().to_ascii_lowercase())
            }
            _ => false,
        })
    });
    above || root.file_name().is_some_and(excluded_name) || root.ancestors().any(holds_venv)
}

/// Whether `dir`, canonical, is the top of a repository that keeps its own `.git`.
fn plain_repo(dir: &Path) -> bool {
    let dot_git = dir.join(".git");
    // Checked before git runs: a link or file would answer for another repository.
    if !fs::symlink_metadata(&dot_git).is_ok_and(|m| m.is_dir()) {
        return false;
    }
    // Objects kept elsewhere would let git show another repository's files.
    let objects = dot_git.join("objects");
    let own = fs::symlink_metadata(&objects).is_ok_and(|m| m.is_dir());
    let alternates = fs::symlink_metadata(objects.join("info/alternates"));
    if !own || !alternates.is_err_and(|e| e.kind() == ErrorKind::NotFound) {
        return false;
    }
    let names = |what: &str, want: &Path| {
        let args = ["rev-parse", "--path-format=absolute", what].map(OsStr::new);
        git::run(dir, &args).is_ok_and(|out| {
            let out = out.strip_suffix(b"\n").unwrap_or(&out);
            Path::new(OsStr::from_bytes(out))
                .canonicalize()
                .is_ok_and(|p| p == want)
        })
    };
    names("--show-toplevel", dir) && names("--git-common-dir", &dot_git)
}
