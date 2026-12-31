param(
  [int]$ProcessId = 0
)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -ReferencedAssemblies System.Windows.Forms, System.Drawing -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

public class QaTopForm : Form {
  // WinForms' default window creation strips/reorders the topmost band in this
  // session; requesting WS_EX_TOPMOST in CreateParams keeps the target above
  // ordinary windows while remaining below the topmost overlay.
  protected override CreateParams CreateParams {
    get {
      CreateParams cp = base.CreateParams;
      cp.ExStyle |= 0x00000008;
      return cp;
    }
  }
}

public static class ClickThroughQaNative {
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx, dy; public uint mouseData, dwFlags, time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public MOUSEINPUT mi; }

  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h, uint flags);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassNameW(IntPtr h, System.Text.StringBuilder sb, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr h, System.Text.StringBuilder sb, int n);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int idx);
  [DllImport("user32.dll", SetLastError = true)] public static extern uint SendInput(uint n, INPUT[] inputs, int size);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")] public static extern IntPtr GetWindowLongPtr(IntPtr h, int idx);

  public static string Cls(IntPtr h) {
    var sb = new System.Text.StringBuilder(256);
    GetClassNameW(h, sb, 256);
    return sb.ToString();
  }
  public static string Txt(IntPtr h) {
    var sb = new System.Text.StringBuilder(256);
    GetWindowTextW(h, sb, 256);
    return sb.ToString();
  }

  public static IntPtr FindOverlay(uint pid) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h)) return true;
      if (Txt(h) != "DeepSeek-chan Overlay") return true;
      uint p;
      GetWindowThreadProcessId(h, out p);
      if (pid != 0 && p != pid) return true;
      found = h;
      return false;
    }, IntPtr.Zero);
    return found;
  }

  public static string ZOrder(IntPtr form, IntPtr overlay) {
    var sb = new System.Text.StringBuilder();
    int i = 0;
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h)) return true;
      long ex = GetWindowLongPtr(h, -20).ToInt64();
      bool top = (ex & 0x8) != 0;
      string mark = h == form ? "*FORM*" : (h == overlay ? "*OVERLAY*" : "");
      if (mark != "" || i < 8) {
        sb.Append((sb.Length > 0 ? "|" : "") + i + ":" + (top ? "T" : "n") + ":" + Cls(h) + ":" + Txt(h).Replace("|", "/") + mark);
      }
      i++;
      return true;
    }, IntPtr.Zero);
    return sb.ToString();
  }

  static POINT Normalize(int x, int y) {
    int vx = GetSystemMetrics(76), vy = GetSystemMetrics(77), vw = GetSystemMetrics(78), vh = GetSystemMetrics(79);
    return new POINT {
      X = (int)Math.Round((x - vx) * 65535.0 / Math.Max(1, vw - 1)),
      Y = (int)Math.Round((y - vy) * 65535.0 / Math.Max(1, vh - 1))
    };
  }

  static uint ClickAt(int x, int y) {
    POINT p = Normalize(x, y);
    var inputs = new INPUT[3];
    inputs[0].type = 0; inputs[0].mi.dx = p.X; inputs[0].mi.dy = p.Y; inputs[0].mi.dwFlags = 0xC001;
    inputs[1].type = 0; inputs[1].mi.dx = p.X; inputs[1].mi.dy = p.Y; inputs[1].mi.dwFlags = 0xC001 | 0x0002;
    inputs[2].type = 0; inputs[2].mi.dx = p.X; inputs[2].mi.dy = p.Y; inputs[2].mi.dwFlags = 0xC001 | 0x0004;
    return SendInput(3, inputs, Marshal.SizeOf(typeof(INPUT)));
  }

  static uint WheelAt(int x, int y, int delta) {
    POINT p = Normalize(x, y);
    var inputs = new INPUT[2];
    inputs[0].type = 0; inputs[0].mi.dx = p.X; inputs[0].mi.dy = p.Y; inputs[0].mi.dwFlags = 0xC001;
    inputs[1].type = 0; inputs[1].mi.dx = p.X; inputs[1].mi.dy = p.Y; inputs[1].mi.mouseData = unchecked((uint)delta); inputs[1].mi.dwFlags = 0xC001 | 0x0800;
    return SendInput(2, inputs, Marshal.SizeOf(typeof(INPUT)));
  }

  static void Pump(int ms) {
    var sw = Stopwatch.StartNew();
    while (sw.ElapsedMilliseconds < ms) {
      Application.DoEvents();
      Thread.Sleep(10);
    }
  }

  static string Esc(string s) {
    return (s ?? "").Replace("\\", "\\\\").Replace("\"", "\\\"");
  }

  public static string Run(uint pid) {
    var events = new List<string>();
    var form = new QaTopForm();
    form.Text = "QA Click Target";
    form.StartPosition = FormStartPosition.Manual;
    form.ClientSize = new Size(360, 220);
    form.BackColor = Color.FromArgb(248, 249, 252);
    form.TopMost = true;
    form.ShowInTaskbar = false;
    form.MouseDown += (s, e) => { if (events.Count < 60) events.Add("mousedown:" + e.Button + "@" + e.X + "," + e.Y); };
    form.MouseUp += (s, e) => { if (events.Count < 60) events.Add("mouseup:" + e.Button + "@" + e.X + "," + e.Y); };
    form.MouseWheel += (s, e) => { if (events.Count < 60) events.Add("wheel:" + e.Delta + "@" + e.X + "," + e.Y); };
    var label = new Label();
    label.Text = "Click-through target — real clicks and wheel must land here";
    label.Dock = DockStyle.Top;
    label.Height = 34;
    label.TextAlign = ContentAlignment.MiddleCenter;
    label.BackColor = Color.FromArgb(226, 238, 255);
    label.MouseDown += (s, e) => { if (events.Count < 60) events.Add("mousedown-label:" + e.Button); };
    form.Controls.Add(label);

    IntPtr overlayHwnd = FindOverlay(pid);
    if (overlayHwnd == IntPtr.Zero) {
      form.Dispose();
      return "{\"ok\":false,\"error\":\"visible DeepSeek-chan Overlay window not found\"}";
    }
    RECT or; GetWindowRect(overlayHwnd, out or);
    int vx = GetSystemMetrics(76), vy = GetSystemMetrics(77), vw = GetSystemMetrics(78), vh = GetSystemMetrics(79);
    int vRight = vx + vw, vBottom = vy + vh;
    int width = 360, height = 220;
    // Put the target in the middle of the overlay's monitor, clamped to the virtual desktop.
    int cx = or.L + (or.R - or.L) / 2;
    int cy = or.T + (or.B - or.T) / 2;
    int outerW = width + 16, outerH = height + 39;
    int left = Math.Max(vx + 12, Math.Min(cx - outerW / 2, vRight - outerW - 12));
    int top = Math.Max(vy + 12, Math.Min(cy - outerH / 2, vBottom - outerH - 12));
    form.Location = new Point(left, top);
    form.Show();
    form.Activate();
    // Ensure both windows are in the topmost band with the click-through overlay
    // above the target. Real clicks at the target therefore must traverse the overlay.
    form.TopMost = true;
    SetWindowPos(form.Handle, new IntPtr(-1), 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0010);
    Pump(180);
    SetWindowPos(overlayHwnd, new IntPtr(-1), 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0010);
    Pump(350);

    Point clickClient = new Point(150, 140);
    Point wheelClient = new Point(210, 150);
    Point clickScreen = form.PointToScreen(clickClient);
    Point wheelScreen = form.PointToScreen(wheelClient);
    int cxp = clickScreen.X, cyp = clickScreen.Y;
    int wxp = wheelScreen.X, wyp = wheelScreen.Y;

    SetWindowPos(overlayHwnd, new IntPtr(-1), 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0010);
    Pump(150);
    POINT curBefore; GetCursorPos(out curBefore);
    IntPtr hit = WindowFromPoint(new POINT { X = cxp, Y = cyp });
    IntPtr hitRoot = GetAncestor(hit, 2);
    string hitClass = Cls(hitRoot);
    string hitTitle = Txt(hitRoot);
    long formEx = GetWindowLongPtr(form.Handle, -20).ToInt64();
    long overlayEx = GetWindowLongPtr(overlayHwnd, -20).ToInt64();
    string z = ZOrder(form.Handle, overlayHwnd);

    uint c = ClickAt(cxp, cyp);
    POINT curAfterClick; GetCursorPos(out curAfterClick);
    Pump(420);
    uint w = WheelAt(wxp, wyp, 120);
    POINT curAfterWheel; GetCursorPos(out curAfterWheel);
    Pump(480);

    RECT fr; GetWindowRect(form.Handle, out fr);
    string ev = "";
    for (int i = 0; i < events.Count && i < 60; i++) {
      if (i > 0) ev += ",";
      ev += "\"" + Esc(events[i]) + "\"";
    }
    string result = "{\"ok\":true"
      + ",\"targetHwnd\":" + form.Handle.ToInt64()
      + ",\"targetPid\":" + Process.GetCurrentProcess().Id
      + ",\"overlayHwnd\":" + overlayHwnd.ToInt64()
      + ",\"overlayRect\":[" + or.L + "," + or.T + "," + or.R + "," + or.B + "]"
      + ",\"targetRect\":[" + fr.L + "," + fr.T + "," + fr.R + "," + fr.B + "]"
      + ",\"clickPoint\":[" + cxp + "," + cyp + "]"
      + ",\"wheelPoint\":[" + wxp + "," + wyp + "]"
      + ",\"formTopMost\":" + ((formEx & 0x8) != 0 ? "true" : "false")
      + ",\"overlayTopMost\":" + ((overlayEx & 0x8) != 0 ? "true" : "false")
      + ",\"hitAtClickPoint\":{\"rootHwnd\":" + hitRoot.ToInt64() + ",\"rootClass\":\"" + Esc(hitClass) + "\",\"rootTitle\":\"" + Esc(hitTitle) + "\",\"rootMatchesTarget\":" + (hitRoot == form.Handle ? "true" : "false") + "}"
      + ",\"zorder\":\"" + Esc(z) + "\""
      + ",\"cursorBefore\":[" + curBefore.X + "," + curBefore.Y + "]"
      + ",\"cursorAfterClick\":[" + curAfterClick.X + "," + curAfterClick.Y + "]"
      + ",\"cursorAfterWheel\":[" + curAfterWheel.X + "," + curAfterWheel.Y + "]"
      + ",\"clickSendInputCount\":" + c
      + ",\"wheelSendInputCount\":" + w
      + ",\"events\":[" + ev + "]}";
    try { SetCursorPos(curBefore.X, curBefore.Y); } catch { }
    form.Close();
    form.Dispose();
    return result;
  }
}
"@
[ClickThroughQaNative]::Run([uint32]$ProcessId)
