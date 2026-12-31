use crate::lifecycle::{self, AppState};
use tauri::image::Image;
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager};

pub const TRAY_ID: &str = "companion-tray";

#[derive(Clone)]
pub struct TrayHandles {
    pub enable: CheckMenuItem<tauri::Wry>,
    pub pause: MenuItem<tauri::Wry>,
    pub resume: MenuItem<tauri::Wry>,
    pub sounds: CheckMenuItem<tauri::Wry>,
}

pub fn setup_tray(app: &AppHandle) -> Result<(), String> {
    let open = MenuItem::with_id(app, "open-settings", "Open Settings", true, None::<&str>)
        .map_err(|e| format!("tray menu: {e}"))?;
    let enable = CheckMenuItem::with_id(
        app,
        "toggle-enabled",
        "Enable Companion",
        true,
        true,
        None::<&str>,
    )
    .map_err(|e| format!("tray menu: {e}"))?;
    let pause = MenuItem::with_id(app, "pause", "Pause Companion", true, None::<&str>)
        .map_err(|e| format!("tray menu: {e}"))?;
    let resume = MenuItem::with_id(app, "resume", "Resume Companion", false, None::<&str>)
        .map_err(|e| format!("tray menu: {e}"))?;
    let sounds = CheckMenuItem::with_id(
        app,
        "toggle-sounds",
        "Toggle Sounds",
        true,
        false,
        None::<&str>,
    )
    .map_err(|e| format!("tray menu: {e}"))?;
    let reload = MenuItem::with_id(
        app,
        "reload-character",
        "Reload Character",
        true,
        None::<&str>,
    )
    .map_err(|e| format!("tray menu: {e}"))?;
    let exit = MenuItem::with_id(app, "exit", "Exit Application", true, None::<&str>)
        .map_err(|e| format!("tray menu: {e}"))?;

    let sep1 = PredefinedMenuItem::separator(app).map_err(|e| format!("tray menu: {e}"))?;
    let sep2 = PredefinedMenuItem::separator(app).map_err(|e| format!("tray menu: {e}"))?;
    let sep3 = PredefinedMenuItem::separator(app).map_err(|e| format!("tray menu: {e}"))?;

    let menu = Menu::with_items(
        app,
        &[
            &open, &sep1, &enable, &pause, &resume, &sep2, &sounds, &reload, &sep3, &exit,
        ],
    )
    .map_err(|e| format!("tray menu: {e}"))?;

    let icon = Image::from_bytes(include_bytes!("../icons/tray.png"))
        .map_err(|e| format!("tray icon: {e}"))?;

    TrayIconBuilder::with_id(TRAY_ID)
        .icon(icon)
        .tooltip("DeepSeekChan Cursor")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "open-settings" => lifecycle::show_settings(app),
            "toggle-enabled" => {
                if let Err(error) = lifecycle::toggle_enabled(app) {
                    lifecycle::append_diag_event("tray-error", Some(&error));
                }
            }
            "pause" => {
                lifecycle::set_paused(app, true);
            }
            "resume" => {
                lifecycle::set_paused(app, false);
            }
            "toggle-sounds" => {
                let state = app.state::<AppState>();
                let mut settings = state.settings_snapshot();
                settings.sound.enabled = !settings.sound.enabled;
                if let Err(error) = lifecycle::update_settings(app, settings) {
                    lifecycle::append_diag_event("tray-error", Some(&error));
                }
            }
            "reload-character" => lifecycle::reload_character(app),
            "exit" => lifecycle::request_exit(app),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| match event {
            TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            }
            | TrayIconEvent::DoubleClick {
                button: MouseButton::Left,
                ..
            } => {
                lifecycle::show_settings(tray.app_handle());
            }
            _ => {}
        })
        .build(app)
        .map_err(|e| format!("could not create tray icon: {e}"))?;

    let state = app.state::<AppState>();
    *state
        .tray
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner()) = Some(TrayHandles {
        enable,
        pause,
        resume,
        sounds,
    });
    update_state(app)
}

/// Synchronise check marks and Pause/Resume availability after any state change.
pub fn update_state(app: &AppHandle) -> Result<(), String> {
    let state = app.state::<AppState>();
    let handles = state
        .tray
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .clone();
    let Some(handles) = handles else {
        return Ok(());
    };
    let settings = state.settings_snapshot();
    let runtime = state.runtime_snapshot();
    let enabled = settings.general.enabled;
    handles
        .enable
        .set_checked(enabled)
        .map_err(|e| format!("tray update: {e}"))?;
    handles
        .sounds
        .set_checked(settings.sound.enabled)
        .map_err(|e| format!("tray update: {e}"))?;
    handles
        .pause
        .set_enabled(enabled && !runtime.paused)
        .map_err(|e| format!("tray update: {e}"))?;
    handles
        .resume
        .set_enabled(enabled && runtime.paused)
        .map_err(|e| format!("tray update: {e}"))?;
    Ok(())
}
