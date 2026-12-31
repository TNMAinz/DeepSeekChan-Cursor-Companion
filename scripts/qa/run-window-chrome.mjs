import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const runDir = resolve(process.argv[2] ?? "artifacts/qa/window-chrome");
const parseLoose = (text) => JSON.parse(String(text).replace(/^\uFEFF/, "").trim());
const launch = parseLoose(readFileSync(join(runDir, "launch.json"), "utf8"));
const port = launch.debugPort;
const qaPs1 = resolve("scripts/qa/WinQa.ps1");
const out = (name) => join(runDir, name);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const checks = [];
function check(name, pass, evidence) {
  checks.push({ name, pass: Boolean(pass), evidence });
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${evidence === undefined ? "" : ` :: ${JSON.stringify(evidence).slice(0, 800)}`}`);
}

function qa(args) {
  const raw = execFileSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", qaPs1, ...args], {
    encoding: "utf8",
    timeout: 30000,
  });
  return parseLoose(raw);
}

function windows() {
  const parsed = qa(["-Action", "windows", "-ProcessId", String(launch.pid)]);
  return Array.isArray(parsed) ? parsed : [parsed];
}

const settingsWindow = () => windows().find((w) => w.title.includes("Settings"));

async function waitFor(label, fn, timeoutMs = 8000, intervalMs = 120) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    try {
      last = await fn();
      if (last) return last;
    } catch (error) {
      last = String(error);
    }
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
      try {
        message = JSON.parse(String(event.data));
      } catch {
        return;
      }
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
      } else if (
        message.method === "Runtime.consoleAPICalled" &&
        (message.params.type === "error" || message.params.type === "warning")
      ) {
        this.consoleErrors.push({
          type: message.params.type,
          text: message.params.args.map((a) => a.value ?? a.description ?? "").join(" ").slice(0, 500),
        });
      } else if (message.method === "Log.entryAdded" && message.params.entry.level === "error") {
        this.errors.push(`${message.params.entry.source}: ${message.params.entry.text}`.slice(0, 500));
      }
    });
  }
  send(method, params = {}, timeoutMs = 40000) {
    const id = this.nextId++;
    return new Promise((res, rej) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        rej(new Error(`${this.label}: ${method} timeout`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer);
          res(v);
        },
        reject: (e) => {
          clearTimeout(timer);
          rej(e);
        },
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const result = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    });
    if (result.exceptionDetails) {
      throw new Error(`${this.label} eval exception: ${result.exceptionDetails.exception?.description ?? result.exceptionDetails.text}`);
    }
    return result.result?.value;
  }
  close() {
    try {
      this.ws.close();
    } catch {
      // ignore
    }
  }
}

async function connect(pattern, label) {
  const target = await waitFor(
    `target ${label}`,
    async () => {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`);
      const list = await response.json();
      return list.find(
        (t) => t.type === "page" && t.webSocketDebuggerUrl && `${t.title} ${t.url}`.toLowerCase().includes(pattern),
      );
    },
    10000,
  );
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    const timer = setTimeout(() => rej(new Error(`${label}: ws open timeout`)), 8000);
    ws.addEventListener("open", () => {
      clearTimeout(timer);
      res();
    });
    ws.addEventListener("error", () => {
      clearTimeout(timer);
      rej(new Error(`${label}: ws error`));
    });
  });
  const client = new Client(ws, label);
  await client.send("Runtime.enable");
  await client.send("Log.enable");
  return client;
}

function reopenSettingsFromSecondInstance() {
  const env = {
    ...process.env,
    APPDATA: launch.appDataRoot,
    DEEPSEEK_DIAGNOSTICS_PATH: launch.diagnosticsPath,
  };
  if (launch.webViewDataDir) env.WEBVIEW2_USER_DATA_FOLDER = launch.webViewDataDir;
  // A second launch is forwarded to the running instance by the single-instance
  // plugin, which calls the same show_settings() path as the tray menu.
  delete env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS;
  spawnSync(launch.exe, [], { env, timeout: 8000, stdio: "ignore" });
}

let settings = null;

