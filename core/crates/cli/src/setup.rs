//! `mosaic setup`: says what a project needs and how to set it up. Nothing in
//! it is run without `--run`; only installed tools are asked for their version.

use crate::guard::Guard;
use crate::{ask, at_terminal, load_grants, open_ledger, under_home, Outcome, Terminal, BUSY};
use mosaic_broker::{escape, Approver, Broker};
use mosaic_contracts::{Kind, Report, ToolCall};
use mosaic_executor::{sandbox, Executor, StepEnv};
use mosaic_model::Ollama;
use mosaic_planner::findings::{scan, Findings, BUILT};
use mosaic_planner::setup::{alias, detect, is_key, known, plain_version, SetupPlan, Step};
use mosaic_planner::{Limits, Stop};
use sha2::{Digest, Sha256};
use std::cell::RefCell;
use std::fs;
use std::io::{self, Read, Write};
use std::net::SocketAddr;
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
const MARK: &str = "suggested by AI, check this";
/// Files named in the line that says what the model was given.
const NAMED: usize = 10;
/// Programs whose steps have been run in the sandbox for real.
const TESTED: &[&str] = &["cargo", "python3", ".venv/bin/pip"];
/// Said before the approval prompt: what the sandbox does not stop.
const RUN_LIMITS: [&str; 6] = [
    "Network steps can send anything in this folder, the toolchain folders and MOSAIC's \
     cache for it, .env included, anywhere.",
    "The toolchain folders in your home (such as ~/.nvm) can be read by every step and can \
     hold tokens.",
    "On WSL or in a virtual machine, any step, even one marked no network, can reach \
     services on the host.",
    "A network step can also reach services on this machine, including the desktop's \
     local sockets, so a hostile one may escape the sandbox.",
    "A step can edit hook scripts inside the project that git is configured to run \
     (core.hooksPath, husky).",
    "Files the steps write run with your rights if you run them yourself later.",
];
/// Output held while waiting for the end of a line.
const LONGEST: usize = 64 * 1024;
const HIDDEN: &str = "installed, but not visible in the sandbox";
/// Package managers, and the words that install with each.
const MANAGERS: [(&str, &str); 3] = [
    ("apt-get", "apt-get install"),
    ("dnf", "dnf install"),
    ("pacman", "pacman -S"),
];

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

/// `tool` in `dirs`; with `sandbox`, the home folder, only where steps see it.
fn find(tool: &str, dirs: &[PathBuf], avoid: &Path, sandbox: Option<&Path>) -> Option<PathBuf> {
    dirs.iter().map(|dir| dir.join(tool)).find(|file| {
        // Where links lead counts, so none reaches into the project.
        let reached = fs::canonicalize(file).is_ok_and(|p| {
            !p.starts_with(avoid) && sandbox.is_none_or(|home| sandbox::visible(&p, home))
        });
        let runs =
            fs::metadata(file).is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0);
        runs && reached
    })
}

