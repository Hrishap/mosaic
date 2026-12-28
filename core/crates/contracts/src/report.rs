//! Typed reports of what a project needs. They are claims, never actions.

use crate::{description_and_args, validate_args, ContractError};
use serde_json::Value;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Tool,
    Library,
    System,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Report {
    Dependency {
        kind: Kind,
        name: String,
        version: Option<String>,
        file: String,
    },
    Setting {
        key: String,
        file: String,
    },
    Note {
        text: String,
        file: String,
    },
}

pub const REPORT_TOOLS: [&str; 3] = ["report_dependency", "report_setting", "report_note"];

/// In [`REPORT_TOOLS`] order.
const SCHEMAS: [&str; 3] = [
    include_str!("../../../../contracts/report_dependency.v1.schema.json"),
    include_str!("../../../../contracts/report_setting.v1.schema.json"),
    include_str!("../../../../contracts/report_note.v1.schema.json"),
];

fn schema(name: &str) -> Option<&'static str> {
    REPORT_TOOLS
        .iter()
        .position(|t| *t == name)
        .map(|i| SCHEMAS[i])
}

/// Validate `args` against the schema of the tool and build the typed report.
pub fn parse_report(name: &str, args: &Value) -> Result<Report, ContractError> {
    let schema = schema(name).ok_or_else(|| ContractError::UnknownTool(name.to_string()))?;
    let args = validate_args(schema, name, args)?;
    let text = |key: &str| args[key].as_str().expect("validated").to_string();
    let file = text("file");
    Ok(match name {
        "report_dependency" => Report::Dependency {
            kind: match args["kind"].as_str().expect("validated") {
                "tool" => Kind::Tool,
                "library" => Kind::Library,
                _ => Kind::System,
            },
            name: text("name"),
            version: args["version"].as_str().map(String::from),
            file,
        },
        "report_setting" => Report::Setting {
            key: text("key"),
            file,
        },
        _ => Report::Note {
            text: text("text"),
            file,
        },
    })
}

/// (description, JSON Schema of `args`), taken from the embedded schema file.
///
/// Panics if `name` is not in [`REPORT_TOOLS`].
pub fn report_tool(name: &str) -> (String, Value) {
    description_and_args(schema(name).expect("a name from REPORT_TOOLS"))
}
