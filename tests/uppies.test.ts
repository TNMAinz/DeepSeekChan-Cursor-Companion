import { describe, expect, it } from "vitest";
import {
  DEFAULT_UPPIES_RELEASE_VARIATION,
  UPPIES_FREQUENCY_DEFAULT,
  UPPIES_FREQUENCY_MAX,
  UPPIES_FREQUENCY_MIN,
  UPPIES_IDLE_COOLDOWN_MS,
  UPPIES_IDLE_DURATION_MS,
  UPPIES_PREVIEW_DURATION_MS,
  UPPIES_REASK_GAP_MS,
  UPPIES_SKIP_MS,
  clampUppiesFrequency,
  makeUppiesReleaseVariation,
  placeUppiesCloud,
  placeUppiesHeart,
  uppiesIdleCancelCooldownMs,
  uppiesIdleReaskMs,
  uppiesOverlayArt,
  uppiesPreviewAt,
} from "../src/character/uppies";
import { GALLERY_REACTIONS } from "../src/character/reactions";
import { IDLE_ENTER_DELAY_S, pickIdleAnimation } from "../src/character/idle";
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
  // The long screen-watching idle has its own test file; keep these Uppies
  // tests focused on the Uppies request and frequency behavior.
  settings.behavior.watchingFrequency = 0;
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

describe("uppies idle schedule", () => {
  const isolatedBehavior = (patch: Partial<Settings["behavior"]> = {}) => ({
    ...structuredClone(DEFAULT_SETTINGS.behavior),
    cursorStealFrequency: 0,
    riceIdleFrequency: 0,
    watchingFrequency: 0,
    ...patch,
  });

  it("asks for the full three seconds once playful idle starts", () => {
    expect(UPPIES_IDLE_DURATION_MS).toBe(3000);
    const behavior = isolatedBehavior({ idleDelay: 5, sleepDelay: 20 });
    const enterAt = 5 + IDLE_ENTER_DELAY_S;
    expect(
      pickIdleAnimation({ nowMs: 5000, idleSeconds: enterAt - 0.01, behavior }),
    ).toBeNull();
    const plan = pickIdleAnimation({ nowMs: 5200, idleSeconds: 5.2, behavior });
    expect(plan).not.toBeNull();
    expect(plan!.id).toBe("uppies");
    expect(plan!.durationMs).toBe(3000);
    expect(5.2 + plan!.durationMs / 1000).toBeLessThan(20);
  });

  it("skips the ask when the nap leaves no room for the full three seconds", () => {
    expect(
      pickIdleAnimation({
        nowMs: 5200,
        idleSeconds: 5.2,
        behavior: isolatedBehavior({ idleDelay: 5, sleepDelay: 6 }),
      }),
    ).toBeNull();
    expect(
      pickIdleAnimation({
        nowMs: 5200,
        idleSeconds: 5.2,
        behavior: isolatedBehavior({ idleDelay: 5, sleepDelay: 9 }),
      }),
    ).toMatchObject({ id: "uppies", durationMs: 3000 });
  });

  it("turns idle requests off when the frequency is zero", () => {
    expect(
      pickIdleAnimation({
        nowMs: 5200,
        idleSeconds: 5.2,
        behavior: isolatedBehavior({ idleDelay: 5, sleepDelay: 20, uppiesFrequency: 0 }),
      }),
    ).toBeNull();
  });
});

