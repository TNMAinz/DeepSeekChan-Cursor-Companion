import { describe, expect, it } from "vitest";
import {
  IDLE_FPS_CAP,
  POINTER_GRACE_MS,
  SLEEP_FPS_CAP,
  advanceFrameDue,
  isCalmIdle,
  isSettledSleep,
  resolveFramePacing,
  resolveRestState,
  type IdlePoseSnapshot,
} from "../src/overlay/framePacing";

const perf = (overrides: Partial<{ fpsLimit: number; lowPowerMode: boolean }> = {}) => ({
  fpsLimit: 60,
  lowPowerMode: false,
  ...overrides,
});

const idlePose = (overrides: Partial<IdlePoseSnapshot> = {}): IdlePoseSnapshot => ({
  state: "idle",
  reactionKind: null,
  shoeOut: false,
  dragging: false,
  movingBlend: 0,
  ...overrides,
});

describe("resolveFramePacing", () => {
  it("runs active motion at the configured limit", () => {
    expect(resolveFramePacing(perf(), "active")).toEqual({
      fps: 60,
      intervalMs: 1000 / 60,
      resting: false,
    });
  });

  it("caps calm idle and paused ambient loops below the awake rate", () => {
    const idle = resolveFramePacing(perf(), "idle");
    expect(idle.fps).toBe(IDLE_FPS_CAP);
    expect(idle.resting).toBe(true);
    expect(resolveFramePacing(perf(), "paused")).toEqual(idle);
  });

  it("caps sleeping below the idle cadence", () => {
    const sleep = resolveFramePacing(perf(), "sleeping");
    expect(sleep.fps).toBe(SLEEP_FPS_CAP);
    expect(sleep.resting).toBe(true);
    expect(sleep.fps).toBeLessThan(IDLE_FPS_CAP);
  });

  it("never raises a lower user FPS limit or the low-power cap", () => {
    expect(resolveFramePacing(perf({ fpsLimit: 15 }), "idle").fps).toBe(15);
    expect(resolveFramePacing(perf({ fpsLimit: 8 }), "sleeping").fps).toBe(8);
    expect(resolveFramePacing(perf({ fpsLimit: 120, lowPowerMode: true }), "active").fps).toBe(30);
    expect(resolveFramePacing(perf({ fpsLimit: 120, lowPowerMode: true }), "sleeping").fps).toBe(
      SLEEP_FPS_CAP,
    );
  });

  it("falls back to 60 FPS when the limit is not finite", () => {
    expect(resolveFramePacing(perf({ fpsLimit: Number.NaN }), "active").fps).toBe(60);
  });
});

describe("resolveRestState", () => {
  it("prioritises paused, then sleeping, then calm idle", () => {
    expect(resolveRestState({ paused: true, sleeping: true, calmIdle: true })).toBe("paused");
    expect(resolveRestState({ paused: false, sleeping: true, calmIdle: true })).toBe("sleeping");
    expect(resolveRestState({ paused: false, sleeping: false, calmIdle: true })).toBe("idle");
    expect(resolveRestState({ paused: false, sleeping: false, calmIdle: false })).toBe("active");
  });
});

describe("isCalmIdle", () => {
  const now = 10_000;

  it("is true only for a settled idle pose long after the last pointer event", () => {
    expect(isCalmIdle(null, now - 5000, now)).toBe(false);
    expect(isCalmIdle(idlePose(), now - POINTER_GRACE_MS - 1, now)).toBe(true);
  });

  it("stays active while the pointer moved within the grace window", () => {
    expect(isCalmIdle(idlePose(), now - POINTER_GRACE_MS, now)).toBe(false);
    expect(isCalmIdle(idlePose(), now - 10, now)).toBe(false);
  });

  it("stays active for moving, reacting, dragging or shoe states", () => {
    expect(isCalmIdle(idlePose({ movingBlend: 0.06 }), now - 5000, now)).toBe(false);
    expect(isCalmIdle(idlePose({ reactionKind: "slap" }), now - 5000, now)).toBe(false);
    expect(isCalmIdle(idlePose({ state: "walking" }), now - 5000, now)).toBe(false);
    expect(isCalmIdle(idlePose({ state: "reacting" }), now - 5000, now)).toBe(false);
    expect(isCalmIdle(idlePose({ state: "sleeping" }), now - 5000, now)).toBe(false);
    expect(isCalmIdle(idlePose({ dragging: true }), now - 5000, now)).toBe(false);
    expect(isCalmIdle(idlePose({ shoeOut: true }), now - 5000, now)).toBe(false);
  });
});

describe("isSettledSleep", () => {
  it("only settles into the sleep cadence after the pointer has been still", () => {
    expect(isSettledSleep(true, 10_000 - POINTER_GRACE_MS - 1, 10_000)).toBe(true);
    expect(isSettledSleep(true, 10_000 - 10, 10_000)).toBe(false);
    expect(isSettledSleep(false, 10_000 - 5000, 10_000)).toBe(false);
  });
});

describe("advanceFrameDue", () => {
  it("anchors the first frame (or a frame after a reset) from its start time", () => {
    expect(advanceFrameDue(0, 1000, 16.67)).toBeCloseTo(1016.67, 5);
  });

  it("stays phase-locked when a frame runs slightly late so lateness does not add up", () => {
    // Frame was due at 1016.67 and ran 1.5 ms late; the next deadline stays on grid.
    expect(advanceFrameDue(1016.67, 1018.17, 16.67)).toBeCloseTo(1033.34, 5);
  });

  it("re-anchors after an early wakeup instead of keeping the resting deadline", () => {
    // Resting idle frame was due at 1033.34 but pointer input woke the loop at 1010.
    expect(advanceFrameDue(1033.34, 1010, 16.67)).toBeCloseTo(1026.67, 5);
  });

  it("re-anchors after a long stall or render overrun instead of bursting catch-up frames", () => {
    expect(advanceFrameDue(1016.67, 1050, 16.67)).toBeCloseTo(1066.67, 5);
    // A stall longer than half a frame interval re-anchors too.
    expect(advanceFrameDue(1016.67, 1027, 16.67)).toBeCloseTo(1043.67, 5);
  });

  it("follows cadence changes on the grid (idle to active and back)", () => {
    // Was due at 1033.34 (idle 20 FPS) and ran on time; waking switches to 60 FPS.
    expect(advanceFrameDue(1033.34, 1033.6, 16.67)).toBeCloseTo(1050.01, 5);
    // Active 60 FPS frame ran on time; settling switches to idle 20 FPS.
    expect(advanceFrameDue(1050.01, 1050.4, 1000 / 20)).toBeCloseTo(1050.01 + 1000 / 20, 5);
  });
});
