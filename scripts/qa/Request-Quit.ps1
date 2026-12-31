param([Parameter(Mandatory = $true)][int]$ProcessId)
Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class QuitRequest {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder sb, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder sb, int n);
  [DllImport("user32.dll", SetLastError = true)] static extern bool PostThreadMessageW(uint tid, uint msg, IntPtr w, IntPtr l);
  public static string Quit(uint targetPid) {
    uint foundTid = 0;
    IntPtr foundHwnd = IntPtr.Zero;
    var threads = new HashSet<uint>();
    EnumWindows((h, l) => {
      uint p; uint tid = GetWindowThreadProcessId(h, out p);
      if (p != targetPid) return true;
      threads.Add(tid);
      var t = new StringBuilder(256); GetWindowText(h, t, 256);
      if (t.ToString() == "DeepSeek-chan Overlay") { foundTid = tid; foundHwnd = h; }
      return true;
    }, IntPtr.Zero);
    if (foundTid == 0 && threads.Count > 0) { foreach (var t in threads) { foundTid = t; break; } }
    if (foundTid == 0) return "{\"ok\":false,\"error\":\"no windows for process\"}";
    bool ok = PostThreadMessageW(foundTid, 0x0012, IntPtr.Zero, IntPtr.Zero);
    int err = Marshal.GetLastWin32Error();
    return "{\"ok\":" + (ok ? "true" : "false") + ",\"tid\":" + foundTid + ",\"hwnd\":" + foundHwnd.ToInt64() + ",\"threads\":" + threads.Count + ",\"error\":" + err + "}";
  }
}
"@
[QuitRequest]::Quit([uint32]$ProcessId)
