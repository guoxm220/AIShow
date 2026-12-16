use std::{
    collections::{HashMap, HashSet},
    fs::{self, File, OpenOptions},
    io::Write,
    path::{Component, Path, PathBuf},
    process::Command,
    sync::{Arc, Mutex, RwLock},
    time::UNIX_EPOCH,
};

use base64::{Engine, engine::general_purpose::STANDARD};
use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use tauri::{Emitter, Manager, State};
use tempfile::NamedTempFile;
use uuid::Uuid;
use walkdir::{DirEntry as WalkDirEntry, WalkDir};

use crate::models::{
    ApiError, BinaryDocument, ClipperSettings, ClippingEnvelope, ClippingImport, DirectoryEntry,
    FileChange, SaveResult, SearchResult, TextDocument, TransientFileView, WorkspaceConfig,
    WorkspaceRoot, WorkspaceRootView,
};

const MAX_TEXT_BYTES: u64 = 10 * 1024 * 1024;
const MAX_BINARY_BYTES: u64 = 40 * 1024 * 1024;
const CLIPPER_PROTOCOL: &str = "aishow-clipper-v1";

#[derive(Debug)]
struct Registry {
    config_path: PathBuf,
    config: WorkspaceConfig,
    transient_roots: HashMap<String, TransientRoot>,
}

#[derive(Debug)]
struct TransientRoot {
    root: WorkspaceRoot,
    files: HashSet<PathBuf>,
}

impl Registry {
    fn load(config_path: PathBuf) -> Self {
        let config = fs::read_to_string(&config_path)
            .ok()
            .and_then(|value| serde_json::from_str(&value).ok())
            .unwrap_or_default();

        Self {
            config_path,
            config,
            transient_roots: HashMap::new(),
        }
    }

    fn save(&self) -> Result<(), ApiError> {
        if let Some(parent) = self.config_path.parent() {
            fs::create_dir_all(parent)
                .map_err(|error| ApiError::io("无法创建应用配置文件夹", error))?;
        }

        let bytes = serde_json::to_vec_pretty(&self.config)
            .map_err(|error| ApiError::new("SERIALIZE_ERROR", error.to_string()))?;
        fs::write(&self.config_path, bytes)
            .map_err(|error| ApiError::io("无法保存工作区配置", error))
    }

    fn root(&self, root_id: &str) -> Result<WorkspaceRoot, ApiError> {
        self.config
            .roots
            .iter()
            .find(|root| root.id == root_id)
            .or_else(|| {
                self.transient_roots
                    .get(root_id)
                    .map(|transient| &transient.root)
            })
            .cloned()
            .ok_or_else(|| ApiError::new("ROOT_NOT_FOUND", "该文件夹已不在工作区中。"))
    }
}

pub struct WorkspaceState {
    registry: Arc<RwLock<Registry>>,
    watcher: Mutex<RecommendedWatcher>,
}

fn poisoned_lock() -> ApiError {
    ApiError::new("STATE_ERROR", "工作区状态暂时不可用。")
}

fn clean_relative_path(value: &str) -> Result<PathBuf, ApiError> {
    let mut result = PathBuf::new();
    for component in Path::new(value).components() {
        match component {
            Component::Normal(part) => result.push(part),
            Component::CurDir => {}
            _ => {
                return Err(ApiError::new(
                    "INVALID_PATH",
                    "请求的路径位于所选文件夹之外。",
                ));
            }
        }
    }
    Ok(result)
}

fn canonical_root(root: &WorkspaceRoot) -> Result<PathBuf, ApiError> {
    let path =
        fs::canonicalize(&root.path).map_err(|error| ApiError::io("所选文件夹不可用", error))?;
    if !path.is_dir() {
        return Err(ApiError::new("ROOT_UNAVAILABLE", "所选文件夹不可用。"));
    }
    Ok(path)
}

fn resolve_existing(root: &WorkspaceRoot, relative_path: &str) -> Result<PathBuf, ApiError> {
    let root_path = canonical_root(root)?;
    let relative = clean_relative_path(relative_path)?;
    let candidate = fs::canonicalize(root_path.join(relative))
        .map_err(|error| ApiError::io("文件不可用", error))?;
    if !candidate.starts_with(&root_path) {
        return Err(ApiError::new(
            "PATH_OUTSIDE_ROOT",
            "解析后的路径位于所选文件夹之外。",
        ));
    }
    Ok(candidate)
}

fn revision(bytes: &[u8]) -> String {
    blake3::hash(bytes).to_hex().to_string()
}

fn modified_ms(metadata: &fs::Metadata) -> Option<u128> {
    metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map(|duration| duration.as_millis())
}

fn relative_string(path: &Path) -> String {
    path.components()
        .filter_map(|component| match component {
            Component::Normal(part) => Some(part.to_string_lossy().to_string()),
            _ => None,
        })
        .collect::<Vec<_>>()
        .join("/")
}

fn root_for_command(
    state: &State<'_, WorkspaceState>,
    root_id: &str,
) -> Result<WorkspaceRoot, ApiError> {
    state
        .registry
        .read()
        .map_err(|_| poisoned_lock())?
        .root(root_id)
}

fn validate_name(name: &str) -> Result<(), ApiError> {
    if name.is_empty() || name == "." || name == ".." {
        return Err(ApiError::new(
            "INVALID_NAME",
            "请输入有效的文件或文件夹名称。",
        ));
    }
    if name.contains('/') || name.contains('\\') || name.contains('\0') {
        return Err(ApiError::new("INVALID_NAME", "名称不能包含路径分隔符。"));
    }
    Ok(())
}

