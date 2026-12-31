//! `mosaic setup`: says what a project needs and how to set it up. Nothing in
//! it is run without `--run`; only installed tools are asked for their version.

use crate::explain::{explain, keep, Failure};
use crate::guard::Guard;
use crate::install::{self, Need};
use crate::{
    ask, at_terminal, load_grants, open_ledger, under_home, with_flags, Outcome, Terminal, BUSY,
};
use mosaic_broker::settings::{self, Settings};
use mosaic_broker::{escape, Approver, Broker, Declined};
use mosaic_contracts::{Kind, Report, ToolCall, MISE_VERSION};
use mosaic_executor::mise::Mise;
use mosaic_executor::tools::{fits, request, want, Choice, Want};
use mosaic_executor::{sandbox, ExecError, Executor, StepEnv};
use mosaic_model::{Model, Ollama};
use mosaic_planner::findings::{scan, Findings, BUILT};
use mosaic_planner::setup::{alias, detect, is_key, known, plain_version, SetupPlan, Step};
use mosaic_planner::{Limits, Stop};
use sha2::{Digest, Sha256};
use std::cell::RefCell;
use std::collections::VecDeque;
use std::error::Error;
use std::fmt::Display;
use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::net::SocketAddr;
use std::os::unix::ffi::OsStrExt;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::{Command, ExitStatus, Stdio};
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant};

/// Time and output one version check may take.
const WAIT: Duration = Duration::from_secs(5);
const OUTPUT: u64 = 4096;
pub(crate) const MARK: &str = "suggested by AI, check this";
/// Files named in the line that says what the model was given.
const NAMED: usize = 10;
/// Programs whose steps have been run in the sandbox for real.
const TESTED: &[&str] = &[
    "cargo",
    "python3",
    ".venv/bin/pip",
    "npm",
    "bundle",
    "go",
    "mvn",
];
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
/// Said too when something is installed.
const INSTALL_LIMIT: &str = "Installed tools come from their publishers through mise, and code \
     in one tool can change other tools MOSAIC installed.";
/// Output held while waiting for the end of a line.
const LONGEST: usize = 64 * 1024;
const HIDDEN: &str = "installed, but not visible in the sandbox";
/// Package managers, and the words that install with each.
pub(crate) const MANAGERS: [(&str, &str); 3] = [
    ("apt-get", "apt-get install"),
    ("dnf", "dnf install"),
    ("pacman", "pacman -S"),
];

pub(crate) enum Installed {
    Missing,
    /// The version, if it was asked for and could be read.
    Found(Option<String>),
}

/// The absolute folders of `PATH` outside `avoid` and MOSAIC's tools, with links
/// resolved. Programs are looked up here, outside the sandbox, and it is the only
/// `PATH` they are given.
pub(crate) fn search_path(avoid: &Path) -> Vec<PathBuf> {
    let path = std::env::var_os("PATH").unwrap_or_default();
    let ours = under_home("").and_then(|home| fs::canonicalize(Mise::new(&home).tools()).ok());
    std::env::split_paths(&path)
        .filter(|dir| dir.is_absolute())
        .filter_map(|dir| fs::canonicalize(dir).ok())
        // A `:` cannot be written in `PATH`.
        .filter(|dir| !dir.starts_with(avoid) && !dir.as_os_str().as_bytes().contains(&b':'))
        // MOSAIC runs what is in there only in the sandbox.
        .filter(|dir| !ours.as_ref().is_some_and(|ours| dir.starts_with(ours)))
        .collect()
}

