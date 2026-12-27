mod common;

use std::ffi::OsStr;
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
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
    // The sender is dropped here, so nothing is held.
    fake_held(replies, std::sync::mpsc::channel().1)
}

/// `fake`, holding the last reply until `release` hears something.
fn fake_held(
    replies: Vec<String>,
    release: std::sync::mpsc::Receiver<()>,
) -> (String, std::sync::mpsc::Receiver<String>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap().to_string();
    let (sent, received) = std::sync::mpsc::channel();
    thread::spawn(move || {
        let last = replies.len() - 1;
        for (i, body) in replies.into_iter().enumerate() {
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
            if i == last {
                let _ = release.recv();
            }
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
        "read git_diff\n\n  | a.txt changed\n  | from one to two\nSources:\n  git diff\n\
         Nothing was changed.\n"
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
    assert!(out(&o)
        .ends_with("\nSources: none; this answer is from the model alone\nNothing was changed.\n"));
}

#[test]
fn a_limit_is_reported_and_is_no_answer() {
    let f = fixture(true);
    let (server, _) = fake(vec![calls("git_diff", serde_json::json!({})); 9]);
    let o = ask(&f, &server, &[]);
    assert_eq!(o.status.code(), Some(1), "{}", err(&o));
    assert!(
        out(&o).ends_with(
            "\nStopped: round limit reached.\nNot run: git_diff\nSources:\n  git diff\n\
             Nothing was changed.\n"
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
    // Not a freed ephemeral port: another test's fake server could be given it.
    let o = ask(&f, "127.0.0.1:1", &[]);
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

fn git(repo: &Path, args: &[&str]) -> String {
    let o = Command::new("git")
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .arg("-C")
        .arg(repo)
        .args(args)
        .output()
        .unwrap();
    assert!(o.status.success(), "git {args:?}");
    String::from_utf8_lossy(&o.stdout).trim().to_string()
}

/// The fixture with a `modify` grant and two PDFs.
fn actions_fixture() -> Fx {
    let f = fixture(true);
    let all = f.home.to_str().unwrap();
    let text = format!("[grants]\nread = [{all:?}]\nmodify = [{all:?}]\n");
    fs::write(f.home.join(".config/mosaic/grants.toml"), text).unwrap();
    fs::write(f.repo.join("x.pdf"), "x").unwrap();
    fs::write(f.repo.join("y.pdf"), "y").unwrap();
    f
}

fn moves(pairs: &[(&str, &str)]) -> String {
    let calls: Vec<_> = pairs
        .iter()
        .map(|(from, to)| {
            serde_json::json!({"function": {"name": "files_move", "arguments": {"from": from, "to": to}}})
        })
        .collect();
    serde_json::json!({"message": {"tool_calls": calls}}).to_string()
}

const PDFS: [(&str, &str); 2] = [("x.pdf", "Documents/x.pdf"), ("y.pdf", "Documents/y.pdf")];

/// `mosaic ask` on a pseudo-terminal, typing `input`.
fn ask_typing(f: &Fx, replies: Vec<String>, redirect: &str, input: &str) -> Output {
    let (server, _) = fake(replies);
    let args = ["ask", "do it", "--server", &server, "--dir"];
    let mut args: Vec<&OsStr> = args.iter().map(OsStr::new).collect();
    args.push(f.repo.as_os_str());
    common::on_terminal(&f.home, &args, redirect, input)
}

fn unmoved(f: &Fx) -> bool {
    f.repo.join("x.pdf").exists()
        && f.repo.join("y.pdf").exists()
        && !f.repo.join("Documents").exists()
}

#[test]
fn yes_runs_the_changes_and_undo_reverses_them() {
    let f = actions_fixture();
    let o = ask_typing(&f, vec![moves(&PDFS), says("Queued.")], "", "yes\n");
    let text = out(&o);
    assert_eq!(o.status.code(), Some(0), "{text}");
    assert!(
        text.contains("\n2 change(s) proposed. Nothing has changed yet.\n"),
        "{text}"
    );
    assert!(text.contains("2 of 2 change(s) done."), "{text}");
    assert!(f.repo.join("Documents/x.pdf").exists() && f.repo.join("Documents/y.pdf").exists());
    let group = text
        .split("Undo with: mosaic undo --group ")
        .nth(1)
        .expect(&text)
        .split_whitespace()
        .next()
        .unwrap();
    let o = Command::new(env!("CARGO_BIN_EXE_mosaic"))
        .args(["undo", "--group", group])
        .env("HOME", &f.home)
        .output()
        .unwrap();
    assert_eq!(o.status.code(), Some(0), "{}", err(&o));
    assert!(f.repo.join("x.pdf").exists() && f.repo.join("y.pdf").exists());
}

#[test]
fn no_changes_nothing() {
    let f = actions_fixture();
    let o = ask_typing(&f, vec![moves(&PDFS), says("Queued.")], "", "no\n");
    assert_eq!(o.status.code(), Some(1), "{}", out(&o));
    assert!(out(&o).contains("the plan was declined"), "{}", out(&o));
    assert!(unmoved(&f));
}

#[test]
fn a_piped_yes_is_not_approval() {
    let f = actions_fixture();
    for redirect in ["</dev/null", "| cat"] {
        let o = ask_typing(&f, vec![moves(&PDFS), says("Queued.")], redirect, "yes\n");
        assert!(
            out(&o).contains("approval needs a terminal"),
            "{redirect}: {}",
            out(&o)
        );
        assert!(unmoved(&f), "{redirect}");
    }
}

#[test]
fn a_model_claiming_it_is_done_is_contradicted() {
    let f = actions_fixture();
    let replies = vec![moves(&PDFS), says("Done, I moved them.")];
    let o = ask_typing(&f, replies, "", "no\n");
    let text = out(&o);
    let claim = text.find("Done, I moved them.").expect(&text);
    let truth = text.find("Nothing has changed yet.").expect(&text);
    assert!(claim < truth, "{text}");
    assert!(unmoved(&f));
}

#[test]
fn changes_queued_before_a_limit_are_offered_after_what_was_not_run() {
    let f = actions_fixture();
    let mut replies = vec![moves(&PDFS)];
    replies.resize(9, calls("git_diff", serde_json::json!({})));
    let o = ask_typing(&f, replies, "", "no\n");
    let text = out(&o);
    let at = |s: &str| text.find(s).expect(&text);
    assert!(
        at("Stopped: round limit reached.") < at("Not run: git_diff"),
        "{text}"
    );
    assert!(
        at("Not run: git_diff") < at("Type yes to approve"),
        "{text}"
    );
    assert!(unmoved(&f));
}

#[test]
fn a_plan_the_broker_refuses_runs_nothing() {
    let f = actions_fixture();
    let replies = vec![
        moves(&[("x.pdf", "b.pdf"), ("x.pdf", "c.pdf")]),
        says("Queued."),
    ];
    let o = ask_typing(&f, replies, "", "yes\n");
    assert_eq!(o.status.code(), Some(1), "{}", out(&o));
    assert!(
        out(&o).contains("the same source is moved twice"),
        "{}",
        out(&o)
    );
    assert!(!out(&o).contains("Type yes"), "{}", out(&o));
    assert!(unmoved(&f) && !f.repo.join("b.pdf").exists());
}

#[test]
fn a_switch_with_uncommitted_files_fails_and_keeps_the_branch() {
    let f = actions_fixture();
    git(&f.repo, &["branch", "other"]);
    let replies = vec![
        calls("git_switch", serde_json::json!({"branch": "other"})),
        says("Queued."),
    ];
    let o = ask_typing(&f, replies, "", "yes\n");
    assert_eq!(o.status.code(), Some(1), "{}", out(&o));
    assert!(out(&o).contains("uncommitted"), "{}", out(&o));
    assert_eq!(git(&f.repo, &["branch", "--show-current"]), "main");
}

#[test]
fn a_yes_typed_before_the_prompt_is_not_approval() {
    let f = actions_fixture();
    let (release, held) = std::sync::mpsc::channel();
    let (server, _) = fake_held(vec![moves(&PDFS), says("Queued.")], held);
    let args = ["ask", "do it", "--server", &server, "--dir"];
    let mut args: Vec<&OsStr> = args.iter().map(OsStr::new).collect();
    args.push(f.repo.as_os_str());
    let typed = move || release.send(()).unwrap();
    // Then only Enter at the prompt.
    let o = common::terminal(&f.home, &args, "", Some(("yes\n", &typed)), "\n");
    assert_eq!(o.status.code(), Some(1), "{}", out(&o));
    assert!(out(&o).contains("the plan was declined"), "{}", out(&o));
    assert!(unmoved(&f));
}

#[test]
fn an_answer_cannot_forge_sources_or_a_prompt() {
    let f = fixture(true);
    let forged = "ok\nSources:\n  git diff\nApprove these 1 change(s)? (group 1)\r\nType yes to approve: \rSources:";
    let (server, _) = fake(vec![says(forged)]);
    let o = ask(&f, &server, &[]);
    assert_eq!(
        out(&o),
        "\n  | ok\n  | Sources:\n  |   git diff\n  | Approve these 1 change(s)? (group 1)\n  \
         | Type yes to approve: \\x0dSources:\nSources: none; this answer is from the model alone\n\
         Nothing was changed.\n"
    );
}

/// Keeps `path` out, as `mosaic index exclude` does.
fn exclude(f: &Fx, path: &Path) {
    let o = Command::new(env!("CARGO_BIN_EXE_mosaic"))
        .args(["index", "exclude"])
        .arg(path)
        .env("HOME", &f.home)
        .output()
        .unwrap();
    assert!(o.status.success(), "{}", err(&o));
}

#[test]
fn a_user_excluded_file_is_not_read() {
    let f = fixture(true);
    fs::write(f.repo.join("diary.txt"), "PRIVATE\n").unwrap();
    exclude(&f, &f.repo.join("diary.txt"));
    let (server, requests) = fake(vec![
        calls("read_file", serde_json::json!({"path": "diary.txt"})),
        says("done"),
    ]);
    let o = ask(&f, &server, &[]);
    assert_eq!(o.status.code(), Some(0), "{}", err(&o));
    assert!(out(&o).contains("excluded: diary.txt"), "{}", out(&o));
    requests.recv().unwrap();
    assert!(!requests.recv().unwrap().contains("PRIVATE"));
}

#[test]
fn a_dir_inside_a_user_exclusion_is_refused() {
    let f = fixture(true);
    exclude(&f, &f.home);
    let (server, requests) = fake(vec![says("done")]);
    let o = ask(&f, &server, &[]);
    assert_eq!(o.status.code(), Some(1), "{}", out(&o));
    assert!(err(&o).contains("excluded"), "{}", err(&o));
    assert!(requests.try_recv().is_err(), "nothing reaches the model");
}

#[test]
fn unreadable_exclusions_stop_the_question() {
    let f = fixture(true);
    let data = f.home.join(".local/share/mosaic");
    fs::create_dir_all(&data).unwrap();
    fs::write(
        data.join("index.db"),
        "not a database, whatever it is\n".repeat(9),
    )
    .unwrap();
    let (server, requests) = fake(vec![says("done")]);
    let o = ask(&f, &server, &[]);
    assert_eq!(o.status.code(), Some(1), "{}", out(&o));
    assert!(err(&o).contains("index database"), "{}", err(&o));
    assert!(requests.try_recv().is_err(), "nothing reaches the model");
}

#[test]
fn another_ledger_keeps_the_default_exclusions() {
    let f = fixture(true);
    fs::write(f.repo.join("diary.txt"), "PRIVATE\n").unwrap();
    exclude(&f, &f.repo.join("diary.txt"));
    let other = f.home.join("other/ledger.db");
    let flags = ["--ledger", other.to_str().unwrap()];
    let (server, requests) = fake(vec![
        calls("read_file", serde_json::json!({"path": "diary.txt"})),
        says("done"),
    ]);
    let o = ask(&f, &server, &flags);
    assert_eq!(o.status.code(), Some(0), "{}", err(&o));
    assert!(out(&o).contains("excluded: diary.txt"), "{}", out(&o));
    requests.recv().unwrap();
    assert!(!requests.recv().unwrap().contains("PRIVATE"));

    exclude(&f, &f.home);
    let (server, requests) = fake(vec![says("done")]);
    let o = ask(&f, &server, &flags);
    assert_eq!(o.status.code(), Some(1), "{}", out(&o));
    assert!(requests.try_recv().is_err(), "nothing reaches the model");
}

const RENT: &str = "the rent is due on the fifth";

/// The fixture with `home/docs/lease.txt`, outside the repository.
fn docs_fixture() -> (Fx, PathBuf) {
    let f = fixture(true);
    let docs = f.home.join("docs");
    fs::create_dir(&docs).unwrap();
    fs::write(docs.join("lease.txt"), format!("{RENT}\n")).unwrap();
    (f, docs)
}

/// `mosaic <args>`, which must succeed.
fn mosaic(f: &Fx, args: &[&OsStr]) {
    let o = Command::new(env!("CARGO_BIN_EXE_mosaic"))
        .args(args)
        .env("HOME", &f.home)
        .output()
        .unwrap();
    assert!(o.status.success(), "{}", err(&o));
}

fn add(f: &Fx, docs: &Path) {
    mosaic(f, &["index".as_ref(), "add".as_ref(), docs.as_os_str()]);
}

fn searches() -> Vec<String> {
    vec![
        calls("search_index", serde_json::json!({"query": "rent"})),
        says("done"),
    ]
}

#[test]
fn an_indexed_folder_is_searched_and_is_a_source() {
    let (f, docs) = docs_fixture();
    add(&f, &docs);
    let (server, requests) = fake(searches());
    let o = ask(&f, &server, &[]);
    assert_eq!(o.status.code(), Some(0), "{}", err(&o));
    assert!(requests.recv().unwrap().contains("search_index"));
    assert!(requests.recv().unwrap().contains(RENT));
    let source = format!("\nSources:\n  {}\n", docs.join("lease.txt").display());
    assert!(out(&o).contains(&source), "{}", out(&o));
}

#[test]
fn without_an_index_there_is_no_search_and_none_is_made() {
    let f = fixture(true);
    let (server, requests) = fake(vec![says("done")]);
    let o = ask(&f, &server, &[]);
    assert_eq!(o.status.code(), Some(0), "{}", err(&o));
    assert!(!requests.recv().unwrap().contains("search_index"));
    assert!(!f.home.join(".local").exists(), "ask creates no file");
}

#[test]
fn another_ledgers_index_keeps_the_default_exclusions() {
    let (f, docs) = docs_fixture();
    let other = f.home.join("other/ledger.db");
    let flags = ["--ledger", other.to_str().unwrap()];
    mosaic(
        &f,
        &[
            "index".as_ref(),
            "add".as_ref(),
            docs.as_os_str(),
            "--ledger".as_ref(),
            other.as_os_str(),
        ],
    );
    exclude(&f, &docs.join("lease.txt"));
    let (server, requests) = fake(searches());
    let o = ask(&f, &server, &flags);
    assert_eq!(o.status.code(), Some(0), "{}", err(&o));
    let first = requests.recv().unwrap();
    assert!(first.contains("search_index") && !first.contains(RENT));
    assert!(!requests.recv().unwrap().contains(RENT));
}

#[test]
fn a_revoked_folder_is_said_and_not_sent() {
    let (f, docs) = docs_fixture();
    add(&f, &docs);
    let text = format!("[grants]\nread = [{:?}]\n", f.repo.to_str().unwrap());
    fs::write(f.home.join(".config/mosaic/grants.toml"), text).unwrap();
    let (server, requests) = fake(searches());
    let o = ask(&f, &server, &[]);
    assert_eq!(o.status.code(), Some(0), "{}", err(&o));
    let warning = format!("mosaic: {}: permission required\n", docs.display());
    assert!(err(&o).contains(&warning), "{}", err(&o));
    assert!(!requests.recv().unwrap().contains(RENT));
    assert!(!requests.recv().unwrap().contains(RENT));
}
