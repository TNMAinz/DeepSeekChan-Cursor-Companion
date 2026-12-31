import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const runDir = resolve(process.argv[2] ?? "artifacts/qa/run3");
const parseLoose = (text) => JSON.parse(String(text).replace(/^\uFEFF/, "").trim());
const launch = parseLoose(readFileSync(join(runDir, "launch.json"), "utf8"));
const port = launch.debugPort;
const diagPath = launch.diagnosticsPath;
const pid = launch.pid;
const qaPs1 = resolve("scripts/qa/WinQa.ps1");
const out = (name) => join(runDir, name);

const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
const checks = [];
function check(name, pass, evidence) {
  checks.push({ name, pass: Boolean(pass), evidence });
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${evidence === undefined ? "" : ` :: ${JSON.stringify(evidence).slice(0, 700)}`}`);
}

function readDiag() {
  try {
    return readFileSync(diagPath, "utf8")
      .trim()
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => {
        try {
          return JSON.parse(line);
        } catch {
          return null;
        }
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

function since(ms) {
  return readDiag().filter((line) => (line.timeUnixMs ?? 0) >= ms);
}

async function waitFor(label, fn, timeoutMs = 6000, intervalMs = 120) {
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

async function listTargets() {
  const response = await fetch(`http://127.0.0.1:${port}/json/list`);
  if (!response.ok) throw new Error(`CDP HTTP ${response.status}`);
  return await response.json();
}

