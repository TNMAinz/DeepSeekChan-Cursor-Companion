use crate::lifecycle::{self, AppState};
use tauri::{AppHandle, Manager};
use tauri_plugin_global_shortcut::{
    Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutEvent, ShortcutState,
};

/// The single global toggle shortcut. No general keyboard hook is installed.
pub fn default_shortcut() -> Shortcut {
    Shortcut::new(
        Some(Modifiers::CONTROL | Modifiers::ALT | Modifiers::SHIFT),
        Code::KeyD,
    )
}

/// Handler invoked by the global-shortcut plugin for the registered shortcut.
pub fn handle_shortcut(app: &AppHandle, _shortcut: &Shortcut, event: ShortcutEvent) {
    if event.state() == ShortcutState::Pressed {
        if let Err(error) = lifecycle::toggle_enabled(app) {
            lifecycle::append_diag_event("shortcut-error", Some(&error));
        }
    }
}

/// Register Ctrl+Alt+Shift+D safely. Registration failure is recorded in the
/// runtime status so Settings can explain the fallback instead of crashing.
pub fn register(app: &AppHandle) {
    let result = app.global_shortcut().register(default_shortcut());
    let state = app.state::<AppState>();
    let mut runtime = state
        .runtime
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    match result {
        Ok(()) => {
            runtime.hotkey_registered = true;
            runtime.hotkey_error = None;
        }
        Err(error) => {
            runtime.hotkey_registered = false;
            runtime.hotkey_error = Some(format!(
                "Ctrl + Alt + Shift + D is already in use ({error}). Use the tray menu or the buttons in Settings instead."
            ));
        }
    }
}
