param(
  [Parameter(Mandatory = $true)][ValidateSet("click", "wheel", "hit", "client-origin")] [string]$Action,
  [long]$Hwnd = 0,
  [int]$X = 0,
  [int]$Y = 0,
  [int]$Delta = -120,
  [int]$HoldMs = 30
)

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class SendInputQaNative {
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L; public int T; public int R; public int B; }
  [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public MOUSEINPUT mi; }
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int idx);
  [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint n, INPUT[] inputs, int size);
  [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr hwnd, ref POINT p);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd, out RECT r);
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint flags);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder sb, int n);
  static POINT Normalize(int x, int y) {
    int vx = GetSystemMetrics(76), vy = GetSystemMetrics(77), vw = GetSystemMetrics(78), vh = GetSystemMetrics(79);
    return new POINT { X = (int)Math.Round((x - vx) * 65535.0 / Math.Max(1, vw - 1)), Y = (int)Math.Round((y - vy) * 65535.0 / Math.Max(1, vh - 1)) };
  }
  public static uint Click(int x, int y) {
    POINT p = Normalize(x, y);
    var inputs = new INPUT[3];
    inputs[0].type = 0; inputs[0].mi.dx = p.X; inputs[0].mi.dy = p.Y; inputs[0].mi.dwFlags = 0xC001;
    inputs[1].type = 0; inputs[1].mi.dx = p.X; inputs[1].mi.dy = p.Y; inputs[1].mi.dwFlags = 0xC001 | 0x0002;
    inputs[2].type = 0; inputs[2].mi.dx = p.X; inputs[2].mi.dy = p.Y; inputs[2].mi.dwFlags = 0xC001 | 0x0004;
    return SendInput(3, inputs, Marshal.SizeOf(typeof(INPUT)));
  }
  public static uint Wheel(int x, int y, int delta) {
    POINT p = Normalize(x, y);
    var inputs = new INPUT[2];
    inputs[0].type = 0; inputs[0].mi.dx = p.X; inputs[0].mi.dy = p.Y; inputs[0].mi.dwFlags = 0xC001;
    inputs[1].type = 0; inputs[1].mi.dx = p.X; inputs[1].mi.dy = p.Y; inputs[1].mi.mouseData = unchecked((uint)delta); inputs[1].mi.dwFlags = 0xC001 | 0x0800;
    return SendInput(2, inputs, Marshal.SizeOf(typeof(INPUT)));
  }
  public static string ClientOrigin(IntPtr hwnd) {
    POINT p = new POINT { X = 0, Y = 0 }; ClientToScreen(hwnd, ref p);
    RECT r; GetWindowRect(hwnd, out r);
    return "{\"clientX\":" + p.X + ",\"clientY\":" + p.Y + ",\"window\":[" + r.L + "," + r.T + "," + r.R + "," + r.B + "]}";
  }
  public static string Hit(int x, int y) {
    IntPtr h = WindowFromPoint(new POINT { X = x, Y = y });
    IntPtr root = GetAncestor(h, 2);
    uint pid; GetWindowThreadProcessId(root, out pid);
    var sb = new StringBuilder(128); GetClassName(root, sb, 128);
    return "{\"hwnd\":" + h.ToInt64() + ",\"rootHwnd\":" + root.ToInt64() + ",\"rootPid\":" + pid + ",\"rootClass\":\"" + sb + "\"}";
  }
}
"@

switch ($Action) {
  "click" {
    $n = [SendInputQaNative]::Click($X, $Y)
    [pscustomobject]@{ ok = ($n -eq 3); sendInput = $n; x = $X; y = $Y } | ConvertTo-Json -Compress
  }
  "wheel" {
    $n = [SendInputQaNative]::Wheel($X, $Y, $Delta)
    [pscustomobject]@{ ok = ($n -eq 2); sendInput = $n; x = $X; y = $Y; delta = $Delta } | ConvertTo-Json -Compress
  }
  "hit" {
    Write-Output ([SendInputQaNative]::Hit($X, $Y))
  }
  "client-origin" {
    Write-Output ([SendInputQaNative]::ClientOrigin([IntPtr]$Hwnd))
  }
}
