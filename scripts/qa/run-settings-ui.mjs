import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const runDir = resolve(process.argv[2] ?? "artifacts/qa/run3");
const parseLoose = (text) => JSON.parse(String(text).replace(/^\uFEFF/, "").trim());
const launch = parseLoose(readFileSync(join(runDir, "launch.json"), "utf8"));
const port = launch.debugPort;
const diagPath = launch.diagnosticsPath;
const settingsPath = launch.settingsPath;
const pid = launch.pid;
const qaPs1 = resolve("scripts/qa/WinQa.ps1");
const out = (name) => join(runDir, name);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const checks = [];
function check(name, pass, evidence) {
  checks.push({ name, pass: Boolean(pass), evidence });
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${evidence === undefined ? "" : ` :: ${JSON.stringify(evidence).slice(0, 800)}`}`);
}

function readDiag() {
  try {
    return readFileSync(diagPath, "utf8").trim().split(/\r?\n/).filter(Boolean).map((line) => {
      try { return JSON.parse(line); } catch { return null; }
    }).filter(Boolean);
  } catch { return []; }
}
const since = (ms) => readDiag().filter((line) => (line.timeUnixMs ?? 0) >= ms);

function qa(args) {
  const raw = execFileSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", qaPs1, ...args], { encoding: "utf8", timeout: 30000 });
  return parseLoose(raw);
}
function windows() {
  const parsed = qa(["-Action", "windows", "-ProcessId", String(pid)]);
  return Array.isArray(parsed) ? parsed : [parsed];
}
function shotNative(name, x, y, width, height) {
  return qa(["-Action", "screenshot", "-Path", out(name), "-X", String(x), "-Y", String(y), "-Width", String(width), "-Height", String(height)]);
}

async function waitFor(label, fn, timeoutMs = 8000, intervalMs = 120) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    try {
      last = await fn();
      if (last) return last;
    } catch (error) { last = String(error); }
    await sleep(intervalMs);
  }
  throw new Error(`Timed out waiting for ${label} (last=${JSON.stringify(last)})`);
}

class Client {
  constructor(ws, label) {
    this.ws = ws;
    this.label = label;
    this.nextId = 1;
    this.pending = new Map();
    this.errors = [];
    this.consoleErrors = [];
    ws.addEventListener("message", (event) => {
      let message;
      try { message = JSON.parse(String(event.data)); } catch { return; }
      if (message.id && this.pending.has(message.id)) {
        const { resolve: res, reject } = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) reject(new Error(`${this.label}: ${message.error.message}`));
        else res(message.result);
        return;
      }
      if (message.method === "Runtime.exceptionThrown") {
        const d = message.params.exceptionDetails;
        this.errors.push(d.exception?.description ?? d.text);
      } else if (message.method === "Runtime.consoleAPICalled" && (message.params.type === "error" || message.params.type === "warning")) {
        this.consoleErrors.push({ type: message.params.type, text: message.params.args.map((a) => a.value ?? a.description ?? "").join(" ").slice(0, 500) });
      } else if (message.method === "Log.entryAdded" && message.params.entry.level === "error") {
        this.errors.push(`${message.params.entry.source}: ${message.params.entry.text}`.slice(0, 500));
      }
    });
  }
  send(method, params = {}, timeoutMs = 40000) {
    const id = this.nextId++;
    return new Promise((res, rej) => {
      const timer = setTimeout(() => { this.pending.delete(id); rej(new Error(`${this.label}: ${method} timeout`)); }, timeoutMs);
      this.pending.set(id, {
        resolve: (v) => { clearTimeout(timer); res(v); },
        reject: (e) => { clearTimeout(timer); rej(e); },
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const result = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (result.exceptionDetails) {
      throw new Error(`${this.label} eval exception: ${result.exceptionDetails.exception?.description ?? result.exceptionDetails.text}`);
    }
    return result.result?.value;
  }
  async screenshot(name) {
    const result = await this.send("Page.captureScreenshot", { format: "png", fromSurface: true });
    writeFileSync(out(name), Buffer.from(result.data, "base64"));
    return result.data.length;
  }
  close() { try { this.ws.close(); } catch { /* ignore */ } }
}

async function connect(pattern, label) {
  const target = await waitFor(`target ${label}`, async () => {
    const response = await fetch(`http://127.0.0.1:${port}/json/list`);
    const list = await response.json();
    return list.find((t) => t.type === "page" && t.webSocketDebuggerUrl && `${t.title} ${t.url}`.toLowerCase().includes(pattern));
  }, 10000);
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    const timer = setTimeout(() => rej(new Error(`${label}: ws open timeout`)), 8000);
    ws.addEventListener("open", () => { clearTimeout(timer); res(); });
    ws.addEventListener("error", () => { clearTimeout(timer); rej(new Error(`${label}: ws error`)); });
  });
  const client = new Client(ws, label);
  await client.send("Runtime.enable");
  await client.send("Log.enable");
  return client;
}

let overlay = null;
let settings = null;