fn normalize_clipper_directory(value: &str) -> Result<String, ApiError> {
    let trimmed = value.trim();
    if trimmed.len() > 512 || trimmed.starts_with('/') || trimmed.starts_with('\\') {
        return Err(ApiError::new(
            "INVALID_CLIPPER_DIRECTORY",
            "Clipper 保存位置必须是所选工作区内的相对文件夹。",
        ));
    }
    let path = clean_relative_path(trimmed).map_err(|_| {
        ApiError::new(
            "INVALID_CLIPPER_DIRECTORY",
            "Clipper 保存位置必须是所选工作区内的相对文件夹。",
        )
    })?;
    Ok(relative_string(&path))
}

fn effective_clipper_settings(registry: &Registry) -> ClipperSettings {
    let configured_root = registry.config.clipper.root_id.as_ref().filter(|root_id| {
        registry
            .config
            .roots
            .iter()
            .any(|root| &root.id == *root_id)
    });
    ClipperSettings {
        root_id: configured_root
            .cloned()
            .or_else(|| registry.config.roots.first().map(|root| root.id.clone())),
        directory: registry.config.clipper.directory.clone(),
    }
}

fn ensure_clipper_directory(
    root: &WorkspaceRoot,
    relative_path: &str,
) -> Result<PathBuf, ApiError> {
    let canonical = canonical_root(root)?;
    let relative = clean_relative_path(relative_path)?;
    let mut current = canonical.clone();

    for component in relative.components() {
        let Component::Normal(part) = component else {
            return Err(ApiError::new(
                "INVALID_CLIPPER_DIRECTORY",
                "Clipper 保存位置位于所选工作区之外。",
            ));
        };
        current.push(part);
        match fs::symlink_metadata(&current) {
            Ok(metadata) => {
                if metadata.file_type().is_symlink() || !metadata.is_dir() {
                    return Err(ApiError::new(
                        "INVALID_CLIPPER_DIRECTORY",
                        "Clipper 保存路径中包含符号链接或非文件夹项目。",
                    ));
                }
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                fs::create_dir(&current)
                    .map_err(|error| ApiError::io("无法创建 Clipper 保存文件夹", error))?;
            }
            Err(error) => {
                return Err(ApiError::io("无法检查 Clipper 保存文件夹", error));
            }
        }
        let resolved = fs::canonicalize(&current)
            .map_err(|error| ApiError::io("无法打开 Clipper 保存文件夹", error))?;
        if !resolved.starts_with(&canonical) {
            return Err(ApiError::new(
                "PATH_OUTSIDE_ROOT",
                "解析后的 Clipper 保存位置位于所选工作区之外。",
            ));
        }
        current = resolved;
    }

    Ok(current)
}

fn clipping_file_stem(title: &str) -> String {
    let mut stem = title
        .trim()
        .chars()
        .map(|character| {
            if character.is_control()
                || matches!(
                    character,
                    '/' | '\\' | '?' | '%' | '*' | ':' | '|' | '"' | '<' | '>'
                )
            {
                '-'
            } else {
                character
            }
        })
        .take(120)
        .collect::<String>();
    stem = stem
        .trim_matches(|character: char| character == '.' || character.is_whitespace())
        .to_string();
    if stem.is_empty() {
        "网页剪藏".to_string()
    } else {
        stem
    }
}

fn valid_clipper_nonce(value: &str) -> bool {
    (16..=128).contains(&value.len())
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
}

fn import_clipping_envelope(
    envelope: ClippingEnvelope,
    expected_nonce: &str,
    state: &WorkspaceState,
) -> Result<ClippingImport, ApiError> {
    if envelope.protocol != CLIPPER_PROTOCOL
        || envelope.nonce != expected_nonce
        || !valid_clipper_nonce(&envelope.nonce)
    {
        return Err(ApiError::new(
            "INVALID_CLIPPER_PAYLOAD",
            "无法验证 Clipper 数据。",
        ));
    }
    if envelope.markdown.is_empty() || envelope.markdown.len() as u64 > MAX_TEXT_BYTES {
        return Err(ApiError::new(
            "INVALID_CLIPPER_PAYLOAD",
            "剪藏的 Markdown 为空或超过 10 MB。",
        ));
    }
    if envelope.captured_at.len() > 80 {
        return Err(ApiError::new(
            "INVALID_CLIPPER_PAYLOAD",
            "Clipper 时间戳无效。",
        ));
    }
    let source_url = url::Url::parse(&envelope.source_url)
        .map_err(|_| ApiError::new("INVALID_CLIPPER_PAYLOAD", "剪藏来源 URL 无效。"))?;
    if !matches!(source_url.scheme(), "http" | "https") {
        return Err(ApiError::new(
            "INVALID_CLIPPER_PAYLOAD",
            "只能剪藏 HTTP 或 HTTPS 页面。",
        ));
    }

    let (root, directory) = {
        let registry = state.registry.read().map_err(|_| poisoned_lock())?;
        let settings = effective_clipper_settings(&registry);
        let root_id = settings.root_id.ok_or_else(|| {
            ApiError::new(
                "CLIPPER_NOT_CONFIGURED",
                "请先向 AIShow 添加本地文件夹，再进行网页剪藏。",
            )
        })?;
        let root = registry
            .config
            .roots
            .iter()
            .find(|root| root.id == root_id)
            .cloned()
            .ok_or_else(|| {
                ApiError::new(
                    "CLIPPER_ROOT_UNAVAILABLE",
                    "配置的 Clipper 工作区当前不可用。",
                )
            })?;
        (root, normalize_clipper_directory(&settings.directory)?)
    };

    let destination = ensure_clipper_directory(&root, &directory)?;
    let stem = clipping_file_stem(&envelope.title);
    let mut selected: Option<(PathBuf, String)> = None;
    for suffix in 1..=999 {
        let name = if suffix == 1 {
            format!("{stem}.md")
        } else {
            format!("{stem} ({suffix}).md")
        };
        let path = destination.join(&name);
        match OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(mut file) => {
                if let Err(error) = file.write_all(envelope.markdown.as_bytes()) {
                    drop(file);
                    let _ = fs::remove_file(&path);
                    return Err(ApiError::io("无法写入剪藏的 Markdown", error));
                }
                if let Err(error) = file.sync_all() {
                    drop(file);
                    let _ = fs::remove_file(&path);
                    return Err(ApiError::io("无法将剪藏内容写入磁盘", error));
                }
                selected = Some((path, name));
                break;
            }
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(error) => {
                return Err(ApiError::io("无法创建剪藏 Markdown 文件", error));
            }
        }
    }

    let (path, name) = selected.ok_or_else(|| {
        ApiError::new(
            "CLIPPER_NAME_CONFLICT",
            "已有过多剪藏文件使用相同的页面标题。",
        )
    })?;
    if let Ok(parent) = File::open(&destination) {
        let _ = parent.sync_all();
    }
    let canonical = canonical_root(&root)?;
    let relative_path = relative_string(
        path.strip_prefix(canonical)
            .map_err(|_| ApiError::new("PATH_OUTSIDE_ROOT", "剪藏文件位于所选工作区之外。"))?,
    );

    Ok(ClippingImport {
        root_id: root.id,
        relative_path,
        name,
    })
}

