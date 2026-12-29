use mosaic_broker::grants::Grants;
use mosaic_contracts::Report;
use mosaic_model::{Message, Model, ModelError, Reply, ToolDef, ToolRequest};
use mosaic_planner::findings::{scan, Findings};
use mosaic_planner::scope::Scope;
use mosaic_planner::{Limits, Stop};
use serde_json::{json, Value};
use std::collections::VecDeque;
use std::fs;
use std::time::Duration;
use tempfile::TempDir;

const SEARCHING: &str = "searching the folder for settings and services";

/// Plays back a script; when it runs out, says `done`.
#[derive(Default)]
struct Fake {
    script: VecDeque<Result<Reply, ModelError>>,
    /// Tool count of each call.
    calls: Vec<usize>,
    /// The messages of the first call, and of the last.
    first: Vec<Message>,
    seen: Vec<Message>,
}

impl Model for Fake {
    fn next(
        &mut self,
        messages: &[Message],
        tools: &[ToolDef],
        limit: Duration,
    ) -> Result<Reply, ModelError> {
        assert!(!limit.is_zero());
        if self.calls.is_empty() {
            self.first = messages.to_vec();
        }
        self.calls.push(tools.len());
        self.seen = messages.to_vec();
        self.script
            .pop_front()
            .unwrap_or_else(|| Ok(Reply::Text("done".into())))
    }
}

impl Fake {
    fn request(&self) -> &str {
        match &self.first[1] {
            Message::User(text) => text,
            other => panic!("{other:?}"),
        }
    }

    /// Everything sent except the model's own call arguments.
    fn sent(&self) -> String {
        self.seen
            .iter()
            .filter_map(|m| match m {
                Message::System(t) | Message::User(t) => Some(t.as_str()),
                Message::Tool { content, .. } => Some(content),
                Message::Assistant { .. } => None,
            })
            .collect()
    }
}

fn fake(script: Vec<Reply>) -> Fake {
    Fake {
        script: script.into_iter().map(Ok).collect(),
        ..Fake::default()
    }
}

fn call(name: &str, args: Value) -> Reply {
    Reply::Tools(vec![ToolRequest {
        name: name.into(),
        args,
    }])
}

fn read(path: &str) -> Reply {
    call("read_file", json!({ "path": path }))
}

fn system(name: &str, file: &str) -> Reply {
    call(
        "report_dependency",
        json!({"kind": "system", "name": name, "file": file}),
    )
}

fn folder(files: &[(&str, &str)]) -> (TempDir, Scope) {
    let tmp = tempfile::tempdir().unwrap();
    let base = tmp.path().canonicalize().unwrap();
    fs::create_dir(base.join("repo")).unwrap();
    for (name, body) in files {
        let path = base.join("repo").join(name);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, body).unwrap();
    }
    let grants = base.join("grants.toml");
    fs::write(&grants, format!("[grants]\nread = [{base:?}]\n")).unwrap();
    let grants = Grants::load(&grants).unwrap();
    let scope = Scope::new(grants, &base.join("repo"), &base.join("l.db")).unwrap();
    (tmp, scope)
}

fn run_with(files: &[(&str, &str)], model: &mut Fake, limits: Limits) -> (Findings, Vec<String>) {
    let (_tmp, scope) = folder(files);
    let mut lines = Vec::new();
    let found = scan(model, &scope, &limits, &mut |l| lines.push(l.to_string()));
    (found, lines)
}

fn run(files: &[(&str, &str)], model: &mut Fake) -> Findings {
    run_with(files, model, Limits::default()).0
}

#[test]
fn redis_in_readme() {
    let mut model = fake(vec![system("redis", "./README.md")]);
    let (found, lines) = run_with(
        &[("README.md", "Needs Redis running.")],
        &mut model,
        Limits::default(),
    );
    assert_eq!(found.items.len(), 1);
    assert_eq!(found.items[0].file, "README.md");
    assert!(
        matches!(&found.items[0].report, Report::Dependency { name, .. } if name == "redis"),
        "{:?}",
        found.items[0]
    );
    assert_eq!(found.read, ["README.md"]);
    assert!(model.request().contains("Needs Redis running."));
    assert_eq!(model.calls, [6, 6]);
    assert_eq!(lines, [SEARCHING]);
}

