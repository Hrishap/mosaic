//! Which tools a project needs, and the record of the copies MOSAIC installed.
//! A copy is in `installs/<name>/<version>/`; only its record,
//! `done/<name>@<version>`, says it is whole.

use crate::sandbox::unlock;
use std::ffi::OsStr;
use std::fs;
use std::io::{self, Write};
use std::os::unix::ffi::OsStrExt;
use std::path::{Component, Path, PathBuf};

/// Where installed tools are, under HOME.
pub(crate) const DIR: &str = ".local/share/mosaic/tools";

/// Tools of the rules that cannot be installed; `mise` is the installer itself.
const NOT: [&str; 8] = [
    "php", "composer", "conda", "cargo", "dotnet", "pipenv", "meson", "mise",
];

/// Starts with a letter or digit, so it is never `..` or a flag.
fn plain(text: &str, max: usize, ok: impl Fn(u8) -> bool) -> bool {
    (1..=max).contains(&text.len())
        && text.as_bytes()[0].is_ascii_alphanumeric()
        && text.bytes().all(ok)
}

pub(crate) fn is_name(text: &str) -> bool {
    plain(text, 32, |b| {
        b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-'
    })
}

pub(crate) fn is_version(text: &str) -> bool {
    plain(text, 64, |b| {
        b.is_ascii_alphanumeric() || b".+_-".contains(&b)
    })
}

/// mise's names for a tool of the rules, in install order; None if it cannot be installed.
pub fn names(tool: &str) -> Option<Vec<String>> {
    if !is_name(tool) || NOT.contains(&tool) {
        return None;
    }
    let names: &[&str] = match tool {
        "npm" => &["node"],
        "python3" => &["python"],
        "mvn" => &["maven"],
        "bundle" => &["ruby"],
        "erl" => &["erlang"],
        "mix" => &["erlang", "elixir"],
        _ => &[tool],
    };
    Some(names.iter().map(|n| n.to_string()).collect())
}

/// The version a project asks for.
#[derive(Debug, PartialEq, Eq)]
pub enum Want {
    Any,
    Prefix(Vec<u64>),
    AtLeast(Vec<u64>),
    Unjudged,
}

/// `22.3` as parts; None if it is anything else.
fn parts(text: &str) -> Option<Vec<u64>> {
    text.split('.')
        .map(|p| {
            let digits = p.bytes().all(|b| b.is_ascii_digit());
            p.parse().ok().filter(|_| digits)
        })
        .collect()
}

pub fn want(text: Option<&str>) -> Want {
    let Some(text) = text else {
        return Want::Any;
    };
    let wanted = match text.strip_prefix(">=") {
        Some(least) => parts(least.trim_start()).map(Want::AtLeast),
        None => parts(text.strip_suffix(".x").unwrap_or(text)).map(Want::Prefix),
    };
    wanted.unwrap_or(Want::Unjudged)
}

/// The leading `digits(.digits)*` of a version.
fn leading(version: &str) -> Vec<u64> {
    version
        .split(|c: char| !c.is_ascii_digit() && c != '.')
        .next()
        .unwrap_or_default()
        .split('.')
        .map_while(|p| p.parse().ok())
        .collect()
}

/// Any and Unjudged fit everything.
pub fn fits(want: &Want, has: &str) -> bool {
    let mut has = leading(has);
    match want {
        Want::Any | Want::Unjudged => true,
        Want::Prefix(p) => has.starts_with(p),
        Want::AtLeast(least) => {
            has.resize(has.len().max(least.len()), 0);
            has >= *least
        }
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum Choice {
    System,
    Ours(String),
    Install,
}

/// `system`: None when absent or unseen; Some(None) when its version could not be read.
pub fn choose(want: &Want, system: Option<Option<&str>>, ours: &[String]) -> Choice {
    if system.is_some_and(|v| v.is_none_or(|v| fits(want, v))) {
        return Choice::System;
    }
    ours.iter()
        .filter(|v| fits(want, v))
        .max_by_key(|v| leading(v))
        .map_or(Choice::Install, |v| Choice::Ours(v.clone()))
}

/// What is given to `mise latest`: `node@lts`, `node@22`, `go`.
pub fn request(name: &str, want: &Want) -> String {
    match want {
        Want::Prefix(p) => {
            let p: Vec<String> = p.iter().map(u64::to_string).collect();
            format!("{name}@{}", p.join("."))
        }
        _ if name == "node" => "node@lts".into(),
        _ => name.into(),
    }
}

fn folder(tools: &Path, name: &str, version: &str) -> PathBuf {
    tools.join("installs").join(name).join(version)
}

fn done(tools: &Path, name: &str, version: &str) -> PathBuf {
    tools.join("done").join(format!("{name}@{version}"))
}

/// A real folder, not one of the links mise keeps beside the versions.
fn is_folder(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|m| m.is_dir())
}

fn is_link(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|m| m.is_symlink())
}

/// A link planted at `installs` or `installs/<name>` leads who knows where.
fn linked(tools: &Path, name: &str) -> Option<PathBuf> {
    let installs = tools.join("installs");
    [installs.clone(), installs.join(name)]
        .into_iter()
        .find(|p| is_link(p))
}