/// Looks for `tool` as [`find`] does, and asks it for its version if the rules
/// name it.
pub(crate) fn installed(
    tool: &str,
    dirs: &[PathBuf],
    avoid: &Path,
    sandbox: Option<&Path>,
) -> Installed {
    match find(tool, dirs, avoid, sandbox) {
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

pub fn run(
    db: &Path,
    grants: &Path,
    dir: &Path,
    server: SocketAddr,
    model: &str,
    run: bool,
) -> Outcome {
    let Some((_, scope, _)) = ask::scoped(db, grants, dir)? else {
        return Ok(false);
    };
    let plan = detect(&scope);
    let mut model = Ollama::new(server, model)?;
    let limits = Limits {
        rounds: 12,
        time: Duration::from_secs(300),
        ..Limits::default()
    };
    let found = scan(&mut model, &scope, &limits, &mut |line| say!("{line}"));
    // Without a usable HOME, `run_steps` refuses.
    let home = match run {
        true => under_home("").and_then(|home| fs::canonicalize(home).ok()),
        false => None,
    };
    for line in render(&plan, &found, scope.dir(), run, home.as_deref()) {
        // Much of this is from the project's files.
        say!("{}", escape(line.as_bytes()));
    }
    if !run {
        return Ok(true);
    }
    let mut approved = false;
    let outcome = run_steps(db, grants, scope.dir(), &plan, &mut approved);
    if !approved {
        say!("Nothing was changed.");
    }
    outcome
}

/// Step output, printed a line at a time, marked and escaped.
#[derive(Default)]
struct Lines(Vec<u8>);

impl Lines {
    fn push(&mut self, bytes: &[u8]) {
        self.0.extend_from_slice(bytes);
        while let Some(end) = self.0.iter().position(|&b| b == b'\n') {
            let line: Vec<u8> = self.0.drain(..=end).collect();
            Self::print(&line);
        }
        if self.0.len() > LONGEST {
            self.flush();
        }
    }

    fn flush(&mut self) {
        if !self.0.is_empty() {
            Self::print(&std::mem::take(&mut self.0));
        }
    }

    fn print(line: &[u8]) {
        let line = line.strip_suffix(b"\n").unwrap_or(line);
        let line = line.strip_suffix(b"\r").unwrap_or(line);
        say!("  | {}", escape(line));
    }
}

/// Where this project's downloads and `HOME` are kept between runs.
fn cache_for(home: &Path, dir: &Path) -> PathBuf {
    let digest = Sha256::digest(dir.as_os_str().as_bytes());
    let hex: String = digest.iter().map(|b| format!("{b:02x}")).collect();
    home.join(".cache/mosaic/setup").join(hex)
}

/// Asks on the terminal, then starts the guard: what it lists as already there
/// is taken after the yes, and nothing runs without it.
struct Guarded<'a> {
    dir: &'a Path,
    guard: Option<Guard>,
    failed: Option<io::Error>,
}

impl Approver for Guarded<'_> {
    fn approve(&mut self, prompt: &str) -> bool {
        if !Terminal.approve(prompt) {
            return false;
        }
        match Guard::start(self.dir) {
            Ok(guard) => self.guard = Some(guard),
            Err(e) => self.failed = Some(e),
        }
        self.guard.is_some()
    }
}

