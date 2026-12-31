//! Fetches `mise` and drives it in a closed sandbox. Everything it leaves in
//! its writable folders may have been planted, so the host follows no link there.

use crate::sandbox::{run_closed, Closed};
use crate::tools::{self, fits, request, Want};
pub use mosaic_contracts::MISE_VERSION as VERSION;
use mosaic_contracts::{mise_download, TOOL_LIMIT};
use sha2::{Digest, Sha256};
use std::ffi::OsString;
use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

const WAIT: Duration = Duration::from_secs(60);
/// The largest lock file that is read.
const LOCK_MAX: u64 = 1 << 20;
/// How much of the end of mise's output is kept.
const KEPT: usize = 64 * 1024;
/// What fetching mise runs.
const CURL: &str = "/usr/bin/curl";
const TAR: &str = "/usr/bin/tar";

#[cfg(target_arch = "aarch64")]
const SHA256: &str = "ecc1d979f75d7d055c3416231582c9322f8327f3597f66a352ce5b240dcfc44d";
#[cfg(not(target_arch = "aarch64"))]
const SHA256: &str = "2faaf2ca717f18a97600f3801a168ac8d8de44f0190e529937e0b917b874f132";

pub struct Mise {
    folder: PathBuf,
    tools: PathBuf,
    cache: PathBuf,
    source: Option<(String, String, u64)>,
    limit: u64,
}

/// What the lock file says is downloaded.
#[derive(Debug)]
pub struct Locked {
    pub url: String,
    /// With its kind in front: `sha256:...` or `sha512:...`.
    pub checksum: String,
}

fn said(e: impl std::fmt::Display) -> String {
    e.to_string()
}

fn at(path: &Path) -> impl Fn(io::Error) -> String + '_ {
    move |e| format!("{path:?}: {e}")
}

fn platform() -> Result<&'static str, String> {
    if cfg!(target_arch = "x86_64") {
        Ok("linux-x64")
    } else if cfg!(target_arch = "aarch64") {
        Ok("linux-arm64")
    } else {
        Err("mise is not available for this processor".into())
    }
}

fn needed(programs: &[&str]) -> Result<(), String> {
    match programs.iter().find(|p| !Path::new(p).is_file()) {
        Some(p) => Err(format!("mise cannot be fetched: {p} is missing")),
        None => Ok(()),
    }
}

/// Said before a download.
fn announce(out: &mut dyn FnMut(&[u8]), url: &str, checksum: &str) {
    out(format!("from {url}\nchecksum {checksum}\n").as_bytes());
}

/// The last few lines on one line, as errors are shown, at most 2000 bytes.
fn tail(output: &[u8]) -> String {
    let text = String::from_utf8_lossy(output);
    let lines: Vec<&str> = text.trim_end().lines().collect();
    let text = lines[lines.len().saturating_sub(5)..].join("; ");
    let mut from = text.len().saturating_sub(2000);
    while !text.is_char_boundary(from) {
        from += 1;
    }
    text[from..].to_string()
}

fn keep(kept: &mut Vec<u8>, chunk: &[u8]) {
    kept.extend_from_slice(chunk);
    kept.drain(..kept.len().saturating_sub(KEPT));
}

fn wipe(path: &Path) -> Result<(), String> {
    tools::wipe(path).map_err(at(path))
}

/// What a link where one of MOSAIC's folders belongs leads to is not erased.
fn no_link(path: &Path) -> Result<(), String> {
    match fs::symlink_metadata(path) {
        Ok(m) if m.is_symlink() => Err(format!(
            "{} is a link; erase what it leads to yourself",
            path.display()
        )),
        _ => Ok(()),
    }
}

/// A failed clean-up is added to what went wrong, never put in its place.
fn tidied<T>(result: Result<T, String>, clean: Result<(), String>) -> Result<T, String> {
    match (result, clean) {
        (Err(e), Err(also)) => Err(format!("{e}; and clearing up failed: {also}")),
        (result, clean) => result.and_then(|done| clean.map(|()| done)),
    }
}