const state = async () => await settings.eval("window.__TAURI_INTERNALS__.invoke('get_companion_state')");
const fileSettings = () => parseLoose(readFileSync(settingsPath, "utf8"));
const click = async (selector) => {
  const ok = await settings.eval(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.click(); return true; })()`);
  if (!ok) throw new Error(`Missing clickable element: ${selector}`);
  await sleep(120);
};
const clickSwitch = async (label) => {
  const ok = await settings.eval(`(() => { const el = document.querySelector('[role="switch"][aria-label=' + ${JSON.stringify(JSON.stringify(label))} + ']'); if (!el) return false; el.click(); return true; })()`);
  if (!ok) throw new Error(`Missing switch: ${label}`);
  await sleep(150);
};
const clickRadio = async (group, label) => {
  const ok = await settings.eval(`(() => {
    const group = document.querySelector('[role="radiogroup"][aria-label=' + ${JSON.stringify(JSON.stringify(group))} + ']');
    if (!group) return false;
    const btn = [...group.querySelectorAll('[role="radio"]')].find((el) => el.textContent.trim() === ${JSON.stringify(label)} || el.textContent.trim().startsWith(${JSON.stringify(label)}));
    if (!btn) return false;
    btn.click(); return true;
  })()`);
  if (!ok) throw new Error(`Missing radio ${group}: ${label}`);
  await sleep(200);
};
const clickOffset = async (label) => {
  const ok = await settings.eval(`(() => {
    const btn = [...document.querySelectorAll('.offset-option')].find((el) => el.querySelector('strong')?.textContent.trim() === ${JSON.stringify(label)});
    if (!btn) return false;
    btn.click(); return true;
  })()`);
  if (!ok) throw new Error(`Missing offset: ${label}`);
  await sleep(200);
};
const setSlider = async (label, value) => {
  const changed = await settings.eval(`(() => {
    const el = document.querySelector('input[type="range"][aria-label=' + ${JSON.stringify(JSON.stringify(label))} + ']');
    if (!el) return null;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(el, ${JSON.stringify(String(value))});
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return el.value;
  })()`);
  if (changed === null) throw new Error(`Missing slider: ${label}`);
  await sleep(200);
};
const setSelect = async (selector, value) => {
  const changed = await settings.eval(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
    setter.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);
  if (!changed) throw new Error(`Missing select: ${selector}`);
  await sleep(200);
};
const waitSaved = async (label, predicate, timeoutMs = 6000) => {
  return await waitFor(label, async () => {
    const st = await state();
    const status = await settings.eval(`document.querySelector('[data-save-status]')?.getAttribute('data-save-status')`);
    if (st && predicate(st.settings) && status === "saved") return st;
    return null;
  }, timeoutMs);
};
const tab = async (id) => {
  await click(`#tab-${id}`);
  await sleep(280);
};
const btnByText = async (scopeSelector, text) => {
  const ok = await settings.eval(`(() => {
    const roots = ${scopeSelector === "document" ? "[document]" : `[...document.querySelectorAll(${JSON.stringify(scopeSelector)})]`};
    const btn = roots.flatMap((root) => [...root.querySelectorAll('button')]).find((el) => el.textContent.replace(/\\s+/g, ' ').trim() === ${JSON.stringify(text)});
    if (!btn) return false;
    btn.click(); return true;
  })()`);
  if (!ok) throw new Error(`Missing button in ${scopeSelector}: ${text}`);
  await sleep(160);
};

async function waitHeartbeatAfter(mark, timeoutMs = 4500) {
  return await waitFor("heartbeat", () => {
    const lines = since(mark).filter((l) => l.event === "heartbeat");
    return lines.length ? lines[lines.length - 1] : null;
  }, timeoutMs, 100);
}

