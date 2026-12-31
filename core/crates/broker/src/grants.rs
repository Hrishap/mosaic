//! Path grants: which directories each tool class may touch.
//!
//! Grants file (TOML), absolute roots only, lowercase class names:
//! ```toml
//! [grants]
//! read = ["/home/u/Downloads"]
//! modify = ["/home/u/Downloads", "/home/u/Documents"]
//! ```
//! A missing file means empty grants (everything denied). A malformed file,
//! an unknown key or a relative root is a load error, never a silent empty grant.

use mosaic_contracts::Class;
use serde::Deserialize;
use std::ffi::OsString;
use std::io::ErrorKind;
use std::os::unix::ffi::OsStrExt;
use std::path::{Path, PathBuf};

#[derive(Debug, thiserror::Error)]
pub enum LoadError {
    #[error("cannot read grants file {0}: {1}")]
    Io(PathBuf, std::io::Error),
    #[error("invalid grants file {0}: {1}")]
    Parse(PathBuf, toml::de::Error),
    #[error("grant root must be an absolute path: {0}")]
    RelativeRoot(PathBuf),
}

#[derive(Debug, thiserror::Error)]
pub enum Denied {
    #[error("path is empty")]
    Empty,
    #[error("path is not absolute: {0}")]
    NotAbsolute(PathBuf),
    #[error("path contains a NUL byte")]
    ContainsNul,
    #[error("path has no usable file name: {0}")]
    NoFileName(PathBuf),
    #[error("parent directory is missing or unusable: {0}")]
    NoParent(PathBuf),
    #[error("path is outside every grant for this class: {0}")]
    OutsideGrants(PathBuf),
    #[error("path is protected and can never be a tool target: {0}")]
    Protected(PathBuf),
    #[error("cannot resolve path {0}: {1}")]
    Io(PathBuf, std::io::Error),
    #[error("path is a symlink, which this tool will not follow: {0}")]
    Symlink(PathBuf),
    #[error("not a folder: {0}")]
    NotAFolder(PathBuf),
    #[error("a protected path cannot be resolved, so nothing can be allowed: {0}")]
    ProtectedUnresolvable(PathBuf),
}

#[derive(Clone, Deserialize, Default)]
#[serde(deny_unknown_fields)]
struct Roots {
    #[serde(default)]
    read: Vec<PathBuf>,
    #[serde(default)]
    open: Vec<PathBuf>,
    #[serde(default)]
    modify: Vec<PathBuf>,
    #[serde(default)]
    destructive: Vec<PathBuf>,
    #[serde(default)]
    external: Vec<PathBuf>,
    #[serde(default)]
    privileged: Vec<PathBuf>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct File {
    #[serde(default)]
    grants: Roots,
}

#[derive(Clone, Default)]
pub struct Grants {
    roots: Roots,
    /// The flag: a missing parent folder is expected and denies nothing else.
    protected: Vec<(PathBuf, bool)>,
    offline: bool,
}

impl Grants {
    pub fn load(path: &Path) -> Result<Grants, LoadError> {
        let text = match std::fs::read_to_string(path) {
            Ok(t) => t,
            Err(e) if e.kind() == ErrorKind::NotFound => return Ok(Grants::own_file(path)),
            Err(e) => return Err(LoadError::Io(path.to_path_buf(), e)),
        };
        let file: File =
            toml::from_str(&text).map_err(|e| LoadError::Parse(path.to_path_buf(), e))?;
        let r = &file.grants;
        for root in [
            &r.read,
            &r.open,
            &r.modify,
            &r.destructive,
            &r.external,
            &r.privileged,
        ]
        .into_iter()
        .flatten()
        {
            if !root.is_absolute() {
                return Err(LoadError::RelativeRoot(root.clone()));
            }
        }
        let mut g = Grants::own_file(path);
        g.roots = file.grants;
        Ok(g)
    }

    /// Empty grants that protect their own file (canonical if it exists).
    fn own_file(path: &Path) -> Grants {
        // Kept as given (made absolute), not canonicalised: check() derives both the
        // followed and the link-name form, so a symlinked config stays protected.
        let own = std::path::absolute(path).unwrap_or_else(|_| path.to_path_buf());
        Grants {
            roots: Roots::default(),
            protected: vec![(own, false)],
            offline: false,
        }
    }

