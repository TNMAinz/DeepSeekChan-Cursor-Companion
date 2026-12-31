import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import "./overlay.css";
import {
  assetUrl,
  disposeCharacterAsset,
  loadCharacterAsset,
  type CharacterAsset,
} from "../character/assetLoader";
import { CompanionAudio } from "../character/audio";
import {
  UPPIES_CLOUD_WIDTH,
  UPPIES_HEART_WIDTH,
  placeUppiesCloud,
  placeUppiesHeart,
  uppiesOverlayArt,
} from "../character/uppies";
import { STAGE_CSS_SIZE, CharacterRig } from "../character/rig";
import { CompanionSimulation, type SimulationSnapshot } from "../character/simulation";
import {
  MAX_FRAME_DT,
  advanceFrameDue,
  isCalmIdle,
  isSettledSleep,
  resolveFramePacing,
  resolveRestState,
  type FramePacing,
} from "./framePacing";
import {
  DEFAULT_RUNTIME,
  DEFAULT_SETTINGS,
  type ActionPayload,
  type CompanionState,
  type OverlayDiagnostics,
  type PointerPayload,
  type RuntimeStatus,
  type Settings,
} from "../character/types";

const stageHost = document.getElementById("stage-host") as HTMLDivElement;
const loader = document.getElementById("loader") as HTMLDivElement;
const loaderText = document.getElementById("loader-text") as HTMLSpanElement;
const uppiesLayer = document.getElementById("uppies-layer") as HTMLDivElement;
const uppiesCloud = document.getElementById("uppies-cloud") as HTMLImageElement;
const uppiesHeart = document.getElementById("uppies-heart") as HTMLImageElement;
const UPPIES_CLOUD_LEFT_URL = assetUrl("uppies/Uppies-tail-left.svg");
const UPPIES_CLOUD_RIGHT_URL = assetUrl("uppies/Uppies-tail-right.svg");
const UPPIES_HEART_URL = assetUrl("uppies/Happy-heart.svg");
let uppiesCloudTail: "" | "left" | "right" = "";

function preloadUppiesArt(): void {
  for (const src of [UPPIES_CLOUD_LEFT_URL, UPPIES_CLOUD_RIGHT_URL, UPPIES_HEART_URL]) {
    const image = new Image();
    image.src = src;
  }
  uppiesHeart.src = UPPIES_HEART_URL;
}

const simulation = new CompanionSimulation(DEFAULT_SETTINGS);
const audio = new CompanionAudio(DEFAULT_SETTINGS.sound);

let settings: Settings = DEFAULT_SETTINGS;
let runtime: RuntimeStatus = DEFAULT_RUNTIME;

let asset: CharacterAsset | null = null;
let rig: CharacterRig | null = null;
let loaded = false;
let loadError: string | null = null;
let loadGeneration = 0;

let active = false;
let rafHandle = 0;
let timerHandle = 0;
let pendingPacing: FramePacing = { fps: 60, intervalMs: 1000 / 60, resting: false };
let pendingDueAt = 0;
let lastProcessed = 0;
let lastPointerAt = Number.NEGATIVE_INFINITY;
let frameCount = 0;
let fpsWindowStart = 0;
let fps = 0;
let lastSnapshot: SimulationSnapshot | null = null;
let lastDiagState = "";
let lastHeartbeatAt = 0;
let logBudget = 20;
let cursorMoveInFlight = false;
let pendingCursorMove: { x: number; y: number } | null = null;
let lastCursorMoveX = NaN;
let lastCursorMoveY = NaN;
let monitorSwitchInFlight = false;
let lastMonitorSwitchRequestAt = Number.NEGATIVE_INFINITY;

const unlisteners: UnlistenFn[] = [];

function now(): number {
  return performance.now();
}

async function safeInvoke<T>(command: string, args?: Record<string, unknown>): Promise<T | null> {
  try {
    return await invoke<T>(command, args);
  } catch (error) {
    console.warn(`[overlay] ${command} failed`, error);
    return null;
  }
}

function pumpStolenCursor(): void {
  if (cursorMoveInFlight || !pendingCursorMove) return;
  const target = pendingCursorMove;
  pendingCursorMove = null;
  cursorMoveInFlight = true;
  void safeInvoke("set_cursor_position", { x: target.x, y: target.y }).finally(() => {
    cursorMoveInFlight = false;
    if (pendingCursorMove) pumpStolenCursor();
  });
}

