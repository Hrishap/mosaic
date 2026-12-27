//! `mosaic setup`: says what a project needs and how to set it up. Nothing in
//! it is run; only installed tools are asked for their version.

use crate::{ask, Outcome};
use mosaic_broker::escape;
use mosaic_planner::setup::{detect, known, SetupPlan};
use std::fs;
use std::io::{self, Read, Write};
use std::os::unix::ffi::OsStrExt;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant};

/// Time and output one version check may take.
const WAIT: Duration = Duration::from_secs(5);
const OUTPUT: u64 = 4096;

pub(crate) enum Installed {
    Missing,
    /// The version, if it was asked for and could be read.
    Found(Option<String>),
}

/// The absolute folders of `PATH` outside `avoid`, with links resolved. Tools
/// are looked up here, and it is the only `PATH` they are given.
pub(crate) fn search_path(avoid: &Path) -> Vec<PathBuf> {
    let path = std::env::var_os("PATH").unwrap_or_default();
    std::env::split_paths(&path)
        .filter(|dir| dir.is_absolute())
        .filter_map(|dir| fs::canonicalize(dir).ok())
        // A `:` cannot be written in `PATH`.
        .filter(|dir| !dir.starts_with(avoid) && !dir.as_os_str().as_bytes().contains(&b':'))
        .collect()
}

/// Looks for `tool` in `dirs`, from `search_path`, and asks it for its version
/// if the rules name it.
pub(crate) fn installed(tool: &str, dirs: &[PathBuf], avoid: &Path) -> Installed {
    let found = dirs.iter().map(|dir| dir.join(tool)).find(|file| {
        // Where links lead counts, so none reaches into the project.
        let outside = fs::canonicalize(file).is_ok_and(|p| !p.starts_with(avoid));
        let runs =
            fs::metadata(file).is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0);
        runs && outside
    });
    match found {
        None => Installed::Missing,
        // These may download, or start a build, just to say their version.
        Some(file) if known(tool) && !["sbt", "dart", "flutter"].contains(&tool) => {
            Installed::Found(version(tool, file, dirs))
        }
        Some(_) => Installed::Found(None),
    }
}

fn version(tool: &str, file: PathBuf, dirs: &[PathBuf]) -> Option<String> {
    let mut command = Command::new(file);
    command
        // A script's `#!/usr/bin/env x` must not find `x` in the project.
        .env("PATH", std::env::join_paths(dirs).ok()?)
        .arg(match tool {
            "go" | "zig" => "version",
            "java" => "-version",
            _ => "--version",
        })
        .current_dir("/")
        // None of these may download or switch a toolchain, or report home.
        .env("RUSTUP_AUTO_INSTALL", "0")
        .env("GOTOOLCHAIN", "local")
        .env("COREPACK_ENABLE_NETWORK", "0")
        .env("DOTNET_CLI_TELEMETRY_OPTOUT", "1")
        .env("MISE_AUTO_INSTALL", "0")
        .env("MISE_EXEC_AUTO_INSTALL", "0")
        .env("npm_config_update_notifier", "false")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    if tool == "java" {
        command.stdout(Stdio::null()).stderr(Stdio::piped());
    }
    let end = Instant::now() + WAIT;
    let mut child = command.spawn().ok()?;
    let mut pipe: Box<dyn Read + Send> = match child.stdout.take() {
        Some(out) => Box::new(out),
        None => Box::new(child.stderr.take()?),
    };
    let (send, receive) = mpsc::channel();
    // A thread, as a process left behind may hold the pipe open for ever.
    // shortcut: such a process is not killed; that needs a process group and libc.
    thread::spawn(move || {
        let mut head = Vec::new();
        let _ = (&mut pipe).take(OUTPUT).read_to_end(&mut head);
        let _ = send.send(head);
        let _ = io::copy(&mut pipe, &mut io::sink());
    });
    let head = receive.recv_timeout(WAIT).ok();
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break Some(status),
            Ok(None) if head.is_some() && Instant::now() < end => {
                thread::sleep(Duration::from_millis(10));
            }
            _ => break None,
        }
    };
    if status.is_none() {
        let _ = child.kill();
        let _ = child.wait();
    }
    // A failing command's message may hold some other number.
    if !status?.success() {
        return None;
    }
    let head = head?;
    let text = String::from_utf8_lossy(&head);
    // mix names Erlang's version first.
    let text = match text.split_once("\nMix ") {
        Some((_, rest)) if tool == "mix" => rest,
        _ => &text,
    };
    // java may first repeat `JAVA_TOOL_OPTIONS`, which can hold numbers.
    let text = match tool {
        "java" => text.split_once("version \"")?.1,
        _ => text,
    };
    let from = &text[text.find(|c: char| c.is_ascii_digit())?..];
    let to = from
        .find(|c: char| !c.is_ascii_digit() && c != '.')
        .unwrap_or(from.len());
    Some(from[..to].trim_end_matches('.').to_string())
}

