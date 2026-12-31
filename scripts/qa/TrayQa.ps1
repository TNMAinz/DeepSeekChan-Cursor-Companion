param(
  [Parameter(Mandatory = $true)][int]$ProcessId,
  [string]$Item = "",
  [string]$Screenshot = "",
  [int]$WaitMs = 450
)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Drawing
if (-not ("TrayQaNative" -as [type])) {
  Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class TrayQaNative {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public MOUSEINPUT mi; }

  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr parent, EnumProc cb, IntPtr l);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassNameW(IntPtr h, StringBuilder sb, int n);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll", EntryPoint = "PostMessageW")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll", EntryPoint = "SendMessageW")] public static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll", SetLastError = true)] public static extern uint SendInput(uint n, INPUT[] inputs, int size);
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int idx);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] public static extern int GetMenuItemCount(IntPtr menu);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetMenuStringW(IntPtr menu, uint id, StringBuilder sb, int n, uint flags);
  [DllImport("user32.dll")] public static extern uint GetMenuItemID(IntPtr menu, int pos);
  [DllImport("user32.dll")] public static extern uint GetMenuState(IntPtr menu, uint id, uint flags);
  [DllImport("user32.dll")] public static extern bool GetMenuItemRect(IntPtr hwnd, IntPtr menu, uint item, out RECT r);

  public static string Cls(IntPtr h) {
    var sb = new StringBuilder(256);
    GetClassNameW(h, sb, 256);
    return sb.ToString();
  }

  public static IntPtr FindTop(string cls) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, l) => {
      if (IsWindowVisible(h) && Cls(h) == cls) { found = h; return false; }
      return true;
    }, IntPtr.Zero);
    return found;
  }

  public static IntPtr FindByClassPid(string cls, uint pid) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, l) => {
      uint p;
      GetWindowThreadProcessId(h, out p);
      if (p == pid && Cls(h) == cls) { found = h; return false; }
      return true;
    }, IntPtr.Zero);
    return found;
  }

  public static IntPtr FindVisibleMenuPid(uint pid) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, l) => {
      uint p;
      GetWindowThreadProcessId(h, out p);
      if (IsWindowVisible(h) && p == pid && Cls(h) == "#32768") { found = h; return false; }
      return true;
    }, IntPtr.Zero);
    return found;
  }

  /// The Windows 11 notification-area overflow chevron is the visible Button
  /// child of Shell_TrayWnd that sits inside TrayNotifyWnd (about 24 px wide).
  public static IntPtr OverflowButton(IntPtr taskbar) {
    IntPtr found = IntPtr.Zero;
    EnumChildWindows(taskbar, (h, l) => {
      if (!IsWindowVisible(h) || Cls(h) != "Button") return true;
      RECT r;
      GetWindowRect(h, out r);
      int w = r.R - r.L;
      if (w >= 16 && w <= 36) { found = h; return false; }
      return true;
    }, IntPtr.Zero);
    return found;
  }

  public static uint ClickAt(int x, int y) {
    SetCursorPos(x, y);
    int vx = GetSystemMetrics(76), vy = GetSystemMetrics(77), vw = GetSystemMetrics(78), vh = GetSystemMetrics(79);
    int ax = (int)Math.Round((x - vx) * 65535.0 / Math.Max(1, vw - 1));
    int ay = (int)Math.Round((y - vy) * 65535.0 / Math.Max(1, vh - 1));
    var inputs = new INPUT[3];
    inputs[0].type = 0; inputs[0].mi.dx = ax; inputs[0].mi.dy = ay; inputs[0].mi.dwFlags = 0xC001;
    inputs[1].type = 0; inputs[1].mi.dx = ax; inputs[1].mi.dy = ay; inputs[1].mi.dwFlags = 0xC001 | 0x0002;
    inputs[2].type = 0; inputs[2].mi.dx = ax; inputs[2].mi.dy = ay; inputs[2].mi.dwFlags = 0xC001 | 0x0004;
    return SendInput(3, inputs, Marshal.SizeOf(typeof(INPUT)));
  }
}
"@
}

