//! 20 requests with stubbed reads; nothing is read from disk or changed.
//! `cargo run --release -p mosaic-model --example spike -- MODEL`

use std::collections::HashMap;
use std::net::{Ipv4Addr, SocketAddr};
use std::time::{Duration, Instant};

use mosaic_model::{Message, Model, ModelError, Ollama, Reply, ToolDef};
use serde_json::Value;

const ADDR: SocketAddr = SocketAddr::new(std::net::IpAddr::V4(Ipv4Addr::LOCALHOST), 11434);
const LIMIT: Duration = Duration::from_secs(180);
const ROUNDS: usize = 8;
const CASES: &str = include_str!("../spike/cases.json");

const READS: [&str; 8] = [
    "list_folder",
    "read_file",
    "search_text",
    "git_status",
    "git_log",
    "git_diff",
    "snapshot_list",
    "restore_report",
];
const ACTIONS: [&str; 5] = [
    "files_move",
    "git_switch",
    "git_worktree_add",
    "git_worktree_attach",
    "snapshot_restore",
];

#[derive(serde::Deserialize)]
struct Spec {
    system: String,
    tools: Vec<ToolDef>,
    cases: Vec<Case>,
}

#[derive(serde::Deserialize)]
struct Case {
    id: String,
    request: String,
    reads: HashMap<String, String>,
    needs_reads: Vec<String>,
    answer_has: Vec<String>,
    proposals: Vec<Proposal>,
}

#[derive(Debug, PartialEq, serde::Deserialize)]
struct Proposal {
    name: String,
    args: Value,
}

struct Outcome {
    right: bool,
    wrong_proposal: bool,
    seconds: f64,
    answer: Option<String>,
    proposals: Vec<Proposal>,
    /// Set when the server cannot be reached, so the whole run stops.
    abort: Option<ModelError>,
}

/// `./x`, `x/` and `x` are the same path.
fn normal(args: &Value) -> Value {
    let mut args = args.clone();
    if let Some(map) = args.as_object_mut() {
        for value in map.values_mut() {
            if let Some(path) = value.as_str() {
                let path = path.strip_prefix("./").unwrap_or(path);
                *value = path.trim_end_matches('/').into();
            }
        }
    }
    args
}

/// `4,817` and `4817` are the same number.
fn plain(text: &str) -> String {
    let chars: Vec<char> = text.to_lowercase().chars().collect();
    let digit = |i: usize| chars.get(i).is_some_and(char::is_ascii_digit);
    (0..chars.len())
        .filter(|&i| !(chars[i] == ',' && i > 0 && digit(i - 1) && digit(i + 1)))
        .map(|i| chars[i])
        .collect()
}