/// Every check that can fail comes before the prompt, and runs nothing.
/// `approved` is set once the person has said yes.
fn run_steps(
    db: &Path,
    grants: &Path,
    dir: &Path,
    plan: &SetupPlan,
    approved: &mut bool,
) -> Outcome {
    let steps: &[Step] = &plan.steps;
    if steps.is_empty() {
        return Err("nothing to run".into());
    }
    sandbox::available().map_err(|why| format!("steps only run in a bubblewrap sandbox; {why}"))?;
    let dir = &fs::canonicalize(dir)?;
    let home = under_home("").ok_or("HOME is not set")?;
    let home = fs::canonicalize(home)?;
    let all = search_path(dir);
    let dirs = sandbox_path(&all, &home);
    let (mut missing, mut hidden) = (Vec::new(), Vec::new());
    let programs = steps
        .iter()
        .map(|step| step.argv[0])
        // Made in the project, by the project or an earlier step.
        .filter(|p| !p.starts_with("./") && !p.starts_with(".venv/"))
        .map(|p| (p, true));
    let tools = plan.tools.iter().map(|t| (&*t.name, false));
    for (name, needed) in programs.chain(tools) {
        if find(name, &dirs, dir, Some(&home)).is_some() {
            continue;
        }
        let list = match find(name, &all, dir, None) {
            Some(_) => &mut hidden,
            None if needed => &mut missing,
            None => continue,
        };
        if !list.contains(&name) {
            list.push(name);
        }
    }
    let mut why = Vec::new();
    if !missing.is_empty() {
        why.push(format!("not installed: {}", missing.join(", ")));
    }
    if !hidden.is_empty() {
        why.push(format!("{HIDDEN}: {}", hidden.join(", ")));
    }
    if !why.is_empty() {
        return Err(why.join("; ").into());
    }
    let calls: Vec<ToolCall> = steps
        .iter()
        .map(|step| ToolCall::SetupStep {
            dir: dir.clone(),
            argv: step.argv.iter().map(|a| a.to_string()).collect(),
            network: step.network,
        })
        .collect();
    // Planned once before the ledger is made, so a refusal leaves no file.
    let Some(g) = load_grants(grants, db)? else {
        return Ok(false);
    };
    Broker::new(g).plan(calls.clone())?;
    let cache = cache_for(&home, dir);
    sandbox::check(dir, &cache)?;
    for limit in RUN_LIMITS {
        say!("{limit}");
    }
    say!(
        "HOME for the steps, where cargo and go put libraries, is {}; a run outside \
         MOSAIC fetches them again.",
        escape(cache.as_os_str().as_bytes())
    );
    at_terminal()?;

    let store = open_ledger(db)?;
    if store.lock.is_none() {
        return Err(BUSY.into());
    }
    // Loaded again now that the ledger exists and its real path is known.
    let Some(g) = load_grants(grants, db)? else {
        return Ok(false);
    };
    let ex = Executor::new(Broker::new(g), store.ledger).with_steps(StepEnv {
        cache,
        home,
        path: dirs,
        tools: Vec::new(),
    });
    let plan = ex.broker().plan(calls)?;
    let total = steps.len();
    let lines = RefCell::new(Lines::default());
    let mut approver = Guarded {
        dir,
        guard: None,
        failed: None,
    };
    let report = ex.run_plan_with(
        &plan,
        &mut approver,
        &mut |bytes| lines.borrow_mut().push(bytes),
        &mut |i| {
            *approved = true;
            lines.borrow_mut().flush();
            say!("Step {} of {total}: {}", i + 1, steps[i].argv.join(" "));
        },
    );
    if let Some(e) = approver.failed {
        return Err(e.into());
    }
    let report = report?;
    if let Some(guard) = approver.guard {
        guard.done();
    }
    lines.borrow_mut().flush();
    say!("{} of {total} step(s) done.", report.done.len());
    match report.failed {
        None => Ok(true),
        Some((i, e)) => {
            complain!(
                "mosaic: step {} ({}) failed: {}; later steps were not run",
                i + 1,
                steps[i].argv.join(" "),
                escape(e.to_string().as_bytes())
            );
            Ok(false)
        }
    }
}

/// Whether `name` can be nothing but one package in an install command.
fn is_package(name: &str) -> bool {
    let plain = |b: u8| b.is_ascii_lowercase() || b.is_ascii_digit();
    (1..=64).contains(&name.len())
        && name.bytes().next().is_some_and(plain)
        && name.bytes().all(|b| plain(b) || b"+.-".contains(&b))
        // apt-get removes `x-`, and installs `x.deb` from the folder it is run in.
        && !["-", ".deb", ".rpm"].iter().any(|end| name.ends_with(end))
}