pub fn import_clipping_from_url(
    value: &str,
    state: &WorkspaceState,
) -> Result<Option<ClippingImport>, ApiError> {
    let url = url::Url::parse(value)
        .map_err(|_| ApiError::new("INVALID_DEEP_LINK", "AIShow 链接无效。"))?;
    if url.scheme() != "aishow" || url.host_str() != Some("clip") {
        return Ok(None);
    }
    let nonce = url
        .query_pairs()
        .find_map(|(key, value)| (key == "nonce").then(|| value.into_owned()))
        .filter(|value| valid_clipper_nonce(value))
        .ok_or_else(|| ApiError::new("INVALID_DEEP_LINK", "AIShow Clipper 链接缺少有效校验值。"))?;
    let clipboard_text = arboard::Clipboard::new()
        .and_then(|mut clipboard| clipboard.get_text())
        .map_err(|error| {
            ApiError::new(
                "CLIPBOARD_UNAVAILABLE",
                format!("无法从剪贴板读取 Clipper 数据：{error}"),
            )
        })?;
    if clipboard_text.len() as u64 > MAX_TEXT_BYTES + 64 * 1024 {
        return Err(ApiError::new(
            "INVALID_CLIPPER_PAYLOAD",
            "剪贴板中的 Clipper 数据过大。",
        ));
    }
    let envelope: ClippingEnvelope = serde_json::from_str(&clipboard_text).map_err(|_| {
        ApiError::new(
            "INVALID_CLIPPER_PAYLOAD",
            "剪贴板中没有 AIShow Clipper 数据。",
        )
    })?;
    import_clipping_envelope(envelope, &nonce, state).map(Some)
}

fn new_path_in_directory(
    root: &WorkspaceRoot,
    parent_relative_path: &str,
    name: &str,
) -> Result<PathBuf, ApiError> {
    validate_name(name)?;
    let parent = resolve_existing(root, parent_relative_path)?;
    if !parent.is_dir() {
        return Err(ApiError::new("NOT_A_DIRECTORY", "请选择目标文件夹。"));
    }
    let target = parent.join(name);
    if target.exists() {
        return Err(ApiError::new("PATH_EXISTS", "已存在同名项目。"));
    }
    Ok(target)
}

fn should_descend(entry: &WalkDirEntry) -> bool {
    if entry.depth() == 0 {
        return true;
    }
    !matches!(
        entry.file_name().to_string_lossy().as_ref(),
        ".git" | "node_modules" | ".DS_Store"
    ) && !entry.file_type().is_symlink()
}

pub fn initialize(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let config_path = app.path().app_config_dir()?.join("workspace.json");
    let registry = Arc::new(RwLock::new(Registry::load(config_path)));
    let registry_for_events = registry.clone();
    let app_handle = app.handle().clone();

    let mut watcher =
        notify::recommended_watcher(move |result: notify::Result<notify::Event>| match result {
            Ok(event) => {
                let Ok(registry) = registry_for_events.read() else {
                    return;
                };

                for root in &registry.config.roots {
                    let root_path = Path::new(&root.path);
                    let paths = event
                        .paths
                        .iter()
                        .filter_map(|path| path.strip_prefix(root_path).ok())
                        .map(relative_string)
                        .collect::<HashSet<_>>()
                        .into_iter()
                        .collect::<Vec<_>>();

                    if !paths.is_empty() {
                        let _ = app_handle.emit(
                            "workspace://fs-changed",
                            FileChange {
                                root_id: root.id.clone(),
                                paths,
                                kind: format!("{:?}", event.kind),
                            },
                        );
                    }
                }

                for transient in registry.transient_roots.values() {
                    let root_path = Path::new(&transient.root.path);
                    let paths = event
                        .paths
                        .iter()
                        .filter(|path| *path == root_path || transient.files.contains(*path))
                        .filter_map(|path| path.strip_prefix(root_path).ok())
                        .map(relative_string)
                        .collect::<HashSet<_>>()
                        .into_iter()
                        .collect::<Vec<_>>();

                    if !paths.is_empty() {
                        let _ = app_handle.emit(
                            "workspace://fs-changed",
                            FileChange {
                                root_id: transient.root.id.clone(),
                                paths,
                                kind: format!("{:?}", event.kind),
                            },
                        );
                    }
                }
            }
            Err(error) => {
                let _ = app_handle.emit("workspace://watcher-error", error.to_string());
            }
        })?;

    if let Ok(registry_guard) = registry.read() {
        for root in &registry_guard.config.roots {
            if Path::new(&root.path).is_dir() {
                let _ = watcher.watch(Path::new(&root.path), RecursiveMode::Recursive);
            }
        }
    }

    app.manage(WorkspaceState {
        registry,
        watcher: Mutex::new(watcher),
    });
    Ok(())
}

