use crate::lifecycle::{self, AppState, RuntimeStatus};
use crate::monitors::{enumerate_monitors, monitor_for_point, MonitorInfo};
use crate::overlay;
use crate::settings::Settings;
use serde::Serialize;
use std::cell::RefCell;
use std::mem::zeroed;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError, SyncSender};
use std::sync::{Arc, OnceLock};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};
use windows_sys::Win32::Foundation::{LPARAM, LRESULT, POINT, WPARAM};
use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
use windows_sys::Win32::System::Threading::GetCurrentThreadId;
use windows_sys::Win32::UI::WindowsAndMessaging::{
    CallNextHookEx, DispatchMessageW, GetCursorPos, GetMessageW, PeekMessageW, PostThreadMessageW,
    SetWindowsHookExW, TranslateMessage, UnhookWindowsHookEx, MSG, MSLLHOOKSTRUCT, WH_MOUSE_LL,
    WM_LBUTTONDOWN, WM_LBUTTONUP, WM_MBUTTONDOWN, WM_MBUTTONUP, WM_MOUSEHWHEEL, WM_MOUSEMOVE,
    WM_MOUSEWHEEL, WM_QUIT, WM_RBUTTONDOWN, WM_RBUTTONUP,
};

/// High capacity so even a 1000 Hz mouse burst never blocks the low-level hook.
const CHANNEL_CAPACITY: usize = 2048;
const EMIT_INTERVAL: Duration = Duration::from_millis(8);
const PERIODIC_SCAN: Duration = Duration::from_millis(350);

#[derive(Clone, Copy, Debug)]
enum RawMouseEvent {
    Move { x: i32, y: i32 },
    ButtonDown { button: u8 },
    ButtonUp { button: u8 },
    Wheel { delta: f64, horizontal: f64 },
    Wake,
    SwitchMonitor,
}

static HOOK_SENDER: OnceLock<SyncSender<RawMouseEvent>> = OnceLock::new();

thread_local! {
    // Re-entrancy guard: never block inside a low-level hook callback.
    static HOOK_BUSY: RefCell<bool> = const { RefCell::new(false) };
}

fn send_from_hook(event: RawMouseEvent) {
    if let Some(sender) = HOOK_SENDER.get() {
        // try_send is non-blocking; if the queue is somehow full the coalescing
        // worker will refresh the authoritative cursor position on its next tick.
        let _ = sender.try_send(event);
    }
}

unsafe extern "system" fn mouse_hook_proc(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if code >= 0 {
        let busy = HOOK_BUSY.with(|cell| {
            let mut guard = cell.borrow_mut();
            if *guard {
                true
            } else {
                *guard = true;
                false
            }
        });
        if !busy {
            let info = &*(lparam as *const MSLLHOOKSTRUCT);
            match wparam as u32 {
                WM_MOUSEMOVE => send_from_hook(RawMouseEvent::Move {
                    x: info.pt.x,
                    y: info.pt.y,
                }),
                WM_LBUTTONDOWN => send_from_hook(RawMouseEvent::ButtonDown { button: 0 }),
                WM_LBUTTONUP => send_from_hook(RawMouseEvent::ButtonUp { button: 0 }),
                WM_RBUTTONDOWN => send_from_hook(RawMouseEvent::ButtonDown { button: 1 }),
                WM_RBUTTONUP => send_from_hook(RawMouseEvent::ButtonUp { button: 1 }),
                WM_MBUTTONDOWN => send_from_hook(RawMouseEvent::ButtonDown { button: 2 }),
                WM_MBUTTONUP => send_from_hook(RawMouseEvent::ButtonUp { button: 2 }),
                WM_MOUSEWHEEL => {
                    let notches = ((info.mouseData >> 16) as u16 as i16) as f64 / 120.0;
                    send_from_hook(RawMouseEvent::Wheel {
                        delta: notches,
                        horizontal: 0.0,
                    });
                }
                WM_MOUSEHWHEEL => {
                    let notches = ((info.mouseData >> 16) as u16 as i16) as f64 / 120.0;
                    send_from_hook(RawMouseEvent::Wheel {
                        delta: 0.0,
                        horizontal: notches,
                    });
                }
                _ => {}
            }
            HOOK_BUSY.with(|cell| *cell.borrow_mut() = false);
        }
    }
    CallNextHookEx(std::ptr::null_mut(), code, wparam, lparam)
}