function Dismiss-Menu([int]$ProcId) {
  $menu = [TrayQaNative]::FindVisibleMenuPid([uint32]$ProcId)
  if ($menu -eq [IntPtr]::Zero) { return }
  # Post ESC to the popup menu loop; if it refuses to close, a real click
  # just outside the menu is guaranteed to dismiss it without choosing an item.
  [void][TrayQaNative]::PostMessage($menu, 0x0100, [IntPtr]0x1B, [IntPtr]0x00010001)
  [void][TrayQaNative]::PostMessage($menu, 0x0101, [IntPtr]0x1B, [IntPtr]0xC0010001)
  Start-Sleep -Milliseconds 220
  if ([TrayQaNative]::FindVisibleMenuPid([uint32]$ProcId) -ne [IntPtr]::Zero) {
    $r = New-Object TrayQaNative+RECT
    [void][TrayQaNative]::GetWindowRect($menu, [ref]$r)
    [void][TrayQaNative]::ClickAt($r.R + 70, $r.T + 24)
    Start-Sleep -Milliseconds 260
  }
}

function Emit($Object) {
  $Object | ConvertTo-Json -Depth 6 -Compress
  exit 0
}

$pidArg = [uint32]$ProcessId
Dismiss-Menu $ProcessId

$taskbar = [TrayQaNative]::FindTop("Shell_TrayWnd")
if ($taskbar -eq [IntPtr]::Zero) { Emit @{ ok = $false; error = "Shell_TrayWnd not found" } }
$overflowButton = [TrayQaNative]::OverflowButton($taskbar)
if ($overflowButton -eq [IntPtr]::Zero) { Emit @{ ok = $false; error = "notification-area overflow button not found" } }

$wokeOverflow = $false
if ([TrayQaNative]::FindTop("NotifyIconOverflowWindow") -eq [IntPtr]::Zero) {
  # Same click message sequence the taskbar uses; avoids stealing foreground focus.
  [void][TrayQaNative]::PostMessage($overflowButton, 0x0201, [IntPtr]1, [IntPtr]1310732)
  [void][TrayQaNative]::PostMessage($overflowButton, 0x0202, [IntPtr]0, [IntPtr]1310732)
  $wokeOverflow = $true
  Start-Sleep -Milliseconds 400
}
$overflow = [TrayQaNative]::FindTop("NotifyIconOverflowWindow")
if ($overflow -eq [IntPtr]::Zero) {
  Emit @{ ok = $false; error = "notification-area overflow did not open"; overflowButton = $overflowButton.ToInt64() }
}

$tray = [TrayQaNative]::FindByClassPid("tray_icon_app", $pidArg)
if ($tray -eq [IntPtr]::Zero) { Emit @{ ok = $false; error = "tray_icon_app window not found for process"; overflowVisible = $true } }

# Right-click callback message consumed by tray-icon; the real overflow being
# open makes Shell_NotifyIconGetRect succeed so the menu opens at the icon.
[void][TrayQaNative]::PostMessage($tray, 6002, [IntPtr]::Zero, [IntPtr]517)
$menu = [IntPtr]::Zero
for ($attempt = 0; $attempt -lt 12; $attempt++) {
  Start-Sleep -Milliseconds 80
  $menu = [TrayQaNative]::FindVisibleMenuPid($pidArg)
  if ($menu -ne [IntPtr]::Zero) { break }
}
if ($menu -eq [IntPtr]::Zero) {
  Emit @{ ok = $false; error = "tray context menu did not open"; trayHwnd = $tray.ToInt64(); overflowVisible = $true }
}
Start-Sleep -Milliseconds 150

$menuRect = New-Object TrayQaNative+RECT
[void][TrayQaNative]::GetWindowRect($menu, [ref]$menuRect)
$hmenu = [TrayQaNative]::SendMessage($menu, 0x01E1, [IntPtr]::Zero, [IntPtr]::Zero)
if ($hmenu -eq [IntPtr]::Zero) {
  Emit @{ ok = $false; error = "could not read tray HMENU"; menuHwnd = $menu.ToInt64() }
}