#[tauri::command]
pub fn list_roots(state: State<'_, WorkspaceState>) -> Result<Vec<WorkspaceRootView>, ApiError> {
    let registry = state.registry.read().map_err(|_| poisoned_lock())?;
    Ok(registry
        .config
        .roots
        .iter()
        .map(WorkspaceRootView::from)
        .collect())
}

#[tauri::command]
pub fn get_clipper_settings(state: State<'_, WorkspaceState>) -> Result<ClipperSettings, ApiError> {
    let registry = state.registry.read().map_err(|_| poisoned_lock())?;
    Ok(effective_clipper_settings(&registry))
}

#[tauri::command]
pub fn update_clipper_settings(
    root_id: Option<String>,
    directory: String,
    state: State<'_, WorkspaceState>,
) -> Result<ClipperSettings, ApiError> {
    let directory = normalize_clipper_directory(&directory)?;
    let mut registry = state.registry.write().map_err(|_| poisoned_lock())?;
    if let Some(root_id) = root_id.as_ref()
        && !registry.config.roots.iter().any(|root| &root.id == root_id)
    {
        return Err(ApiError::new(
            "ROOT_NOT_FOUND",
            "请选择仍连接到 AIShow 的文件夹。",
        ));
    }
    registry.config.clipper = ClipperSettings { root_id, directory };
    registry.save()?;
    Ok(effective_clipper_settings(&registry))
}

#[tauri::command]
pub fn add_root(
    path: String,
    state: State<'_, WorkspaceState>,
) -> Result<WorkspaceRootView, ApiError> {
    let canonical =
        fs::canonicalize(&path).map_err(|error| ApiError::io("无法打开所选文件夹", error))?;
    if !canonical.is_dir() {
        return Err(ApiError::new(
            "NOT_A_DIRECTORY",
            "请选择要添加到工作区的文件夹。",
        ));
    }

    let canonical_text = canonical.to_string_lossy().to_string();
    let mut registry = state.registry.write().map_err(|_| poisoned_lock())?;

    if let Some(existing) = registry
        .config
        .roots
        .iter()
        .find(|root| root.path == canonical_text)
    {
        return Ok(WorkspaceRootView::from(existing));
    }

    if registry.config.roots.iter().any(|root| {
        let existing = Path::new(&root.path);
        canonical.starts_with(existing) || existing.starts_with(&canonical)
    }) {
        return Err(ApiError::new(
            "ROOT_OVERLAP",
            "该文件夹已被工作区中的其他文件夹覆盖。",
        ));
    }

    let name = canonical
        .file_name()
        .map(|value| value.to_string_lossy().to_string())
        .unwrap_or_else(|| canonical_text.clone());
    let root = WorkspaceRoot {
        id: Uuid::new_v4().to_string(),
        name,
        path: canonical_text,
    };

    state
        .watcher
        .lock()
        .map_err(|_| poisoned_lock())?
        .watch(&canonical, RecursiveMode::Recursive)
        .map_err(|error| ApiError::new("WATCH_ERROR", error.to_string()))?;

    registry.config.roots.push(root.clone());
    registry.save()?;
    Ok(WorkspaceRootView::from(&root))
}

#[tauri::command]
pub fn remove_root(root_id: String, state: State<'_, WorkspaceState>) -> Result<(), ApiError> {
    let mut registry = state.registry.write().map_err(|_| poisoned_lock())?;
    let index = registry
        .config
        .roots
        .iter()
        .position(|root| root.id == root_id)
        .ok_or_else(|| ApiError::new("ROOT_NOT_FOUND", "该文件夹不在工作区中。"))?;
    let root = registry.config.roots.remove(index);
    if registry.config.clipper.root_id.as_deref() == Some(root.id.as_str()) {
        registry.config.clipper.root_id = None;
    }
    registry.save()?;

    if Path::new(&root.path).exists() {
        let _ = state
            .watcher
            .lock()
            .map_err(|_| poisoned_lock())?
            .unwatch(Path::new(&root.path));
    }
    Ok(())
}

