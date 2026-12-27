mod common;

use common::pdf;
use mosaic_broker::grants::Grants;
use mosaic_contracts::ReadCall;
use mosaic_planner::scope::{Refusal, Scope};
use mosaic_planner::{run_read, Read};
use std::ffi::OsStr;
use std::fs;
use std::os::unix::ffi::OsStrExt;
use std::os::unix::fs::symlink;
use std::path::PathBuf;
use std::process::Command;
use std::time::{Duration, Instant};
use tempfile::TempDir;

const CAP: usize = 64 * 1024;

struct Fx {
    _tmp: TempDir,
    dir: PathBuf,
    scope: Scope,
}

impl Fx {
    fn new() -> Fx {
        let tmp = tempfile::tempdir().unwrap();
        let base = tmp.path().canonicalize().unwrap();
        let dir = base.join("dir");
        fs::create_dir(&dir).unwrap();
        let file = base.join("grants.toml");
        fs::write(&file, format!("[grants]\nread = [{dir:?}]\n")).unwrap();
        let grants = Grants::load(&file).unwrap();
        let scope = Scope::new(grants, &dir, &base.join("l.db")).unwrap();
        Fx {
            _tmp: tmp,
            dir,
            scope,
        }
    }
    fn write(&self, name: &str, bytes: impl AsRef<[u8]>) {
        let p = self.dir.join(name);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(p, bytes).unwrap();
    }
    fn fifo(&self, name: &str) {
        let ok = Command::new("mkfifo").arg(self.dir.join(name)).status();
        assert!(ok.unwrap().success());
    }
    fn run(&self, call: ReadCall) -> Result<Read, Refusal> {
        run_read(&self.scope, &call, Instant::now() + Duration::from_secs(60))
    }
    fn list(&self, path: &str) -> Result<Read, Refusal> {
        self.run(ReadCall::ListFolder { path: path.into() })
    }
    fn read(&self, path: &str) -> Result<Read, Refusal> {
        self.run(ReadCall::ReadFile { path: path.into() })
    }
    fn search(&self, query: &str) -> Read {
        self.run(ReadCall::SearchText {
            query: query.into(),
        })
        .unwrap()
    }
}

#[test]
fn secrets_never_come_back() {
    let fx = Fx::new();
    fx.write(".env", "SECRET=hunter2\n");
    fx.write(".ssh/config", "hunter2");
    fx.write("venv/a", "hunter2");
    symlink(".env", fx.dir.join("link")).unwrap();
    symlink(".ssh", fx.dir.join("linkdir")).unwrap();
    fs::hard_link(fx.dir.join(".env"), fx.dir.join("hard")).unwrap();

    for path in [".env", "link", "hard", "linkdir/config", "venv/a"] {
        let got = fx.read(path);
        assert!(matches!(got, Err(Refusal::Excluded)), "{path}");
    }
    for path in [".ssh", "linkdir", "venv"] {
        assert!(matches!(fx.list(path), Err(Refusal::Excluded)), "{path}");
    }
    let list = fx.list(".").unwrap();
    assert_eq!(list.sources, ["./"]);
    assert_eq!(
        list.content,
        ".env (excluded)\n.ssh/ (excluded)\nhard (excluded)\n\
         link (excluded)\nlinkdir (excluded)\nvenv/ (excluded)\n"
    );
    for query in ["hunter2", "secret"] {
        let found = fx.search(query);
        assert!(!found.content.contains("hunter2"), "{}", found.content);
        assert!(found.sources.is_empty(), "{:?}", found.sources);
    }
}

#[test]
fn a_fifo_does_not_hang() {
    let fx = Fx::new();
    fx.fifo("pipe");
    assert!(matches!(fx.read("pipe"), Err(Refusal::Missing(_))));
    assert!(matches!(fx.list("pipe"), Err(Refusal::Missing(_))));
    assert!(fx.search("x").sources.is_empty());
}

