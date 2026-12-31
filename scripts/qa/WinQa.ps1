param(
  [Parameter(Mandatory = $true)]
  [ValidateSet(
    "windows",
    "screenshot",
    "pixels",
    "analyze",
    "cursor",
    "foreground",
    "move",
    "move-path",
    "click",
    "wheel",
    "drag",
    "shortcut",
    "postmessage",
    "hit-test",
    "diff",
    "show",
    "kill"
  )]
  [string]$Action,

  [int]$ProcessId = 0,
  [string]$Path = "",
  [string]$Path2 = "",
  [long]$Hwnd = 0,
  [int]$Msg = 0,
  [long]$WParam = 0,
  [long]$LParam = 0,
  [int]$X = 0,
  [int]$Y = 0,
  [int]$X1 = 0,
  [int]$Y1 = 0,
  [int]$X2 = 0,
  [int]$Y2 = 0,
  [int]$Width = 0,
  [int]$Height = 0,
  [int]$Steps = 20,
  [int]$StepMs = 16,
  [int]$HoldMs = 40,
  [int]$Notches = 1,
  [string]$Button = "left",
  [string]$Points = "",
  [string]$Expected = "#0e7a60",
  [int]$Threshold = 24,
  [switch]$VirtualScreen
)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms

if (-not ("NativeQa" -as [type])) {
  Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class NativeQa
{
    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [StructLayout(LayoutKind.Sequential)]
    public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }

    [StructLayout(LayoutKind.Sequential)]
    public struct POINT { public int X; public int Y; }

    [StructLayout(LayoutKind.Sequential)]
    public struct CURSORINFO
    {
        public int cbSize;
        public int flags;
        public IntPtr hCursor;
        public POINT ptScreenPos;
    }

    [DllImport("user32.dll")]
    public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern int GetClassName(IntPtr hWnd, StringBuilder text, int count);

    [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")]
    public static extern IntPtr GetWindowLongPtr(IntPtr hWnd, int index);

    [DllImport("user32.dll")]
    public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);

    [DllImport("dwmapi.dll")]
    public static extern int DwmGetWindowAttribute(IntPtr hwnd, int attribute, out int value, int size);

    [DllImport("user32.dll")]
    public static extern bool IsWindowVisible(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll")]
    public static extern bool SetCursorPos(int x, int y);

    [DllImport("user32.dll")]
    public static extern bool GetCursorPos(out POINT point);

    [DllImport("user32.dll")]
    public static extern bool GetCursorInfo(ref CURSORINFO info);

    [DllImport("user32.dll")]
    public static extern void mouse_event(uint flags, uint dx, uint dy, int data, UIntPtr extraInfo);

    [DllImport("user32.dll")]
    public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extraInfo);

    [DllImport("user32.dll")]
    public static extern uint MapVirtualKey(uint code, uint mapType);

    [DllImport("user32.dll", EntryPoint = "PostMessageW")]
    public static extern bool PostMessage(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll", EntryPoint = "SendMessageW")]
    public static extern IntPtr SendMessage(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll")]
    public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);

    [DllImport("user32.dll")]
    public static extern bool SetForegroundWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern IntPtr WindowFromPoint(POINT point);

    [DllImport("user32.dll")]
    public static extern IntPtr ChildWindowFromPointEx(IntPtr hwnd, POINT point, uint flags);

    [DllImport("user32.dll")]
    public static extern IntPtr GetAncestor(IntPtr hwnd, uint flags);

    public static List<IntPtr> TopLevelWindows()
    {
        var list = new List<IntPtr>();
        EnumWindows((h, l) => { list.Add(h); return true; }, IntPtr.Zero);
        return list;
    }

    public static string WindowText(IntPtr hWnd)
    {
        var sb = new StringBuilder(512);
        GetWindowText(hWnd, sb, sb.Capacity);
        return sb.ToString();
    }

    public static string WindowClass(IntPtr hWnd)
    {
        var sb = new StringBuilder(256);
        GetClassName(hWnd, sb, sb.Capacity);
        return sb.ToString();
    }

    public static int Cloaked(IntPtr hWnd)
    {
        int value = 0;
        try { DwmGetWindowAttribute(hWnd, 14, out value, 4); } catch { }
        return value;
    }

    public static void KeyDown(byte vk)
    {
        keybd_event(vk, (byte)MapVirtualKey(vk, 0), 0, UIntPtr.Zero);
    }

    public static void KeyUp(byte vk)
    {
        keybd_event(vk, (byte)MapVirtualKey(vk, 0), 2, UIntPtr.Zero);
    }
}
"@
}