    /// Offline, [`Broker::plan`](crate::Broker::plan) refuses every call that
    /// needs the network. What is granted does not change.
    pub fn set_offline(&mut self, on: bool) {
        self.offline = on;
    }

    pub(crate) fn offline(&self) -> bool {
        self.offline
    }

    /// Mark a file that can never be a tool target, as source or destination,
    /// even inside a grant. Callers must register the ledger database and the
    /// grants file here before building the broker.
    pub fn protect(&mut self, p: PathBuf) {
        self.protected.push((p, false));
    }

    /// Like [`protect`](Self::protect) for a file whose folders may not exist
    /// yet, such as a default location that is not in use.
    pub fn protect_absent_ok(&mut self, p: PathBuf) {
        self.protected.push((p, true));
    }

    /// Returns the canonical path if `class` may touch `p`. For a destination
    /// that does not exist yet, the parent is canonicalised and the file name
    /// appended. Call again right before acting: a check is not a lock.
    pub fn check(&self, class: Class, p: &Path) -> Result<PathBuf, Denied> {
        self.check_with(class, p, resolve)
    }

    /// Like [`check`](Self::check) but does not follow a symlink in the final
    /// component: returns canonical parent + raw file name, which is what
    /// rename(2) acts on. A link is judged by where the link itself lives.
    pub fn check_nofollow(&self, class: Class, p: &Path) -> Result<PathBuf, Denied> {
        self.check_with(class, p, resolve_leaf)
    }

    /// Like [`check_nofollow`](Self::check_nofollow) for a move destination, whose
    /// folders may not exist yet: the nearest existing ancestor is canonicalised
    /// and the missing names (never `..`) are appended. Nothing beneath a protected
    /// path is allowed, so no folder can be made where a protected file belongs.
    pub fn check_new(&self, class: Class, p: &Path) -> Result<PathBuf, Denied> {
        let canon = self.check_with(class, p, resolve_new)?;
        for (prot, absent_ok) in &self.protected {
            let (followed, leaf) = forms(prot, *absent_ok)?;
            if canon.starts_with(followed) || canon.starts_with(leaf) {
                return Err(Denied::Protected(canon));
            }
        }
        Ok(canon)
    }

    /// Whether a protected path, or a link on the way to one, is inside `dir`
    /// (canonical), so writing to `dir` could reach it. Unresolvable counts.
    pub fn holds_protected(&self, dir: &Path) -> bool {
        self.protected.iter().any(|(prot, absent_ok)| {
            forms(prot, *absent_ok).map_or(true, |(followed, leaf)| {
                followed.starts_with(dir)
                    || leaf.starts_with(dir)
                    || links_on(prot).iter().any(|l| l.starts_with(dir))
            })
        })
    }

    /// Whether undo may rmdir `p`: modifiable, and not itself a grant root.
    pub fn may_remove_dir(&self, p: &Path) -> bool {
        let r = &self.roots;
        let is_root = [
            &r.read,
            &r.open,
            &r.modify,
            &r.destructive,
            &r.external,
            &r.privileged,
        ]
        .into_iter()
        .flatten()
        .filter_map(|root| std::fs::canonicalize(root).ok())
        .any(|root| root == p);
        !is_root && self.check_nofollow(Class::Modify, p).is_ok_and(|c| c == p)
    }

