//! Which of the user's programs are running in which folder. Only the name and
//! folder are read; arguments and environment never are.

use crate::Program;
use std::collections::HashSet;
use std::ffi::OsString;
use std::fs;
use std::os::unix::ffi::OsStringExt;
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};

/// Current user's processes whose folder is inside one of `roots`, paired with the deepest such root.
/// `proc` is "/proc" outside tests. `me` and all its parents are left out.
pub(crate) fn programs(proc: &Path, roots: &[PathBuf], me: u32) -> Vec<(PathBuf, Program)> {
    let uid = |pid: u32| fs::metadata(proc.join(pid.to_string())).map(|m| m.uid());
    let (Ok(mine), Ok(entries)) = (uid(me), fs::read_dir(proc)) else {
        return Vec::new();
    };
    let mut skip = HashSet::new();
    let mut next = Some(me);
    while let Some(pid) = next.filter(|p| skip.insert(*p)) {
        next = parent(&proc.join(pid.to_string()));
    }
    let mut found: Vec<_> = entries
        .filter_map(|e| {
            let pid: u32 = e.ok()?.file_name().to_str()?.parse().ok()?;
            if skip.contains(&pid) || uid(pid).ok()? != mine {
                return None;
            }
            let dir = proc.join(pid.to_string());
            let cwd = fs::read_link(dir.join("cwd")).ok()?;
            let root = roots
                .iter()
                .filter(|r| cwd.starts_with(r))
                .max_by_key(|r| r.components().count())?;
            let mut name = fs::read(dir.join("comm")).ok()?;
            if name.last() == Some(&b'\n') {
                name.pop();
            }
            let program = Program {
                name: OsString::from_vec(name),
                folder: cwd.into_os_string(),
            };
            Some((root.clone(), program))
        })
        .collect();
    found.sort();
    found.dedup();
    found
}

/// The second field after the last `)`: the name before it may hold anything.
fn parent(dir: &Path) -> Option<u32> {
    let stat = fs::read(dir.join("stat")).ok()?;
    let rest = &stat[stat.iter().rposition(|b| *b == b')')? + 1..];
    let field = std::str::from_utf8(rest)
        .ok()?
        .split_ascii_whitespace()
        .nth(1)?;
    field.parse().ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::os::unix::fs::symlink;
    use tempfile::TempDir;

    fn process(proc: &Path, pid: u32, parent: u32, cwd: Option<&str>) {
        let dir = proc.join(pid.to_string());
        fs::create_dir(&dir).unwrap();
        fs::write(dir.join("comm"), format!("p{pid}\n")).unwrap();
        // The name in `stat` may itself hold spaces and brackets.
        fs::write(dir.join("stat"), format!("{pid} (a) b) S {parent} 0 0")).unwrap();
        if let Some(cwd) = cwd {
            symlink(cwd, dir.join("cwd")).unwrap();
        }
    }

    fn found(root: &str, pid: u32, folder: &str) -> (PathBuf, Program) {
        let program = Program {
            name: format!("p{pid}").into(),
            folder: folder.into(),
        };
        (root.into(), program)
    }

    #[test]
    fn keeps_name_and_folder_only() {
        let t = TempDir::new().unwrap();
        process(t.path(), 1, 0, None);
        process(t.path(), 7, 0, Some("/r"));
        fs::write(t.path().join("7/cmdline"), "p7\0TOKEN=abc").unwrap();
        let got = programs(t.path(), &["/r".into()], 1);
        assert_eq!(got, [found("/r", 7, "/r")]);
        assert!(!format!("{got:?}").contains("TOKEN"));
    }

    #[test]
    fn skips_self_and_parents() {
        let t = TempDir::new().unwrap();
        process(t.path(), 10, 0, Some("/r"));
        process(t.path(), 20, 10, Some("/r"));
        process(t.path(), 30, 20, Some("/r"));
        process(t.path(), 40, 30, Some("/r"));
        let got = programs(t.path(), &["/r".into()], 30);
        assert_eq!(got, [found("/r", 40, "/r")]);
    }

    #[test]
    fn deepest_root_wins() {
        let t = TempDir::new().unwrap();
        process(t.path(), 1, 0, None);
        process(t.path(), 7, 0, Some("/r/w/src"));
        for roots in [["/r", "/r/w"], ["/r/w", "/r"]] {
            let got = programs(t.path(), &roots.map(PathBuf::from), 1);
            assert_eq!(got, [found("/r/w", 7, "/r/w/src")]);
        }
    }

    #[test]
    fn outside_and_unreadable_skipped() {
        let t = TempDir::new().unwrap();
        process(t.path(), 1, 0, None);
        process(t.path(), 7, 0, Some("/elsewhere"));
        process(t.path(), 8, 0, Some("/rr"));
        process(t.path(), 9, 0, None);
        assert_eq!(programs(t.path(), &["/r".into()], 1), []);
        assert_eq!(programs(&t.path().join("none"), &["/r".into()], 1), []);
    }
}
