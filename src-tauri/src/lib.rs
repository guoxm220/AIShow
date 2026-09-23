mod lifecycle;
mod models;
mod workspace;

use std::collections::HashSet;
use std::sync::Mutex;

use tauri::{Emitter, Manager};
use tauri_plugin_deep_link::DeepLinkExt;

use crate::models::ClipperNotice;

#[derive(Default)]
struct OpenedFileQueue {
    pending: Vec<String>,
    frontend_ready: bool,
}

impl OpenedFileQueue {
    fn accept(&mut self, paths: Vec<String>) -> Option<Vec<String>> {
        if self.frontend_ready {
            Some(paths)
        } else {
            self.pending.extend(paths);
            None
        }
    }

    fn take_pending(&mut self) -> Vec<String> {
        self.frontend_ready = true;
        std::mem::take(&mut self.pending)
    }
}

#[derive(Default)]
struct OpenedFileState(Mutex<OpenedFileQueue>);

#[derive(Default)]
struct ClipperNoticeQueue {
    pending: Vec<ClipperNotice>,
    frontend_ready: bool,
    processed_links: HashSet<String>,
}

impl ClipperNoticeQueue {
    fn accept(&mut self, notice: ClipperNotice) -> Option<ClipperNotice> {
        if self.frontend_ready {
            Some(notice)
        } else {
            self.pending.push(notice);
            None
        }
    }

    fn take_pending(&mut self) -> Vec<ClipperNotice> {
        self.frontend_ready = true;
        std::mem::take(&mut self.pending)
    }

    fn mark_link(&mut self, value: &str) -> bool {
        self.processed_links.insert(value.to_string())
    }
}

#[derive(Default)]
struct ClipperNoticeState(Mutex<ClipperNoticeQueue>);

#[tauri::command]
fn take_opened_files(state: tauri::State<'_, OpenedFileState>) -> Vec<String> {
    state
        .0
        .lock()
        .map(|mut queue| queue.take_pending())
        .unwrap_or_default()
}

#[tauri::command]
fn take_clipper_notices(state: tauri::State<'_, ClipperNoticeState>) -> Vec<ClipperNotice> {
    state
        .0
        .lock()
        .map(|mut queue| queue.take_pending())
        .unwrap_or_default()
}

fn handle_clipper_url(app: &tauri::AppHandle, value: &str) {
    let is_new = app
        .state::<ClipperNoticeState>()
        .0
        .lock()
        .map(|mut queue| queue.mark_link(value))
        .unwrap_or(false);
    if !is_new {
        return;
    }
    let workspace_state = app.state::<workspace::WorkspaceState>();
    let notice = match workspace::import_clipping_from_url(value, workspace_state.inner()) {
        Ok(Some(imported)) => ClipperNotice {
            status: "imported".to_string(),
            root_id: Some(imported.root_id),
            relative_path: Some(imported.relative_path),
            name: Some(imported.name),
            message: None,
        },
        Ok(None) => return,
        Err(error) => ClipperNotice {
            status: "error".to_string(),
            root_id: None,
            relative_path: None,
            name: None,
            message: Some(error.message),
        },
    };

    let should_emit = app
        .state::<ClipperNoticeState>()
        .0
        .lock()
        .ok()
        .and_then(|mut queue| queue.accept(notice.clone()))
        .is_some();
    if should_emit {
        let _ = app.emit("clipper://notice", notice);
    }
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.set_focus();
    }
}

#[tauri::command]
fn complete_exit(app: tauri::AppHandle, quit: bool) -> Result<(), String> {
    if quit {
        app.exit(0);
    } else if let Some(window) = app.get_webview_window("main") {
        window.destroy().map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .manage(lifecycle::ExitState::default())
        .manage(OpenedFileState::default())
        .manage(ClipperNoticeState::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_deep_link::init())
        .setup(|app| {
            workspace::initialize(app)?;
            #[cfg(target_os = "macos")]
            lifecycle::install_native_quit_guard(app.handle())?;

            let handle = app.handle().clone();
            app.deep_link().on_open_url(move |event| {
                for url in event.urls() {
                    handle_clipper_url(&handle, url.as_str());
                }
            });

            if let Some(urls) = app.deep_link().get_current()? {
                for url in urls {
                    handle_clipper_url(app.handle(), url.as_str());
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            complete_exit,
            lifecycle::take_exit_request,
            take_opened_files,
            take_clipper_notices,
            workspace::list_roots,
            workspace::add_root,
            workspace::remove_root,
            workspace::get_clipper_settings,
            workspace::update_clipper_settings,
            workspace::open_transient_file,
            workspace::release_transient_file,
            workspace::list_directory,
            workspace::read_text_file,
            workspace::read_binary_file,
            workspace::write_text_file,
            workspace::reveal_in_finder,
            workspace::copy_absolute_path,
            workspace::create_file,
            workspace::create_directory,
            workspace::rename_path,
            workspace::move_path,
            workspace::trash_path,
            workspace::search_files,
        ])
        .build(tauri::generate_context!())
        .expect("error while running tauri application");

    app.run(|app, event| {
        match &event {
            tauri::RunEvent::WindowEvent {
                label,
                event: tauri::WindowEvent::CloseRequested { api, .. },
                ..
            } if label == "main" => {
                api.prevent_close();
                lifecycle::request(app, "close");
            }
            tauri::RunEvent::ExitRequested {
                code: None, api, ..
            } if app.get_webview_window("main").is_some() => {
                api.prevent_exit();
                lifecycle::request(app, "quit");
            }
            _ => {}
        }

        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Opened { urls } = event {
            let paths = urls
                .into_iter()
                .filter_map(|url| url.to_file_path().ok())
                .filter(|path| path.is_file())
                .map(|path| path.to_string_lossy().to_string())
                .collect::<Vec<_>>();
            if paths.is_empty() {
                return;
            }

            let should_emit = app
                .state::<OpenedFileState>()
                .0
                .lock()
                .ok()
                .and_then(|mut queue| queue.accept(paths.clone()))
                .is_some();

            if should_emit {
                let _ = app.emit("workspace://open-files", paths);
            }
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.set_focus();
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::{ClipperNoticeQueue, OpenedFileQueue};
    use crate::models::ClipperNotice;

    #[test]
    fn queues_cold_open_and_emits_after_frontend_is_ready() {
        let mut queue = OpenedFileQueue::default();
        assert!(queue.accept(vec!["/tmp/cold.md".into()]).is_none());
        assert_eq!(queue.take_pending(), vec!["/tmp/cold.md"]);
        assert_eq!(
            queue.accept(vec!["/tmp/warm.md".into()]),
            Some(vec!["/tmp/warm.md".into()])
        );
    }

    #[test]
    fn queues_cold_clipper_notices_and_emits_after_frontend_is_ready() {
        let notice = ClipperNotice {
            status: "imported".into(),
            root_id: Some("root-1".into()),
            relative_path: Some("Clippings/page.md".into()),
            name: Some("page.md".into()),
            message: None,
        };
        let mut queue = ClipperNoticeQueue::default();
        assert!(queue.mark_link("aishow://clip?nonce=one"));
        assert!(!queue.mark_link("aishow://clip?nonce=one"));
        assert!(queue.accept(notice.clone()).is_none());
        assert_eq!(queue.take_pending().len(), 1);
        assert!(queue.accept(notice).is_some());
    }
}