/// `tool` in `dirs`; with `sandbox`, the home folder, only where steps see it.
pub(crate) fn find(
    tool: &str,
    dirs: &[PathBuf],
    avoid: &Path,
    sandbox: Option<&Path>,
) -> Option<PathBuf> {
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

/// Whether the Python `file` cannot make virtual environments, as on Debian and
/// Ubuntu without their `venv` package. Only exit code 1 says so.
pub(crate) fn lacks_venv(file: &Path, dirs: &[PathBuf]) -> bool {
    // `-I`: neither the folder nor the environment adds to what it imports.
    let args = ["-I", "-c", "import ensurepip"];
    probe(file, dirs, &args, false).is_some_and(|(status, _)| status.code() == Some(1))
}

/// Runs `file` in `/` with `dirs` as PATH, for at most [`WAIT`]. Its exit status,
/// and the start of its standard output or, with `errors`, of its standard error.
fn probe(
    file: &Path,
    dirs: &[PathBuf],
    args: &[&str],
    errors: bool,
) -> Option<(ExitStatus, Option<Vec<u8>>)> {
    let mut command = Command::new(file);
    command
        // A script's `#!/usr/bin/env x` must not find `x` in the project.
        .env("PATH", std::env::join_paths(dirs).ok()?)
        .args(args)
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
    if errors {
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
    Some((status?, head))
}

fn version(tool: &str, file: PathBuf, dirs: &[PathBuf]) -> Option<String> {
    let arg = match tool {
        "go" | "zig" => "version",
        "java" => "-version",
        _ => "--version",
    };
    let (status, head) = probe(&file, dirs, &[arg], tool == "java")?;
    // A failing command's message may hold some other number.
    if !status.success() {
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
    flags: &[(&str, &Path)],
) -> Outcome {
    let Settings { ai, offline } = Settings::load(&settings::path_beside(grants))?;
    let Some((_, scope, _)) = ask::scoped(db, grants, dir)? else {
        return Ok(false);
    };
    let plan = detect(&scope);
    // None with AI off.
    let mut model = ai.then(|| Ollama::new(server, model)).transpose()?;
    let limits = Limits {
        rounds: 12,
        time: Duration::from_secs(300),
        ..Limits::default()
    };
    let found = model
        .as_mut()
        .map(|model| scan(model, &scope, &limits, &mut |line| say!("{line}")));
    // Without a usable HOME, `run_steps` refuses.
    let home = under_home("").and_then(|home| fs::canonicalize(home).ok());
    let lines = render(
        &plan,
        found.as_ref(),
        scope.dir(),
        run,
        home.as_deref(),
        offline,
    );
    for line in lines {
        // Much of this is from the project's files.
        say!("{}", escape(line.as_bytes()));
    }
    if !run {
        return Ok(true);
    }
    let mut approved = false;
    let mut failure = None;
    let outcome = run_steps(
        db,
        grants,
        scope.dir(),
        &plan,
        flags,
        offline,
        &mut approved,
        &mut failure,
    );
    if !approved {
        say!("Nothing was changed.");
    }
    // Here the ledger is no longer locked, however long the model takes.
    if let Some(failure) = failure {
        let model = model.as_mut().map(|model| model as &mut dyn Model);
        explain(&failure, model, &scope, &search_path(scope.dir()));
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

type Opened = (Executor, Option<File>);

/// What runs calls, and the ledger's lock, to be held as long. `None` as
/// `load_grants`.
fn executor(db: &Path, grants: &Path, home: &Path) -> Result<Option<Opened>, Box<dyn Error>> {
    let store = open_ledger(db)?;
    if store.lock.is_none() {
        return Err(BUSY.into());
    }
    // Loaded again now that the ledger exists and its real path is known.
    let Some(g) = load_grants(grants, db)? else {
        return Ok(None);
    };
    let ex = Executor::new(Broker::new(g), store.ledger).with_mise(Mise::new(home));
    Ok(Some((ex, store.lock)))
}

fn remove_hint(id: impl Display, flags: &[(&str, &Path)]) {
    let command = format!("Remove it with: mosaic undo {id}");
    say!("{}", with_flags(command, flags));
}

/// Downloads mise itself, after the broker's prompt for it.
fn fetch_mise(ex: &Executor, dir: &Path, flags: &[(&str, &Path)]) -> Result<(), Box<dyn Error>> {
    let plan = ex
        .broker()
        .plan(vec![tool_install(dir, "mise", MISE_VERSION)])?;
    let lines = RefCell::new(Lines::default());
    let report = ex.run_plan_with(
        &plan,
        &mut Terminal,
        &mut |bytes| lines.borrow_mut().push(bytes),
        &mut |_| {},
    )?;
    lines.borrow_mut().flush();
    if let Some((_, e)) = report.failed {
        return Err(format!("mise could not be fetched: {e}").into());
    }
    report.done.iter().for_each(|id| remove_hint(id, flags));
    Ok(())
}

fn tool_install(dir: &Path, tool: &str, version: &str) -> ToolCall {
    ToolCall::ToolInstall {
        dir: dir.to_path_buf(),
        tool: tool.into(),
        version: version.into(),
    }
}

/// Every check that can fail comes before the first prompt, and runs nothing.
/// `approved` is set once something was done after a yes, and `failure` when a
/// step or an install fails. `offline` is what the plan was printed with.
#[allow(clippy::too_many_arguments)] // two are results, the rest what `run` was given
fn run_steps(
    db: &Path,
    grants: &Path,
    dir: &Path,
    plan: &SetupPlan,
    flags: &[(&str, &Path)],
    offline: bool,
    approved: &mut bool,
    failure: &mut Option<Failure>,
) -> Outcome {
    let steps: &[Step] = &plan.steps;
    let plan_starts = &plan.start;
    if steps.is_empty() {
        return Err("nothing to run".into());
    }
    sandbox::available().map_err(|why| format!("steps only run in a bubblewrap sandbox; {why}"))?;
    let dir = &fs::canonicalize(dir)?;
    let home = under_home("").ok_or("HOME is not set")?;
    let home = fs::canonicalize(home)?;
    let all = search_path(dir);
    let dirs = sandbox_path(&all, &home);
    let mise = Mise::new(&home);
    let needs = install::assess(plan, &all, &dirs, dir, Some(&home), Some(mise.tools()));
    let (mut missing, mut hidden) = (Vec::new(), Vec::new());
    let programs = steps
        .iter()
        .map(|step| step.argv[0])
        // Made in the project, by the project or an earlier step.
        .filter(|p| !p.starts_with("./") && !p.starts_with(".venv/"))
        .map(|p| (p, true));
    let tools = plan.tools.iter().map(|t| (&*t.name, false));
    for (name, needed) in programs.chain(tools) {
        if install::provides(plan, &needs, name) || find(name, &dirs, dir, Some(&home)).is_some() {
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
    let (mut tools, lookups) = install::split(plan, &needs, mise.tools());
    // Loaded before any plan, so that offline is said in setup's own words. The
    // broker refuses these calls too.
    let Some(mut g) = load_grants(grants, db)? else {
        return Ok(false);
    };
    // Turned off since the plan said "blocked", it still blocks this run.
    g.set_offline(offline || g.offline());
    if g.offline() {
        let mut names: Vec<String> = lookups.iter().map(|l| l.name.clone()).collect();
        let network = steps.iter().enumerate().filter(|(_, s)| s.network);
        names.extend(network.map(|(i, s)| format!("step {} ({})", i + 1, s.argv.join(" "))));
        if !names.is_empty() {
            complain!(
                "mosaic: offline is on, and these need the network: {}; nothing was run. \
                 Turn it off with: {}",
                escape(names.join(", ").as_bytes()),
                with_flags("mosaic privacy offline off".into(), flags)
            );
            return Ok(false);
        }
    }
    let looked_up = !lookups.is_empty();
    let fetch = looked_up && !mise.present();
    if fetch {
        mise.can_fetch()?;
    }
    // Planned once before the ledger is made, so a refusal leaves no file. The
    // grants do not depend on the versions, which are not known yet.
    let fetched = fetch.then(|| tool_install(dir, "mise", MISE_VERSION));
    let unknown = lookups.iter().map(|l| tool_install(dir, &l.name, "0"));
    Broker::new(g).plan(
        fetched
            .into_iter()
            .chain(unknown)
            .chain(calls.clone())
            .collect(),
    )?;
    let cache = cache_for(&home, dir);
    sandbox::check(dir, &cache)?;

    let mut ex = None;
    let mut installs = Vec::new();
    if !lookups.is_empty() {
        at_terminal()?;
        let requests: Vec<String> = lookups.iter().map(|l| request(&l.name, &l.want)).collect();
        say!(
            "To look up: {}, at the tools' publishers and mise's version server.",
            requests.join(", ")
        );
        // A ledger that is there is locked now, so a busy one is said before
        // any yes; one that is not is made only after it.
        if fetch || db.try_exists()? {
            ex = executor(db, grants, &home)?;
            if ex.is_none() {
                return Ok(false);
            }
        }
        match &ex {
            Some((ex, _)) if fetch => {
                say!("Yes downloads mise and looks these up.");
                let fetched = fetch_mise(ex, dir, flags);
                // Unpacked is a change, whatever failed after.
                *approved = mise.present();
                fetched?;
            }
            _ => {
                if !Terminal.approve("Look up these versions now? Nothing is installed yet.\n") {
                    return Err(Declined.into());
                }
            }
        }
        installs = install::look_up(&mise, lookups, &mut tools)?;
    }

    for limit in RUN_LIMITS {
        say!("{limit}");
    }
    if !installs.is_empty() {
        say!("{INSTALL_LIMIT}");
    }
    say!(
        "HOME for the steps, where cargo and go put libraries, is {}; a run outside \
         MOSAIC fetches them again.",
        escape(cache.as_os_str().as_bytes())
    );
    at_terminal()?;

    let (ex, _lock) = match ex {
        Some(ex) => ex,
        None => match executor(db, grants, &home)? {
            Some(ex) => ex,
            None => return Ok(false),
        },
    };
    let calls = installs
        .iter()
        .map(|(name, version)| tool_install(dir, name, version))
        .chain(calls)
        .collect();
    tools.extend(installs.iter().cloned());
    let ex = ex.with_steps(StepEnv {
        cache,
        home,
        path: dirs,
        tools: tools.clone(),
    });
    let plan = ex.broker().plan(calls)?;
    let (first, total) = (installs.len(), steps.len());
    let lines = RefCell::new(Lines::default());
    // The end of the running call's output, to explain a failure from.
    let tail = RefCell::new(VecDeque::new());
    let mut approver = Guarded {
        dir,
        guard: None,
        failed: None,
    };
    let report = ex.run_plan_with(
        &plan,
        &mut approver,
        &mut |bytes| {
            lines.borrow_mut().push(bytes);
            keep(&mut tail.borrow_mut(), bytes);
        },
        &mut |i| {
            *approved = true;
            tail.borrow_mut().clear();
            lines.borrow_mut().flush();
            match installs.get(i) {
                Some((name, version)) => say!("Installing {name} {version}"),
                None => {
                    let i = i - first;
                    say!("Step {} of {total}: {}", i + 1, steps[i].argv.join(" "));
                }
            }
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
    let done = report.done.len().saturating_sub(first);
    say!("{done} of {total} step(s) done.");
    for id in report.done.iter().take(first) {
        remove_hint(id, flags);
    }
    let Some((i, e)) = report.failed else {
        // The plan could not name the copies that were looked up after it.
        for start in plan_starts.iter().filter(|_| looked_up) {
            let start = install::start_command(&start.argv, mise.tools(), &tools);
            if start.starts_with("PATH=") {
                say!("Start with: {start}");
            }
        }
        return Ok(true);
    };
    let why = escape(e.to_string().as_bytes());
    match installs.get(i) {
        Some((name, version)) => {
            complain!("mosaic: installing {name} {version} failed: {why}; no step was run")
        }
        None => {
            let i = i - first;
            complain!(
                "mosaic: step {} ({}) failed: {why}; later steps were not run",
                i + 1,
                steps[i].argv.join(" ")
            );
        }
    }
    if let ExecError::StepFailed(status) | ExecError::InstallFailed(status) = e {
        let mut output = Vec::from(tail.into_inner());
        let step = i.checked_sub(first).map(|i| &steps[i]);
        if step.is_none() {
            // mise's own error may say what its output does not. It goes first,
            // as the last match counts and a real line is better evidence.
            output.splice(..0, format!("{status}\n").into_bytes());
        }
        *failure = Some(Failure {
            argv: step.map(|step| step.argv.clone()),
            network: step.is_none_or(|step| step.network),
            status,
            output,
        });
    }
    Ok(false)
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

/// `home` is None without a usable HOME.
fn render(
    plan: &SetupPlan,
    found: Option<&Findings>,
    dir: &Path,
    run: bool,
    sandbox_home: Option<&Path>,
    offline: bool,
) -> Vec<String> {
    // Only when the steps are about to run does what the sandbox sees count.
    let sandbox = sandbox_home.filter(|_| run);
    let row = |what: &str, how: &str, source: &str| format!("  {what:<18} {how:<32} ({source})");
    let mut needs = Vec::new();
    let mut for_you = Vec::new();
    let all = search_path(dir);
    let dirs = match sandbox {
        Some(home) => sandbox_path(&all, home),
        None => all.clone(),
    };
    let tools = sandbox_home.map(|home| Mise::new(home).tools().to_path_buf());
    let needs_of = install::assess(plan, &all, &dirs, dir, sandbox, tools.as_deref());
    // Without steps, `--run` installs nothing.
    let runs = !plan.steps.is_empty();
    let (ours, lookups) = match &tools {
        Some(tools) => install::split(plan, &needs_of, tools),
        None => Default::default(),
    };
    // Offline, nothing is looked up, so the copies there are have the last word.
    let pending = runs && !lookups.is_empty() && !offline;
    let ours = if pending { Vec::new() } else { ours };
    for (tool, need) in plan.tools.iter().zip(needs_of) {
        let Need {
            found,
            hidden,
            choice,
            no_venv,
        } = need;
        let wanted = tool.wanted.as_deref();
        let exact = wanted.filter(|w| w.bytes().all(|b| b.is_ascii_digit() || b == b'.'));
        let range = wanted.filter(|_| exact.is_none());
        let name = match exact {
            Some(version) => format!("{} {version}", tool.name),
            None => tool.name.to_string(),
        };
        // A name from `.tool-versions` may not be that of its program.
        let guess = matches!(found, Installed::Missing) && !hidden && !known(&tool.name);
        let mut install = matches!(found, Installed::Missing) && !hidden && !guess;
        let own = install::own_want(tool);
        let how = match &found {
            Installed::Missing if hidden => HIDDEN.to_string(),
            Installed::Missing if guess => "not checked".to_string(),
            Installed::Missing => "missing".to_string(),
            Installed::Found(None) => "installed: version not checked".to_string(),
            Installed::Found(Some(has)) => {
                install = match choice {
                    Some(_) => !fits(&own, has),
                    // As it cannot be installed, only an exact version is judged.
                    None => exact.is_some_and(|w| !fits(&want(Some(w)), has)),
                };
                let differs = if install { ", differs" } else { "" };
                format!("installed: {has}{differs}")
            }
        };
        // Without `--run` the search did not ask what the sandbox sees.
        let unseen = !run
            && runs
            && matches!(found, Installed::Found(_))
            && sandbox_home.is_some_and(|home| {
                let seen = sandbox_path(&all, home);
                find(&tool.name, &seen, dir, Some(home)).is_none()
            });
        let mut how = match (range, &found) {
            (Some(range), Installed::Found(Some(has))) => format!("wants {range}, has {has}"),
            (Some(range), _) => format!("wants {range}, {how}"),
            (None, _) => how,
        };
        if let Some(Choice::Ours(version)) = &choice {
            how = format!("installed by MOSAIC: {version}");
        } else {
            if choice.is_some() && own == Want::Unjudged {
                how.push_str(", version not judged");
            }
            if no_venv {
                how.push_str(", cannot make virtual environments");
            }
            if unseen {
                how.push_str(", not visible in the sandbox");
            }
            let by_run = runs && choice == Some(Choice::Install);
            if by_run {
                how.push_str(match offline {
                    true => "; not installed: offline is on",
                    false => "; --run installs it",
                });
            }
            // Offline, what `--run` would install is left to the person.
            if (by_run && offline) || (!by_run && install) {
                for_you.push(format!("  Install {name}"));
            }
        }
        needs.push(row(&name, &how, &tool.source));
    }
    let steps: Vec<String> = plan
        .steps
        .iter()
        .enumerate()
        .map(|(i, step)| {
            let what = format!("{}. {}", i + 1, step.argv.join(" "));
            let how = match (step.network, offline) {
                (true, true) => "needs network, blocked: offline is on",
                (true, false) => "network, cannot be undone",
                (false, _) => "cannot be undone",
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
        let argv = install::start_command(&start.argv, tools.as_deref().unwrap_or(dir), &ours);
        let later = if pending {
            "; --run prints the full command"
        } else {
            ""
        };
        for_you.push(format!("  Start with: {argv}  ({}){later}", start.source));
    }
    if let Some(found) = found {
        suggested(plan, found, dir, &all, &mut needs, &mut for_you);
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
    let ai_off = || vec!["AI is off: README, Dockerfile and code were not checked".into()];
    unknown.extend(found.map_or_else(ai_off, not_checked));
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