#[tauri::command]
pub fn open_transient_file(
    path: String,
    state: State<'_, WorkspaceState>,
) -> Result<TransientFileView, ApiError> {
    let canonical =
        fs::canonicalize(&path).map_err(|error| ApiError::io("无法打开所选文件", error))?;
    if !canonical.is_file() {
        return Err(ApiError::new("NOT_A_FILE", "请选择要打开的文件。"));
    }

    let name = canonical
        .file_name()
        .map(|value| value.to_string_lossy().to_string())
        .ok_or_else(|| ApiError::new("INVALID_PATH", "所选文件没有文件名。"))?;
    let extension = canonical
        .extension()
        .map(|value| value.to_string_lossy().to_ascii_lowercase());
    let parent = canonical
        .parent()
        .ok_or_else(|| ApiError::new("INVALID_PATH", "所选文件没有父文件夹。"))?
        .to_path_buf();
    let parent_text = parent.to_string_lossy().to_string();
    let relative_path = relative_string(
        canonical
            .strip_prefix(&parent)
            .map_err(|_| ApiError::new("INVALID_PATH", "无法解析所选文件。"))?,
    );

    let mut registry = state.registry.write().map_err(|_| poisoned_lock())?;
    if let Some(root) = registry
        .config
        .roots
        .iter()
        .find(|root| canonical.starts_with(Path::new(&root.path)))
    {
        let relative_path = relative_string(
            canonical
                .strip_prefix(&root.path)
                .map_err(|_| ApiError::new("INVALID_PATH", "无法解析所选文件。"))?,
        );
        return Ok(TransientFileView {
            root: WorkspaceRootView::from(root),
            relative_path,
            name,
            extension,
            transient: false,
        });
    }

    if let Some(transient) = registry
        .transient_roots
        .values_mut()
        .find(|transient| transient.root.path == parent_text)
    {
        transient.files.insert(canonical);
        return Ok(TransientFileView {
            root: WorkspaceRootView::from(&transient.root),
            relative_path,
            name,
            extension,
            transient: true,
        });
    }

    let root = WorkspaceRoot {
        id: format!("transient:{}", Uuid::new_v4()),
        name: "临时文件".to_string(),
        path: parent_text,
    };
    state
        .watcher
        .lock()
        .map_err(|_| poisoned_lock())?
        .watch(&parent, RecursiveMode::NonRecursive)
        .map_err(|error| ApiError::new("WATCH_ERROR", error.to_string()))?;
    registry.transient_roots.insert(
        root.id.clone(),
        TransientRoot {
            root: root.clone(),
            files: HashSet::from([canonical]),
        },
    );

    Ok(TransientFileView {
        root: WorkspaceRootView::from(&root),
        relative_path,
        name,
        extension,
        transient: true,
    })
}

#[tauri::command]
pub fn release_transient_file(
    root_id: String,
    relative_path: String,
    state: State<'_, WorkspaceState>,
) -> Result<(), ApiError> {
    if !root_id.starts_with("transient:") {
        return Ok(());
    }

    let mut registry = state.registry.write().map_err(|_| poisoned_lock())?;
    let Some(transient) = registry.transient_roots.get_mut(&root_id) else {
        return Ok(());
    };
    let relative = clean_relative_path(&relative_path)?;
    transient
        .files
        .remove(&Path::new(&transient.root.path).join(relative));
    if !transient.files.is_empty() {
        return Ok(());
    }

    let transient = registry
        .transient_roots
        .remove(&root_id)
        .ok_or_else(|| ApiError::new("ROOT_NOT_FOUND", "该临时文件已不再打开。"))?;
    let _ = state
        .watcher
        .lock()
        .map_err(|_| poisoned_lock())?
        .unwatch(Path::new(&transient.root.path));
    Ok(())
}

#[tauri::command]
pub fn list_directory(
    root_id: String,
    relative_path: String,
    state: State<'_, WorkspaceState>,
) -> Result<Vec<DirectoryEntry>, ApiError> {
    let root = root_for_command(&state, &root_id)?;
    let directory = resolve_existing(&root, &relative_path)?;
    if !directory.is_dir() {
        return Err(ApiError::new("NOT_A_DIRECTORY", "该项目不是文件夹。"));
    }

    let mut entries = Vec::new();
    for entry in
        fs::read_dir(&directory).map_err(|error| ApiError::io("无法读取该文件夹", error))?
    {
        let entry = entry.map_err(|error| ApiError::io("无法读取文件夹中的项目", error))?;
        let name = entry.file_name().to_string_lossy().to_string();
        if matches!(name.as_str(), ".DS_Store" | ".git" | "node_modules") {
            continue;
        }

        let metadata = fs::symlink_metadata(entry.path())
            .map_err(|error| ApiError::io("无法读取项目元数据", error))?;
        let is_symlink = metadata.file_type().is_symlink();
        let kind = if is_symlink {
            "symlink"
        } else if metadata.is_dir() {
            "directory"
        } else if metadata.is_file() {
            "file"
        } else {
            "other"
        };

        let child_relative = if relative_path.is_empty() {
            PathBuf::from(&name)
        } else {
            Path::new(&relative_path).join(&name)
        };

        entries.push(DirectoryEntry {
            name,
            relative_path: relative_string(&child_relative),
            kind: kind.to_string(),
            extension: entry
                .path()
                .extension()
                .map(|value| value.to_string_lossy().to_ascii_lowercase()),
            size: metadata.len(),
            modified_ms: modified_ms(&metadata),
            is_symlink,
        });
    }

    entries.sort_by(|left, right| {
        let left_group = if left.kind == "directory" { 0 } else { 1 };
        let right_group = if right.kind == "directory" { 0 } else { 1 };
        left_group
            .cmp(&right_group)
            .then_with(|| left.name.to_lowercase().cmp(&right.name.to_lowercase()))
    });
    Ok(entries)
}

#[tauri::command]
pub fn read_text_file(
    root_id: String,
    relative_path: String,
    state: State<'_, WorkspaceState>,
) -> Result<TextDocument, ApiError> {
    let root = root_for_command(&state, &root_id)?;
    let path = resolve_existing(&root, &relative_path)?;
    let metadata =
        fs::metadata(&path).map_err(|error| ApiError::io("无法读取文件元数据", error))?;
    if !metadata.is_file() {
        return Err(ApiError::new("NOT_A_FILE", "该项目不是文件。"));
    }
    if metadata.len() > MAX_TEXT_BYTES {
        return Err(ApiError::new(
            "TEXT_TOO_LARGE",
            "该文本文件超过编辑器 10 MB 的限制。",
        ));
    }

    let bytes = fs::read(&path).map_err(|error| ApiError::io("无法读取该文件", error))?;
    let content = String::from_utf8(bytes.clone()).map_err(|_| {
        ApiError::new(
            "UNSUPPORTED_ENCODING",
            "该文件不是 UTF-8 文本，请使用其他应用打开。",
        )
    })?;
    Ok(TextDocument {
        content,
        revision: revision(&bytes),
        size: metadata.len(),
        modified_ms: modified_ms(&metadata),
    })
}

