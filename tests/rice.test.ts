import { describe, expect, it } from "vitest";
import {
  RICE_EAT_END_S,
  RICE_EAT_START_S,
  RICE_FACE_KEYS,
  RICE_FEED_CUTOFF_MS,
  RICE_FEED_MIN_AT_MS,
  RICE_MEAL_CUES,
  RICE_REQUEST_DURATION_MS,
  RICE_THANKS_DURATION_MS,
  riceBiteAt,
  riceMealFace,
} from "../src/character/riceMeal";
import { pickIdleAnimation } from "../src/character/idle";
import { CompanionSimulation, type MonitorFrame } from "../src/character/simulation";
import { DEFAULT_SETTINGS, type PointerPayload, type Settings } from "../src/character/types";

const MONITOR: MonitorFrame = {
  id: "\\\\.\\DISPLAY1",
  x: 0,
  y: 0,
  width: 1920,
  height: 1080,
  scaleFactor: 1,
};

function settingsWith(mutate: (settings: Settings) => void = () => {}): Settings {
  const settings = structuredClone(DEFAULT_SETTINGS);
  // Isolate the Rice bowl request from the other idle asks unless a test
  // explicitly turns them on.
  settings.behavior.uppiesFrequency = 0;
  settings.behavior.cursorStealFrequency = 0;
  settings.behavior.riceIdleFrequency = 1;
  settings.behavior.watchingFrequency = 0;
  settings.behavior.clickReactions = true;
  settings.behavior.idleDelay = 5;
  settings.behavior.sleepDelay = 25;
  mutate(settings);
  return settings;
}

function pointer(
  seq: number,
  cursorX: number,
  cursorY: number,
  overrides: Partial<PointerPayload> = {},
): PointerPayload {
  return {
    seq,
    cursorX,
    cursorY,
    overlayX: MONITOR.x,
    overlayY: MONITOR.y,
    overlayWidth: MONITOR.width,
    overlayHeight: MONITOR.height,
    scaleFactor: MONITOR.scaleFactor,
    monitorId: MONITOR.id,
    monitorX: MONITOR.x,
    monitorY: MONITOR.y,
    monitorWidth: MONITOR.width,
    monitorHeight: MONITOR.height,
    workX: MONITOR.x,
    workY: MONITOR.y,
    workWidth: MONITOR.width,
    workHeight: MONITOR.height - 40,
    clicks: [],
    buttons: [],
    wheelDelta: 0,
    wheelHorizontal: 0,
    dragging: false,
    dtMs: 16,
    ...overrides,
  };
}

function stepTo(sim: CompanionSimulation, now: number, end: number, stepMs = 16): number {
  let t = now;
  while (t < end) {
    const dt = Math.min(stepMs, end - t);
    t += dt;
    sim.step(dt / 1000, t);
  }
  return t;
}

describe("rice idle schedule", () => {
  const riceBehavior = (patch: Partial<Settings["behavior"]> = {}) => ({
    ...structuredClone(DEFAULT_SETTINGS.behavior),
    uppiesFrequency: 0,
    cursorStealFrequency: 0,
    riceIdleFrequency: 1,
    watchingFrequency: 0,
    idleDelay: 5,
    sleepDelay: 20,
    ...patch,
  });

  it("fits the 7.5 s request after idle and before sleep, honoring its switches", () => {
    expect(RICE_REQUEST_DURATION_MS).toBe(7500);
    const plan = pickIdleAnimation({
      nowMs: 5200,
      idleSeconds: 5.2,
      behavior: riceBehavior(),
    });
    expect(plan).not.toBeNull();
    expect(plan!.id).toBe("rice");
    expect(plan!.durationMs).toBe(7500);
    expect(5.2 + plan!.durationMs / 1000).toBeLessThanOrEqual(20);

    expect(
      pickIdleAnimation({
        nowMs: 5200,
        idleSeconds: 5.2,
        behavior: riceBehavior({ riceIdleFrequency: 0 }),
      }),
    ).toBeNull();
    expect(
      pickIdleAnimation({
        nowMs: 5200,
        idleSeconds: 5.2,
        behavior: riceBehavior({ clickReactions: false }),
      }),
    ).toBeNull();
    expect(
      pickIdleAnimation({
        nowMs: 5200,
        idleSeconds: 5.2,
        behavior: riceBehavior(),
        reducedMotion: true,
      }),
    ).toBeNull();
    // idle 12.15 + 7.5 s no longer fits before sleep at 15 s.
    expect(
      pickIdleAnimation({
        nowMs: 12200,
        idleSeconds: 12.2,
        behavior: riceBehavior({ idleDelay: 12, sleepDelay: 15 }),
      }),
    ).toBeNull();
  });
});

