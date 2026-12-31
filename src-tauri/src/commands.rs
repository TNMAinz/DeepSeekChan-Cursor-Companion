use crate::lifecycle::{self, AppState, CompanionState, OverlayDiagnostics, RuntimeStatus};
use crate::monitors::{enumerate_monitors, MonitorInfo};
use crate::overlay::{self, NativeWindowInfo};
use crate::settings::Settings;
use tauri::{AppHandle, Manager};

#[tauri::command]
pub fn get_companion_state(app: AppHandle) -> CompanionState {
    lifecycle::companion_state(&app)
}

#[tauri::command]
pub fn save_settings(app: AppHandle, settings: Settings) -> Result<Settings, String> {
    lifecycle::update_settings(&app, settings)
}

#[tauri::command]
pub fn reset_settings(app: AppHandle) -> Result<Settings, String> {
    lifecycle::update_settings(&app, Settings::default())
}

#[tauri::command]
pub fn set_paused(app: AppHandle, paused: bool) -> RuntimeStatus {
    lifecycle::set_paused(&app, paused)
}

#[tauri::command]
pub fn set_enabled(app: AppHandle, enabled: bool) -> Result<Settings, String> {
    lifecycle::set_enabled(&app, enabled)
}

#[tauri::command]
pub fn restart_animation(app: AppHandle) {
    lifecycle::restart_animation(&app);
}

#[tauri::command]
pub fn reload_character(app: AppHandle) {
    lifecycle::reload_character(&app);
}

#[tauri::command]
pub fn open_external(app: AppHandle, url: String) -> Result<(), String> {
    lifecycle::open_external_url(&app, &url)
}

#[tauri::command]
pub fn report_overlay_ready(app: AppHandle) {
    lifecycle::report_overlay_ready(&app);
}

#[tauri::command]
pub fn report_model_status(app: AppHandle, ok: bool, message: Option<String>) {
    lifecycle::report_model_status(&app, ok, message);
}

#[tauri::command]
pub fn report_diagnostics(app: AppHandle, payload: OverlayDiagnostics) {
    lifecycle::report_diagnostics(&app, payload);
}

#[tauri::command]
pub fn overlay_log(app: AppHandle, level: String, message: String) {
    let line = format!("[overlay:{level}] {message}");
    eprintln!("{line}");
    if let Err(error) = overlay::write_qa_log(&line) {
        eprintln!("[qa-log] {error}");
    }
    lifecycle::append_diag_event(
        "overlay-log",
        Some(&format!("{}: {}", level, truncate(&message, 600))),
    );
    let _ = app;
}

fn truncate(text: &str, max_chars: usize) -> String {
    if text.chars().count() <= max_chars {
        text.to_string()
    } else {
        text.chars().take(max_chars).collect()
    }
}

#[tauri::command]
pub fn get_third_party_notices() -> &'static str {
    lifecycle::third_party_notices()
}

#[tauri::command]
pub fn get_monitors() -> Vec<MonitorInfo> {
    enumerate_monitors()
}

/// Called by the overlay once the character has reached the edge of her monitor.
#[tauri::command]
pub fn switch_overlay_monitor() {
    crate::mouse_tracker::request_monitor_switch();
}

#[tauri::command]
pub fn get_diagnostics(app: AppHandle) -> Option<OverlayDiagnostics> {
    app.state::<AppState>()
        .diagnostics
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .clone()
}

#[tauri::command]
pub fn get_native_window_info(app: AppHandle) -> Vec<NativeWindowInfo> {
    overlay::native_window_info(&app)
}

/// Move the real OS pointer (physical screen pixels). Only called by the overlay
/// while her inactive-cursor prank is borrowing the cursor; any user input ends it.
#[tauri::command]
pub fn set_cursor_position(x: f64, y: f64) -> Result<(), String> {
    if !x.is_finite() || !y.is_finite() {
        return Err("cursor position must be finite".to_string());
    }
    let px = x.round().clamp(i32::MIN as f64, i32::MAX as f64) as i32;
    let py = y.round().clamp(i32::MIN as f64, i32::MAX as f64) as i32;
    let ok = unsafe { windows_sys::Win32::UI::WindowsAndMessaging::SetCursorPos(px, py) };
    if ok == 0 {
        Err(format!(
            "SetCursorPos failed: {}",
            std::io::Error::last_os_error()
        ))
    } else {
        Ok(())
    }
}