/// Bytes in the files below `path`, following no links, not even at `path`. What
/// cannot be looked at counts as too much, unless it has gone.
pub fn size(path: &Path) -> u64 {
    let gone = |e: &io::Error| {
        matches!(
            e.kind(),
            io::ErrorKind::NotFound | io::ErrorKind::NotADirectory
        )
    };
    if fs::symlink_metadata(path).is_ok_and(|m| m.is_symlink()) {
        return 0;
    }
    let mut total: u64 = 0;
    let mut todo = vec![path.to_path_buf()];
    while let Some(folder) = todo.pop() {
        let entries = match fs::read_dir(&folder) {
            Ok(entries) => entries,
            Err(e) if gone(&e) => continue,
            Err(_) => return u64::MAX,
        };
        for entry in entries {
            match entry.and_then(|e| Ok((e.path(), e.metadata()?))) {
                Ok((path, m)) if m.is_dir() => todo.push(path),
                Ok((_, m)) => total = total.saturating_add(m.len()),
                Err(e) if gone(&e) => {}
                Err(_) => return u64::MAX,
            }
        }
    }
    total
}

/// The one entry of a lock file for this tool and version, with a checksum.
fn locked_entry(text: &str, name: &str, version: &str, platform: &str) -> Option<Locked> {
    let lock: toml::Table = toml::from_str(text).ok()?;
    let tools = lock.get("tools")?.as_table()?;
    let [entry] = tools.get(name)?.as_array()?.as_slice() else {
        return None;
    };
    if tools.len() != 1 || entry.get("version")?.as_str()? != version {
        return None;
    }
    let file = entry.get(format!("platforms.{platform}"))?;
    let url = file.get("url")?.as_str()?;
    let checksum = file.get("checksum")?.as_str()?;
    let (kind, sum) = checksum.split_once(':')?;
    let long = match kind {
        "sha256" => 64,
        "sha512" => 128,
        _ => return None,
    };
    let hex = sum.len() == long && sum.bytes().all(|b| b.is_ascii_hexdigit());
    // It is printed, so no character of it may look like anything else.
    let plain = url.bytes().all(|b| b.is_ascii_graphic());
    (url.starts_with("https://") && plain && hex).then(|| Locked {
        url: url.into(),
        checksum: checksum.into(),
    })
}

impl Mise {
    pub fn new(home: &Path) -> Mise {
        let data = home.join(".local/share/mosaic");
        let source = mise_download().map(|(url, size)| (url.into(), SHA256.into(), size));
        Mise {
            folder: data.join("mise").join(VERSION),
            tools: home.join(tools::DIR),
            cache: home.join(".cache/mosaic/mise"),
            source,
            limit: TOOL_LIMIT,
        }
    }

    /// For tests: a `file://` archive.
    pub fn with_source(mut self, url: String, sha256: String, size: u64) -> Mise {
        self.source = Some((url, sha256, size));
        self
    }

    /// For tests.
    pub fn with_limit(mut self, bytes: u64) -> Mise {
        self.limit = bytes;
        self
    }

    pub fn tools(&self) -> &Path {
        &self.tools
    }

    pub fn present(&self) -> bool {
        fs::symlink_metadata(self.folder.join("bin/mise")).is_ok_and(|m| m.is_file())
    }

    /// The URL and size of the archive [`Mise::fetch`] gets.
    pub fn source(&self) -> Result<(&str, u64), String> {
        match &self.source {
            Some((url, _, size)) => Ok((url, *size)),
            None => Err("mise is not available for this processor".into()),
        }
    }

    /// Whether [`Mise::fetch`] can work here; runs and contacts nothing.
    pub fn can_fetch(&self) -> Result<(), String> {
        self.source()?;
        needed(&[CURL, TAR])
    }

    /// One at a time: the host must not tidy folders another run is writing to.
    fn alone<T>(&self, run: impl FnOnce() -> Result<T, String>) -> Result<T, String> {
        let beside = self.folder.with_file_name("lock");
        let parent = self.folder.parent().expect("has a parent");
        fs::create_dir_all(parent).map_err(at(parent))?;
        let lock = fs::File::create(&beside).map_err(at(&beside))?;
        lock.try_lock()
            .map_err(|_| "another run is using mise".to_string())?;
        let result = run();
        // As in `sandbox::run`: closing alone may not release it.
        tidied(result, lock.unlock().map_err(at(&beside)))
    }

    /// Takes away what installing `version` of `name` put there; `mise` is the
    /// program itself.
    pub fn uninstall(&self, name: &str, version: &str) -> Result<(), String> {
        self.alone(|| match name {
            // The contract's pattern keeps a version to one path component.
            "mise" if tools::is_version(version) => wipe(&self.folder.with_file_name(version)),
            _ => tools::remove(&self.tools, name, version).map_err(said),
        })
    }