describe("rice meal faces", () => {
  it("walks through the asking, scoop, bite, chew, full and empty beats", () => {
    expect(riceMealFace(0)).toBe("ricePlease");
    expect(riceMealFace(0.3)).toBe("riceWow");
    expect(riceMealFace(1)).toBe("riceYay");
    expect(riceMealFace(RICE_EAT_START_S)).toBe("riceScoop");
    expect(riceMealFace(2.4)).toBe("riceBite");
    expect(riceMealFace(2.64)).toBe("riceChew");
    expect(riceMealFace(2.8)).toBe("riceMmm");
    expect(RICE_EAT_END_S).toBe(RICE_MEAL_CUES[RICE_MEAL_CUES.length - 1]);
    expect(riceMealFace(11.7)).toBe("riceFull");
    expect(riceMealFace(13)).toBe("");
    expect(riceBiteAt(1.55)).toEqual({ index: 0, phase: 0 });
    expect(riceBiteAt(11.55)).toEqual({ index: RICE_MEAL_CUES.length - 2, phase: 1 });
    expect(riceBiteAt(13).index).toBe(RICE_MEAL_CUES.length - 2);
    expect(RICE_FACE_KEYS).toContain("ricePlease");
    expect(RICE_FACE_KEYS).toContain("ricePleaseBlink");
    expect(RICE_FACE_KEYS).toContain("riceFull");
    expect(RICE_FACE_KEYS).toHaveLength(9);
  });
});