#[tauri::command]
pub fn read_binary_file(
    root_id: String,
    relative_path: String,
    state: State<'_, WorkspaceState>,
) -> Result<BinaryDocument, ApiError> {
    let root = root_for_command(&state, &root_id)?;
    let path = resolve_existing(&root, &relative_path)?;
    let metadata =
        fs::metadata(&path).map_err(|error| ApiError::io("无法读取文件元数据", error))?;
    if !metadata.is_file() {
        return Err(ApiError::new("NOT_A_FILE", "该项目不是文件。"));
    }
    if metadata.len() > MAX_BINARY_BYTES {
        return Err(ApiError::new(
            "BINARY_TOO_LARGE",
            "该预览文件超过 40 MB 的限制。",
        ));
    }

    let bytes = fs::read(&path).map_err(|error| ApiError::io("无法读取该文件", error))?;
    let mime_type = mime_guess::from_path(&path)
        .first_or_octet_stream()
        .essence_str()
        .to_string();
    Ok(BinaryDocument {
        data_url: format!("data:{mime_type};base64,{}", STANDARD.encode(&bytes)),
        mime_type,
        revision: revision(&bytes),
        size: metadata.len(),
    })
}

#[tauri::command]
pub fn write_text_file(
    root_id: String,
    relative_path: String,
    content: String,
    expected_revision: String,
    state: State<'_, WorkspaceState>,
) -> Result<SaveResult, ApiError> {
    if content.len() as u64 > MAX_TEXT_BYTES {
        return Err(ApiError::new(
            "TEXT_TOO_LARGE",
            "该文本文件超过编辑器 10 MB 的限制。",
        ));
    }

    let root = root_for_command(&state, &root_id)?;
    let path = resolve_existing(&root, &relative_path)?;
    let current = fs::read(&path).map_err(|error| ApiError::io("无法读取该文件", error))?;
    if revision(&current) != expected_revision {
        return Err(ApiError::new(
            "REVISION_CONFLICT",
            "该文件已在磁盘中发生变化，请重新载入后保存或明确选择覆盖。",
        ));
    }

    let permissions = fs::metadata(&path)
        .map_err(|error| ApiError::io("无法读取文件元数据", error))?
        .permissions();
    let parent = path
        .parent()
        .ok_or_else(|| ApiError::new("INVALID_PATH", "该文件没有父文件夹。"))?;
    let bytes = content.as_bytes();
    let mut temporary =
        NamedTempFile::new_in(parent).map_err(|error| ApiError::io("无法创建临时文件", error))?;
    temporary
        .as_file_mut()
        .write_all(bytes)
        .map_err(|error| ApiError::io("无法写入临时文件", error))?;
    temporary
        .as_file_mut()
        .sync_all()
        .map_err(|error| ApiError::io("无法将临时文件写入磁盘", error))?;
    fs::set_permissions(temporary.path(), permissions)
        .map_err(|error| ApiError::io("无法保留文件权限", error))?;
    temporary
        .persist(&path)
        .map_err(|error| ApiError::io("无法替换原文件", error.error))?;

    if let Ok(parent_directory) = File::open(parent) {
        let _ = parent_directory.sync_all();
    }

    Ok(SaveResult {
        revision: revision(bytes),
        size: bytes.len() as u64,
    })
}

#[tauri::command]
pub fn reveal_in_finder(
    root_id: String,
    relative_path: String,
    state: State<'_, WorkspaceState>,
) -> Result<(), ApiError> {
    let root = root_for_command(&state, &root_id)?;
    let path = resolve_existing(&root, &relative_path)?;
    Command::new("open")
        .arg("-R")
        .arg(path)
        .spawn()
        .map_err(|error| ApiError::io("无法在访达中显示该文件", error))?;
    Ok(())
}

#[tauri::command]
pub fn copy_absolute_path(
    root_id: String,
    relative_path: String,
    state: State<'_, WorkspaceState>,
) -> Result<(), ApiError> {
    let root = root_for_command(&state, &root_id)?;
    let path = resolve_existing(&root, &relative_path)?;
    arboard::Clipboard::new()
        .and_then(|mut clipboard| clipboard.set_text(path.to_string_lossy().into_owned()))
        .map_err(|error| ApiError::new("CLIPBOARD_UNAVAILABLE", format!("无法复制该路径：{error}")))
}

#[tauri::command]
pub fn create_file(
    root_id: String,
    parent_relative_path: String,
    name: String,
    state: State<'_, WorkspaceState>,
) -> Result<String, ApiError> {
    let root = root_for_command(&state, &root_id)?;
    let target = new_path_in_directory(&root, &parent_relative_path, &name)?;
    File::options()
        .write(true)
        .create_new(true)
        .open(&target)
        .map_err(|error| ApiError::io("无法创建该文件", error))?;
    let root_path = canonical_root(&root)?;
    Ok(relative_string(target.strip_prefix(root_path).map_err(
        |_| ApiError::new("PATH_OUTSIDE_ROOT", "新文件位于所选文件夹之外。"),
    )?))
}

