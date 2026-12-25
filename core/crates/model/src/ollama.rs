use std::net::SocketAddr;
use std::time::Duration;

use serde_json::{json, Value};

use crate::{Message, Model, ModelError, Reply, ToolDef, ToolRequest};

/// Ollama's native `/api/chat`, on loopback only.
pub struct Ollama {
    agent: ureq::Agent,
    addr: SocketAddr,
    model: String,
}

impl Ollama {
    pub fn new(addr: SocketAddr, model: &str) -> Result<Self, ModelError> {
        if !addr.ip().is_loopback() {
            return Err(ModelError::NotLoopback(addr));
        }
        // Ollama forwards these to its hosted service, even when asked over loopback.
        let name = model.to_ascii_lowercase();
        if name.ends_with("-cloud") || name.ends_with(":cloud") {
            return Err(ModelError::Cloud(model.into()));
        }
        // No proxy and no redirects: either could carry the request off this machine.
        let agent = ureq::Agent::config_builder()
            .proxy(None)
            .max_redirects(0)
            .http_status_as_error(false)
            .build()
            .into();
        Ok(Self {
            agent,
            addr,
            model: model.into(),
        })
    }
}

#[derive(serde::Deserialize)]
struct Response {
    message: Answer,
}

#[derive(serde::Deserialize)]
struct Answer {
    #[serde(default)]
    content: String,
    #[serde(default)]
    tool_calls: Vec<Call>,
}

#[derive(serde::Deserialize)]
struct Call {
    function: Function,
}

#[derive(serde::Deserialize)]
struct Function {
    name: String,
    #[serde(default)]
    arguments: Value,
}

fn wire(message: &Message) -> Value {
    match message {
        Message::System(text) => json!({"role": "system", "content": text}),
        Message::User(text) => json!({"role": "user", "content": text}),
        Message::Assistant { text, calls } => {
            let calls: Vec<Value> = calls
                .iter()
                .map(|c| {
                    json!({"type": "function", "function": {"name": c.name, "arguments": c.args}})
                })
                .collect();
            json!({"role": "assistant", "content": text, "tool_calls": calls})
        }
        Message::Tool { name, content } => {
            json!({"role": "tool", "tool_name": name, "content": content})
        }
    }
}

impl Model for Ollama {
    fn next(
        &mut self,
        messages: &[Message],
        tools: &[ToolDef],
        limit: Duration,
    ) -> Result<Reply, ModelError> {
        let body = json!({
            "model": self.model,
            "messages": messages.iter().map(wire).collect::<Vec<_>>(),
            "tools": tools
                .iter()
                .map(|t| json!({"type": "function", "function": t}))
                .collect::<Vec<_>>(),
            "stream": false,
            "think": false,
            // Without num_ctx Ollama silently cuts long conversations.
            "options": {"num_ctx": 16384, "temperature": 0},
        });
        let server = |e: ureq::Error| match e {
            ureq::Error::Timeout(_) => ModelError::Timeout,
            e => ModelError::Server(e.to_string()),
        };
        let mut response = self
            .agent
            .post(format!("http://{}/api/chat", self.addr))
            .config()
            .timeout_global(Some(limit))
            .build()
            .send_json(&body)
            .map_err(|e| match e {
                ureq::Error::Io(io) if io.kind() == std::io::ErrorKind::ConnectionRefused => {
                    ModelError::Unreachable(self.addr)
                }
                e => server(e),
            })?;
        let status = response.status();
        if status != 200 {
            // Ollama explains itself here, e.g. a model that was never pulled.
            let detail = response.body_mut().read_to_string().unwrap_or_default();
            // The server's text reaches the terminal: keep it short and inert.
            let detail = detail.chars().take(500).collect::<String>();
            return Err(ModelError::Server(format!(
                "{status}: {}",
                detail.escape_debug()
            )));
        }
        // Not read_json: on a streamed body it hides a timeout inside a JSON error.
        let bytes = response.body_mut().read_to_vec().map_err(server)?;
        let Response { message } =
            serde_json::from_slice(&bytes).map_err(|e| ModelError::Server(e.to_string()))?;
        Ok(if message.tool_calls.is_empty() {
            Reply::Text(message.content)
        } else {
            Reply::Tools(
                message
                    .tool_calls
                    .into_iter()
                    .map(|c| ToolRequest {
                        name: c.function.name,
                        args: c.function.arguments,
                    })
                    .collect(),
            )
        })
    }
}
