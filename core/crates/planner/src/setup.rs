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
pub(crate) const ENV_CAP: usize = 64 * 1024;
const KEYS: usize = 100;
/// The files that list the settings a project wants; `.env` holds them.
const EXAMPLES: [&str; 3] = [".env.example", ".env.sample", ".env.template"];

#[derive(Debug)]
pub struct Tool {
    pub name: Cow<'static, str>,
    pub wanted: Option<String>,
    pub source: String,
    /// Only `.tool-versions` names it, so no step is known to need it.
    pub listed: bool,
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
    /// The key names `.env` holds.
    pub env_keys: Vec<String>,
    /// `.env` is there but not all of it was read, so `present` may be wrong.
    pub env_partial: bool,
    /// A folder below has project files of its own.
    pub nested: bool,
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
}

const R: Rule = Rule {
    markers: &[],
    group: "",
    tools: &[],
    steps: &[],
    start: &[],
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
    },
    Rule {
        markers: &["yarn.lock"],
        group: JS,
        tools: &["node", "yarn"],
        steps: &[
            (&["yarn", "install", "--frozen-lockfile"], true),
            (&["yarn", "run", "build"], false),
        ],
        start: &[&["yarn", "run", "dev"], &["yarn", "start"]],
    },
    Rule {
        markers: &["bun.lock", "bun.lockb"],
        group: JS,
        tools: &["bun"],
        steps: &[
            (&["bun", "install", "--frozen-lockfile"], true),
            (&["bun", "run", "build"], false),
        ],
        start: &[&["bun", "run", "dev"]],
    },
    Rule {
        markers: &["package-lock.json"],
        group: JS,
        tools: &["node", "npm"],
        steps: &[(&["npm", "ci"], true), (&["npm", "run", "build"], false)],
        start: &[&["npm", "start"], &["npm", "run", "dev"]],
    },
    Rule {
        markers: &["package.json"],
        group: JS,
        tools: &["node", "npm"],
        steps: &[
            (&["npm", "install"], true),
            (&["npm", "run", "build"], false),
        ],
        start: &[&["npm", "start"], &["npm", "run", "dev"]],
    },
    Rule {
        markers: &["deno.json", "deno.jsonc"],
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
        markers: &["Pipfile"],
        group: "python",
        tools: &["python3", "pipenv"],
        ..R
    },
    Rule {
        markers: &["setup.py"],
        group: "python",
        tools: &["python3"],
        ..R
    },
    Rule {
        markers: &["environment.yml"],
        tools: &["conda"],
        ..R
    },
    Rule {
        markers: &["pom.xml"],
        tools: &["java", "mvn"],
        steps: &[(&["mvn", "package", "-DskipTests"], true)],
        ..R
    },
    Rule {
        markers: &[
            "build.gradle",
            "build.gradle.kts",
            "settings.gradle",
            "settings.gradle.kts",
        ],
        tools: &["java", "gradle"],
        steps: &[(&["gradle", "assemble"], true)],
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
        // Gems go into the project, as nothing else outside it is kept.
        steps: &[
            (
                &[
                    "bundle",
                    "config",
                    "set",
                    "--local",
                    "path",
                    "vendor/bundle",
                ],
                false,
            ),
            (&["bundle", "install"], true),
        ],
        ..R
    },
    Rule {
        markers: &["composer.json"],
        tools: &["php", "composer"],
        steps: &[(&["composer", "install"], true)],
        ..R
    },
    Rule {
        markers: &["*.sln", "*.slnx", "*.csproj", "*.fsproj", "*.vbproj"],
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
        steps: &[(&["cabal", "update"], true), (&["cabal", "build"], true)],
        start: &[&["cabal", "run"]],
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
        markers: &["Makefile", "GNUmakefile"],
        group: LAST,
        tools: &["make"],
        steps: &[(&["make"], false)],
        ..R
    },
];