describe("uppies idle frequency", () => {
  it("clamps the multiplier and scales the reask/cancel cooldowns", () => {
    expect(clampUppiesFrequency(undefined)).toBe(UPPIES_FREQUENCY_DEFAULT);
    expect(clampUppiesFrequency(99)).toBe(UPPIES_FREQUENCY_MAX);
    expect(clampUppiesFrequency(-1)).toBe(UPPIES_FREQUENCY_MIN);
    expect(clampUppiesFrequency(Number.NaN)).toBe(UPPIES_FREQUENCY_MIN);
    expect(uppiesIdleReaskMs(1)).toBe(UPPIES_REASK_GAP_MS);
    expect(uppiesIdleReaskMs(2)).toBe(UPPIES_REASK_GAP_MS / 2);
    expect(uppiesIdleReaskMs(0)).toBe(0);
    expect(uppiesIdleCancelCooldownMs(1)).toBe(UPPIES_IDLE_COOLDOWN_MS);
    expect(uppiesIdleCancelCooldownMs(2.5)).toBeCloseTo(UPPIES_IDLE_COOLDOWN_MS / 2.5);
    expect(uppiesIdleCancelCooldownMs(0)).toBe(0);
  });

  it("asks repeatedly more often at a lively frequency and never when off", () => {
    const countIdleAsks = (settings: Settings, untilMs: number): number => {
      const sim = new CompanionSimulation(settings);
      sim.onPointer(pointer(1, 700, 500), 0);
      let now = 0;
      let previous = "off";
      let asks = 0;
      while (now < untilMs) {
        now += 16;
        sim.step(0.016, now);
        const phase = sim.snapshot(now).uppiesPhase;
        if (phase === "idle" && previous !== "idle") asks += 1;
        previous = phase;
      }
      return asks;
    };
    const base = settingsWith((s) => {
      s.behavior.idleDelay = 1;
      s.behavior.sleepDelay = 30;
      // This test measures Uppies' own frequency in isolation.
      s.behavior.cursorStealFrequency = 0;
      s.behavior.riceIdleFrequency = 0;
    });
    const defaultAsks = countIdleAsks(base, 28_000);
    const high = structuredClone(base);
    high.behavior.uppiesFrequency = 2.5;
    const highAsks = countIdleAsks(high, 28_000);
    const off = structuredClone(base);
    off.behavior.uppiesFrequency = 0;
    const offAsks = countIdleAsks(off, 12_000);
    expect(defaultAsks).toBeGreaterThanOrEqual(3);
    expect(highAsks).toBeGreaterThan(defaultAsks);
    expect(offAsks).toBe(0);
  });
});

