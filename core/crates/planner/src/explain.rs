//! Says why a step failed, from the text it printed. Pure functions only.

/// A known reason for a failure.
#[derive(Debug, PartialEq, Eq)]
pub struct Cause {
    pub text: String,
    /// The line that showed it, trimmed; escape before showing it.
    pub line: String,
    /// What would install it: for apt-get, dnf and pacman.
    pub packages: Option<[&'static str; 3]>,
}

/// The output as a person would read it: no terminal escapes, and of a line
/// redrawn with `\r` only what was drawn last.
pub fn plain(output: &[u8]) -> String {
    let text = unescaped(&String::from_utf8_lossy(output));
    let drawn = |line: &str| {
        let last = line.rsplit('\r').find(|part| !part.is_empty());
        last.unwrap_or("").to_string()
    };
    text.split('\n').map(drawn).collect::<Vec<_>>().join("\n")
}

/// Without terminal escape sequences. None of them reaches past its line.
fn unescaped(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        if c != '\x1b' {
            out.push(c);
            continue;
        }
        match chars.next_if(|c| *c != '\n') {
            // Parameters, then one final byte.
            Some('[') => {
                while chars.next_if(|c| matches!(c, ' '..='?')).is_some() {}
                chars.next_if(|c| matches!(c, '@'..='~'));
            }
            // A title or link: ends at BEL or `ESC \`.
            Some(']') => {
                while chars
                    .next_if(|c| !matches!(c, '\n' | '\x07' | '\x1b'))
                    .is_some()
                {}
                if chars.next_if_eq(&'\x1b').is_some() {
                    chars.next_if_eq(&'\\');
                } else {
                    chars.next_if_eq(&'\x07');
                }
            }
            Some(' '..='/') => {
                while chars.next_if(|c| matches!(c, ' '..='/')).is_some() {}
                chars.next_if(|c| matches!(c, '0'..='~'));
            }
            _ => {}
        }
    }
    out
}

/// The last line of `output` that names a common cause. `network` is whether
/// the step had it; `status` is the text of the failure.
pub fn known(output: &str, network: bool, status: &str) -> Option<Cause> {
    let found = output.lines().rev().find_map(|line| {
        let line = line.trim();
        if passed(line) {
            return None;
        }
        row(line, network).map(|(text, packages)| Cause {
            text,
            line: line.into(),
            packages,
        })
    });
    found.or_else(|| {
        (status == "exit 137").then(|| Cause {
            text: "The step was killed, most often because memory ran out.".into(),
            line: status.into(),
            packages: None,
        })
    })
}

/// A test that passed may be named after the very thing it checks for.
fn passed(line: &str) -> bool {
    ["\u{2713}", "\u{2714}", "--- PASS"]
        .iter()
        .any(|start| line.starts_with(start))
        || line.ends_with(" PASSED")
        || line.ends_with("... ok")
        // pytest puts how far it is after the word.
        || (line.ends_with("%]") && line.contains(" PASSED ["))
}

type Row = (String, Option<[&'static str; 3]>);

/// The table, in order: the first row that matches `line`.
fn row(line: &str, network: bool) -> Option<Row> {
    let has = |any: &[&str]| any.iter().any(|p| line.contains(p));
    let say = |text: &str| Some((text.to_string(), None));
    if has(&[
        "Temporary failure in name resolution",
        "Could not resolve host",
        "Name or service not known",
        "EAI_AGAIN",
        "ENOTFOUND",
        "dns error",
        "no such host",
        "UnknownHostException",
        "Network is unreachable",
        "ENETUNREACH",
    ]) {
        return say(if network {
            "The network or the server's name could not be reached."
        } else {
            "This step tried to use the network. MOSAIC runs it without network on purpose."
        });
    }
    if has(&["No space left on device", "ENOSPC"]) {
        return say("The disk is full.");
    }
    if has(&["Read-only file system", "EROFS"]) {
        return say("The step tried to write outside the project folder, or in .git. The sandbox stops that.");
    }
    if let Some(x) = header(line) {
        return say(&format!(
            "The header {x} is missing. It comes with a library's development package."
        ));
    }
    if let Some(x) = library(line) {
        return say(&format!(
            "The library {x} is missing. It needs its development package."
        ));
    }
    if let Some(x) = program(line) {
        let text = format!("The program {x} is needed and was not found.");
        return Some((text, packages(x)));
    }
    if has(&[
        "Connection refused",
        "connection refused",
        "ECONNREFUSED",
        "ConnectionRefusedError",
    ]) {
        return say(if network {
            "A service the step needs did not answer. It may not be running."
        } else {
            "This step tried to reach a service. MOSAIC runs it without network on purpose."
        });
    }
    if has(&[
        "heap out of memory",
        "java.lang.OutOfMemoryError",
        "Killed signal terminated program",
        "signal: 9, SIGKILL",
    ]) {
        return say("The step ran out of memory.");
    }
    None
}

/// Output is untrusted: only a plain name is repeated in a sentence or a command.
fn name(x: &str) -> Option<&str> {
    let ok = |b: u8| b.is_ascii_alphanumeric() || b"._+/-".contains(&b);
    ((1..=64).contains(&x.len()) && x.bytes().all(ok)).then_some(x)
}

/// What stands between `before` and the next `after`, if it is a name.
fn between<'a>(line: &'a str, before: &str, after: &str) -> Option<&'a str> {
    name(line.split_once(before)?.1.split_once(after)?.0)
}