    fn check_with(
        &self,
        class: Class,
        p: &Path,
        resolve: fn(&Path) -> Result<PathBuf, Denied>,
    ) -> Result<PathBuf, Denied> {
        // The contracts layer only validates shape, so reject these here.
        if p.as_os_str().is_empty() {
            return Err(Denied::Empty);
        }
        if p.as_os_str().as_bytes().contains(&0) {
            return Err(Denied::ContainsNul);
        }
        if !p.is_absolute() {
            return Err(Denied::NotAbsolute(p.to_path_buf()));
        }
        let canon = resolve(p)?;
        let roots = match class {
            Class::Read => &self.roots.read,
            Class::Open => &self.roots.open,
            Class::Modify => &self.roots.modify,
            Class::Destructive => &self.roots.destructive,
            Class::External => &self.roots.external,
            Class::Privileged => &self.roots.privileged,
        };
        // Roots are canonicalised now, so a symlinked root works. Component-wise
        // starts_with: /a/bc is not inside /a/b.
        let inside = roots
            .iter()
            .filter_map(|r| std::fs::canonicalize(r).ok())
            .any(|r| canon.starts_with(r));
        if !inside {
            return Err(Denied::OutsideGrants(canon));
        }
        for (prot, absent_ok) in &self.protected {
            let (followed, leaf) = forms(prot, *absent_ok)?;
            // Moving a symlink on the way to it would move it too.
            if canon == followed || canon == leaf || links_on(prot).contains(&canon) {
                return Err(Denied::Protected(canon));
            }
        }
        Ok(canon)
    }
}

/// The two forms of a protected path: the file behind any alias, and the link
/// name itself. Fails closed, so an unresolvable one denies everything.
fn forms(p: &Path, absent_ok: bool) -> Result<(PathBuf, PathBuf), Denied> {
    let or_new = |r: Result<PathBuf, Denied>| match r {
        Err(_) if absent_ok => resolve_new(p),
        r => r,
    };
    let bad = |_| Denied::ProtectedUnresolvable(p.to_path_buf());
    Ok((
        or_new(resolve(p)).map_err(bad)?,
        or_new(resolve_leaf(p)).map_err(bad)?,
    ))
}

/// Every symlink traversed while resolving `p`, each in the form
/// [`resolve_leaf`] gives it. Stops after 40 links, as the kernel does.
fn links_on(p: &Path) -> Vec<PathBuf> {
    let parts = |p: &Path| -> Vec<OsString> {
        p.components()
            .rev()
            .map(|c| c.as_os_str().to_owned())
            .collect()
    };
    let (mut todo, mut at, mut links) = (parts(p), PathBuf::new(), Vec::new());
    while let Some(part) = todo.pop() {
        if part == ".." {
            at.pop();
            continue;
        }
        let next = at.join(part); // "/" replaces, so an absolute target restarts.
        match std::fs::read_link(&next) {
            Ok(target) if links.len() < 40 => {
                links.push(next);
                todo.extend(parts(&target));
            }
            _ => at = next,
        }
    }
    links
}

fn resolve(p: &Path) -> Result<PathBuf, Denied> {
    match std::fs::canonicalize(p) {
        Ok(c) => Ok(c),
        // A dangling symlink also reports NotFound; it must not be treated as a new file.
        Err(e) if e.kind() == ErrorKind::NotFound && std::fs::symlink_metadata(p).is_err() => {
            let name = p
                .file_name()
                .ok_or_else(|| Denied::NoFileName(p.to_path_buf()))?;
            let parent = p
                .parent()
                .ok_or_else(|| Denied::NoParent(p.to_path_buf()))?;
            let parent =
                std::fs::canonicalize(parent).map_err(|_| Denied::NoParent(p.to_path_buf()))?;
            Ok(parent.join(name))
        }
        Err(e) => Err(Denied::Io(p.to_path_buf(), e)),
    }
}

fn resolve_new(p: &Path) -> Result<PathBuf, Denied> {
    let missing = |p: &Path| matches!(std::fs::symlink_metadata(p), Err(e) if e.kind() == ErrorKind::NotFound);
    let mut names = Vec::new();
    let mut at = p;
    loop {
        names.push(
            at.file_name()
                .ok_or_else(|| Denied::NoFileName(p.to_path_buf()))?,
        );
        at = at
            .parent()
            .ok_or_else(|| Denied::NoParent(p.to_path_buf()))?;
        if !missing(at) {
            break;
        }
    }
    let mut out = std::fs::canonicalize(at).map_err(|_| Denied::NoParent(p.to_path_buf()))?;
    out.extend(names.iter().rev());
    Ok(out)
}

fn resolve_leaf(p: &Path) -> Result<PathBuf, Denied> {
    let name = p
        .file_name()
        .ok_or_else(|| Denied::NoFileName(p.to_path_buf()))?;
    let parent = p
        .parent()
        .ok_or_else(|| Denied::NoParent(p.to_path_buf()))?;
    let parent = std::fs::canonicalize(parent).map_err(|_| Denied::NoParent(p.to_path_buf()))?;
    Ok(parent.join(name))
}