describe("uppies idle ask", () => {
  it("keeps asking without following or cancelling when the cursor moves", () => {
    const sim = new CompanionSimulation(
      settingsWith((s) => {
        s.behavior.idleDelay = 1;
        s.behavior.sleepDelay = 20;
        s.behavior.cursorStealFrequency = 0;
        s.behavior.riceIdleFrequency = 0;
      }),
    );
    sim.onPointer(pointer(1, 700, 500), 0);
    let now = stepTo(sim, 0, 1300);
    const before = sim.snapshot(now);
    expect(before.uppiesPhase).toBe("idle");
    expect(before.expression).toBe("uppiesWait");

    const heldX = before.charX;
    const heldY = before.charY;
    now += 16;
    sim.onPointer(pointer(2, 1400, 780), now);
    now = stepTo(sim, now, now + 1600);
    const during = sim.snapshot(now);
    expect(during.uppiesPhase).toBe("idle");
    expect(during.expression).toBe("uppiesWait");
    expect(Math.hypot(during.charX - heldX, during.charY - heldY)).toBeLessThan(2);

    // Still asking just before the full three seconds are over, then it ends.
    now = stepTo(sim, now, 4050);
    expect(sim.snapshot(now).uppiesPhase).toBe("idle");
    now = stepTo(sim, now, 4350);
    expect(sim.snapshot(now).uppiesPhase).toBe("off");

    // With the request over she resumes following the new cursor position.
    const endedX = sim.snapshot(now).charX;
    now = stepTo(sim, now, now + 600);
    expect(Math.abs(sim.snapshot(now).charX - endedX)).toBeGreaterThan(10);
  });

  it("accepts a left click or hold while asking just like the right button", () => {
    const sim = new CompanionSimulation(
      settingsWith((s) => {
        s.behavior.idleDelay = 1;
        s.behavior.sleepDelay = 20;
        s.behavior.cursorStealFrequency = 0;
        s.behavior.riceIdleFrequency = 0;
      }),
    );
    sim.onPointer(pointer(1, 700, 500), 0);
    let now = stepTo(sim, 0, 1300);
    expect(sim.snapshot(now).uppiesPhase).toBe("idle");

    const downAt = now + 16;
    sim.onPointer(
      pointer(2, 700, 500, { clicks: ["left"], buttons: ["left"], dragging: true }),
      downAt,
    );
    const accepted = sim.snapshot(downAt);
    expect(accepted.uppiesPhase).toBe("calling");
    expect(accepted.expression).toBe("uppies");
    expect(accepted.reactionKind).toBeNull();

    now = stepTo(sim, downAt, downAt + 1040);
    expect(sim.snapshot(now).uppiesPhase).toBe("happy");
    expect(sim.snapshot(now).expression).toBe("uppiesJoy");

    const releaseAt = now + 16;
    sim.onPointer(pointer(3, 700, 500, { buttons: [] }), releaseAt);
    const released = sim.snapshot(releaseAt);
    expect(released.uppiesPhase).toBe("skip");
    expect(released.expression).toBe("uppiesJoy");

    now = stepTo(sim, releaseAt, releaseAt + UPPIES_SKIP_MS + 100);
    const after = sim.snapshot(now);
    expect(after.uppiesPhase).toBe("off");
    expect(after.expression).not.toBe("uppiesJoy");
  });

  it("accepts a quick synthetic left click while asking and skips happily", () => {
    const sim = new CompanionSimulation(
      settingsWith((s) => {
        s.behavior.idleDelay = 1;
        s.behavior.sleepDelay = 20;
        s.behavior.cursorStealFrequency = 0;
        s.behavior.riceIdleFrequency = 0;
      }),
    );
    sim.onPointer(pointer(1, 700, 500), 0);
    let now = stepTo(sim, 0, 1300);
    expect(sim.snapshot(now).uppiesPhase).toBe("idle");

    sim.onPointer(
      pointer(2, 700, 500, { clicks: ["left"], buttons: [] }),
      now + 16,
    );
    now = stepTo(sim, now + 16, now + 32);
    const skip = sim.snapshot(now);
    expect(skip.uppiesPhase).toBe("skip");
    expect(skip.expression).toBe("uppiesJoy");
    expect(skip.reactionKind).toBeNull();
  });
});