    /// Removes the tools and every version of mise. The lock file stays.
    pub fn erase_tools(&self) -> Result<(), String> {
        let mise = self.folder.parent().expect("has a parent");
        // Checked before the lock file is made through one.
        no_link(&self.tools)?;
        no_link(mise)?;
        self.alone(|| {
            wipe(&self.tools)?;
            for entry in fs::read_dir(mise).map_err(at(mise))? {
                let entry = entry.map_err(at(mise))?;
                if entry.file_name() != "lock" {
                    wipe(&entry.path())?;
                }
            }
            Ok(())
        })
    }

    /// Removes `~/.cache/mosaic`: setup's downloads and what its steps saved.
    pub fn erase_caches(&self) -> Result<(), String> {
        let cache = self.cache.parent().expect("has a parent");
        no_link(cache)?;
        no_link(self.folder.parent().expect("has a parent"))?;
        self.alone(|| wipe(cache))
    }

    /// Returns what was downloaded.
    pub fn fetch(&self, out: &mut dyn FnMut(&[u8])) -> Result<Locked, String> {
        self.alone(|| {
            let temp = self.folder.with_file_name(".fetch");
            wipe(&temp)?;
            fs::create_dir(&temp).map_err(at(&temp))?;
            let result = self.unpack(&temp, out);
            tidied(result, wipe(&temp))
        })
    }

    fn unpack(&self, temp: &Path, out: &mut dyn FnMut(&[u8])) -> Result<Locked, String> {
        let (url, size) = self.source()?;
        let sha256 = &self.source.as_ref().expect("checked above").1;
        let proto = match url.starts_with("file://") {
            true => "=file",
            false => "=https",
        };
        let archive = temp.join("mise.tar.gz");
        let checksum = format!("sha256:{sha256}");
        announce(out, url, &checksum);
        let mut run = |program: &str, c: &mut Command| {
            let done = c
                .stdin(Stdio::null())
                .output()
                .map_err(|e| format!("{program} cannot be run: {e}"))?;
            out(&done.stderr);
            match done.status.success() {
                true => Ok(()),
                false => Err(format!("{program} failed: {}", tail(&done.stderr))),
            }
        };
        run(
            "curl",
            Command::new(CURL)
                .args(["-q", "-sS", "--fail", "--location"])
                .args(["--proto", proto, "--proto-redir", proto])
                .args(["--connect-timeout", "30"])
                .args(["--speed-limit", "1000", "--speed-time", "60"])
                .args(["--max-filesize", &size.to_string(), "-o"])
                .arg(&archive)
                .arg("--")
                .arg(url),
        )?;
        let got = fs::read(&archive).map_err(at(&archive))?;
        let digest: String = Sha256::digest(&got)
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect();
        if got.len() as u64 != size || digest != *sha256 {
            return Err("the download of mise is not the expected file".into());
        }
        run(
            "tar",
            Command::new(TAR)
                .arg("-xzf")
                .arg(&archive)
                .arg("-C")
                .arg(temp),
        )?;
        // Whatever is there gives way to the checked copy.
        wipe(&self.folder)?;
        fs::rename(temp.join("mise"), &self.folder).map_err(at(&self.folder))?;
        Ok(Locked {
            url: url.into(),
            checksum,
        })
    }

    /// Where mise keeps downloads if it ignores `MISE_DOWNLOADS_DIR`.
    fn downloads(&self) -> PathBuf {
        self.tools.join("downloads")
    }

    /// Takes away the cache and the downloads.
    fn clear(&self) -> Result<(), String> {
        tidied(wipe(&self.cache), wipe(&self.downloads()))
    }

    /// Clears, so nothing an earlier run left is read or counted, and writes the
    /// only config mise sees.
    fn prepare(&self, config: &str) -> Result<(), String> {
        self.clear()?;
        let [work, tmp] = ["work", "tmp"].map(|name| self.cache.join(name));
        for folder in [work, tmp, self.tools.join("done")] {
            fs::create_dir_all(&folder).map_err(at(&folder))?;
        }
        let file = self.cache.join("work/mise.toml");
        fs::File::create_new(&file)
            .and_then(|mut f| f.write_all(config.as_bytes()))
            .map_err(at(&file))
    }