/// Files that only say which version is wanted.
const VERSION_FILES: [&str; 7] = [
    ".tool-versions",
    ".nvmrc",
    ".node-version",
    ".python-version",
    "rust-toolchain",
    "rust-toolchain.toml",
    ".ruby-version",
];
/// Files that are named but not understood.
const SEEN: [&str; 2] = ["global.json", "mise.toml"];
/// A build tool, and the project's own script that stands in for it.
const WRAPPERS: [(&str, &str, &str); 2] = [
    ("gradle", "gradlew", "./gradlew"),
    ("mvn", "mvnw", "./mvnw"),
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
        let note = format!("`{name}` {what}");
        // A file may be read for more than one reason.
        if !self.notes.contains(&note) {
            self.notes.push(note);
        }
    }

    /// The first line of a file that says something.
    fn line(&mut self, name: &str) -> Option<String> {
        let text = self.text(name)?;
        let line = text
            .lines()
            .map(str::trim)
            .find(|l| !l.is_empty() && !l.starts_with('#'));
        Some(line.unwrap_or_default().to_string())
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
    /// And whether the file, if there is one, was read in full.
    fn keys(&mut self, name: &'static str) -> (Vec<String>, bool) {
        let Some(path) = self.scope.env_file(name) else {
            let there = std::fs::symlink_metadata(self.scope.dir().join(name));
            if there.is_ok_and(|m| !m.is_dir()) {
                self.note(name, "was not read");
                return (Vec::new(), false);
            }
            return (Vec::new(), true);
        };
        let (text, cut) = match files::text(&path, ENV_CAP) {
            Ok((Some(text), cut)) => (text, cut),
            Ok((None, _)) => {
                self.note(name, "is not text");
                return (Vec::new(), false);
            }
            Err(why) => {
                self.note(name, &format!("was not read: {why}"));
                return (Vec::new(), false);
            }
        };
        if cut {
            self.note(name, "is too large to be read in full");
        }
        let (mut keys, followed) = env_keys(&text);
        if !followed {
            self.note(name, "has a line that could not be followed");
        }
        let many = keys.len() > KEYS;
        if many {
            keys.truncate(KEYS);
            self.note(name, &format!("has more than {KEYS} keys"));
        }
        let keys = keys.into_iter().map(String::from).collect();
        (keys, followed && !cut && !many)
    }

    /// The version `tool` is asked for, as written, and the file that asks.
    fn wanted(&mut self, tool: &str, package: Option<&Value>) -> Option<(String, &'static str)> {
        let (text, file) = match tool {
            "node" if self.has(".nvmrc") => (self.text(".nvmrc"), ".nvmrc"),
            "node" if self.has(".node-version") => (self.line(".node-version"), ".node-version"),
            "node" => (
                package
                    .and_then(|p| p["engines"]["node"].as_str())
                    .map(String::from),
                "package.json",
            ),
            // The plain name may hold a channel or the same TOML.
            "cargo" if !self.has("rust-toolchain.toml") && self.has("rust-toolchain") => {
                let file = "rust-toolchain";
                let channel = self.line(file).and_then(|line| {
                    if !line.starts_with('[') {
                        return Some(line);
                    }
                    let t = self.toml(file)?;
                    Some(t.get("toolchain")?.get("channel")?.as_str()?.into())
                });
                (channel, file)
            }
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
                        .map(str::trim)
                        .filter(|v| !v.is_empty())
                        // The oldest that will do, not the one to have.
                        .map(|v| format!(">={v}"))
                });
                (line, "go.mod")
            }
            "python3" if self.has(".python-version") => {
                (self.line(".python-version"), ".python-version")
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

    /// Whether `pip install -e .` has something to install.
    fn installable(&mut self) -> bool {
        let Some(table) = self.toml("pyproject.toml") else {
            return false;
        };
        let found = table.contains_key("build-system") || table.contains_key("project");
        if !found {
            self.note(
                "pyproject.toml",
                "has no [build-system] or [project]; what to install was not determined",
            );
        }
        found
    }

    /// Whether the start command of `tool` has what it needs.
    fn can_start(&mut self, tool: &str) -> bool {
        match tool {
            "go" => self.has("main.go"),
            "cargo" => {
                let main = self.scope.resolve("src/main.rs");
                main.is_ok_and(|p| p.is_file())
                    || self
                        .toml("Cargo.toml")
                        .is_some_and(|t| t.contains_key("bin"))
            }
            "dotnet" => [".csproj", ".fsproj", ".vbproj"].iter().any(|end| {
                self.files
                    .iter()
                    .any(|f| f.as_bytes().ends_with(end.as_bytes()))
            }),
            _ => true,
        }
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
                listed: false,
            };
        };
        let text = text.trim();
        let text = text.strip_prefix('v').unwrap_or(text);
        let plain = plain_version(text);
        if !plain {
            self.note(file, "asks for a version that was not understood");
        }
        Tool {
            name,
            wanted: plain.then(|| text.to_string()),
            source: file.to_string(),
            listed: false,
        }
    }
}

/// Whether a version a project or the model names is safe to repeat.
pub fn plain_version(text: &str) -> bool {
    (1..=32).contains(&text.len())
        && text
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._<>=^~*|, -".contains(&b))
}

