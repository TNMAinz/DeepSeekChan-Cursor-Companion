import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const runDir = resolve(process.argv[2] ?? "artifacts/qa/run7");
const parseLoose = (text) => JSON.parse(String(text).replace(/^\uFEFF/, "").trim());
const launch = parseLoose(readFileSync(join(runDir, "launch.json"), "utf8"));
const port = launch.debugPort;
const diagPath = launch.diagnosticsPath;
const settingsPath = launch.settingsPath;
const pid = launch.pid;
const qaPs1 = resolve("scripts/qa/WinQa.ps1");
const trayPs1 = resolve("scripts/qa/TrayQa.ps1");
const out = (name) => join(runDir, name);
const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));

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
function tray(args) {
  const raw = execFileSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", trayPs1, "-ProcessId", String(pid), ...args], { encoding: "utf8", timeout: 30000 });
  return parseLoose(raw);
}
function trayList(screenshot = "") {
  const args = ["-Item", ""];
  if (screenshot) args.push("-Screenshot", out(screenshot));
  return tray(args);
}
function trayClick(item) {
  return tray(["-Item", item]);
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
      }
    });
  }
  send(method, params = {}, timeoutMs = 20000) {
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
  close() { try { this.ws.close(); } catch { /* ignore */ } }
}

async function connectSettings() {
  const target = await waitFor("settings target", async () => {
    const response = await fetch(`http://127.0.0.1:${port}/json/list`);
    const list = await response.json();
    return list.find((t) => t.type === "page" && t.webSocketDebuggerUrl && `${t.title} ${t.url}`.toLowerCase().includes("deepseekchan cursor"));
  }, 10000);
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    const timer = setTimeout(() => rej(new Error("settings ws open timeout")), 8000);
    ws.addEventListener("open", () => { clearTimeout(timer); res(); });
    ws.addEventListener("error", () => { clearTimeout(timer); rej(new Error("settings ws error")); });
  });
  const client = new Client(ws, "settings");
  await client.send("Runtime.enable");
  return client;
}

let settings = null;
let settingsHwnd = null;
const state = async () => await settings.eval("window.__TAURI_INTERNALS__.invoke('get_companion_state')");
const fileSettings = () => parseLoose(readFileSync(settingsPath, "utf8"));
const overlayWin = () => windows().find((w) => w.title === "DeepSeek-chan Overlay");
const settingsWindow = () => windows().find((w) => w.title.includes("Settings"));
const item = (list, text) => list.items?.find((entry) => entry.text === text);