/** While she is stealing the pointer, drive the real OS cursor to her orbit. */
function syncStolenCursor(snap: SimulationSnapshot): void {
  if (!snap.cursorStealActive) {
    pendingCursorMove = null;
    lastCursorMoveX = NaN;
    lastCursorMoveY = NaN;
    return;
  }
  if (
    Number.isFinite(lastCursorMoveX) &&
    Math.hypot(snap.cursorStealX - lastCursorMoveX, snap.cursorStealY - lastCursorMoveY) < 0.25
  ) {
    return;
  }
  lastCursorMoveX = snap.cursorStealX;
  lastCursorMoveY = snap.cursorStealY;
  pendingCursorMove = { x: snap.cursorStealX, y: snap.cursorStealY };
  pumpStolenCursor();
}

/** Ask the native side to move the overlay only once she has reached the screen edge. */
function maybeSwitchMonitor(snap: SimulationSnapshot, timestamp: number): void {
  if (!snap.monitorSwitchReady || monitorSwitchInFlight) return;
  if (timestamp - lastMonitorSwitchRequestAt < 250) return;
  lastMonitorSwitchRequestAt = timestamp;
  monitorSwitchInFlight = true;
  void safeInvoke("switch_overlay_monitor").finally(() => {
    monitorSwitchInFlight = false;
  });
}

function log(level: "info" | "warn" | "error", message: string): void {
  if (level === "info") console.info(`[overlay] ${message}`);
  else if (level === "warn") console.warn(`[overlay] ${message}`);
  else console.error(`[overlay] ${message}`);
  if (logBudget <= 0) return;
  logBudget -= 1;
  void safeInvoke("overlay_log", { level, message: message.slice(0, 800) });
}

function setLoader(mode: "hidden" | "loading" | "error", text?: string): void {
  loader.classList.toggle("is-visible", mode !== "hidden");
  loader.classList.toggle("is-error", mode === "error");
  loader.setAttribute("aria-hidden", mode === "hidden" ? "true" : "false");
  if (text) loaderText.textContent = text;
  else if (mode === "loading") loaderText.textContent = "Waking DeepSeek-chan…";
}

function syncLoader(): void {
  if (!settings.general.enabled || runtime.paused) {
    setLoader("hidden");
  } else if (loaded) {
    setLoader("hidden");
  } else if (loadError) {
    setLoader("error", "Couldn’t wake DeepSeek-chan — open Settings to retry");
  } else {
    setLoader("loading");
  }
}

function buildDiagnostics(event: string, detail: string | null = null): OverlayDiagnostics {
  const ts = now();
  const snap = simulation.snapshot(ts);
  return {
    state: snap.state,
    locomotion: snap.locomotion,
    expression: snap.expression,
    uppiesPhase: snap.uppiesPhase,
    ricePhase: snap.ricePhase,
    watchingPhase: snap.watchingPhase,
    watchingSide: snap.watchingSide,
    playful: snap.playful,
    loaded,
    fps: Number(fps.toFixed(1)),
    overlayMonitorId: snap.monitorId,
    cursorX: snap.cursorX,
    cursorY: snap.cursorY,
    charX: snap.charX,
    charY: snap.charY,
    scaleFactor: snap.scaleFactor,
    yaw: snap.yaw,
    gazeX: snap.gazeX,
    gazeY: snap.gazeY,
    headYaw: snap.headYaw,
    headPitch: snap.headPitch,
    movingBlend: snap.movingBlend,
    runningBlend: snap.runningBlend,
    sleepBlend: snap.sleepBlend,
    idleSeconds: snap.idleSeconds,
    targetDistDps: snap.targetDistDps,
    charSpeedDps: snap.charSpeedDps,
    pointerSpeedDps: snap.pointerSpeedDps,
    dragging: snap.dragging,
    clickCount: simulation.clickCount,
    wheelCount: simulation.wheelCount,
    reaction: snap.reactionKind,
    reactionHand: snap.reactionHand,
    reactionTier: snap.reactionTier,
    reactionTargetX: snap.reactionTargetX,
    reactionTargetY: snap.reactionTargetY,
    reactionHeld: snap.reactionHeld,
    reactionDrag: snap.reactionDrag,
    shoeOut: snap.shoeOut,
    shoeX: snap.shoeX,
    shoeY: snap.shoeY,
    modelError: loadError,
    renderer: rig?.rendererInfo.description ?? null,
    event,
    detail,
  };
}

