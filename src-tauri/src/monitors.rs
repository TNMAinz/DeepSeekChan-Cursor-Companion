use serde::{Deserialize, Serialize};
use std::mem::size_of;
use windows_sys::Win32::Foundation::{LPARAM, POINT, RECT};
use windows_sys::Win32::Graphics::Gdi::{
    EnumDisplayMonitors, GetMonitorInfoW, MONITORINFO, MONITORINFOEXW,
};

const MONITORINFOF_PRIMARY: u32 = 1;
use windows_sys::Win32::UI::HiDpi::{GetDpiForMonitor, MDT_EFFECTIVE_DPI};

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitorInfo {
    pub id: String,
    pub name: String,
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
    pub work_x: i32,
    pub work_y: i32,
    pub work_width: i32,
    pub work_height: i32,
    pub scale_factor: f64,
    pub is_primary: bool,
}

impl MonitorInfo {
    pub fn contains(&self, x: f64, y: f64) -> bool {
        x >= self.x as f64
            && x < (self.x + self.width) as f64
            && y >= self.y as f64
            && y < (self.y + self.height) as f64
    }
}

struct EnumContext {
    handles: Vec<isize>,
}

unsafe extern "system" fn enum_monitor_proc(
    monitor: *mut core::ffi::c_void,
    _hdc: *mut core::ffi::c_void,
    _rect: *mut RECT,
    data: LPARAM,
) -> i32 {
    let context = &mut *(data as *mut EnumContext);
    context.handles.push(monitor as isize);
    1
}

fn monitor_from_handle(handle: isize) -> Option<MonitorInfo> {
    let monitor = handle as *mut core::ffi::c_void;
    let mut info = MONITORINFOEXW {
        monitorInfo: MONITORINFO {
            cbSize: size_of::<MONITORINFOEXW>() as u32,
            rcMonitor: RECT {
                left: 0,
                top: 0,
                right: 0,
                bottom: 0,
            },
            rcWork: RECT {
                left: 0,
                top: 0,
                right: 0,
                bottom: 0,
            },
            dwFlags: 0,
        },
        szDevice: [0; 32],
    };
    let ok = unsafe {
        GetMonitorInfoW(
            monitor,
            &mut info as *mut MONITORINFOEXW as *mut MONITORINFO,
        )
    };
    if ok == 0 {
        return None;
    }

    let end = info
        .szDevice
        .iter()
        .position(|&c| c == 0)
        .unwrap_or(info.szDevice.len());
    let id = String::from_utf16_lossy(&info.szDevice[..end]);
    let name = id
        .rsplit('\\')
        .next()
        .unwrap_or(&id)
        .trim_start_matches("DISPLAY")
        .to_string();
    let name = if name.is_empty() {
        id.clone()
    } else {
        format!("Display {name}")
    };

    let mut dpi_x: u32 = 96;
    let mut dpi_y: u32 = 96;
    let dpi_result =
        unsafe { GetDpiForMonitor(monitor, MDT_EFFECTIVE_DPI, &mut dpi_x, &mut dpi_y) };
    let scale_factor = if dpi_result >= 0 && dpi_x > 0 {
        (dpi_x as f64 / 96.0 * 100.0).round() / 100.0
    } else {
        1.0
    };

    let rect = info.monitorInfo.rcMonitor;
    let work = info.monitorInfo.rcWork;
    Some(MonitorInfo {
        id,
        name,
        x: rect.left,
        y: rect.top,
        width: (rect.right - rect.left).max(1),
        height: (rect.bottom - rect.top).max(1),
        work_x: work.left,
        work_y: work.top,
        work_width: (work.right - work.left).max(1),
        work_height: (work.bottom - work.top).max(1),
        scale_factor,
        is_primary: (info.monitorInfo.dwFlags & MONITORINFOF_PRIMARY) != 0,
    })
}

/// Enumerate all active displays in physical desktop coordinates.
pub fn enumerate_monitors() -> Vec<MonitorInfo> {
    let mut context = EnumContext {
        handles: Vec::new(),
    };
    let ok = unsafe {
        EnumDisplayMonitors(
            std::ptr::null_mut(),
            std::ptr::null(),
            Some(enum_monitor_proc),
            &mut context as *mut EnumContext as LPARAM,
        )
    };
    if ok == 0 {
        context.handles.clear();
    }
    let mut monitors: Vec<MonitorInfo> = context
        .handles
        .into_iter()
        .filter_map(monitor_from_handle)
        .collect();
    monitors.sort_by_key(|m| (!m.is_primary, m.y, m.x));
    monitors
}

/// Pick the monitor containing the point, or the nearest monitor when the point
/// lies in a gap between displays. This also handles negative coordinates.
pub fn monitor_for_point(monitors: &[MonitorInfo], x: f64, y: f64) -> Option<MonitorInfo> {
    if monitors.is_empty() {
        return None;
    }
    if let Some(found) = monitors.iter().find(|m| m.contains(x, y)) {
        return Some(found.clone());
    }
    monitors
        .iter()
        .min_by(|a, b| distance_sq(a, x, y).total_cmp(&distance_sq(b, x, y)))
        .cloned()
}

fn distance_sq(monitor: &MonitorInfo, x: f64, y: f64) -> f64 {
    let cx = x.clamp(monitor.x as f64, (monitor.x + monitor.width) as f64);
    let cy = y.clamp(monitor.y as f64, (monitor.y + monitor.height) as f64);
    let dx = x - cx;
    let dy = y - cy;
    dx * dx + dy * dy
}

#[allow(dead_code)]
pub fn cursor_position() -> Option<POINT> {
    let mut point = POINT { x: 0, y: 0 };
    let ok = unsafe { windows_sys::Win32::UI::WindowsAndMessaging::GetCursorPos(&mut point) };
    if ok != 0 {
        Some(point)
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn monitor(id: &str, x: i32, y: i32, w: i32, h: i32, primary: bool) -> MonitorInfo {
        MonitorInfo {
            id: id.into(),
            name: id.into(),
            x,
            y,
            width: w,
            height: h,
            work_x: x,
            work_y: y,
            work_width: w,
            work_height: h,
            scale_factor: 1.0,
            is_primary: primary,
        }
    }

    #[test]
    fn containing_monitor_handles_negative_coordinates() {
        let monitors = vec![
            monitor("primary", 0, 0, 1920, 1080, true),
            monitor("above", 185, -900, 1600, 900, false),
        ];
        assert_eq!(
            monitor_for_point(&monitors, 900.0, -300.0).unwrap().id,
            "above"
        );
        assert_eq!(
            monitor_for_point(&monitors, 900.0, 300.0).unwrap().id,
            "primary"
        );
        assert_eq!(
            monitor_for_point(&monitors, 1919.0, 0.0).unwrap().id,
            "primary"
        );
    }

    #[test]
    fn gap_and_outside_points_resolve_to_nearest_monitor() {
        let monitors = vec![
            monitor("left", -1920, 0, 1920, 1080, false),
            monitor("right", 0, 0, 1920, 1080, true),
        ];
        assert_eq!(
            monitor_for_point(&monitors, -500.0, 100.0).unwrap().id,
            "left"
        );
        assert_eq!(
            monitor_for_point(&monitors, 5000.0, 100.0).unwrap().id,
            "right"
        );
        assert_eq!(
            monitor_for_point(&monitors, -2500.0, 2000.0).unwrap().id,
            "left"
        );
    }
}