function Get-WindowRecords {
  param([int]$FilterPid = 0)
  $records = @()
  $index = 0
  foreach ($hwnd in [NativeQa]::TopLevelWindows()) {
    $wpid = [uint32]0
    [void][NativeQa]::GetWindowThreadProcessId($hwnd, [ref]$wpid)
    $title = [NativeQa]::WindowText($hwnd)
    if ($FilterPid -gt 0 -and $wpid -ne $FilterPid) { $index++; continue }
    if ($FilterPid -eq 0 -and [string]::IsNullOrEmpty($title)) { $index++; continue }
    $rect = New-Object NativeQa+RECT
    [void][NativeQa]::GetWindowRect($hwnd, [ref]$rect)
    $ex = [int64][NativeQa]::GetWindowLongPtr($hwnd, -20)
    $style = [int64][NativeQa]::GetWindowLongPtr($hwnd, -16)
    $exu = [uint32]($ex -band 0xFFFFFFFFL)
    $records += [pscustomobject]@{
      hwnd = $hwnd.ToInt64()
      pid = [int]$wpid
      zIndex = $index
      title = $title
      className = [NativeQa]::WindowClass($hwnd)
      visible = [NativeQa]::IsWindowVisible($hwnd)
      cloaked = [NativeQa]::Cloaked($hwnd)
      exStyle = ("0x{0:X8}" -f $exu)
      style = ("0x{0:X8}" -f [uint32]($style -band 0xFFFFFFFFL))
      topmost = (($exu -band 0x8) -ne 0)
      layered = (($exu -band 0x80000) -ne 0)
      clickThrough = (($exu -band 0x20) -ne 0)
      toolWindow = (($exu -band 0x80) -ne 0)
      noActivate = (($exu -band 0x08000000) -ne 0)
      appWindow = (($exu -band 0x40000) -ne 0)
      hasCaption = (($style -band 0x00C00000) -eq 0x00C00000)
      x = $rect.Left
      y = $rect.Top
      width = $rect.Right - $rect.Left
      height = $rect.Bottom - $rect.Top
    }
    $index++
  }
  return $records
}

function Parse-Color([string]$Hex) {
  $hexValue = $Hex.TrimStart("#")
  $r = [Convert]::ToInt32($hexValue.Substring(0, 2), 16)
  $g = [Convert]::ToInt32($hexValue.Substring(2, 2), 16)
  $b = [Convert]::ToInt32($hexValue.Substring(4, 2), 16)
  return @($r, $g, $b)
}