pub fn run(db: &Path, grants: &Path, dir: &Path) -> Outcome {
    let Some((_, scope, _)) = ask::scoped(db, grants, dir)? else {
        return Ok(false);
    };
    for line in render(&detect(&scope), scope.dir()) {
        // Much of this is from the project's files.
        say!("{}", escape(line.as_bytes()));
    }
    Ok(true)
}

fn render(plan: &SetupPlan, dir: &Path) -> Vec<String> {
    let row = |what: &str, how: &str, source: &str| format!("  {what:<18} {how:<32} ({source})");
    let mut needs = Vec::new();
    let mut for_you = Vec::new();
    let dirs = search_path(dir);
    for tool in &plan.tools {
        let wanted = tool.wanted.as_deref();
        let exact = wanted.filter(|w| w.bytes().all(|b| b.is_ascii_digit() || b == b'.'));
        let range = wanted.filter(|_| exact.is_none());
        let name = match exact {
            Some(version) => format!("{} {version}", tool.name),
            None => tool.name.to_string(),
        };
        let found = installed(&tool.name, &dirs, dir);
        // A name from `.tool-versions` may not be that of its program.
        let guess = matches!(found, Installed::Missing) && !known(&tool.name);
        let mut install = matches!(found, Installed::Missing) && !guess;
        let how = match &found {
            Installed::Missing if guess => "not checked".to_string(),
            Installed::Missing => "missing".to_string(),
            Installed::Found(None) => "installed: version not checked".to_string(),
            Installed::Found(Some(has)) => {
                install = exact.is_some_and(|w| {
                    has.strip_prefix(w)
                        .is_none_or(|rest| !rest.is_empty() && !rest.starts_with('.'))
                });
                let differs = if install { ", differs" } else { "" };
                format!("installed: {has}{differs}")
            }
        };
        let how = match (range, &found) {
            (Some(range), Installed::Found(Some(has))) => format!("wants {range}, has {has}"),
            (Some(range), _) => format!("wants {range}, {how}"),
            (None, _) => how,
        };
        needs.push(row(&name, &how, &tool.source));
        if install {
            for_you.push(format!("  Install {name}"));
        }
    }
    let steps: Vec<String> = plan
        .steps
        .iter()
        .enumerate()
        .map(|(i, step)| {
            let what = format!("{}. {}", i + 1, step.argv.join(" "));
            let how = if step.network {
                "network, cannot be undone"
            } else {
                "cannot be undone"
            };
            row(&what, how, &step.source)
        })
        .collect();
    // One line for each file that lists missing settings.
    let unset: Vec<_> = plan.settings.iter().filter(|s| !s.present).collect();
    for group in unset.chunk_by(|a, b| a.source == b.source) {
        let keys: Vec<&str> = group.iter().map(|s| s.key.as_str()).collect();
        let source = group[0].source;
        let what = match plan.env_partial {
            true => "Check in .env (could not be fully read)",
            false => "Set in .env",
        };
        for_you.push(format!("  {what}: {}  ({source})", keys.join(", ")));
    }
    for start in &plan.start {
        let argv = start.argv.join(" ");
        for_you.push(format!("  Start with: {argv}  ({})", start.source));
    }
    let mut unknown = Vec::new();
    if plan.tools.is_empty() && plan.steps.is_empty() && plan.settings.is_empty() {
        let here = match plan.nested {
            true => "at the top of this folder",
            false => "here",
        };
        unknown.push(format!(
            "No known project files {here}; I could not tell how to set this up"
        ));
    }
    unknown.extend(plan.undetermined.iter().cloned());
    unknown.push("System software and services: README, Dockerfile and code were not read".into());
    let unknown = unknown.iter().map(|note| format!("  {note}")).collect();

    let mut lines = Vec::new();
    for (title, group) in [
        ("Needs", needs),
        ("Steps (not run; `--run` is not built yet)", steps),
        ("For you", for_you),
        ("Not determined", unknown),
    ] {
        if !group.is_empty() {
            lines.push(title.to_string());
            lines.extend(group);
        }
    }
    lines.push("Nothing was changed.".to_string());
    lines
}