$items = @()
$count = [TrayQaNative]::GetMenuItemCount($hmenu)
$targetPos = -1
$targetRect = New-Object TrayQaNative+RECT
for ($i = 0; $i -lt $count; $i++) {
  $sb = New-Object System.Text.StringBuilder 256
  [void][TrayQaNative]::GetMenuStringW($hmenu, [uint32]$i, $sb, 256, 0x400)
  $text = $sb.ToString()
  $id = [TrayQaNative]::GetMenuItemID($hmenu, $i)
  $state = [TrayQaNative]::GetMenuState($hmenu, [uint32]$i, 0x400)
  $ir = New-Object TrayQaNative+RECT
  $hasRect = [TrayQaNative]::GetMenuItemRect([IntPtr]::Zero, $hmenu, [uint32]$i, [ref]$ir)
  $separator = [string]::IsNullOrEmpty($text)
  $items += [pscustomobject]@{
    pos = $i
    id = $id
    text = $text
    separator = $separator
    enabled = (($state -band 0x2) -eq 0) -and -not $separator
    checked = (($state -band 0x8) -ne 0)
    rect = @($ir.L, $ir.T, $ir.R, $ir.B)
  }
  if ($Item -and $text -eq $Item -and $targetPos -lt 0) {
    $targetPos = $i
    $targetRect = $ir
  }
}

$screenshotPath = ""
if ($Screenshot) {
  $dir = Split-Path -Parent $Screenshot
  if ($dir -and -not (Test-Path $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
  $pad = 6
  $w = ($menuRect.R - $menuRect.L) + $pad * 2
  $h = ($menuRect.B - $menuRect.T) + $pad * 2
  $bmp = New-Object System.Drawing.Bitmap $w, $h
  try {
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.CopyFromScreen($menuRect.L - $pad, $menuRect.T - $pad, 0, 0, (New-Object System.Drawing.Size $w, $h))
    $g.Dispose()
    $bmp.Save($Screenshot, [System.Drawing.Imaging.ImageFormat]::Png)
    $screenshotPath = $Screenshot
  } finally {
    $bmp.Dispose()
  }
}

if (-not $Item) {
  Dismiss-Menu $ProcessId
  Emit @{
    ok = $true
    action = "list"
    pid = $ProcessId
    trayHwnd = $tray.ToInt64()
    menuHwnd = $menu.ToInt64()
    menuRect = @($menuRect.L, $menuRect.T, $menuRect.R, $menuRect.B)
    overflowWoke = $wokeOverflow
    items = $items
    screenshot = $screenshotPath
    menuStillOpen = ([TrayQaNative]::FindVisibleMenuPid($pidArg) -ne [IntPtr]::Zero)
  }
}

$target = $items | Where-Object { $_.pos -eq $targetPos } | Select-Object -First 1
if (-not $target) {
  Dismiss-Menu $ProcessId
  Emit @{ ok = $false; error = "menu item not found: $Item"; available = @($items | Where-Object { -not $_.separator } | ForEach-Object { $_.text }); items = $items }
}
if (-not $target.enabled) {
  Dismiss-Menu $ProcessId
  Emit @{ ok = $false; error = "menu item is disabled: $Item"; target = $target; items = $items }
}

$cx = [int][Math]::Round(($targetRect.L + $targetRect.R) / 2)
$cy = [int][Math]::Round(($targetRect.T + $targetRect.B) / 2)
$before = New-Object TrayQaNative+POINT
[void][TrayQaNative]::GetCursorPos([ref]$before)
$sent = [TrayQaNative]::ClickAt($cx, $cy)
Start-Sleep -Milliseconds $WaitMs
$stillOpen = [TrayQaNative]::FindVisibleMenuPid($pidArg) -ne [IntPtr]::Zero
if ($stillOpen) { Dismiss-Menu $ProcessId }

Emit @{
  ok = $true
  action = "click"
  pid = $ProcessId
  trayHwnd = $tray.ToInt64()
  menuHwnd = $menu.ToInt64()
  menuRect = @($menuRect.L, $menuRect.T, $menuRect.R, $menuRect.B)
  overflowWoke = $wokeOverflow
  item = $target.text
  pos = $target.pos
  clicked = @($cx, $cy)
  cursorBefore = @($before.X, $before.Y)
  sendInputCount = $sent
  menuStillOpen = $stillOpen
  items = $items
  screenshot = $screenshotPath
}
