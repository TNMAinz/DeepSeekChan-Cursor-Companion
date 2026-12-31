use crate::monitors::MonitorInfo;
use serde::Serialize;
use std::fs::OpenOptions;
use std::io::Write;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use windows_sys::Win32::Foundation::{HWND, LPARAM, RECT, WPARAM};
use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
use windows_sys::Win32::UI::WindowsAndMessaging::{
    GetSystemMetrics, GetWindowLongPtrW, GetWindowRect, IsWindowVisible, LoadImageW, SendMessageW,
    SetWindowLongPtrW, SetWindowPos, ShowWindow, GWL_EXSTYLE, HWND_TOPMOST, ICON_BIG, ICON_SMALL,
    IMAGE_ICON, LR_SHARED, SM_CXICON, SM_CXSMICON, SM_CYICON, SM_CYSMICON, SWP_NOACTIVATE,
    SWP_NOMOVE, SWP_NOOWNERZORDER, SWP_NOSIZE, SWP_SHOWWINDOW, SW_HIDE, SW_SHOWNOACTIVATE,
    WM_SETICON, WS_EX_APPWINDOW, WS_EX_LAYERED, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
    WS_EX_TRANSPARENT,
};

pub const OVERLAY_LABEL: &str = "overlay";

/// Resource id that `tauri-build` uses for the embedded multi-size app icon.
const APP_ICON_RESOURCE_ID: usize = 32512;

fn raw_hwnd(window: &WebviewWindow) -> Option<isize> {
    window.hwnd().ok().map(|hwnd| hwnd.0 as isize)
}

pub fn overlay_hwnd(app: &AppHandle) -> Option<isize> {
    app.get_webview_window(OVERLAY_LABEL)
        .and_then(|window| raw_hwnd(&window))
}

/// Create the transparent, undecorated, always-on-top overlay. It starts hidden
/// so WebView2 has time to finish its first transparent paint before the user
/// can ever see an opaque rectangle.
pub fn create_overlay(app: &AppHandle) -> Result<WebviewWindow, String> {
    let window =
        WebviewWindowBuilder::new(app, OVERLAY_LABEL, WebviewUrl::App("overlay.html".into()))
            .title("DeepSeek-chan Overlay")
            .inner_size(640.0, 480.0)
            .position(0.0, 0.0)
            .decorations(false)
            .transparent(true)
            .always_on_top(true)
            .skip_taskbar(true)
            .shadow(false)
            .resizable(false)
            .maximizable(false)
            .minimizable(false)
            .closable(false)
            .focused(false)
            .visible(false)
            .disable_drag_drop_handler()
            .build()
            .map_err(|e| format!("could not create overlay window: {e}"))?;

    // Tauri applies WS_EX_TRANSPARENT | WS_EX_LAYERED asynchronously; apply the
    // full set of native styles immediately as well so there is no window of time
    // where the overlay could swallow a click.
    let _ = window.set_ignore_cursor_events(true);
    if let Some(hwnd) = raw_hwnd(&window) {
        apply_clickthrough_styles(hwnd);
    }
    Ok(window)
}

/// No taskbar entry, no Alt+Tab entry, never activated, layered + transparent
/// so mouse input passes straight through to whatever is underneath.
pub fn apply_clickthrough_styles(hwnd_raw: isize) {
    let hwnd = hwnd_raw as HWND;
    unsafe {
        let current = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32;
        let style =
            (current | WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE)
                & !WS_EX_APPWINDOW;
        if style != current {
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, style as isize);
            SetWindowPos(
                hwnd,
                HWND_TOPMOST,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER,
            );
        }
    }
}

/// Move/resize the overlay to exactly cover a monitor in physical pixels and
/// keep it topmost without activating it.
pub fn place_overlay(hwnd_raw: isize, monitor: &MonitorInfo) {
    let hwnd = hwnd_raw as HWND;
    unsafe {
        SetWindowPos(
            hwnd,
            HWND_TOPMOST,
            monitor.x,
            monitor.y,
            monitor.width,
            monitor.height,
            SWP_NOACTIVATE | SWP_NOOWNERZORDER,
        );
    }
}