describe("uppies right-button interaction", () => {
  it("keeps a short right tap as slapRight", () => {
    const sim = new CompanionSimulation(settingsWith());
    sim.onPointer(pointer(1, 700, 500), 0);
    sim.step(0.016, 16);
    sim.onPointer(pointer(2, 700, 500, { clicks: ["right"], buttons: ["right"] }), 20);
    sim.step(0.016, 36);
    sim.onPointer(pointer(3, 700, 500, { buttons: [] }), 120);
    const snap = sim.snapshot(120);
    expect(snap.reactionKind).toBe("slapRight");
    expect(snap.expression).toBe("pout");
  });

  it("calls, holds on the happy animation, then skips happily for three seconds on release", () => {
    const sim = new CompanionSimulation(settingsWith());
    sim.onPointer(pointer(1, 700, 500), 0);
    sim.step(0.016, 16);
    sim.onPointer(pointer(2, 700, 500, { clicks: ["right"], buttons: ["right"] }), 20);
    let now = stepTo(sim, 20, 320);
    const calling = sim.snapshot(now);
    expect(calling.reactionKind).toBeNull();
    expect(calling.uppiesPhase).toBe("calling");
    expect(calling.expression).toBe("uppies");

    now = stepTo(sim, now, 1040);
    const happy = sim.snapshot(now);
    expect(happy.uppiesPhase).toBe("happy");
    expect(happy.expression).toBe("uppiesJoy");
    expect(happy.state).toBe("reacting");

    // Repeated frame updates while the right button stays held keep the happy beat.
    now = stepTo(sim, now, 1500);
    const beforeRelease = sim.snapshot(now);
    expect(beforeRelease.uppiesPhase).toBe("happy");
    expect(beforeRelease.expression).toBe("uppiesJoy");

    const releaseAt = now + 16;
    sim.onPointer(pointer(3, 700, 500, { buttons: [] }), releaseAt);
    const released = sim.snapshot(releaseAt);
    expect(released.uppiesPhase).toBe("skip");
    expect(released.expression).toBe("uppiesJoy");

    now = stepTo(sim, releaseAt, releaseAt + 1500);
    const skipping = sim.snapshot(now);
    expect(skipping.uppiesPhase).toBe("skip");
    expect(skipping.locomotion).toBe("walk");
    expect(skipping.movingBlend).toBeGreaterThan(0.5);
    expect(skipping.state).toBe("walking");
    expect(
      Math.hypot(skipping.charX - beforeRelease.charX, skipping.charY - beforeRelease.charY),
    ).toBeGreaterThan(30);

    now = stepTo(sim, now, releaseAt + UPPIES_SKIP_MS + 100);
    const after = sim.snapshot(now);
    expect(UPPIES_SKIP_MS).toBe(3000);
    expect(after.uppiesPhase).toBe("off");
    expect(after.expression).not.toBe("uppiesJoy");
  });

  it("releasing during the call still starts the happy skip-walk", () => {
    const sim = new CompanionSimulation(settingsWith());
    sim.onPointer(pointer(1, 700, 500), 0);
    sim.step(0.016, 16);
    sim.onPointer(pointer(2, 700, 500, { clicks: ["right"], buttons: ["right"] }), 20);
    const now = stepTo(sim, 20, 360);
    expect(sim.snapshot(now).uppiesPhase).toBe("calling");
    const releaseAt = now + 16;
    sim.onPointer(pointer(3, 700, 500, { buttons: [] }), releaseAt);
    expect(sim.snapshot(releaseAt).uppiesPhase).toBe("skip");
    expect(sim.snapshot(releaseAt).expression).toBe("uppiesJoy");
  });

  it("cancels a pending call on another button and cooldown-blocks idle requests", () => {
    const sim = new CompanionSimulation(settingsWith());
    sim.onPointer(pointer(1, 700, 500), 0);
    sim.step(0.016, 16);
    sim.onPointer(pointer(2, 700, 500, { clicks: ["right"], buttons: ["right"] }), 20);
    const now = stepTo(sim, 20, 360);
    expect(sim.snapshot(now).uppiesPhase).toBe("calling");
    sim.onPointer(pointer(3, 700, 500, { clicks: ["left"], buttons: [] }), now + 16);
    const cancelled = sim.snapshot(now + 16);
    expect(cancelled.uppiesPhase).toBe("off");
    expect(cancelled.expression).not.toBe("uppies");
    expect(UPPIES_IDLE_COOLDOWN_MS).toBeGreaterThan(0);
  });

  it("shows the Uppies cloud only during the idle ask", () => {
    expect(uppiesOverlayArt("idle")).toEqual({ cloud: true, heart: false });
    expect(uppiesOverlayArt("calling")).toEqual({ cloud: false, heart: false });
    expect(uppiesOverlayArt("happy")).toEqual({ cloud: false, heart: true });
    expect(uppiesOverlayArt("skip")).toEqual({ cloud: false, heart: false });
    expect(uppiesOverlayArt("off")).toEqual({ cloud: false, heart: false });
  });
});

