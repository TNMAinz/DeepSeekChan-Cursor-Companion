import { describe, expect, it } from "vitest";
import { IDLE_ANIMATIONS, pickIdleAnimation } from "../src/character/idle";
import { CompanionSimulation, characterBounds, type MonitorFrame } from "../src/character/simulation";
import { DEFAULT_SETTINGS, type PointerPayload, type Settings } from "../src/character/types";
import {
  WATCHING_SIT_DROP_RATIO,
  WATCHING_WATCH_MS,
  watchingBackYaw,
  watchingCornerFor,
} from "../src/character/watching";

const MONITOR: MonitorFrame = {
  id: "\\\\.\\DISPLAY1",
  x: 0,
  y: 0,
  width: 1920,
  height: 1080,
  scaleFactor: 1,
};

function watchingSettings(mutate: (settings: Settings) => void = () => {}): Settings {
  const settings = structuredClone(DEFAULT_SETTINGS);
  settings.behavior.uppiesFrequency = 0;
  settings.behavior.cursorStealFrequency = 0;
  settings.behavior.riceIdleFrequency = 0;
  settings.behavior.watchingFrequency = 1;
  settings.behavior.idleDelay = 1;
  settings.behavior.sleepDelay = 45;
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

describe("watching idle helpers", () => {
  it("registers Watching as a frequency-driven idle with a 20 s seated watch", () => {
    const spec = IDLE_ANIMATIONS.find((item) => item.id === "watching");
    expect(spec).toBeDefined();
    expect(spec?.frequencyKey).toBe("watchingFrequency");
    expect(DEFAULT_SETTINGS.behavior.watchingFrequency).toBe(1);
    expect(WATCHING_WATCH_MS).toBe(20_000);
    expect(spec?.durationMs).toBeGreaterThanOrEqual(WATCHING_WATCH_MS);
    const plan = pickIdleAnimation({
      nowMs: 5200,
      idleSeconds: 5.2,
      behavior: {
        ...structuredClone(DEFAULT_SETTINGS.behavior),
        uppiesFrequency: 0,
        cursorStealFrequency: 0,
        riceIdleFrequency: 0,
        watchingFrequency: 1,
      },
    });
    expect(plan).toMatchObject({ id: "watching", frequency: 1 });
  });

  it("picks the nearest bottom corner and turns away from the user", () => {
    expect(watchingCornerFor(400, 0, 1920)).toBe("left");
    expect(watchingCornerFor(1500, 0, 1920)).toBe("right");
    expect(watchingBackYaw("left")).toBeGreaterThan(Math.PI * 0.75);
    expect(watchingBackYaw("right")).toBeLessThan(-Math.PI * 0.75);
  });
});

describe("watching idle simulation", () => {
  it("walks to the bottom-left corner, turns her back to the user, sits and watches for 20 s", () => {
    const settings = watchingSettings();
    const sim = new CompanionSimulation(settings);
    let now = 0;
    sim.onPointer(pointer(1, 700, 500), now);
    let sawWalking = false;
    let sawWatching = false;
    let satAt = 0;
    let endedAt = 0;
    let lastElapsed = 0;
    let sitSnap = sim.snapshot(now);
    let watchingYaw = 0;
    const labels: string[] = [];

    for (let i = 0; i < 2200; i += 1) {
      now += 16;
      sim.step(0.016, now);
      const snap = sim.snapshot(now);
      if (snap.watchingPhase === "walking") sawWalking = true;
      if (snap.watchingPhase === "watching") {
        if (!sawWatching) {
          sawWatching = true;
          satAt = now;
          sitSnap = snap;
        }
        watchingYaw = snap.yaw;
        lastElapsed = snap.watchingElapsed;
      }
      for (const event of sim.drainEvents()) {
        if (event.type === "watching" && event.label) labels.push(event.label);
      }
      if (sawWatching && snap.watchingPhase === "off") {
        endedAt = now;
        break;
      }
    }

    expect(sawWalking).toBe(true);
    expect(sawWatching).toBe(true);
    expect(endedAt).toBeGreaterThan(0);
    const bounds = characterBounds(MONITOR, settings.appearance.characterSize);
    const sitDrop = WATCHING_SIT_DROP_RATIO * settings.appearance.characterSize;
    expect(sitSnap.watchingSide).toBe("left");
    expect(sitSnap.charX).toBeCloseTo(bounds.minX, 0);
    expect(sitSnap.charY).toBeCloseTo(bounds.maxY - sitDrop, 0);
    expect(watchingYaw).toBeCloseTo(watchingBackYaw("left"), 1);
    expect(labels).toEqual(["start", "sit", "end"]);
    expect(lastElapsed).toBeGreaterThan(WATCHING_WATCH_MS / 1000 - 0.2);
    expect(lastElapsed).toBeLessThanOrEqual(WATCHING_WATCH_MS / 1000);
    expect(endedAt - satAt).toBeGreaterThanOrEqual(WATCHING_WATCH_MS - 64);
    expect(endedAt - satAt).toBeLessThanOrEqual(WATCHING_WATCH_MS + 80);
  });

  it("picks the bottom-right corner when she starts on the right half of the screen", () => {
    const settings = watchingSettings();
    const sim = new CompanionSimulation(settings);
    let now = 0;
    sim.onPointer(pointer(1, 1500, 500), now);
    let side: string | null = null;
    let yaw = 0;
    for (let i = 0; i < 1400; i += 1) {
      now += 16;
      sim.step(0.016, now);
      const snap = sim.snapshot(now);
      if (snap.watchingPhase === "watching") {
        side = snap.watchingSide;
        // Let her finish turning around after the walk before reading the yaw.
        const settleUntil = now + 800;
        while (now < settleUntil) {
          now += 16;
          sim.step(0.016, now);
        }
        yaw = sim.snapshot(now).yaw;
        break;
      }
    }
    const bounds = characterBounds(MONITOR, settings.appearance.characterSize);
    const sitDrop = WATCHING_SIT_DROP_RATIO * settings.appearance.characterSize;
    const snap = sim.snapshot(now);
    expect(side).toBe("right");
    expect(snap.charX).toBeCloseTo(bounds.maxX, 0);
    expect(snap.charY).toBeCloseTo(bounds.maxY - sitDrop, 0);
    expect(yaw).toBeCloseTo(watchingBackYaw("right"), 1);
  });

  it("stops watching on real input and waits out the cancel cooldown", () => {
    const settings = watchingSettings();
    const sim = new CompanionSimulation(settings);
    let now = 0;
    sim.onPointer(pointer(1, 700, 500), now);
    for (let i = 0; i < 1600 && sim.snapshot(now).watchingPhase !== "watching"; i += 1) {
      now += 16;
      sim.step(0.016, now);
    }
    expect(sim.snapshot(now).watchingPhase).toBe("watching");
    // Give the sit a moment, then move the pointer by hand.
    for (let i = 0; i < 30; i += 1) {
      now += 16;
      sim.step(0.016, now);
    }
    now += 16;
    sim.onPointer(pointer(2, 704, 502), now);
    const cancelled = sim.snapshot(now);
    expect(cancelled.watchingPhase).toBe("off");
    expect(sim.drainEvents().some((event) => event.type === "watching" && event.label === "cancelled")).toBe(true);

    // The 16 s cancel cooldown keeps her from immediately walking back.
    const cancelAt = now;
    for (let i = 0; i < 800; i += 1) {
      now += 16;
      sim.step(0.016, now);
      expect(sim.snapshot(now).watchingPhase).toBe("off");
    }
    expect(now - cancelAt).toBeGreaterThanOrEqual(12_800);
  });

  it("never starts Watching when its frequency is zero", () => {
    const settings = watchingSettings((s) => {
      s.behavior.watchingFrequency = 0;
    });
    const sim = new CompanionSimulation(settings);
    let now = 0;
    sim.onPointer(pointer(1, 700, 500), now);
    let sawWalking = false;
    for (let i = 0; i < 1250; i += 1) {
      now += 16;
      sim.step(0.016, now);
      if (sim.snapshot(now).watchingPhase !== "off") sawWalking = true;
    }
    expect(sawWalking).toBe(false);
  });
});
