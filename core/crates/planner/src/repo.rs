//! The git and snapshot tools. Git runs only through the hardened runner, and
//! no excluded file's content is ever asked of it.

use crate::files::{Read, CAP};
use crate::scope::{excluded, excluded_root, holds_venv, Refusal, Scope};
use mosaic_broker::escape;
use mosaic_broker::grants::Denied;
use mosaic_contracts::Class;
use mosaic_executor::inspect::check_submodules;
use mosaic_executor::{git, ExecError};
use mosaic_workspace::{compare, heading, report_text, Report, SnapId, Store};
use std::collections::BTreeSet;
use std::ffi::OsStr;
use std::os::unix::ffi::OsStrExt;
use std::path::Path;

pub(crate) fn status(s: &Scope) -> Result<Read, Refusal> {
    committed(s)?;
    let changed = changed(s.dir())?;
    let venvs = removed_venvs(&changed);
    let branch = run(s, &["branch", "--show-current"])?;
    let branch = branch.strip_suffix(b"\n").unwrap_or(&branch);
    let mut content = match branch {
        b"" => "HEAD is detached\n".into(),
        b => format!("branch: {}\n", escape(b)),
    };
    let out = run(
        s,
        &[
            "status",
            "--porcelain",
            "-z",
            "--no-renames",
            "--untracked-files=all",
        ],
    )?;
    let mut clean = true;
    let mut unseen = BTreeSet::new();
    let mut lines = String::new();
    for entry in out.split(|b| *b == 0).filter(|e| e.len() > 3) {
        let name = path(&entry[3..]);
        if under(&venvs, name) || hidden(s, s.dir(), name) {
            unseen.insert(name);
            continue;
        }
        clean = false;
        lines.push_str(&format!("{}\n", escape(entry)));
    }
    // Ahead of the names, so that a cut cannot take it.
    if !unseen.is_empty() {
        content.push_str(&excluded_note(unseen.len()));
        content.push('\n');
    }
    content.push_str(&lines);
    if clean && unseen.is_empty() {
        content.push_str("no changes\n");
    }
    for w in s.worktrees() {
        let w = escape(w.as_os_str().as_bytes());
        content.push_str(&format!("other worktree: {w}\n"));
    }
    let mut status = read(content, "git status");
    status.excluded = unseen.len();
    Ok(status)
}

pub(crate) fn log(s: &Scope) -> Result<Read, Refusal> {
    committed(s)?;
    // An empty field starts each commit; a file name is never empty.
    let out = run(
        s,
        &[
            "log",
            "-n30",
            "-z",
            "--no-renames",
            "--name-only",
            "--no-show-signature",
            // Another output encoding would break the fields apart.
            "--encoding=UTF-8",
            "--no-ext-diff",
            "--no-textconv",
            "--format=%x00%h%x00%B%x00",
        ],
    )?;
    let mut fields = out.split(|b| *b == 0).peekable();
    let mut content = String::new();
    while let Some(id) = fields.find(|f| !f.is_empty()) {
        let message = fields.next().unwrap_or_default();
        fields.next();
        content.push_str(&escape(id));
        for line in message.trim_ascii_end().split(|b| *b == b'\n') {
            content.push_str(&format!(" {}\n", escape(line)));
        }
        // git puts a newline before the first name.
        if let Some(first) = fields.next_if(|f| f.starts_with(b"\n")) {
            let rest = std::iter::from_fn(|| fields.next_if(|f| !f.is_empty()));
            for name in std::iter::once(&first[1..]).chain(rest) {
                if !hidden(s, s.dir(), path(name)) {
                    content.push_str(&format!("  {}\n", escape(name)));
                }
            }
        }
        if content.len() > CAP {
            break;
        }
    }
    Ok(read(content, "git log"))
}

