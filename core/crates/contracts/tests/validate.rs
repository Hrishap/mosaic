use mosaic_contracts::{
    action_tool, parse, parse_action, parse_read, parse_report, read_tool, report_tool, ActionCall,
    Class, ContractError, Kind, ReadCall, Report, ToolCall, ACTION_TOOLS, READ_TOOLS, REPORT_TOOLS,
};
use serde_json::{json, Value};
use std::ffi::OsString;
use std::os::unix::ffi::OsStringExt;
use std::path::PathBuf;

fn mv() -> Value {
    json!({"tool":"files.move","version":1,"args":{"from":"/a/x","to":"/b/x"}})
}

#[test]
fn accepts_valid_move() {
    let c = parse(&mv()).unwrap();
    assert_eq!(
        c,
        ToolCall::FilesMove {
            from: "/a/x".into(),
            to: "/b/x".into()
        }
    );
    assert_eq!(c.tool_name(), "files.move");
}

#[test]
fn rejects_unknown_tool() {
    let r = json!({"tool":"shell.run","version":1,"args":{}});
    assert!(matches!(parse(&r), Err(ContractError::UnknownTool(_))));
}

#[test]
fn rejects_unknown_field() {
    let mut r = mv();
    r["args"]["extra"] = json!(1);
    assert!(matches!(parse(&r), Err(ContractError::Invalid(_))));
}

#[test]
fn rejects_wrong_type() {
    let r = json!({"tool":"files.move","version":1,"args":{"from":5,"to":"/b"}});
    assert!(matches!(parse(&r), Err(ContractError::Invalid(_))));
}

#[test]
fn rejects_missing_field() {
    let r = json!({"tool":"files.move","version":1,"args":{"from":"/a"}});
    assert!(matches!(parse(&r), Err(ContractError::Invalid(_))));
}

#[test]
fn rejects_unknown_version() {
    let r = json!({"tool":"files.move","version":2,"args":{"from":"/a","to":"/b"}});
    assert!(matches!(parse(&r), Err(ContractError::UnknownVersion(_))));
}

#[test]
fn class_and_reversible_per_tool() {
    let add = parse(&json!({"tool":"git.worktree.add","version":1,
        "args":{"repo":"/r","path":"/r/w","branch":"b"}}))
    .unwrap();
    let rm = parse(&json!({"tool":"git.worktree.remove","version":1,
        "args":{"repo":"/r","path":"/r/w"}}))
    .unwrap();
    let m = parse(&mv()).unwrap();
    assert_eq!((m.class(), m.reversible()), (Class::Modify, true));
    assert_eq!((add.class(), add.reversible()), (Class::Modify, true));
    assert_eq!((rm.class(), rm.reversible()), (Class::Destructive, false));
}