describe("rice bowl idle interaction", () => {
  it("asks after idle, stays planted when the cursor moves, and serves on left click", () => {
    const sim = new CompanionSimulation(settingsWith());
    let now = 0;
    sim.onPointer(pointer(1, 700, 500), now);
    now = stepTo(sim, now, 5250);
    const asking = sim.snapshot(now);
    expect(asking.ricePhase).toBe("asking");
    expect(asking.state).toBe("reacting");
    expect(asking.reactionKind).toBeNull();

    const heldX = asking.charX;
    const heldY = asking.charY;
    now += 16;
    sim.onPointer(pointer(2, 1360, 760), now);
    now = stepTo(sim, now, now + 320);
    const during = sim.snapshot(now);
    expect(during.ricePhase).toBe("asking");
    expect(Math.hypot(during.charX - heldX, during.charY - heldY)).toBeLessThan(2);

    const clickAt = now + 16;
    sim.onPointer(pointer(3, 1360, 760, { clicks: ["left"], buttons: [] }), clickAt);
    const fed = sim.snapshot(clickAt);
    expect(fed.ricePhase).toBe("thanks");
    expect(fed.reactionKind).toBeNull();
    const events = sim.drainEvents();
    expect(events.some((event) => event.type === "rice" && event.label === "feed")).toBe(true);

    // Clicks and scrolling during the meal are ignored rather than interrupting her.
    now = stepTo(sim, clickAt, clickAt + 2600);
    expect(sim.snapshot(now).ricePhase).toBe("thanks");
    expect(sim.snapshot(now).reactionKind).toBeNull();
    const lunchClick = now + 16;
    sim.onPointer(pointer(4, 500, 300, { clicks: ["left"], buttons: [] }), lunchClick);
    expect(sim.snapshot(lunchClick).ricePhase).toBe("thanks");
    expect(sim.snapshot(lunchClick).reactionKind).toBeNull();
    const rightDown = lunchClick + 16;
    sim.onPointer(pointer(5, 500, 300, { clicks: ["right"], buttons: ["right"] }), rightDown);
    now = stepTo(sim, rightDown, rightDown + 60);
    const afterInputs = now + 32;
    sim.onPointer(pointer(6, 500, 300, { buttons: [] }), now + 16);
    sim.onPointer(pointer(7, 500, 300, { wheelDelta: 1 }), afterInputs);
    expect(sim.snapshot(afterInputs).ricePhase).toBe("thanks");
    expect(sim.snapshot(afterInputs).reactionKind).toBeNull();

    now = stepTo(sim, afterInputs, clickAt + RICE_THANKS_DURATION_MS - 100);
    expect(sim.snapshot(now).ricePhase).toBe("thanks");
    now = stepTo(sim, now, clickAt + RICE_FEED_MIN_AT_MS + RICE_THANKS_DURATION_MS + 100);
    expect(sim.snapshot(now).ricePhase).toBe("off");
    expect(sim.snapshot(now).reactionKind).toBeNull();
    expect(sim.drainEvents().some((event) => event.type === "rice" && event.label === "fed")).toBe(
      true,
    );
  });

  it("times out an ignored empty bowl request", () => {
    const sim = new CompanionSimulation(settingsWith());
    let now = 0;
    sim.onPointer(pointer(1, 700, 500), now);
    now = stepTo(sim, now, 5250);
    expect(sim.snapshot(now).ricePhase).toBe("asking");
    now = stepTo(sim, now, 5200 + RICE_REQUEST_DURATION_MS + 100);
    expect(sim.snapshot(now).ricePhase).toBe("off");
    expect(sim.snapshot(now).reactionKind).toBeNull();
    const events = sim.drainEvents();
    expect(events.some((event) => event.type === "rice" && event.label === "ask")).toBe(true);
    expect(events.some((event) => event.type === "rice" && event.label === "timeout")).toBe(true);
    expect(RICE_FEED_CUTOFF_MS).toBeLessThan(RICE_REQUEST_DURATION_MS);
  });

  it("cancels the request into Uppies when right-click is held", () => {
    const sim = new CompanionSimulation(settingsWith());
    let now = 0;
    sim.onPointer(pointer(1, 700, 500), now);
    now = stepTo(sim, now, 5250);
    expect(sim.snapshot(now).ricePhase).toBe("asking");
    const downAt = now + 16;
    sim.onPointer(pointer(2, 700, 500, { clicks: ["right"], buttons: ["right"] }), downAt);
    now = stepTo(sim, downAt, downAt + 360);
    const snap = sim.snapshot(now);
    expect(snap.ricePhase).toBe("off");
    expect(snap.uppiesPhase).toBe("calling");
    expect(snap.reactionKind).toBeNull();
    expect(sim.drainEvents().some((event) => event.type === "rice" && event.label === "cancelled")).toBe(
      true,
    );
  });

  it("stays off when the Rice bowl idle is disabled", () => {
    const sim = new CompanionSimulation(
      settingsWith((settings) => {
        settings.behavior.riceIdleFrequency = 0;
      }),
    );
    let now = 0;
    sim.onPointer(pointer(1, 700, 500), now);
    now = stepTo(sim, now, 14_000);
    expect(sim.snapshot(now).ricePhase).toBe("off");
    expect(sim.snapshot(now).reactionKind).toBeNull();
  });

  it("rotates between the Uppies ask and the Rice bowl ask across idle stretches", () => {
    const sim = new CompanionSimulation(
      settingsWith((settings) => {
        settings.behavior.uppiesFrequency = 1;
        settings.behavior.sleepDelay = 30;
      }),
      () => 0,
    );
    let now = 0;
    sim.onPointer(pointer(1, 700, 500), now);
    now = stepTo(sim, now, 5250);
    expect(sim.snapshot(now).uppiesPhase).toBe("idle");
    expect(sim.snapshot(now).ricePhase).toBe("off");

    now = stepTo(sim, now, 12_350);
    expect(sim.snapshot(now).uppiesPhase).toBe("off");
    expect(sim.snapshot(now).ricePhase).toBe("asking");

    now = stepTo(sim, now, 12_350 + RICE_REQUEST_DURATION_MS + 200);
    expect(sim.snapshot(now).ricePhase).toBe("off");
  });
});