pub fn show_overlay_no_activate(hwnd_raw: isize) {
    let hwnd = hwnd_raw as HWND;
    unsafe {
        SetWindowPos(
            hwnd,
            HWND_TOPMOST,
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER | SWP_SHOWWINDOW,
        );
        ShowWindow(hwnd, SW_SHOWNOACTIVATE);
    }
}

pub fn hide_overlay(hwnd_raw: isize) {
    let hwnd = hwnd_raw as HWND;
    unsafe {
        ShowWindow(hwnd, SW_HIDE);
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeWindowInfo {
    pub label: String,
    pub hwnd: isize,
    pub visible: bool,
    pub ex_style: u32,
    pub click_through: bool,
    pub tool_window: bool,
    pub no_activate: bool,
    pub layered: bool,
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

/// Read-only native inspection helper used by QA tooling and the live smoke test.
pub fn native_window_info(app: &AppHandle) -> Vec<NativeWindowInfo> {
    let mut result = Vec::new();
    for label in ["overlay", "settings"] {
        let Some(window) = app.get_webview_window(label) else {
            continue;
        };
        let Some(raw) = raw_hwnd(&window) else {
            continue;
        };
        let hwnd = raw as HWND;
        unsafe {
            let ex_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32;
            let mut rect = RECT {
                left: 0,
                top: 0,
                right: 0,
                bottom: 0,
            };
            let _ = GetWindowRect(hwnd, &mut rect);
            result.push(NativeWindowInfo {
                label: label.to_string(),
                hwnd: raw,
                visible: IsWindowVisible(hwnd) != 0,
                ex_style,
                click_through: (ex_style & WS_EX_TRANSPARENT) != 0,
                tool_window: (ex_style & WS_EX_TOOLWINDOW) != 0,
                no_activate: (ex_style & WS_EX_NOACTIVATE) != 0,
                layered: (ex_style & WS_EX_LAYERED) != 0,
                x: rect.left,
                y: rect.top,
                width: rect.right - rect.left,
                height: rect.bottom - rect.top,
            });
        }
    }
    result
}

/// Give every Tauri window the embedded ICO resource in both icon slots. Tauri
/// only sets ICON_SMALL through a single RGBA bitmap, which Windows Task
/// Manager can render as blank; loading the multi-size resource also supplies
/// the large icon used by Alt+Tab and the taskbar.
pub fn apply_native_window_icons(app: &AppHandle) {
    for label in ["settings", OVERLAY_LABEL] {
        let Some(hwnd) = app.get_webview_window(label).and_then(|w| raw_hwnd(&w)) else {
            continue;
        };
        unsafe {
            let module = GetModuleHandleW(std::ptr::null());
            if module.is_null() {
                continue;
            }
            let name = APP_ICON_RESOURCE_ID as *const u16;
            let small = LoadImageW(
                module,
                name,
                IMAGE_ICON,
                GetSystemMetrics(SM_CXSMICON),
                GetSystemMetrics(SM_CYSMICON),
                LR_SHARED,
            );
            let big = LoadImageW(
                module,
                name,
                IMAGE_ICON,
                GetSystemMetrics(SM_CXICON),
                GetSystemMetrics(SM_CYICON),
                LR_SHARED,
            );
            let hwnd = hwnd as HWND;
            if !small.is_null() {
                SendMessageW(hwnd, WM_SETICON, ICON_SMALL as WPARAM, small as LPARAM);
            }
            if !big.is_null() {
                SendMessageW(hwnd, WM_SETICON, ICON_BIG as WPARAM, big as LPARAM);
            }
        }
    }
}

/// Optional QA-only diagnostic output. Does nothing unless the test harness sets
/// DEEPSEEK_QA_LOG_PATH when launching the application.
pub fn write_qa_log(line: &str) -> Result<(), String> {
    let Some(path) = std::env::var_os("DEEPSEEK_QA_LOG_PATH") else {
        return Ok(());
    };
    let path = std::path::PathBuf::from(path);
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let mut file = OpenOptions::new()
        .create(true)
        .append(true)
        .open(&path)
        .map_err(|e| e.to_string())?;
    writeln!(file, "{line}").map_err(|e| e.to_string())
}