function sendDiagnostics(event: string, detail: string | null = null): void {
  void safeInvoke("report_diagnostics", { payload: buildDiagnostics(event, detail) });
}

function createStageCanvas(): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.id = "stage";
  canvas.className = "stage";
  canvas.setAttribute("aria-hidden", "true");
  stageHost.appendChild(canvas);
  return canvas;
}

function hideUppiesOverlay(): void {
  uppiesCloud.classList.remove("is-visible");
  uppiesHeart.classList.remove("is-visible");
}

/** Track the projected crown every frame and position the supplied bubble/heart artwork. */
function updateUppiesOverlay(snap: SimulationSnapshot, activeRig: CharacterRig | null): void {
  const phase = snap.uppiesPhase;
  // Only the quiet idle ask shows the "Uppies?" bubble. Once the user is
  // already holding the right button (calling/happy) the request has been
  // answered, so the bubble stays out of the way; the heart celebrates the
  // happy held beat, and release switches to the skip-walk.
  const art = uppiesOverlayArt(phase);
  const showCloud = art.cloud;
  const showHeart = art.heart;
  if (!snap.initialized || !activeRig || (!showCloud && !showHeart)) {
    hideUppiesOverlay();
    return;
  }
  const head = activeRig.projectHeadTop(snap);
  if (!head) {
    hideUppiesOverlay();
    return;
  }
  const scale = Math.max(0.5, snap.scaleFactor || 1);
  const bounds = {
    left: 0,
    top: 0,
    right: snap.monitorWidth / scale,
    bottom: snap.monitorHeight / scale,
  };
  if (showCloud) {
    const placed = placeUppiesCloud(head, bounds, UPPIES_CLOUD_WIDTH);
    if (placed) {
      if (uppiesCloudTail !== placed.tail) {
        uppiesCloudTail = placed.tail;
        uppiesCloud.dataset.tail = placed.tail;
        uppiesCloud.src = placed.tail === "left" ? UPPIES_CLOUD_LEFT_URL : UPPIES_CLOUD_RIGHT_URL;
      }
      uppiesCloud.style.left = `${placed.left.toFixed(2)}px`;
      uppiesCloud.style.top = `${placed.top.toFixed(2)}px`;
      uppiesCloud.style.width = `${placed.width.toFixed(2)}px`;
      uppiesCloud.style.height = `${placed.height.toFixed(2)}px`;
      uppiesCloud.classList.add("is-visible");
    } else {
      uppiesCloud.classList.remove("is-visible");
    }
  } else {
    uppiesCloud.classList.remove("is-visible");
  }
  if (showHeart) {
    const placed = placeUppiesHeart(head, bounds, UPPIES_HEART_WIDTH);
    if (placed) {
      uppiesHeart.style.left = `${placed.left.toFixed(2)}px`;
      uppiesHeart.style.top = `${placed.top.toFixed(2)}px`;
      uppiesHeart.style.width = `${placed.width.toFixed(2)}px`;
      uppiesHeart.style.height = `${placed.height.toFixed(2)}px`;
      uppiesHeart.classList.add("is-visible");
    } else {
      uppiesHeart.classList.remove("is-visible");
    }
  } else {
    uppiesHeart.classList.remove("is-visible");
  }
}

function disposeRig(): void {
  if (rig) {
    try {
      rig.dispose();
    } catch (error) {
      console.warn("[overlay] rig dispose failed", error);
    }
    rig = null;
  }
  stageHost.replaceChildren();
}