async function main() {
  mkdirSync(runDir, { recursive: true });
  settings = await connect("deepseekchan cursor", "settings");

  if (!settingsWindow()?.visible) {
    reopenSettingsFromSecondInstance();
    await waitFor("settings window visible", () => settingsWindow()?.visible === true, 8000);
  }
  await waitFor("settings app ready", async () => (await settings.eval("document.querySelector('.app-shell')?.getAttribute('data-ready')")) === "true");
  const initiallyMaximized = await settings.eval(
    "window.__TAURI_INTERNALS__.invoke('plugin:window|is_maximized', { label: 'settings' })",
  );
  if (initiallyMaximized) {
    await settings.eval("document.querySelector('#titlebar-maximize').click()");
    await waitFor(
      "initial restore before chrome checks",
      async () =>
        (await settings.eval("window.__TAURI_INTERNALS__.invoke('plugin:window|is_maximized', { label: 'settings' })"))
          ? null
          : true,
    );
  }

  // ---------------- Custom desktop chrome ----------------
  const chrome = await settings.eval(`(async () => {
    const tb = document.querySelector('.titlebar');
    const shell = document.querySelector('.app-shell');
    const icon = document.querySelector('.titlebar-icon');
    const rect = tb?.getBoundingClientRect();
    const shellRect = shell?.getBoundingClientRect();
    return {
      hasTitlebar: Boolean(tb),
      dragRegion: tb?.getAttribute('data-tauri-drag-region'),
      controls: [...document.querySelectorAll('.titlebar-button')].map((b) => ({
        id: b.id,
        label: b.getAttribute('aria-label'),
        title: b.title,
        text: b.textContent.trim(),
      })),
      titlebarName: document.querySelector('.titlebar-name')?.textContent,
      titlebarContext: document.querySelector('.titlebar-context')?.textContent,
      iconLoaded: Boolean(icon && icon.complete && icon.naturalWidth > 0),
      rect: rect && { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
      shellRect: shellRect && { x: shellRect.x, y: shellRect.y, width: shellRect.width, height: shellRect.height },
      inner: [window.innerWidth, window.innerHeight],
      documentHeight: document.documentElement.scrollHeight,
      decorated: await window.__TAURI_INTERNALS__.invoke('plugin:window|is_decorated', { label: 'settings' }),
      visible: await window.__TAURI_INTERNALS__.invoke('plugin:window|is_visible', { label: 'settings' }),
    };
  })()`);
  const controlIds = chrome.controls.map((c) => c.id);
  check(
    "settings window uses custom frameless chrome with its own drag region and app branding",
    chrome.hasTitlebar &&
      chrome.decorated === false &&
      chrome.dragRegion === "deep" &&
      chrome.titlebarName === "DeepSeekChan Cursor" &&
      chrome.titlebarContext === "Settings" &&
      chrome.iconLoaded &&
      chrome.rect?.y === 0 &&
      Math.abs(chrome.rect.width - chrome.inner[0]) < 1 &&
      chrome.rect.height >= 38 &&
      chrome.shellRect?.y === chrome.rect.height &&
      Math.abs(chrome.shellRect.height - (chrome.inner[1] - chrome.rect.height)) < 1 &&
      chrome.documentHeight <= chrome.inner[1] + 1,
    chrome,
  );
  check(
    "title bar exposes minimize, maximize/restore and close buttons with accessible labels",
    JSON.stringify(controlIds) === JSON.stringify(["titlebar-minimize", "titlebar-maximize", "titlebar-close"]) &&
      chrome.controls[0].label === "Minimize window" &&
      chrome.controls[1].label === "Maximize window" &&
      chrome.controls[2].label === "Close window",
    chrome.controls,
  );

  // Native drag: real pointer drag on the title bar strip moves the window.
  const dragStartWin = settingsWindow();
  const dragInfo = await settings.eval(
    "({ sx: window.screenX, sy: window.screenY, dpr: window.devicePixelRatio || 1 })",
  );
  const fromX = Math.round((dragInfo.sx + 420) * dragInfo.dpr);
  const fromY = Math.round((dragInfo.sy + 20) * dragInfo.dpr);
  qa(["-Action", "drag", "-X1", String(fromX), "-Y1", String(fromY), "-X2", String(fromX + 80), "-Y2", String(fromY + 40), "-Steps", "10", "-StepMs", "20"]);
  await sleep(350);
  const dragEndWin = settingsWindow();
  check(
    "native pointer drag on the custom title bar moves the settings window",
    Boolean(dragStartWin) &&
      Boolean(dragEndWin) &&
      Math.abs(dragEndWin.x - dragStartWin.x - 80) <= 6 &&
      Math.abs(dragEndWin.y - dragStartWin.y - 40) <= 6,
    dragStartWin && dragEndWin ? { before: [dragStartWin.x, dragStartWin.y], after: [dragEndWin.x, dragEndWin.y] } : null,
  );

  // Maximize + restore through the custom button (real DOM click -> Tauri window API).
  const beforeMax = await settings.eval(
    "({ sx: window.screenX, sy: window.screenY, ow: window.outerWidth, oh: window.outerHeight })",
  );
  await settings.eval("document.querySelector('#titlebar-maximize').click()");
  const maximized = await waitFor("maximized", async () => {
    const max = await settings.eval("window.__TAURI_INTERNALS__.invoke('plugin:window|is_maximized', { label: 'settings' })");
    return max ? await settings.eval("({ max: true, btn: document.querySelector('#titlebar-maximize')?.getAttribute('data-maximized'), label: document.querySelector('#titlebar-maximize')?.getAttribute('aria-label'), ow: window.outerWidth })") : null;
  });
  check(
    "custom maximize button maximizes the window and switches to the restore icon/label",
    maximized.max === true &&
      maximized.btn === "true" &&
      maximized.label === "Restore window" &&
      maximized.ow > beforeMax.ow,
    { before: beforeMax, maximized },
  );
  await settings.eval("document.querySelector('#titlebar-maximize').click()");
  const restored = await waitFor("restored", async () => {
    const max = await settings.eval("window.__TAURI_INTERNALS__.invoke('plugin:window|is_maximized', { label: 'settings' })");
    return !max ? await settings.eval("({ max: false, btn: document.querySelector('#titlebar-maximize')?.getAttribute('data-maximized'), label: document.querySelector('#titlebar-maximize')?.getAttribute('aria-label'), ow: window.outerWidth, sx: window.screenX })") : null;
  });
  check(
    "custom restore button returns the window to its original size and maximize icon/label",
    restored.max === false &&
      restored.btn === "false" &&
      restored.label === "Maximize window" &&
      restored.ow === beforeMax.ow &&
      restored.sx === beforeMax.sx,
    { before: beforeMax, restored },
  );

  // Double-clicking the drag region toggles maximize through Tauri's drag-region script.
  const doubleClickTitlebar = `(() => { const el = document.querySelector('.titlebar'); const r = el.getBoundingClientRect(); el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, detail: 2, clientX: Math.round(r.width / 2), clientY: 18 })); return true; })()`;
  await settings.eval(doubleClickTitlebar);
  const dblMax = await waitFor("double-click maximize", async () =>
    (await settings.eval("window.__TAURI_INTERNALS__.invoke('plugin:window|is_maximized', { label: 'settings' })")) ? true : null,
  );
  await settings.eval(doubleClickTitlebar);
  const dblRestore = await waitFor("double-click restore", async () =>
    (await settings.eval("window.__TAURI_INTERNALS__.invoke('plugin:window|is_maximized', { label: 'settings' })")) ? null : true,
  );
  check("double-clicking the drag region toggles maximize and restore", dblMax === true && dblRestore === true, { dblMax, dblRestore });

  // ---------------- Preview visibility-aware pausing ----------------
  await settings.eval("document.querySelector('#tab-appearance').click()");
  const previewLoaded = await waitFor(
    "preview canvas ready",
    async () =>
      (await settings.eval(`(() => {
        const c = document.querySelector('.preview-host canvas');
        const loading = Boolean(document.querySelector('.preview-overlay'));
        const err = document.querySelector('.preview-overlay-error small')?.textContent ?? null;
        return c && !loading ? { w: c.width, h: c.height, err } : err ? { err } : null;
      })()`)) ?? null,
    12000,
    150,
  );
  check(
    "appearance preview renders from the downscaled low-cost asset",
    Boolean(previewLoaded.w && previewLoaded.h && !previewLoaded.err) && previewLoaded.w >= 100 && previewLoaded.h >= 100,
    previewLoaded,
  );

  await settings.eval(`(() => {
    if (!window.__qaOrigRaf) {
      window.__qaOrigRaf = window.requestAnimationFrame.bind(window);
      window.__qaRafCount = 0;
      window.requestAnimationFrame = (cb) => window.__qaOrigRaf((ts) => { window.__qaRafCount += 1; cb(ts); });
    }
    return true;
  })()`);
  const rafCount = async () => await settings.eval("window.__qaRafCount ?? 0");
  const previewActive = async () => await settings.eval("document.querySelector('.preview-shell')?.getAttribute('data-preview-active')");
  await waitFor("preview active", async () => (await previewActive()) === "true", 4000);
  const activeBefore = await rafCount();
  await sleep(700);
  const activeAfter = await rafCount();
  check("preview loop runs while the preview is visible", activeAfter - activeBefore > 2, { activeBefore, activeAfter });

  // Scrolling the preview off screen pauses the renderer.
  await settings.eval("document.querySelector('.main').scrollTo({ top: 1600 })");
  await waitFor("preview paused offscreen", async () => (await previewActive()) === "false", 3000);
  await sleep(180);
  const offBefore = await rafCount();
  await sleep(900);
  const offAfter = await rafCount();
  check("scrolling the preview out of view suspends its render loop", offAfter - offBefore === 0, { offBefore, offAfter });
  await settings.eval("document.querySelector('.main').scrollTo({ top: 0 })");
  await waitFor("preview resumed onscreen", async () => (await previewActive()) === "true", 3000);
  await sleep(500);
  check("scrolling the preview back into view resumes rendering", (await rafCount()) > offAfter, { offAfter, resumed: await rafCount() });

  // Closing Settings hides it to the tray and pauses the preview.
  await settings.eval("document.querySelector('#titlebar-close').click()");
  await waitFor("settings hidden", () => settingsWindow()?.visible === false, 5000);
  await waitFor("preview paused hidden", async () => (await previewActive()) === "false", 3000);
  await sleep(250);
  const hiddenBefore = await rafCount();
  await sleep(1000);
  const hiddenAfter = await rafCount();
  const hiddenWindows = windows();
  check(
    "custom close button hides Settings to the tray and suspends the preview renderer",
    hiddenAfter - hiddenBefore === 0 &&
      hiddenWindows.some((w) => w.title.includes("Overlay") && w.visible === true) &&
      (await settings.eval("window.__TAURI_INTERNALS__.invoke('plugin:window|is_visible', { label: 'settings' })")) === false,
    { hiddenBefore, hiddenAfter, settingsVisible: settingsWindow()?.visible, overlayVisible: hiddenWindows.some((w) => w.title.includes("Overlay") && w.visible) },
  );

  reopenSettingsFromSecondInstance();
  await waitFor("settings visible again", () => settingsWindow()?.visible === true, 8000);
  await waitFor("preview resumed after reopen", async () => (await previewActive()) === "true", 4000);
  const reopenBefore = await rafCount();
  await sleep(650);
  const reopenAfter = await rafCount();
  check(
    "reopening Settings from the tray path restores the window and preview rendering",
    reopenAfter - reopenBefore > 2 &&
      (await settings.eval("window.__TAURI_INTERNALS__.invoke('plugin:window|is_visible', { label: 'settings' })")) === true,
    { reopenBefore, reopenAfter },
  );

  // Minimizing via the custom button also suspends the preview; restoring resumes it.
  await settings.eval("document.querySelector('#titlebar-minimize').click()");
  const minimized = await waitFor("minimized", async () => {
    const min = await settings.eval("window.__TAURI_INTERNALS__.invoke('plugin:window|is_minimized', { label: 'settings' })");
    return min ? true : null;
  });
  await waitFor("preview paused minimized", async () => (await previewActive()) === "false", 3000);
  await sleep(250);
  const minBefore = await rafCount();
  await sleep(1000);
  const minAfter = await rafCount();
  check("custom minimize button minimizes the window and suspends the preview renderer", minimized && minAfter - minBefore === 0, { minBefore, minAfter });

  reopenSettingsFromSecondInstance();
  await waitFor("settings restored from minimize", async () => {
    const [min, visible] = await settings.eval(`Promise.all([
      window.__TAURI_INTERNALS__.invoke('plugin:window|is_minimized', { label: 'settings' }),
      window.__TAURI_INTERNALS__.invoke('plugin:window|is_visible', { label: 'settings' })
    ])`);
    return min === false && visible === true;
  }, 8000);
  await waitFor("preview resumed after restore", async () => (await previewActive()) === "true", 4000);
  const restoreBefore = await rafCount();
  await sleep(650);
  const restoreAfter = await rafCount();
  const maxAfter = await settings.eval("window.__TAURI_INTERNALS__.invoke('plugin:window|is_maximized', { label: 'settings' })");
  check(
    "restoring the minimized window resumes the preview renderer",
    restoreAfter - restoreBefore > 2 && maxAfter === false,
    { restoreBefore, restoreAfter, maxAfter },
  );

  const settingErrors = settings.errors.filter((e) => !e.includes("window.show not allowed"));
  check(
    "window chrome scenario produced no uncaught errors or console errors",
    settingErrors.length === 0 && settings.consoleErrors.filter((e) => e.type === "error").length === 0,
    { errors: settingErrors.slice(0, 5), consoleErrors: settings.consoleErrors.slice(0, 8) },
  );
}

const started = Date.now();
try {
  await main();
} catch (error) {
  check("window chrome scenario completed without fatal error", false, String(error?.stack ?? error));
} finally {
  settings?.close();
  const failed = checks.filter((c) => !c.pass);
  writeFileSync(
    out("window-chrome-report.json"),
    JSON.stringify({ startedAt: new Date(started).toISOString(), durationMs: Date.now() - started, total: checks.length, failed: failed.length, checks }, null, 2),
  );
  console.log(`\nSUMMARY: ${checks.length - failed.length}/${checks.length} passed, ${failed.length} failed (${Math.round((Date.now() - started) / 1000)}s)`);
  if (failed.length) {
    console.log("FAILED:", failed.map((f) => f.name).join(" | "));
    process.exitCode = 1;
  }
}
