import { describe, expect, it } from "vitest";
import {
  IDLE_ANIMATIONS,
  IDLE_GAP_MS,
  IDLE_GAP_S,
  IDLE_ENTER_DELAY_S,
  STEAL_DURATION_MS,
  STEAL_REASK_GAP_MS,
  clampIdleFrequency,
  idleCancelCooldownMs,
  idleFrequency,
  idleReaskMs,
  nextIdleDueAt,
  pickIdleAnimation,
} from "../src/character/idle";
import { CompanionSimulation, type MonitorFrame, type SimulationSnapshot } from "../src/character/simulation";
import { RICE_REQUEST_DURATION_MS, RICE_REASK_GAP_MS } from "../src/character/riceMeal";
import {
  UPPIES_IDLE_COOLDOWN_MS,
  UPPIES_IDLE_DURATION_MS,
  UPPIES_REASK_GAP_MS,
} from "../src/character/uppies";
import {
  WATCHING_CANCEL_COOLDOWN_MS,
  WATCHING_DURATION_MS,
  WATCHING_REASK_GAP_MS,
  WATCHING_WATCH_MS,
} from "../src/character/watching";
import { DEFAULT_SETTINGS, type BehaviorSettings, type PointerPayload, type Settings } from "../src/character/types";

const MONITOR: MonitorFrame = {
  id: "\\\\.\\DISPLAY1",
  x: 0,
  y: 0,
  width: 1920,
  height: 1080,
  scaleFactor: 1,
};

function behaviorWith(patch: Partial<BehaviorSettings> = {}): BehaviorSettings {
  return { ...structuredClone(DEFAULT_SETTINGS.behavior), ...patch };
}

function settingsWith(mutate: (settings: Settings) => void = () => {}): Settings {
  const settings = structuredClone(DEFAULT_SETTINGS);
  mutate(settings);
  return settings;
}

function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x1_0000_0000;
  };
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