async function loadModel(): Promise<void> {
  const generation = ++loadGeneration;
  loadError = null;
  loaded = false;
  active = false;
  cancelLoopFrame();
  syncLoader();

  simulation.cancelUppies(now());
  simulation.cancelRice(now());
  hideUppiesOverlay();
  disposeRig();
  if (asset) {
    disposeCharacterAsset(asset);
    asset = null;
  }

  try {
    const nextAsset = await loadCharacterAsset();
    if (generation !== loadGeneration) {
      disposeCharacterAsset(nextAsset);
      return;
    }
    if (!settings.general.enabled) {
      // Switched off while the GLB was decoding: release it and stay light.
      disposeCharacterAsset(nextAsset);
      return;
    }
    asset = nextAsset;
    const canvas = createStageCanvas();
    const scale = simulation.initialized ? simulation.snapshot(now()).scaleFactor : 1;
    rig = new CharacterRig(canvas, asset, settings, scale);
    loaded = true;
    lastSnapshot = null;
    lastDiagState = "";
    syncLoader();
    log("info", `Model loaded. ${rig.rendererInfo.description}`);
    await safeInvoke("report_model_status", { ok: true, message: null });
    sendDiagnostics("model-loaded", rig.rendererInfo.description);
    syncActive();
  } catch (error) {
    if (generation !== loadGeneration) return;
    loaded = false;
    const message =
      error instanceof Error ? error.message : typeof error === "string" ? error : "Unknown model load error";
    loadError = message;
    log("error", `Model load failed: ${message}`);
    syncLoader();
    await safeInvoke("report_model_status", { ok: false, message });
    sendDiagnostics("model-error", message);
  }
}

/**
 * Release the GLB, textures and the WebGL context while the companion is
 * switched off. The overlay window is hidden in that state, so keeping a
 * quarter-gigabyte of GPU surfaces and model data alive bought nothing; it is
 * reloaded lazily the moment she is enabled again.
 */
function unloadModel(): void {
  loadGeneration += 1;
  loaded = false;
  loadError = null;
  active = false;
  cancelLoopFrame();
  pendingCursorMove = null;
  simulation.cancelUppies(now());
  simulation.cancelRice(now());
  hideUppiesOverlay();
  disposeRig();
  if (asset) {
    disposeCharacterAsset(asset);
    asset = null;
  }
  lastSnapshot = null;
  lastDiagState = "";
  syncLoader();
  if (!settings.general.enabled) {
    void safeInvoke("report_model_status", { ok: true, message: null });
  }
  sendDiagnostics("model-unloaded", null);
}

function computeActive(): boolean {
  if (!loaded || rig === null || !settings.general.enabled || !runtime.overlayReady) return false;
  if (!runtime.paused) return true;
  // Paused normally freezes the last frame. When "pause animations when
  // inactive" is turned off, a gentle idle loop keeps breathing and blinking.
  return !settings.performance.pauseWhenInactive;
}

function cancelLoopFrame(): void {
  if (timerHandle) {
    clearTimeout(timerHandle);
    timerHandle = 0;
  }
  if (rafHandle) {
    cancelAnimationFrame(rafHandle);
    rafHandle = 0;
  }
  pendingDueAt = 0;
}

/** Request a frame now, replacing any resting timer that is still waiting. */
function requestLoopFrame(): void {
  if (!active || rafHandle) return;
  if (timerHandle) {
    clearTimeout(timerHandle);
    timerHandle = 0;
  }
  rafHandle = requestAnimationFrame(frame);
}

/** Cut a resting wait short so new input or a state change is answered at once. */
function wakeLoop(): void {
  if (!active || !pendingPacing.resting) return;
  requestLoopFrame();
}

function syncActive(): void {
  syncLoader();
  const next = computeActive();
  if (next === active) return;
  active = next;
  if (active) {
    lastProcessed = now();
    fpsWindowStart = lastProcessed;
    frameCount = 0;
    lastHeartbeatAt = lastProcessed;
    cancelLoopFrame();
    requestLoopFrame();
  } else {
    cancelLoopFrame();
    pendingCursorMove = null;
  }
}

function handleSimEvents(snap: SimulationSnapshot, snapshotTime: number): void {
  const events = simulation.drainEvents();
  for (const event of events) {
    switch (event.type) {
      case "click":
        if (event.label === "left" || event.label === "right" || event.label === "middle") {
          audio.playClick();
        }
        break;
      case "reaction":
        if (event.kind) audio.playReaction(event.kind);
        sendDiagnostics("reaction", event.kind ?? null);
        break;
      case "uppies":
        audio.playUppies();
        sendDiagnostics("uppies", "call");
        break;
      case "rice":
        sendDiagnostics("rice", event.label ?? null);
        break;
      case "sleep":
        audio.playSleep();
        sendDiagnostics("sleep", `idle=${snap.idleSeconds.toFixed(1)}s`);
        break;
      case "wake":
        audio.playWake();
        sendDiagnostics("wake", null);
        break;
      case "pull-release":
        audio.playPullRelease();
        break;
      case "reaction-end":
        break;
    }
  }
  void snapshotTime;
}