describe("uppies gallery preview", () => {
  it("walks through the ask, call, happy and skip beats", () => {
    expect(uppiesPreviewAt(0)).toMatchObject({ phase: "idle", expression: "uppiesWait" });
    expect(uppiesPreviewAt(2999).phase).toBe("idle");
    expect(uppiesPreviewAt(3000)).toMatchObject({ phase: "calling", expression: "uppies" });
    expect(uppiesPreviewAt(3700)).toMatchObject({ phase: "happy", expression: "uppiesJoy" });
    expect(uppiesPreviewAt(4800).phase).toBe("skip");
    expect(uppiesPreviewAt(UPPIES_PREVIEW_DURATION_MS).phase).toBe("skip");
    expect(UPPIES_PREVIEW_DURATION_MS).toBeGreaterThan(4800);
    expect(GALLERY_REACTIONS.find((reaction) => reaction.id === "uppies")).toMatchObject({
      label: "Uppies",
      durationMs: UPPIES_PREVIEW_DURATION_MS,
    });
  });
});

describe("uppies release variation", () => {
  it("rolls fresh hop/bounce proportions and can lead with either leg", () => {
    const seeds = [0, 0.15, 0.3, 0.45, 0.6, 0.75, 0.9, 0.99];
    const rolls = seeds.map((seed) => makeUppiesReleaseVariation(() => seed));
    expect(new Set(rolls.map((roll) => `${roll.hopHeight}-${roll.cadence}-${roll.lead}`)).size).toBeGreaterThan(1);
    expect(new Set(rolls.map((roll) => roll.lead))).toEqual(new Set([1, -1]));
    for (const roll of rolls) {
      expect(roll.hopHeight).toBeGreaterThanOrEqual(0.72);
      expect(roll.hopHeight).toBeLessThanOrEqual(1.3);
      expect(roll.cadence).toBeGreaterThanOrEqual(0.86);
      expect(roll.cadence).toBeLessThanOrEqual(1.14);
      expect(roll.swing).toBeGreaterThanOrEqual(0.8);
      expect(roll.swing).toBeLessThanOrEqual(1.22);
      expect(roll.bounce).toBeGreaterThanOrEqual(0.8);
      expect(roll.bounce).toBeLessThanOrEqual(1.22);
      expect(roll.roll).toBeGreaterThanOrEqual(0.8);
      expect(roll.roll).toBeLessThanOrEqual(1.22);
      expect(roll.tail).toBeGreaterThanOrEqual(0.9);
      expect(roll.tail).toBeLessThanOrEqual(1.12);
      expect(roll.lean).toBeGreaterThanOrEqual(0.85);
      expect(roll.lean).toBeLessThanOrEqual(1.15);
    }
    expect(DEFAULT_UPPIES_RELEASE_VARIATION).toEqual({
      hopHeight: 1,
      cadence: 1,
      swing: 1,
      bounce: 1,
      roll: 1,
      tail: 1,
      lean: 1,
      lead: 1,
    });
  });
});

describe("uppies cloud and heart placement", () => {
  const bounds = { left: 0, right: 1920, top: 0, bottom: 1080 };

  it("places the cloud above her head with the matching tail side", () => {
    const center = placeUppiesCloud({ x: 960, y: 400, halfWidth: 60 }, bounds);
    expect(center).not.toBeNull();
    expect(center!.tail).toBe("left");
    expect(center!.top + center!.height).toBeLessThan(400);
    expect(center!.left).toBeGreaterThanOrEqual(0);
    expect(center!.left + center!.width).toBeLessThanOrEqual(1920);
  });

  it("flips the tail when the right edge crowds the bubble", () => {
    const rightEdge = placeUppiesCloud({ x: 1860, y: 400, halfWidth: 50 }, bounds);
    expect(rightEdge).not.toBeNull();
    expect(rightEdge!.tail).toBe("right");
    expect(rightEdge!.left + rightEdge!.width).toBeLessThanOrEqual(1920);
  });

  it("drops the heart beside the head when there is no room above", () => {
    const top = placeUppiesHeart({ x: 960, y: 80, halfWidth: 60 }, bounds);
    expect(top).not.toBeNull();
    expect(top!.left).toBeGreaterThanOrEqual(0);
    expect(top!.left + top!.width).toBeLessThanOrEqual(1920);
    expect(top!.top).toBeGreaterThanOrEqual(0);
    expect(top!.top + top!.height).toBeLessThanOrEqual(1080);
  });
});