#[test]
fn hash_is_stable_across_key_order() {
    let a: Value =
        serde_json::from_str(r#"{"tool":"files.move","version":1,"args":{"from":"/a","to":"/b"}}"#)
            .unwrap();
    let b: Value =
        serde_json::from_str(r#"{"args":{"to":"/b","from":"/a"},"version":1,"tool":"files.move"}"#)
            .unwrap();
    let (ha, hb) = (parse(&a).unwrap().hash(), parse(&b).unwrap().hash());
    assert_eq!(ha, hb);
    assert_eq!(ha.len(), 64);
}

#[test]
fn non_utf8_path_survives() {
    let bad = PathBuf::from(OsString::from_vec(vec![b'/', b'a', 0xff, 0xfe, b'z']));
    let call = ToolCall::FilesMove {
        from: bad.clone(),
        to: "/b".into(),
    };
    let raw = call.to_json();
    assert_eq!(raw["args"]["from"], json!({"bytes":[47,97,255,254,122]}));
    let back = parse(&raw).unwrap();
    assert_eq!(back, call);
    assert_eq!(back.hash(), call.hash());
    match back {
        ToolCall::FilesMove { from, .. } => assert_eq!(from, bad),
        _ => unreachable!(),
    }
}

#[test]
fn rejects_non_integer_path_byte() {
    let mut r = mv();
    r["args"]["from"] = json!({"bytes": [47, 97.0]});
    assert!(matches!(parse(&r), Err(ContractError::Invalid(_))));
}

#[test]
fn switch_contract_round_trip() {
    let call = ToolCall::GitSwitch {
        repo: "/r".into(),
        path: "/r/w".into(),
        branch: "b".into(),
        commit: "a".repeat(40),
        from_branch: "main".into(),
        from_commit: "0".repeat(64),
    };
    assert_eq!(parse(&call.to_json()).unwrap(), call);
    assert_eq!(call.tool_name(), "git.switch");
    assert_eq!((call.class(), call.reversible()), (Class::Modify, true));
    for key in ["commit", "from_commit"] {
        let mut r = call.to_json();
        r["args"][key] = json!("main");
        assert!(matches!(parse(&r), Err(ContractError::Invalid(_))));
    }
}

#[test]
fn attach_contract_round_trip() {
    let call = ToolCall::WorktreeAttach {
        repo: "/r".into(),
        path: "/w".into(),
        branch: "feat".into(),
        commit: "a".repeat(40),
    };
    assert_eq!(call.tool_name(), "git.worktree.attach");
    assert!(matches!(call.class(), mosaic_contracts::Class::Modify) && call.reversible());
    assert_eq!(parse(&call.to_json()).unwrap(), call);
    let mut bad = call.to_json();
    bad["args"]["commit"] = json!("HEAD");
    assert!(parse(&bad).is_err());
    for key in ["repo", "path", "branch", "commit"] {
        let mut bad = call.to_json();
        bad["args"].as_object_mut().unwrap().remove(key);
        assert!(parse(&bad).is_err(), "{key}");
    }
}

#[test]
fn read_calls_parse() {
    assert_eq!(
        parse_read("read_file", &json!({"path": "a"})).unwrap(),
        ReadCall::ReadFile { path: "a".into() }
    );
    assert_eq!(
        parse_read("git_log", &Value::Null).unwrap(),
        ReadCall::GitLog
    );
    assert_eq!(
        parse_read("search_index", &json!({"query": "rent"})).unwrap(),
        ReadCall::SearchIndex {
            query: "rent".into()
        }
    );
    assert_eq!(READ_TOOLS.last(), Some(&"search_index"));
    assert!(matches!(
        parse_read("files_move", &json!({})),
        Err(ContractError::UnknownTool(_))
    ));
    for bad in [
        json!({}),
        json!({"path": 1}),
        json!({"path": ""}),
        json!({"path": "a", "x": 1}),
        json!("a"),
    ] {
        assert!(matches!(
            parse_read("read_file", &bad),
            Err(ContractError::Invalid(_))
        ));
    }
}

#[test]
fn every_read_tool_parses_and_describes_itself() {
    for name in READ_TOOLS {
        let (description, args) = read_tool(name);
        assert!(!description.is_empty());
        assert_eq!(args["type"], "object", "{name}");
        // Exactly the required arguments make a valid call.
        let call: Value = args["required"]
            .as_array()
            .unwrap()
            .iter()
            .map(|k| (k.as_str().unwrap().to_string(), json!("v")))
            .collect::<serde_json::Map<_, _>>()
            .into();
        parse_read(name, &call).unwrap();
    }
}

#[test]
fn action_calls_parse() {
    assert_eq!(
        parse_action("files_move", &json!({"from": "a", "to": "b"})).unwrap(),
        ActionCall::Move {
            from: "a".into(),
            to: "b".into()
        }
    );
    assert!(matches!(
        parse_action("files_delete", &json!({})),
        Err(ContractError::UnknownTool(_))
    ));
    for name in ACTION_TOOLS {
        assert!(
            matches!(
                parse_action(name, &json!({"x": 1})),
                Err(ContractError::Invalid(_))
            ),
            "{name}"
        );
    }
    for (name, bad) in [
        ("git_switch", json!({"branch": "a", "commit": "b"})),
        ("git_switch", json!({"branch": ""})),
        ("files_move", json!({"from": "a"})),
    ] {
        assert!(matches!(
            parse_action(name, &bad),
            Err(ContractError::Invalid(_))
        ));
    }
}

#[test]
fn every_action_tool_parses_and_describes_itself() {
    for name in ACTION_TOOLS {
        let (description, args) = action_tool(name);
        assert!(!description.is_empty());
        assert_eq!(args["type"], "object", "{name}");
        // Exactly the required arguments make a valid call.
        let call: Value = args["required"]
            .as_array()
            .unwrap()
            .iter()
            .map(|k| (k.as_str().unwrap().to_string(), json!("v")))
            .collect::<serde_json::Map<_, _>>()
            .into();
        parse_action(name, &call).unwrap();
    }
}

#[test]
fn report_calls() {
    let dependency =
        json!({"kind": "system", "name": "redis", "version": "7", "file": "README.md"});
    assert_eq!(
        parse_report("report_dependency", &dependency).unwrap(),
        Report::Dependency {
            kind: Kind::System,
            name: "redis".into(),
            version: Some("7".into()),
            file: "README.md".into()
        }
    );
    assert_eq!(
        parse_report("report_setting", &json!({"key": "PORT", "file": "a"})).unwrap(),
        Report::Setting {
            key: "PORT".into(),
            file: "a".into()
        }
    );
    assert_eq!(
        parse_report("report_note", &json!({"text": "t", "file": "a"})).unwrap(),
        Report::Note {
            text: "t".into(),
            file: "a".into()
        }
    );
    for (word, kind) in [("tool", Kind::Tool), ("library", Kind::Library)] {
        assert_eq!(
            parse_report(
                "report_dependency",
                &json!({"kind": word, "name": "n", "file": "a"})
            )
            .unwrap(),
            Report::Dependency {
                kind,
                name: "n".into(),
                version: None,
                file: "a".into()
            }
        );
    }
    for (name, bad) in [
        (
            "report_dependency",
            json!({"kind": "step", "name": "n", "file": "a"}),
        ),
        (
            "report_dependency",
            json!({"kind": "tool", "name": "n", "file": "a", "command": "x"}),
        ),
        ("report_note", json!({"text": "x".repeat(201), "file": "a"})),
    ] {
        assert!(matches!(
            parse_report(name, &bad),
            Err(ContractError::Invalid(_))
        ));
    }
    assert!(matches!(
        parse_report("report_step", &json!({})),
        Err(ContractError::UnknownTool(_))
    ));
    for name in REPORT_TOOLS {
        let (description, args) = report_tool(name);
        assert!(!description.is_empty());
        assert_eq!(args["type"], "object", "{name}");
    }
}

#[test]
fn setup_step_round_trips() {
    for network in [false, true] {
        let call = ToolCall::SetupStep {
            dir: "/p".into(),
            argv: vec!["npm".into(), "ci".into()],
            network,
        };
        assert_eq!(parse(&call.to_json()).unwrap(), call);
        assert_eq!(call.tool_name(), "setup.step");
        let class = if network {
            Class::External
        } else {
            Class::Modify
        };
        assert_eq!((call.class(), call.reversible()), (class, false));
    }
    for argv in [
        json!([]),
        json!([""]),
        json!(["a".repeat(257)]),
        json!(vec!["a"; 17]),
    ] {
        let r = json!({"tool":"setup.step","version":1,
            "args":{"dir":"/p","argv":argv,"network":false}});
        assert!(matches!(parse(&r), Err(ContractError::Invalid(_))), "{r}");
    }
}

#[test]
fn tool_install_round_trips() {
    let call = ToolCall::ToolInstall {
        dir: "/p".into(),
        tool: "node".into(),
        version: "22.24.0".into(),
    };
    assert_eq!(parse(&call.to_json()).unwrap(), call);
    assert_eq!(call.tool_name(), "tool.install");
    assert_eq!((call.class(), call.reversible()), (Class::External, true));
    for (tool, version) in [
        ("npm:x", "1"),
        ("-node", "1"),
        ("node\n", "1"),
        ("node", "../x"),
        ("node", "1/2"),
        ("node", ""),
    ] {
        let r = json!({"tool":"tool.install","version":1,
            "args":{"dir":"/p","tool":tool,"version":version}});
        assert!(matches!(parse(&r), Err(ContractError::Invalid(_))), "{r}");
    }
}