#[tauri::command]
pub fn create_directory(
    root_id: String,
    parent_relative_path: String,
    name: String,
    state: State<'_, WorkspaceState>,
) -> Result<String, ApiError> {
    let root = root_for_command(&state, &root_id)?;
    let target = new_path_in_directory(&root, &parent_relative_path, &name)?;
    fs::create_dir(&target).map_err(|error| ApiError::io("无法创建该文件夹", error))?;
    let root_path = canonical_root(&root)?;
    Ok(relative_string(target.strip_prefix(root_path).map_err(
        |_| ApiError::new("PATH_OUTSIDE_ROOT", "新文件夹位于所选文件夹之外。"),
    )?))
}

#[tauri::command]
pub fn rename_path(
    root_id: String,
    relative_path: String,
    new_name: String,
    state: State<'_, WorkspaceState>,
) -> Result<String, ApiError> {
    validate_name(&new_name)?;
    let root = root_for_command(&state, &root_id)?;
    let source = resolve_existing(&root, &relative_path)?;
    let parent = source
        .parent()
        .ok_or_else(|| ApiError::new("INVALID_PATH", "无法重命名该项目。"))?;
    let target = parent.join(&new_name);
    if target.exists() {
        return Err(ApiError::new("PATH_EXISTS", "已存在同名项目。"));
    }
    fs::rename(&source, &target).map_err(|error| ApiError::io("无法重命名该项目", error))?;
    let root_path = canonical_root(&root)?;
    Ok(relative_string(target.strip_prefix(root_path).map_err(
        |_| ApiError::new("PATH_OUTSIDE_ROOT", "重命名后的项目位于所选文件夹之外。"),
    )?))
}

#[tauri::command]
pub fn move_path(
    root_id: String,
    relative_path: String,
    target_directory: String,
    state: State<'_, WorkspaceState>,
) -> Result<String, ApiError> {
    let root = root_for_command(&state, &root_id)?;
    let source = resolve_existing(&root, &relative_path)?;
    let destination_directory = resolve_existing(&root, &target_directory)?;
    if !destination_directory.is_dir() {
        return Err(ApiError::new("NOT_A_DIRECTORY", "请选择目标文件夹。"));
    }
    if source.is_dir() && destination_directory.starts_with(&source) {
        return Err(ApiError::new("INVALID_MOVE", "文件夹不能移动到自身内部。"));
    }
    let name = source
        .file_name()
        .ok_or_else(|| ApiError::new("INVALID_PATH", "无法移动该项目。"))?;
    let target = destination_directory.join(name);
    if target.exists() {
        return Err(ApiError::new("PATH_EXISTS", "目标位置已存在同名项目。"));
    }
    fs::rename(&source, &target).map_err(|error| ApiError::io("无法移动该项目", error))?;
    let root_path = canonical_root(&root)?;
    Ok(relative_string(target.strip_prefix(root_path).map_err(
        |_| ApiError::new("PATH_OUTSIDE_ROOT", "移动后的项目位于所选文件夹之外。"),
    )?))
}

#[tauri::command]
pub fn trash_path(
    root_id: String,
    relative_path: String,
    state: State<'_, WorkspaceState>,
) -> Result<(), ApiError> {
    let root = root_for_command(&state, &root_id)?;
    let path = resolve_existing(&root, &relative_path)?;

    #[cfg(target_os = "macos")]
    let result = {
        use trash::macos::{DeleteMethod, TrashContextExtMacos};
        let mut context = trash::TrashContext::default();
        context.set_delete_method(DeleteMethod::NsFileManager);
        context.delete(&path)
    };

    #[cfg(not(target_os = "macos"))]
    let result = trash::delete(&path);

    result.map_err(|error| ApiError::new("TRASH_ERROR", format!("无法将该项目移到废纸篓：{error}")))
}