fn check(name: &str, version: &str) -> io::Result<()> {
    if is_name(name) && is_version(version) {
        return Ok(());
    }
    Err(io::Error::new(
        io::ErrorKind::InvalidInput,
        "not a tool name and version",
    ))
}

/// Versions of `name` recorded as complete, with programs where recorded.
pub fn installed_in(tools: &Path, name: &str) -> Vec<String> {
    let Ok(records) = fs::read_dir(tools.join("done")) else {
        return Vec::new();
    };
    let mut versions: Vec<String> = records
        .filter_map(|r| {
            let file = r.ok()?.file_name().into_string().ok()?;
            let (tool, version) = file.split_once('@')?;
            // Without programs, as after a renamed home folder, it is installed again.
            let whole = tool == name && !bins(tools, name, version).is_empty();
            whole.then(|| version.to_string())
        })
        .collect();
    versions.sort();
    versions
}

/// Every tool recorded as installed: names and versions, sorted.
pub fn all_installed(tools: &Path) -> io::Result<Vec<(String, String)>> {
    let records = match fs::read_dir(tools.join("done")) {
        Ok(records) => records,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(e),
    };
    let mut all = Vec::new();
    for record in records {
        let file = record?.file_name().into_string().ok();
        let Some((name, version)) = file.as_deref().and_then(|f| f.split_once('@')) else {
            continue;
        };
        if check(name, version).is_ok() {
            all.push((name.to_string(), version.to_string()));
        }
    }
    all.sort();
    Ok(all)
}

/// The recorded program folders; empty if not installed.
pub fn bins(tools: &Path, name: &str, version: &str) -> Vec<PathBuf> {
    if check(name, version).is_err() || linked(tools, name).is_some() {
        return Vec::new();
    }
    let folder = folder(tools, name, version);
    let Ok(text) = fs::read(done(tools, name, version)) else {
        return Vec::new();
    };
    if !is_folder(&folder) {
        return Vec::new();
    }
    text.split(|&b| b == b'\n')
        .map(|line| PathBuf::from(OsStr::from_bytes(line)))
        .filter(|p| p.starts_with(&folder) && !p.components().any(|c| c == Component::ParentDir))
        .collect()
}

pub fn record(tools: &Path, name: &str, version: &str, bins: &[PathBuf]) -> io::Result<()> {
    check(name, version)?;
    let to = done(tools, name, version);
    fs::create_dir_all(tools.join("done"))?;
    // No name starts with a dot, so a leftover is never read as a record.
    let temp = tools.join("done").join(format!(".{name}@{version}"));
    let mut file = fs::File::create(&temp)?;
    for bin in bins {
        file.write_all(bin.as_os_str().as_bytes())?;
        file.write_all(b"\n")?;
    }
    file.sync_all()?;
    fs::rename(temp, to)
}

fn gone(result: io::Result<()>) -> io::Result<()> {
    match result {
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
        other => other,
    }
}

/// Gives the owner back `folder` and every real folder below it, following no links.
fn open_up(folder: &Path) {
    let mut todo = vec![folder.to_path_buf()];
    while let Some(folder) = todo.pop() {
        // What still cannot be opened is reported by the removal.
        let _ = unlock(&folder);
        let entries = fs::read_dir(&folder).into_iter().flatten().flatten();
        todo.extend(
            entries
                .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
                .map(|e| e.path()),
        );
    }
}

/// Removes what is at `path`, read-only folders and all, never what a link there
/// leads to.
pub(crate) fn wipe(path: &Path) -> io::Result<()> {
    gone(match fs::symlink_metadata(path) {
        Ok(m) if m.is_dir() => fs::remove_dir_all(path).or_else(|_| {
            open_up(path);
            fs::remove_dir_all(path)
        }),
        Ok(_) => fs::remove_file(path),
        Err(e) => Err(e),
    })
}

/// Removes the record first, then links that lead to the version folder, then
/// the folder. A link in place of `installs` or `installs/<name>` is removed
/// itself, and nothing behind it.
pub fn remove(tools: &Path, name: &str, version: &str) -> io::Result<()> {
    check(name, version)?;
    gone(fs::remove_file(done(tools, name, version)))?;
    if let Some(link) = linked(tools, name) {
        return gone(fs::remove_file(link));
    }
    let folder = folder(tools, name, version);
    let beside = tools.join("installs").join(name);
    // A file where the name's folder belongs holds no version.
    if fs::symlink_metadata(&beside).is_ok_and(|m| !m.is_dir()) {
        return gone(fs::remove_file(beside));
    }
    // Found while the folder is there, so a link to a link is followed.
    let real = fs::canonicalize(&folder)
        .ok()
        .filter(|_| is_folder(&folder));
    let mut links = Vec::new();
    match fs::read_dir(&beside) {
        Ok(entries) => {
            for entry in entries {
                let link = entry?.path();
                let Ok(target) = fs::read_link(&link) else {
                    continue;
                };
                let leads = beside.join(target) == folder
                    || real.is_some() && fs::canonicalize(&link).ok() == real;
                if leads && link != folder {
                    links.push(link);
                }
            }
        }
        Err(e) if e.kind() == io::ErrorKind::NotFound => {}
        Err(e) => return Err(e),
    }
    links.iter().try_for_each(|l| gone(fs::remove_file(l)))?;
    wipe(&folder)
}