pub(crate) fn diff(s: &Scope) -> Result<Read, Refusal> {
    committed(s)?;
    let out = changed(s.dir())?;
    let venvs = removed_venvs(&out);
    let names = split(&out);
    let (mut dropped, mut kept): (Vec<&Path>, Vec<&Path>) =
        names.partition(|n| under(&venvs, n) || hidden(s, s.dir(), n));
    // A pathspec also matches what is under it: a file that was, or became, a
    // folder holding an excluded one is left out too.
    // shortcut: a swap between the two git calls is not seen; diff the two
    // trees by object id if something may write while a question runs.
    let holds: Vec<&Path> = kept
        .iter()
        .copied()
        .filter(|k| dropped.iter().any(|d| d.starts_with(k)))
        .collect();
    kept.retain(|k| !holds.contains(k));
    dropped.extend(holds);

    // A diff against HEAD does not show these at all.
    let args = ["ls-files", "--others", "--exclude-standard", "-z"];
    let others = run(s, &args)?;
    let (hidden_new, new): (Vec<&Path>, Vec<&Path>) =
        split(&others).partition(|n| under(&venvs, n) || hidden(s, s.dir(), n));
    let unseen: BTreeSet<&Path> = dropped.iter().copied().chain(hidden_new).collect();

    let mut content = String::new();
    if !unseen.is_empty() {
        content.push_str(&excluded_note(unseen.len()));
        content.push('\n');
    }
    // Every name ahead of the patches: one large patch must not hide the rest.
    for (title, names) in [
        ("changed files:", &kept),
        ("new untracked files, not in the diff:", &new),
    ] {
        if !names.is_empty() {
            content.push_str(&format!("{title}\n"));
        }
        for name in names {
            content.push_str(&format!("  {}\n", escape(name.as_os_str().as_bytes())));
        }
    }
    for name in &dropped {
        let name = escape(name.as_os_str().as_bytes());
        content.push_str(&format!("excluded, not shown: {name}\n"));
    }
    // In batches, to stay under the argument limit; none kept, no call.
    for batch in kept.chunks(256) {
        if content.len() > CAP {
            break;
        }
        let mut args: Vec<&OsStr> = [
            "-c",
            "core.quotePath=true",
            "--literal-pathspecs",
            "diff",
            "HEAD",
            "--no-color",
            "--no-ext-diff",
            "--no-textconv",
            "--no-renames",
            // `diff.submodule=diff` would show the files inside a submodule.
            "--submodule=short",
            "--",
        ]
        .map(OsStr::new)
        .to_vec();
        args.extend(batch.iter().map(|p| p.as_os_str()));
        let patch = git::run(s.dir(), &args).map_err(missing)?;
        content.push_str(&String::from_utf8_lossy(&patch));
    }
    if content.is_empty() {
        content.push_str("no changes\n");
    }
    let mut diff = read(content, "git diff");
    diff.excluded = unseen.len();
    Ok(diff)
}

pub(crate) fn snapshot_list(s: &Scope) -> Result<Read, Refusal> {
    repo(s)?;
    let (mut content, mut sources, mut ends) = (String::new(), Vec::new(), Vec::new());
    if let Some(store) = store(s)? {
        for stored in store.list().map_err(missing)? {
            if stored.snapshot.project != s.dir().as_os_str() {
                continue;
            }
            let id = stored.id.to_string();
            content.push_str(&heading(&stored));
            content.push('\n');
            // A line the cap cuts is not a source.
            ends.push(content.len());
            sources.push(id);
            if content.len() > CAP {
                break;
            }
        }
    }
    if content.is_empty() {
        content = "no snapshots saved\n".into();
        sources.push("snapshot list".into());
    }
    let mut read = Read {
        content,
        sources,
        ends,
        ..Read::default()
    };
    read.cap(CAP);
    Ok(read)
}

pub(crate) fn restore_report(s: &Scope, snapshot: &str) -> Result<Read, Refusal> {
    restore(s, snapshot).map(|(read, _)| read)
}

/// The filtered report of a snapshot of this project, and its text.
pub(crate) fn restore(s: &Scope, snapshot: &str) -> Result<(Read, Report), Refusal> {
    repo(s)?;
    let id: SnapId = snapshot.parse().map_err(missing)?;
    let stored = match store(s)? {
        Some(store) => store.get(id).map_err(missing)?,
        None => None,
    };
    let stored = stored
        .filter(|st| st.snapshot.project == s.dir().as_os_str())
        .ok_or_else(|| Refusal::Missing(format!("no snapshot {id} of this project")))?;
    let mut report = compare(s.grants(), &stored.snapshot).map_err(missing)?;
    for w in &mut report.worktrees {
        let root = &w.path;
        // Git runs only in a worktree that may be read.
        let out = if root == s.dir() || s.worktrees().contains(root) {
            changed(root)?
        } else {
            Vec::new()
        };
        let venvs = removed_venvs(&out);
        w.edits
            .retain(|(file, _)| !under(&venvs, file) && !hidden(s, root, file));
        w.programs
            .retain(|(p, _)| !hidden_folder(s, Path::new(&p.folder)));
    }
    report.added.retain(|p| !hidden_folder(s, p));
    Ok((read(report_text(&report), &id.to_string()), report))
}