/// Adds the model's items to the groups, each marked and with its file.
fn suggested(
    plan: &SetupPlan,
    found: &Findings,
    dir: &Path,
    dirs: &[PathBuf],
    needs: &mut Vec<String>,
    for_you: &mut Vec<String>,
) {
    let install = MANAGERS
        .iter()
        // Run by the person, outside the sandbox.
        .find(|(tool, _)| find(tool, dirs, dir, None).is_some());
    for item in &found.items {
        let mut file = item.file.clone();
        if !item.named {
            file.push_str(", which does not name it");
        }
        let line = match &item.report {
            Report::Dependency {
                kind,
                name,
                version,
                ..
            } => {
                let name = &one_line(name);
                let lower = name.to_lowercase();
                if plan.tools.iter().any(|t| t.name == alias(&lower)) {
                    continue;
                }
                let what = match version.as_deref().filter(|v| plain_version(v)) {
                    Some(version) => format!("{name} {version}"),
                    None => name.clone(),
                };
                let kind_name = match kind {
                    Kind::Tool => "tool",
                    Kind::Library => "library",
                    Kind::System => "system or service",
                };
                needs.push(format!("  {what:<18} {kind_name}, {MARK}  ({file})"));
                match install {
                    Some((_, words)) if item.named && *kind == Kind::System && is_package(name) => {
                        format!("sudo {words} {name}")
                    }
                    _ => continue,
                }
            }
            Report::Setting { key, .. } => {
                if !is_key(key)
                    // Every shell has these.
                    || ["HOME", "PATH"].contains(&key.as_str())
                    || plan.env_keys.contains(key)
                    || plan.settings.iter().any(|s| s.key == *key)
                {
                    continue;
                }
                format!("{}: {key}", env_action(plan))
            }
            Report::Note { text, .. } => format!("AI note: {}", one_line(text)),
        };
        for_you.push(format!("  {line}, {MARK}  ({file})"));
    }
}

fn one_line(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn env_action(plan: &SetupPlan) -> &'static str {
    match plan.env_partial {
        true => "Check in .env (could not be fully read)",
        false => "Set in .env",
    }
}

/// What the model did not look at, or could not finish.
fn not_checked(found: &Findings) -> Vec<String> {
    let mut notes = Vec::new();
    let late = found.failed.is_none() && found.stopped == Some(Stop::Time);
    let used = !(found.read.is_empty() && (late || found.failed.is_some()));
    match &found.failed {
        Some(why) if !used => notes.push(format!(
            "The local model was not used ({why}): README, Dockerfile and code were not checked"
        )),
        Some(why) => notes.push(format!(
            "The local model stopped ({why}): its findings are incomplete"
        )),
        None if !used => notes.push(
            "The local model was not used (time limit reached): README, Dockerfile and code \
             were not checked"
                .into(),
        ),
        None => {
            let mut given = found.read[..found.read.len().min(NAMED)].join(", ");
            if found.read.len() > NAMED {
                given.push_str(&format!(" and {} more", found.read.len() - NAMED));
            }
            if given.is_empty() {
                given.push_str("no files");
            }
            notes.push(format!(
                "The local model was given all or part of: {given}; other files were not read"
            ));
            notes.push("AI findings can miss things".into());
        }
    }
    if used && found.items.is_empty() && found.dropped == 0 {
        notes.push("It reported nothing".into());
    }
    if used {
        let s = |n| if n == 1 { " was" } else { "s were" };
        let at_least = if found.cut { "at least " } else { "" };
        let skipped = BUILT.join(", ");
        notes.push(format!(
            "{} file{} searched for settings and services; {at_least}{} could not be, \
             and {} matching line{} not shown to the model; excluded files and folders \
             named {skipped} were not searched",
            found.scanned,
            s(found.scanned),
            found.unscanned,
            found.hidden,
            s(found.hidden)
        ));
    }
    if let Some(stop) = found.stopped.filter(|_| used) {
        let limit = match stop {
            Stop::Rounds => "round",
            Stop::Bytes => "size",
            Stop::Time => "time",
        };
        notes.push(format!("The local model reached its {limit} limit"));
    }
    if found.dropped > 0 {
        notes.push(format!(
            "{} AI suggestion(s) were left out: they named a file that was not read, or a \
             setting that the file does not name",
            found.dropped
        ));
    }
    notes
}

/// The folders of `all` that the sandbox mounts.
fn sandbox_path(all: &[PathBuf], home: &Path) -> Vec<PathBuf> {
    let seen = |dir: &&PathBuf| sandbox::visible(dir, home);
    all.iter().filter(seen).cloned().collect()
}