#[test]
fn ci_and_compose_files_are_preloaded() {
    let mut model = fake(vec![]);
    let found = run(
        &[
            (".github/workflows/b.yaml", "BBB"),
            (".github/workflows/a.yml", "AAA"),
            (".github/workflows/c.txt", "CCC"),
            ("compose.yml", "DDD"),
        ],
        &mut model,
    );
    let request = model.request();
    let at = |s| request.find(s).unwrap();
    assert!(at("DDD") < at("AAA") && at("AAA") < at("BBB"));
    assert!(!request.contains("CCC"));
    assert_eq!(
        found.read,
        [
            "compose.yml",
            ".github/workflows/a.yml",
            ".github/workflows/b.yaml"
        ]
    );
}

#[test]
fn preload_is_capped_and_counted() {
    let long = "x".repeat(20_000);
    let files: &[(&str, &str)] = &[("README.md", &long), ("Dockerfile", &long)];
    let mut model = fake(vec![]);
    run(files, &mut model);
    assert!(model.request().len() < 13 * 1024);

    let mut model = fake(vec![system("redis", "README.md")]);
    let limits = Limits {
        total: 1024,
        ..Limits::default()
    };
    let (found, _) = run_with(files, &mut model, limits);
    assert!(model.request().len() < 1200);
    assert_eq!(found.stopped, Some(Stop::Bytes));
    assert_eq!(model.calls, [3]);
    assert_eq!(found.items.len(), 1);
}

#[test]
fn redis_in_code() {
    let mut model = fake(vec![read("src/app.py"), system("redis", "src/app.py")]);
    let (found, lines) = run_with(
        &[("src/app.py", "connect()")],
        &mut model,
        Limits::default(),
    );
    assert_eq!(found.items.len(), 1);
    assert_eq!(found.read, ["src/app.py"]);
    assert_eq!(lines, [SEARCHING, "read read_file src/app.py"]);
}

#[test]
fn unread_file_is_dropped() {
    let mut model = fake(vec![system("redis", "secret.md"), read("secret.md")]);
    let found = run(&[("secret.md", "nothing")], &mut model);
    assert!(found.items.is_empty());
    assert_eq!(found.dropped, 1);
    assert_eq!(found.read, ["secret.md"]);
}

#[test]
fn env_is_never_sent() {
    let mut model = fake(vec![
        read(".env"),
        read(".env.example"),
        call("search_text", json!({"query": "MARKER123"})),
    ]);
    run(
        &[
            (".env", "K=MARKER123"),
            (".env.example", "K=MARKER123 redis"),
        ],
        &mut model,
    );
    assert_eq!(model.calls.len(), 4);
    assert!(!model.sent().contains("MARKER123"));
}

#[test]
fn other_tools_are_refused() {
    let mut model = fake(vec![
        call("git_status", json!({})),
        call("file_write", json!({"path": "a", "content": "b"})),
    ]);
    let (_, lines) = run_with(&[], &mut model, Limits::default());
    assert!(model.sent().contains("no such tool"));
    assert!(
        lines[1..].iter().all(|l| l.starts_with("refused: ")),
        "{lines:?}"
    );
    assert_eq!(lines.len(), 3);
}

#[test]
fn duplicates_listed_once() {
    let mut model = fake(vec![
        system("Redis", "README.md"),
        system("redis", "README.md"),
    ]);
    assert_eq!(run(&[("README.md", "x")], &mut model).items.len(), 1);
}

#[test]
fn empty_version_is_no_version_and_bad_reports_are_refused() {
    let dependency = |name: &str, version: Value| {
        call(
            "report_dependency",
            json!({"kind": "tool", "name": name, "version": version, "file": "README.md"}),
        )
    };
    let mut model = fake(vec![
        dependency("a", Value::Null),
        dependency("b", json!("")),
        call("report_note", json!({"text": "t", "file": 1})),
    ]);
    let found = run(&[("README.md", "x")], &mut model);
    assert_eq!(found.items.len(), 2);
    for item in &found.items {
        assert!(matches!(
            item.report,
            Report::Dependency { version: None, .. }
        ));
    }
    let Some(Message::Tool { content, .. }) = model.seen.last() else {
        panic!()
    };
    assert_ne!(content, "noted");
    assert!(content.chars().count() <= 150);
}

