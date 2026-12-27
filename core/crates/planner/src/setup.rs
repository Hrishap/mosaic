//! What a project needs, told from the names and a few of the files at its top.
//! Nothing is run and no command is taken from a file's text.

use crate::files;
use crate::scope::{Refusal, Scope};
use mosaic_broker::escape;
use serde_json::Value;
use std::borrow::Cow;
use std::collections::BTreeMap;
use std::ffi::OsString;
use std::os::unix::ffi::OsStrExt;
use std::path::Path;

/// Bytes of a project file that are read.
const CAP: usize = 256 * 1024;
/// Lines of `.tool-versions` that are read.
const LINES: usize = 64;
/// Bytes and keys taken from one env file.
const ENV_CAP: usize = 64 * 1024;
const KEYS: usize = 100;
/// The files that list the settings a project wants; `.env` holds them.
const EXAMPLES: [&str; 3] = [".env.example", ".env.sample", ".env.template"];

#[derive(Debug)]
pub struct Tool {
    pub name: Cow<'static, str>,
    pub wanted: Option<String>,
    pub source: String,
}

#[derive(Debug)]
pub struct Step {
    pub argv: Vec<&'static str>,
    pub network: bool,
    pub source: String,
}

#[derive(Debug)]
pub struct Start {
    pub argv: Vec<&'static str>,
    pub source: String,
}

#[derive(Debug)]
pub struct Setting {
    pub key: String,
    pub source: &'static str,
    pub present: bool,
}

#[derive(Debug, Default)]
pub struct SetupPlan {
    pub tools: Vec<Tool>,
    pub steps: Vec<Step>,
    pub start: Vec<Start>,
    pub settings: Vec<Setting>,
    /// Already safe to print.
    pub undetermined: Vec<String>,
}

