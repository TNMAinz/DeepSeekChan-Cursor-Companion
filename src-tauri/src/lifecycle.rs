use crate::monitors::{enumerate_monitors, MonitorInfo};
use crate::mouse_tracker::{self, MouseTrackerHandle};
use crate::overlay;
use crate::settings::{self, Settings};
use crate::tray::{self, TrayHandles};
use serde::{Deserialize, Serialize};
use std::fs::OpenOptions;
use std::io::Write;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_autostart::ManagerExt as AutostartExt;
use tauri_plugin_global_shortcut::GlobalShortcutExt;
use windows_sys::Win32::Foundation::{HWND, POINT, RECT};
use windows_sys::Win32::Graphics::Gdi::{
    ClientToScreen, CreateRoundRectRgn, DeleteObject, SetWindowRgn,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{GetClientRect, GetWindowRect};

pub const SHORTCUT_LABEL: &str = "Ctrl + Alt + Shift + D";
pub const SETTINGS_LABEL: &str = "settings";

/// Must match `--window-radius` in `src/settings/styles/app.css` (CSS pixels).
const SETTINGS_CORNER_RADIUS: f64 = 14.0;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeStatus {
    pub paused: bool,
    pub overlay_ready: bool,
    pub hotkey_registered: bool,
    pub hotkey_error: Option<String>,
    pub model_status: String,
    pub model_error: Option<String>,
    pub overlay_monitor_id: Option<String>,
    pub autostart_error: Option<String>,
    pub input_error: Option<String>,
    pub settings_repaired: bool,
}

impl Default for RuntimeStatus {
    fn default() -> Self {
        Self {
            paused: false,
            overlay_ready: false,
            hotkey_registered: false,
            hotkey_error: None,
            model_status: "loading".to_string(),
            model_error: None,
            overlay_monitor_id: None,
            autostart_error: None,
            input_error: None,
            settings_repaired: false,
        }
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct OverlayDiagnostics {
    pub state: String,
    pub locomotion: String,
    pub expression: String,
    pub uppies_phase: String,
    pub rice_phase: String,
    pub watching_phase: String,
    pub watching_side: Option<String>,
    pub playful: bool,
    pub loaded: bool,
    pub fps: f64,
    pub overlay_monitor_id: String,
    pub cursor_x: f64,
    pub cursor_y: f64,
    pub char_x: f64,
    pub char_y: f64,
    pub scale_factor: f64,
    pub yaw: f64,
    pub gaze_x: f64,
    pub gaze_y: f64,
    pub head_yaw: f64,
    pub head_pitch: f64,
    pub moving_blend: f64,
    pub running_blend: f64,
    pub sleep_blend: f64,
    pub idle_seconds: f64,
    pub target_dist_dps: f64,
    pub char_speed_dps: f64,
    pub pointer_speed_dps: f64,
    pub dragging: bool,
    pub click_count: u64,
    pub wheel_count: u64,
    pub reaction: Option<String>,
    pub reaction_hand: Option<String>,
    pub reaction_tier: u32,
    pub reaction_target_x: f64,
    pub reaction_target_y: f64,
    pub reaction_held: bool,
    pub reaction_drag: bool,
    pub shoe_out: bool,
    pub shoe_x: f64,
    pub shoe_y: f64,
    pub model_error: Option<String>,
    pub renderer: Option<String>,
    pub event: Option<String>,
    pub detail: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CompanionState {
    pub settings: Settings,
    pub runtime: RuntimeStatus,
    pub diagnostics: Option<OverlayDiagnostics>,
    pub monitors: Vec<MonitorInfo>,
    pub version: String,
    pub settings_path: String,
    pub shortcut_label: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ActionPayload {
    pub action: String,
}

pub struct AppState {
    pub settings: Mutex<Settings>,
    pub runtime: Mutex<RuntimeStatus>,
    pub diagnostics: Mutex<Option<OverlayDiagnostics>>,
    pub tracker: Mutex<Option<MouseTrackerHandle>>,
    pub tray: Mutex<Option<TrayHandles>>,
    pub exiting: AtomicBool,
    pub cleaned_up: AtomicBool,
    pub settings_visible: AtomicBool,
    pub overlay_memory_low: AtomicBool,
    pub settings_dir: PathBuf,
}

impl AppState {
    pub fn new(settings: Settings, runtime: RuntimeStatus, settings_dir: PathBuf) -> Self {
        Self {
            settings: Mutex::new(settings),
            runtime: Mutex::new(runtime),
            diagnostics: Mutex::new(None),
            tracker: Mutex::new(None),
            tray: Mutex::new(None),
            exiting: AtomicBool::new(false),
            cleaned_up: AtomicBool::new(false),
            settings_visible: AtomicBool::new(false),
            overlay_memory_low: AtomicBool::new(false),
            settings_dir,
        }
    }

    pub fn settings_snapshot(&self) -> Settings {
        self.settings
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .clone()
    }

    pub fn runtime_snapshot(&self) -> RuntimeStatus {
        self.runtime
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .clone()
    }
}

pub fn emit_runtime(app: &AppHandle) {
    let runtime = app.state::<AppState>().runtime_snapshot();
    let _ = app.emit("companion://runtime", runtime);
}

pub fn emit_settings(app: &AppHandle, settings: &Settings) {
    let _ = app.emit("companion://settings", settings);
}

pub fn companion_state(app: &AppHandle) -> CompanionState {
    let state = app.state::<AppState>();
    let diagnostics = state
        .diagnostics
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .clone();
    let settings_path = settings::settings_file(&state.settings_dir)
        .to_string_lossy()
        .to_string();
    CompanionState {
        settings: state.settings_snapshot(),
        runtime: state.runtime_snapshot(),
        diagnostics,
        monitors: enumerate_monitors(),
        version: app.package_info().version.to_string(),
        settings_path,
        shortcut_label: SHORTCUT_LABEL.to_string(),
    }
}

/// Persist a full settings object, apply side effects, notify every window, and
/// wake the tracker so monitor placement is recomputed immediately.
pub fn update_settings(app: &AppHandle, candidate: Settings) -> Result<Settings, String> {
    let state = app.state::<AppState>();
    let normalized = candidate.normalized();
    let previous = {
        // Hold the settings lock across the atomic file write so concurrent
        // saves (settings UI, tray, shortcut) can never land out of order.
        let mut guard = state
            .settings
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let previous = guard.clone();
        settings::save_settings(&state.settings_dir, &normalized)?;
        *guard = normalized.clone();
        previous
    };

    let enabled_changed = previous.general.enabled != normalized.general.enabled;
    if enabled_changed || !normalized.general.enabled {
        let mut runtime = state
            .runtime
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        runtime.paused = false;
    }

    if previous.general.start_with_windows != normalized.general.start_with_windows {
        apply_autostart(app, normalized.general.start_with_windows);
    }

    update_overlay_visibility(app);
    let _ = tray::update_state(app);
    emit_runtime(app);
    emit_settings(app, &normalized);
    mouse_tracker::wake(app);
    Ok(normalized)
}

pub fn set_paused(app: &AppHandle, paused: bool) -> RuntimeStatus {
    let state = app.state::<AppState>();
    let enabled = state.settings_snapshot().general.enabled;
    {
        let mut runtime = state
            .runtime
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        runtime.paused = paused && enabled;
    }
    update_overlay_visibility(app);
    let _ = tray::update_state(app);
    emit_runtime(app);
    mouse_tracker::wake(app);
    state.runtime_snapshot()
}

pub fn set_enabled(app: &AppHandle, enabled: bool) -> Result<Settings, String> {
    let state = app.state::<AppState>();
    let mut settings = state.settings_snapshot();
    settings.general.enabled = enabled;
    update_settings(app, settings)
}

pub fn toggle_enabled(app: &AppHandle) -> Result<(), String> {
    let state = app.state::<AppState>();
    let enabled = state.settings_snapshot().general.enabled;
    set_enabled(app, !enabled).map(|_| ())
}

pub fn apply_autostart(app: &AppHandle, enabled: bool) {
    let result = if enabled {
        app.autolaunch().enable()
    } else {
        app.autolaunch().disable()
    };
    let error = result.err().map(|e| format!("{e}"));
    let state = app.state::<AppState>();
    let mut runtime = state
        .runtime
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    runtime.autostart_error = error;
}

pub fn update_overlay_visibility(app: &AppHandle) {
    let state = app.state::<AppState>();
    let enabled = state.settings_snapshot().general.enabled;
    let runtime = state.runtime_snapshot();
    // A paused companion stays visible: the overlay freezes in place (or keeps
    // its calm idle breathing when "pause when inactive" is disabled).
    let should_show = enabled && runtime.overlay_ready;
    let Some(hwnd) = overlay::overlay_hwnd(app) else {
        return;
    };
    let memory_low_changed = state
        .overlay_memory_low
        .swap(!should_show, Ordering::SeqCst)
        != !should_show;
    if should_show {
        if memory_low_changed {
            set_webview_memory_low(app, overlay::OVERLAY_LABEL, false);
        }
        overlay::apply_clickthrough_styles(hwnd);
        overlay::show_overlay_no_activate(hwnd);
    } else {
        overlay::hide_overlay(hwnd);
        if memory_low_changed {
            set_webview_memory_low(app, overlay::OVERLAY_LABEL, true);
        }
    }
}

/// Ask WebView2 to target LOW memory for a hidden webview (ICoreWebView2_19,
/// runtime 1.0.1823.32+): scripts keep running, so events/state stay live, but
/// Chromium may trim/swap caches and renderer pages while it cannot be seen.
/// Older runtimes simply skip the hint. This is the same mechanism wry uses
/// for its memory-usage level, without mixing in TrySuspend (which would
/// freeze the settings page and break live DOM/QA inspection while hidden).
#[cfg(windows)]
pub fn set_webview_memory_low(app: &AppHandle, label: &str, low: bool) {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW,
        COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
    };
    use windows::core::Interface;

    let Some(window) = app.get_webview_window(label) else {
        return;
    };
    let label = label.to_string();
    let _ = window.with_webview(move |webview| {
        let controller = webview.controller();
        let applied = (|| -> windows::core::Result<()> {
            unsafe {
                let core = controller.CoreWebView2()?;
                let webview19: ICoreWebView2_19 = core.cast()?;
                webview19.SetMemoryUsageTargetLevel(if low {
                    COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW
                } else {
                    COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL
                })?;
            }
            Ok(())
        })();
        if let Err(error) = applied {
            append_diag_event(
                "webview-memory-level-skipped",
                Some(&format!("{label}: {error}")),
            );
        }
    });
}

#[cfg(not(windows))]
pub fn set_webview_memory_low(_app: &AppHandle, _label: &str, _low: bool) {}

pub fn report_overlay_ready(app: &AppHandle) {
    let state = app.state::<AppState>();
    {
        let mut runtime = state
            .runtime
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        runtime.overlay_ready = true;
    }
    if let Some(hwnd) = overlay::overlay_hwnd(app) {
        overlay::apply_clickthrough_styles(hwnd);
    }
    update_overlay_visibility(app);
    emit_runtime(app);
    mouse_tracker::wake(app);
}

pub fn report_model_status(app: &AppHandle, ok: bool, message: Option<String>) {
    let state = app.state::<AppState>();
    {
        let mut runtime = state
            .runtime
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if ok {
            runtime.model_status = "ready".to_string();
            runtime.model_error = None;
        } else {
            runtime.model_status = "error".to_string();
            runtime.model_error =
                message.or_else(|| Some("The 3D character could not be loaded.".into()));
        }
    }
    emit_runtime(app);
    if !ok {
        show_settings(app);
    }
}

pub fn emit_action(app: &AppHandle, action: &str) {
    let _ = app.emit_to(
        overlay::OVERLAY_LABEL,
        "companion://action",
        ActionPayload {
            action: action.to_string(),
        },
    );
}

pub fn restart_animation(app: &AppHandle) {
    emit_action(app, "restart");
}

pub fn reload_character(app: &AppHandle) {
    {
        let state = app.state::<AppState>();
        let mut runtime = state
            .runtime
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        runtime.model_status = "loading".to_string();
        runtime.model_error = None;
    }
    emit_runtime(app);
    emit_action(app, "reload");
}

/// Clip the native Settings window to the same rounded rectangle the webview
/// paints. Without this, Windows keeps drawing its square frame border around
/// the transparent CSS cut-outs, leaving visible corner ticks and a rectangular
/// shadow even when the webview corners themselves are transparent.
pub fn apply_settings_window_shape(app: &AppHandle) {
    let Some(window) = app.get_webview_window(SETTINGS_LABEL) else {
        return;
    };
    let Some(hwnd) = window.hwnd().ok().map(|hwnd| hwnd.0 as HWND) else {
        return;
    };
    if window.is_maximized().unwrap_or(false) {
        // Maximized windows fill the work area and stay square.
        unsafe {
            SetWindowRgn(hwnd, std::ptr::null_mut(), 1);
        }
        return;
    }
    let scale = window.scale_factor().unwrap_or(1.0).max(0.5);
    let radius = (SETTINGS_CORNER_RADIUS * scale).round().max(1.0) as i32;
    unsafe {
        let mut window_rect: RECT = std::mem::zeroed();
        let mut client_rect: RECT = std::mem::zeroed();
        let mut origin = POINT { x: 0, y: 0 };
        if GetWindowRect(hwnd, &mut window_rect) == 0
            || GetClientRect(hwnd, &mut client_rect) == 0
            || ClientToScreen(hwnd, &mut origin) == 0
        {
            return;
        }
        let left = origin.x - window_rect.left;
        let top = origin.y - window_rect.top;
        let right = left + (client_rect.right - client_rect.left);
        let bottom = top + (client_rect.bottom - client_rect.top);
        let region = CreateRoundRectRgn(left, top, right + 1, bottom + 1, radius * 2, radius * 2);
        if region.is_null() {
            return;
        }
        if SetWindowRgn(hwnd, region, 1) == 0 {
            DeleteObject(region);
        }
    }
}

pub fn show_settings(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(SETTINGS_LABEL) {
        apply_settings_window_shape(app);
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
        set_settings_visible(app, true);
    }
}

/// Tell the Settings webview whether its window is actually on screen so it can
/// suspend the live 3D preview while minimized, hidden in the tray, or restored.
pub fn set_settings_visible(app: &AppHandle, visible: bool) {
    let state = app.state::<AppState>();
    if state.settings_visible.swap(visible, Ordering::SeqCst) == visible {
        return;
    }
    if visible {
        set_webview_memory_low(app, SETTINGS_LABEL, false);
    }
    let _ = app.emit_to(SETTINGS_LABEL, "companion://settings-visibility", visible);
    if !visible {
        set_webview_memory_low(app, SETTINGS_LABEL, true);
    }
}

pub fn request_exit(app: &AppHandle) {
    shutdown(app);
    app.exit(0);
}

/// Idempotent cleanup used both by the tray Exit action and OS exit events.
pub fn shutdown(app: &AppHandle) {
    let state = app.state::<AppState>();
    if state.cleaned_up.swap(true, Ordering::SeqCst) {
        return;
    }
    state.exiting.store(true, Ordering::SeqCst);

    {
        let settings = state.settings_snapshot();
        let _ = settings::save_settings(&state.settings_dir, &settings);
    }

    if let Some(tracker) = state
        .tracker
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .take()
    {
        tracker.stop();
    }

    let _ = app.global_shortcut().unregister_all();
    let _ = app.remove_tray_by_id(tray::TRAY_ID);

    if let Some(hwnd) = overlay::overlay_hwnd(app) {
        overlay::hide_overlay(hwnd);
    }
    if let Some(window) = app.get_webview_window(overlay::OVERLAY_LABEL) {
        let _ = window.destroy();
    }
    append_diag_json(&serde_json::json!({
        "event": "app-shutdown",
        "timeUnixMs": unix_ms(),
    }));
}

pub fn report_diagnostics(app: &AppHandle, payload: OverlayDiagnostics) {
    let state = app.state::<AppState>();
    {
        let mut guard = state
            .diagnostics
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        *guard = Some(payload.clone());
    }
    append_diag_payload(&payload);
    // A hidden Settings page cannot use live diagnostics updates: skipping the
    // IPC keeps its renderer idle (it refreshes the full state on show/focus).
    if state.settings_visible.load(Ordering::SeqCst) {
        let _ = app.emit_to(SETTINGS_LABEL, "companion://diagnostics", payload);
    }
}

fn unix_ms() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

fn diagnostic_log_path() -> Option<PathBuf> {
    std::env::var_os("DEEPSEEK_DIAGNOSTICS_PATH").map(PathBuf::from)
}

fn append_diag_payload(payload: &OverlayDiagnostics) {
    let Ok(mut value) = serde_json::to_value(payload) else {
        return;
    };
    if let Some(object) = value.as_object_mut() {
        object.insert("timeUnixMs".to_string(), serde_json::json!(unix_ms()));
    }
    append_diag_json(&value);
}

pub fn append_diag_json(value: &serde_json::Value) {
    let Some(path) = diagnostic_log_path() else {
        return;
    };
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(path) {
        if let Ok(line) = serde_json::to_string(value) {
            let _ = writeln!(file, "{line}");
        }
    }
}

pub fn append_diag_event(event: &str, detail: Option<&str>) {
    append_diag_json(&serde_json::json!({
        "event": event,
        "detail": detail,
        "timeUnixMs": unix_ms(),
    }));
}

pub fn third_party_notices() -> &'static str {
    include_str!("../../THIRD_PARTY_NOTICES.md")
}

pub fn open_external_url(app: &AppHandle, url: &str) -> Result<(), String> {
    if !is_allowed_external_url(url) {
        return Err("Only the project's verified https links can be opened.".to_string());
    }
    append_diag_event("open-external", Some(url));
    let _ = app;
    let operation: Vec<u16> = "open\0".encode_utf16().collect();
    let target: Vec<u16> = url.encode_utf16().chain(std::iter::once(0)).collect();
    let result = unsafe {
        windows_sys::Win32::UI::Shell::ShellExecuteW(
            std::ptr::null_mut(),
            operation.as_ptr(),
            target.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL,
        )
    };
    if result as isize > 32 {
        Ok(())
    } else {
        Err("Windows could not open the default browser.".to_string())
    }
}

fn is_allowed_external_url(url: &str) -> bool {
    let Some(rest) = url.strip_prefix("https://") else {
        return false;
    };
    let host = rest
        .split('/')
        .next()
        .unwrap_or("")
        .split(':')
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    matches!(
        host.as_str(),
        "github.com" | "banipest.github.io" | "banipest.com"
    ) && !url.contains(char::is_whitespace)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn external_links_are_restricted_to_project_hosts_and_https() {
        assert!(is_allowed_external_url(
            "https://github.com/banipest/deepseek-chan-3d"
        ));
        assert!(is_allowed_external_url(
            "https://banipest.github.io/deepseek-chan-3d/"
        ));
        assert!(!is_allowed_external_url(
            "http://github.com/banipest/deepseek-chan-3d"
        ));
        assert!(!is_allowed_external_url(
            "https://github.com.evil.example/banipest"
        ));
        assert!(!is_allowed_external_url(
            "file:///C:/Windows/System32/calc.exe"
        ));
        assert!(!is_allowed_external_url("https://example.com/"));
    }
}