pub(crate) fn excluded_note(n: usize) -> String {
    format!("{n} excluded files have changes, not shown")
}

/// The names `diff HEAD` lists in the worktree at `root`, NUL separated.
fn changed(root: &Path) -> Result<Vec<u8>, Refusal> {
    check_submodules(root).map_err(missing)?;
    let args = [
        "diff",
        "HEAD",
        "--name-only",
        "-z",
        "--no-renames",
        "--no-ext-diff",
        "--no-textconv",
    ]
    .map(OsStr::new);
    git::run(root, &args).map_err(missing)
}

fn split(names: &[u8]) -> impl Iterator<Item = &Path> {
    names.split(|b| *b == 0).filter(|n| !n.is_empty()).map(path)
}

/// Folders with a changed `pyvenv.cfg`: a removed virtual environment is known
/// only by that.
fn removed_venvs(changed: &[u8]) -> Vec<&Path> {
    split(changed)
        .filter(|n| n.file_name() == Some(OsStr::new("pyvenv.cfg")))
        .filter_map(Path::parent)
        .collect()
}

fn under(folders: &[&Path], name: &Path) -> bool {
    folders.iter().any(|f| name.starts_with(f))
}

/// Whether nothing about `name`, relative to the worktree `root`, may be shown.
/// It may be deleted, so it cannot only be resolved.
fn hidden(s: &Scope, root: &Path, name: &Path) -> bool {
    let full = root.join(name);
    excluded(name)
        || name
            .ancestors()
            .any(|a| !a.as_os_str().is_empty() && holds_venv(&root.join(a)))
        // Protected files, absent ones too. Fails closed.
        || matches!(
            s.grants().check_new(Class::Read, &full),
            Err(e) if !matches!(e, Denied::OutsideGrants(_))
        )
        || matches!(s.resolve(&full), Err(Refusal::Excluded))
}

/// [`hidden`] for a folder a report names, which may be outside every root.
fn hidden_folder(s: &Scope, folder: &Path) -> bool {
    excluded_root(folder) || matches!(s.resolve(folder), Err(Refusal::Excluded))
}

fn path(bytes: &[u8]) -> &Path {
    Path::new(OsStr::from_bytes(bytes))
}

pub(crate) fn repo(s: &Scope) -> Result<(), Refusal> {
    if s.is_repo() {
        return Ok(());
    }
    // A config that runs programs also stops `Scope` seeing a repository:
    // name the key instead.
    if std::fs::symlink_metadata(s.dir().join(".git")).is_ok_and(|m| m.is_dir()) {
        let args = ["rev-parse", "--git-dir"].map(OsStr::new);
        if let Err(e @ ExecError::ConfigRunsProgram(_)) = git::run(s.dir(), &args) {
            return Err(missing(e));
        }
    }
    Err(Refusal::Missing(
        "this folder is not the root of a git repository".into(),
    ))
}

/// A repository with a commit to compare against.
fn committed(s: &Scope) -> Result<(), Refusal> {
    repo(s)?;
    let args = ["rev-parse", "-q", "--verify", "HEAD"].map(OsStr::new);
    match git::run(s.dir(), &args) {
        Ok(_) => Ok(()),
        Err(e @ ExecError::ConfigRunsProgram(_)) => Err(missing(e)),
        Err(_) => Err(Refusal::Missing("repository has no commits yet".into())),
    }
}

fn run(s: &Scope, args: &[&str]) -> Result<Vec<u8>, Refusal> {
    let args: Vec<&OsStr> = args.iter().map(OsStr::new).collect();
    git::run(s.dir(), &args).map_err(missing)
}

/// Errors can carry names from the repository.
pub(crate) fn missing(why: impl ToString) -> Refusal {
    Refusal::Missing(escape(why.to_string().as_bytes()))
}

/// `None`: there is no database, and none is made.
fn store(s: &Scope) -> Result<Option<Store>, Refusal> {
    if !s.db().try_exists().map_err(missing)? {
        return Ok(None);
    }
    Store::open(s.db()).map(Some).map_err(missing)
}

fn read(content: String, source: &str) -> Read {
    let mut read = Read::new(content, source.into());
    read.cap(CAP);
    read
}