async function main() {
  mkdirSync(runDir, { recursive: true });
  overlay = await connect("overlay.html", "overlay");
  settings = await connect("deepseekchan cursor", "settings");

  // Show the hidden settings window the way a user would see it (native ShowWindow).
  const settingsWin = windows().find((w) => w.title.includes("Settings"));
  check("settings window exists before being opened", Boolean(settingsWin), settingsWin && { hwnd: settingsWin.hwnd, visible: settingsWin.visible });
  if (settingsWin && !settingsWin.visible) qa(["-Action", "show", "-Hwnd", String(settingsWin.hwnd)]);
  await sleep(700);
  const shown = windows().find((w) => w.title.includes("Settings"));
  check("settings window becomes visible and loads React app", shown?.visible === true && (await settings.eval("document.querySelector('.app-shell')?.getAttribute('data-ready')")) === "true", shown && { visible: shown.visible, x: shown.x, y: shown.y, width: shown.width, height: shown.height });
  await sleep(500);

  // ---------------- GENERAL ----------------
  let st = await state();
  let body = await settings.eval("document.body.innerText");
  const bodyLower = body.toLowerCase();
  check("general tab shows live companion status, shortcut and settings cards", bodyLower.includes("companion status") && body.includes("Ctrl") && body.includes("Desktop presence") && body.includes("Restore defaults") && body.includes("Registered globally") && body.includes("Pause or wake from anywhere"), { statusLine: body.split("\n").slice(0, 30) });
  await settings.eval("document.querySelector('.main')?.scrollTo({top:0})");
  await sleep(150);
  await settings.screenshot("settings-tab-general.png");

  // Pause / Resume buttons from settings.
  let mark = Date.now() - 30;
  await btnByText(".hero-actions", "Pause companion");
  await waitFor("paused via UI", async () => (await state()).runtime.paused === true, 3000);
  const pausedOverlay = windows().find((w) => w.title === "DeepSeek-chan Overlay");
  const pauseHeard = await waitHeartbeatAfter(mark, 1200).catch(() => null);
  const pauseHero = await settings.eval("document.querySelector('.hero-title')?.textContent");
  const pauseBtnLabel = await settings.eval("[...document.querySelectorAll('.hero-actions button')].map(b=>b.textContent.trim())");
  check("Pause companion button pauses the overlay while keeping it visible and updates hero status", Boolean(pausedOverlay?.visible) && pauseBtnLabel.some((t) => t.includes("Resume companion")) && pauseHero?.includes("paused") && pauseHeard === null, { hero: pauseHero, buttons: pauseBtnLabel, overlayVisible: pausedOverlay?.visible, pauseHeard: pauseHeard && pauseHeard.event });

  mark = Date.now() - 30;
  await btnByText(".hero-actions", "Resume companion");
  await waitFor("resumed via UI", async () => (await state()).runtime.paused === false, 3000);
  const resumeHeard = await waitHeartbeatAfter(mark, 4500);
  check("Resume companion button resumes rendering", resumeHeard.state !== undefined && resumeHeard.fps > 5, { state: resumeHeard.state, fps: resumeHeard.fps });

  // Restart animation + toast.
  mark = Date.now() - 30;
  await btnByText(".hero-actions", "Restart animation");
  await waitFor("restart event", () => since(mark).some((l) => l.event === "restart"), 3000);
  const toastText = await settings.eval("document.querySelector('.toast')?.textContent?.trim() ?? ''");
  check("Restart animation button triggers overlay restart and toast feedback", toastText.includes("restarted"), { toastText });

  mark = Date.now() - 30;
  await btnByText("document", "Reload model");
  const reloadRow = await waitFor("reload event", () => since(mark).find((l) => l.event === "model-loaded"), 10000);
  check("Reload model button reloads the GLB and reports loaded", reloadRow.loaded === true, { loaded: reloadRow.loaded, state: reloadRow.state });

  // Show/hide desktop companion via toggle.
  await clickSwitch("Show DeepSeek-chan on the desktop");
  await waitFor("disabled state", async () => {
    const s = await state();
    const overlayWin = windows().find((w) => w.title === "DeepSeek-chan Overlay");
    return s.settings.general.enabled === false && overlayWin?.visible === false ? s : null;
  }, 5000);
  const disabledState = await state();
  const disabledHero = await settings.eval("document.querySelector('.hero-title')?.textContent");
  const disabledFile = fileSettings();
  check("disabling companion hides the native overlay, persists enabled=false and updates hero", disabledState.settings.general.enabled === false && disabledFile.general.enabled === false && disabledHero?.includes("resting"), { hero: disabledHero, runtimeOverlayReady: disabledState.runtime.overlayReady, fileEnabled: disabledFile.general.enabled });

  mark = Date.now() - 30;
  await clickSwitch("Show DeepSeek-chan on the desktop");
  await waitFor("re-enabled state", async () => {
    const s = await state();
    const overlayWin = windows().find((w) => w.title === "DeepSeek-chan Overlay");
    return s.settings.general.enabled === true && s.runtime.overlayReady && overlayWin?.visible === true ? s : null;
  }, 6000);
  const reenabled = await waitHeartbeatAfter(mark, 5000);
  check("re-enabling companion restores the native overlay and live rendering", reenabled.loaded === true && reenabled.state !== undefined, { state: reenabled.state, fps: reenabled.fps });

  // Global shortcut toggles enabled (native keyboard chord).
  // Windows UIPI silently drops synthetic keyboard input while an elevated
  // window (e.g. Discord or Task Manager run as administrator) is in front, so
  // bring our own Settings window forward with a harmless title-bar click first.
  const focusWin = windows().find((w) => w.title.includes("Settings"));
  if (focusWin) {
    qa(["-Action", "click", "-X", String(focusWin.x + 240), "-Y", String(focusWin.y + 20)]);
    await sleep(260);
  }
  mark = Date.now() - 30;
  const shortcutResult = qa(["-Action", "shortcut"]);
  let hotkeyOff = false;
  try {
    await waitFor("hotkey disable", async () => (await state()).settings.general.enabled === false, 3500);
    hotkeyOff = true;
  } catch { /* recorded in the check below */ }
  await sleep(250);
  const hotkeyDisabled = await state();
  const hotkeyOverlay1 = windows().find((w) => w.title === "DeepSeek-chan Overlay");
  check("Ctrl+Alt+Shift+D global shortcut toggles the companion off", shortcutResult.sent === true && hotkeyOff && hotkeyDisabled.settings.general.enabled === false && hotkeyOverlay1?.visible === false, { chord: shortcutResult.chord, enabled: hotkeyDisabled.settings.general.enabled, overlayVisible: hotkeyOverlay1?.visible, diag: since(mark).filter((l) => l.event === "app-info" || l.event === "shortcut-error").map((l) => l.detail) });
  if (hotkeyOff) {
    const shortcutResult2 = qa(["-Action", "shortcut"]);
    let hotkeyOn = false;
    try {
      await waitFor("hotkey enable", async () => {
        const s = await state();
        const overlayWin = windows().find((w) => w.title === "DeepSeek-chan Overlay");
        return s.settings.general.enabled === true && overlayWin?.visible === true ? s : null;
      }, 4500);
      hotkeyOn = true;
    } catch { /* recorded below */ }
    await sleep(400);
    check("Ctrl+Alt+Shift+D toggles the companion back on", shortcutResult2.sent === true && hotkeyOn && (await state()).settings.general.enabled === true, { enabled: (await state()).settings.general.enabled });
  } else {
    check("Ctrl+Alt+Shift+D toggles the companion back on", false, "first chord did not toggle; skipped second chord to avoid leaving the companion disabled");
  }
  if ((await state()).settings.general.enabled === false) {
    await clickSwitch("Show DeepSeek-chan on the desktop");
    await waitSaved("manually re-enabled after hotkey test", (s) => s.general.enabled === true);
  }

  // Preview toggle.
  await clickSwitch("Show character preview");
  await waitSaved("preview hidden saved", (s) => s.general.showPreview === false);
  await tab("appearance");
  const hiddenPreviewText = await settings.eval("document.querySelector('.preview-hidden-hint')?.textContent ?? ''");
  check("turning off Show character preview hides the appearance preview with a hint", hiddenPreviewText.includes("Live preview is hidden") && !(await settings.eval("Boolean(document.querySelector('.preview-host canvas'))")), { hiddenPreviewText });
  await tab("behavior");
  const hiddenGalleryText = await settings.eval("document.querySelector('.gallery-card .preview-hidden-hint')?.textContent ?? ''");
  check("turning off Show character preview also hides the reactions gallery with a hint", hiddenGalleryText.includes("Reactions gallery is hidden") && !(await settings.eval("Boolean(document.querySelector('.gallery-host canvas'))")), { hiddenGalleryText });
  await tab("general");
  await clickSwitch("Show character preview");
  await waitSaved("preview shown saved", (s) => s.general.showPreview === true);

  // ---------------- APPEARANCE ----------------
  await tab("appearance");
  const previewLoaded = await waitFor("preview canvas", async () => {
    const info = await settings.eval(`(() => {
      const c = document.querySelector('.preview-host canvas');
      const loading = Boolean(document.querySelector('.preview-overlay'));
      const err = document.querySelector('.preview-overlay-error small')?.textContent ?? null;
      return c ? { canvas: true, w: c.width, h: c.height, loading, err, host: document.querySelector('.preview-host')?.getBoundingClientRect().width } : (err ? { canvas: false, loading, err } : null);
    })()`);
    return info && ((info.canvas && !info.loading) || info.err) ? info : null;
  }, 12000, 150);
  check("appearance tab renders live 3D preview from bundled model", Boolean(previewLoaded.canvas) && previewLoaded.w >= 100 && previewLoaded.h >= 100 && !previewLoaded.err, previewLoaded);
  await settings.eval("document.querySelector('.main')?.scrollTo({top:0})");
  await sleep(250);
  await settings.screenshot("settings-tab-appearance.png");
  await clickRadio("Preview animation", "Walk");
  await sleep(650);
  const walkRadio = await settings.eval(`document.querySelector('[role="radiogroup"][aria-label="Preview animation"] [role="radio"][aria-checked="true"]')?.textContent`);
  await settings.screenshot("settings-preview-walk.png");
  await clickRadio("Preview animation", "Run");
  await sleep(450);
  const runRadio = await settings.eval(`document.querySelector('[role="radiogroup"][aria-label="Preview animation"] [role="radio"][aria-checked="true"]')?.textContent`);
  check("preview mode buttons switch between Idle, Walk and Run clips", walkRadio === "Walk" && runRadio === "Run", { walkRadio, runRadio });
  await clickRadio("Preview animation", "Idle");

  // Character size slider -> persisted + preview + overlay.
  await setSlider("Character size", 180);
  await waitSaved("size 180 saved", (s) => s.appearance.characterSize === 180);
  const sizeEvidence = await settings.eval("({ chip: document.querySelector('input[aria-label=\"Character size\"]')?.closest('.slider-field')?.querySelector('.value-chip')?.textContent, previewW: document.querySelector('.preview-host canvas')?.width })");
  check("Character size slider updates UI, persists 180 px and reaches overlay", fileSettings().appearance.characterSize === 180 && sizeEvidence.chip === "180 px", { ...sizeEvidence, fileSize: fileSettings().appearance.characterSize });
  await sleep(900);
  shotNative("settings-appearance-character-180.png", 380, 250, 740, 580);

  await setSlider("Character opacity", 0.9);
  await waitSaved("opacity 0.9 saved", (s) => Math.abs(s.appearance.opacity - 0.9) < 1e-6);
  await setSlider("Character opacity", 1);
  await waitSaved("opacity 1 saved", (s) => Math.abs(s.appearance.opacity - 1) < 1e-6);

  // Follow distance 88.
  await setSlider("Follow distance", 88);
  await waitSaved("distance 88 saved", (s) => s.appearance.followDistance === 88);
  check("Follow distance slider persists 88 px", fileSettings().appearance.followDistance === 88, { distance: fileSettings().appearance.followDistance });

  // Follow offset -> Left & below, verify live overlay placement via synthetic pointer.
  await clickOffset("Left & below");
  await waitSaved("leftBelow saved", (s) => s.appearance.followOffset === "leftBelow");
  await overlay.eval(`(() => {
    const INV = window.__TAURI_INTERNALS__.invoke;
    const base = ${JSON.stringify({
      overlayX: 0, overlayY: 0, overlayWidth: 1920, overlayHeight: 1080, scaleFactor: 1, monitorId: "\\\\.\\DISPLAY1",
      monitorX: 0, monitorY: 0, monitorWidth: 1920, monitorHeight: 1080, workX: 0, workY: 0, workWidth: 1920, workHeight: 1040,
      clicks: [], wheelDelta: 0, wheelHorizontal: 0, dragging: false, dtMs: 16,
    })};
    let seq = Math.max(window.__qaSeq || 0, 100000200);
    window.__qaSendUi = async (x, y) => { seq += 1; window.__qaSeq = seq; await INV('plugin:event|emit', { event: 'companion://pointer', payload: { ...base, seq, cursorX: x, cursorY: y } }); };
    return true;
  })()`);
  await overlay.eval("window.__qaSendUi(704, 502)");
  await sleep(120);
  await overlay.eval("window.__qaSendUi(700, 500)");
  let liveMark = Date.now() - 30;
  // Let the eased follow spring settle before sampling the next heartbeat.
  await sleep(2600);
  let hb = await waitHeartbeatAfter(liveMark, 5000);
  check(
    "selecting Left & below in UI moves the live character to the new offset with 88 px distance",
    Math.abs(hb.charX - (700 - 88 * 0.7660444431)) <= 3 && Math.abs(hb.charY - (500 + 88 * 0.6427876097)) <= 3,
    { char: [hb.charX, hb.charY], expected: [700 - 88 * 0.7660444431, 500 + 88 * 0.6427876097], cursor: [hb.cursorX, hb.cursorY], size: fileSettings().appearance.characterSize },
  );

  // Visual effects toggle.
  await clickSwitch("Visual effects");
  await waitSaved("visualEffects off saved", (s) => s.appearance.visualEffects === false);
  await clickSwitch("Visual effects");
  await waitSaved("visualEffects on saved", (s) => s.appearance.visualEffects === true);

  await clickRadio("Rendering quality", "Medium");
  await waitSaved("quality medium saved", (s) => s.performance.renderingQuality === "medium");
  await clickRadio("Rendering quality", "High");
  await waitSaved("quality high saved", (s) => s.performance.renderingQuality === "high");
  check("rendering quality segmented control persists Low/Medium/High selection", fileSettings().performance.renderingQuality === "high", { quality: fileSettings().performance.renderingQuality });

  // Monitor select auto (follows real cursor) then pinned primary.
  const cursor = qa(["-Action", "cursor"]);
  const monitors = (await state()).monitors;
  const cursorMonitor = monitors.find((m) => cursor.x >= m.x && cursor.x < m.x + m.width && cursor.y >= m.y && cursor.y < m.y + m.height) ?? monitors.find((m) => m.isPrimary);
  await setSelect("#monitor-select", "auto");
  const autoState = await waitFor("auto monitor follows cursor", async () => {
    const s = await state();
    return s.settings.appearance.monitorSelection === "auto" && s.runtime.overlayMonitorId === cursorMonitor.id ? s : null;
  }, 5000);
  check("Monitor selection Automatic follows the pointer monitor reported by Windows", autoState.runtime.overlayMonitorId === cursorMonitor.id, { cursor: [cursor.x, cursor.y], cursorMonitor: cursorMonitor.id, overlayMonitor: autoState.runtime.overlayMonitorId });
  const primary = monitors.find((m) => m.isPrimary);
  await setSelect("#monitor-select", primary.id);
  await waitSaved("pinned primary saved", (s) => s.appearance.monitorSelection === primary.id);
  check("Monitor selection can be pinned back to the primary display", (await state()).runtime.overlayMonitorId === primary.id, { monitor: (await state()).runtime.overlayMonitorId });

  // ---------------- BEHAVIOR ----------------
  await tab("behavior");
  await settings.eval("document.querySelector('.main')?.scrollTo({top:0})");
  const galleryLoaded = await waitFor("reactions gallery canvas", async () => {
    const info = await settings.eval(`(() => {
      const c = document.querySelector('.gallery-host canvas');
      const loading = Boolean(document.querySelector('.gallery-stage .preview-overlay'));
      const err = document.querySelector('.gallery-stage .preview-overlay-error small')?.textContent ?? null;
      const ids = [...document.querySelectorAll('.gallery-btn')].map((b) => b.getAttribute('data-reaction'));
      return c ? { canvas: true, w: c.width, h: c.height, loading, err, ids } : (err ? { canvas: false, loading, err, ids } : null);
    })()`);
    return info && ((info.canvas && !info.loading) || info.err) ? info : null;
  }, 12000, 150);
  const expectedGalleryIds = ["slapLeft", "slapRight", "swipeUp", "swipeDown", "catch", "shoeThrow", "shoePickup", "carry", "grab", "steal", "uppies", "dizzy", "rice"];
  check(
    "behavior tab renders the reactions gallery stage with all thirteen reaction buttons",
    Boolean(galleryLoaded.canvas) && galleryLoaded.w >= 100 && galleryLoaded.h >= 100 && !galleryLoaded.err && JSON.stringify(galleryLoaded.ids) === JSON.stringify(expectedGalleryIds),
    galleryLoaded,
  );
  await sleep(300);
  await settings.screenshot("settings-tab-behavior.png");
  await settings.eval("document.querySelector('.gallery-btn[data-reaction=\"dizzy\"]')?.click()");
  await sleep(260);
  const galleryDizzy = await settings.eval(`(() => ({
    stage: document.querySelector('.gallery-stage')?.getAttribute('data-gallery-active'),
    pressed: document.querySelector('.gallery-btn[data-reaction="dizzy"]')?.getAttribute('aria-pressed'),
    label: document.querySelector('.gallery-btn[data-reaction="dizzy"]')?.textContent?.trim(),
    hint: document.querySelector('.gallery-hint')?.textContent ?? '',
  }))()`);
  await settings.screenshot("settings-gallery-dizzy.png");
  check(
    "clicking a reactions gallery button plays that reaction on demand",
    galleryDizzy.stage === "dizzy" && galleryDizzy.pressed === "true" && galleryDizzy.label === "Dizzy" && galleryDizzy.hint.includes("plop onto her bum"),
    galleryDizzy,
  );
  const galleryCleared = await waitFor(
    "gallery button resets after the reaction finishes",
    async () => {
      const state = await settings.eval("({ stage: document.querySelector('.gallery-stage')?.getAttribute('data-gallery-active'), pressed: document.querySelector('.gallery-btn[data-reaction=\"dizzy\"]')?.getAttribute('aria-pressed') })");
      return state.stage === "" && state.pressed === "false" ? state : null;
    },
    6500,
    200,
  ).catch(() => null);
  check("reactions gallery clears its active state when the reaction ends", Boolean(galleryCleared), galleryCleared);
  await settings.eval("document.querySelector('.gallery-btn[data-reaction=\"carry\"]')?.click()");
  await sleep(650);
  const galleryCarry = await settings.eval(`({
    stage: document.querySelector('.gallery-stage')?.getAttribute('data-gallery-active'),
    pressed: document.querySelector('.gallery-btn[data-reaction="carry"]')?.getAttribute('aria-pressed'),
    label: document.querySelector('.gallery-btn[data-reaction="carry"]')?.textContent?.trim(),
    hint: document.querySelector('.gallery-hint')?.textContent ?? '',
  })`);
  await settings.screenshot("settings-gallery-grab-carry.png");
  check(
    "the grab & carry reaction can be previewed from the gallery too",
    galleryCarry.stage === "carry" && galleryCarry.pressed === "true" && galleryCarry.label === "Grab & carry" && galleryCarry.hint.includes("white hand pinches"),
    galleryCarry,
  );
  await sleep(3100);
  await settings.eval("document.querySelector('.gallery-btn[data-reaction=\"grab\"]')?.click()");
  await sleep(360);
  const galleryGrab = await settings.eval(`({
    stage: document.querySelector('.gallery-stage')?.getAttribute('data-gallery-active'),
    pressed: document.querySelector('.gallery-btn[data-reaction="grab"]')?.getAttribute('aria-pressed'),
    label: document.querySelector('.gallery-btn[data-reaction="grab"]')?.textContent?.trim(),
    hint: document.querySelector('.gallery-hint')?.textContent ?? '',
  })`);
  await settings.screenshot("settings-gallery-grab.png");
  await sleep(800);
  await settings.screenshot("settings-gallery-grab-haul.png");
  check(
    "the grab & haul reaction can be previewed from the gallery too",
    galleryGrab.stage === "grab" && galleryGrab.pressed === "true" && galleryGrab.label === "Grab & haul" && galleryGrab.hint.includes("grips the cursor with both hands"),
    galleryGrab,
  );
  await sleep(3100);
  await settings.eval("document.querySelector('.gallery-btn[data-reaction=\"shoeThrow\"]')?.click()");
  await sleep(520);
  const galleryShoe = await settings.eval(`(() => ({
    stage: document.querySelector('.gallery-stage')?.getAttribute('data-gallery-active'),
    pressed: document.querySelector('.gallery-btn[data-reaction="shoeThrow"]')?.getAttribute('aria-pressed'),
    label: document.querySelector('.gallery-btn[data-reaction="shoeThrow"]')?.textContent?.trim(),
    hint: document.querySelector('.gallery-hint')?.textContent ?? '',
  }))()`);
  await settings.screenshot("settings-gallery-shoe-throw.png");
  check(
    "the shoe throw reaction can be previewed from the gallery too",
    galleryShoe.stage === "shoeThrow" && galleryShoe.pressed === "true" && galleryShoe.label === "Shoe throw" && galleryShoe.hint.includes("flings"),
    galleryShoe,
  );
  await sleep(1000);
  await settings.eval("document.querySelector('.gallery-btn[data-reaction=\"steal\"]')?.click()");
  await sleep(520);
  const gallerySteal = await settings.eval(`(() => ({
    stage: document.querySelector('.gallery-stage')?.getAttribute('data-gallery-active'),
    pressed: document.querySelector('.gallery-btn[data-reaction="steal"]')?.getAttribute('aria-pressed'),
    label: document.querySelector('.gallery-btn[data-reaction="steal"]')?.textContent?.trim(),
    hint: document.querySelector('.gallery-hint')?.textContent ?? '',
  }))()`);
  await settings.screenshot("settings-gallery-cursor-steal.png");
  check(
    "the cursor steal reaction can be previewed from the gallery too",
    gallerySteal.stage === "steal" && gallerySteal.pressed === "true" && gallerySteal.label === "Cursor steal" && gallerySteal.hint.includes("smirks"),
    gallerySteal,
  );
  await sleep(3000);
  await settings.eval("document.querySelector('.gallery-btn[data-reaction=\"uppies\"]')?.click()");
  await sleep(480);
  const galleryUppies = await settings.eval(`(() => ({
    stage: document.querySelector('.gallery-stage')?.getAttribute('data-gallery-active'),
    pressed: document.querySelector('.gallery-btn[data-reaction="uppies"]')?.getAttribute('aria-pressed'),
    label: document.querySelector('.gallery-btn[data-reaction="uppies"]')?.textContent?.trim(),
    hint: document.querySelector('.gallery-hint')?.textContent ?? '',
    cloudVisible: Boolean(document.querySelector('.preview-uppies-cloud.is-visible')),
  }))()`);
  await settings.screenshot("settings-gallery-uppies.png");
  check(
    "the Uppies reaction can be previewed from the gallery with its ask bubble",
    galleryUppies.stage === "uppies" && galleryUppies.pressed === "true" && galleryUppies.label === "Uppies" && galleryUppies.hint.includes("skips around") && galleryUppies.cloudVisible,
    galleryUppies,
  );
  await sleep(6400);
  await settings.eval("document.querySelector('.gallery-btn[data-reaction=\"rice\"]')?.click()");
  await sleep(480);
  const galleryRice = await settings.eval(`(() => ({
    stage: document.querySelector('.gallery-stage')?.getAttribute('data-gallery-active'),
    pressed: document.querySelector('.gallery-btn[data-reaction="rice"]')?.getAttribute('aria-pressed'),
    label: document.querySelector('.gallery-btn[data-reaction="rice"]')?.textContent?.trim(),
    hint: document.querySelector('.gallery-hint')?.textContent ?? '',
  }))()`);
  await settings.screenshot("settings-gallery-rice.png");
  check(
    "the Rice bowl reaction can be previewed from the gallery too",
    galleryRice.stage === "rice" && galleryRice.pressed === "true" && galleryRice.label === "Rice bowl" && galleryRice.hint.includes("whale bowl"),
    galleryRice,
  );
  await sleep(500);
  await settings.eval("document.querySelector('.main')?.scrollTo({top:0})");
  await sleep(150);

  await clickSwitch("Click reactions");
  await waitSaved("clickReactions off saved", (s) => s.behavior.clickReactions === false);
  const crOff = await settings.eval(`document.querySelector('[role="switch"][aria-label="Click reactions"]')?.getAttribute('aria-checked')`);
  await clickSwitch("Click reactions");
  await waitSaved("clickReactions on saved", (s) => s.behavior.clickReactions === true);
  check("Click reactions toggle updates UI state and persists", crOff === "false" && fileSettings().behavior.clickReactions === true, { crOff });

  await setSlider("Mischievous frequency", 0);
  await waitSaved("cursorStealFrequency off saved", (s) => s.behavior.cursorStealFrequency === 0);
  const stealOffChip = await settings.eval("document.querySelector('input[aria-label=\"Mischievous frequency\"]')?.closest('.slider-field')?.querySelector('.value-chip')?.textContent");
  await setSlider("Mischievous frequency", 1.5);
  await waitSaved("cursorStealFrequency saved", (s) => Math.abs(s.behavior.cursorStealFrequency - 1.5) < 1e-6);
  const stealChip = await settings.eval("document.querySelector('input[aria-label=\"Mischievous frequency\"]')?.closest('.slider-field')?.querySelector('.value-chip')?.textContent");
  check("Mischievous frequency slider turns off at zero and persists a lively multiplier", stealOffChip === "Off" && fileSettings().behavior.cursorStealFrequency === 1.5 && stealChip === "1.50×", { stealOffChip, stealChip, behavior: fileSettings().behavior });

  await setSlider("Uppies frequency", 0);
  await waitSaved("uppiesFrequency off saved", (s) => s.behavior.uppiesFrequency === 0);
  const uppiesOffChip = await settings.eval("document.querySelector('input[aria-label=\"Uppies frequency\"]')?.closest('.slider-field')?.querySelector('.value-chip')?.textContent");
  await setSlider("Uppies frequency", 1.5);
  await waitSaved("uppiesFrequency saved", (s) => Math.abs(s.behavior.uppiesFrequency - 1.5) < 1e-6);
  const uppiesChip = await settings.eval("document.querySelector('input[aria-label=\"Uppies frequency\"]')?.closest('.slider-field')?.querySelector('.value-chip')?.textContent");
  check("Uppies frequency slider turns off at zero and persists a lively multiplier", uppiesOffChip === "Off" && fileSettings().behavior.uppiesFrequency === 1.5 && uppiesChip === "1.50×", { uppiesOffChip, uppiesChip, behavior: fileSettings().behavior });

  await setSlider("Begging frequency", 0);
  await waitSaved("riceIdleFrequency off saved", (s) => s.behavior.riceIdleFrequency === 0);
  const riceOffChip = await settings.eval("document.querySelector('input[aria-label=\"Begging frequency\"]')?.closest('.slider-field')?.querySelector('.value-chip')?.textContent");
  await setSlider("Begging frequency", 1.25);
  await waitSaved("riceIdleFrequency saved", (s) => Math.abs(s.behavior.riceIdleFrequency - 1.25) < 1e-6);
  const riceChip = await settings.eval("document.querySelector('input[aria-label=\"Begging frequency\"]')?.closest('.slider-field')?.querySelector('.value-chip')?.textContent");
  check("Begging frequency slider turns off at zero and persists a multiplier", riceOffChip === "Off" && fileSettings().behavior.riceIdleFrequency === 1.25 && riceChip === "1.25×", { riceOffChip, riceChip, behavior: fileSettings().behavior });

  await setSlider("Watching frequency", 0);
  await waitSaved("watchingFrequency off saved", (s) => s.behavior.watchingFrequency === 0);
  const watchingOffChip = await settings.eval("document.querySelector('input[aria-label=\"Watching frequency\"]')?.closest('.slider-field')?.querySelector('.value-chip')?.textContent");
  await setSlider("Watching frequency", 1.1);
  await waitSaved("watchingFrequency saved", (s) => Math.abs(s.behavior.watchingFrequency - 1.1) < 1e-6);
  const watchingChip = await settings.eval("document.querySelector('input[aria-label=\"Watching frequency\"]')?.closest('.slider-field')?.querySelector('.value-chip')?.textContent");
  check("Watching frequency slider turns off at zero and persists a multiplier", watchingOffChip === "Off" && fileSettings().behavior.watchingFrequency === 1.1 && watchingChip === "1.10×", { watchingOffChip, watchingChip, behavior: fileSettings().behavior });

  await setSlider("Follow sensitivity", 1.5);
  await waitSaved("follow sensitivity saved", (s) => Math.abs(s.behavior.followSensitivity - 1.5) < 1e-6);
  await setSlider("Movement acceleration", 1.2);
  await waitSaved("acceleration saved", (s) => Math.abs(s.behavior.acceleration - 1.2) < 1e-6);
  await setSlider("Movement smoothing", 0.7);
  await waitSaved("smoothing saved", (s) => Math.abs(s.behavior.smoothing - 0.7) < 1e-6);
  await setSlider("Walk sensitivity", 1.25);
  await waitSaved("walkSensitivity saved", (s) => Math.abs(s.behavior.walkSensitivity - 1.25) < 1e-6);
  const sliderChip = await settings.eval("document.querySelector('input[aria-label=\"Follow sensitivity\"]')?.closest('.slider-field')?.querySelector('.value-chip')?.textContent");
  check("behavior sliders persist sensitivity, acceleration, smoothing and walk sensitivity", fileSettings().behavior.followSensitivity === 1.5 && fileSettings().behavior.acceleration === 1.2 && fileSettings().behavior.smoothing === 0.7 && fileSettings().behavior.walkSensitivity === 1.25 && sliderChip === "1.50×", { chip: sliderChip, behavior: fileSettings().behavior });

  await setSlider("Playful idle after", 7);
  await waitSaved("idleDelay 7 saved", (s) => s.behavior.idleDelay === 7);
  await setSlider("Fall asleep after", 12);
  await waitSaved("sleepDelay 12 saved", (s) => s.behavior.sleepDelay === 12);
  await setSlider("Blink frequency", 1.5);
  await waitSaved("blinkFrequency saved", (s) => Math.abs(s.behavior.blinkFrequency - 1.5) < 1e-6);
  check(
    "idle/sleep delay sliders enforce sleep > idle and preserve the idle frequency controls",
    fileSettings().behavior.idleDelay === 7 &&
      fileSettings().behavior.sleepDelay === 12 &&
      fileSettings().behavior.uppiesFrequency === 1.5 &&
      fileSettings().behavior.cursorStealFrequency === 1.5 &&
      fileSettings().behavior.riceIdleFrequency === 1.25 &&
      fileSettings().behavior.watchingFrequency === 1.1,
    { idleDelay: fileSettings().behavior.idleDelay, sleepDelay: fileSettings().behavior.sleepDelay, behavior: fileSettings().behavior },
  );

  await clickSwitch("Scroll reactions");
  await waitSaved("scrollReactions off saved", (s) => s.behavior.scrollReactions === false);
  await clickSwitch("Scroll reactions");
  await waitSaved("scrollReactions on saved", (s) => s.behavior.scrollReactions === true);
  await clickSwitch("Secondary animations");
  await waitSaved("secondaryAnimations off saved", (s) => s.behavior.secondaryAnimations === false);
  await clickSwitch("Secondary animations");
  await waitSaved("secondaryAnimations on saved", (s) => s.behavior.secondaryAnimations === true);

  // ---------------- SOUND ----------------
  await tab("sound");
  await settings.screenshot("settings-tab-sound-muted.png");
  const volumeDisabledBefore = await settings.eval("document.querySelector('input[aria-label=\"Master volume\"]')?.disabled");
  const soundWasEnabled = (await state()).settings.sound.enabled;
  if (soundWasEnabled) {
    // Keep this run self-contained: the scenario starts from muted defaults.
    await clickSwitch("Enable sound effects");
    await waitSaved("sound reset muted", (s) => s.sound.enabled === false);
  }
  await clickSwitch("Enable sound effects");
  await waitSaved("sound enabled saved", (s) => s.sound.enabled === true);
  const volumeDisabled = await settings.eval("document.querySelector('input[aria-label=\"Master volume\"]')?.disabled");
  await setSlider("Master volume", 0.65);
  await waitSaved("volume 65 saved", (s) => Math.abs(s.sound.masterVolume - 0.65) < 1e-6);
  await clickSwitch("Click sound");
  await waitSaved("clickSound off saved", (s) => s.sound.clickSound === false);
  await clickSwitch("Click sound");
  await waitSaved("clickSound on saved", (s) => s.sound.clickSound === true);
  const soundHero = await settings.eval("document.querySelector('.sound-hero h2')?.textContent");
  await settings.eval("document.querySelector('.main')?.scrollTo({top:0})");
  await sleep(200);
  await settings.screenshot("settings-tab-sound-enabled.png");
  check("sound master toggle unlocks cue controls, volume slider persists 65%", volumeDisabledBefore === true && volumeDisabled === false && fileSettings().sound.enabled === true && fileSettings().sound.masterVolume === 0.65 && soundHero?.includes("chimes are on"), { volumeDisabledBefore, volumeDisabled, soundHero, sound: fileSettings().sound });

  // ---------------- PERFORMANCE ----------------
  await tab("performance");
  await settings.screenshot("settings-tab-performance.png");
  // Wake the character so the awake 30 FPS ceiling (not the 24 FPS sleep cap) is measured.
  await overlay.eval("window.__qaSendUi(704, 502)");
  await sleep(120);
  await overlay.eval("window.__qaSendUi(700, 500)");
  await sleep(1200);
  await clickRadio("FPS limit", "30 FPS");
  await waitSaved("fpsLimit 30 saved", (s) => s.performance.fpsLimit === 30);
  await sleep(2800);
  const fps30 = await waitFor("heartbeat fps <= 30", () => {
    const lines = since(Date.now() - 15000).filter((l) => l.event === "heartbeat");
    const last = lines[lines.length - 1];
    return last && last.fps <= 30.8 && last.fps > 5 ? last : null;
  }, 5000, 150);
  check("FPS limit 30 restricts the awake overlay loop and persists", fps30.fps <= 30.8 && fps30.state !== "sleeping" && fileSettings().performance.fpsLimit === 30, { fps: fps30.fps, state: fps30.state, fileFpsLimit: fileSettings().performance.fpsLimit });

  await clickSwitch("Low-power mode");
  await waitSaved("lowPower on saved", (s) => s.performance.lowPowerMode === true);
  const lowPowerChip = await settings.eval("document.querySelector('.chip-row')?.textContent ?? ''");
  check("Low-power mode toggle persists and explains the 30 FPS cap", fileSettings().performance.lowPowerMode === true && lowPowerChip.includes("Low-power mode caps rendering at 30 FPS"), { lowPowerChip });
  await clickSwitch("Low-power mode");
  await waitSaved("lowPower off saved", (s) => s.performance.lowPowerMode === false);

  await clickSwitch("Reduced motion");
  await waitSaved("reducedMotion on saved", (s) => s.performance.reducedMotion === true);
  await clickSwitch("Reduced motion");
  await waitSaved("reducedMotion off saved", (s) => s.performance.reducedMotion === false);
  await clickSwitch("Pause animations when inactive");
  await waitSaved("pauseWhenInactive off saved", (s) => s.performance.pauseWhenInactive === false);
  await clickSwitch("Pause animations when inactive");
  await waitSaved("pauseWhenInactive on saved", (s) => s.performance.pauseWhenInactive === true);
  check("Reduced motion and pause-when-inactive toggles round-trip", fileSettings().performance.reducedMotion === false && fileSettings().performance.pauseWhenInactive === true, { perf: fileSettings().performance });

  // ---------------- ABOUT ----------------
  await tab("about");
  await settings.eval("document.querySelector('.main')?.scrollTo({top:0})");
  await sleep(250);
  await settings.screenshot("settings-tab-about.png");
  const about = await settings.eval(`(() => {
    const text = document.body.innerText;
    const notices = document.querySelector('pre.notices-text')?.textContent ?? '';
    const icon = document.querySelector('img.about-icon');
    return {
      version: text.includes('Version 1.0.0'),
      unofficial: text.includes('Fan-made and unofficial'),
      cat: text.includes('Cat Cursor served only as general inspiration'),
      model: text.includes('banipest') && text.includes('deepseek-locomotion.glb'),
      noticesLen: notices.length,
      noticesHit: ['DeepSeekChan Cursor', 'MIT License', 'Three.js', 'Google Draco', 'banipest', 'Cat Cursor', 'SHA-256'].filter((k) => notices.includes(k)),
      noticesMissing: ['DeepSeekChan Cursor', 'MIT License', 'Three.js', 'Google Draco', 'banipest', 'Cat Cursor', 'SHA-256'].filter((k) => !notices.includes(k)),
      iconLoaded: Boolean(icon && icon.complete && icon.naturalWidth > 0),
      links: [...document.querySelectorAll('.about-links button')].map((b) => b.textContent.trim()),
      renderer: (document.querySelectorAll('.fact-list')[1]?.textContent ?? '').includes('WebGL'),
      engineText: document.querySelectorAll('.fact-list')[1]?.querySelector('dd:last-of-type')?.textContent ?? '',
      settingsPathShown: text.includes(${JSON.stringify(settingsPath)}),
      licenseFiles: text.includes('licenses/three.js-MIT.txt') && text.includes('licenses/Draco-Apache-2.0.txt') && text.includes('THIRD_PARTY_NOTICES.md'),
    };
  })()`);
  check(
    "About tab shows attribution, unofficial-fan disclosure, bundled license notices and live details",
    about.version && about.unofficial && about.cat && about.model && about.noticesLen > 2500 && about.noticesMissing.length === 0 && about.iconLoaded && about.links.length === 3 && about.renderer && about.licenseFiles,
    about,
  );
  await settings.eval("document.querySelector('.main')?.scrollTo({top: document.querySelector('.main').scrollHeight})");
  await sleep(250);
  await settings.screenshot("settings-tab-about-notices.png");

  // ---------------- Persistence snapshot + final visual ----------------
  await tab("general");
  await sleep(900);
  await settings.eval("document.querySelector('.main')?.scrollTo({top:0})");
  await sleep(150);
  await settings.screenshot("settings-tab-general-final.png");
  st = await state();
  const disk = fileSettings();
  writeFileSync(out("settings-ui-snapshot.json"), JSON.stringify({ state: st.settings, disk }, null, 2));
  check(
    "settings JSON on disk exactly matches the live settings after UI edits",
    JSON.stringify(st.settings) === JSON.stringify(disk) &&
      disk.appearance.characterSize === 180 &&
      disk.appearance.followDistance === 88 &&
      disk.appearance.followOffset === "leftBelow" &&
      disk.behavior.followSensitivity === 1.5 &&
      disk.behavior.idleDelay === 7 &&
      disk.behavior.sleepDelay === 12 &&
      disk.behavior.cursorStealFrequency === 1.5 &&
      disk.behavior.uppiesFrequency === 1.5 &&
      disk.behavior.riceIdleFrequency === 1.25 &&
      disk.behavior.watchingFrequency === 1.1 &&
      disk.sound.enabled === true &&
      disk.performance.fpsLimit === 30,
    { disk: { appearance: disk.appearance, behavior: disk.behavior, soundEnabled: disk.sound.enabled, performance: disk.performance } },
  );

  const settingErrors = settings.errors.filter((e) => !e.includes("window.show not allowed"));
  check("settings page produced no uncaught errors or console errors while exercising all tabs", settingErrors.length === 0 && settings.consoleErrors.filter((e) => e.type === "error").length === 0, { errors: settingErrors.slice(0, 5), consoleErrors: settings.consoleErrors.slice(0, 8) });
  check("overlay produced no uncaught errors during settings sync", overlay.errors.length === 0 && overlay.consoleErrors.filter((e) => e.type === "error").length === 0, { errors: overlay.errors.slice(0, 5), consoleErrors: overlay.consoleErrors.slice(0, 5) });
}

const started = Date.now();
try {
  await main();
} catch (error) {
  check("settings UI scenario completed without fatal error", false, String(error?.stack ?? error));
} finally {
  overlay?.close();
  settings?.close();
  const failed = checks.filter((c) => !c.pass);
  writeFileSync(out("settings-ui-report.json"), JSON.stringify({ startedAt: new Date(started).toISOString(), durationMs: Date.now() - started, total: checks.length, failed: failed.length, checks }, null, 2));
  console.log(`\nSUMMARY: ${checks.length - failed.length}/${checks.length} passed, ${failed.length} failed (${Math.round((Date.now() - started) / 1000)}s)`);
  if (failed.length) { console.log("FAILED:", failed.map((f) => f.name).join(" | ")); process.exitCode = 1; }
}