#[test]
fn read_file_returns_text_up_to_the_cap() {
    let fx = Fx::new();
    fx.write("sub/a.txt", "hello\n");
    fx.write("big", "a".repeat(200 * 1024));
    fx.write("exact", "a".repeat(CAP));
    // The cap falls inside a two-byte character.
    fx.write("split", format!("a{}", "é".repeat(CAP)));
    fx.write("nul", b"a\0b");
    fx.write("latin1", b"caf\xe9");
    fx.write("cut-char", b"ok\xc3");

    let got = fx.read("sub/../sub/a.txt").unwrap();
    assert_eq!(got.content, "hello\n");
    assert_eq!(got.sources, ["sub/a.txt"]);
    for name in ["big", "split"] {
        let got = fx.read(name).unwrap().content;
        assert!(got.ends_with("\n[cut off]"), "{name}");
        assert!(got.len() <= CAP + "\n[cut off]".len(), "{name}");
    }
    assert_eq!(fx.read("exact").unwrap().content.len(), CAP);
    for name in ["nul", "latin1", "cut-char", "sub"] {
        assert!(matches!(fx.read(name), Err(Refusal::Missing(_))), "{name}");
    }
    assert!(matches!(fx.read("a\0b"), Err(Refusal::Missing(_))));
    assert!(matches!(fx.read("../grants.toml"), Err(Refusal::Outside)));
}

#[test]
fn names_are_escaped_and_long_listings_cut() {
    let fx = Fx::new();
    fx.write("sub/\x1b[31m", "needle");
    fs::write(
        fx.dir.join("sub").join(OsStr::from_bytes(b"b\xff")),
        "needle",
    )
    .unwrap();
    fs::create_dir(fx.dir.join("sub/c")).unwrap();
    let list = fx.list("sub").unwrap();
    assert_eq!(list.content, "\\x1b[31m\nb\\xff\nc/\n");
    assert_eq!(list.sources, ["sub"]);
    assert_eq!(fx.search("needle").sources, ["sub/\\x1b[31m", "sub/b\\xff"]);

    for i in 0..400 {
        fx.write(&format!("many/{i:03}{}", "n".repeat(200)), "");
    }
    let got = fx.list("many").unwrap().content;
    assert!(got.ends_with("[cut off]"));
    assert!(got.len() <= CAP + "[cut off]".len());
}

#[test]
fn search_reports_only_what_matched() {
    let fx = Fx::new();
    fx.write("sub/a.txt", "one\na NEEDLE here\n");
    fx.write("b.txt", "nothing");
    fx.write("large", "needle\n".repeat(200_000));
    fx.write("bin", b"needle\0");
    symlink("sub", fx.dir.join("again")).unwrap();

    let got = fx.search("Needle");
    assert_eq!(got.sources, ["sub/a.txt"]);
    assert_eq!(
        got.content,
        "sub/a.txt:2: a NEEDLE here\n[2 skipped: too large, not text or unreadable]\n"
    );
    assert!(fx.search("absent").sources.is_empty());
}

#[test]
fn search_stops_at_the_cap_and_the_deadline() {
    let fx = Fx::new();
    fx.write("long", "needle ".repeat(20_000));
    fx.write("more", "needle");
    let got = fx.search("needle");
    assert!(got.content.starts_with("long:1: needle"));
    assert!(got.content.ends_with("\n[cut off]"));
    assert!(got.content.len() <= CAP + "\n[cut off]".len());
    assert_eq!(got.sources, ["long"]);

    let call = ReadCall::SearchText {
        query: "needle".into(),
    };
    let late = run_read(&fx.scope, &call, Instant::now()).unwrap();
    assert_eq!(late.content, "[cut off]");
    assert!(late.sources.is_empty());
}

#[test]
fn read_file_gives_the_text_of_a_pdf() {
    let fx = Fx::new();
    // Told by its first bytes, not its name.
    fx.write("lease.bin", pdf(&["rent is due", "second page"]));
    fx.write("scan.pdf", pdf(&[""]));
    fx.write("notes.pdf", "plain text\n");
    let read = fx.read("lease.bin").unwrap();
    assert!(read.content.contains("rent is due"), "{}", read.content);
    assert!(read.content.contains("second page"), "{}", read.content);
    assert!(!read.content.contains('\x0c'));
    assert_eq!(read.sources, ["lease.bin"]);
    assert!(matches!(
        fx.read("scan.pdf"),
        Err(Refusal::Missing(why)) if why.contains("no text could be read")
    ));
    assert_eq!(fx.read("notes.pdf").unwrap().content, "plain text\n");
}

#[test]
fn search_text_skips_a_pdf_even_an_ascii_one() {
    let fx = Fx::new();
    fx.write("a.pdf", pdf(&["needle"]));
    let read = fx.search("needle");
    assert!(read.sources.is_empty(), "{}", read.content);
    assert!(read.content.contains("[1 skipped"), "{}", read.content);
}
