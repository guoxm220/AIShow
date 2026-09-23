use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiError {
    pub code: String,
    pub message: String,
}

impl ApiError {
    pub fn new(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            code: code.into(),
            message: message.into(),
        }
    }

    pub fn io(context: &str, error: std::io::Error) -> Self {
        Self::new("IO_ERROR", format!("{context}: {error}"))
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceRoot {
    pub id: String,
    pub name: String,
    pub path: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceRootView {
    pub id: String,
    pub name: String,
    pub path: String,
    pub available: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TransientFileView {
    pub root: WorkspaceRootView,
    pub relative_path: String,
    pub name: String,
    pub extension: Option<String>,
    pub transient: bool,
}

impl From<&WorkspaceRoot> for WorkspaceRootView {
    fn from(root: &WorkspaceRoot) -> Self {
        Self {
            id: root.id.clone(),
            name: root.name.clone(),
            path: root.path.clone(),
            available: std::path::Path::new(&root.path).is_dir(),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DirectoryEntry {
    pub name: String,
    pub relative_path: String,
    pub kind: String,
    pub extension: Option<String>,
    pub size: u64,
    pub modified_ms: Option<u128>,
    pub is_symlink: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TextDocument {
    pub content: String,
    pub revision: String,
    pub size: u64,
    pub modified_ms: Option<u128>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BinaryDocument {
    pub data_url: String,
    pub mime_type: String,
    pub revision: String,
    pub size: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveResult {
    pub revision: String,
    pub size: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileChange {
    pub root_id: String,
    pub paths: Vec<String>,
    pub kind: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResult {
    pub root_id: String,
    pub root_name: String,
    pub relative_path: String,
    pub name: String,
    pub extension: Option<String>,
}

fn default_clipper_directory() -> String {
    "Clippings".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipperSettings {
    #[serde(default)]
    pub root_id: Option<String>,
    #[serde(default = "default_clipper_directory")]
    pub directory: String,
}

impl Default for ClipperSettings {
    fn default() -> Self {
        Self {
            root_id: None,
            directory: default_clipper_directory(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClippingEnvelope {
    pub protocol: String,
    pub nonce: String,
    pub title: String,
    pub source_url: String,
    pub markdown: String,
    pub captured_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClippingImport {
    pub root_id: String,
    pub relative_path: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipperNotice {
    pub status: String,
    pub root_id: Option<String>,
    pub relative_path: Option<String>,
    pub name: Option<String>,
    pub message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct WorkspaceConfig {
    #[serde(default)]
    pub roots: Vec<WorkspaceRoot>,
    #[serde(default)]
    pub clipper: ClipperSettings,
}
