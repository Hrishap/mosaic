//! The model interface and its Ollama adapter. No filesystem, process or broker access.

mod ollama;

use std::time::Duration;

pub use ollama::Ollama;

#[derive(Clone, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct ToolDef {
    pub name: String,
    pub description: String,
    pub parameters: serde_json::Value,
}

#[derive(Clone, Debug, PartialEq)]
pub struct ToolRequest {
    pub name: String,
    pub args: serde_json::Value,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Message {
    System(String),
    User(String),
    Assistant {
        text: String,
        calls: Vec<ToolRequest>,
    },
    Tool {
        name: String,
        content: String,
    },
}

#[derive(Clone, Debug, PartialEq)]
pub enum Reply {
    Text(String),
    Tools(Vec<ToolRequest>),
}

#[derive(Debug, thiserror::Error)]
pub enum ModelError {
    #[error("{0} is not a loopback address")]
    NotLoopback(std::net::SocketAddr),
    #[error("{0} is a cloud model; only local models are allowed")]
    Cloud(String),
    #[error("cannot reach the model server at {0}; start it with `ollama serve`")]
    Unreachable(std::net::SocketAddr),
    #[error("the model did not answer in time; it may still be loading, so try again")]
    Timeout,
    #[error("model server: {0}")]
    Server(String),
}

pub trait Model {
    /// `limit` covers the whole call, from connecting to the last byte of the reply.
    fn next(
        &mut self,
        messages: &[Message],
        tools: &[ToolDef],
        limit: Duration,
    ) -> Result<Reply, ModelError>;
}