describe("idle animation scheduler", () => {
  it("registers every idle moment with its own frequency setting and cadence", () => {
    expect(IDLE_ANIMATIONS.map((spec) => spec.id)).toEqual(["uppies", "steal", "rice", "watching"]);
    expect(new Set(IDLE_ANIMATIONS.map((spec) => spec.frequencyKey)).size).toBe(4);
    expect(IDLE_ANIMATIONS.every((spec) => spec.durationMs > 0 && spec.reaskGapMs > 0)).toBe(true);
    const defaults = behaviorWith();
    expect(defaults.uppiesFrequency).toBe(1);
    expect(defaults.cursorStealFrequency).toBe(1);
    expect(defaults.riceIdleFrequency).toBe(1);
    expect(defaults.watchingFrequency).toBe(1);
    expect(IDLE_ANIMATIONS.find((spec) => spec.id === "watching")?.durationMs).toBe(WATCHING_DURATION_MS);
    expect(WATCHING_DURATION_MS).toBeGreaterThanOrEqual(WATCHING_WATCH_MS);
  });

  it("clamps frequency multipliers and scales each animation's quiet cooldowns", () => {
    expect(clampIdleFrequency(undefined)).toBe(1);
    expect(clampIdleFrequency(99)).toBe(2.5);
    expect(clampIdleFrequency(-1)).toBe(0);
    expect(clampIdleFrequency(Number.NaN)).toBe(0);

    const base = behaviorWith();
    expect(idleFrequency(base, "uppies")).toBe(1);
    expect(idleReaskMs(base, "uppies")).toBe(UPPIES_REASK_GAP_MS);
    expect(idleReaskMs(behaviorWith({ uppiesFrequency: 2 }), "uppies")).toBe(UPPIES_REASK_GAP_MS / 2);
    expect(idleCancelCooldownMs(base, "uppies")).toBe(UPPIES_IDLE_COOLDOWN_MS);
    expect(idleReaskMs(behaviorWith({ cursorStealFrequency: 2.5 }), "steal")).toBe(STEAL_REASK_GAP_MS / 2.5);
    expect(idleReaskMs(behaviorWith({ riceIdleFrequency: 0.5 }), "rice")).toBe(RICE_REASK_GAP_MS / 0.5);
    expect(idleReaskMs(behaviorWith({ riceIdleFrequency: 0 }), "rice")).toBe(0);
    expect(idleFrequency(base, "watching")).toBe(1);
    expect(idleReaskMs(behaviorWith({ watchingFrequency: 2 }), "watching")).toBe(WATCHING_REASK_GAP_MS / 2);
    expect(idleCancelCooldownMs(behaviorWith({ watchingFrequency: 0.5 }), "watching")).toBe(
      WATCHING_CANCEL_COOLDOWN_MS / 0.5,
    );
    expect(idleReaskMs(behaviorWith({ watchingFrequency: 0 }), "watching")).toBe(0);
    expect(nextIdleDueAt(behaviorWith({ uppiesFrequency: 2 }), "uppies", 1000)).toBe(1000 + UPPIES_REASK_GAP_MS / 2);
    expect(nextIdleDueAt(behaviorWith({ uppiesFrequency: 2 }), "uppies", 1000, true)).toBe(
      1000 + UPPIES_IDLE_COOLDOWN_MS / 2,
    );
  });

  it("only starts playful idle moments after the idle delay, outside the gap, and before sleep", () => {
    const base = behaviorWith();
    expect(
      pickIdleAnimation({ nowMs: 5000, idleSeconds: 5 + IDLE_ENTER_DELAY_S - 0.01, behavior: base }),
    ).toBeNull();
    const plan = pickIdleAnimation({ nowMs: 5200, idleSeconds: 5.2, behavior: base, random: () => 0 });
    expect(plan).toMatchObject({ id: "uppies", durationMs: UPPIES_IDLE_DURATION_MS, frequency: 1 });
    // A quiet beat between animations blocks an immediate restart.
    expect(
      pickIdleAnimation({ nowMs: 5200, idleSeconds: 5.2, behavior: base, gapUntilMs: 5450 }),
    ).toBeNull();
    // Only the animation whose cooldown has elapsed is eligible.
    expect(
      pickIdleAnimation({
        nowMs: 5500,
        idleSeconds: 5.2,
        behavior: base,
        dueAt: { uppies: 9000, steal: 3000, rice: 6000, watching: 4000 },
        random: () => 0,
      }),
    ).toMatchObject({ id: "steal", dueAt: 3000 });
    // When several are ready, the random roll chooses among them rather than
    // the one that has waited longest or the first in table order.
    expect(
      pickIdleAnimation({
        nowMs: 10000,
        idleSeconds: 5.2,
        behavior: base,
        dueAt: { uppies: 9000, steal: 12000, rice: 6000, watching: 11000 },
        random: () => 0.99,
      }),
    ).toMatchObject({ id: "rice", dueAt: 6000 });
    expect(
      pickIdleAnimation({
        nowMs: 10000,
        idleSeconds: 5.2,
        behavior: base,
        dueAt: { uppies: 12000, steal: 12000, rice: 12000, watching: 12000 },
      }),
    ).toBeNull();
    // The long watching session can outlast the sleep timer and remains a
    // candidate whenever its cooldown has elapsed alongside the others.
    expect(
      pickIdleAnimation({
        nowMs: 10000,
        idleSeconds: 5.2,
        behavior: base,
        dueAt: { uppies: 7000, steal: 8000, rice: 9000, watching: 2000 },
        random: () => 0.99,
      }),
    ).toMatchObject({ id: "watching", dueAt: 2000 });
    expect(
      pickIdleAnimation({ nowMs: 20000, idleSeconds: 20, behavior: base }),
    ).toBeNull();
  });

  it("picks randomly among every ready animation instead of table order", () => {
    const behavior = behaviorWith({ sleepDelay: 60 });
    const dueAt = { uppies: 1000, steal: 1000, rice: 1000, watching: 1000 };
    const at = (roll: number) =>
      pickIdleAnimation({
        nowMs: 10_000,
        idleSeconds: 5.2,
        behavior,
        dueAt,
        random: () => roll,
      })?.id;
    expect(at(0)).toBe("uppies");
    expect(at(0.25)).toBe("steal");
    expect(at(0.5)).toBe("rice");
    expect(at(0.75)).toBe("watching");
    expect(at(0.999)).toBe("watching");
    // A missing or bad roll falls back safely to the first ready option.
    expect(at(Number.NaN)).toBe("uppies");
  });

  it("honors frequency zero and the Rice bowl's reaction/motion gates", () => {
    // Turn off the other two so each assertion isolates Rice.
    const riceOnly = (patch: Partial<BehaviorSettings> = {}) =>
      behaviorWith({
        uppiesFrequency: 0,
        cursorStealFrequency: 0,
        riceIdleFrequency: 1,
        watchingFrequency: 0,
        ...patch,
      });

    expect(
      pickIdleAnimation({ nowMs: 5200, idleSeconds: 5.2, behavior: riceOnly({ riceIdleFrequency: 0 }) }),
    ).toBeNull();
    expect(
      pickIdleAnimation({ nowMs: 5200, idleSeconds: 5.2, behavior: riceOnly({ clickReactions: false }) }),
    ).toBeNull();
    expect(
      pickIdleAnimation({
        nowMs: 5200,
        idleSeconds: 5.2,
        behavior: riceOnly(),
        reducedMotion: true,
      }),
    ).toBeNull();
    // The full 7.5 s request must fit before the sleep timer, otherwise skip it.
    expect(
      pickIdleAnimation({
        nowMs: 12100,
        idleSeconds: 12.1,
        behavior: riceOnly({ idleDelay: 12, sleepDelay: 15 }),
      }),
    ).toBeNull();
    expect(
      pickIdleAnimation({ nowMs: 5200, idleSeconds: 5.2, behavior: riceOnly({ sleepDelay: 20 }) }),
    ).toMatchObject({ id: "rice", durationMs: RICE_REQUEST_DURATION_MS });
    // Uppies is not gated by click reactions, only an explicitly zero frequency.
    expect(
      pickIdleAnimation({
        nowMs: 5200,
        idleSeconds: 5.2,
        behavior: behaviorWith({
          uppiesFrequency: 1,
          cursorStealFrequency: 0,
          riceIdleFrequency: 0,
          watchingFrequency: 0,
          clickReactions: false,
        }),
      }),
    ).toMatchObject({ id: "uppies" });
    // The pre-sleep fit check also applies to a 3 s Uppies ask.
    expect(
      pickIdleAnimation({
        nowMs: 5200,
        idleSeconds: 5.2,
        behavior: behaviorWith({
          uppiesFrequency: 1,
          cursorStealFrequency: 0,
          riceIdleFrequency: 0,
          watchingFrequency: 0,
          idleDelay: 5,
          sleepDelay: 9,
        }),
      }),
    ).toMatchObject({ id: "uppies" });
    expect(
      pickIdleAnimation({
        nowMs: 5200,
        idleSeconds: 5.2,
        behavior: behaviorWith({
          uppiesFrequency: 1,
          cursorStealFrequency: 0,
          riceIdleFrequency: 0,
          watchingFrequency: 0,
          idleDelay: 5,
          sleepDelay: 8,
        }),
      }),
    ).toBeNull();
  });
});