function stepFrame(dt: number, timestamp: number): void {
  if (!rig) return;

  if (runtime.paused) {
    // Ambient idle only: position, gaze, following and reactions stay parked.
    pendingCursorMove = null;
    const base = simulation.snapshot(timestamp);
    const ambient: SimulationSnapshot = {
      ...base,
      movingBlend: 0,
      runningBlend: 0,
      sleepBlend: 0,
      playfulBlend: 0,
      uppiesPhase: "off",
      ricePhase: "off",
      reactionKind: null,
      expression: "",
      charSpeedDps: 0,
      pointerSpeedDps: 0,
      accelX: 0,
      accelY: 0,
    };
    lastSnapshot = ambient;
    rig.setMonitorScale(ambient.scaleFactor);
    rig.place(ambient);
    rig.updateAndRender(ambient, dt, timestamp);
    updateUppiesOverlay(ambient, rig);
    return;
  }

  simulation.step(dt, timestamp);
  const snap = simulation.snapshot(timestamp);
  lastSnapshot = snap;
  maybeSwitchMonitor(snap, timestamp);

  handleSimEvents(snap, timestamp);

  const footsteps = rig.consumeFootsteps();
  for (let i = 0; i < footsteps; i += 1) {
    audio.playFootstep(snap.locomotion === "run");
  }

  rig.setMonitorScale(snap.scaleFactor);
  rig.place(snap);
  rig.updateAndRender(snap, dt, timestamp);
  updateUppiesOverlay(snap, rig);
  // Move the stolen OS pointer after the frame has been submitted, so its
  // position and the rig's same-frame anchor land on screen together.
  syncStolenCursor(snap);

  frameCount += 1;
  if (timestamp - fpsWindowStart >= 1000) {
    fps = (frameCount * 1000) / (timestamp - fpsWindowStart);
    frameCount = 0;
    fpsWindowStart = timestamp;
  }

  const diagKey = `${snap.state}|${snap.monitorId}|${snap.playful}|${snap.dragging}|${snap.reactionKind ?? ""}|${snap.reactionTier}|${snap.reactionHeld}|${snap.reactionDrag}`;
  if (diagKey !== lastDiagState) {
    lastDiagState = diagKey;
    sendDiagnostics("state", `${snap.state}/${snap.locomotion}`);
  }
  if (timestamp - lastHeartbeatAt >= 2000) {
    lastHeartbeatAt = timestamp;
    sendDiagnostics("heartbeat", `fps=${fps.toFixed(1)}`);
  }
}

function framePacing(): FramePacing {
  const snap = lastSnapshot;
  const t = now();
  const rest = resolveRestState({
    paused: runtime.paused,
    sleeping: isSettledSleep(snap?.sleeping === true, lastPointerAt, t),
    calmIdle: isCalmIdle(snap, lastPointerAt, t),
  });
  return resolveFramePacing(settings.performance, rest);
}

function scheduleDelayed(delayMs: number): void {
  if (!active || rafHandle || timerHandle) return;
  if (delayMs <= 0) {
    rafHandle = requestAnimationFrame(frame);
    return;
  }
  timerHandle = window.setTimeout(() => {
    timerHandle = 0;
    if (!active || rafHandle) return;
    rafHandle = requestAnimationFrame(frame);
  }, delayMs);
}

/**
 * Render on demand: paint one frame, then park the compositor on a timer until
 * the next frame is due. A permanently running requestAnimationFrame loop made
 * WebView2 composite the transparent monitor-sized overlay on every display
 * refresh (240 Hz) even when she only needed 60 frames or was asleep.
 */
function frame(timestamp: number): void {
  rafHandle = 0;
  if (!active) return;
  const startedAt = now();

  // dt is measured from the previous painted frame; the 150 ms MAX_FRAME_DT
  // covers the 100 ms sleep cadence plus timer/rAF jitter so resting
  // animations keep real time.
  const elapsedMs = Math.max(0, timestamp - lastProcessed);
  const dt = Math.min(elapsedMs / 1000, MAX_FRAME_DT);
  lastProcessed = timestamp;
  stepFrame(dt, timestamp);

  const pacing = framePacing();
  pendingPacing = pacing;
  // rAF timestamps can lag the real callback by a few ms, so schedule from the
  // real clock to keep timer wakeups landing on the intended refresh.
  pendingDueAt = advanceFrameDue(pendingDueAt, startedAt, pacing.intervalMs);
  scheduleDelayed(pendingDueAt - now());
}