class Client {
  constructor(ws, label) {
    this.ws = ws;
    this.label = label;
    this.nextId = 1;
    this.pending = new Map();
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
        if (message.error) reject(new Error(`${message.error.message} (${message.error.code})`));
        else res(message.result);
      }
    });
  }

  send(method, params = {}, timeoutMs = 40000) {
    const id = this.nextId++;
    return new Promise((resolveSend, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${this.label}: CDP ${method} timeout`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolveSend(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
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
      const detail = result.exceptionDetails.exception?.description ?? result.exceptionDetails.text;
      throw new Error(`${this.label} eval exception: ${detail}`);
    }
    return result.result?.value;
  }

  async screenshotBase64() {
    const result = await this.send("Page.captureScreenshot", { format: "png", fromSurface: true });
    return result.data;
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
  const targets = await waitFor(
    `target ${label}`,
    async () => {
      const list = await listTargets();
      return list.find((t) => t.type === "page" && t.webSocketDebuggerUrl && `${t.title} ${t.url}`.toLowerCase().includes(pattern));
    },
    15000,
  );
  const ws = new WebSocket(targets.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    const timer = setTimeout(() => rej(new Error(`${label}: websocket open timeout`)), 8000);
    ws.addEventListener("open", () => {
      clearTimeout(timer);
      res();
    });
    ws.addEventListener("error", () => {
      clearTimeout(timer);
      rej(new Error(`${label}: websocket error`));
    });
  });
  return new Client(ws, label);
}

function qa(args) {
  const output = execFileSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", qaPs1, ...args], {
    encoding: "utf8",
    timeout: 30000,
  });
  return parseLoose(output);
}

function nativeWindows() {
  const raw = execFileSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", qaPs1, "-Action", "windows", "-ProcessId", String(pid)], {
    encoding: "utf8",
    timeout: 30000,
  });
  const parsed = parseLoose(raw);
  return Array.isArray(parsed) ? parsed : [parsed];
}

function shot(name, x, y, width, height) {
  return qa(["-Action", "screenshot", "-Path", out(name), "-X", String(x), "-Y", String(y), "-Width", String(width), "-Height", String(height)]);
}

let overlay = null;
let settings = null;

async function getState() {
  return await settings.eval("window.__TAURI_INTERNALS__.invoke('get_companion_state')");
}

async function saveSettings(mutatorSource) {
  return await settings.eval(`(async()=>{
    const state = await window.__TAURI_INTERNALS__.invoke('get_companion_state');
    const s = state.settings;
    ${mutatorSource}
    return await window.__TAURI_INTERNALS__.invoke('save_settings', { settings: s });
  })()`);
}

async function waitHeartbeatAfter(mark, timeoutMs = 4500) {
  return await waitFor(
    "heartbeat",
    () => {
      const lines = since(mark).filter((line) => line.event === "heartbeat");
      return lines.length ? lines[lines.length - 1] : null;
    },
    timeoutMs,
    100,
  );
}

async function sendPointer(x, y, extra = {}) {
  await overlay.eval(`window.__qa.send(${x}, ${y}, ${JSON.stringify(extra)})`);
}

async function main() {
  mkdirSync(runDir, { recursive: true });
  overlay = await connect("overlay.html", "overlay");
  settings = await connect("deepseekchan cursor", "settings");

  const initialState = await getState();
  check("model loads from local files and runtime is healthy", initialState.runtime.modelStatus === "ready" && initialState.runtime.overlayReady && !initialState.runtime.inputError, {
    runtime: initialState.runtime,
    version: initialState.version,
    monitors: initialState.monitors,
  });
  check("global shortcut registered", initialState.runtime.hotkeyRegistered === true, {
    hotkeyRegistered: initialState.runtime.hotkeyRegistered,
    hotkeyError: initialState.runtime.hotkeyError,
  });

  const primary = initialState.monitors.find((m) => m.isPrimary);
  const secondary = initialState.monitors.find((m) => !m.isPrimary);
  if (!primary) throw new Error("No primary monitor reported");

  const deterministicSettings = `
    s.general.enabled = true;
    s.general.launchMinimized = true;
    s.general.showPreview = true;
    s.appearance.characterSize = 132;
    s.appearance.opacity = 1;
    s.appearance.followOffset = 'rightBelow';
    s.appearance.followDistance = 64;
    s.appearance.visualEffects = true;
    s.behavior.followSensitivity = 1;
    s.behavior.acceleration = 1;
    s.behavior.smoothing = 0.55;
    s.behavior.walkSensitivity = 1;
    s.behavior.runSensitivity = 1;
    s.behavior.idleDelay = 5;
    s.behavior.sleepDelay = 15;
    s.behavior.uppiesFrequency = 1;
    s.behavior.cursorStealFrequency = 1;
    s.behavior.riceIdleFrequency = 1;
    s.behavior.watchingFrequency = 1;
    s.behavior.clickReactions = true;
    s.behavior.scrollReactions = true;
    s.behavior.blinkFrequency = 1;
    s.behavior.secondaryAnimations = true;
    s.sound.enabled = false;
    s.performance.fpsLimit = 60;
    s.performance.renderingQuality = 'high';
    s.performance.reducedMotion = false;
    s.performance.lowPowerMode = false;
    s.performance.pauseWhenInactive = true;
  `;
  await saveSettings(`s.appearance.monitorSelection = ${JSON.stringify(primary.id)};\n${deterministicSettings}`);

  await waitFor(
    "overlay monitor primary",
    async () => {
      const st = await getState();
      return st.runtime.overlayMonitorId === primary.id ? st : null;
    },
    5000,
  );
  await sleep(350);

  let windows = nativeWindows();
  let overlayWindow = windows.find((w) => w.title === "DeepSeek-chan Overlay");
  check(
    "overlay is visible, topmost, layered, click-through, tool window, no-activate and matches primary monitor pixels",
    overlayWindow &&
      overlayWindow.visible &&
      overlayWindow.topmost &&
      overlayWindow.layered &&
      overlayWindow.clickThrough &&
      overlayWindow.toolWindow &&
      overlayWindow.noActivate &&
      !overlayWindow.appWindow &&
      overlayWindow.x === primary.x &&
      overlayWindow.y === primary.y &&
      overlayWindow.width === primary.width &&
      overlayWindow.height === primary.height,
    overlayWindow,
  );

  const settingWindow = windows.find((w) => w.title.includes("Settings"));
  check("settings window exists and starts hidden when launch-minimized is on", settingWindow && settingWindow.visible === false, settingWindow && { visible: settingWindow.visible, title: settingWindow.title });

  // Hit-testing must never resolve to the visible full-monitor overlay.
  if (overlayWindow) {
    const hitPoints = [
      [60, 60],
      [Math.round(primary.x + primary.width * 0.39), Math.round(primary.y + primary.height * 0.5)],
      [Math.round(primary.x + primary.width * 0.62), Math.round(primary.y + primary.height * 0.74)],
      [primary.x + primary.width - 20, primary.y + primary.height - 20],
    ];
    const hitResults = hitPoints.map(([x, y]) => {
      const result = qa(["-Action", "hit-test", "-X", String(x), "-Y", String(y)]);
      return { point: [x, y], hitsOverlay: result.hwnd === overlayWindow.hwnd || result.rootHwnd === overlayWindow.hwnd, rootClass: result.rootClass, rootPid: result.rootPid };
    });
    check("WindowFromPoint passes through the overlay at every sampled desktop point", hitResults.every((r) => !r.hitsOverlay), hitResults);
  }

  // Live monitor selection switch (fixed display -> another display -> back).
  if (secondary) {
    await saveSettings(`s.appearance.monitorSelection = ${JSON.stringify(secondary.id)};`);
    await waitFor("overlay monitor secondary", async () => (await getState()).runtime.overlayMonitorId === secondary.id, 5000);
    await sleep(350);
    const secondaryWindow = nativeWindows().find((w) => w.title === "DeepSeek-chan Overlay");
    check(
      "fixed monitor selection moves overlay to secondary monitor (negative coords)",
      secondaryWindow && secondaryWindow.x === secondary.x && secondaryWindow.y === secondary.y && secondaryWindow.width === secondary.width && secondaryWindow.height === secondary.height,
      secondaryWindow && { x: secondaryWindow.x, y: secondaryWindow.y, width: secondaryWindow.width, height: secondaryWindow.height },
    );
    await saveSettings(`s.appearance.monitorSelection = ${JSON.stringify(primary.id)};`);
    await waitFor("overlay monitor primary again", async () => (await getState()).runtime.overlayMonitorId === primary.id, 5000);
    await sleep(350);
    overlayWindow = nativeWindows().find((w) => w.title === "DeepSeek-chan Overlay");
    check(
      "monitor selection returns overlay to primary monitor",
      overlayWindow && overlayWindow.x === primary.x && overlayWindow.y === primary.y && overlayWindow.width === primary.width && overlayWindow.height === primary.height,
      overlayWindow && { x: overlayWindow.x, y: overlayWindow.y, width: overlayWindow.width, height: overlayWindow.height },
    );
  }

  const basePayload = {
    overlayX: primary.x,
    overlayY: primary.y,
    overlayWidth: primary.width,
    overlayHeight: primary.height,
    scaleFactor: primary.scaleFactor,
    monitorId: primary.id,
    monitorX: primary.x,
    monitorY: primary.y,
    monitorWidth: primary.width,
    monitorHeight: primary.height,
    workX: primary.workX,
    workY: primary.workY,
    workWidth: primary.workWidth,
    workHeight: primary.workHeight,
    clicks: [],
    wheelDelta: 0,
    wheelHorizontal: 0,
    dragging: false,
    dtMs: 16,
  };

  await overlay.eval(`(() => {
    const INV = window.__TAURI_INTERNALS__.invoke;
    const base = ${JSON.stringify(basePayload)};
    let seq = Math.max(window.__qaSeq || 0, 100000000);
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    window.__qa = {
      get seq() { return seq; },
      send: async (x, y, extra = {}) => {
        seq += 1;
        window.__qaSeq = seq;
        await INV('plugin:event|emit', { event: 'companion://pointer', payload: { ...base, seq, cursorX: x, cursorY: y, ...extra } });
      },
      wait,
      glide: async (x1, y1, x2, y2, steps, stepMs, extra = {}) => {
        for (let i = 1; i <= steps; i += 1) {
          const t = i / steps;
          await window.__qa.send(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, extra);
          await wait(stepMs);
        }
      },
    };
    return true;
  })()`);

  // Wake + settle at a known anchor: cursor (700, 500) -> character (749, 541).
  await overlay.eval("window.__qa.send(710, 510)");
  await sleep(120);
  const settleMark = Date.now() - 30;
  await overlay.eval("window.__qa.glide(710, 510, 700, 500, 6, 30)");
  await sleep(1300);
  // Wait for a heartbeat that was actually taken after the spring settled;
  // the first heartbeat after the mark can still be mid-flight if the 2 s
  // heartbeat timer happened to be due during the glide.
  let hb = await waitFor(
    "settled below-right heartbeat",
    () => {
      const lines = since(settleMark).filter((line) => line.event === "heartbeat");
      return (
        lines
          .reverse()
          .find(
            (line) =>
              Math.abs(line.charX - 749) <= 2 &&
              Math.abs(line.charY - 541) <= 2 &&
              (line.state === "idle" || line.state === "sleeping"),
          ) ?? null
      );
    },
    8000,
    150,
  ).catch(() => {
    const lines = since(settleMark).filter((line) => line.event === "heartbeat");
    return lines[lines.length - 1] ?? { cursorX: null, cursorY: null, charX: null, charY: null, state: "none", fps: 0, overlayMonitorId: null, loaded: false };
  });
  check(
    "character follows pointer to default below-right offset (~64 px) and settles idle",
    Math.abs(hb.charX - 749) <= 2 && Math.abs(hb.charY - 541) <= 2 && (hb.state === "idle" || hb.state === "sleeping") && hb.loaded === true,
    { cursor: [hb.cursorX, hb.cursorY], char: [hb.charX, hb.charY], state: hb.state, fps: hb.fps, monitor: hb.overlayMonitorId },
  );
  shot("scenario-awake.png", 430, 280, 640, 500);

  // Ensure awake and idle before gaze probes.
  await sendPointer(712, 512);
  await sleep(250);
  await overlay.eval("window.__qa.glide(712, 512, 700, 500, 5, 30)");
  await sleep(1600);

  const probe = async (label, x, y) => {
    await overlay.eval(`window.__qa.send(${x}, ${y})`);
    await sleep(70);
    await overlay.eval(`window.__qa.send(${x}, ${y})`);
    await sleep(1850);
    const mark = Date.now() - 30;
    const heartbeat = await waitHeartbeatAfter(mark, 4000);
    return { label, heartbeat };
  };

  const gazeRight = await probe("right edge", primary.x + primary.width - 5, primary.y + Math.round(primary.height / 2));
  const gazeLeft = await probe("left edge", primary.x + 5, primary.y + Math.round(primary.height / 2));
  const gazeUp = await probe("top edge", primary.x + Math.round(primary.width / 2), primary.y + 5);
  const gazeDown = await probe("bottom edge", primary.x + Math.round(primary.width / 2), primary.y + primary.height - 5);
  check(
    "gaze/head tracking looks toward pointer from all sides with natural limits",
    gazeRight.heartbeat.gazeX > 0.12 &&
      gazeLeft.heartbeat.gazeX < -0.12 &&
      gazeUp.heartbeat.gazeY < -0.12 &&
      gazeDown.heartbeat.gazeY > 0.12 &&
      gazeRight.heartbeat.headYaw > 0.02 &&
      gazeLeft.heartbeat.headYaw < -0.02 &&
      gazeUp.heartbeat.headPitch < -0.01 &&
      gazeDown.heartbeat.headPitch > 0.01 &&
      Math.abs(gazeRight.heartbeat.yaw) < 0.6 &&
      Math.abs(gazeLeft.heartbeat.yaw) < 0.6,
    {
      right: { gazeX: gazeRight.heartbeat.gazeX, gazeY: gazeRight.heartbeat.gazeY, headYaw: gazeRight.heartbeat.headYaw, headPitch: gazeRight.heartbeat.headPitch, yaw: gazeRight.heartbeat.yaw, char: [gazeRight.heartbeat.charX, gazeRight.heartbeat.charY] },
      left: { gazeX: gazeLeft.heartbeat.gazeX, headYaw: gazeLeft.heartbeat.headYaw, yaw: gazeLeft.heartbeat.yaw, char: [gazeLeft.heartbeat.charX, gazeLeft.heartbeat.charY] },
      up: { gazeY: gazeUp.heartbeat.gazeY, headPitch: gazeUp.heartbeat.headPitch, char: [gazeUp.heartbeat.charX, gazeUp.heartbeat.charY] },
      down: { gazeY: gazeDown.heartbeat.gazeY, headPitch: gazeDown.heartbeat.headPitch, char: [gazeDown.heartbeat.charX, gazeDown.heartbeat.charY] },
    },
  );

  // Walk: 100 px/s for ~3 s.
  await overlay.eval("window.__qa.send(960, 540)");
  await sleep(1500);
  let mark = Date.now() - 30;
  await overlay.eval("window.__qa.glide(960, 540, 660, 540, 60, 50)");
  await sleep(120);
  let during = since(mark);
  let walkStates = during.filter((line) => line.event === "state" && line.state === "walking");
  let runStates = during.filter((line) => line.event === "state" && line.state === "running");
  check(
    "slow pointer movement plays Walk state (no Run) with measurable stride speed",
    walkStates.length > 0 && runStates.length === 0 && walkStates.some((line) => line.locomotion === "walk" && line.pointerSpeedDps > 40 && line.pointerSpeedDps < 520 && line.charSpeedDps > 10),
    {
      walkingEvents: walkStates.slice(0, 4).map((line) => ({ state: line.state, pointerSpeedDps: line.pointerSpeedDps, charSpeedDps: line.charSpeedDps, movingBlend: line.movingBlend, runningBlend: line.runningBlend })),
      runningEvents: runStates.length,
    },
  );
  shot("scenario-walking.png", 600, 260, 700, 520);
  await sleep(1300);

  // Run: fast flick across 740 px in ~0.5 s.
  await overlay.eval("window.__qa.send(660, 540)");
  await sleep(300);
  mark = Date.now() - 30;
  await overlay.eval("window.__qa.glide(660, 540, 1400, 540, 32, 16)");
  await sleep(80);
  during = since(mark);
  let runRows = during.filter((line) => line.state === "running");
  let runHeartbeat = during.filter((line) => line.event === "heartbeat");
  const runEvidence = runRows.find((line) => line.state === "running" && line.runningBlend > 0.55 && line.pointerSpeedDps > 500) ?? runHeartbeat.find((line) => line.state === "running" || line.runningBlend > 0.55);
  check(
    "fast pointer flick transitions to Run with high running blend and speed",
    Boolean(runEvidence) && runEvidence.locomotion === "run" && runEvidence.runningBlend > 0.55 && runEvidence.pointerSpeedDps > 500,
    {
      event: runEvidence && { event: runEvidence.event, state: runEvidence.state, locomotion: runEvidence.locomotion, pointerSpeedDps: runEvidence.pointerSpeedDps, charSpeedDps: runEvidence.charSpeedDps, runningBlend: runEvidence.runningBlend },
      states: [...new Set(during.map((line) => line.state))],
    },
  );
  shot("scenario-running.png", 1120, 280, 720, 520);
  await sleep(1400);
  await overlay.eval("window.__qa.send(1400, 540)");
  await sleep(1300);

  // ---- Reactions: targeted slaps, catch, swipe tiers, drag carry, dizzy ----
  await sendPointer(1400, 540);
  await sleep(1100);

  mark = Date.now() - 30;
  await sendPointer(1400, 540, { clicks: ["left"] });
  await sleep(420);
  during = since(mark);
  let leftReaction = during.find((line) => line.event === "reaction" && line.detail === "slapLeft");
  check(
    "left click plays the left-hand slap reaction at the clicked point",
    Boolean(leftReaction) &&
      leftReaction.expression === "pout" &&
      leftReaction.state === "reacting" &&
      leftReaction.reaction === "slapLeft" &&
      leftReaction.reactionHand === "left" &&
      leftReaction.reactionTargetX === 1400 &&
      leftReaction.reactionTargetY === 540 &&
      leftReaction.clickCount >= 1,
    leftReaction && { expression: leftReaction.expression, state: leftReaction.state, reaction: leftReaction.reaction, hand: leftReaction.reactionHand, target: [leftReaction.reactionTargetX, leftReaction.reactionTargetY], clickCount: leftReaction.clickCount },
  );
  shot("scenario-slap-left.png", 1250, 360, 420, 400);
  await sleep(1300);

  mark = Date.now() - 30;
  await sendPointer(1400, 540, { clicks: ["right"] });
  await sleep(420);
  during = since(mark);
  let rightReaction = during.find((line) => line.event === "reaction" && line.detail === "slapRight");
  check(
    "right click plays the right-hand slap reaction at the clicked point",
    Boolean(rightReaction) &&
      rightReaction.expression === "pout" &&
      rightReaction.state === "reacting" &&
      rightReaction.reaction === "slapRight" &&
      rightReaction.reactionHand === "right" &&
      rightReaction.reactionTargetX === 1400 &&
      rightReaction.reactionTargetY === 540,
    rightReaction && { reaction: rightReaction.reaction, hand: rightReaction.reactionHand, expression: rightReaction.expression, state: rightReaction.state, target: [rightReaction.reactionTargetX, rightReaction.reactionTargetY] },
  );
  shot("scenario-slap-right.png", 1250, 360, 420, 400);
  await sleep(1400);

  mark = Date.now() - 30;
  await sendPointer(1400, 540, { clicks: ["middle"] });
  await sleep(420);
  during = since(mark);
  let catchReaction = during.find((line) => line.event === "reaction" && line.detail === "catch");
  check(
    "middle click plays the two-hand catch reaction at the clicked point",
    Boolean(catchReaction) &&
      catchReaction.expression === "shock" &&
      catchReaction.state === "reacting" &&
      catchReaction.reaction === "catch" &&
      catchReaction.reactionHand === "both" &&
      catchReaction.reactionTargetX === 1400 &&
      catchReaction.reactionTargetY === 540,
    catchReaction && { reaction: catchReaction.reaction, hand: catchReaction.reactionHand, expression: catchReaction.expression, state: catchReaction.state, target: [catchReaction.reactionTargetX, catchReaction.reactionTargetY] },
  );
  shot("scenario-catch.png", 1250, 340, 420, 420);
  await sleep(1400);

  // Scroll tiers: one tick = slight swipe, two ticks in the burst window = big
  // swipe, four ticks = big swipe with a jump. The hand is on the cursor side
  // (default rightBelow puts her right of the cursor → right hand).
  const beforeWheel = (await getState()).diagnostics?.wheelCount ?? 0;
  mark = Date.now() - 30;
  await sendPointer(1400, 540, { wheelDelta: 1 });
  await sleep(220);
  during = since(mark);
  let tier1Row = during.find((line) => line.event === "reaction" && line.detail === "swipeUp");
  check(
    "one scroll tick plays a slight swipe with the cursor-side hand",
    Boolean(tier1Row) &&
      tier1Row.reaction === "swipeUp" &&
      tier1Row.reactionHand === "right" &&
      tier1Row.reactionTier === 1 &&
      tier1Row.expression === "shock",
    tier1Row && { reaction: tier1Row.reaction, hand: tier1Row.reactionHand, tier: tier1Row.reactionTier, expression: tier1Row.expression },
  );
  await sleep(950);

  mark = Date.now() - 30;
  await sendPointer(1400, 540, { wheelDelta: 1 });
  await sleep(130);
  await sendPointer(1400, 540, { wheelDelta: 1 });
  let tier2Row = await waitFor(
    "tier 2 swipe diagnostics",
    () => since(mark).find((line) => (line.event === "state" || line.event === "heartbeat") && line.reaction === "swipeUp" && line.reactionTier === 2) ?? null,
    2500,
    80,
  ).catch(() => null);
  check(
    "two quick scroll ticks escalate to a big swipe",
    Boolean(tier2Row) && tier2Row.reaction === "swipeUp" && tier2Row.reactionTier === 2,
    tier2Row && { event: tier2Row.event, reaction: tier2Row.reaction, hand: tier2Row.reactionHand, tier: tier2Row.reactionTier },
  );
  await sleep(1000);

  mark = Date.now() - 30;
  for (let i = 0; i < 4; i += 1) {
    await sendPointer(1400, 540, { wheelDelta: -1 });
    if (i < 3) await sleep(120);
  }
  let tier3Row = await waitFor(
    "tier 3 swipe diagnostics",
    () => since(mark).find((line) => (line.event === "state" || line.event === "heartbeat") && line.reaction === "swipeDown" && line.reactionTier === 3) ?? null,
    2500,
    80,
  ).catch(() => null);
  during = since(mark);
  const tier3Kinds = during.filter((line) => line.event === "reaction").map((line) => line.detail);
  check(
    "four quick scroll ticks escalate to a big swipe with a jump",
    Boolean(tier3Row) && tier3Row.reaction === "swipeDown" && tier3Row.reactionTier === 3 && tier3Row.expression === "shock",
    tier3Row && { event: tier3Row.event, reaction: tier3Row.reaction, hand: tier3Row.reactionHand, tier: tier3Row.reactionTier, expression: tier3Row.expression, reactionKinds: tier3Kinds },
  );
  await sleep(1100);

  // She sits left of the cursor with leftBelow → left-hand swipe; a horizontal
  // wheel notch maps to the same swipe gesture.
  await saveSettings("s.appearance.followOffset = 'leftBelow';");
  await sendPointer(1400, 540);
  await sleep(1100);
  mark = Date.now() - 30;
  await sendPointer(1400, 540, { wheelHorizontal: 1 });
  await sleep(240);
  during = since(mark);
  let leftHandRow = during.find((line) => line.event === "reaction" && line.detail === "swipeUp");
  check(
    "swipe hand follows the cursor side and horizontal wheel maps to the swipe gesture",
    Boolean(leftHandRow) && leftHandRow.reaction === "swipeUp" && leftHandRow.reactionHand === "left" && leftHandRow.reactionTier === 1 && leftHandRow.wheelCount >= beforeWheel + 8,
    leftHandRow && { reaction: leftHandRow.reaction, hand: leftHandRow.reactionHand, tier: leftHandRow.reactionTier, wheelCount: leftHandRow.wheelCount, beforeWheel },
  );
  await saveSettings("s.appearance.followOffset = 'rightBelow';");
  await sleep(900);

  // Disable reactions through backend settings.
  await saveSettings("s.behavior.clickReactions = false; s.behavior.scrollReactions = false;");
  await sleep(350);
  const beforeSuppressed = (await getState()).diagnostics;
  mark = Date.now() - 30;
  await sendPointer(1400, 540, { clicks: ["left"] });
  await sendPointer(1400, 540, { wheelDelta: 1 });
  await sleep(600);
  during = since(mark);
  const suppressedReactions = during.filter((line) => line.event === "reaction").length;
  hb = await waitHeartbeatAfter(mark, 4500);
  check(
    "click/scroll reaction toggles suppress reactions while still counting input",
    suppressedReactions === 0 && hb.clickCount >= (beforeSuppressed?.clickCount ?? 0) + 1 && hb.wheelCount >= (beforeSuppressed?.wheelCount ?? 0) + 1 && hb.state !== "reacting",
    { suppressedReactions, before: beforeSuppressed && { clickCount: beforeSuppressed.clickCount, wheelCount: beforeSuppressed.wheelCount }, after: { clickCount: hb.clickCount, wheelCount: hb.wheelCount, state: hb.state } },
  );
  await saveSettings("s.behavior.clickReactions = true; s.behavior.scrollReactions = true;");
  await sleep(400);
  mark = Date.now() - 30;
  await sendPointer(1400, 540, { clicks: ["left"] });
  await sleep(300);
  during = since(mark);
  check("re-enabled click reactions trigger again", during.some((line) => line.event === "reaction" && line.detail === "slapLeft"), during.filter((line) => line.event === "reaction").map((line) => line.detail));
  await sleep(1400);

  // Far click: out of reach, so she flings her shoe at the point, walks over to
  // the fallen shoe, picks it up and slips it back on.
  mark = Date.now() - 30;
  await sendPointer(1000, 470, { clicks: ["left"] });
  const shoeThrowRow = await waitFor(
    "far click shoe throw",
    () => since(mark).find((line) => line.event === "reaction" && line.detail === "shoeThrow") ?? null,
    1500,
    40,
  ).catch(() => null);
  await sleep(560);
  if (shoeThrowRow) {
    // Frame both her and the far click point (where the pair lands below).
    const throwLeft = Math.max(0, Math.min(shoeThrowRow.charX, 1000) - 190);
    const throwTop = Math.max(0, Math.min(shoeThrowRow.charY ?? 520, 470) - 190);
    shot("scenario-shoe-throw.png", Math.round(throwLeft), Math.round(throwTop), 880, 520);
  }
  // She throws with the hand/shoe on the far point's side of her body.
  const shoeHand = shoeThrowRow && shoeThrowRow.reactionTargetX >= shoeThrowRow.charX ? "left" : "right";
  check(
    "a far click throws her shoe at the point instead of walking there",
    Boolean(shoeThrowRow) &&
      shoeThrowRow.expression === "pout" &&
      shoeThrowRow.state === "reacting" &&
      shoeThrowRow.reaction === "shoeThrow" &&
      shoeThrowRow.reactionHand === shoeHand &&
      shoeThrowRow.reactionTargetX === 1000 &&
      shoeThrowRow.reactionTargetY === 470,
    shoeThrowRow && { reaction: shoeThrowRow.reaction, hand: shoeThrowRow.reactionHand, expression: shoeThrowRow.expression, state: shoeThrowRow.state, target: [shoeThrowRow.reactionTargetX, shoeThrowRow.reactionTargetY], char: [shoeThrowRow.charX, shoeThrowRow.charY] },
  );
  const pickupRow = await waitFor(
    "shoe pickup reaction after walking to the fallen shoe",
    () => since(mark).find((line) => line.event === "reaction" && line.detail === "shoePickup") ?? null,
    7000,
    100,
  ).catch(() => null);
  await sleep(900);
  if (pickupRow) {
    shot(
      "scenario-shoe-pickup.png",
      Math.max(0, Math.round(pickupRow.charX - 250)),
      Math.max(0, Math.round(pickupRow.charY - 270)),
      520,
      560,
    );
  }
  check(
    "after the throw she fetches the fallen pair and puts them back on",
    Boolean(pickupRow) && pickupRow.reaction === "shoePickup" && pickupRow.state === "reacting",
    pickupRow && { reaction: pickupRow.reaction, state: pickupRow.state, expression: pickupRow.expression, char: [pickupRow.charX, pickupRow.charY] },
  );
  // Both shoes fly at the clicked point and stay pinned right below it until
  // she has fetched them: every diagnostic while shoeOut carries the same spot.
  const shoeLines = since(mark).filter((line) => line.shoeOut === true && typeof line.shoeX === "number");
  const landingX = shoeThrowRow?.shoeX;
  const landingY = shoeThrowRow?.shoeY;
  const dropBelowChar = shoeThrowRow ? landingY - shoeThrowRow.charY : NaN;
  const stayedPut =
    shoeLines.length > 0 &&
    shoeLines.every((line) => Math.abs(line.shoeX - landingX) < 0.6 && Math.abs(line.shoeY - landingY) < 0.6);
  check(
    "the thrown pair lands at the clicked x on the floor and stays put until picked up",
    Boolean(shoeThrowRow) &&
      Boolean(pickupRow) &&
      Math.abs(landingX - 1000) <= 1 &&
      dropBelowChar > 30 &&
      dropBelowChar < 90 &&
      stayedPut &&
      Math.abs(pickupRow.shoeX - landingX) < 0.6 &&
      Math.abs(pickupRow.shoeY - landingY) < 0.6,
    {
      landingX,
      landingY,
      dropBelowChar: Number.isFinite(dropBelowChar) ? Number(dropBelowChar.toFixed(1)) : null,
      sampled: shoeLines.length,
      pickupShoe: pickupRow ? { shoeX: pickupRow.shoeX, shoeY: pickupRow.shoeY } : null,
    },
  );
  const shoeEndMark = Date.now() - 30;
  const shoeBackOn = await waitFor(
    "shoe put back on and reaction finished",
    () => since(shoeEndMark).find((line) => (line.event === "state" || line.event === "heartbeat") && line.reaction === null && line.state !== "reacting") ?? null,
    3500,
    100,
  ).catch(() => null);
  check("the shoe pick-up ends with her back on both feet", Boolean(shoeBackOn), { ended: shoeBackOn && { event: shoeBackOn.event, state: shoeBackOn.state, reaction: shoeBackOn.reaction } });
  await sendPointer(1400, 540);
  await sleep(1500);

  // Two far clicks: the first throws the near-side shoe; a second far click on
  // the other side while that shoe is still in the air queues the other shoe
  // (one at a time), each lands at its own clicked column and she fetches the
  // nearest one first before going back for the second.
  const twoA = { x: primary.x + 1000, y: primary.y + 470 };
  const twoB = { x: primary.x + 1780, y: primary.y + 470 };
  const markTwo = Date.now() - 30;
  await sendPointer(twoA.x, twoA.y, { clicks: ["left"] });
  const firstTwoThrow = await waitFor(
    "first of two far clicks throws a shoe",
    () => since(markTwo).find((line) => line.event === "reaction" && line.detail === "shoeThrow") ?? null,
    1500,
    40,
  ).catch(() => null);
  await sleep(450);
  const markTwoB = Date.now() - 30;
  await sendPointer(twoB.x, twoB.y, { clicks: ["left"] });
  await sleep(140);
  const queuedKinds = since(markTwoB).filter((line) => line.event === "reaction").map((line) => line.detail);
  const secondTwoThrow = await waitFor(
    "second far click queues the other shoe's throw after the first finishes",
    () => since(markTwoB).find((line) => line.event === "reaction" && line.detail === "shoeThrow") ?? null,
    2500,
    50,
  ).catch(() => null);
  await sleep(520);
  if (secondTwoThrow) {
    shot(
      "scenario-two-shoes-throw.png",
      Math.max(0, Math.round(Math.min(secondTwoThrow.charX ?? 1449, twoB.x) - 180)),
      Math.max(0, Math.round((secondTwoThrow.charY ?? 520) - 250)),
      880,
      520,
    );
  }
  check(
    "a second far click while one shoe is still out throws the remaining shoe at its own spot, not at the same time",
    Boolean(firstTwoThrow) &&
      Boolean(secondTwoThrow) &&
      firstTwoThrow.reactionTargetX === twoA.x &&
      firstTwoThrow.reactionTargetY === twoA.y &&
      Math.abs(firstTwoThrow.shoeX - twoA.x) <= 1 &&
      queuedKinds.length === 0 &&
      secondTwoThrow.reactionTargetX === twoB.x &&
      secondTwoThrow.reactionTargetY === twoB.y &&
      secondTwoThrow.reactionHand === (twoB.x >= secondTwoThrow.charX ? "left" : "right") &&
      Math.abs(secondTwoThrow.shoeX - twoB.x) <= 1,
    {
      first: firstTwoThrow && { target: [firstTwoThrow.reactionTargetX, firstTwoThrow.reactionTargetY], shoe: [firstTwoThrow.shoeX, firstTwoThrow.shoeY], hand: firstTwoThrow.reactionHand },
      queuedKinds,
      second: secondTwoThrow && { target: [secondTwoThrow.reactionTargetX, secondTwoThrow.reactionTargetY], shoe: [secondTwoThrow.shoeX, secondTwoThrow.shoeY], hand: secondTwoThrow.reactionHand, char: [secondTwoThrow.charX, secondTwoThrow.charY] },
    },
  );
  // Nearest first: she stands near 1450, so the right shoe at 1780 is closer
  // than the left one at 1000 and is fetched first; the other follows after.
  const twoPickupOne = await waitFor(
    "nearer of the two fallen shoes is picked up first",
    () => since(markTwoB).find((line) => line.event === "reaction" && line.detail === "shoePickup") ?? null,
    8000,
    100,
  ).catch(() => null);
  await sleep(800);
  if (twoPickupOne) {
    shot(
      "scenario-two-shoes-pickup.png",
      Math.max(0, Math.round(twoPickupOne.charX - 250)),
      Math.max(0, Math.round(twoPickupOne.charY - 270)),
      520,
      560,
    );
  }
  const twoPickupTwo = await waitFor(
    "second fallen shoe is fetched after the first is back on",
    () => since(Date.now() - 300).find((line) => line.event === "reaction" && line.detail === "shoePickup" && Math.abs(line.shoeX - twoA.x) <= 1) ?? null,
    9000,
    100,
  ).catch(() => null);
  check(
    "with both shoes out at different spots she fetches the nearest first and then the other, each at its own landing spot",
    Boolean(firstTwoThrow) &&
      Boolean(secondTwoThrow) &&
      Boolean(twoPickupOne) &&
      Boolean(twoPickupTwo) &&
      twoPickupOne.reactionTargetX === twoB.x &&
      Math.abs(twoPickupOne.shoeX - twoB.x) <= 1 &&
      Math.abs(twoPickupOne.shoeY - secondTwoThrow.shoeY) < 0.6 &&
      Math.abs(twoPickupTwo.shoeX - twoA.x) <= 1 &&
      Math.abs(twoPickupTwo.shoeY - firstTwoThrow.shoeY) < 0.6,
    {
      firstLanding: firstTwoThrow && [firstTwoThrow.shoeX, firstTwoThrow.shoeY],
      secondLanding: secondTwoThrow && [secondTwoThrow.shoeX, secondTwoThrow.shoeY],
      pickupOne: twoPickupOne && { target: twoPickupOne.reactionTargetX, shoe: [twoPickupOne.shoeX, twoPickupOne.shoeY], char: [twoPickupOne.charX, twoPickupOne.charY] },
      pickupTwo: twoPickupTwo && { target: twoPickupTwo.reactionTargetX, shoe: [twoPickupTwo.shoeX, twoPickupTwo.shoeY], char: [twoPickupTwo.charX, twoPickupTwo.charY] },
    },
  );
  const twoDone = await waitFor(
    "both shoes back on after the two-shoe fetch",
    () => since(Date.now() - 300).find((line) => (line.event === "state" || line.event === "heartbeat") && line.reaction === null && line.state !== "reacting" && line.shoeOut === false) ?? null,
    4500,
    100,
  ).catch(() => null);
  check("the two-shoe fetch ends with both shoes back on", Boolean(twoDone), { ended: twoDone && { event: twoDone.event, state: twoDone.state, shoeOut: twoDone.shoeOut } });
  await sendPointer(1400, 540);
  await sleep(2200);

  // Press-and-hold on her model: the white-hand pinch carry. A quick click
  // stays a slap, but holding or dragging on her model lifts her by the collar
  // and dangles her under the pointer.
  await sendPointer(1400, 540);
  await sleep(900);
  const preCarry = await waitFor(
    "settled position before the carry",
    async () => {
      const st = await getState();
      const d = st.diagnostics;
      return d && Number.isFinite(d.charX) && Number.isFinite(d.charY) && d.state !== "reacting" ? st : null;
    },
    3000,
    100,
  );
  const carryFrom = { x: Math.round(preCarry.diagnostics.charX), y: Math.round(preCarry.diagnostics.charY) };
  const carryTo = { x: Math.min(primary.x + primary.width - 220, carryFrom.x + 60), y: Math.max(primary.y + 160, carryFrom.y - 24) };
  await sendPointer(carryFrom.x, carryFrom.y);
  await sleep(120);
  mark = Date.now() - 30;
  await sendPointer(carryFrom.x, carryFrom.y, { clicks: ["left"], dragging: true });
  await sleep(90);
  await overlay.eval(`window.__qa.glide(${carryFrom.x}, ${carryFrom.y}, ${carryTo.x}, ${carryTo.y}, 12, 26, { dragging: true })`);
  await sleep(350);
  const carryHeartbeat = await waitFor(
    "heartbeat while dangling in the collar carry",
    () =>
      since(mark).find(
        (line) =>
          (line.event === "heartbeat" || line.event === "state") &&
          line.reaction === "carry" &&
          line.reactionHeld === true &&
          line.reactionDrag === true &&
          Math.abs(line.reactionTargetX - carryTo.x) <= 3 &&
          Math.abs(line.reactionTargetY - carryTo.y) <= 3,
      ) ?? null,
    4500,
    100,
  ).catch(() => null);
  during = since(mark);
  const carryRow =
    carryHeartbeat ??
    during.find((line) => line.state === "reacting" && line.reaction === "carry" && line.reactionDrag === true && line.reactionHeld === true) ??
    null;
  check(
    "press-and-hold on her model becomes the white-hand pinch carry that follows the pointer",
    Boolean(carryRow) &&
      carryRow.reaction === "carry" &&
      carryRow.reactionDrag === true &&
      carryRow.reactionHeld === true &&
      carryRow.dragging === true &&
      Math.abs(carryRow.reactionTargetX - carryTo.x) <= 3 &&
      Math.abs(carryRow.reactionTargetY - carryTo.y) <= 3 &&
      Math.abs(carryRow.charX - carryRow.reactionTargetX) <= 14 &&
      Math.abs(carryRow.charY - carryRow.reactionTargetY - 82.8) <= 22,
    carryRow && { event: carryRow.event, state: carryRow.state, reaction: carryRow.reaction, drag: carryRow.reactionDrag, held: carryRow.reactionHeld, target: [carryRow.reactionTargetX, carryRow.reactionTargetY], char: [carryRow.charX, carryRow.charY], dragging: carryRow.dragging },
  );
  shot("scenario-drag-carry.png", Math.max(0, Math.round(carryTo.x - 300)), Math.max(0, Math.round(carryTo.y - 180)), 600, 520);
  await sleep(160);
  shot("scenario-drag-carry-hoist.png", Math.max(0, Math.round(carryTo.x - 260)), Math.max(0, Math.round(carryTo.y - 150)), 520, 520);
  await sendPointer(carryTo.x, carryTo.y, { dragging: false });
  await sleep(620);
  shot("scenario-drag-dazed.png", Math.max(0, Math.round(carryTo.x - 300)), Math.max(0, Math.round(carryTo.y + 80)), 600, 440);
  const carryEnd = await waitFor(
    "carry ends after she pushes herself back up",
    () => since(mark).find((line) => (line.event === "state" || line.event === "heartbeat") && line.reaction === null && line.state !== "reacting") ?? null,
    6500,
    120,
  ).catch(() => null);
  check(
    "the pinch carry ends after she pushes herself back up",
    Boolean(carryEnd),
    { ended: carryEnd && { event: carryEnd.event, state: carryEnd.state, reaction: carryEnd.reaction } },
  );
  await sleep(400);

  // Press-and-drag away from her model: the grab & haul. She moves next to
  // the grip on the side opposite the drag and hauls against it with both
  // hands, then lets go and settles through a short recovery.
  await sendPointer(1400, 540);
  await sleep(900);
  const preGrab = await waitFor(
    "settled position before the grab",
    async () => {
      const st = await getState();
      const d = st.diagnostics;
      return d && Number.isFinite(d.charX) && Number.isFinite(d.charY) && d.state !== "reacting" ? st : null;
    },
    3000,
    100,
  );
  const grabStart = { x: Math.round(preGrab.diagnostics.charX), y: Math.round(preGrab.diagnostics.charY) };
  const pressAt = {
    x: Math.max(primary.x + 40, grabStart.x - 180),
    y: Math.max(primary.y + 40, grabStart.y - 10),
  };
  const grabTo = { x: pressAt.x + 90, y: Math.min(primary.y + primary.height - 160, pressAt.y + 40) };
  await sendPointer(pressAt.x, pressAt.y);
  await sleep(120);
  mark = Date.now() - 30;
  await sendPointer(pressAt.x, pressAt.y, { clicks: ["left"], dragging: true });
  await sleep(90);
  await overlay.eval(`window.__qa.glide(${pressAt.x}, ${pressAt.y}, ${grabTo.x}, ${grabTo.y}, 16, 26, { dragging: true })`);
  await sleep(250);
  const grabHeartbeat = await waitFor(
    "heartbeat while hauling the grab",
    () =>
      since(mark).find(
        (line) =>
          (line.event === "heartbeat" || line.event === "state") &&
          line.reaction === "grab" &&
          line.reactionHeld === true &&
          line.reactionDrag === true &&
          Math.abs(line.reactionTargetX - grabTo.x) <= 3 &&
          Math.abs(line.reactionTargetY - grabTo.y) <= 3,
      ) ?? null,
    4500,
    100,
  ).catch(() => null);
  during = since(mark);
  const grabRow =
    grabHeartbeat ??
    during.find((line) => line.state === "reacting" && line.reaction === "grab" && line.reactionDrag === true && line.reactionHeld === true) ??
    null;
  check(
    "press-and-drag away from her model becomes the two-handed grab & haul, hauling against the drag from the opposite side of the pointer",
    Boolean(grabRow) &&
      grabRow.reaction === "grab" &&
      grabRow.reactionDrag === true &&
      grabRow.reactionHeld === true &&
      Math.abs(grabRow.reactionTargetX - grabTo.x) <= 3 &&
      Math.abs(grabRow.reactionTargetY - grabTo.y) <= 3 &&
      grabRow.dragging === true &&
      grabRow.charX < grabRow.reactionTargetX - 4,
    grabRow && { event: grabRow.event, state: grabRow.state, reaction: grabRow.reaction, drag: grabRow.reactionDrag, held: grabRow.reactionHeld, target: [grabRow.reactionTargetX, grabRow.reactionTargetY], char: [grabRow.charX, grabRow.charY], yaw: grabRow.yaw, dragging: grabRow.dragging },
  );
  shot(
    "scenario-drag-grab.png",
    Math.max(0, Math.round(Math.min(grabTo.x, grabRow ? grabRow.charX : grabTo.x) - 280)),
    Math.max(0, Math.round(Math.min(grabTo.y, grabRow ? grabRow.charY : grabTo.y) - 190)),
    600,
    480,
  );
  const releaseMark = Date.now() - 30;
  await sendPointer(grabTo.x, grabTo.y, { dragging: false });
  const releaseRow = await waitFor(
    "release starts the pull recovery",
    () => since(mark).find((line) => (line.event === "state" || line.event === "heartbeat") && line.reaction === "grab" && line.reactionHeld === false) ?? null,
    2000,
    60,
  ).catch(() => null);
  await sleep(160);
  const recoveringLines = since(releaseMark);
  const recoveryRow = recoveringLines.length ? recoveringLines[recoveringLines.length - 1] : null;
  check(
    "releasing lets go once and keeps her in the grab recovery before settling",
    Boolean(releaseRow) &&
      Boolean(recoveryRow) &&
      recoveryRow.state === "reacting" &&
      recoveryRow.reaction === "grab" &&
      recoveryRow.reactionHeld === false,
    { release: releaseRow && { event: releaseRow.event, state: releaseRow.state, reaction: releaseRow.reaction, held: releaseRow.reactionHeld }, recovery: recoveryRow && { event: recoveryRow.event, state: recoveryRow.state, reaction: recoveryRow.reaction, held: recoveryRow.reactionHeld } },
  );
  shot("scenario-drag-release.png", Math.max(0, Math.round(grabTo.x - 260)), Math.max(0, Math.round(grabTo.y - 200)), 560, 440);
  const afterRelease = await waitFor(
    "grab & haul ended after recovery",
    () => since(mark).find((line) => (line.event === "state" || line.event === "heartbeat") && line.reaction === null && line.state !== "reacting") ?? null,
    3000,
    100,
  ).catch(() => null);
  check(
    "the grab & haul ends after she lets go and settles",
    Boolean(afterRelease),
    { ended: afterRelease && { event: afterRelease.event, state: afterRelease.state, reaction: afterRelease.reaction } },
  );
  await sleep(350);

  // Circling the companion repeatedly winds up the dizzy spell: orbit stars
  // and a sit-down, then she recovers.
  const circleX = primary.x + Math.round(primary.width * 0.5);
  const circleY = primary.y + Math.round(primary.height * 0.48);
  await sendPointer(circleX, circleY);
  await sleep(1200);
  mark = Date.now() - 30;
  const circleScript = (ms) => `(async () => {
    const cx = ${circleX}, cy = ${circleY};
    const wait = (t) => new Promise((r) => setTimeout(r, t));
    const t0 = performance.now();
    while (performance.now() - t0 < ${ms}) {
      const t = (performance.now() - t0) / 1000;
      const a = t * 0.8 * Math.PI * 2;
      await window.__qa.send(cx + Math.cos(a) * 150, cy + Math.sin(a) * 110, { dtMs: 16 });
      await wait(16);
    }
  })()`;
  await overlay.eval(circleScript(4800));
  let dizzyRow = since(mark).find((line) => line.event === "reaction" && line.detail === "dizzy");
  if (!dizzyRow) {
    await overlay.eval(circleScript(1800));
    dizzyRow = since(mark).find((line) => line.event === "reaction" && line.detail === "dizzy");
  }
  check(
    "circling the companion repeatedly triggers the dizzy spell with a sit-down",
    Boolean(dizzyRow) && dizzyRow.reaction === "dizzy" && dizzyRow.expression === "shock" && dizzyRow.reactionHand === null && dizzyRow.state === "reacting",
    dizzyRow && { event: dizzyRow.event, reaction: dizzyRow.reaction, expression: dizzyRow.expression, hand: dizzyRow.reactionHand, state: dizzyRow.state, char: [dizzyRow.charX, dizzyRow.charY] },
  );
  shot("scenario-dizzy.png", Math.max(0, circleX - 260), Math.max(0, circleY - 280), 520, 520);
  await sleep(900);
  shot("scenario-dizzy-sit.png", Math.max(0, circleX - 260), Math.max(0, circleY - 280), 520, 520);
  await sleep(1600);
  shot("scenario-dizzy-getup.png", Math.max(0, circleX - 260), Math.max(0, circleY - 280), 520, 520);
  await sleep(2600);

  // ---- Idle -> playful -> sleep -> wake ----
  await overlay.eval("window.__qa.glide(860, 650, 700, 500, 18, 30)");
  await sleep(1200);
  const idleMark = Date.now() - 30;
  // Ensure no reaction remains.
  await waitFor("reaction finished before sleep", () => {
    const lines = since(idleMark);
    return lines.some((line) => line.event === "heartbeat" && line.state === "idle");
  }, 5000).catch(() => null);

  const playfulRow = await waitFor(
    "playful idle after 5s",
    () => {
      const lines = since(idleMark);
      return lines.find((line) => line.playful === true && line.state === "idle" && line.idleSeconds >= 4.8) ?? null;
    },
    9000,
    150,
  );
  check("companion enters playful idle after the idle delay (5 s default)", playfulRow.idleSeconds >= 4.8 && playfulRow.playful === true && playfulRow.state === "idle", { idleSeconds: playfulRow.idleSeconds, playful: playfulRow.playful, event: playfulRow.event });

  const sleepRow = await waitFor(
    "sleep after 15s",
    () => {
      const lines = since(idleMark);
      return lines.find((line) => (line.event === "sleep" || line.state === "sleeping") && line.state === "sleeping") ?? null;
    },
    22000,
    150,
  );
  check("companion falls asleep after inactivity with sleep blend and expression cleared", sleepRow.sleepBlend > 0.62 && (sleepRow.expression ?? "") === "" && sleepRow.idleSeconds >= 14.5, { state: sleepRow.state, sleepBlend: sleepRow.sleepBlend, idleSeconds: sleepRow.idleSeconds, expression: sleepRow.expression, event: sleepRow.event });
  const sleepMark = Date.now() - 30;
  // The FPS figure is a 1-second window, so allow one mixed window to roll off.
  const sleepHeartbeat = await waitFor(
    "sleeping fps cadence",
    () => since(sleepMark).filter((line) => line.event === "heartbeat" && line.state === "sleeping").find((line) => line.fps <= 24.5) ?? null,
    6500,
    150,
  );
  const allSleepHeartbeats = since(sleepMark).filter((line) => line.event === "heartbeat" && line.state === "sleeping").map((line) => line.fps);
  check("sleeping lowers render cadence to 24 FPS or less while staying alive", sleepHeartbeat.state === "sleeping" && sleepHeartbeat.fps > 5 && sleepHeartbeat.fps <= 24.5, { state: sleepHeartbeat.state, fps: sleepHeartbeat.fps, sleepBlend: sleepHeartbeat.sleepBlend, allSleepHeartbeats });
  shot("scenario-sleeping.png", 430, 280, 640, 500);

  // Wake with pointer movement.
  mark = Date.now() - 30;
  await overlay.eval("window.__qa.send(712, 512)");
  await sleep(950);
  during = since(mark);
  const wakeRow = during.find((line) => line.event === "wake" || (line.event === "state" && line.state !== "sleeping" && line.sleepBlend < 0.6));
  check("pointer movement wakes the companion from sleep", Boolean(wakeRow), wakeRow && (wakeRow.event === "wake" ? { event: "wake", state: wakeRow.state, idleSeconds: wakeRow.idleSeconds } : { event: "state", state: wakeRow.state, sleepBlend: wakeRow.sleepBlend }));
  await sleep(700);
  await overlay.eval("window.__qa.glide(712, 512, 700, 500, 4, 30)");
  await sleep(900);

  // ---- Pause semantics ----
  const pauseMark = Date.now() - 30;
  await settings.eval("window.__TAURI_INTERNALS__.invoke('set_paused', { paused: true })");
  await sleep(450);
  const pausedState = await getState();
  overlayWindow = nativeWindows().find((w) => w.title === "DeepSeek-chan Overlay");
  const pausedHeard = await waitHeartbeatAfter(pauseMark, 4500).catch(() => null);
  const afterPauseWait = since(pauseMark).filter((line) => line.event === "heartbeat").length;
  check("Pause keeps the overlay visible and freezes the render loop when pause-when-inactive is on", pausedState.runtime.paused === true && Boolean(overlayWindow?.visible) && afterPauseWait === 0, { paused: pausedState.runtime.paused, overlayVisible: overlayWindow?.visible, heartbeatsWhilePaused: afterPauseWait, pausedHeard: pausedHeard && { event: pausedHeard.event, time: pausedHeard.timeUnixMs } });

  let frozenA = null;
  let frozenB = null;
  let ambientA = null;
  let ambientB = null;
  try {
    frozenA = await overlay.screenshotBase64();
    await sleep(650);
    frozenB = await overlay.screenshotBase64();
    await saveSettings("s.performance.pauseWhenInactive = false;");
    await sleep(500);
    ambientA = await overlay.screenshotBase64();
    await sleep(650);
    ambientB = await overlay.screenshotBase64();
    writeFileSync(out("pause-frozen-a.png"), Buffer.from(frozenA, "base64"));
    writeFileSync(out("pause-ambient-b.png"), Buffer.from(ambientB, "base64"));
  } catch (error) {
    check("CDP screenshots during pause", false, String(error));
  }
  if (frozenA && frozenB && ambientA && ambientB) {
    const hash = (data) => createHash("sha256").update(data).digest("hex");
    check("paused frame is static with pause-when-inactive on", hash(frozenA) === hash(frozenB), { a: hash(frozenA).slice(0, 12), b: hash(frozenB).slice(0, 12) });
    check("ambient idle breathing/blinking continues while paused when pause-when-inactive is off", hash(ambientA) !== hash(ambientB), { a: hash(ambientA).slice(0, 12), b: hash(ambientB).slice(0, 12), frozenLen: frozenA.length, ambientLen: ambientA.length });
  }

  await saveSettings("s.performance.pauseWhenInactive = true;");
  await sleep(250);
  mark = Date.now() - 30;
  await settings.eval("window.__TAURI_INTERNALS__.invoke('set_paused', { paused: false })");
  const resumed = await waitFor("heartbeat after resume", async () => {
    const lines = since(mark).filter((line) => line.event === "heartbeat");
    return lines.length ? lines[lines.length - 1] : null;
  }, 5000);
  const resumedState = await getState();
  check("Resume restores live rendering and diagnostics", resumedState.runtime.paused === false && resumed.fps > 10 && resumed.loaded === true, { paused: resumedState.runtime.paused, fps: resumed.fps, state: resumed.state });

  // Restart animation action.
  mark = Date.now() - 30;
  await settings.eval("window.__TAURI_INTERNALS__.invoke('restart_animation')");
  await sleep(350);
  during = since(mark);
  check("restart_animation action reaches overlay", during.some((line) => line.event === "restart"), during.filter((line) => line.event === "restart").map((line) => ({ state: line.state, idleSeconds: line.idleSeconds })));

  // Reload model at runtime (cache-free re-fetch from local bundle).
  mark = Date.now() - 30;
  await settings.eval("window.__TAURI_INTERNALS__.invoke('reload_character')");
  const reloaded = await waitFor("model reloaded", () => since(mark).find((line) => line.event === "model-loaded"), 10000, 150);
  check("reload_character reloads the bundled GLB without restarting the app", reloaded.loaded === true && Boolean(reloaded.renderer), { renderer: reloaded.renderer, state: reloaded.state });

  // Final heartbeat for a clean state snapshot.
  await sleep(600);
  const finalState = await getState();
  writeFileSync(out("scenario-final-state.json"), JSON.stringify(finalState, null, 2));
  writeFileSync(out("scenario-final-heartbeat.json"), JSON.stringify(since(Date.now() - 100).slice(-1)[0] ?? hb, null, 2));
}

const started = Date.now();
try {
  await main();
} catch (error) {
  check("scenario completed without fatal error", false, String(error?.stack ?? error));
} finally {
  overlay?.close();
  settings?.close();
  const failed = checks.filter((item) => !item.pass);
  const report = { startedAt: new Date(started).toISOString(), durationMs: Date.now() - started, total: checks.length, failed: failed.length, checks };
  writeFileSync(out("scenario-report.json"), JSON.stringify(report, null, 2));
  console.log(`\nSUMMARY: ${checks.length - failed.length}/${checks.length} passed, ${failed.length} failed (${Math.round((Date.now() - started) / 1000)}s)`);
  if (failed.length) {
    console.log("FAILED:", failed.map((item) => item.name).join(" | "));
    process.exitCode = 1;
  }
}