    /// One mise command; an error holds the end of its output.
    fn call(
        &self,
        args: &[&str],
        network: bool,
        out: &mut dyn FnMut(&[u8]),
        stop: &mut dyn FnMut() -> Option<String>,
    ) -> Result<Vec<u8>, String> {
        let real = |p: &Path| p.canonicalize().map_err(at(p));
        let (folder, tools, cache) = (real(&self.folder)?, real(&self.tools)?, real(&self.cache)?);
        let work = cache.join("work");
        let mut path = OsString::from(folder.join("bin"));
        path.push(":/usr/bin:/bin");
        let at_cache = |name: &str| cache.join(name).into_os_string();
        let env: [(&str, OsString); 20] = [
            ("HOME", at_cache("home")),
            ("PATH", path),
            ("LANG", "C.UTF-8".into()),
            ("MISE_DATA_DIR", tools.clone().into()),
            ("MISE_CACHE_DIR", at_cache("cache")),
            ("MISE_STATE_DIR", at_cache("state")),
            ("MISE_CONFIG_DIR", at_cache("config")),
            ("MISE_SYSTEM_CONFIG_DIR", at_cache("system")),
            ("MISE_DOWNLOADS_DIR", at_cache("downloads")),
            ("MISE_CEILING_PATHS", cache.clone().into()),
            ("MISE_TRUSTED_CONFIG_PATHS", work.clone().into()),
            ("MISE_DISABLE_BACKENDS", "asdf,vfox".into()),
            ("MISE_PYTHON_COMPILE", "false".into()),
            ("MISE_RUBY_COMPILE", "false".into()),
            ("MISE_NODE_COMPILE", "false".into()),
            ("MISE_ERLANG_COMPILE", "false".into()),
            ("MISE_ALL_COMPILE", "false".into()),
            ("MISE_LOCKFILE", "true".into()),
            ("MISE_YES", "1".into()),
            // Staged downloads count towards the limit.
            ("TMPDIR", at_cache("tmp")),
        ];
        let program = folder.join("bin/mise").into_os_string();
        let program = program
            .into_string()
            .map_err(|_| "mise's path is not text")?;
        let argv: Vec<String> = std::iter::once(program)
            .chain(args.iter().map(|a| a.to_string()))
            .collect();
        // `done` is read-only, so nothing inside can record an install.
        let spec = Closed {
            read: &[folder, tools.join("done")],
            write: &[tools, cache],
            env: &env,
            cwd: &work,
            argv: &argv,
            network,
        };
        let what = format!("mise {}", args[0]);
        let mut kept = Vec::new();
        let mut why = None;
        let status = run_closed(
            &spec,
            &mut |b| {
                keep(&mut kept, b);
                out(b);
            },
            &mut || {
                why = stop();
                why.is_some()
            },
        )
        .map_err(said)?;
        // What is said next starts its own line.
        if kept.last().is_some_and(|&b| b != b'\n') {
            out(b"\n");
        }
        match status {
            Some(status) if status.success() => Ok(kept),
            Some(_) => Err(format!("{what} failed: {}", tail(&kept))),
            None => Err(format!(
                "{what} {}: {}",
                why.unwrap_or_default(),
                tail(&kept)
            )),
        }
    }

    fn deadline() -> impl FnMut() -> Option<String> {
        let start = Instant::now();
        move || (start.elapsed() >= WAIT).then(|| "did not answer within 60 s".into())
    }

    pub fn latest(&self, name: &str, want: &Want) -> Result<String, String> {
        if !tools::is_name(name) {
            return Err("not a tool name".into());
        }
        let asked = request(name, want);
        self.alone(|| {
            self.prepare("[tools]\n")?;
            let answer = self.call(
                &["latest", &asked],
                true,
                &mut |_| {},
                &mut Self::deadline(),
            );
            let answer = answer.map_err(|e| format!("no version of {asked}: {e}"));
            let answer = tidied(answer, self.clear())?;
            let text = String::from_utf8_lossy(&answer);
            let last = text.trim_end().lines().last().unwrap_or_default().trim();
            match tools::is_version(last) && fits(want, last) {
                true => Ok(last.to_string()),
                false => Err(format!("no version of {asked}: {}", tail(&answer))),
            }
        })
    }