fn hook_thread(ready: mpsc::Sender<Result<(usize, u32), String>>) {
    let hook = unsafe {
        SetWindowsHookExW(
            WH_MOUSE_LL,
            Some(mouse_hook_proc),
            GetModuleHandleW(std::ptr::null()),
            0,
        )
    };
    if hook.is_null() {
        let _ = ready.send(Err(format!(
            "SetWindowsHookExW(WH_MOUSE_LL) failed: {}",
            std::io::Error::last_os_error()
        )));
        return;
    }

    let thread_id = unsafe { GetCurrentThreadId() };
    // Force creation of this thread's message queue before announcing readiness,
    // so a later PostThreadMessageW(WM_QUIT) can never race with queue creation.
    let mut msg: MSG = unsafe { zeroed() };
    unsafe {
        PeekMessageW(&mut msg, std::ptr::null_mut(), 0, 0, 0);
    }
    let _ = ready.send(Ok((hook as usize, thread_id)));

    unsafe {
        while GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) > 0 {
            TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
        UnhookWindowsHookEx(hook);
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct PointerPayload {
    seq: u64,
    cursor_x: f64,
    cursor_y: f64,
    overlay_x: i32,
    overlay_y: i32,
    overlay_width: i32,
    overlay_height: i32,
    scale_factor: f64,
    monitor_id: String,
    monitor_x: i32,
    monitor_y: i32,
    monitor_width: i32,
    monitor_height: i32,
    work_x: i32,
    work_y: i32,
    work_width: i32,
    work_height: i32,
    clicks: Vec<String>,
    /// Every mouse button currently held (left/right/middle) for press-vs-hold gestures.
    buttons: Vec<String>,
    wheel_delta: f64,
    wheel_horizontal: f64,
    dragging: bool,
    dt_ms: f64,
}

struct WorkerState {
    cursor_x: i32,
    cursor_y: i32,
    button_mask: u8,
    pending_clicks: Vec<String>,
    wheel_delta: f64,
    wheel_horizontal: f64,
    dirty: bool,
    urgent: bool,
    seq: u64,
    overlay_monitor: Option<MonitorInfo>,
    monitors: Vec<MonitorInfo>,
    refresh_monitors: bool,
    switch_monitor_requested: bool,
    last_monitor_selection: String,
    last_emit: Instant,
}

impl WorkerState {
    fn new() -> Self {
        let (cursor_x, cursor_y) = current_cursor().unwrap_or((0, 0));
        Self {
            cursor_x,
            cursor_y,
            button_mask: 0,
            pending_clicks: Vec::new(),
            wheel_delta: 0.0,
            wheel_horizontal: 0.0,
            dirty: false,
            urgent: false,
            seq: 0,
            overlay_monitor: None,
            monitors: enumerate_monitors(),
            refresh_monitors: false,
            switch_monitor_requested: false,
            last_monitor_selection: String::new(),
            last_emit: Instant::now() - Duration::from_millis(50),
        }
    }

    fn apply(&mut self, event: RawMouseEvent) {
        match event {
            RawMouseEvent::Move { x, y } => {
                if x != self.cursor_x || y != self.cursor_y {
                    self.cursor_x = x;
                    self.cursor_y = y;
                    self.dirty = true;
                }
            }
            RawMouseEvent::ButtonDown { button } => {
                if let Some((x, y)) = current_cursor() {
                    self.cursor_x = x;
                    self.cursor_y = y;
                }
                self.button_mask |= 1 << button.min(2);
                if let Some(label) = button_label(button) {
                    self.pending_clicks.push(label.to_string());
                }
                self.dirty = true;
                self.urgent = true;
            }
            RawMouseEvent::ButtonUp { button } => {
                self.button_mask &= !(1 << button.min(2));
                self.dirty = true;
                self.urgent = true;
            }
            RawMouseEvent::Wheel { delta, horizontal } => {
                if let Some((x, y)) = current_cursor() {
                    self.cursor_x = x;
                    self.cursor_y = y;
                }
                self.wheel_delta += delta;
                self.wheel_horizontal += horizontal;
                self.dirty = true;
                self.urgent = true;
            }
            RawMouseEvent::Wake => {
                if let Some((x, y)) = current_cursor() {
                    self.cursor_x = x;
                    self.cursor_y = y;
                }
                self.refresh_monitors = true;
                self.dirty = true;
                self.urgent = true;
            }
            RawMouseEvent::SwitchMonitor => {
                self.switch_monitor_requested = true;
                self.dirty = true;
                self.urgent = true;
            }
        }
    }
}

fn button_label(button: u8) -> Option<&'static str> {
    match button {
        0 => Some("left"),
        1 => Some("right"),
        2 => Some("middle"),
        _ => None,
    }
}

fn pressed_button_labels(mask: u8) -> Vec<String> {
    (0..3)
        .filter_map(|button| {
            if mask & (1 << button) != 0 {
                button_label(button).map(str::to_string)
            } else {
                None
            }
        })
        .collect()
}

fn current_cursor() -> Option<(i32, i32)> {
    let mut point = POINT { x: 0, y: 0 };
    let ok = unsafe { GetCursorPos(&mut point) };
    if ok != 0 {
        Some((point.x, point.y))
    } else {
        None
    }
}

/// Choose the monitor the overlay should cover. In auto mode it tracks the
/// cursor's monitor; with a fixed monitor selected it stays there. Invalid or
/// disconnected selections fall back to the cursor's monitor.
fn resolve_overlay_monitor_from(
    monitors: &[MonitorInfo],
    cursor_x: i32,
    cursor_y: i32,
    selection: &str,
) -> Option<MonitorInfo> {
    let cursor_monitor = monitor_for_point(monitors, cursor_x as f64, cursor_y as f64);
    if selection == "auto" {
        return cursor_monitor;
    }
    monitors
        .iter()
        .find(|m| m.id == selection)
        .cloned()
        .or(cursor_monitor)
}

/// Resolve the overlay monitor for the live cursor position. Used once during
/// startup so the overlay is already positioned before it is first shown.
pub(crate) fn resolve_monitor_for_cursor(selection: &str) -> Option<MonitorInfo> {
    let monitors = enumerate_monitors();
    let (cursor_x, cursor_y) = current_cursor().unwrap_or((0, 0));
    resolve_overlay_monitor_from(&monitors, cursor_x, cursor_y, selection)
}

fn sync_overlay_monitor(app: &AppHandle, desired: &MonitorInfo, state: &mut WorkerState) -> bool {
    if state.overlay_monitor.as_ref() == Some(desired) {
        return false;
    }
    state.overlay_monitor = Some(desired.clone());
    if let Some(hwnd) = overlay::overlay_hwnd(app) {
        overlay::place_overlay(hwnd, desired);
    }
    let app_state = app.state::<AppState>();
    {
        let mut runtime = app_state
            .runtime
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        runtime.overlay_monitor_id = Some(desired.id.clone());
    }
    lifecycle::emit_runtime(app);
    true
}

/// Sync the overlay to the selected/cursor display unless auto mode is waiting
/// for the character to walk to the edge before crossing monitors.
fn sync_desired_monitor(
    app: &AppHandle,
    state: &mut WorkerState,
    settings: &Settings,
    runtime: &RuntimeStatus,
    force: bool,
) -> bool {
    let Some(desired) = resolve_overlay_monitor_from(
        &state.monitors,
        state.cursor_x,
        state.cursor_y,
        &settings.appearance.monitor_selection,
    ) else {
        return false;
    };
    let selection = settings.appearance.monitor_selection.as_str();
    let switching_to_other_monitor = state
        .overlay_monitor
        .as_ref()
        .is_some_and(|current| current.id != desired.id);
    let sync_now = force
        || selection != "auto"
        || !switching_to_other_monitor
        || runtime.paused
        || !runtime.overlay_ready
        || !settings.general.enabled;
    if sync_now {
        sync_overlay_monitor(app, &desired, state)
    } else {
        false
    }
}

fn emit_snapshot(app: &AppHandle, state: &mut WorkerState, elapsed: Duration) {
    let app_state = app.state::<AppState>();
    let settings = app_state.settings_snapshot();
    let runtime = app_state.runtime_snapshot();
    let selection_changed = state.last_monitor_selection != settings.appearance.monitor_selection;
    state.last_monitor_selection = settings.appearance.monitor_selection.clone();
    sync_desired_monitor(app, state, &settings, &runtime, selection_changed);

    let Some(monitor) = state.overlay_monitor.clone() else {
        state.pending_clicks.clear();
        state.wheel_delta = 0.0;
        state.wheel_horizontal = 0.0;
        return;
    };

    let active = settings.general.enabled && !runtime.paused && runtime.overlay_ready;
    if !active {
        // Never replay stale clicks or wheel notches after a resume.
        state.pending_clicks.clear();
        state.wheel_delta = 0.0;
        state.wheel_horizontal = 0.0;
        return;
    }

    state.seq = state.seq.wrapping_add(1);
    let payload = PointerPayload {
        seq: state.seq,
        cursor_x: state.cursor_x as f64,
        cursor_y: state.cursor_y as f64,
        overlay_x: monitor.x,
        overlay_y: monitor.y,
        overlay_width: monitor.width,
        overlay_height: monitor.height,
        scale_factor: monitor.scale_factor,
        monitor_id: monitor.id.clone(),
        monitor_x: monitor.x,
        monitor_y: monitor.y,
        monitor_width: monitor.width,
        monitor_height: monitor.height,
        work_x: monitor.work_x,
        work_y: monitor.work_y,
        work_width: monitor.work_width,
        work_height: monitor.work_height,
        clicks: std::mem::take(&mut state.pending_clicks),
        buttons: pressed_button_labels(state.button_mask),
        wheel_delta: std::mem::take(&mut state.wheel_delta),
        wheel_horizontal: std::mem::take(&mut state.wheel_horizontal),
        dragging: state.button_mask != 0,
        dt_ms: elapsed.as_secs_f64() * 1000.0,
    };
    let _ = app.emit_to(overlay::OVERLAY_LABEL, "companion://pointer", payload);
}

fn worker_loop(app: AppHandle, receiver: mpsc::Receiver<RawMouseEvent>, stop: Arc<AtomicBool>) {
    let mut state = WorkerState::new();
    let mut last_periodic = Instant::now();

    while !stop.load(Ordering::Relaxed) {
        let wait = if state.dirty {
            Duration::from_millis(2)
        } else {
            Duration::from_millis(80)
        };
        match receiver.recv_timeout(wait) {
            Ok(event) => {
                state.apply(event);
                while let Ok(next) = receiver.try_recv() {
                    state.apply(next);
                }
            }
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => break,
        }
        if state.switch_monitor_requested {
            state.switch_monitor_requested = false;
            let (settings, runtime) = {
                let app_state = app.state::<AppState>();
                (app_state.settings_snapshot(), app_state.runtime_snapshot())
            };
            if settings.appearance.monitor_selection == "auto"
                && sync_desired_monitor(&app, &mut state, &settings, &runtime, true)
            {
                state.dirty = true;
                state.urgent = true;
            }
        }
        if state.refresh_monitors {
            state.monitors = enumerate_monitors();
            state.refresh_monitors = false;
        }

        let now = Instant::now();
        let periodic_due = now.duration_since(last_periodic) >= PERIODIC_SCAN;
        if periodic_due {
            last_periodic = now;
            if let Some((x, y)) = current_cursor() {
                if x != state.cursor_x || y != state.cursor_y {
                    state.cursor_x = x;
                    state.cursor_y = y;
                    state.dirty = true;
                }
            }
            // Re-enumerate displays even when the pointer is still so monitor
            // hot-plug, resolution changes and DPI changes are picked up.
            state.monitors = enumerate_monitors();
            let (settings, runtime) = {
                let app_state = app.state::<AppState>();
                (app_state.settings_snapshot(), app_state.runtime_snapshot())
            };
            if sync_desired_monitor(&app, &mut state, &settings, &runtime, false) {
                state.dirty = true;
            }
        }

        if state.dirty {
            let elapsed = now.duration_since(state.last_emit);
            if state.urgent || elapsed >= EMIT_INTERVAL || periodic_due {
                emit_snapshot(&app, &mut state, elapsed);
                state.dirty = false;
                state.urgent = false;
                state.last_emit = now;
            }
        }
    }
}

/// Ask the worker to re-read cursor/monitor state and emit immediately (used on
/// resume, monitor selection changes, overlay readiness and tray reloads).
pub fn wake(app: &AppHandle) {
    let _ = app;
    if let Some(sender) = HOOK_SENDER.get() {
        let _ = sender.try_send(RawMouseEvent::Wake);
    }
}

/// Ask the worker to move the overlay to the cursor's monitor after she reaches the edge.
pub fn request_monitor_switch() {
    if let Some(sender) = HOOK_SENDER.get() {
        let _ = sender.try_send(RawMouseEvent::SwitchMonitor);
    }
}

pub struct MouseTrackerHandle {
    stop: Arc<AtomicBool>,
    hook_raw: usize,
    hook_thread_id: u32,
    hook_join: Option<JoinHandle<()>>,
    worker_join: Option<JoinHandle<()>>,
}

impl MouseTrackerHandle {
    pub fn stop(mut self) {
        self.stop_impl();
    }

    fn stop_impl(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        if self.hook_raw != 0 {
            unsafe {
                UnhookWindowsHookEx(self.hook_raw as *mut core::ffi::c_void);
            }
            self.hook_raw = 0;
        }
        if self.hook_thread_id != 0 {
            unsafe {
                PostThreadMessageW(self.hook_thread_id, WM_QUIT, 0, 0);
            }
            self.hook_thread_id = 0;
        }
        if let Some(join) = self.hook_join.take() {
            let _ = join.join();
        }
        if let Some(join) = self.worker_join.take() {
            let _ = join.join();
        }
    }
}

impl Drop for MouseTrackerHandle {
    fn drop(&mut self) {
        self.stop_impl();
    }
}

/// Start the low-level mouse hook thread and the coalescing event worker.
pub fn start(app: AppHandle) -> Result<MouseTrackerHandle, String> {
    let (sender, receiver) = mpsc::sync_channel::<RawMouseEvent>(CHANNEL_CAPACITY);
    HOOK_SENDER
        .set(sender)
        .map_err(|_| "mouse hook channel was already initialized".to_string())?;

    let (ready_tx, ready_rx) = mpsc::channel::<Result<(usize, u32), String>>();
    let hook_join = thread::Builder::new()
        .name("companion-mouse-hook".to_string())
        .spawn(move || hook_thread(ready_tx))
        .map_err(|e| format!("could not start mouse hook thread: {e}"))?;

    let (hook_raw, hook_thread_id) = ready_rx
        .recv_timeout(Duration::from_secs(5))
        .map_err(|_| "mouse hook thread did not start in time".to_string())??;

    let stop = Arc::new(AtomicBool::new(false));
    let worker_stop = Arc::clone(&stop);
    let worker_join = thread::Builder::new()
        .name("companion-mouse-worker".to_string())
        .spawn(move || worker_loop(app, receiver, worker_stop))
        .map_err(|e| {
            unsafe {
                UnhookWindowsHookEx(hook_raw as *mut core::ffi::c_void);
                PostThreadMessageW(hook_thread_id, WM_QUIT, 0, 0);
            }
            format!("could not start mouse worker thread: {e}")
        })?;

    Ok(MouseTrackerHandle {
        stop,
        hook_raw,
        hook_thread_id,
        hook_join: Some(hook_join),
        worker_join: Some(worker_join),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mouse_buttons_map_to_expected_payload_labels() {
        assert_eq!(button_label(0), Some("left"));
        assert_eq!(button_label(1), Some("right"));
        assert_eq!(button_label(2), Some("middle"));
        assert_eq!(button_label(9), None);
    }

    #[test]
    fn worker_tracks_clicks_wheels_and_drag_state() {
        let mut state = WorkerState::new();
        state.dirty = false;
        state.apply(RawMouseEvent::ButtonDown { button: 0 });
        assert!(state.urgent);
        assert!(state.dirty);
        assert_eq!(state.pending_clicks, vec!["left".to_string()]);
        assert_ne!(state.button_mask, 0);
        state.apply(RawMouseEvent::Wheel {
            delta: -1.0,
            horizontal: 0.0,
        });
        assert_eq!(state.wheel_delta, -1.0);
        state.urgent = false;
        state.apply(RawMouseEvent::ButtonUp { button: 0 });
        assert_eq!(state.button_mask, 0);
        state.apply(RawMouseEvent::ButtonDown { button: 0 });
        state.apply(RawMouseEvent::ButtonDown { button: 1 });
        assert_eq!(
            pressed_button_labels(state.button_mask),
            vec!["left", "right"]
        );
        state.apply(RawMouseEvent::ButtonUp { button: 0 });
        assert_eq!(pressed_button_labels(state.button_mask), vec!["right"]);
        assert!(state.urgent);
    }

    #[test]
    fn pointer_payload_serializes_camel_case_for_typescript() {
        let payload = PointerPayload {
            seq: 1,
            cursor_x: -120.0,
            cursor_y: 42.0,
            overlay_x: 185,
            overlay_y: -900,
            overlay_width: 1600,
            overlay_height: 900,
            scale_factor: 1.5,
            monitor_id: "\\\\.\\DISPLAY2".into(),
            monitor_x: 185,
            monitor_y: -900,
            monitor_width: 1600,
            monitor_height: 900,
            work_x: 185,
            work_y: -860,
            work_width: 1600,
            work_height: 860,
            clicks: vec!["left".into()],
            buttons: vec!["left".into()],
            wheel_delta: 0.0,
            wheel_horizontal: 0.0,
            dragging: false,
            dt_ms: 8.0,
        };
        let value = serde_json::to_value(payload).unwrap();
        assert!(value.get("cursorX").is_some());
        assert!(value.get("overlayWidth").is_some());
        assert!(value.get("monitorId").is_some());
        assert!(value.get("dtMs").is_some());
        assert_eq!(
            value
                .get("buttons")
                .and_then(|b| b.as_array())
                .map(Vec::len),
            Some(1)
        );
    }
}