#[test]
fn at_most_fifty_items() {
    let calls = (0..60)
        .map(|i| ToolRequest {
            name: "report_setting".into(),
            args: json!({"key": format!("K{i}"), "file": "README.md"}),
        })
        .collect();
    let mut model = fake(vec![Reply::Tools(calls)]);
    let keys: String = (0..60).map(|i| format!("K{i} ")).collect();
    assert_eq!(run(&[("README.md", &keys)], &mut model).items.len(), 50);
}

#[test]
fn error_after_report_keeps_items() {
    let mut model = fake(vec![system("redis", "README.md")]);
    model.script.push_back(Err(ModelError::Timeout));
    let found = run(&[("README.md", "x")], &mut model);
    assert_eq!(found.items.len(), 1);
    assert!(found.failed.is_some());
    assert_eq!(found.read, ["README.md"]);
}

#[test]
fn unreachable_model_read_nothing() {
    let mut model = Fake::default();
    let address = "127.0.0.1:1".parse().unwrap();
    model
        .script
        .push_back(Err(ModelError::Unreachable(address)));
    let found = run(&[("README.md", "redis")], &mut model);
    assert!(found.failed.is_some());
    assert!(found.read.is_empty());
}

#[test]
fn round_limit_offers_reports_only() {
    let mut model = fake(vec![read("a"), read("a"), read("a"), system("redis", "a")]);
    let limits = Limits {
        rounds: 2,
        ..Limits::default()
    };
    let (found, _) = run_with(&[("a", "x")], &mut model, limits);
    assert_eq!(found.stopped, Some(Stop::Rounds));
    assert_eq!(model.calls, [6, 6, 3]);
}

#[test]
fn talk_only() {
    let mut model = fake(vec![]);
    let found = run(&[("README.md", "x")], &mut model);
    assert!(found.items.is_empty());
    assert!(found.failed.is_none());
    assert_eq!(found.stopped, None);
    assert_eq!(model.calls, [6]);
}

#[test]
fn deep_file_is_scanned() {
    let mut model = fake(vec![system("redis", "a/b/c/worker.py")]);
    let found = run(
        &[("a/b/c/worker.py", "r = redis.Redis()"), ("bin", "\0")],
        &mut model,
    );
    assert!(model.request().contains("a/b/c/worker.py:1:"));
    assert_eq!(found.items.len(), 1);
    assert_eq!(found.read, ["a/b/c/worker.py"]);
    assert_eq!((found.scanned, found.unscanned), (1, 1));
}

#[test]
fn scan_skips_excluded() {
    let line = "redis MARKER123";
    let mut model = fake(vec![]);
    let found = run(
        &[
            (".env", line),
            ("node_modules/x.js", line),
            ("target/y.rs", line),
        ],
        &mut model,
    );
    assert!(!model.sent().contains("MARKER123"));
    assert!(found.read.is_empty());
}

#[test]
fn noisy_word_is_capped() {
    let (_tmp, scope) = folder(&[("zz/queue.py", "kafka")]);
    for i in 0..50 {
        fs::write(scope.dir().join(format!("f{i:02}.py")), "redis\n").unwrap();
    }
    let mut model = fake(vec![]);
    let found = scan(&mut model, &scope, &Limits::default(), &mut |_| {});
    assert_eq!(model.request().matches(": redis").count(), 3);
    assert!(model.request().contains("zz/queue.py:1: kafka"));
    assert_eq!(found.hidden, 47);
}

#[test]
fn a_read_counts_only_once_its_result_is_delivered() {
    let both = Reply::Tools(
        [
            ("read_file", json!({"path": "a.py"})),
            (
                "report_dependency",
                json!({"kind": "system", "name": "redis", "file": "a.py"}),
            ),
        ]
        .map(|(name, args)| ToolRequest {
            name: name.into(),
            args,
        })
        .into(),
    );
    let mut model = fake(vec![both]);
    let found = run(&[("a.py", "x")], &mut model);
    assert!(found.items.is_empty());
    assert_eq!(found.dropped, 1);
    assert_eq!(found.read, ["a.py"]);

    let mut model = fake(vec![read("a.py")]);
    model.script.push_back(Err(ModelError::Timeout));
    assert!(run(&[("a.py", "x")], &mut model).read.is_empty());
}

