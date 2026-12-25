use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::path::PathBuf;
use std::process::{Command, Output};
use std::thread;
use tempfile::TempDir;

struct Fx {
    _t: TempDir,
    home: PathBuf,
    repo: PathBuf,
}

/// A temp HOME with a repository holding a modified `a.txt` and, if `granted`,
/// a read grant over all of HOME.
fn fixture(granted: bool) -> Fx {
    let t = tempfile::tempdir().unwrap();
    let home = t.path().canonicalize().unwrap();
    let repo = home.join("repo");
    fs::create_dir(&repo).unwrap();
    let git = |args: &[&str]| {
        let o = Command::new("git")
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .env("GIT_CONFIG_GLOBAL", "/dev/null")
            .arg("-C")
            .arg(&repo)
            .args(["-c", "user.name=t", "-c", "user.email=t@t"])
            .args(args)
            .output()
            .unwrap();
        assert!(o.status.success(), "git {args:?}");
    };
    git(&["init", "-q", "-b", "main"]);
    fs::write(repo.join("a.txt"), "one\n").unwrap();
    git(&["add", "."]);
    git(&["commit", "-q", "-m", "init"]);
    fs::write(repo.join("a.txt"), "two\n").unwrap();
    if granted {
        let conf = home.join(".config/mosaic");
        fs::create_dir_all(&conf).unwrap();
        let text = format!("[grants]\nread = [{:?}]\n", home.to_str().unwrap());
        fs::write(conf.join("grants.toml"), text).unwrap();
    }
    Fx { _t: t, home, repo }
}

/// A model server that answers each request with the next reply. It returns
/// the address and the request bodies received so far.
fn fake(replies: Vec<String>) -> (String, std::sync::mpsc::Receiver<String>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap().to_string();
    let (sent, received) = std::sync::mpsc::channel();
    thread::spawn(move || {
        for body in replies {
            let mut reader = BufReader::new(listener.accept().unwrap().0);
            let mut length = 0;
            loop {
                let mut line = String::new();
                reader.read_line(&mut line).unwrap();
                let line = line.to_ascii_lowercase();
                if let Some(v) = line.strip_prefix("content-length:") {
                    length = v.trim().parse().unwrap();
                }
                if line == "\r\n" {
                    break;
                }
            }
            let mut request = vec![0; length];
            reader.read_exact(&mut request).unwrap();
            let _ = sent.send(String::from_utf8(request).unwrap());
            write!(
                reader.get_mut(),
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            )
            .unwrap();
        }
    });
    (addr, received)
}

fn says(text: &str) -> String {
    serde_json::json!({"message": {"content": text}}).to_string()
}

fn calls(name: &str, args: serde_json::Value) -> String {
    serde_json::json!({"message": {"tool_calls": [{"function": {"name": name, "arguments": args}}]}})
        .to_string()
}

/// `mosaic ask`, run in the repository.
fn ask(f: &Fx, server: &str, more: &[&str]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_mosaic"))
        .args(["ask", "what changed here?", "--server", server])
        .args(more)
        .env("HOME", &f.home)
        .current_dir(&f.repo)
        .output()
        .unwrap()
}

fn out(o: &Output) -> String {
    String::from_utf8_lossy(&o.stdout).into_owned()
}

fn err(o: &Output) -> String {
    String::from_utf8_lossy(&o.stderr).into_owned()
}

#[test]
fn reads_answers_and_lists_sources() {
    let f = fixture(true);
    let (server, requests) = fake(vec![
        calls("git_diff", serde_json::json!({})),
        says("a.txt changed\nfrom one to two"),
    ]);
    let o = ask(&f, &server, &[]);
    assert_eq!(o.status.code(), Some(0), "{}", err(&o));
    assert_eq!(
        out(&o),
        "read git_diff\n\na.txt changed\nfrom one to two\nSources:\n  git diff\n"
    );
    let first = requests.recv().unwrap();
    let first: serde_json::Value = serde_json::from_str(&first).unwrap();
    assert_eq!(first["model"], "qwen3.5:4b");
    assert!(requests.recv().unwrap().contains("+two"));
    assert!(!f.home.join(".local").exists(), "ask creates no file");
}

#[test]
fn an_answer_without_reads_says_so_and_is_escaped() {
    let f = fixture(true);
    let (server, _) = fake(vec![says("\u{1b}[2Jhi")]);
    let o = ask(&f, &server, &["--dir", f.repo.to_str().unwrap()]);
    assert_eq!(o.status.code(), Some(0), "{}", err(&o));
    assert!(!out(&o).contains('\u{1b}'), "{:?}", out(&o));
    assert!(out(&o).contains("[2Jhi"), "{}", out(&o));
    assert!(out(&o).ends_with("\nSources: none; this answer is from the model alone\n"));
}

#[test]
fn a_limit_is_reported_and_is_no_answer() {
    let f = fixture(true);
    let (server, _) = fake(vec![calls("git_diff", serde_json::json!({})); 9]);
    let o = ask(&f, &server, &[]);
    assert_eq!(o.status.code(), Some(1), "{}", err(&o));
    assert!(
        out(&o).ends_with(
            "\nStopped: round limit reached. Not read: git_diff\nSources:\n  git diff\n"
        ),
        "{}",
        out(&o)
    );
}

#[test]
fn the_ledger_is_never_read() {
    let f = fixture(true);
    let ledger = f.repo.join("history");
    fs::write(&ledger, "secret-marker").unwrap();
    let (server, requests) = fake(vec![
        calls("read_file", serde_json::json!({"path": "history"})),
        says("no"),
    ]);
    let o = ask(&f, &server, &["--ledger", ledger.to_str().unwrap()]);
    assert!(out(&o).contains("excluded: history"), "{}", out(&o));
    requests.recv().unwrap();
    assert!(!requests.recv().unwrap().contains("secret-marker"));
}

#[test]
fn no_server_names_the_fix() {
    let f = fixture(true);
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let server = listener.local_addr().unwrap().to_string();
    drop(listener);
    let o = ask(&f, &server, &[]);
    assert_eq!(o.status.code(), Some(1));
    assert!(err(&o).contains("ollama serve"), "{}", err(&o));
}

#[test]
fn only_loopback_servers() {
    let f = fixture(true);
    let o = ask(&f, "192.168.1.5:11434", &[]);
    assert_eq!(o.status.code(), Some(1));
    assert!(err(&o).contains("not a loopback address"), "{}", err(&o));
}

#[test]
fn no_grants_file_denies() {
    let f = fixture(false);
    let o = ask(&f, "127.0.0.1:11434", &[]);
    assert_eq!(o.status.code(), Some(1));
    assert!(err(&o).contains("no grants file"), "{}", err(&o));
}

#[test]
fn what_was_not_seen_is_said() {
    let f = fixture(true);
    fs::write(f.repo.join(".env"), "S=1").unwrap();
    fs::write(f.repo.join("big"), "y".repeat(20_000)).unwrap();
    let (server, _) = fake(vec![
        calls("git_status", serde_json::json!({})),
        calls("read_file", serde_json::json!({"path": "big"})),
        says("ok"),
    ]);
    let o = ask(&f, &server, &[]);
    assert!(
        out(&o).contains("read git_status\n1 excluded files have changes, not shown\n"),
        "{}",
        out(&o)
    );
    assert!(
        out(&o).contains("\nSeen only in part: read_file big\nSources:\n"),
        "{}",
        out(&o)
    );
}