struct Rule {
    /// Any one of these names; `*.x` matches by suffix.
    markers: &'static [&'static str],
    /// Only the first rule of a group that matches applies.
    group: &'static str,
    tools: &'static [&'static str],
    /// The command, and whether it uses the network.
    steps: &'static [(&'static [&'static str], bool)],
    /// The first that may be used.
    start: &'static [&'static [&'static str]],
    /// A file that must be there for `start`.
    start_needs: &'static str,
}

const R: Rule = Rule {
    markers: &[],
    group: "",
    tools: &[],
    steps: &[],
    start: &[],
    start_needs: "",
};

/// Rules of this group need a readable `package.json`, and use only the
/// scripts it has.
const JS: &str = "js";
/// Applies only when no other rule did.
const LAST: &str = "last";

const RULES: &[Rule] = &[
    Rule {
        markers: &["pnpm-lock.yaml"],
        group: JS,
        tools: &["node", "pnpm"],
        steps: &[
            (&["pnpm", "install", "--frozen-lockfile"], true),
            (&["pnpm", "run", "build"], false),
        ],
        start: &[&["pnpm", "run", "dev"], &["pnpm", "start"]],
        ..R
    },
    Rule {
        markers: &["yarn.lock"],
        group: JS,
        tools: &["node", "yarn"],
        steps: &[
            (&["yarn", "install"], true),
            (&["yarn", "run", "build"], false),
        ],
        start: &[&["yarn", "run", "dev"], &["yarn", "start"]],
        ..R
    },
    Rule {
        markers: &["bun.lock", "bun.lockb"],
        group: JS,
        tools: &["bun"],
        steps: &[
            (&["bun", "install"], true),
            (&["bun", "run", "build"], false),
        ],
        start: &[&["bun", "run", "dev"]],
        ..R
    },
    Rule {
        markers: &["package-lock.json"],
        group: JS,
        tools: &["node"],
        steps: &[(&["npm", "ci"], true), (&["npm", "run", "build"], false)],
        start: &[&["npm", "start"], &["npm", "run", "dev"]],
        ..R
    },
    Rule {
        markers: &["package.json"],
        group: JS,
        tools: &["node"],
        steps: &[
            (&["npm", "install"], true),
            (&["npm", "run", "build"], false),
        ],
        start: &[&["npm", "start"], &["npm", "run", "dev"]],
        ..R
    },
    Rule {
        markers: &["deno.json"],
        tools: &["deno"],
        steps: &[(&["deno", "install"], true)],
        ..R
    },
    Rule {
        markers: &["Cargo.toml"],
        tools: &["cargo"],
        steps: &[(&["cargo", "fetch"], true), (&["cargo", "build"], false)],
        start: &[&["cargo", "run"]],
        ..R
    },
    Rule {
        markers: &["go.mod"],
        tools: &["go"],
        steps: &[
            (&["go", "mod", "download"], true),
            (&["go", "build", "./..."], false),
        ],
        start: &[&["go", "run", "."]],
        start_needs: "main.go",
        ..R
    },
    Rule {
        markers: &["requirements.txt"],
        group: "python",
        tools: &["python3"],
        steps: &[
            (&["python3", "-m", "venv", ".venv"], false),
            (
                &[".venv/bin/pip", "install", "-r", "requirements.txt"],
                true,
            ),
        ],
        ..R
    },
    Rule {
        markers: &["pyproject.toml"],
        group: "python",
        tools: &["python3"],
        steps: &[
            (&["python3", "-m", "venv", ".venv"], false),
            (&[".venv/bin/pip", "install", "-e", "."], true),
        ],
        ..R
    },
    Rule {
        markers: &["pom.xml"],
        tools: &["java", "mvn"],
        steps: &[
            (&["mvn", "dependency:go-offline"], true),
            (&["mvn", "-o", "package"], false),
        ],
        ..R
    },
    Rule {
        markers: &["build.gradle", "build.gradle.kts"],
        tools: &["java", "gradle"],
        steps: &[
            (&["gradle", "dependencies"], true),
            (&["gradle", "build", "--offline"], false),
        ],
        ..R
    },
    Rule {
        markers: &["build.sbt"],
        tools: &["java", "sbt"],
        steps: &[(&["sbt", "compile"], true)],
        start: &[&["sbt", "run"]],
        ..R
    },
    Rule {
        markers: &["Gemfile"],
        tools: &["ruby", "bundle"],
        steps: &[(&["bundle", "install"], true)],
        ..R
    },
    Rule {
        markers: &["composer.json"],
        tools: &["php", "composer"],
        steps: &[(&["composer", "install"], true)],
        ..R
    },
    Rule {
        markers: &["*.sln", "*.csproj", "*.fsproj"],
        tools: &["dotnet"],
        steps: &[
            (&["dotnet", "restore"], true),
            (&["dotnet", "build", "--no-restore"], false),
        ],
        start: &[&["dotnet", "run"]],
        ..R
    },
    Rule {
        markers: &["pubspec.yaml"],
        tools: &["dart"],
        steps: &[(&["dart", "pub", "get"], true)],
        ..R
    },
    Rule {
        markers: &["mix.exs"],
        tools: &["mix"],
        steps: &[(&["mix", "deps.get"], true), (&["mix", "compile"], false)],
        ..R
    },
    Rule {
        markers: &["Package.swift"],
        tools: &["swift"],
        steps: &[
            (&["swift", "package", "resolve"], true),
            (&["swift", "build"], false),
        ],
        start: &[&["swift", "run"]],
        ..R
    },
    Rule {
        markers: &["stack.yaml"],
        group: "haskell",
        tools: &["stack"],
        steps: &[(&["stack", "build"], true)],
        ..R
    },
    Rule {
        markers: &["*.cabal"],
        group: "haskell",
        tools: &["cabal"],
        steps: &[(&["cabal", "build"], true)],
        start: &[&["cabal", "run"]],
        ..R
    },
    Rule {
        markers: &["build.zig"],
        tools: &["zig"],
        steps: &[(&["zig", "build"], false)],
        ..R
    },
    Rule {
        markers: &["CMakeLists.txt"],
        tools: &["cmake"],
        steps: &[
            (&["cmake", "-S", ".", "-B", "build"], false),
            (&["cmake", "--build", "build"], false),
        ],
        ..R
    },
    Rule {
        markers: &["meson.build"],
        tools: &["meson"],
        steps: &[
            (&["meson", "setup", "build"], false),
            (&["meson", "compile", "-C", "build"], false),
        ],
        ..R
    },
    Rule {
        markers: &["Makefile"],
        group: LAST,
        tools: &["make"],
        steps: &[(&["make"], false)],
        ..R
    },
];

/// Files that only say which version is wanted.
const VERSION_FILES: [&str; 4] = [
    ".tool-versions",
    ".nvmrc",
    "rust-toolchain.toml",
    ".ruby-version",
];

/// Whether `tool` is named in the rules; no other name is ever run.
pub fn known(tool: &str) -> bool {
    RULES.iter().any(|r| r.tools.contains(&tool))
}

fn matches(marker: &str, name: &[u8]) -> bool {
    match marker.strip_prefix('*') {
        Some(end) => name.ends_with(end.as_bytes()),
        None => name == marker.as_bytes(),
    }
}

fn is_marker(name: &[u8]) -> bool {
    RULES
        .iter()
        .any(|r| r.markers.iter().any(|m| matches(m, name)))
}

/// The files at the top of the folder that may be read, and the notes so far.
struct Project<'a> {
    scope: &'a Scope,
    files: Vec<OsString>,
    notes: Vec<String>,
}

