mod commands;
mod lifecycle;
mod monitors;
mod mouse_tracker;
mod overlay;
mod settings;
mod shortcut;
mod tray;

use lifecycle::{AppState, RuntimeStatus};
use std::sync::atomic::Ordering;
use tauri::{Manager, WindowEvent};
use tauri_plugin_autostart::MacosLauncher;

pub fn run() {
    let shortcut_plugin = tauri_plugin_global_shortcut::Builder::new()
        .with_handler(|app, shortcut, event| {
            shortcut::handle_shortcut(app, shortcut, event);
        })
        .build();

    let builder = tauri::Builder::default()
        // single-instance must be registered first so a second launch forwards here.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            lifecycle::show_settings(app);
        }))
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            Some(vec!["--autostart"]),
        ))
        .plugin(shortcut_plugin)
        .invoke_handler(tauri::generate_handler![
            commands::get_companion_state,
            commands::save_settings,
            commands::reset_settings,
            commands::set_paused,
            commands::set_enabled,
            commands::restart_animation,
            commands::reload_character,
            commands::open_external,
            commands::report_overlay_ready,
            commands::report_model_status,
            commands::report_diagnostics,
            commands::overlay_log,
            commands::get_third_party_notices,
            commands::get_monitors,
            commands::switch_overlay_monitor,
            commands::get_diagnostics,
            commands::get_native_window_info,
            commands::set_cursor_position,
        ])
        .setup(setup_app)
        .on_window_event(|window, event| {
            if window.label() != lifecycle::SETTINGS_LABEL {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    let app = window.app_handle();
                    let exiting = app.state::<AppState>().exiting.load(Ordering::SeqCst);
                    if !exiting {
                        api.prevent_close();
                    }
                }
                return;
            }
            let app = window.app_handle();
            match event {
                WindowEvent::CloseRequested { api, .. } => {
                    let exiting = app.state::<AppState>().exiting.load(Ordering::SeqCst);
                    if !exiting {
                        api.prevent_close();
                        // Closing Settings sends the app back to the notification area.
                        let _ = window.hide();
                        lifecycle::set_settings_visible(app, false);
                    }
                }
                WindowEvent::Focused(focused) => {
                    let on_screen = window.is_visible().unwrap_or(false)
                        && !window.is_minimized().unwrap_or(false);
                    // A focus event can arrive for the hidden startup window; it
                    // must not mark Settings as visible while it is off screen,
                    // otherwise the first real show never emits its visibility
                    // event to the page (which suspends hidden-window motion).
                    if *focused && on_screen {
                        lifecycle::set_settings_visible(app, true);
                    } else if !*focused && !on_screen {
                        lifecycle::set_settings_visible(app, false);
                    }
                }
                WindowEvent::Resized(_) => {
                    let visible = window.is_visible().unwrap_or(false)
                        && !window.is_minimized().unwrap_or(false);
                    lifecycle::set_settings_visible(app, visible);
                    lifecycle::apply_settings_window_shape(app);
                }
                WindowEvent::ScaleFactorChanged { .. } => {
                    lifecycle::apply_settings_window_shape(app);
                }
                _ => {}
            }
        });

    let app = builder
        .build(tauri::generate_context!())
        .expect("failed to build DeepSeekChan Cursor");

    app.run(|app_handle, event| match event {
        tauri::RunEvent::ExitRequested { .. } | tauri::RunEvent::Exit => {
            lifecycle::shutdown(app_handle);
        }
        _ => {}
    });
}

fn setup_app(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let handle = app.handle().clone();

    // 1. Load, validate/migrate settings from %APPDATA%/DeepSeekChanCursor/.
    let settings_dir = settings::settings_dir();
    let loaded = settings::load_settings(&settings_dir);
    let first_run = loaded.first_run;
    let repaired = loaded.recovered_corrupt;
    let settings_snapshot = loaded.settings.clone();

    let runtime = RuntimeStatus {
        settings_repaired: repaired,
        ..RuntimeStatus::default()
    };
    app.manage(AppState::new(
        settings_snapshot.clone(),
        runtime,
        settings_dir,
    ));

    // 2. Create the hidden, transparent, click-through overlay. It only becomes
    // visible after the webview reports that its transparent scene is ready.
    if let Err(error) = overlay::create_overlay(&handle) {
        let state = handle.state::<AppState>();
        let mut runtime = state
            .runtime
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        runtime.model_status = "error".to_string();
        runtime.model_error = Some(format!("Overlay window could not be created: {error}"));
        lifecycle::append_diag_event("overlay-create-error", Some(&error));
    } else if let Some(monitor) =
        mouse_tracker::resolve_monitor_for_cursor(&settings_snapshot.appearance.monitor_selection)
    {
        // Cover the active display before the webview can report itself ready,
        // so the first visible frame is never the placeholder window at (0, 0).
        if let Some(hwnd) = overlay::overlay_hwnd(&handle) {
            overlay::place_overlay(hwnd, &monitor);
        }
        let state = handle.state::<AppState>();
        let mut runtime = state
            .runtime
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        runtime.overlay_monitor_id = Some(monitor.id);
    }

    // 3. Tray menu and notification-area icon.
    if let Err(error) = tray::setup_tray(&handle) {
        eprintln!("tray setup failed: {error}");
        lifecycle::append_diag_event("tray-setup-error", Some(&error));
    }

    // 4. Keep the Windows Run registration in sync with the persisted preference.
    lifecycle::apply_autostart(&handle, settings_snapshot.general.start_with_windows);

    // 5. Global pause/resume shortcut. Registration conflicts are non-fatal and
    // surfaced in Settings with the tray/UI fallback.
    shortcut::register(&handle);

    // 6. Native low-level mouse hook + coalescing worker.
    match mouse_tracker::start(handle.clone()) {
        Ok(tracker) => {
            let state = handle.state::<AppState>();
            *state
                .tracker
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner()) = Some(tracker);
        }
        Err(error) => {
            let state = handle.state::<AppState>();
            let mut runtime = state
                .runtime
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            runtime.input_error = Some(format!("Global mouse tracking could not start: {error}"));
            drop(runtime);
            lifecycle::append_diag_event("mouse-hook-error", Some(&error));
        }
    }

    let _ = tray::update_state(&handle);
    overlay::apply_native_window_icons(&handle);
    lifecycle::apply_settings_window_shape(&handle);
    lifecycle::emit_runtime(&handle);
    lifecycle::append_diag_event(
        "app-started",
        Some(&format!(
            "version={} firstRun={first_run} repaired={repaired}",
            handle.package_info().version
        )),
    );

    // 7. First run, a repaired config, or an explicit preference opens Settings.
    // Otherwise the companion starts quietly in the tray + desktop.
    let startup_error = handle
        .state::<AppState>()
        .runtime_snapshot()
        .input_error
        .is_some()
        || handle.state::<AppState>().runtime_snapshot().model_status == "error";
    if first_run || repaired || !settings_snapshot.general.launch_minimized || startup_error {
        lifecycle::show_settings(&handle);
    } else {
        // Settings was created hidden by the window config; let WebView2 trim
        // its memory until the user actually opens it.
        lifecycle::set_webview_memory_low(&handle, lifecycle::SETTINGS_LABEL, true);
    }

    Ok(())
}
