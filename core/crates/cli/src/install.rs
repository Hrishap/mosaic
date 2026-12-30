//! Which tools of a plan `setup` takes from MOSAIC's copies or installs, and
//! the lookup of their versions.

use crate::quoted;
use crate::setup::{find, installed, lacks_venv, Installed};
use mosaic_broker::escape;
use mosaic_executor::mise::Mise;
use mosaic_executor::tools::{bins, choose, installed_in, names, want, Choice, Want};
use mosaic_planner::setup::{SetupPlan, Tool};
use std::io::Write;
use std::path::{Path, PathBuf};

/// Come with another tool, so their own version is never judged.
const COMPANIONS: [&str; 2] = ["npm", "bundle"];

/// One tool of the plan.
pub(crate) struct Need {
    pub found: Installed,
    /// Installed, but not where the sandbox sees it.
    pub hidden: bool,
    /// None: MOSAIC cannot install it.
    pub choice: Option<Choice>,
    /// The system's Python would do, but cannot make the plan's environment.
    pub no_venv: bool,
}

/// A version to look up.
pub(crate) struct Lookup {
    pub name: String,
    pub want: Want,
    /// Some step needs it, so a failed lookup stops the run.
    needed: bool,
}

pub(crate) fn own_want(tool: &Tool) -> Want {
    match COMPANIONS.contains(&&*tool.name) {
        true => Want::Any,
        false => want(tool.wanted.as_deref()),
    }
}

/// What the plan's tools ask of mise's `name`; one that states a version wins.
/// The rule of a tool with several names applies to the last.
fn asked_of(plan: &SetupPlan, name: &str) -> Want {
    plan.tools
        .iter()
        .filter(|t| names(&t.name).is_some_and(|n| n.last().is_some_and(|last| last == name)))
        .map(own_want)
        .find(|w| *w != Want::Any)
        .unwrap_or(Want::Any)
}

/// `dirs` is where the tools are looked for, `sandbox` as in [`installed`], and
/// `tools` MOSAIC's folder of them.
pub(crate) fn assess(
    plan: &SetupPlan,
    all: &[PathBuf],
    dirs: &[PathBuf],
    dir: &Path,
    sandbox: Option<&Path>,
    tools: Option<&Path>,
) -> Vec<Need> {
    let venv = plan
        .steps
        .iter()
        .any(|s| s.argv.starts_with(&["python3", "-m", "venv"]));
    let one = |tool: &Tool| {
        let found = installed(&tool.name, dirs, dir, sandbox);
        let hidden = matches!(found, Installed::Missing)
            && sandbox.is_some()
            && find(&tool.name, all, dir, None).is_some();
        let mut no_venv = false;
        let choice = names(&tool.name).map(|names| {
            let system = match &found {
                Installed::Missing => None,
                Installed::Found(version) => Some(version.as_deref()),
            };
            if choose(&own_want(tool), system, &[]) == Choice::System {
                no_venv = venv
                    && tool.name == "python3"
                    && find(&tool.name, dirs, dir, sandbox)
                        .is_some_and(|file| lacks_venv(&file, dirs));
                if !no_venv {
                    return Choice::System;
                }
            }
            let mut last = Choice::Install;
            for name in names {
                let ours = tools.map(|t| installed_in(t, &name)).unwrap_or_default();
                last = choose(&asked_of(plan, &name), None, &ours);
                if last == Choice::Install {
                    break;
                }
            }
            last
        });
        Need {
            found,
            hidden,
            choice,
            no_venv,
        }
    };
    plan.tools.iter().map(one).collect()
}

/// Whether MOSAIC's copy, installed or to be, provides the program `name`.
pub(crate) fn provides(plan: &SetupPlan, needs: &[Need], name: &str) -> bool {
    plan.tools.iter().zip(needs).any(|(tool, need)| {
        tool.name == name && matches!(need.choice, Some(Choice::Ours(_) | Choice::Install))
    })
}

/// The (name, version) of MOSAIC's copies the run uses, and what it must look up.
pub(crate) fn split(
    plan: &SetupPlan,
    needs: &[Need],
    tools: &Path,
) -> (Vec<(String, String)>, Vec<Lookup>) {
    let (mut ours, mut lookups) = (Vec::new(), Vec::<Lookup>::new());
    for (tool, need) in plan.tools.iter().zip(needs) {
        if !matches!(need.choice, Some(Choice::Ours(_) | Choice::Install)) {
            continue;
        }
        for name in names(&tool.name).unwrap_or_default() {
            if let Some(lookup) = lookups.iter_mut().find(|l| l.name == name) {
                lookup.needed |= !tool.listed;
                continue;
            }
            if ours.iter().any(|(n, _)| *n == name) {
                continue;
            }
            let want = asked_of(plan, &name);
            match choose(&want, None, &installed_in(tools, &name)) {
                Choice::Ours(version) => ours.push((name, version)),
                _ => lookups.push(Lookup {
                    needed: !tool.listed,
                    name,
                    want,
                }),
            }
        }
    }
    (ours, lookups)
}

/// `argv` for the person's own shell, whose PATH lacks MOSAIC's copies.
pub(crate) fn start_command(argv: &[&str], tools: &Path, ours: &[(String, String)]) -> String {
    let argv = argv.join(" ");
    let folders: Vec<PathBuf> = ours.iter().flat_map(|(n, v)| bins(tools, n, v)).collect();
    if folders.is_empty() {
        return argv;
    }
    let path = std::env::join_paths(&folders).ok();
    match path.and_then(|p| quoted(Path::new(&p))) {
        Some(path) => format!("PATH={path}:\"$PATH\" {argv}"),
        // It cannot be shown in a form a shell takes.
        None => format!("{argv}, with MOSAIC's tools on PATH"),
    }
}

/// The exact versions to install. One already installed joins `ours` instead.
pub(crate) fn look_up(
    mise: &Mise,
    lookups: Vec<Lookup>,
    ours: &mut Vec<(String, String)>,
) -> Result<Vec<(String, String)>, String> {
    let mut install = Vec::new();
    for l in lookups {
        match mise.latest(&l.name, &l.want) {
            Ok(version) if installed_in(mise.tools(), &l.name).contains(&version) => {
                ours.push((l.name, version));
            }
            Ok(version) => install.push((l.name, version)),
            Err(e) if l.needed => return Err(e),
            Err(e) => say!("{} is left out: {}", l.name, escape(e.as_bytes())),
        }
    }
    Ok(install)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_start_command_quotes_the_folder() {
        let root = tempfile::tempdir().unwrap();
        let tools = root.path().join("a $(b)'c");
        let bin = tools.join("installs/true/1/bin");
        std::fs::create_dir_all(&bin).unwrap();
        std::os::unix::fs::symlink("/bin/true", bin.join("found")).unwrap();
        mosaic_executor::tools::record(&tools, "true", "1", &[bin]).unwrap();
        let ours = [("true".to_string(), "1".to_string())];
        let command = start_command(&["found"], &tools, &ours);
        let status = std::process::Command::new("/bin/sh")
            .args(["-c", &command])
            .env("PATH", "/nonexistent")
            .status()
            .unwrap();
        assert!(status.success(), "{command}");
        assert_eq!(start_command(&["found"], &tools, &[]), "found");
    }
}