impl Project<'_> {
    fn has(&self, name: &str) -> bool {
        self.files.iter().any(|f| f == name)
    }

    fn note(&mut self, name: &str, what: &str) {
        self.notes.push(format!("`{name}` {what}"));
    }

    fn text(&mut self, name: &str) -> Option<String> {
        if !self.has(name) {
            return None;
        }
        let read = self
            .scope
            .resolve(name)
            .and_then(|path| files::text(&path, CAP));
        match read {
            Ok((Some(text), false)) => return Some(text),
            Ok((_, true)) => self.note(name, "is too large to be read"),
            Ok((None, false)) => self.note(name, "is not text"),
            Err(why) => self.note(name, &format!("was not read: {why}")),
        }
        None
    }

    fn toml(&mut self, name: &str) -> Option<toml::Table> {
        let parsed = toml::from_str(&self.text(name)?);
        if parsed.is_err() {
            self.note(name, "could not be parsed");
        }
        parsed.ok()
    }

    fn package_json(&mut self) -> Option<Value> {
        let parsed = serde_json::from_str::<Value>(&self.text("package.json")?);
        if !parsed.as_ref().is_ok_and(Value::is_object) {
            self.note("package.json", "could not be parsed");
            return None;
        }
        parsed.ok()
    }

    /// The key names of an env file. Its values go no further than this.
    fn keys(&mut self, name: &'static str) -> Vec<String> {
        let Some(path) = self.scope.env_file(name) else {
            let there = std::fs::symlink_metadata(self.scope.dir().join(name));
            if there.is_ok_and(|m| !m.is_dir()) {
                self.note(name, "was not read");
            }
            return Vec::new();
        };
        let (text, cut) = match files::text(&path, ENV_CAP) {
            Ok((Some(text), cut)) => (text, cut),
            Ok((None, _)) => {
                self.note(name, "is not text");
                return Vec::new();
            }
            Err(why) => {
                self.note(name, &format!("was not read: {why}"));
                return Vec::new();
            }
        };
        if cut {
            self.note(name, "is too large to be read in full");
        }
        let (mut keys, followed) = env_keys(&text);
        if !followed {
            self.note(name, "has a line that could not be followed");
        }
        if keys.len() > KEYS {
            keys.truncate(KEYS);
            self.note(name, &format!("has more than {KEYS} keys"));
        }
        keys.into_iter().map(String::from).collect()
    }

    /// The version `tool` is asked for, as written, and the file that asks.
    fn wanted(&mut self, tool: &str, package: Option<&Value>) -> Option<(String, &'static str)> {
        let (text, file) = match tool {
            "node" if self.has(".nvmrc") => (self.text(".nvmrc"), ".nvmrc"),
            "node" => (
                package
                    .and_then(|p| p["engines"]["node"].as_str())
                    .map(String::from),
                "package.json",
            ),
            "cargo" => {
                let file = "rust-toolchain.toml";
                let channel = self
                    .toml(file)
                    .and_then(|t| Some(t.get("toolchain")?.get("channel")?.as_str()?.into()));
                (channel, file)
            }
            "go" => {
                let line = self.text("go.mod").and_then(|t| {
                    t.lines()
                        .find_map(|l| l.strip_prefix("go "))
                        .and_then(|l| l.split("//").next())
                        .map(String::from)
                });
                (line, "go.mod")
            }
            "python3" => {
                let file = "pyproject.toml";
                let wanted = self
                    .toml(file)
                    .and_then(|t| Some(t.get("project")?.get("requires-python")?.as_str()?.into()));
                (wanted, file)
            }
            "ruby" => (self.text(".ruby-version"), ".ruby-version"),
            _ => (None, ""),
        };
        Some((text?, file))
    }

    /// A tool to list, with its version if it is one that is safe to repeat.
    fn tool(
        &mut self,
        name: Cow<'static, str>,
        wanted: Option<(String, &'static str)>,
        source: String,
    ) -> Tool {
        let Some((text, file)) = wanted else {
            return Tool {
                name,
                wanted: None,
                source,
            };
        };
        let text = text.trim();
        let text = text.strip_prefix('v').unwrap_or(text);
        let plain = (1..=32).contains(&text.len())
            && text
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"._<>=^~*|, -".contains(&b));
        if !plain {
            self.note(file, "asks for a version that was not understood");
        }
        Tool {
            name,
            wanted: plain.then(|| text.to_string()),
            source: file.to_string(),
        }
    }
}