    pub fn install(
        &self,
        name: &str,
        version: &str,
        out: &mut dyn FnMut(&[u8]),
    ) -> Result<Locked, String> {
        if !tools::is_name(name) || !tools::is_version(version) {
            return Err("not a tool name and version".into());
        }
        let platform = platform()?;
        self.alone(|| {
            // Removing it on a failure below would lose a good copy.
            if !tools::bins(&self.tools, name, version).is_empty() {
                return Err(format!("{name} {version} is already installed"));
            }
            tools::remove(&self.tools, name, version).map_err(said)?;
            let mut result = self
                .prepare(&format!("[tools]\n\"{name}\" = \"{version}\"\n"))
                .and_then(|()| self.installed(name, version, platform, out));
            if result.is_err() {
                result = tidied(
                    result,
                    tools::remove(&self.tools, name, version).map_err(said),
                );
            }
            // The downloads are not needed again; the next run clears them too.
            let _ = self.clear();
            result
        })
    }

    fn installed(
        &self,
        name: &str,
        version: &str,
        platform: &str,
        out: &mut dyn FnMut(&[u8]),
    ) -> Result<Locked, String> {
        let over = || {
            let used = size(&self.cache).saturating_add(size(&self.downloads()));
            (used > self.limit).then(|| {
                format!(
                    "stopped: its downloads passed the limit of {} bytes",
                    self.limit
                )
            })
        };
        let download = |args: &[&str], out: &mut dyn FnMut(&[u8])| {
            self.call(args, true, out, &mut { over })?;
            // It may have finished between two looks.
            over().map_or(Ok(()), |why| Err(format!("mise {} {why}", args[0])))
        };
        download(&["lock", "--platform", platform], out)?;
        let file = self.cache.join("work/mise.lock");
        let plain = fs::symlink_metadata(&file).is_ok_and(|m| m.is_file() && m.len() <= LOCK_MAX);
        let locked = plain
            .then(|| fs::read_to_string(&file).ok())
            .flatten()
            .and_then(|text| locked_entry(&text, name, version, platform))
            .ok_or_else(|| {
                format!("mise gave no https download with a sha256 or sha512 checksum for {name} {version}")
            })?;
        announce(out, &locked.url, &locked.checksum);
        download(&["install", "--locked"], out)?;
        let paths = self.call(&["bin-paths"], false, &mut |_| {}, &mut Self::deadline())?;
        let bins = self.programs(name, version, &paths);
        if bins.is_empty() {
            return Err(format!("{name} {version} has no programs folder"));
        }
        tools::record(&self.tools, name, version, &bins).map_err(said)?;
        Ok(locked)
    }

    /// The lines that are folders really inside the version folder, written
    /// under `tools` as it is known here.
    fn programs(&self, name: &str, version: &str, paths: &[u8]) -> Vec<PathBuf> {
        let installs = self.tools.join("installs");
        let folder = installs.join(name).join(version);
        let real = |p: &Path| fs::symlink_metadata(p).is_ok_and(|m| m.is_dir());
        if ![&installs, &installs.join(name), &folder]
            .iter()
            .all(|p| real(p))
        {
            return Vec::new();
        }
        let Ok(inside) = folder.canonicalize() else {
            return Vec::new();
        };
        String::from_utf8_lossy(paths)
            .lines()
            .filter(|line| line.starts_with('/'))
            .filter_map(|line| {
                let path = Path::new(line).canonicalize().ok()?;
                let below = path.strip_prefix(&inside).ok()?;
                path.is_dir().then(|| folder.join(below))
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::{needed, tail, tidied, Mise};
    use std::path::Path;

    #[test]
    fn what_a_fetch_needs_is_named() {
        assert_eq!(needed(&["/bin/sh"]), Ok(()));
        let e = needed(&["/bin/sh", "/nonexistent/tar"]).unwrap_err();
        assert_eq!(e, "mise cannot be fetched: /nonexistent/tar is missing");
        let mut mise = Mise::new(Path::new("/nonexistent"));
        mise.source = None;
        assert_eq!(
            mise.can_fetch().unwrap_err(),
            "mise is not available for this processor"
        );
    }

    #[test]
    fn a_clean_up_error_keeps_the_first() {
        let broke = || Err::<(), String>("broke".into());
        let stuck = || Err::<(), String>("stuck".into());
        assert_eq!(tidied(broke(), Ok(())), broke());
        assert_eq!(tidied(Ok(()), stuck()), stuck());
        assert_eq!(
            tidied(broke(), stuck()).unwrap_err(),
            "broke; and clearing up failed: stuck"
        );
    }

    #[test]
    fn an_error_is_one_line() {
        assert_eq!(tail(b"dns error\nno address\n"), "dns error; no address");
    }
}