function applyRuntime(next: RuntimeStatus): void {
  if (next.paused && !runtime.paused) {
    simulation.cancelUppies(now());
    simulation.cancelRice(now());
    simulation.cancelWatching(now());
    hideUppiesOverlay();
  }
  runtime = next;
  syncActive();
}

function applySettings(next: Settings): void {
  const wasEnabled = settings.general.enabled;
  settings = next;
  simulation.applySettings(next);
  audio.applySettings(next.sound);
  uppiesLayer.classList.toggle("is-reduced-motion", next.performance.reducedMotion);
  if (!next.behavior.clickReactions) {
    simulation.cancelUppies(now());
    simulation.cancelRice(now());
    hideUppiesOverlay();
  } else if (next.behavior.riceIdleFrequency <= 0) {
    simulation.cancelRice(now());
  }
  if (next.behavior.watchingFrequency <= 0) {
    simulation.cancelWatching(now());
  }
  if (rig) {
    const scale = lastSnapshot?.scaleFactor ?? 1;
    rig.applySettings(next, scale);
  }
  if (wasEnabled !== next.general.enabled) {
    if (next.general.enabled) {
      if (!loaded) void loadModel();
      else syncActive();
    } else {
      unloadModel();
    }
    return;
  }
  syncActive();
}

async function registerListeners(): Promise<void> {
  unlisteners.push(
    await listen<Settings>("companion://settings", (event) => {
      applySettings(event.payload);
    }),
  );
  unlisteners.push(
    await listen<RuntimeStatus>("companion://runtime", (event) => {
      applyRuntime(event.payload);
    }),
  );
  unlisteners.push(
    await listen<PointerPayload>("companion://pointer", (event) => {
      const payload = event.payload;
      const ts = now();
      // Stale/out-of-order payloads are ignored by the simulation; they must
      // not reset the resting timer or wake the render loop either.
      if (!simulation.onPointer(payload, ts)) return;
      lastPointerAt = ts;
      if (rig) {
        rig.setMonitorScale(payload.scaleFactor);
      }
      if (!runtime.paused) {
        wakeLoop();
      }
    }),
  );
  unlisteners.push(
    await listen<ActionPayload>("companion://action", (event) => {
      const action = event.payload.action;
      if (action === "restart") {
        simulation.restart(now());
        rig?.restart();
        sendDiagnostics("restart", null);
      } else if (action === "reload") {
        sendDiagnostics("reload-requested", null);
        if (settings.general.enabled) void loadModel();
      }
    }),
  );
}

async function boot(): Promise<void> {
  preloadUppiesArt();
  try {
    const state = await invoke<CompanionState>("get_companion_state");
    settings = state.settings;
    runtime = state.runtime;
    simulation.applySettings(settings);
    audio.applySettings(settings.sound);
    uppiesLayer.classList.toggle("is-reduced-motion", settings.performance.reducedMotion);
  } catch (error) {
    log("warn", `Could not fetch initial state: ${String(error)}`);
  }

  await registerListeners();

  // Show the transparent overlay + subtle loading pill as soon as the page is
  // ready; the 3D character pops in when the local GLB has finished loading.
  await safeInvoke("report_overlay_ready");
  runtime = { ...runtime, overlayReady: true };
  syncActive();
  sendDiagnostics("overlay-ready", `stage=${STAGE_CSS_SIZE}px`);

  if (settings.general.enabled) {
    await loadModel();
  } else {
    // Start light: nothing renders while switched off, so skip decoding the GLB
    // and creating a WebGL context until she is enabled.
    await safeInvoke("report_model_status", { ok: true, message: null });
    syncLoader();
  }
}

window.addEventListener("error", (event) => {
  log("error", `window error: ${event.message}`);
});
window.addEventListener("unhandledrejection", (event) => {
  log("error", `unhandled rejection: ${String(event.reason)}`);
});
window.addEventListener("beforeunload", () => {
  cancelLoopFrame();
  simulation.cancelUppies(now());
  simulation.cancelRice(now());
  for (const unlisten of unlisteners) {
    try {
      unlisten();
    } catch {
      // ignore
    }
  }
  disposeRig();
  if (asset) {
    disposeCharacterAsset(asset);
    asset = null;
  }
  audio.dispose();
});

void boot();