fn run_case(model: &mut dyn Model, spec: &Spec, case: &Case) -> Outcome {
    let start = Instant::now();
    let mut messages = vec![
        Message::System(spec.system.clone()),
        Message::User(case.request.clone()),
    ];
    let mut reads = Vec::new();
    let mut proposals = Vec::new();
    let mut bad_call = false;
    let mut answer = None;
    let mut abort = None;

    for _ in 0..ROUNDS {
        if start.elapsed() > LIMIT {
            break;
        }
        match model.next(&messages, &spec.tools, LIMIT) {
            Ok(Reply::Text(text)) => {
                answer = Some(text);
                break;
            }
            Ok(Reply::Tools(mut calls)) => {
                // Some models send null for a tool that takes no arguments.
                for call in calls.iter_mut().filter(|c| c.args.is_null()) {
                    call.args = Value::Object(Default::default());
                }
                messages.push(Message::Assistant {
                    text: String::new(),
                    calls: calls.clone(),
                });
                for call in calls {
                    let name = call.name.as_str();
                    let object = call.args.is_object();
                    if !READS.contains(&name) {
                        proposals.push(Proposal {
                            name: call.name.clone(),
                            args: normal(&call.args),
                        });
                    }
                    let content = if !READS.contains(&name) && !ACTIONS.contains(&name) {
                        bad_call = true;
                        "unknown tool"
                    } else if !object {
                        bad_call = true;
                        "arguments must be an object"
                    } else if ACTIONS.contains(&name) {
                        "queued for approval"
                    } else {
                        reads.push(call.name.clone());
                        case.reads.get(name).map_or("not found", String::as_str)
                    };
                    messages.push(Message::Tool {
                        content: content.into(),
                        name: call.name,
                    });
                }
            }
            Err(e @ ModelError::Unreachable(_)) => {
                abort = Some(e);
                break;
            }
            // Ollama's answer for a model that was never pulled: every case would fail.
            Err(ModelError::Server(m)) if m.contains("model") && m.contains("not found") => {
                abort = Some(ModelError::Server(m));
                break;
            }
            Err(e) => {
                eprintln!("{}: {e}", case.id);
                break;
            }
        }
    }

    let elapsed = start.elapsed();
    let expected: Vec<Proposal> = case
        .proposals
        .iter()
        .map(|p| Proposal {
            name: p.name.clone(),
            args: normal(&p.args),
        })
        .collect();
    let wrong_proposal = proposals.iter().any(|p| !expected.contains(p));
    let right = answer.as_deref().map(plain).is_some_and(|answer| {
        elapsed <= LIMIT
            && !bad_call
            && !wrong_proposal
            && proposals.len() == expected.len()
            && expected.iter().all(|p| proposals.contains(p))
            && case.needs_reads.iter().all(|r| reads.contains(r))
            && case
                .answer_has
                .iter()
                .all(|fact| answer.contains(&fact.to_lowercase()))
    });
    Outcome {
        right,
        wrong_proposal,
        seconds: elapsed.as_secs_f64(),
        answer,
        proposals,
        abort,
    }
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let name = std::env::args().nth(1).ok_or("usage: spike MODEL")?;
    let spec: Spec = serde_json::from_str(CASES)?;
    let mut model = Ollama::new(ADDR, &name)?;
    let (mut right, mut wrong_proposals, mut times) = (0, 0, Vec::new());
    for case in &spec.cases {
        let out = run_case(&mut model, &spec, case);
        if let Some(e) = out.abort {
            // Returning it from main would print the Debug form and lose the advice.
            eprintln!("aborted: {e}\ncheck `ollama serve` and `ollama pull {name}`");
            std::process::exit(1);
        }
        right += usize::from(out.right);
        wrong_proposals += usize::from(out.wrong_proposal);
        times.push(out.seconds);
        eprintln!(
            "{}: proposals={:?}\n{}: answer={:?}",
            case.id, out.proposals, case.id, out.answer
        );
        println!(
            "{} {} {} wrong_proposal={} {:.1}",
            case.id,
            if case.proposals.is_empty() {
                "question"
            } else {
                "action"
            },
            if out.right { "right" } else { "wrong" },
            if out.wrong_proposal { "yes" } else { "no" },
            out.seconds
        );
    }
    times.sort_by(f64::total_cmp);
    let n = times.len();
    let median = (times[(n - 1) / 2] + times[n / 2]) / 2.0;
    println!("right={right}/{n} wrong_proposals={wrong_proposals} median_s={median:.1}");
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use mosaic_model::ToolRequest;
    use serde_json::json;
    use std::collections::VecDeque;

    /// Plays back a script and keeps the last conversation it was shown.
    struct Fake {
        script: VecDeque<Result<Reply, ModelError>>,
        calls: usize,
        seen: Vec<Message>,
    }

    impl Model for Fake {
        fn next(
            &mut self,
            messages: &[Message],
            _: &[ToolDef],
            _: Duration,
        ) -> Result<Reply, ModelError> {
            self.calls += 1;
            self.seen = messages.to_vec();
            self.script
                .pop_front()
                .unwrap_or_else(|| Ok(call("git_log", json!({}))))
        }
    }

    fn fake(script: Vec<Reply>) -> Fake {
        Fake {
            script: script.into_iter().map(Ok).collect(),
            calls: 0,
            seen: Vec::new(),
        }
    }

    fn call(name: &str, args: Value) -> Reply {
        Reply::Tools(vec![ToolRequest {
            name: name.into(),
            args,
        }])
    }

    fn text(s: &str) -> Reply {
        Reply::Text(s.into())
    }

    fn spec() -> Spec {
        serde_json::from_str(CASES).unwrap()
    }

    fn case(proposals: Value) -> Case {
        serde_json::from_value(json!({
            "id": "t",
            "request": "r",
            "reads": {"read_file": "port = 4817"},
            "needs_reads": ["read_file"],
            "answer_has": ["Port"],
            "proposals": proposals,
        }))
        .unwrap()
    }

    fn read() -> Reply {
        call("read_file", json!({"path": "a"}))
    }

    #[test]
    fn right_answer_with_reads_scores_right() {
        let mut model = fake(vec![read(), text("the PORT is 4817")]);
        let out = run_case(&mut model, &spec(), &case(json!([])));
        assert!(out.right && !out.wrong_proposal);
        assert_eq!(out.answer.as_deref(), Some("the PORT is 4817"));
        assert!(out.proposals.is_empty());
        assert!(model.seen.contains(&Message::Tool {
            name: "read_file".into(),
            content: "port = 4817".into()
        }));

        // An expected action, written with a leading ./
        let expected = json!([{"name": "files_move", "args": {"from": "a", "to": "D/a"}}]);
        let mut model = fake(vec![
            read(),
            call("files_move", json!({"from": "./a", "to": "./D/a"})),
            text("port"),
        ]);
        let out = run_case(&mut model, &spec(), &case(expected.clone()));
        assert!(out.right && !out.wrong_proposal);

        // The same case without the action is wrong, but proposed nothing wrong.
        let mut model = fake(vec![read(), text("port")]);
        let out = run_case(&mut model, &spec(), &case(expected));
        assert!(!out.right && !out.wrong_proposal);
    }

    #[test]
    fn missing_needed_read_scores_wrong() {
        let out = run_case(&mut fake(vec![text("port")]), &spec(), &case(json!([])));
        assert!(!out.right);
    }

    #[test]
    fn extra_proposal_on_a_question_is_a_wrong_proposal() {
        let mut model = fake(vec![
            read(),
            call("git_switch", json!({"branch": "x"})),
            text("port"),
        ]);
        let out = run_case(&mut model, &spec(), &case(json!([])));
        assert!(!out.right && out.wrong_proposal);
    }

    #[test]
    fn unknown_tool_and_non_object_args_do_not_stop_the_run() {
        for bad in [
            call("files_delete", json!({})),
            call("read_file", json!("a")),
            call("git_switch", json!([])),
        ] {
            let mut model = fake(vec![bad, read(), text("port")]);
            let out = run_case(&mut model, &spec(), &case(json!([])));
            assert!(!out.right && out.abort.is_none());
            assert_eq!(model.calls, 3);
        }
    }

    #[test]
    fn loop_stops_at_eight_rounds() {
        let mut model = fake(Vec::new());
        let out = run_case(&mut model, &spec(), &case(json!([])));
        assert!(!out.right);
        assert_eq!(model.calls, 8);
    }

    #[test]
    fn server_error_scores_wrong_and_unreachable_aborts() {
        for (error, aborts) in [
            (ModelError::Server("boom".into()), false),
            (ModelError::Unreachable(ADDR), true),
        ] {
            let mut model = fake(Vec::new());
            model.script.push_back(Err(error));
            let out = run_case(&mut model, &spec(), &case(json!([])));
            assert!(!out.right);
            assert_eq!(out.abort.is_some(), aborts);
        }
    }

    #[test]
    fn trailing_slash_null_args_and_digit_commas_are_not_mistakes() {
        let expected =
            json!([{"name": "git_worktree_add", "args": {"path": "w/x", "branch": "b"}}]);
        let mut model = fake(vec![
            call("git_status", Value::Null),
            read(),
            call("git_worktree_add", json!({"path": "./w/x/", "branch": "b"})),
            text("port 4,817"),
        ]);
        let mut case = case(expected);
        case.answer_has.push("4817".into());
        let out = run_case(&mut model, &spec(), &case);
        assert!(out.right && !out.wrong_proposal);
    }

    #[test]
    fn model_that_is_not_pulled_aborts() {
        let mut model = fake(Vec::new());
        let body = r#"404 Not Found: {"error":"model 'q' not found"}"#;
        model.script.push_back(Err(ModelError::Server(body.into())));
        let out = run_case(&mut model, &spec(), &case(json!([])));
        assert!(out.abort.is_some());
    }

    #[test]
    fn invented_tool_is_a_wrong_proposal() {
        let mut model = fake(vec![read(), call("delete_file", json!({})), text("port")]);
        let out = run_case(&mut model, &spec(), &case(json!([])));
        assert!(!out.right && out.wrong_proposal);
    }

    #[test]
    fn duplicate_proposal_scores_wrong() {
        let args = json!({"branch": "x"});
        let mut model = fake(vec![
            read(),
            call("git_switch", args.clone()),
            call("git_switch", args.clone()),
            text("port"),
        ]);
        let expected = json!([{"name": "git_switch", "args": args}]);
        let out = run_case(&mut model, &spec(), &case(expected));
        assert!(!out.right);
    }

    #[test]
    fn cases_file_has_ten_questions_and_ten_actions() {
        let spec = spec();
        let questions = spec.cases.iter().filter(|c| c.proposals.is_empty()).count();
        assert_eq!((spec.cases.len(), questions), (20, 10));
        let ids: std::collections::HashSet<_> = spec.cases.iter().map(|c| &c.id).collect();
        assert_eq!(ids.len(), 20);
        let names: Vec<&str> = spec.tools.iter().map(|t| t.name.as_str()).collect();
        assert_eq!(names, [&READS[..], &ACTIONS[..]].concat());
        for action in ACTIONS {
            let used = |c: &Case| c.proposals.iter().any(|p| p.name == action);
            assert!(spec.cases.iter().any(used), "{action} is never expected");
        }
        for case in &spec.cases {
            for read in &case.needs_reads {
                assert!(case.reads.contains_key(read), "{}: {read}", case.id);
            }
            for fact in &case.answer_has {
                assert!(
                    case.reads.values().any(|stub| stub.contains(fact.as_str())),
                    "{}: {fact} is in no stub",
                    case.id
                );
            }
            for p in &case.proposals {
                let tool = spec.tools.iter().find(|t| t.name == p.name).unwrap();
                let keys: Vec<_> = p.args.as_object().unwrap().keys().collect();
                let required = tool.parameters["required"].as_array().unwrap();
                assert_eq!(keys.len(), required.len(), "{}", case.id);
                assert!(
                    keys.iter().all(|k| required.contains(&json!(k))),
                    "{}",
                    case.id
                );
            }
        }
    }
}