switch ($Action) {
  "windows" {
    $records = @(Get-WindowRecords -FilterPid $ProcessId)
    $records | ConvertTo-Json -Depth 4
  }

  "screenshot" {
    if ($VirtualScreen) {
      $vs = [System.Windows.Forms.SystemInformation]::VirtualScreen
      $X = $vs.Left; $Y = $vs.Top; $Width = $vs.Width; $Height = $vs.Height
    }
    if ($Width -le 0 -or $Height -le 0) { throw "Width and Height are required unless -VirtualScreen is used." }
    $bmp = New-Object System.Drawing.Bitmap $Width, $Height
    try {
      $g = [System.Drawing.Graphics]::FromImage($bmp)
      $g.CopyFromScreen($X, $Y, 0, 0, (New-Object System.Drawing.Size $Width, $Height))
      $g.Dispose()
      $bmp.Save($Path, [System.Drawing.Imaging.ImageFormat]::Png)
    } finally {
      $bmp.Dispose()
    }
    [pscustomobject]@{ path = $Path; x = $X; y = $Y; width = $Width; height = $Height } | ConvertTo-Json
  }

  "pixels" {
    $bmp = [System.Drawing.Bitmap]::FromFile((Resolve-Path $Path).Path)
    try {
      $results = @()
      foreach ($pair in ($Points -split ";")) {
        if (-not $pair.Trim()) { continue }
        $parts = $pair -split ","
        $px = [int]$parts[0] - $X
        $py = [int]$parts[1] - $Y
        if ($px -lt 0 -or $py -lt 0 -or $px -ge $bmp.Width -or $py -ge $bmp.Height) {
          $results += [pscustomobject]@{ x = [int]$parts[0]; y = [int]$parts[1]; error = "outside" }
          continue
        }
        $c = $bmp.GetPixel($px, $py)
        $results += [pscustomobject]@{
          x = [int]$parts[0]; y = [int]$parts[1]
          r = $c.R; g = $c.G; b = $c.B; a = $c.A
          hex = ("#{0:x2}{1:x2}{2:x2}" -f $c.R, $c.G, $c.B)
        }
      }
      $results | ConvertTo-Json -Depth 4
    } finally {
      $bmp.Dispose()
    }
  }

  "analyze" {
    $bmp = [System.Drawing.Bitmap]::FromFile((Resolve-Path $Path).Path)
    try {
      $rgb = Parse-Color $Expected
      $rx = $rgb[0]; $gy = $rgb[1]; $bz = $rgb[2]
      $minX = $bmp.Width; $minY = $bmp.Height; $maxX = -1; $maxY = -1
      $different = 0; $total = 0
      $lx0 = [Math]::Max(0, $X1 - $X); $ly0 = [Math]::Max(0, $Y1 - $Y)
      $lx1 = [Math]::Min($bmp.Width - 1, $X2 - $X); $ly1 = [Math]::Min($bmp.Height - 1, $Y2 - $Y)
      for ($py = $ly0; $py -le $ly1; $py += 2) {
        for ($px = $lx0; $px -le $lx1; $px += 2) {
          $c = $bmp.GetPixel($px, $py)
          $total++
          $d = [Math]::Abs([int]$c.R - $rx) + [Math]::Abs([int]$c.G - $gy) + [Math]::Abs([int]$c.B - $bz)
          if ($d -gt $Threshold) {
            $different++
            if ($px -lt $minX) { $minX = $px }
            if ($py -lt $minY) { $minY = $py }
            if ($px -gt $maxX) { $maxX = $px }
            if ($py -gt $maxY) { $maxY = $py }
          }
        }
      }
      [pscustomobject]@{
        path = $Path
        region = @($X1, $Y1, $X2, $Y2)
        expected = $Expected
        sampled = $total
        different = $different
        percentDifferent = if ($total -gt 0) { [Math]::Round(100.0 * $different / $total, 2) } else { 0 }
        diffBounds = if ($maxX -ge 0) { @(($minX + $X), ($minY + $Y), ($maxX + $X), ($maxY + $Y)) } else { @() }
      } | ConvertTo-Json -Depth 4
    } finally {
      $bmp.Dispose()
    }
  }

  "cursor" {
    $info = New-Object NativeQa+CURSORINFO
    $info.cbSize = [System.Runtime.InteropServices.Marshal]::SizeOf([type][NativeQa+CURSORINFO])
    $ok = [NativeQa]::GetCursorInfo([ref]$info)
    $fg = [NativeQa]::GetForegroundWindow()
    [pscustomobject]@{
      ok = $ok
      showing = (($info.flags -band 1) -ne 0)
      suppressed = (($info.flags -band 2) -ne 0)
      hCursor = $info.hCursor.ToInt64()
      x = $info.ptScreenPos.X
      y = $info.ptScreenPos.Y
      foregroundHwnd = $fg.ToInt64()
      foregroundTitle = [NativeQa]::WindowText($fg)
    } | ConvertTo-Json
  }

  "foreground" {
    $fg = [NativeQa]::GetForegroundWindow()
    [pscustomobject]@{ hwnd = $fg.ToInt64(); title = [NativeQa]::WindowText($fg) } | ConvertTo-Json
  }

  "move" {
    $ok = [NativeQa]::SetCursorPos($X, $Y)
    [pscustomobject]@{ ok = $ok; x = $X; y = $Y } | ConvertTo-Json
  }

  "move-path" {
    $count = [Math]::Max(1, $Steps)
    for ($i = 1; $i -le $count; $i++) {
      $t = $i / $count
      $px = [int][Math]::Round($X1 + ($X2 - $X1) * $t)
      $py = [int][Math]::Round($Y1 + ($Y2 - $Y1) * $t)
      [void][NativeQa]::SetCursorPos($px, $py)
      if ($StepMs -gt 0) { Start-Sleep -Milliseconds $StepMs }
    }
    Start-Sleep -Milliseconds 40
    $pt = New-Object NativeQa+POINT
    [void][NativeQa]::GetCursorPos([ref]$pt)
    [pscustomobject]@{ x = $pt.X; y = $pt.Y; steps = $count; stepMs = $StepMs } | ConvertTo-Json
  }

  "click" {
    if ($X -ne 0 -or $Y -ne 0) { [void][NativeQa]::SetCursorPos($X, $Y); Start-Sleep -Milliseconds 35 }
    $down = 0x0002; $up = 0x0004
    if ($Button -eq "right") { $down = 0x0008; $up = 0x0010 }
    elseif ($Button -eq "middle") { $down = 0x0020; $up = 0x0040 }
    [NativeQa]::mouse_event($down, 0, 0, 0, [UIntPtr]::Zero)
    Start-Sleep -Milliseconds $HoldMs
    [NativeQa]::mouse_event($up, 0, 0, 0, [UIntPtr]::Zero)
    [pscustomobject]@{ button = $Button; x = $X; y = $Y; holdMs = $HoldMs } | ConvertTo-Json
  }

  "wheel" {
    if ($X -ne 0 -or $Y -ne 0) { [void][NativeQa]::SetCursorPos($X, $Y); Start-Sleep -Milliseconds 35 }
    [NativeQa]::mouse_event(0x0800, 0, 0, ($Notches * 120), [UIntPtr]::Zero)
    [pscustomobject]@{ notches = $Notches; x = $X; y = $Y } | ConvertTo-Json
  }

  "drag" {
    $down = 0x0002; $up = 0x0004
    if ($Button -eq "right") { $down = 0x0008; $up = 0x0010 }
    elseif ($Button -eq "middle") { $down = 0x0020; $up = 0x0040 }
    [void][NativeQa]::SetCursorPos($X1, $Y1)
    Start-Sleep -Milliseconds 40
    [NativeQa]::mouse_event($down, 0, 0, 0, [UIntPtr]::Zero)
    $count = [Math]::Max(1, $Steps)
    for ($i = 1; $i -le $count; $i++) {
      $t = $i / $count
      $px = [int][Math]::Round($X1 + ($X2 - $X1) * $t)
      $py = [int][Math]::Round($Y1 + ($Y2 - $Y1) * $t)
      [void][NativeQa]::SetCursorPos($px, $py)
      if ($StepMs -gt 0) { Start-Sleep -Milliseconds $StepMs }
    }
    [NativeQa]::mouse_event($up, 0, 0, 0, [UIntPtr]::Zero)
    [pscustomobject]@{ button = $Button; from = @($X1, $Y1); to = @($X2, $Y2); steps = $count; stepMs = $StepMs } | ConvertTo-Json
  }

  "shortcut" {
    # Ctrl + Alt + Shift + D (default global toggle).
    [NativeQa]::KeyDown(0x11); Start-Sleep -Milliseconds 30
    [NativeQa]::KeyDown(0x12); Start-Sleep -Milliseconds 30
    [NativeQa]::KeyDown(0x10); Start-Sleep -Milliseconds 30
    [NativeQa]::KeyDown(0x44); Start-Sleep -Milliseconds 50
    [NativeQa]::KeyUp(0x44); Start-Sleep -Milliseconds 20
    [NativeQa]::KeyUp(0x10); [NativeQa]::KeyUp(0x12); [NativeQa]::KeyUp(0x11)
    [pscustomobject]@{ chord = "Ctrl+Alt+Shift+D"; sent = $true } | ConvertTo-Json
  }

  "postmessage" {
    if ($Hwnd -eq 0) { throw "Hwnd is required." }
    $ok = [NativeQa]::PostMessage([IntPtr]$Hwnd, [uint32]$Msg, [IntPtr]$WParam, [IntPtr]$LParam)
    [pscustomobject]@{ ok = $ok; hwnd = $Hwnd; msg = $Msg; wparam = $WParam; lparam = $LParam } | ConvertTo-Json
  }

  "hit-test" {
    $pt = New-Object NativeQa+POINT
    $pt.X = $X; $pt.Y = $Y
    $h = [NativeQa]::WindowFromPoint($pt)
    $hpid = [uint32]0
    if ($h -ne [IntPtr]::Zero) { [void][NativeQa]::GetWindowThreadProcessId($h, [ref]$hpid) }
    $root = if ($h -ne [IntPtr]::Zero) { [NativeQa]::GetAncestor($h, 2) } else { [IntPtr]::Zero }
    $rootPid = [uint32]0
    if ($root -ne [IntPtr]::Zero) { [void][NativeQa]::GetWindowThreadProcessId($root, [ref]$rootPid) }
    [pscustomobject]@{
      x = $X; y = $Y
      hwnd = $h.ToInt64()
      pid = [int]$hpid
      className = [NativeQa]::WindowClass($h)
      title = [NativeQa]::WindowText($h)
      rootHwnd = $root.ToInt64()
      rootPid = [int]$rootPid
      rootClass = [NativeQa]::WindowClass($root)
      rootTitle = [NativeQa]::WindowText($root)
    } | ConvertTo-Json
  }

  "diff" {
    if (-not $Path2) { throw "Path2 is required for diff." }
    $bmpA = [System.Drawing.Bitmap]::FromFile((Resolve-Path $Path).Path)
    $bmpB = [System.Drawing.Bitmap]::FromFile((Resolve-Path $Path2).Path)
    try {
      if ($bmpA.Width -ne $bmpB.Width -or $bmpA.Height -ne $bmpB.Height) { throw "Screenshots differ in size." }
      $minX = $bmpA.Width; $minY = $bmpA.Height; $maxX = -1; $maxY = -1
      $different = 0; $total = 0
      for ($py = 0; $py -lt $bmpA.Height; $py += 2) {
        for ($px = 0; $px -lt $bmpA.Width; $px += 2) {
          $a = $bmpA.GetPixel($px, $py)
          $b = $bmpB.GetPixel($px, $py)
          $total++
          $d = [Math]::Abs([int]$a.R - [int]$b.R) + [Math]::Abs([int]$a.G - [int]$b.G) + [Math]::Abs([int]$a.B - [int]$b.B)
          if ($d -gt $Threshold) {
            $different++
            if ($px -lt $minX) { $minX = $px }
            if ($py -lt $minY) { $minY = $py }
            if ($px -gt $maxX) { $maxX = $px }
            if ($py -gt $maxY) { $maxY = $py }
          }
        }
      }
      [pscustomobject]@{
        width = $bmpA.Width
        height = $bmpA.Height
        sampled = $total
        different = $different
        percentDifferent = if ($total -gt 0) { [Math]::Round(100.0 * $different / $total, 3) } else { 0 }
        diffBounds = if ($maxX -ge 0) { @(($minX + $X), ($minY + $Y), ($maxX + $X), ($maxY + $Y)) } else { @() }
        threshold = $Threshold
      } | ConvertTo-Json -Depth 4
    } finally {
      $bmpA.Dispose(); $bmpB.Dispose()
    }
  }

  "show" {
    if ($Hwnd -eq 0) { throw "Hwnd is required." }
    $shown = [NativeQa]::ShowWindowAsync([IntPtr]$Hwnd, 5)
    Start-Sleep -Milliseconds 80
    $focused = [NativeQa]::SetForegroundWindow([IntPtr]$Hwnd)
    [pscustomobject]@{ hwnd = $Hwnd; shown = $shown; focused = $focused; visible = [NativeQa]::IsWindowVisible([IntPtr]$Hwnd) } | ConvertTo-Json
  }

  "kill" {
    if ($ProcessId -le 0) { throw "ProcessId is required." }
    Stop-Process -Id $ProcessId -Force -ErrorAction SilentlyContinue
    [pscustomobject]@{ killed = $ProcessId } | ConvertTo-Json
  }
}