fn is_key(key: &str) -> bool {
    (1..=128).contains(&key.len())
        && !key.starts_with(|c: char| c.is_ascii_digit())
        && key.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
}

/// What follows the quote that closes `text`, `None` if the value goes on.
/// `Err` where dotenv dialects disagree on whether a quote closes.
fn after_quote(text: &str, quote: u8) -> Result<Option<&str>, ()> {
    let mut bytes = text.bytes().enumerate();
    while let Some((i, b)) = bytes.next() {
        if b == b'\\' && quote == b'"' {
            if matches!(bytes.next(), Some((_, b'"'))) && i + 2 == text.len() {
                return Err(());
            }
        } else if b == b'\\' && text[i + 1..].starts_with('\'') {
            return Err(());
        } else if b == quote {
            return Ok(Some(&text[i + 1..]));
        }
    }
    Ok(None)
}

/// Whether an unquoted value may continue: an open bracket or a here-document.
fn goes_on(value: &str) -> bool {
    let count = |set: &[u8]| value.bytes().filter(|b| set.contains(b)).count();
    count(b"([{") != count(b")]}") || value.contains("<<")
}

/// The keys of an env file, and whether it was followed to its end. The first
/// thing not fully understood ends the scan: it could begin a longer value, and
/// a line of a value must never be taken for a key.
fn env_keys(text: &str) -> (Vec<&str>, bool) {
    let mut keys = Vec::new();
    // The quote an earlier line left open.
    let mut open = None;
    for line in text.trim_start_matches('\u{feff}').lines() {
        // Some dialects end a line at a lone `\r`.
        if line.contains('\r') {
            return (keys, false);
        }
        let (quote, value) = match open {
            Some(quote) => (quote, line),
            None => {
                let line = line.trim_start();
                if line.is_empty() || (line.starts_with('#') && !line.contains("-----BEGIN")) {
                    continue;
                }
                let Some((key, value)) = line.split_once('=') else {
                    return (keys, false);
                };
                let key = key.trim_end();
                let key = key.strip_prefix("export ").unwrap_or(key).trim_start();
                let value = value.trim_start();
                // `abc==` is more likely the end of some base64 than a key.
                if !is_key(key) || value.starts_with('=') {
                    return (keys, false);
                }
                match value.bytes().next() {
                    // A command substitution may hold quotes of its own.
                    Some(b'"') if value.contains("$(") => return (keys, false),
                    Some(quote @ (b'"' | b'\'')) => {
                        keys.push(key);
                        (quote, &value[1..])
                    }
                    _ if value.contains(['"', '\'', '`', '\\'])
                        || value.contains("$(")
                        || value.contains("-----BEGIN")
                        || goes_on(value) =>
                    {
                        return (keys, false);
                    }
                    _ => {
                        keys.push(key);
                        continue;
                    }
                }
            }
        };
        if quote == b'"' && value.contains("$(") {
            return (keys, false);
        }
        match after_quote(value, quote) {
            Ok(None) => open = Some(quote),
            Ok(Some(rest))
                if rest.trim().is_empty()
                    || (rest.starts_with(char::is_whitespace)
                        && rest.trim_start().starts_with('#')
                        && !rest.contains("-----BEGIN")) =>
            {
                open = None
            }
            _ => return (keys, false),
        }
    }
    (keys, open.is_none())
}