/// Whether `key` is the name of an environment variable.
pub fn is_key(key: &str) -> bool {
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

/// How many `${` are open after `value`, `depth` being open before it. Some
/// dialects let a quote inside one stand.
fn braces(value: &str, mut depth: usize) -> usize {
    let value = value.replace("\\}", "");
    let mut last = 0;
    for b in value.bytes() {
        match b {
            b'{' if last == b'$' => depth += 1,
            b'}' => depth = depth.saturating_sub(1),
            _ => {}
        }
        last = b;
    }
    depth
}

/// A command substitution may hold quotes of its own.
fn substitutes(value: &str) -> bool {
    value.contains("$(") || value.contains('`')
}

/// The keys of an env file, and whether it was followed to its end. The first
/// thing not fully understood ends the scan: it could begin a longer value, and
/// a line of a value must never be taken for a key.
fn env_keys(text: &str) -> (Vec<&str>, bool) {
    let mut keys = Vec::new();
    // The quote an earlier line left open.
    let mut open = None;
    let mut unclosed = 0;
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
                    Some(b'"') if substitutes(value) => return (keys, false),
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
        if quote == b'"' && substitutes(value) {
            return (keys, false);
        }
        let closed = after_quote(value, quote);
        if quote == b'"' {
            let rest = match closed {
                Ok(Some(rest)) => rest.len() + 1,
                _ => 0,
            };
            unclosed = braces(&value[..value.len() - rest], unclosed);
            if unclosed > 0 && matches!(closed, Ok(Some(_))) {
                return (keys, false);
            }
        }
        match closed {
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

/// Whether a `pubspec.yaml` depends on the Flutter SDK.
// shortcut: no YAML parser; only `sdk: flutter` as written is seen.
fn uses_flutter(text: &str) -> bool {
    text.lines().any(|line| {
        let line = line.split('#').next().unwrap_or_default();
        line.replace([' ', '"', '\''], "").contains("sdk:flutter")
    })
}

/// The rules' name for a tool; asdf and people use others.
pub fn alias(name: &str) -> &str {
    match name {
        "nodejs" => "node",
        "golang" => "go",
        "python" => "python3",
        "rust" => "cargo",
        "erlang" => "erl",
        "maven" => "mvn",
        other => other,
    }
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
            plain.then_some((alias(name), version))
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
            plan.nested = true;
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
        // The plain `dart` rule does not fit a Flutter project.
        let flutter = rule.markers == ["pubspec.yaml"]
            && p.text("pubspec.yaml").is_some_and(|t| uses_flutter(&t));
        if (rule.group == LAST && !plan.steps.is_empty()) || groups.contains(&rule.group) {
            continue;
        }
        if !rule.group.is_empty() {
            groups.push(rule.group);
        }
        let is_script = |argv: &[&str]| {
            rule.group == JS && matches!(argv.last(), Some(&("build" | "start" | "dev")))
        };
        let scripted = |argv: &[&str]| {
            !is_script(argv)
                || argv.last().is_some_and(|&script| {
                    package
                        .as_ref()
                        .is_some_and(|j| j["scripts"].get(script).is_some())
                })
        };
        let from = |argv: &[&str]| match is_script(argv) {
            true => "package.json".to_string(),
            false => source.clone(),
        };
        let tools: &[&str] = if flutter { &["flutter"] } else { rule.tools };
        for &name in tools {
            let wrapped = WRAPPERS
                .iter()
                .any(|&(tool, file, _)| tool == name && p.has(file));
            if wrapped || plan.tools.iter().any(|t| t.name == name) {
                continue;
            }
            let wanted = asked(name).or_else(|| p.wanted(name, package.as_ref()));
            let tool = p.tool(name.into(), wanted, source.clone());
            plan.tools.push(tool);
        }
        if rule.steps.is_empty() {
            p.notes.push(format!("`{source}`: steps not determined"));
        }
        for &(argv, mut network) in rule.steps.iter().filter(|(argv, _)| scripted(argv)) {
            let mut argv = argv.to_vec();
            if flutter {
                argv[0] = "flutter";
            }
            for (tool, file, script) in WRAPPERS {
                if argv[0] == tool && p.has(file) {
                    argv[0] = script;
                }
            }
            match argv[..] {
                [_, "install", "-e", "."] if !p.installable() => continue,
                ["yarn", "install", _] if p.has(".yarnrc.yml") => argv[2] = "--immutable",
                // It fetches what the `.zon` file lists.
                ["zig", "build"] => network = p.has("build.zig.zon"),
                _ => {}
            }
            plan.steps.push(Step {
                source: from(&argv),
                argv,
                network,
            });
        }
        if let Some(argv) = rule.start.iter().find(|argv| scripted(argv)) {
            if p.can_start(argv[0]) {
                plan.start.push(Start {
                    argv: argv.to_vec(),
                    source: from(argv),
                });
            }
        }
    }
    for name in SEEN {
        if p.has(name) {
            p.note(name, "seen, not read");
        }
    }
    for &(name, _) in &listed {
        if !plan.tools.iter().any(|t| t.name == name) {
            let mut tool = p.tool(
                name.to_string().into(),
                asked(name),
                ".tool-versions".into(),
            );
            tool.listed = true;
            plan.tools.push(tool);
        }
    }
    let (held, full) = p.keys(".env");
    plan.env_partial = !full;
    for source in EXAMPLES {
        for key in p.keys(source).0 {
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
    plan.env_keys = held;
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
