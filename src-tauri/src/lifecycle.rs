use std::sync::Mutex;
use tauri::{Emitter, Manager};

#[derive(Default)]
pub struct ExitState(Mutex<ExitQueue>);

#[derive(Default)]
struct ExitQueue {
    ready: bool,
    pending: Option<String>,
}

impl ExitQueue {
    fn request(&mut self, kind: &str) -> bool {
        if self.ready {
            return true;
        }
        self.pending = Some(kind.to_owned());
        false
    }
    fn take(&mut self) -> Option<String> {
        self.ready = true;
        self.pending.take()
    }
}

pub fn request(app: &tauri::AppHandle, kind: &str) {
    let emit = app
        .state::<ExitState>()
        .0
        .lock()
        .map(|mut queue| queue.request(kind))
        .unwrap_or(false);
    if emit {
        let _ = app.emit("workspace://request-exit", kind);
    }
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.set_focus();
    }
}

#[tauri::command]
pub fn take_exit_request(state: tauri::State<'_, ExitState>) -> Option<String> {
    state.0.lock().ok().and_then(|mut queue| queue.take())
}

// AppKit's standard Quit and Dock Quit call NSApplication.terminate directly;
// Tao only reports applicationWillTerminate, which is too late to cancel.
// Add the optional shouldTerminate delegate method without replacing Tao's
// delegate or its URL/open-file callbacks. Explicit app.exit(0) uses Tauri's
// event loop instead, after the frontend has approved the operation.
#[cfg(target_os = "macos")]
pub fn install_native_quit_guard(app: &tauri::AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    use objc2::{
        msg_send,
        runtime::{AnyClass, AnyObject, Imp, Sel},
        sel,
    };
    use std::sync::OnceLock;
    static APP: OnceLock<tauri::AppHandle> = OnceLock::new();
    unsafe extern "C-unwind" fn should_terminate(
        _: *mut AnyObject,
        _: Sel,
        _: *mut AnyObject,
    ) -> usize {
        if let Some(app) = APP.get() {
            if app.get_webview_window("main").is_none() {
                return 1;
            } // NSTerminateNow
            request(app, "quit");
        }
        0 // NSTerminateCancel; resume through complete_exit after user consent.
    }
    APP.set(app.clone())
        .map_err(|_| "Native quit guard already installed")?;
    // SAFETY: setup runs on AppKit's main thread. These selectors and ABI are
    // NSApplication's documented sharedApplication/delegate/shouldTerminate.
    unsafe {
        let class = AnyClass::get(c"NSApplication").ok_or("NSApplication unavailable")?;
        let application: *mut AnyObject = msg_send![class, sharedApplication];
        let delegate: *mut AnyObject = msg_send![application, delegate];
        let delegate = delegate
            .as_ref()
            .ok_or("Application delegate unavailable")?;
        let class = delegate.class();
        let selector = sel!(applicationShouldTerminate:);
        if class.instance_method(selector).is_some() {
            return Err("Application delegate already implements shouldTerminate".into());
        }
        let implementation: Imp = std::mem::transmute(
            should_terminate
                as unsafe extern "C-unwind" fn(*mut AnyObject, Sel, *mut AnyObject) -> usize,
        );
        if !objc2::ffi::class_addMethod(
            class as *const _ as *mut _,
            selector,
            implementation,
            c"Q@:@".as_ptr(),
        )
        .as_bool()
        {
            return Err("Unable to install native quit guard".into());
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::ExitQueue;
    #[test]
    fn cold_exit_waits_for_listener_and_warm_exit_emits() {
        let mut queue = ExitQueue::default();
        assert!(!queue.request("close"));
        assert_eq!(queue.take().as_deref(), Some("close"));
        assert!(queue.request("quit"));
        assert_eq!(queue.take(), None);
    }
}