/// Name and first version of each usable line of `.tool-versions`.
fn tool_versions(text: &str) -> Vec<(&str, &str)> {
    text.lines()
        .take(LINES)
        .filter_map(|line| {
            let mut words = line.split('#').next()?.split_whitespace();
            let (name, version) = (words.next()?, words.next()?);
            let plain = name.len() <= 32
                && name
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b"._-".contains(&b));
            // asdf calls these by its plugin names.
            let name = match name {
                "nodejs" => "node",
                "golang" => "go",
                "python" => "python3",
                "rust" => "cargo",
                other => other,
            };
            plain.then_some((name, version))
        })
        .collect()
}

/// Looks at the top of the folder and one level down.
pub fn detect(scope: &Scope) -> SetupPlan {
    let mut plan = SetupPlan::default();
    let mut p = Project {
        scope,
        files: Vec::new(),
        notes: Vec::new(),
    };
    let top = files::entries(scope.dir()).unwrap_or_else(|why| {
        p.note("./", &format!("was not read: {why}"));
        Vec::new()
    });
    let mut folders = Vec::new();
    let mut extensions: BTreeMap<String, usize> = BTreeMap::new();
    let mut marked = false;
    let mut count = |name: &OsString| {
        if let Some(end) = Path::new(name).extension() {
            *extensions.entry(escape(end.as_bytes())).or_default() += 1;
        }
    };
    for (name, is_dir) in top {
        let resolved = scope.resolve(&name);
        if is_dir {
            match resolved {
                Ok(dir) => folders.push((name, dir)),
                Err(Refusal::Excluded) => {}
                Err(_) => p.note(&format!("{}/", escape(name.as_bytes())), "was not read"),
            }
            continue;
        }
        marked |= is_marker(name.as_bytes());
        match resolved {
            Ok(path) if path.is_file() => {
                count(&name);
                p.files.push(name);
            }
            Ok(_) => {}
            Err(why) => {
                if is_marker(name.as_bytes()) || VERSION_FILES.iter().any(|f| name == *f) {
                    let name = escape(name.as_bytes());
                    p.note(&name, &format!("was not read: {why}"));
                }
            }
        }
    }
    for (folder, dir) in folders {
        let mut project = false;
        let entries = match files::entries(&dir) {
            Ok(entries) => entries,
            Err(Refusal::Excluded) => continue,
            Err(_) => {
                p.note(&format!("{}/", escape(folder.as_bytes())), "was not read");
                continue;
            }
        };
        for (name, is_dir) in entries {
            if !is_dir && !matches!(scope.resolve(dir.join(&name)), Err(Refusal::Excluded)) {
                count(&name);
                project |= is_marker(name.as_bytes());
            }
        }
        if project {
            let folder = escape(folder.as_bytes());
            p.note(&format!("{folder}/"), "has its own project files");
        }
    }

    let package = p.package_json();
    let listed = p.text(".tool-versions").unwrap_or_default();
    if listed.lines().nth(LINES).is_some() {
        p.note(".tool-versions", &format!("was cut at {LINES} lines"));
    }
    let listed = tool_versions(&listed);
    let asked = |name: &str| {
        listed
            .iter()
            .find(|(n, _)| *n == name)
            .map(|(_, v)| (v.to_string(), ".tool-versions"))
    };
    let mut groups = Vec::new();
    for rule in RULES {
        let found = p.files.iter().find(|f| {
            rule.markers
                .iter()
                .any(|marker| matches(marker, f.as_bytes()))
        });
        let Some(source) = found.map(|f| escape(f.as_bytes())) else {
            continue;
        };
        if rule.group == JS && package.is_none() {
            if !rule.markers.contains(&"package.json") {
                p.note(&source, "was not used: no `package.json` could be read");
            }
            continue;
        }
        if (rule.group == LAST && !plan.steps.is_empty()) || groups.contains(&rule.group) {
            continue;
        }
        if !rule.group.is_empty() {
            groups.push(rule.group);
        }
        let scripted = |argv: &[&str]| {
            rule.group != JS
                || match argv.last() {
                    Some(&script @ ("build" | "start" | "dev")) => package
                        .as_ref()
                        .is_some_and(|j| j["scripts"].get(script).is_some()),
                    _ => true,
                }
        };
        for &name in rule.tools {
            if plan.tools.iter().any(|t| t.name == name) {
                continue;
            }
            let wanted = asked(name).or_else(|| p.wanted(name, package.as_ref()));
            let tool = p.tool(name.into(), wanted, source.clone());
            plan.tools.push(tool);
        }
        for &(argv, network) in rule.steps.iter().filter(|(argv, _)| scripted(argv)) {
            plan.steps.push(Step {
                argv: argv.to_vec(),
                network,
                source: source.clone(),
            });
        }
        if rule.start_needs.is_empty() || p.has(rule.start_needs) {
            if let Some(argv) = rule.start.iter().find(|argv| scripted(argv)) {
                plan.start.push(Start {
                    argv: argv.to_vec(),
                    source,
                });
            }
        }
    }
    for &(name, _) in &listed {
        if !plan.tools.iter().any(|t| t.name == name) {
            let tool = p.tool(
                name.to_string().into(),
                asked(name),
                ".tool-versions".into(),
            );
            plan.tools.push(tool);
        }
    }
    let held = p.keys(".env");
    for source in EXAMPLES {
        for key in p.keys(source) {
            if !plan.settings.iter().any(|s| s.key == key) {
                let present = held.contains(&key);
                plan.settings.push(Setting {
                    key,
                    source,
                    present,
                });
            }
        }
    }
    if !marked {
        let mut common: Vec<_> = extensions.into_iter().collect();
        common.sort_by_key(|(_, n)| std::cmp::Reverse(*n));
        let names: Vec<String> = common
            .iter()
            .take(5)
            .map(|(end, _)| format!("`.{end}`"))
            .collect();
        let mut note = "no rule for this project".to_string();
        if !names.is_empty() {
            note.push_str(&format!("; found {} files", names.join(", ")));
        }
        p.notes.push(note);
    }
    plan.undetermined = p.notes;
    plan
}