/// `sandbox` is the home folder when the steps are about to run.
fn render(
    plan: &SetupPlan,
    found: &Findings,
    dir: &Path,
    run: bool,
    sandbox: Option<&Path>,
) -> Vec<String> {
    let row = |what: &str, how: &str, source: &str| format!("  {what:<18} {how:<32} ({source})");
    let mut needs = Vec::new();
    let mut for_you = Vec::new();
    let all = search_path(dir);
    let dirs = match sandbox {
        Some(home) => sandbox_path(&all, home),
        None => all.clone(),
    };
    for tool in &plan.tools {
        let wanted = tool.wanted.as_deref();
        let exact = wanted.filter(|w| w.bytes().all(|b| b.is_ascii_digit() || b == b'.'));
        let range = wanted.filter(|_| exact.is_none());
        let name = match exact {
            Some(version) => format!("{} {version}", tool.name),
            None => tool.name.to_string(),
        };
        let found = installed(&tool.name, &dirs, dir, sandbox);
        let hidden = matches!(found, Installed::Missing)
            && sandbox.is_some()
            && find(&tool.name, &all, dir, None).is_some();
        // A name from `.tool-versions` may not be that of its program.
        let guess = matches!(found, Installed::Missing) && !hidden && !known(&tool.name);
        let mut install = matches!(found, Installed::Missing) && !hidden && !guess;
        let how = match &found {
            Installed::Missing if hidden => HIDDEN.to_string(),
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
            let mut line = row(&what, how, &step.source);
            // The editable install (`-e .`) has not been.
            if !TESTED.contains(&step.argv[0]) || step.argv.contains(&"-e") {
                line.push_str(" not tested yet");
            }
            line
        })
        .collect();
    // One line for each file that lists missing settings.
    let unset: Vec<_> = plan.settings.iter().filter(|s| !s.present).collect();
    for group in unset.chunk_by(|a, b| a.source == b.source) {
        let keys: Vec<&str> = group.iter().map(|s| s.key.as_str()).collect();
        let source = group[0].source;
        let what = env_action(plan);
        for_you.push(format!("  {what}: {}  ({source})", keys.join(", ")));
    }
    for start in &plan.start {
        let argv = start.argv.join(" ");
        for_you.push(format!("  Start with: {argv}  ({})", start.source));
    }
    suggested(plan, found, dir, &all, &mut needs, &mut for_you);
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
    unknown.extend(not_checked(found));
    let unknown = unknown.iter().map(|note| format!("  {note}")).collect();

    let mut lines = Vec::new();
    for (title, group) in [
        ("Needs", needs),
        (
            if run {
                "Steps"
            } else {
                "Steps (not run; add --run)"
            },
            steps,
        ),
        ("For you", for_you),
        ("Not determined", unknown),
    ] {
        if !group.is_empty() {
            lines.push(title.to_string());
            lines.extend(group);
        }
    }
    if !run {
        lines.push("Nothing was changed.".to_string());
    }
    lines
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn limits_dropped_items_and_long_lists_are_worded() {
        let found = Findings {
            read: (0..12).map(|i| format!("f{i}")).collect(),
            stopped: Some(Stop::Bytes),
            dropped: 2,
            unscanned: 3,
            cut: true,
            ..Findings::default()
        };
        let notes = not_checked(&found).join("\n");
        for part in [
            "f9 and 2 more;",
            "at least 3 could not be",
            "folders named target, vendor, dist, build were not searched",
            "reached its size limit",
            "2 AI suggestion(s) were left out",
        ] {
            assert!(notes.contains(part), "{part}: {notes}");
        }
        assert!(!notes.contains("It reported nothing"), "{notes}");
    }

    // The time limit is fixed, so the command line cannot reach this.
    #[test]
    fn out_of_time_before_the_first_call_is_not_used() {
        let found = Findings {
            stopped: Some(Stop::Time),
            ..Findings::default()
        };
        assert_eq!(
            not_checked(&found),
            ["The local model was not used (time limit reached): \
              README, Dockerfile and code were not checked"]
        );
    }
}