#[test]
fn reports_over_the_total_end_the_calls() {
    let calls = (0..40)
        .map(|i| ToolRequest {
            name: "report_setting".into(),
            args: json!({"key": format!("K{i}"), "file": "README.md"}),
        })
        .collect();
    let mut model = fake(vec![Reply::Tools(calls)]);
    let limits = Limits {
        total: 500,
        ..Limits::default()
    };
    let keys: String = (0..40).map(|i| format!("K{i} ")).collect();
    let (found, _) = run_with(&[("README.md", &keys)], &mut model, limits);
    assert_eq!(model.calls, [6]);
    assert_eq!(found.items.len(), 40);
    assert_eq!(found.stopped, Some(Stop::Bytes));
}

#[test]
fn read_then_report_overflow_still_gets_the_last_call() {
    let first = [
        ("read_file", json!({"path": "a.py"})),
        (
            "report_dependency",
            json!({"kind": "system", "name": "redis", "file": "README.md"}),
        ),
    ]
    .map(|(name, args)| ToolRequest {
        name: name.into(),
        args,
    });
    let mut model = fake(vec![Reply::Tools(first.into()), system("kafka", "a.py")]);
    let limits = Limits {
        total: 1000,
        ..Limits::default()
    };
    let long = "x".repeat(2000);
    let (found, _) = run_with(&[("README.md", "hi"), ("a.py", &long)], &mut model, limits);
    assert_eq!(found.items.len(), 2);
    assert_eq!(found.stopped, Some(Stop::Bytes));
    assert_eq!(model.calls, [6, 3]);
}

#[test]
fn envrc_is_never_sent() {
    let mut model = fake(vec![read(".envrc")]);
    let found = run(&[(".envrc", "export REDIS=MARKER123")], &mut model);
    assert!(!model.sent().contains("MARKER123"));
    assert!(found.read.is_empty());
}

#[test]
fn preload_name_linked_to_env_is_not_sent() {
    let (_tmp, scope) = folder(&[(".env", "redis=MARKER123")]);
    std::os::unix::fs::symlink(".env", scope.dir().join("README.md")).unwrap();
    let mut model = fake(vec![read("README.md")]);
    let found = scan(&mut model, &scope, &Limits::default(), &mut |_| {});
    assert!(!model.sent().contains("MARKER123"));
    assert!(found.read.is_empty());
}

fn setting(key: &str, file: &str) -> Reply {
    call("report_setting", json!({"key": key, "file": file}))
}

#[test]
fn a_setting_its_file_does_not_name_is_dropped() {
    let mut model = fake(vec![
        setting("API_KEY", "README.md"),
        setting("PORT", "README.md"),
    ]);
    let found = run(&[("README.md", "set port")], &mut model);
    assert_eq!((found.items.len(), found.dropped), (1, 1));
}

#[test]
fn one_name_of_two_kinds_is_two_items() {
    let library = call(
        "report_dependency",
        json!({"kind": "library", "name": "redis", "file": "README.md"}),
    );
    let mut model = fake(vec![library, system("redis", "README.md")]);
    assert_eq!(run(&[("README.md", "redis")], &mut model).items.len(), 2);
}

#[test]
fn env_suffixed_files_are_not_searched() {
    let mut model = fake(vec![]);
    run(&[("prod.env", "REDIS=MARKER123")], &mut model);
    assert!(!model.sent().contains("MARKER123"));
}

#[test]
fn the_search_obeys_the_time_limit() {
    let mut model = fake(vec![]);
    let limits = Limits {
        time: Duration::ZERO,
        ..Limits::default()
    };
    let (found, _) = run_with(&[("a.py", "redis")], &mut model, limits);
    assert_eq!(found.scanned, 0);
    assert!(found.unscanned > 0 && found.cut);
}

#[test]
fn clients_of_a_server_are_asked_about() {
    let mut model = fake(vec![]);
    run(&[], &mut model);
    assert!(model.sent().contains("also needs that server"));
}

#[test]
fn a_name_inside_another_word_is_not_named() {
    let named = |name: &str, text: &str| {
        let mut model = fake(vec![system(name, "README.md")]);
        run(&[("README.md", text)], &mut model).items[0].named
    };
    assert!(!named("go", "google django"));
    assert!(!named("redis", "redis_url"));
    assert!(named("go", "google, then go"));
    assert!(named("redis", "r = redis.Redis()"));
    assert!(named("redis", "redis://localhost"));

    let mut model = fake(vec![setting("PORT", "README.md")]);
    let found = run(&[("README.md", "support")], &mut model);
    assert_eq!((found.items.len(), found.dropped), (0, 1));
}