async function main() {
  mkdirSync(runDir, { recursive: true });
  settings = await connectSettings();

  // Normalize to a live, enabled, unpaused, sound-off starting point.
  if ((await state()).runtime.paused) {
    await settings.eval("window.__TAURI_INTERNALS__.invoke('set_paused', { paused: false })");
    await sleep(300);
  }
  let st = await state();
  if (!st.settings.general.enabled) {
    await settings.eval("window.__TAURI_INTERNALS__.invoke('set_enabled', { enabled: true })");
    await sleep(300);
  }
  const soundInitial = (await state()).settings.sound.enabled;
  if (soundInitial) {
    await settings.eval(`(async()=>{ const s=(await window.__TAURI_INTERNALS__.invoke('get_companion_state')).settings; s.sound.enabled=false; await window.__TAURI_INTERNALS__.invoke('save_settings',{settings:s}); })()`);
    await sleep(300);
  }
  await sleep(400);

  // 1. Real tray context menu through the Windows 11 overflow panel.
  const firstList = trayList("tray-menu.png");
  const expectedItems = ["Open Settings", "Enable Companion", "Pause Companion", "Resume Companion", "Toggle Sounds", "Reload Character", "Exit Application"];
  const listTexts = firstList.items?.filter((entry) => !entry.separator).map((entry) => entry.text) ?? [];
  check(
    "tray icon opens a native context menu with all commands and accurate initial check/disabled state",
    firstList.ok === true &&
      expectedItems.every((text) => listTexts.includes(text)) &&
      item(firstList, "Enable Companion")?.checked === true &&
      item(firstList, "Resume Companion")?.enabled === false &&
      item(firstList, "Pause Companion")?.enabled === true &&
      item(firstList, "Toggle Sounds")?.checked === false &&
      firstList.menuStillOpen === false,
    { menuRect: firstList.menuRect, items: firstList.items?.filter((entry) => !entry.separator), screenshot: firstList.screenshot },
  );
  await sleep(250);

  // 2. Pause then Resume via menu clicks.
  const pauseClick = trayClick("Pause Companion");
  const paused = await waitFor("tray pause state", async () => {
    const current = await state();
    return current.runtime.paused ? current : null;
  }, 3500).catch(() => null);
  const listWhilePaused = trayList();
  check(
    "tray Pause Companion pauses the companion and swaps Resume/Pause availability",
    pauseClick.ok === true && pauseClick.item === "Pause Companion" && paused?.runtime.paused === true &&
      item(listWhilePaused, "Resume Companion")?.enabled === true &&
      item(listWhilePaused, "Pause Companion")?.enabled === false &&
      (await overlayWin())?.visible === true,
    { clicked: pauseClick.clicked, paused: paused?.runtime.paused, overlayVisible: (await overlayWin())?.visible, resumeEnabled: item(listWhilePaused, "Resume Companion")?.enabled, pauseEnabled: item(listWhilePaused, "Pause Companion")?.enabled },
  );
  await sleep(250);

  const resumeClick = trayClick("Resume Companion");
  const resumed = await waitFor("tray resume state", async () => {
    const current = await state();
    return current.runtime.paused === false ? current : null;
  }, 3500).catch(() => null);
  check(
    "tray Resume Companion resumes rendering without hiding the overlay",
    resumeClick.ok === true && resumeClick.item === "Resume Companion" && resumed?.runtime.paused === false && (await overlayWin())?.visible === true,
    { clicked: resumeClick.clicked, paused: resumed?.runtime.paused, overlayVisible: (await overlayWin())?.visible },
  );
  await sleep(250);

  // 3. Toggle Sounds from the tray and back, verifying persistence to disk.
  const soundClickOn = trayClick("Toggle Sounds");
  const soundOn = await waitFor("tray sound on", async () => ((await state()).settings.sound.enabled ? true : null), 3500).catch(() => false);
  const diskOn = fileSettings().sound.enabled;
  const listSoundOn = trayList();
  check(
    "tray Toggle Sounds enables sound effects and persists the change",
    soundClickOn.ok === true && soundOn === true && diskOn === true && item(listSoundOn, "Toggle Sounds")?.checked === true,
    { clicked: soundClickOn.clicked, soundEnabled: soundOn, diskEnabled: diskOn, menuChecked: item(listSoundOn, "Toggle Sounds")?.checked },
  );
  await sleep(250);
  const soundClickOff = trayClick("Toggle Sounds");
  const soundOff = await waitFor("tray sound off", async () => (!(await state()).settings.sound.enabled ? true : null), 3500).catch(() => false);
  check(
    "tray Toggle Sounds mutes sound effects again and persists",
    soundClickOff.ok === true && soundOff === true && fileSettings().sound.enabled === false,
    { clicked: soundClickOff.clicked, diskEnabled: fileSettings().sound.enabled },
  );
  await sleep(250);

  // 4. Enable Companion toggles the desktop overlay off and back on.
  const disableClick = trayClick("Enable Companion");
  const disabled = await waitFor("tray disable", async () => {
    const current = await state();
    return current.settings.general.enabled === false && (await overlayWin())?.visible === false ? current : null;
  }, 4500).catch(() => null);
  const listDisabled = trayList();
  check(
    "tray Enable Companion hides the overlay, persists enabled=false and clears the checkmark",
    disableClick.ok === true && disabled?.settings.general.enabled === false &&
      (await overlayWin())?.visible === false &&
      item(listDisabled, "Enable Companion")?.checked === false &&
      fileSettings().general.enabled === false,
    { clicked: disableClick.clicked, enabled: disabled?.settings.general.enabled, overlayVisible: (await overlayWin())?.visible, menuChecked: item(listDisabled, "Enable Companion")?.checked },
  );
  await sleep(250);
  const enableClick = trayClick("Enable Companion");
  const reenabled = await waitFor("tray enable", async () => {
    const current = await state();
    return current.settings.general.enabled === true && (await overlayWin())?.visible === true ? current : null;
  }, 5000).catch(() => null);
  check(
    "tray Enable Companion restores the overlay and checked menu state",
    enableClick.ok === true && reenabled?.settings.general.enabled === true && (await overlayWin())?.visible === true && fileSettings().general.enabled === true,
    { clicked: enableClick.clicked, enabled: reenabled?.settings.general.enabled, overlayVisible: (await overlayWin())?.visible },
  );
  await sleep(400);

  // 5. Reload Character emits the reload action and the overlay re-reports loaded.
  const reloadMark = Date.now() - 30;
  const reloadClick = trayClick("Reload Character");
  const reloadDiag = await waitFor("tray reload diagnostics", () => {
    const lines = since(reloadMark);
    return lines.some((line) => line.event === "model-loaded" && line.loaded === true) ? lines : null;
  }, 12000).catch(() => since(reloadMark));
  check(
    "tray Reload Character asks the overlay to reload the bundled GLB and it becomes ready again",
    reloadClick.ok === true && reloadDiag.some((line) => line.event === "reload-requested") && reloadDiag.some((line) => line.event === "model-loaded" && line.loaded === true),
    { clicked: reloadClick.clicked, events: reloadDiag.filter((line) => line.event === "reload-requested" || line.event === "model-loaded").map((line) => ({ event: line.event, renderer: line.renderer })) },
  );
  await sleep(500);

  // 6. Open Settings from the tray (settings should be hidden at this point).
  const beforeOpen = settingsWindow();
  const openClick = trayClick("Open Settings");
  let opened = null;
  try {
    opened = await waitFor("tray open settings", () => {
      const win = settingsWindow();
      return win?.visible === true ? win : null;
    }, 4500);
  } catch { opened = settingsWindow(); }
  check(
    "tray Open Settings shows and focuses the hidden Settings window",
    openClick.ok === true && beforeOpen?.visible === false && opened?.visible === true,
    { clicked: openClick.clicked, visibleBefore: beforeOpen?.visible, visibleAfter: opened?.visible, title: opened?.title },
  );
  if (opened) settingsHwnd = opened.hwnd;

  // Close Settings again so the app is left in tray-only mode.
  if (settingsHwnd) {
    qa(["-Action", "postmessage", "-Hwnd", String(settingsHwnd), "-Msg", "16", "-WParam", "0", "-LParam", "0"]);
    await waitFor("settings hidden after close", () => (settingsWindow()?.visible === false ? true : null), 3500).catch(() => null);
  }
  await sleep(250);

  // 7. Exit Application: clean shutdown, diagnostics marker, process exit, tray removed.
  const exitMark = Date.now() - 30;
  const exitClick = trayClick("Exit Application");
  let exited = false;
  try {
    await waitFor("process exit after tray exit", () => {
      try {
        execFileSync("powershell.exe", ["-NoProfile", "-Command", `if (Get-Process -Id ${pid} -ErrorAction SilentlyContinue) { exit 1 } else { exit 0 }`], { stdio: "ignore", timeout: 8000 });
        return true;
      } catch { return false; }
    }, 6000, 250);
    exited = true;
  } catch { exited = false; }
  await sleep(350);
  const exitDiag = since(exitMark);
  check(
    "tray Exit Application triggers clean shutdown, removes the tray and exits the process",
    exitClick.ok === true && exited === true && exitDiag.some((line) => line.event === "app-shutdown"),
    { clicked: exitClick.clicked, exited, savedSettings: fileSettings().sound.enabled, shutdown: exitDiag.filter((line) => line.event === "app-shutdown").map((line) => line.timeUnixMs) },
  );

  check("tray QA produced no uncaught errors in the settings webview", settings.errors.length === 0, { errors: settings.errors });

  const report = {
    startedAt: new Date().toISOString(),
    checks,
    total: checks.length,
    failed: checks.filter((entry) => !entry.pass).length,
    settingsPath,
    exitMark,
  };
  writeFileSync(out("tray-report.json"), JSON.stringify(report, null, 2));
  settings.close();
  console.log(`\nSUMMARY: ${report.total - report.failed}/${report.total} passed`);
  if (report.failed > 0) process.exit(1);
}

main().catch((error) => {
  console.error("TRAY QA ERROR", error);
  try { settings?.close(); } catch { /* ignore */ }
  process.exit(2);
});