describe("playful idle rotation", () => {
  function activeIdleNames(snap: SimulationSnapshot): string[] {
    const active: string[] = [];
    if (snap.uppiesPhase === "idle") active.push("uppies");
    if (snap.reactionKind === "steal") active.push("steal");
    if (snap.ricePhase !== "off") active.push("rice");
    if (snap.watchingPhase !== "off") active.push("watching");
    return active;
  }

  it("plays Uppies, cursor-steal, Rice and Watching one at a time, lets each finish, and cycles them by frequency", () => {
    const settings = settingsWith((s) => {
      s.behavior.idleDelay = 1;
      s.behavior.sleepDelay = 70;
      s.behavior.uppiesFrequency = 1;
      s.behavior.cursorStealFrequency = 1;
      s.behavior.riceIdleFrequency = 1;
      s.behavior.watchingFrequency = 1;
      s.behavior.clickReactions = true;
    });
    const sim = new CompanionSimulation(settings, seededRandom(7));
    sim.onPointer(pointer(1, 960, 540), 0);

    interface Run {
      id: string;
      firstAt: number;
      lastAt: number;
    }
    const runs: Run[] = [];
    let current: Run | null = null;
    let overlaps = 0;
    let directSwitches = 0;
    let previousEnd = -Infinity;
    const gaps: number[] = [];
    let startedAt = 0;
    let now = 0;
    const riceEvents: string[] = [];

    while (now < 55_000) {
      now += 16;
      sim.step(0.016, now);
      const snap = sim.snapshot(now);
      const active = activeIdleNames(snap);
      if (active.length > 1) overlaps += 1;
      if (active.length === 0) {
        if (current) {
          runs.push(current);
          current = null;
          previousEnd = now;
        }
      } else {
        const id = active[0];
        if (!current) {
          if (previousEnd > -Infinity) {
            gaps.push(now - previousEnd);
            if (now - previousEnd < IDLE_GAP_MS - 32) directSwitches += 1;
          }
          current = { id, firstAt: now, lastAt: now };
          startedAt += 1;
        } else if (current.id !== id) {
          directSwitches += 1;
          runs.push(current);
          current = { id, firstAt: now, lastAt: now };
        } else {
          current.lastAt = now;
        }
      }
      for (const event of sim.drainEvents()) {
        if (event.type === "rice" && event.label) riceEvents.push(event.label);
      }
    }
    // Ignore a run still in progress when the loop ends, and require all four
    // distinct idle moments to have played and completed at least once.
    // moments to have played and completed at least once.
    expect(overlaps).toBe(0);
    expect(directSwitches).toBe(0);
    expect(startedAt).toBeGreaterThanOrEqual(4);
    const seen = new Set(runs.map((run) => run.id));
    expect(seen).toEqual(new Set(["uppies", "steal", "rice", "watching"]));
    const expectedDurations: Record<string, number> = {
      uppies: UPPIES_IDLE_DURATION_MS,
      steal: STEAL_DURATION_MS,
      rice: RICE_REQUEST_DURATION_MS,
    };
    for (const run of runs) {
      const observed = run.lastAt - run.firstAt + 16;
      if (run.id === "watching") {
        // Walk to the corner plus the full 20 s seated watch.
        expect(observed).toBeGreaterThanOrEqual(WATCHING_WATCH_MS - 40);
        expect(observed).toBeLessThanOrEqual(WATCHING_DURATION_MS + 500);
      } else {
        expect(observed).toBeGreaterThanOrEqual((expectedDurations[run.id] ?? 0) - 40);
        expect(observed).toBeLessThanOrEqual((expectedDurations[run.id] ?? 0) + 40);
      }
    }
    // Each autonomous idle moment runs to its natural end: no cancelled timeouts.
    expect(riceEvents).toContain("timeout");
    expect(riceEvents).not.toContain("cancelled");
    expect(gaps.every((gap) => gap >= IDLE_GAP_MS - 32)).toBe(true);
    expect(IDLE_GAP_S).toBeLessThanOrEqual(0.5);
  });

  it("uses the random roll to choose each first idle instead of table order", () => {
    const settings = settingsWith((s) => {
      s.behavior.idleDelay = 1;
      s.behavior.sleepDelay = 20;
      s.behavior.uppiesFrequency = 1;
      s.behavior.cursorStealFrequency = 1;
      s.behavior.riceIdleFrequency = 1;
      s.behavior.watchingFrequency = 1;
      s.behavior.clickReactions = true;
    });
    const firstIdle = (roll: number): string[] => {
      const sim = new CompanionSimulation(settings, () => roll);
      sim.onPointer(pointer(1, 960, 540), 0);
      let now = 0;
      while (now < 3200) {
        now += 16;
        sim.step(0.016, now);
        const active = activeIdleNames(sim.snapshot(now));
        if (active.length > 0) return active;
      }
      return [];
    };
    expect(firstIdle(0)).toEqual(["uppies"]);
    expect(firstIdle(0.25)).toEqual(["steal"]);
    expect(firstIdle(0.5)).toEqual(["rice"]);
    expect(firstIdle(0.75)).toEqual(["watching"]);
  });

  it("plays nothing when every idle frequency is zero", () => {
    const settings = settingsWith((s) => {
      s.behavior.idleDelay = 1;
      s.behavior.sleepDelay = 20;
      s.behavior.uppiesFrequency = 0;
      s.behavior.cursorStealFrequency = 0;
      s.behavior.riceIdleFrequency = 0;
      s.behavior.watchingFrequency = 0;
    });
    const sim = new CompanionSimulation(settings);
    sim.onPointer(pointer(1, 960, 540), 0);
    let now = 0;
    let anyActive = false;
    let sawPlayful = false;
    while (now < 15_000) {
      now += 16;
      sim.step(0.016, now);
      const snap = sim.snapshot(now);
      if (activeIdleNames(snap).length > 0) anyActive = true;
      if (snap.playful) sawPlayful = true;
    }
    expect(sawPlayful).toBe(true);
    expect(anyActive).toBe(false);
  });

  it("turns a single zero-frequency idle moment off while keeping the other two", () => {
    const settings = settingsWith((s) => {
      s.behavior.idleDelay = 1;
      s.behavior.sleepDelay = 40;
      s.behavior.uppiesFrequency = 0;
      s.behavior.cursorStealFrequency = 1;
      s.behavior.riceIdleFrequency = 1;
      s.behavior.watchingFrequency = 0;
    });
    const sim = new CompanionSimulation(settings);
    sim.onPointer(pointer(1, 960, 540), 0);
    let now = 0;
    let sawUppies = false;
    let sawSteal = false;
    let sawRice = false;
    while (now < 25_000) {
      now += 16;
      sim.step(0.016, now);
      const snap = sim.snapshot(now);
      if (snap.uppiesPhase === "idle") sawUppies = true;
      if (snap.reactionKind === "steal") sawSteal = true;
      if (snap.ricePhase !== "off") sawRice = true;
    }
    expect(sawUppies).toBe(false);
    expect(sawSteal).toBe(true);
    expect(sawRice).toBe(true);
  });
});