/// What follows `tool: `, where the tool stands first, with or without its path.
fn said_by<'a>(line: &'a str, tool: &str) -> Option<&'a str> {
    let (first, rest) = line.split_once(": ")?;
    let is_tool = !first.contains(char::is_whitespace) && first.rsplit('/').next() == Some(tool);
    is_tool.then_some(rest)
}

/// A shell's complaint from inside a script: a path or a `.sh`, then the line number.
fn script(line: &str) -> Option<&str> {
    let (file, rest) = line.split_once(": ")?;
    if file.contains(char::is_whitespace) || !(file.contains('/') || file.ends_with(".sh")) {
        return None;
    }
    let (number, rest) = rest.split_once(": ")?;
    let (number, end) = match number.strip_prefix("line ") {
        Some(number) => (number, ": command not found"),
        None => (number, ": not found"),
    };
    let numbered = !number.is_empty() && number.bytes().all(|b| b.is_ascii_digit());
    name(rest.strip_suffix(end).filter(|_| numbered)?)
}

/// make's own complaint, also from a make run by a make (`make[1]: `).
fn made(line: &str) -> Option<&str> {
    let rest = line.strip_prefix("make")?;
    let rest = match rest.strip_prefix('[') {
        Some(rest) => {
            let (depth, rest) = rest.split_once(']')?;
            depth.bytes().all(|b| b.is_ascii_digit()).then_some(rest)?
        }
        None => rest,
    };
    let x = rest
        .strip_prefix(": ")?
        .strip_suffix(": No such file or directory")?;
    // A missing makefile is no missing program.
    let makefile = ["Makefile", "makefile", "GNUmakefile"].contains(&x) || x.ends_with(".mk");
    name(x).filter(|_| !makefile)
}

/// `rest` without the shell's `3: ` or `line 3: `.
fn unnumbered(rest: &str) -> &str {
    match rest.split_once(": ") {
        Some((n, after))
            if n.strip_prefix("line ")
                .unwrap_or(n)
                .bytes()
                .all(|b| b.is_ascii_digit()) =>
        {
            after
        }
        _ => rest,
    }
}

fn header(line: &str) -> Option<&str> {
    between(line, "fatal error: ", ": No such file or directory")
        .or_else(|| between(line, "fatal error: '", "' file not found"))
        .filter(|x| [".h", ".hh", ".hpp"].iter().any(|end| x.ends_with(end)))
}

fn library(line: &str) -> Option<&str> {
    let flag = |before| {
        let rest = line.split_once(before)?.1;
        name(rest.split(|c: char| c == ':' || c.is_whitespace()).next()?)
    };
    flag("cannot find -l")
        .or_else(|| flag("unable to find library -l"))
        .or_else(|| {
            let before = line.split_once(" was not found in the pkg-config search path")?;
            name(before.0.rsplit_once("Package ")?.1)
        })
        .or_else(|| between(line, "No package '", "' found"))
        .or_else(|| {
            let (x, rest) = line.split_once("Package '")?.1.split_once('\'')?;
            let required = rest.starts_with(", required by '") && rest.ends_with(", not found");
            (rest == " not found" || required).then(|| name(x))?
        })
}

fn program(line: &str) -> Option<&str> {
    let sh = || name(unnumbered(said_by(line, "sh")?).strip_suffix(": not found")?);
    let bash = || name(unnumbered(said_by(line, "bash")?).strip_suffix(": command not found")?);
    let env = || {
        let rest = said_by(line, "env")?.strip_suffix(": No such file or directory")?;
        let quoted = rest.strip_prefix(['\'', '‘'])?;
        name(quoted.strip_suffix(['\'', '’'])?)
    };
    let spawn = || {
        let before = line.split_once(" ENOENT")?.0;
        name(before.rsplit_once("spawn ")?.1)
    };
    sh().or_else(bash)
        .or_else(|| made(line))
        .or_else(|| script(line))
        .or_else(spawn)
        .or_else(|| between(line, "linker `", "` not found"))
        .or_else(|| between(line, "exec: \"", "\": executable file not found in $PATH"))
        .or_else(env)
        .or_else(|| between(line, "command '", "' failed: No such file or directory"))
        .or_else(|| between(line, "is `", "` not installed?"))
}

fn packages(program: &str) -> Option<[&'static str; 3]> {
    Some(match program {
        "cc" | "gcc" | "g++" | "c++" | "make" => {
            ["build-essential", "gcc gcc-c++ make", "base-devel"]
        }
        "pkg-config" => ["pkg-config", "pkgconf-pkg-config", "pkgconf"],
        "cmake" => ["cmake"; 3],
        "git" => ["git"; 3],
        _ => return None,
    })
}
