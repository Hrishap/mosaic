use std::io::{BufRead, BufReader, Read, Write};
use std::net::{SocketAddr, TcpListener};
use std::thread::{self, JoinHandle};
use std::time::Duration;

use mosaic_model::{Message, Model, ModelError, Ollama, Reply, ToolDef, ToolRequest};
use serde_json::{json, Value};

const T: Duration = Duration::from_secs(5);
const TEXT: &str = r#"{"message":{"role":"assistant","content":"hi"}}"#;

/// Serves one request and returns it raw.
fn fake(status_line: &str, body: &str) -> (SocketAddr, JoinHandle<String>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap();
    let response = format!(
        "HTTP/1.1 {status_line}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let server = thread::spawn(move || {
        let (stream, _) = listener.accept().unwrap();
        let mut reader = BufReader::new(stream);
        let mut request = String::new();
        let mut length = 0;
        loop {
            let start = request.len();
            reader.read_line(&mut request).unwrap();
            let line = request[start..].to_ascii_lowercase();
            if let Some(v) = line.strip_prefix("content-length:") {
                length = v.trim().parse().unwrap();
            }
            if line == "\r\n" {
                break;
            }
        }
        let mut sent = vec![0; length];
        reader.read_exact(&mut sent).unwrap();
        request.push_str(std::str::from_utf8(&sent).unwrap());
        reader.get_mut().write_all(response.as_bytes()).unwrap();
        request
    });
    (addr, server)
}

fn ask(addr: SocketAddr) -> Result<Reply, ModelError> {
    Ollama::new(addr, "m")?.next(&[Message::User("q".into())], &[], T)
}

#[test]
fn refuses_non_loopback() {
    let a = "192.168.1.5:11434".parse().unwrap();
    assert!(matches!(
        Ollama::new(a, "m"),
        Err(ModelError::NotLoopback(_))
    ));
}

#[test]
fn refuses_cloud_models() {
    let a = "127.0.0.1:11434".parse().unwrap();
    for name in ["gpt-oss:120b-cloud", "x:cloud", "X:CLOUD", "y:7b-Cloud"] {
        assert!(
            matches!(Ollama::new(a, name), Err(ModelError::Cloud(n)) if n == name),
            "{name}"
        );
    }
    assert!(Ollama::new(a, "cloud:7b").is_ok());
}

#[test]
fn sends_the_request_and_reads_text() {
    let (addr, server) = fake("200 OK", TEXT);
    let tool = ToolDef {
        name: "read_file".into(),
        description: "Read a file".into(),
        parameters: json!({"type":"object"}),
    };
    let call = ToolRequest {
        name: "read_file".into(),
        args: json!({"path":"a"}),
    };
    let messages = [
        Message::System("s".into()),
        Message::User("u".into()),
        Message::Assistant {
            text: "t".into(),
            calls: vec![call],
        },
        Message::Tool {
            name: "read_file".into(),
            content: "c".into(),
        },
    ];
    let reply = Ollama::new(addr, "m")
        .unwrap()
        .next(&messages, &[tool], T)
        .unwrap();
    assert_eq!(reply, Reply::Text("hi".into()));

    let request = server.join().unwrap();
    assert!(request.starts_with("POST /api/chat "), "{request}");
    let body: Value = serde_json::from_str(request.split_once("\r\n\r\n").unwrap().1).unwrap();
    assert_eq!(
        body,
        json!({
            "model": "m",
            "messages": [
                {"role":"system","content":"s"},
                {"role":"user","content":"u"},
                {"role":"assistant","content":"t","tool_calls":[
                    {"type":"function","function":{"name":"read_file","arguments":{"path":"a"}}}
                ]},
                {"role":"tool","tool_name":"read_file","content":"c"}
            ],
            "tools": [{"type":"function","function":{
                "name":"read_file","description":"Read a file","parameters":{"type":"object"}
            }}],
            "stream": false,
            "think": false,
            "options": {"num_ctx": 16384, "temperature": 0}
        })
    );
}

#[test]
fn reads_tool_calls() {
    let (addr, _server) = fake(
        "200 OK",
        r#"{"message":{"content":"","tool_calls":[{"function":{"name":"read_file","arguments":{"path":"a"}}}]}}"#,
    );
    assert_eq!(
        ask(addr).unwrap(),
        Reply::Tools(vec![ToolRequest {
            name: "read_file".into(),
            args: json!({"path":"a"}),
        }])
    );
}

#[test]
fn redirect_is_an_error() {
    let (addr, _server) = fake("302 Found\r\nLocation: http://192.0.2.1/", TEXT);
    let error = ask(addr).unwrap_err();
    assert!(
        matches!(&error, ModelError::Server(m) if m.contains("302")),
        "{error}"
    );
}

#[test]
fn nothing_listening_is_unreachable() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap();
    drop(listener);
    assert!(matches!(ask(addr), Err(ModelError::Unreachable(_))));
}

#[test]
fn ignores_proxy_environment() {
    std::env::set_var("HTTP_PROXY", "http://192.0.2.1:9");
    std::env::set_var("ALL_PROXY", "http://192.0.2.1:9");
    let (addr, _server) = fake("200 OK", TEXT);
    assert_eq!(ask(addr).unwrap(), Reply::Text("hi".into()));
}

#[test]
fn server_error_detail_is_capped_and_escaped() {
    let body = format!("\x1b[2J{}", "a".repeat(2000));
    let (addr, _server) = fake("500 Internal Server Error", &body);
    let error = ask(addr).unwrap_err().to_string();
    assert!(!error.contains('\x1b'), "{error:?}");
    assert!(
        error.contains("\\u{1b}") && error.len() < 600,
        "{}",
        error.len()
    );
}

#[test]
fn silent_server_times_out() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let mut model = Ollama::new(listener.local_addr().unwrap(), "m").unwrap();
    let got = model.next(
        &[Message::User("q".into())],
        &[],
        Duration::from_millis(200),
    );
    assert!(matches!(got, Err(ModelError::Timeout)));
}

#[test]
fn stall_in_the_body_times_out() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap();
    let server = thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        stream.read_exact(&mut [0; 4]).unwrap();
        stream
            .write_all(b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n1\r\n{\r\n")
            .unwrap();
        stream
    });
    let got = Ollama::new(addr, "m").unwrap().next(
        &[Message::User("q".into())],
        &[],
        Duration::from_millis(200),
    );
    assert!(matches!(got, Err(ModelError::Timeout)), "{got:?}");
    drop(server.join());
}