#[tauri::command]
pub fn search_files(
    query: String,
    limit: Option<usize>,
    state: State<'_, WorkspaceState>,
) -> Result<Vec<SearchResult>, ApiError> {
    let query = query.trim().to_lowercase();
    let limit = limit.unwrap_or(80).clamp(1, 200);
    let registry = state.registry.read().map_err(|_| poisoned_lock())?;
    let roots = registry.config.roots.clone();
    drop(registry);
    let mut matches = Vec::new();

    for root in &roots {
        let root_path = Path::new(&root.path);
        if !root_path.is_dir() {
            continue;
        }
        let walker = WalkDir::new(root_path)
            .follow_links(false)
            .into_iter()
            .filter_entry(should_descend);
        for entry in walker.filter_map(Result::ok) {
            if !entry.file_type().is_file() {
                continue;
            }
            let name = entry.file_name().to_string_lossy().to_string();
            let relative_path = match entry.path().strip_prefix(root_path) {
                Ok(path) => relative_string(path),
                Err(_) => continue,
            };
            if !query.is_empty()
                && !name.to_lowercase().contains(&query)
                && !relative_path.to_lowercase().contains(&query)
            {
                continue;
            }
            matches.push(SearchResult {
                root_id: root.id.clone(),
                root_name: root.name.clone(),
                relative_path,
                name,
                extension: entry
                    .path()
                    .extension()
                    .map(|value| value.to_string_lossy().to_ascii_lowercase()),
            });
            if matches.len() >= limit {
                return Ok(matches);
            }
        }
    }
    Ok(matches)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_root(path: &Path) -> WorkspaceRoot {
        WorkspaceRoot {
            id: "root-1".into(),
            name: "test".into(),
            path: path.to_string_lossy().to_string(),
        }
    }

    #[test]
    fn relative_paths_reject_escape_components() {
        assert!(clean_relative_path("reports/2026/report.md").is_ok());
        assert_eq!(
            clean_relative_path("../secret").unwrap_err().code,
            "INVALID_PATH"
        );
        assert_eq!(
            clean_relative_path("/etc/passwd").unwrap_err().code,
            "INVALID_PATH"
        );
    }

    #[test]
    fn names_are_single_path_components() {
        assert!(validate_name("report.md").is_ok());
        assert_eq!(
            validate_name("../report.md").unwrap_err().code,
            "INVALID_NAME"
        );
        assert_eq!(
            validate_name("folder/file.md").unwrap_err().code,
            "INVALID_NAME"
        );
    }

    #[test]
    fn new_items_stay_in_an_existing_root_directory() {
        let directory = tempfile::tempdir().unwrap();
        fs::create_dir(directory.path().join("reports")).unwrap();
        let root = test_root(directory.path());
        let target = new_path_in_directory(&root, "reports", "new.md").unwrap();
        assert_eq!(
            target,
            fs::canonicalize(directory.path().join("reports"))
                .unwrap()
                .join("new.md")
        );

        fs::write(&target, b"existing").unwrap();
        assert_eq!(
            new_path_in_directory(&root, "reports", "new.md")
                .unwrap_err()
                .code,
            "PATH_EXISTS"
        );
    }

    #[cfg(unix)]
    #[test]
    fn symlinks_cannot_escape_a_workspace_root() {
        use std::os::unix::fs::symlink;

        let directory = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        fs::write(outside.path().join("secret.txt"), b"secret").unwrap();
        symlink(outside.path(), directory.path().join("outside")).unwrap();
        let root = test_root(directory.path());

        assert_eq!(
            resolve_existing(&root, "outside/secret.txt")
                .unwrap_err()
                .code,
            "PATH_OUTSIDE_ROOT"
        );
    }

    #[test]
    fn revisions_track_exact_content() {
        assert_eq!(revision(b"same"), revision(b"same"));
        assert_ne!(revision(b"before"), revision(b"after"));
    }

    #[test]
    fn clipper_directories_are_relative_and_normalized() {
        assert_eq!(
            normalize_clipper_directory("Research/Clippings").unwrap(),
            "Research/Clippings"
        );
        assert_eq!(normalize_clipper_directory("").unwrap(), "");
        assert_eq!(
            normalize_clipper_directory("../outside").unwrap_err().code,
            "INVALID_CLIPPER_DIRECTORY"
        );
        assert_eq!(
            normalize_clipper_directory("/absolute").unwrap_err().code,
            "INVALID_CLIPPER_DIRECTORY"
        );
    }

    #[test]
    fn clipping_titles_become_safe_markdown_file_stems() {
        assert_eq!(clipping_file_stem(" A/B: C? "), "A-B- C-");
        assert_eq!(clipping_file_stem("..."), "网页剪藏");
        assert!(valid_clipper_nonce("12345678-1234-1234-1234-123456789abc"));
        assert!(!valid_clipper_nonce("short"));
    }

    #[test]
    fn clipping_import_writes_markdown_and_avoids_overwrite() {
        let directory = tempfile::tempdir().unwrap();
        let root = test_root(directory.path());
        let registry = Registry {
            config_path: directory.path().join("workspace.json"),
            config: WorkspaceConfig {
                roots: vec![root],
                clipper: ClipperSettings {
                    root_id: Some("root-1".into()),
                    directory: "Clippings".into(),
                },
            },
            transient_roots: HashMap::new(),
        };
        let watcher = notify::recommended_watcher(|_| {}).unwrap();
        let state = WorkspaceState {
            registry: Arc::new(RwLock::new(registry)),
            watcher: Mutex::new(watcher),
        };
        let nonce = "12345678-1234-1234-1234-123456789abc";
        let envelope = ClippingEnvelope {
            protocol: CLIPPER_PROTOCOL.into(),
            nonce: nonce.into(),
            title: "Article / One".into(),
            source_url: "https://example.com/article".into(),
            markdown: "---\nsource: example\n---\n\n# Article\n".into(),
            captured_at: "2026-08-20T10:00:00.000Z".into(),
        };

        let first = import_clipping_envelope(envelope.clone(), nonce, &state).unwrap();
        let second = import_clipping_envelope(envelope, nonce, &state).unwrap();
        assert_eq!(first.relative_path, "Clippings/Article - One.md");
        assert_eq!(second.relative_path, "Clippings/Article - One (2).md");
        assert!(
            fs::read_to_string(directory.path().join(first.relative_path))
                .unwrap()
                .contains("# Article")
        );
    }

    #[cfg(unix)]
    #[test]
    fn clipper_destination_rejects_symlinks() {
        use std::os::unix::fs::symlink;

        let directory = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        symlink(outside.path(), directory.path().join("Clippings")).unwrap();
        let root = test_root(directory.path());

        assert_eq!(
            ensure_clipper_directory(&root, "Clippings")
                .unwrap_err()
                .code,
            "INVALID_CLIPPER_DIRECTORY"
        );
    }

    #[test]
    fn transient_roots_resolve_but_are_not_persisted() {
        let directory = tempfile::tempdir().unwrap();
        let config_path = directory.path().join("workspace.json");
        let root = WorkspaceRoot {
            id: "transient:test".into(),
            name: "临时文件".into(),
            path: directory.path().to_string_lossy().to_string(),
        };
        let mut registry = Registry::load(config_path.clone());
        registry.transient_roots.insert(
            root.id.clone(),
            TransientRoot {
                root: root.clone(),
                files: HashSet::from([directory.path().join("note.md")]),
            },
        );

        assert_eq!(registry.root(&root.id).unwrap().path, root.path);
        registry.save().unwrap();
        let reloaded = Registry::load(config_path);
        assert!(reloaded.transient_roots.is_empty());
        assert_eq!(reloaded.root(&root.id).unwrap_err().code, "ROOT_NOT_FOUND");
    }
}
