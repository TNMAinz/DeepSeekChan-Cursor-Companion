import { describe, expect, it } from "vitest";
import {
  CompanionSimulation,
  PULL_ENTER_MS,
  PULL_GRIP_BIAS_RATIO,
  PULL_RELEASE_MS,
  PULL_STANDOFF_RATIO,
  HANG_STANCE_RISE,
  SHOE_FLOOR_RATIO,
  SHOE_PICKUP_DURATION_MS,
  SHOE_THROW_DURATION_MS,
  WHISTLE_DURATION_MS,
  angleDelta,
  characterBounds,
  clampPointToBounds,
  offsetVector,
  type MonitorFrame,
} from "../src/character/simulation";
import { pickDizzyFace } from "../src/character/reactionPose";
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
  // These older simulation tests isolate Uppies/steal/sleep timing; the long
  // screen-watching idle is exercised explicitly in tests/watching.test.ts.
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
    wheelDelta: 0,
    wheelHorizontal: 0,
    dragging: false,
    dtMs: 16,
    ...overrides,
  };
}

function runSteps(sim: CompanionSimulation, startNow: number, ms: number, stepMs = 16): number {
  let now = startNow;
  const end = startNow + ms;
  while (now < end) {
    const dtMs = Math.min(stepMs, end - now);
    now += dtMs;
    sim.step(dtMs / 1000, now);
  }
  return now;
}

describe("simulation helpers", () => {
  it("places the character on the selected side of the pointer", () => {
    const distance = 100;
    const right = offsetVector("rightBelow", distance);
    expect(right.x).toBeGreaterThan(0);
    expect(right.y).toBeGreaterThan(0);
    expect(Math.hypot(right.x, right.y)).toBeCloseTo(distance, 6);

    const left = offsetVector("leftBelow", distance);
    expect(left.x).toBeCloseTo(-right.x, 6);
    expect(left.y).toBeCloseTo(right.y, 6);

    const above = offsetVector("above", distance);
    expect(above).toEqual({ x: 0, y: -distance });
  });

  it("normalizes angle differences to the shortest signed turn", () => {
    expect(angleDelta(0.1, 0.4)).toBeCloseTo(0.3, 6);
    expect(angleDelta(-3.0, 3.0)).toBeCloseTo(6 - Math.PI * 2, 6);
    expect(angleDelta(3.0, -3.0)).toBeCloseTo(Math.PI * 2 - 6, 6);
  });

  it("keeps character bounds on a monitor with negative coordinates", () => {
    const secondary: MonitorFrame = {
      id: "\\\\.\\DISPLAY2",
      x: 185,
      y: -900,
      width: 1600,
      height: 900,
      scaleFactor: 1.5,
    };
    const bounds = characterBounds(secondary, 180);
    const tooFarLeftAndUp = clampPointToBounds(-10_000, -10_000, bounds);
    expect(tooFarLeftAndUp.x).toBe(bounds.minX);
    expect(tooFarLeftAndUp.y).toBe(bounds.minY);
    const tooFarRightAndDown = clampPointToBounds(10_000, 10_000, bounds);
    expect(tooFarRightAndDown.x).toBe(bounds.maxX);
    expect(tooFarRightAndDown.y).toBe(bounds.maxY);
    const inside = { x: 800, y: -500 };
    expect(clampPointToBounds(inside.x, inside.y, bounds)).toEqual(inside);
    const clamped = clampPointToBounds(0, 0, bounds);
    expect(clamped.x).toBe(bounds.minX);
    expect(clamped.y).toBe(bounds.maxY);
    expect(clamped.x).toBeGreaterThanOrEqual(secondary.x);
    expect(clamped.y).toBeGreaterThanOrEqual(secondary.y);
    expect(clamped.x).toBeLessThanOrEqual(secondary.x + secondary.width);
    expect(clamped.y).toBeLessThanOrEqual(secondary.y + secondary.height);
  });
});

describe("CompanionSimulation", () => {
  it("initializes beside the pointer using follow offset and distance", () => {
    const settings = settingsWith((s) => {
      s.appearance.followOffset = "leftBelow";
      s.appearance.followDistance = 88;
      s.appearance.characterSize = 180;
    });
    const sim = new CompanionSimulation(settings);
    sim.onPointer(pointer(1, 700, 500), 0);
    const snap = sim.snapshot(0);
    expect(snap.initialized).toBe(true);
    expect(snap.charX).toBeCloseTo(700 - 0.7660444431 * 88, 3);
    expect(snap.charY).toBeCloseTo(500 + 0.6427876097 * 88, 3);
    expect(snap.local.charX).toBeCloseTo(snap.charX, 6);
    expect(snap.state).toBe("idle");
  });

  it("ignores stale pointer sequence numbers", () => {
    const sim = new CompanionSimulation(settingsWith());
    expect(sim.onPointer(pointer(5, 700, 500), 0)).toBe(true);
    const before = sim.snapshot(0);
    expect(sim.onPointer(pointer(5, 1200, 800), 16)).toBe(false);
    expect(sim.onPointer(pointer(4, 1200, 800), 32)).toBe(false);
    const after = sim.snapshot(32);
    expect(after.cursorX).toBe(before.cursorX);
    expect(after.cursorY).toBe(before.cursorY);
  });

  it("looks toward the pointer and damps the gaze while falling asleep", () => {
    const settings = settingsWith((s) => {
      s.behavior.idleDelay = 1;
      s.behavior.sleepDelay = 2;
    });
    const sim = new CompanionSimulation(settings);
    let now = 0;
    sim.onPointer(pointer(1, 700, 500), now);
    for (let i = 0; i < 20; i += 1) {
      now += 16;
      sim.step(0.016, now);
    }
    const awake = sim.snapshot(now);
    // Character sits below-right of the pointer, so the pointer is up-left of her.
    expect(awake.gazeX).toBeLessThan(0);
    expect(awake.gazeY).toBeLessThan(0);
    expect(awake.headYaw).toBeLessThan(0);
    expect(awake.headPitch).toBeLessThan(0);

    for (let i = 0; i < 220; i += 1) {
      now += 50;
      sim.step(0.05, now);
    }
    const asleep = sim.snapshot(now);
    expect(asleep.state).toBe("sleeping");
    expect(Math.abs(asleep.gazeX)).toBeLessThan(Math.abs(awake.gazeX));
    expect(Math.abs(asleep.gazeY)).toBeLessThan(Math.abs(awake.gazeY));
  });

  it("walks on slow pointer movement and runs on a fast flick", () => {
    const sim = new CompanionSimulation(settingsWith());
    let now = 0;
    let seq = 1;
    let x = 500;
    const y = 500;
    sim.onPointer(pointer(seq, x, y), now);
    for (let i = 0; i < 12; i += 1) {
      now += 16;
      x += 1.2;
      seq += 1;
      sim.onPointer(pointer(seq, x, y), now);
      sim.step(0.016, now);
    }
    const slow = sim.snapshot(now);
    expect(slow.locomotion).toBe("walk");
    expect(slow.state).toBe("walking");
    expect(slow.runningBlend).toBeLessThan(0.55);

    let fastX = x;
    for (let i = 0; i < 12; i += 1) {
      now += 16;
      fastX += 17;
      seq += 1;
      sim.onPointer(pointer(seq, fastX, y), now);
      sim.step(0.016, now);
    }
    const fast = sim.snapshot(now);
    expect(fast.pointerSpeedDps).toBeGreaterThan(520);
    expect(fast.runningBlend).toBeGreaterThan(0.55);
    expect(fast.locomotion).toBe("run");
    expect(fast.state).toBe("running");
  });

  it("stays on her own side of a click, turning to slap it with the matching hand", () => {
    const sim = new CompanionSimulation(settingsWith());
    const size = sim.settings.appearance.characterSize;
    sim.onPointer(pointer(1, 700, 500), 0);
    const settled = runSteps(sim, 0, 900);
    // rightBelow follow ring puts her to the right of the pointer to begin with.
    expect(sim.charX).toBeGreaterThan(700 + 20);
    sim.drainEvents();

    sim.onPointer(pointer(2, 700, 500, { clicks: ["left"] }), settled);
    let snap = sim.snapshot(settled);
    expect(snap.state).toBe("reacting");
    expect(snap.reactionKind).toBe("slapLeft");
    expect(snap.reactionHand).toBe("left");
    expect(snap.expression).toBe("pout");
    expect(snap.reactionTargetX).toBe(700);
    expect(snap.reactionTargetY).toBe(500);
    expect(snap.reactionDrag).toBe(false);
    expect(snap.reactionHeld).toBe(false);

    // She lunges up beside the click without crossing to its far side: she
    // stays where she already was and turns toward the point to slap.
    let now = runSteps(sim, settled, 700);
    snap = sim.snapshot(now);
    expect(snap.reactionKind).toBe("slapLeft");
    expect(snap.charX).toBeGreaterThan(700 + 15);
    expect(snap.charX).toBeLessThan(700 + 38);
    expect(Math.abs(snap.charY - (500 - 0.14 * size))).toBeLessThan(8);

    now = runSteps(sim, now, 900);
    expect(sim.snapshot(now).reactionKind).toBeNull();
    expect(sim.snapshot(now).expression).toBe("");

    // Right click is a different action using her right hand; still no crossing.
    now = runSteps(sim, now, 600);
    sim.onPointer(pointer(3, 700, 500, { clicks: ["right"] }), now);
    snap = sim.snapshot(now);
    expect(snap.reactionKind).toBe("slapRight");
    expect(snap.reactionHand).toBe("right");
    expect(snap.expression).toBe("pout");
    now = runSteps(sim, now, 700);
    snap = sim.snapshot(now);
    expect(snap.charX).toBeGreaterThan(700 + 15);
    expect(snap.charX).toBeLessThan(700 + 38);
    expect(Math.abs(snap.charY - (500 - 0.14 * size))).toBeLessThan(8);
    now = runSteps(sim, now, 900);

    // Middle click catches with both hands, standing just below the point.
    now = runSteps(sim, now, 600);
    sim.onPointer(pointer(4, 700, 500, { clicks: ["middle"] }), now);
    snap = sim.snapshot(now);
    expect(snap.reactionKind).toBe("catch");
    expect(snap.reactionHand).toBe("both");
    expect(snap.expression).toBe("shock");
    now = runSteps(sim, now, 700);
    snap = sim.snapshot(now);
    expect(Math.abs(snap.charX - 700)).toBeLessThan(10);
    expect(Math.abs(snap.charY - (500 - 0.2 * size))).toBeLessThan(8);
    now = runSteps(sim, now, 900);
    expect(sim.snapshot(now).reactionKind).toBeNull();

    const kinds = sim.drainEvents().map((event) => (event.type === "reaction" ? event.kind : event.type));
    expect(kinds).toContain("slapLeft");
    expect(kinds).toContain("slapRight");
    expect(kinds).toContain("catch");
  });

  it("throws her shoe at a far click, walks to fetch it, and puts it back on", () => {
    const sim = new CompanionSimulation(settingsWith());
    const size = sim.settings.appearance.characterSize;
    const floor = SHOE_FLOOR_RATIO * size;
    sim.onPointer(pointer(1, 700, 500), 0);
    let now = runSteps(sim, 0, 900);
    const startX = sim.charX;
    const startY = sim.charY;
    sim.drainEvents();

    // A click beyond reach throws the shoe instead of walking over to slap.
    now += 16;
    sim.onPointer(pointer(2, 1400, 460, { clicks: ["left"] }), now);
    let snap = sim.snapshot(now);
    expect(snap.reactionKind).toBe("shoeThrow");
    expect(snap.reactionHand).toBe("left");
    expect(snap.expression).toBe("pout");
    expect(snap.shoeOut).toBe(true);
    // Both shoes go bare and land on the floor directly below the clicked point.
    expect(snap.shoeLeg).toBe(0);
    expect(snap.shoeX).toBeCloseTo(1400, 0);
    expect(snap.shoeY).toBeCloseTo(startY + floor, 0);
    const landed = { x: snap.shoeX, y: snap.shoeY };

    // She stays planted in place through the wind-up and throw.
    const during = runSteps(sim, now, SHOE_THROW_DURATION_MS * 0.6);
    let mid = sim.snapshot(during);
    expect(mid.reactionKind).toBe("shoeThrow");
    expect(Math.abs(mid.charX - startX)).toBeLessThan(4);

    // The landing spot never moves while the throw plays out.
    expect(mid.shoeX).toBeCloseTo(landed.x, 3);
    expect(mid.shoeY).toBeCloseTo(landed.y, 3);

    // Once the throw finishes she runs over to the fallen pair; the shoes stay
    // exactly where they landed the whole way there.
    const walkEnd = runSteps(sim, during, SHOE_THROW_DURATION_MS * 0.5 + 250);
    mid = sim.snapshot(walkEnd);
    expect(mid.reactionKind).toBeNull();
    expect(mid.shoeOut).toBe(true);
    expect(mid.shoeX).toBeCloseTo(landed.x, 3);
    expect(mid.shoeY).toBeCloseTo(landed.y, 3);
    expect(sim.charX).toBeGreaterThan(startX + 20);

    // Another near click while the shoes are still out is ignored: it never
    // re-aims the landing spot or sends her off to slap somewhere else barefoot.
    sim.onPointer(
      pointer(3, Math.round(sim.charX) - 20, Math.round(sim.charY) + 10, { clicks: ["left"] }),
      walkEnd + 16,
    );
    const waiting = sim.snapshot(walkEnd + 16);
    expect(waiting.reactionKind).toBeNull();
    expect(waiting.shoeX).toBeCloseTo(landed.x, 3);
    expect(waiting.shoeY).toBeCloseTo(landed.y, 3);

    now = runSteps(sim, walkEnd, 1600);
    snap = sim.snapshot(now);
    expect(snap.reactionKind).toBe("shoePickup");
    expect(snap.expression).toBe("happy");
    expect(Math.abs(snap.charX - snap.shoeX)).toBeLessThan(0.13 * size + 1);
    // Still pinned to the landed spot during the pick-up.
    expect(snap.shoeX).toBeCloseTo(landed.x, 3);
    expect(snap.shoeY).toBeCloseTo(landed.y, 3);

    // ...the shoe goes back on her foot and she heads back to the cursor.
    now = runSteps(sim, now, SHOE_PICKUP_DURATION_MS + 100);
    snap = sim.snapshot(now);
    expect(snap.reactionKind).toBeNull();
    expect(snap.shoeOut).toBe(false);
    // Point back at the spot used for the throw before checking where she settles.
    sim.onPointer(pointer(4, 1400, 460), now);
    now = runSteps(sim, now, 2500);
    // Back on her feet, she returns to the follow ring around the pointer (at 1400).
    expect(sim.charX).toBeGreaterThan(1400 + 10);
    expect(sim.charX).toBeLessThan(1400 + 80);

    const kinds = sim.drainEvents().map((event) => (event.type === "reaction" ? event.kind : event.type));
    expect(kinds).toContain("shoeThrow");
    expect(kinds).toContain("shoePickup");
  });

  it("lands a far click thrown below her right where it hit instead of falling back up to her level", () => {
    const sim = new CompanionSimulation(settingsWith());
    const size = sim.settings.appearance.characterSize;
    const floor = SHOE_FLOOR_RATIO * size;
    sim.onPointer(pointer(1, 700, 500), 0);
    let now = runSteps(sim, 0, 900);
    const startY = sim.charY;
    sim.drainEvents();

    // Far below her: the click sits well under her feet line.
    now += 16;
    sim.onPointer(pointer(2, 1400, 900, { clicks: ["left"] }), now);
    let snap = sim.snapshot(now);
    expect(snap.reactionKind).toBe("shoeThrow");
    expect(snap.shoeOut).toBe(true);
    expect(snap.shoeX).toBeCloseTo(1400, 0);
    // The landing spot follows the click, not her own floor line.
    expect(snap.shoeY).toBeCloseTo(900, 0);
    expect(snap.shoeY).toBeGreaterThan(startY + floor + 100);
    const landed = { x: snap.shoeX, y: snap.shoeY };

    // The landing spot stays pinned through the throw.
    const during = runSteps(sim, now, SHOE_THROW_DURATION_MS * 0.6);
    expect(sim.snapshot(during).shoeY).toBeCloseTo(landed.y, 3);

    // She walks down to the clicked spot, picks the shoe up there, and finishes
    // with both shoes back on and no stuck reaction.
    let pickupAt = -1;
    for (let i = 0; i < 900 && pickupAt < 0; i += 1) {
      now = runSteps(sim, now, 32);
      const current = sim.snapshot(now);
      if (current.reactionKind === "shoePickup") pickupAt = now;
    }
    expect(pickupAt).toBeGreaterThan(0);
    snap = sim.snapshot(pickupAt);
    expect(snap.shoeX).toBeCloseTo(landed.x, 3);
    expect(snap.shoeY).toBeCloseTo(landed.y, 3);
    expect(snap.charY + floor).toBeGreaterThan(startY + floor + 100);

    now = runSteps(sim, now, SHOE_PICKUP_DURATION_MS + 100);
    snap = sim.snapshot(now);
    expect(snap.reactionKind).toBeNull();
    expect(snap.shoeOut).toBe(false);
  });

  it("throws each shoe to its own far click, one at a time, then fetches the nearest first", () => {
    const sim = new CompanionSimulation(settingsWith());
    const size = sim.settings.appearance.characterSize;
    const floor = SHOE_FLOOR_RATIO * size;
    sim.onPointer(pointer(1, 700, 500), 0);
    let now = runSteps(sim, 0, 900);
    const startX = sim.charX;
    const startY = sim.charY;
    const floorY = startY + floor;
    sim.drainEvents();

    // Far click on the right: throws the near-side shoe (leg 0) there.
    now += 16;
    sim.onPointer(pointer(2, 1300, 460, { clicks: ["left"] }), now);
    let snap = sim.snapshot(now);
    expect(snap.reactionKind).toBe("shoeThrow");
    expect(snap.shoeLeg).toBe(0);
    expect(snap.shoes[0].out).toBe(true);
    expect(snap.shoes[0].x).toBeCloseTo(1300, 3);
    expect(snap.shoes[0].y).toBeCloseTo(floorY, 3);
    expect(snap.shoes[1].out).toBe(false);

    // While the first shoe is still in the air, a far click on the left queues
    // the other shoe; it is never thrown at the same time as the first one.
    const midThrow = runSteps(sim, now, 320);
    sim.onPointer(pointer(3, 150, 420, { clicks: ["left"] }), midThrow + 16);
    snap = sim.snapshot(midThrow + 16);
    expect(snap.reactionKind).toBe("shoeThrow");
    expect(snap.reactionTargetX).toBe(1300);
    expect(snap.shoeLeg).toBe(0);
    expect(snap.shoes[0].x).toBeCloseTo(1300, 3);
    expect(snap.shoes[1].out).toBe(false);

    // After the first throw completes, the second shoe starts its own throw at
    // the second click spot, leaving the first landing spot untouched.
    now = runSteps(sim, midThrow + 16, SHOE_THROW_DURATION_MS);
    snap = sim.snapshot(now);
    expect(snap.reactionKind).toBe("shoeThrow");
    expect(snap.reactionTargetX).toBe(150);
    expect(snap.reactionTargetY).toBe(420);
    expect(snap.shoeLeg).toBe(1);
    expect(snap.shoes[0].out).toBe(true);
    expect(snap.shoes[0].x).toBeCloseTo(1300, 3);
    expect(snap.shoes[0].y).toBeCloseTo(floorY, 3);
    expect(snap.shoes[1].out).toBe(true);
    expect(snap.shoes[1].x).toBeCloseTo(150, 3);
    expect(snap.shoes[1].y).toBeCloseTo(floorY, 3);
    // She stayed planted through both throws.
    expect(Math.abs(snap.charX - startX)).toBeLessThan(4);

    // Both shoes are out at different spots: she fetches the nearest one (the
    // right shoe at 1300) first, while both spots stay pinned.
    let firstPickup: number | null = null;
    for (let i = 0; i < 200 && firstPickup === null; i += 1) {
      now = runSteps(sim, now, 32);
      const current = sim.snapshot(now);
      if (current.reactionKind === "shoePickup") firstPickup = current.shoeLeg;
    }
    expect(firstPickup).toBe(0);
    snap = sim.snapshot(now);
    expect(Math.abs(snap.charX - 1300)).toBeLessThan(0.13 * size + 2);
    expect(snap.shoes[0].x).toBeCloseTo(1300, 3);
    expect(snap.shoes[0].y).toBeCloseTo(floorY, 3);
    expect(snap.shoes[1].x).toBeCloseTo(150, 3);
    expect(snap.shoes[1].y).toBeCloseTo(floorY, 3);

    // Finish that pick-up: the right shoe is back on, the left one is still
    // lying exactly where it landed until she walks over for it.
    now = runSteps(sim, now, SHOE_PICKUP_DURATION_MS + 100);
    snap = sim.snapshot(now);
    expect(snap.shoes[0].out).toBe(false);
    expect(snap.shoes[1].out).toBe(true);
    expect(snap.shoes[1].x).toBeCloseTo(150, 3);
    expect(snap.shoes[1].y).toBeCloseTo(floorY, 3);

    let secondPickup: number | null = null;
    for (let i = 0; i < 900 && secondPickup === null; i += 1) {
      now = runSteps(sim, now, 32);
      const current = sim.snapshot(now);
      if (current.reactionKind === "shoePickup") secondPickup = current.shoeLeg;
    }
    expect(secondPickup).toBe(1);
    now = runSteps(sim, now, SHOE_PICKUP_DURATION_MS + 100);
    snap = sim.snapshot(now);
    expect(snap.shoeOut).toBe(false);
  });

  it("queues the remaining shoe's throw when a far click arrives during a pick-up", () => {
    const sim = new CompanionSimulation(settingsWith());
    const size = sim.settings.appearance.characterSize;
    const floor = SHOE_FLOOR_RATIO * size;
    sim.onPointer(pointer(1, 700, 500), 0);
    let now = runSteps(sim, 0, 900);
    const floorY = sim.charY + floor;

    // First far click: right shoe goes out to 1300, she starts walking to it.
    now += 16;
    sim.onPointer(pointer(2, 1300, 460, { clicks: ["left"] }), now);
    let snap = sim.snapshot(now);
    expect(snap.reactionKind).toBe("shoeThrow");
    expect(snap.shoeLeg).toBe(0);

    let pickupAt = -1;
    for (let i = 0; i < 400 && pickupAt < 0; i += 1) {
      now = runSteps(sim, now, 32);
      if (sim.snapshot(now).reactionKind === "shoePickup") pickupAt = now;
    }
    expect(pickupAt).toBeGreaterThan(0);

    // Far click on the left while she is crouched over the right shoe: the
    // pick-up finishes first, then the left shoe is thrown at that spot.
    sim.onPointer(pointer(3, 150, 420, { clicks: ["left"] }), now);
    snap = sim.snapshot(now);
    expect(snap.reactionKind).toBe("shoePickup");
    expect(snap.reactionTargetX).toBe(1300);
    expect(snap.shoes[0].x).toBeCloseTo(1300, 3);
    expect(snap.shoes[1].out).toBe(false);

    now = runSteps(sim, now, SHOE_PICKUP_DURATION_MS + 100);
    snap = sim.snapshot(now);
    expect(snap.reactionKind).toBe("shoeThrow");
    expect(snap.reactionTargetX).toBe(150);
    expect(snap.reactionTargetY).toBe(420);
    expect(snap.shoeLeg).toBe(1);
    expect(snap.shoes[0].out).toBe(false);
    expect(snap.shoes[1].out).toBe(true);
    expect(snap.shoes[1].x).toBeCloseTo(150, 3);
    expect(snap.shoes[1].y).toBeCloseTo(floorY, 1);
  });

  it("resolves a far press without movement as the shoe throw on release, while dragging it starts the haul", () => {
    const sim = new CompanionSimulation(settingsWith());
    sim.onPointer(pointer(1, 700, 500), 0);
    runSteps(sim, 0, 900);

    // Left button down far away: the press is armed, nothing fires yet because
    // it may still turn into a click-and-drag grab & haul.
    sim.onPointer(pointer(2, 1400, 460, { clicks: ["left"], dragging: true }), 916);
    expect(sim.snapshot(916).reactionKind).toBeNull();

    // Releasing without moving resolves as the normal far-click shoe throw.
    sim.onPointer(pointer(3, 1400, 460, { dragging: false }), 940);
    let snap = sim.snapshot(940);
    expect(snap.reactionKind).toBe("shoeThrow");
    expect(snap.shoeOut).toBe(true);
    expect(snap.reactionTargetX).toBe(1400);
    expect(snap.reactionTargetY).toBe(460);
    expect(snap.reactionDrag).toBe(false);

    // A fresh press dragged past the threshold is the carry-free grab & haul
    // instead of a shoe throw.
    const sim2 = new CompanionSimulation(settingsWith());
    sim2.onPointer(pointer(1, 700, 500), 0);
    runSteps(sim2, 0, 900);
    sim2.onPointer(pointer(2, 1400, 460, { clicks: ["left"], dragging: true }), 916);
    sim2.onPointer(pointer(3, 1450, 460, { dragging: true }), 940);
    snap = sim2.snapshot(940);
    // She is far from the cursor: she hurries over first instead of teleporting.
    expect(snap.reactionKind).toBeNull();
    expect(snap.reactionHeld).toBe(false);
    expect(snap.shoeOut).toBe(false);
    const dragStartX = snap.charX;
    expect(Math.hypot(snap.charX - 1450, snap.charY - 460)).toBeGreaterThan(300);
    let now2 = runSteps(sim2, 940, 96);
    snap = sim2.snapshot(now2);
    expect(snap.reactionKind).toBeNull();
    expect(snap.charX).toBeGreaterThan(dragStartX + 5);
    expect(Math.hypot(snap.charX - 1450, snap.charY - 460)).toBeGreaterThan(200);
    now2 = runSteps(sim2, now2, 2600);
    snap = sim2.snapshot(now2);
    expect(snap.reactionKind).toBe("grab");
    expect(snap.reactionHeld).toBe(true);
    expect(snap.reactionDrag).toBe(true);
    expect(snap.reactionTargetX).toBe(1450);
    expect(snap.reactionTargetY).toBe(460);
    expect(snap.shoeOut).toBe(false);
  });

  it("cancels a far drag approach without a reaction when released before she arrives", () => {
    const sim = new CompanionSimulation(settingsWith());
    let now = 0;
    sim.onPointer(pointer(1, 700, 500), now);
    now = runSteps(sim, now, 900);
    sim.drainEvents();
    sim.onPointer(pointer(2, 1400, 460, { clicks: ["left"], dragging: true }), now + 16);
    sim.onPointer(pointer(3, 1450, 460, { dragging: true }), now + 40);
    const dragAt = now + 40;
    expect(sim.snapshot(dragAt).reactionKind).toBeNull();
    now = runSteps(sim, dragAt, 80);
    expect(sim.snapshot(now).reactionKind).toBeNull();
    sim.onPointer(pointer(4, 1450, 460, { dragging: false }), now + 16);
    now = runSteps(sim, now + 16, 1000);
    const snap = sim.snapshot(now);
    expect(snap.reactionKind).toBeNull();
    expect(snap.reactionHeld).toBe(false);
    expect(snap.reactionDrag).toBe(false);
    expect(snap.shoeOut).toBe(false);
    expect(sim.drainEvents().filter((event) => event.type === "reaction")).toEqual([]);
  });

  it("hurries to a far dragged cursor at a fixed pace that ignores follow-speed settings", () => {
    const run = (fastSettings: boolean) => {
      const settings = settingsWith((s) => {
        if (fastSettings) {
          s.behavior.followSensitivity = 2;
          s.behavior.smoothing = 0;
          s.behavior.acceleration = 2;
        } else {
          s.behavior.followSensitivity = 0.3;
          s.behavior.smoothing = 1;
          s.behavior.acceleration = 0.3;
        }
      });
      const sim = new CompanionSimulation(settings);
      let now = 0;
      sim.onPointer(pointer(1, 700, 500), now);
      now = runSteps(sim, now, 900);
      sim.onPointer(pointer(2, 1400, 460, { clicks: ["left"], dragging: true }), now + 16);
      sim.onPointer(pointer(3, 1450, 460, { dragging: true }), now + 40);
      now += 40;
      let peak = 0;
      let engagedAt = -1;
      for (let i = 0; i < 400; i += 1) {
        now += 16;
        sim.step(0.016, now);
        const snap = sim.snapshot(now);
        if (snap.reactionKind === "grab") {
          engagedAt = i * 16;
          break;
        }
        peak = Math.max(peak, snap.charSpeedDps);
      }
      return { peak, engagedAt };
    };
    const slow = run(false);
    const fast = run(true);
    expect(slow.engagedAt).toBeGreaterThan(500);
    expect(slow.engagedAt).toBeLessThan(3000);
    expect(fast.engagedAt).toBe(slow.engagedAt);
    expect(slow.peak).toBeGreaterThan(200);
    expect(slow.peak).toBeLessThan(460);
    expect(fast.peak).toBeCloseTo(slow.peak, 6);
  });

  it("escalates quick scroll bursts from slight to big to big-with-jump on the cursor-side hand", () => {
    const settings = settingsWith((s) => {
      s.appearance.followOffset = "leftBelow"; // character sits left of the cursor
    });
    const sim = new CompanionSimulation(settings);
    sim.onPointer(pointer(1, 700, 500), 0);
    sim.drainEvents();

    sim.onPointer(pointer(2, 700, 500, { wheelDelta: 1 }), 1000);
    let snap = sim.snapshot(1000);
    expect(snap.reactionKind).toBe("swipeUp");
    expect(snap.reactionHand).toBe("left");
    expect(snap.reactionTier).toBe(1);
    expect(snap.expression).toBe("shock");
    expect(snap.scrollBiasY).toBeLessThan(0);
    expect(snap.reactionDuration).toBe(560);
    const events = sim.drainEvents();
    expect(events.filter((event) => event.type === "reaction").map((event) => event.kind)).toEqual(["swipeUp"]);

    // 2nd tick within the burst window → big swipe; 3rd stays big; 4th → jump tier.
    sim.onPointer(pointer(3, 700, 500, { wheelDelta: 1 }), 1150);
    snap = sim.snapshot(1150);
    expect(snap.reactionTier).toBe(2);
    expect(snap.reactionDuration).toBe(740);
    sim.onPointer(pointer(4, 700, 500, { wheelDelta: 1 }), 1300);
    snap = sim.snapshot(1300);
    expect(snap.reactionTier).toBe(2);
    sim.onPointer(pointer(5, 700, 500, { wheelDelta: 1 }), 1450);
    snap = sim.snapshot(1450);
    expect(snap.reactionKind).toBe("swipeUp");
    expect(snap.reactionTier).toBe(3);
    expect(snap.reactionDuration).toBeGreaterThanOrEqual(920);
    expect(sim.snapshot(1450).reactionHand).toBe("left");
    // Upgrades reuse the same reaction rather than restarting it.
    expect(sim.drainEvents().filter((event) => event.type === "reaction")).toEqual([]);
    expect(sim.wheelCount).toBe(4);
    expect(sim.drainEvents().filter((event) => event.type === "reaction")).toEqual([]);

    // Let it finish, then scroll the opposite way.
    const now = runSteps(sim, 1450, 1600);
    expect(sim.snapshot(now).reactionKind).toBeNull();
    sim.onPointer(pointer(6, 700, 500, { wheelDelta: -1 }), now + 16);
    snap = sim.snapshot(now + 16);
    expect(snap.reactionKind).toBe("swipeDown");
    expect(snap.reactionTier).toBe(1);
    expect(snap.scrollBiasY).toBeGreaterThan(0);
    expect(snap.reactionHand).toBe("left");

    // Horizontal wheel uses the same swipe gesture; cursor to the left uses the right hand.
    sim.onPointer(pointer(7, 400, 500, { wheelHorizontal: -1 }), now + 1400);
    snap = sim.snapshot(now + 1400);
    expect(snap.reactionKind).toBe("swipeDown");
    expect(snap.reactionHand).toBe("right");
    expect(snap.reactionTier).toBe(1);
    expect(sim.wheelCount).toBe(6);
    expect(sim.drainEvents().map((event) => (event.type === "reaction" ? event.kind : event.type))).toContain(
      "swipeDown",
    );
  });

  it("escalates scroll bursts after clicks (a released button never lingers as held)", () => {
    const settings = settingsWith((s) => {
      s.appearance.followOffset = "leftBelow";
    });
    const sim = new CompanionSimulation(settings);
    sim.onPointer(pointer(1, 700, 500), 0);
    let now = runSteps(sim, 0, 900);
    sim.drainEvents();

    // A real press/release away from her resolves as the normal click.
    sim.onPointer(pointer(2, 700, 500, { clicks: ["left"], dragging: true }), now + 16);
    sim.onPointer(pointer(3, 700, 500, { dragging: false }), now + 32);
    // Synthetic clicks arrive already released; right/middle never arm a press.
    sim.onPointer(pointer(4, 700, 500, { clicks: ["right"] }), now + 48);
    sim.onPointer(pointer(5, 700, 500, { clicks: ["middle"] }), now + 64);
    expect(sim.snapshot(now + 64).reactionKind).toBe("catch");
    sim.drainEvents();
    now = runSteps(sim, now + 64, 200);

    sim.onPointer(pointer(6, 700, 500, { wheelDelta: 1 }), now);
    sim.onPointer(pointer(7, 700, 500, { wheelDelta: 1 }), now + 150);
    const snap = sim.snapshot(now + 150);
    expect(snap.reactionKind).toBe("swipeUp");
    expect(snap.reactionTier).toBe(2);
  });

  it("turns a press-and-drag on her model into the white-glove collar carry and releases cleanly", () => {
    const sim = new CompanionSimulation(settingsWith());
    let now = 0;
    sim.onPointer(pointer(1, 700, 500), now);
    now = runSteps(sim, now, 900);
    let snap = sim.snapshot(now);
    const cx = snap.charX;
    const cy = snap.charY;
    const unit = sim.settings.appearance.characterSize;
    sim.drainEvents();

    // Press on her model: the carry is armed but no reaction starts yet.
    sim.onPointer(pointer(2, cx, cy, { clicks: ["left"], dragging: true }), now + 16);
    snap = sim.snapshot(now + 16);
    expect(snap.reactionKind).toBeNull();

    // Moving past the 5 px threshold while held starts the collar carry.
    sim.onPointer(pointer(3, cx + 8, cy, { dragging: true }), now + 40);
    snap = sim.snapshot(now + 40);
    expect(snap.reactionKind).toBe("carry");
    expect(snap.reactionHeld).toBe(true);
    expect(snap.reactionDrag).toBe(true);
    expect(snap.expression).toBe("pout");
    expect(snap.reactionTargetX).toBe(cx + 8);
    expect(snap.reactionTargetY).toBe(cy);
    expect(sim.drainEvents().filter((event) => event.type === "reaction").map((event) => event.kind)).toEqual([
      "carry",
    ]);

    // Held: she dangles below the grip, following the cursor while hoisted.
    now = runSteps(sim, now + 40, 700);
    snap = sim.snapshot(now);
    expect(snap.reactionKind).toBe("carry");
    expect(snap.reactionHeld).toBe(true);
    expect(Math.abs(snap.charX - (cx + 8))).toBeLessThan(4);
    expect(Math.abs(snap.charY - (cy + HANG_STANCE_RISE * unit))).toBeLessThan(8);

    // Holding still longer keeps the carry alive (the reaction timer is refreshed).
    now = runSteps(sim, now, 1800);
    expect(sim.snapshot(now).reactionKind).toBe("carry");
    expect(sim.snapshot(now).reactionHeld).toBe(true);

    // Release: stays in the carry through the drop, dazed sit and get-up tail,
    // then returns to normal following.
    sim.onPointer(pointer(4, cx + 8, cy, { dragging: false }), now + 16);
    snap = sim.snapshot(now + 16);
    expect(snap.reactionKind).toBe("carry");
    expect(snap.reactionHeld).toBe(false);
    expect(snap.reactionDrag).toBe(true);
    now = runSteps(sim, now + 16, 1500);
    expect(sim.snapshot(now).reactionKind).toBe("carry");
    expect(sim.snapshot(now).reactionHeld).toBe(false);
    now = runSteps(sim, now, 1000);
    expect(sim.snapshot(now).reactionKind).toBeNull();
    expect(sim.drainEvents().some((event) => event.type === "reaction-end")).toBe(true);
  });

  it("starts the collar carry after a stationary hold on her and restarts cleanly mid-recovery", () => {
    const sim = new CompanionSimulation(settingsWith());
    let now = 0;
    sim.onPointer(pointer(1, 700, 500), now);
    now = runSteps(sim, now, 900);
    let snap = sim.snapshot(now);
    const cx = snap.charX;
    const cy = snap.charY;

    // Press and hold still on her: after ~180 ms the carry starts on its own.
    sim.onPointer(pointer(2, cx, cy, { clicks: ["left"], dragging: true }), now + 16);
    expect(sim.snapshot(now + 16).reactionKind).toBeNull();
    now = runSteps(sim, now + 16, PULL_ENTER_MS + 30);
    snap = sim.snapshot(now);
    expect(snap.reactionKind).toBe("carry");
    expect(snap.reactionHeld).toBe(true);

    // Release starts the fall / dazed / get-up tail; she is still in the carry.
    sim.onPointer(pointer(3, cx, cy, { dragging: false }), now + 16);
    snap = sim.snapshot(now + 16);
    expect(snap.reactionKind).toBe("carry");
    expect(snap.reactionHeld).toBe(false);

    // A new press on her mid-recovery starts a fresh carry instead of sticking.
    const rx = snap.charX;
    const ry = snap.charY;
    sim.onPointer(pointer(4, rx, ry, { clicks: ["left"], dragging: true }), now + 70);
    sim.onPointer(pointer(5, rx + 10, ry, { dragging: true }), now + 100);
    snap = sim.snapshot(now + 100);
    expect(snap.reactionKind).toBe("carry");
    expect(snap.reactionHeld).toBe(true);
    expect(snap.reactionTargetX).toBe(rx + 10);

    // A missed mouse-up (next event arrives without dragging) still releases.
    sim.onPointer(pointer(6, rx + 40, ry, { dragging: false }), now + 300);
    snap = sim.snapshot(now + 300);
    expect(snap.reactionHeld).toBe(false);
    now = runSteps(sim, now + 300, 2700);
    expect(sim.snapshot(now).reactionKind).toBeNull();
  });

  it("keeps a quick click on her model as a normal left slap with no carry", () => {
    const sim = new CompanionSimulation(settingsWith());
    let now = 0;
    sim.onPointer(pointer(1, 700, 500), now);
    now = runSteps(sim, now, 900);
    const snap0 = sim.snapshot(now);
    const cx = snap0.charX;
    const cy = snap0.charY;
    sim.onPointer(pointer(2, cx, cy, { clicks: ["left"], dragging: true }), now + 16);
    sim.onPointer(pointer(3, cx + 2, cy, { dragging: false }), now + 60);
    const snap = sim.snapshot(now + 60);
    expect(snap.reactionKind).toBe("slapLeft");
    expect(snap.reactionDrag).toBe(false);
    expect(snap.reactionHeld).toBe(false);
    expect(snap.reactionTargetX).toBe(cx);
    expect(snap.reactionTargetY).toBe(cy);
  });

  it("turns a press-and-drag away from her model into the grab & haul, pulling against the drag through all directions", () => {
    const sim = new CompanionSimulation(settingsWith());
    let now = 0;
    sim.onPointer(pointer(1, 700, 500), now);
    now = runSteps(sim, now, 900);
    let snap = sim.snapshot(now);
    const cx = snap.charX;
    const cy = snap.charY;
    const unit = sim.settings.appearance.characterSize;
    const standoff = PULL_STANDOFF_RATIO * unit;
    const gripBias = PULL_GRIP_BIAS_RATIO * unit;
    sim.drainEvents();

    // Press away from her model: only a drag starts the grab & haul.
    sim.onPointer(pointer(2, cx + 90, cy, { clicks: ["left"], dragging: true }), now + 16);
    expect(sim.snapshot(now + 16).reactionKind).toBeNull();
    sim.onPointer(pointer(3, cx + 130, cy, { dragging: true }), now + 40);
    snap = sim.snapshot(now + 40);
    // The drag started far from her: she hurries over to the cursor first and
    // only grips it once she arrives.
    expect(snap.reactionKind).toBeNull();
    expect(snap.reactionHeld).toBe(false);
    expect(snap.reactionDrag).toBe(false);
    now = runSteps(sim, now + 40, 800);
    snap = sim.snapshot(now);
    expect(snap.reactionKind).toBe("grab");
    expect(snap.reactionHeld).toBe(true);
    expect(snap.reactionDrag).toBe(true);
    expect(snap.expression).toBe("pout");
    expect(snap.reactionTargetX).toBe(cx + 130);
    expect(snap.reactionTargetY).toBe(cy);
    expect(sim.drainEvents().filter((event) => event.type === "reaction").map((event) => event.kind)).toEqual([
      "grab",
    ]);

    // Holding still keeps the haul alive and braces her on the opposite side
    // of the grip at the configured standoff.
    now = runSteps(sim, now, 700);
    snap = sim.snapshot(now);
    expect(snap.reactionKind).toBe("grab");
    expect(snap.reactionHeld).toBe(true);
    expect(Math.abs((cx + 130) - snap.charX - standoff)).toBeLessThan(4);
    expect(Math.abs(snap.charY - (cy - gripBias))).toBeLessThan(4);

    // Drag right: she pulls the other way, so she hauls on the LEFT of the grip.
    let seq = 4;
    let px = cx + 130;
    for (let i = 0; i < 20; i += 1) {
      now += 16;
      px += 14;
      sim.onPointer(pointer(seq, px, cy + Math.sin(i * 0.2) * 2, { dragging: true, dtMs: 16 }), now);
      seq += 1;
      sim.step(0.016, now);
    }
    now = runSteps(sim, now, 420);
    snap = sim.snapshot(now);
    expect(snap.reactionKind).toBe("grab");
    expect(snap.pullHeadingX).toBeLessThan(-0.92);
    expect(Math.abs(snap.pullHeadingY)).toBeLessThan(0.3);
    expect(px - snap.charX).toBeGreaterThan(standoff * 0.6);
    expect(px - snap.charX).toBeLessThan(standoff * 1.4);
    expect(Math.abs(snap.charY - (cy - gripBias))).toBeLessThan(8);

    // Sharp reversal to the left: heading turns around, the reversal pulse
    // fires, and she carries the same grab around to the other side of the grip.
    for (let i = 0; i < 14; i += 1) {
      now += 16;
      px -= 22;
      sim.onPointer(pointer(seq, px, cy, { dragging: true, dtMs: 16 }), now);
      seq += 1;
      sim.step(0.016, now);
    }
    snap = sim.snapshot(now);
    expect(snap.reactionKind).toBe("grab");
    expect(snap.pullReversal).toBeGreaterThan(0.15);
    expect(snap.pullHeadingX).toBeGreaterThan(-0.4);
    now = runSteps(sim, now, 650);
    snap = sim.snapshot(now);
    expect(snap.pullHeadingX).toBeGreaterThan(0.85);
    expect(snap.charX - px).toBeGreaterThan(standoff * 0.6);
    expect(sim.drainEvents().filter((event) => event.type === "reaction")).toEqual([]);

    // Drag down: she braces above the grip, pulling upward against the drag.
    let py = cy;
    for (let i = 0; i < 14; i += 1) {
      now += 16;
      py += 14;
      sim.onPointer(pointer(seq, px, py, { dragging: true, dtMs: 16 }), now);
      seq += 1;
      sim.step(0.016, now);
    }
    now = runSteps(sim, now, 420);
    snap = sim.snapshot(now);
    expect(snap.pullHeadingY).toBeLessThan(-0.85);
    expect(Math.abs(py - snap.charY)).toBeLessThan(standoff * 1.5);

    // Drag up: she stays close under the grip (vertical standoff is about a
    // third of the horizontal one so her tiny arms can reach up beside it).
    for (let i = 0; i < 16; i += 1) {
      now += 16;
      py -= 16;
      sim.onPointer(pointer(seq, px, py, { dragging: true, dtMs: 16 }), now);
      seq += 1;
      sim.step(0.016, now);
    }
    now = runSteps(sim, now, 420);
    snap = sim.snapshot(now);
    expect(snap.pullHeadingY).toBeGreaterThan(0.85);
    const closeStandoff = standoff * 0.3;
    expect(snap.charY - py).toBeGreaterThan(closeStandoff * 0.3);
    expect(snap.charY - py).toBeLessThan(closeStandoff * 1.8);

    // Release: stays in the reaction through the recovery tail, emits
    // pull-release once, then returns to normal following.
    sim.drainEvents();
    sim.onPointer(pointer(seq, px, py, { dragging: false }), now + 16);
    snap = sim.snapshot(now + 16);
    expect(snap.reactionKind).toBe("grab");
    expect(snap.reactionHeld).toBe(false);
    expect(sim.drainEvents().filter((event) => event.type === "pull-release").length).toBe(1);
    now = runSteps(sim, now + 16, PULL_RELEASE_MS - 100);
    expect(sim.snapshot(now).reactionKind).toBe("grab");
    now = runSteps(sim, now, 350);
    expect(sim.snapshot(now).reactionKind).toBeNull();
  });

  it("keeps her grip on a fast-dragged cursor even with the slowest follow settings", () => {
    const settings = settingsWith((s) => {
      s.behavior.followSensitivity = 0.3;
      s.behavior.smoothing = 1;
      s.behavior.acceleration = 0.3;
    });
    const sim = new CompanionSimulation(settings);
    let now = 0;
    sim.onPointer(pointer(1, 700, 500), now);
    now = runSteps(sim, now, 900);
    let snap = sim.snapshot(now);
    const cx = snap.charX;
    const cy = snap.charY;
    sim.onPointer(pointer(2, cx + 90, cy, { clicks: ["left"], dragging: true }), now + 16);
    sim.onPointer(pointer(3, cx + 130, cy, { dragging: true }), now + 40);
    now += 40;
    for (let i = 0; i < 300 && sim.snapshot(now).reactionKind !== "grab"; i += 1) {
      now += 16;
      sim.step(0.016, now);
    }
    expect(sim.snapshot(now).reactionKind).toBe("grab");
    // Fast drag: 20 px per frame. She must stay right at the grip instead of
    // being left behind by the slow follow-speed settings.
    let seq = 4;
    let px = cx + 130;
    for (let i = 0; i < 35; i += 1) {
      now += 16;
      px += 20;
      sim.onPointer(pointer(seq, px, cy + Math.sin(i * 0.25) * 3, { dragging: true, dtMs: 16 }), now);
      seq += 1;
      sim.step(0.016, now);
    }
    snap = sim.snapshot(now);
    expect(snap.reactionKind).toBe("grab");
    expect(snap.reactionHeld).toBe(true);
    expect(Math.hypot(px - snap.charX, cy - snap.charY)).toBeLessThan(
      settings.appearance.characterSize * 0.35,
    );
    expect(px - snap.charX).toBeGreaterThan(settings.appearance.characterSize * 0.12);
  });

  it("moves her haul anchor in lockstep with a fast drag so the cursor never outruns her", () => {
    const settings = settingsWith();
    const sim = new CompanionSimulation(settings);
    let now = 0;
    let seq = 1;
    sim.onPointer(pointer(seq, 700, 500), now);
    now = runSteps(sim, now, 900);
    let snap = sim.snapshot(now);
    const cx = snap.charX;
    const cy = snap.charY;
    const unit = settings.appearance.characterSize;
    const standoff = PULL_STANDOFF_RATIO * unit;
    sim.onPointer(pointer(++seq, cx + 90, cy, { clicks: ["left"], dragging: true }), now + 16);
    sim.onPointer(pointer(++seq, cx + 130, cy, { dragging: true }), now + 40);
    now += 40;
    for (let i = 0; i < 300 && sim.snapshot(now).reactionKind !== "grab"; i += 1) {
      now += 16;
      sim.step(0.016, now);
    }
    expect(sim.snapshot(now).reactionKind).toBe("grab");
    let px = cx + 130;
    const standoffs: number[] = [];
    const yGaps: number[] = [];
    // Fast drag: 20 px every frame. Once the tiny reach-in settle has closed,
    // her anchor advances by the exact same step as the cursor on every frame.
    for (let i = 0; i < 40; i += 1) {
      now += 16;
      px += 20;
      sim.onPointer(pointer(++seq, px, cy, { dragging: true, dtMs: 16 }), now);
      sim.step(0.016, now);
      snap = sim.snapshot(now);
      if (i >= 24) {
        standoffs.push(px - snap.charX);
        yGaps.push(cy - snap.charY);
      }
    }
    expect(snap.reactionKind).toBe("grab");
    expect(snap.reactionHeld).toBe(true);
    expect(Math.max(...standoffs) - Math.min(...standoffs)).toBeLessThan(0.01);
    expect(Math.abs(standoffs[0] - standoff)).toBeLessThan(0.05);
    expect(Math.max(...yGaps) - Math.min(...yGaps)).toBeLessThan(0.01);
    expect(Math.abs(yGaps[0] - PULL_GRIP_BIAS_RATIO * unit)).toBeLessThan(0.05);
  });

  it("keeps a quick press away from her model as a click reaction resolved on release", () => {
    const sim = new CompanionSimulation(settingsWith());
    let now = 0;
    sim.onPointer(pointer(1, 700, 500), now);
    now = runSteps(sim, now, 900);
    const snap0 = sim.snapshot(now);
    const cx = snap0.charX;
    const cy = snap0.charY;
    sim.onPointer(pointer(2, cx + 70, cy, { clicks: ["left"], dragging: true }), now + 16);
    sim.onPointer(pointer(3, cx + 71, cy, { dragging: false }), now + 60);
    const snap = sim.snapshot(now + 60);
    expect(snap.reactionKind).toBe("slapLeft");
    expect(snap.reactionHeld).toBe(false);
    expect(snap.reactionDrag).toBe(false);
    expect(snap.reactionTargetX).toBe(cx + 70);
    expect(snap.reactionTargetY).toBe(cy);
  });

  it("expires transient reactions and clears the facial expression", () => {
    const sim = new CompanionSimulation(settingsWith());
    sim.onPointer(pointer(1, 700, 500, { clicks: ["left"] }), 1000);
    expect(sim.snapshot(1000).reactionKind).toBe("slapLeft");
    sim.step(0.05, 2400);
    const snap = sim.snapshot(2400);
    expect(snap.reactionKind).toBeNull();
    expect(snap.reactionHand).toBeNull();
    expect(snap.reactionTier).toBe(0);
    expect(snap.expression).toBe("");
    expect(snap.state).not.toBe("reacting");
    expect(sim.drainEvents().some((event) => event.type === "reaction-end")).toBe(true);
  });

  it("still counts input while reactions are disabled", () => {
    const settings = settingsWith((s) => {
      s.behavior.clickReactions = false;
      s.behavior.scrollReactions = false;
    });
    const sim = new CompanionSimulation(settings);
    sim.onPointer(pointer(1, 700, 500), 0);
    sim.drainEvents();
    sim.onPointer(pointer(2, 700, 500, { clicks: ["left", "right"], wheelDelta: 1 }), 100);
    const snap = sim.snapshot(100);
    expect(snap.reactionKind).toBeNull();
    expect(sim.clickCount).toBe(2);
    expect(sim.wheelCount).toBe(1);
    expect(sim.drainEvents().filter((event) => event.type === "reaction")).toEqual([]);
  });

  it("keeps counting clicks and wheel input while she hauls a grab, without interrupting it", () => {
    const sim = new CompanionSimulation(settingsWith());
    let now = 0;
    sim.onPointer(pointer(1, 700, 500), now);
    now = runSteps(sim, now, 900);
    let snap = sim.snapshot(now);
    const cx = snap.charX;
    const cy = snap.charY;
    const clicksBefore = sim.clickCount;
    const wheelsBefore = sim.wheelCount;

    // Start away from her model so the drag becomes the grab & haul.
    sim.onPointer(pointer(2, cx + 90, cy, { clicks: ["left"], dragging: true }), now + 16);
    sim.onPointer(pointer(3, cx + 130, cy, { dragging: true }), now + 48);
    expect(sim.snapshot(now + 48).reactionKind).toBeNull();
    now = runSteps(sim, now + 48, 800);
    snap = sim.snapshot(now);
    expect(snap.reactionKind).toBe("grab");
    expect(snap.reactionHeld).toBe(true);
    sim.drainEvents();

    // Other buttons and the wheel still count, but never stack a second reaction
    // or release the grip.
    sim.onPointer(pointer(4, cx + 150, cy, { dragging: true, clicks: ["right", "middle"], wheelDelta: 1 }), now + 40);
    snap = sim.snapshot(now + 40);
    expect(snap.reactionKind).toBe("grab");
    expect(snap.reactionHeld).toBe(true);
    expect(snap.reactionTargetX).toBe(cx + 150);
    expect(sim.clickCount).toBe(clicksBefore + 3);
    expect(sim.wheelCount).toBe(wheelsBefore + 1);
    expect(sim.drainEvents().filter((event) => event.type === "reaction")).toEqual([]);

    now = runSteps(sim, now + 40, 600);
    snap = sim.snapshot(now);
    expect(snap.reactionKind).toBe("grab");
    expect(snap.reactionHeld).toBe(true);

    sim.onPointer(pointer(5, cx + 150, cy, { dragging: false }), now + 16);
    now = runSteps(sim, now + 16, PULL_RELEASE_MS + 120);
    expect(sim.snapshot(now).reactionKind).toBeNull();
  });

  it("triggers a dizzy spell after repeatedly circling the character, then settles and recovers", () => {
    const sim = new CompanionSimulation(settingsWith());
    let now = 0;
    sim.onPointer(pointer(1, 960, 540), now);
    sim.drainEvents();

    const radiusX = 150;
    const radiusY = 115;
    const revPerSec = 0.8;
    let seq = 2;
    let dizzyAt = -1;
    for (let i = 1; i <= 420; i += 1) {
      now += 16;
      const angle = (now / 1000) * revPerSec * Math.PI * 2;
      const x = 960 + Math.cos(angle) * radiusX;
      const y = 540 + Math.sin(angle) * radiusY;
      sim.onPointer(pointer(seq, x, y, { dtMs: 16 }), now);
      seq += 1;
      sim.step(0.016, now);
      if (sim.snapshot(now).reactionKind === "dizzy") {
        dizzyAt = now;
        break;
      }
    }
    expect(dizzyAt).toBeGreaterThan(2200);
    expect(dizzyAt).toBeLessThan(6000);
    let snap = sim.snapshot(now);
    expect(snap.reactionKind).toBe("dizzy");
    expect(snap.expression).toBe("shock");
    expect(snap.reactionHand).toBeNull();
    expect(sim.drainEvents().map((event) => (event.type === "reaction" ? event.kind : event.type))).toContain("dizzy");

    // She stops circling and stays planted in her dizzy sit while the pointer remains still.
    const stopX = snap.charX;
    const stopY = snap.charY;
    now = runSteps(sim, now, 900);
    snap = sim.snapshot(now);
    expect(snap.reactionKind).toBe("dizzy");
    expect(Math.hypot(snap.charX - stopX, snap.charY - stopY)).toBeLessThan(6);
    expect(snap.charSpeedDps).toBeLessThan(40);

    // After the spell finishes she stands back up and can react again.
    now = runSteps(sim, now, 4200);
    snap = sim.snapshot(now);
    expect(snap.reactionKind).toBeNull();
    expect(snap.expression).toBe("");

    // A straight dash does not count as circling.
    const straight = new CompanionSimulation(settingsWith());
    let t = 0;
    let s = 1;
    straight.onPointer(pointer(s, 300, 500), t);
    for (let i = 0; i < 200; i += 1) {
      t += 16;
      s += 1;
      straight.onPointer(pointer(s, 300 + i * 6, 500, { dtMs: 16 }), t);
      straight.step(0.016, t);
      expect(straight.snapshot(t).reactionKind).not.toBe("dizzy");
    }
  });

  it("rolls one dizzy face per spell from the two dizzy textures", () => {
    // Each dizzy spell uses exactly one face: the triangle-mouth spiral-eye
    // face ("dizzy") or the wavy-mouth sweat-drop face ("dizzy2"), picked at
    // random when the spell starts.
    expect(pickDizzyFace(0)).toBe("dizzy");
    expect(pickDizzyFace(0.499)).toBe("dizzy");
    expect(pickDizzyFace(0.5)).toBe("dizzy2");
    expect(pickDizzyFace(0.999)).toBe("dizzy2");
    const rolls = Array.from({ length: 64 }, () => pickDizzyFace());
    expect(rolls.every((face) => face === "dizzy" || face === "dizzy2")).toBe(true);
    // The default roll is random, so both faces show up over many spells.
    expect(new Set(rolls).size).toBe(2);
  });

  it("becomes playful after the idle delay, sleeps after the sleep delay, and wakes on input", () => {
    const settings = settingsWith((s) => {
      s.behavior.idleDelay = 1;
      s.behavior.sleepDelay = 2;
    });
    const sim = new CompanionSimulation(settings);
    let now = 0;
    sim.onPointer(pointer(1, 700, 500), now);
    for (let i = 0; i < 30; i += 1) {
      now += 50;
      sim.step(0.05, now);
    }
    const playful = sim.snapshot(now);
    expect(playful.idleSeconds).toBeGreaterThan(1);
    expect(playful.playful).toBe(true);
    expect(playful.state).toBe("idle");

    for (let i = 0; i < 60; i += 1) {
      now += 50;
      sim.step(0.05, now);
    }
    const asleep = sim.snapshot(now);
    expect(asleep.state).toBe("sleeping");
    expect(asleep.sleepBlend).toBeGreaterThan(0.62);
    expect(asleep.expression).toBe("");
    expect(sim.drainEvents().some((event) => event.type === "sleep")).toBe(true);

    sim.onPointer(pointer(2, 716, 508), now + 50);
    for (let i = 0; i < 20; i += 1) {
      now += 50;
      sim.step(0.05, now);
    }
    const awake = sim.snapshot(now);
    expect(awake.sleeping).toBe(false);
    expect(sim.drainEvents().some((event) => event.type === "wake")).toBe(true);
  });

  it("steals the resting pointer with a smirk, carries it away, then still falls asleep right on time", () => {
    const settings = settingsWith((s) => {
      s.behavior.idleDelay = 5;
      s.behavior.sleepDelay = 12;
      // Isolate the cursor-steal prank in the shared playful-idle rotation.
      s.behavior.uppiesFrequency = 0;
      s.behavior.riceIdleFrequency = 0;
      s.behavior.cursorStealFrequency = 1;
    });
    const sim = new CompanionSimulation(settings);
    let now = 0;
    const seq = 1;
    sim.onPointer(pointer(seq, 960, 540), now);
    let sawSteal = false;
    let stealStartedAt = 0;
    let lastStealAt = 0;
    let sawSmirkWhileStealing = false;
    let sawActiveCursorSteal = false;
    let overlapWithSleep = false;
    let outOfBounds = false;
    let sleepEventAt = -1;
    const targets: { x: number; y: number }[] = [];

    for (let i = 0; i < 320; i += 1) {
      now += 50;
      sim.step(0.05, now);
      const snap = sim.snapshot(now);
      if (snap.reactionKind === "steal") {
        if (!sawSteal) {
          stealStartedAt = now / 1000;
          sawSteal = true;
        }
        lastStealAt = now;
        sawSmirkWhileStealing = sawSmirkWhileStealing || snap.expression === "smirk";
        sawActiveCursorSteal = sawActiveCursorSteal || snap.cursorStealActive;
        if (snap.sleeping || snap.sleepBlend > 0.01) overlapWithSleep = true;
        if (
          snap.cursorStealX < MONITOR.x ||
          snap.cursorStealX > MONITOR.x + MONITOR.width ||
          snap.cursorStealY < MONITOR.y ||
          snap.cursorStealY > MONITOR.y + MONITOR.height
        ) {
          outOfBounds = true;
        }
        targets.push({ x: snap.cursorStealX, y: snap.cursorStealY });
      }
      for (const event of sim.drainEvents()) {
        if (event.type === "sleep" && sleepEventAt < 0) sleepEventAt = now;
      }
    }

    expect(sawSteal).toBe(true);
    expect(sawSmirkWhileStealing).toBe(true);
    expect(sawActiveCursorSteal).toBe(true);
    expect(stealStartedAt).toBeGreaterThanOrEqual(5.1);
    expect(stealStartedAt).toBeLessThan(5.4);
    expect(overlapWithSleep).toBe(false);
    expect(outOfBounds).toBe(false);
    expect(targets.length).toBeGreaterThan(20);
    // The cursor target actually travels around her instead of sitting still.
    const minX = Math.min(...targets.map((p) => p.x));
    const maxX = Math.max(...targets.map((p) => p.x));
    const minY = Math.min(...targets.map((p) => p.y));
    const maxY = Math.max(...targets.map((p) => p.y));
    expect(maxX - minX).toBeGreaterThan(40);
    expect(maxY - minY).toBeGreaterThan(20);

    // The prank is over before the sleep event; she then naps with a clear face.
    expect(lastStealAt).toBeLessThan(sleepEventAt);
    expect(sleepEventAt).toBeGreaterThan(12_000);
    expect(lastStealAt / 1000).toBeLessThan(12);
    const finalSnap = sim.snapshot(now);
    expect(finalSnap.sleeping).toBe(true);
    expect(finalSnap.reactionKind).toBeNull();
    expect(finalSnap.expression).toBe("");
    expect(finalSnap.cursorStealActive).toBe(false);
  });

  it("carries the stolen pointer to a random far spot and holds it there", () => {
    const settings = settingsWith((s) => {
      s.behavior.idleDelay = 5;
      s.behavior.sleepDelay = 15;
      // Isolate the cursor-steal timeline from the shared idle rotation.
      s.behavior.uppiesFrequency = 0;
      s.behavior.riceIdleFrequency = 0;
      s.behavior.cursorStealFrequency = 1;
    });
    const sim = new CompanionSimulation(settings);
    let now = 0;
    const seq = 1;
    sim.onPointer(pointer(seq, 800, 500), now);
    let sawSteal = false;
    let start: { x: number; y: number } | null = null;
    let midCharDistance: number | null = null;
    let destAt80: { x: number; y: number } | null = null;
    let finalHold: { x: number; y: number } | null = null;
    for (let i = 0; i < 320; i += 1) {
      now += 50;
      sim.step(0.05, now);
      const snap = sim.snapshot(now);
      if (snap.reactionKind === "steal") {
        if (!sawSteal) {
          sawSteal = true;
          start = { x: snap.cursorStealX, y: snap.cursorStealY };
        }
        if (snap.reactionProgress >= 0.48 && snap.reactionProgress <= 0.52) {
          midCharDistance = Math.hypot(snap.charX - snap.cursorStealX, snap.charY - snap.cursorStealY);
        }
        if (snap.reactionProgress >= 0.8 && !destAt80) {
          destAt80 = { x: snap.cursorStealX, y: snap.cursorStealY };
        }
        if (snap.reactionProgress >= 0.9) {
          finalHold = { x: snap.cursorStealX, y: snap.cursorStealY };
        }
      } else if (sawSteal) {
        break;
      }
    }
    expect(sawSteal).toBe(true);
    expect(start).not.toBeNull();
    expect(destAt80).not.toBeNull();
    expect(finalHold).not.toBeNull();
    // She actually carries the pointer far away from where it was resting...
    expect(Math.hypot(finalHold!.x - start!.x, finalHold!.y - start!.y)).toBeGreaterThan(200);
    // ...and once she has set it down it stays exactly at the drop spot.
    expect(Math.hypot(finalHold!.x - destAt80!.x, finalHold!.y - destAt80!.y)).toBeLessThan(0.01);
    expect(finalHold!.x).toBeGreaterThanOrEqual(MONITOR.x);
    expect(finalHold!.x).toBeLessThanOrEqual(MONITOR.x + MONITOR.width);
    expect(finalHold!.y).toBeGreaterThanOrEqual(MONITOR.y);
    expect(finalHold!.y).toBeLessThanOrEqual(MONITOR.y + MONITOR.height);
    // While carrying it, she skips along with the pointer right in front of her.
    expect(midCharDistance).not.toBeNull();
    expect(midCharDistance!).toBeLessThan(settings.appearance.characterSize * 0.9);
  });

  it("keeps the stolen-pointer trip at a gentle pace that matches the cursor", () => {
    for (let run = 0; run < 10; run += 1) {
      const settings = settingsWith((s) => {
        s.behavior.idleDelay = 5;
        s.behavior.sleepDelay = 15;
        // Isolate the cursor-steal timeline from the shared idle rotation.
        s.behavior.uppiesFrequency = 0;
        s.behavior.riceIdleFrequency = 0;
        s.behavior.cursorStealFrequency = 1;
      });
      const sim = new CompanionSimulation(settings);
      let now = 0;
      sim.onPointer(pointer(1, 800, 500), now);
      let sawSteal = false;
      let start: { x: number; y: number } | null = null;
      let dest: { x: number; y: number } | null = null;
      let peakSpeed = 0;
      let maxOffsetDrift = 0;
      let carryOffset: { x: number; y: number } | null = null;
      for (let i = 0; i < 320; i += 1) {
        now += 50;
        sim.step(0.05, now);
        const snap = sim.snapshot(now);
        if (snap.reactionKind === "steal") {
          if (!sawSteal) {
            sawSteal = true;
            start = { x: snap.cursorStealX, y: snap.cursorStealY };
          }
          peakSpeed = Math.max(peakSpeed, snap.charSpeedDps);
          if (snap.reactionProgress > 0.2 && snap.reactionProgress < 0.75) {
            const dx = snap.charX - snap.cursorStealX;
            const dy = snap.charY - snap.cursorStealY;
            if (!carryOffset) carryOffset = { x: dx, y: dy };
            maxOffsetDrift = Math.max(maxOffsetDrift, Math.hypot(dx - carryOffset.x, dy - carryOffset.y));
          }
          if (snap.reactionProgress > 0.85) {
            dest = { x: snap.cursorStealX, y: snap.cursorStealY };
          }
        } else if (sawSteal) {
          break;
        }
      }
      expect(sawSteal).toBe(true);
      expect(start).not.toBeNull();
      expect(dest).not.toBeNull();
      const trip = Math.hypot(dest!.x - start!.x, dest!.y - start!.y);
      expect(trip).toBeGreaterThan(200);
      expect(trip).toBeLessThan(435);
      expect(peakSpeed).toBeGreaterThan(120);
      expect(peakSpeed).toBeLessThan(430);
      // The pointer stays at one fixed offset from her anchor, so both move at
      // exactly the same speed for the whole carry.
      expect(maxOffsetDrift).toBeLessThan(0.01);
    }
  });

  it("keeps the stolen cursor at her mittens through the carry even with slow or fast follow settings", () => {
    for (const slow of [true, false]) {
      const settings = settingsWith((s) => {
        s.behavior.idleDelay = 5;
        s.behavior.sleepDelay = 15;
        // Isolate the cursor-steal timeline from the shared idle rotation.
        s.behavior.uppiesFrequency = 0;
        s.behavior.riceIdleFrequency = 0;
        s.behavior.cursorStealFrequency = 1;
        if (slow) {
          s.behavior.followSensitivity = 0.3;
          s.behavior.smoothing = 1;
          s.behavior.acceleration = 0.3;
        } else {
          s.behavior.followSensitivity = 2;
          s.behavior.smoothing = 0;
          s.behavior.acceleration = 2;
        }
      });
      const sim = new CompanionSimulation(settings);
      let now = 0;
      let seq = 1;
      sim.onPointer(pointer(seq, 800, 500), now);
      let sawSteal = false;
      let stealStartedAt = 0;
      let endedAt = 0;
      const carryDistances: number[] = [];
      for (let i = 0; i < 320; i += 1) {
        now += 50;
        sim.step(0.05, now);
        let snap = sim.snapshot(now);
        if (snap.reactionKind === "steal") {
          if (!sawSteal) {
            sawSteal = true;
            stealStartedAt = now;
          }
          if (snap.reactionProgress > 0.2 && snap.reactionProgress < 0.75) {
            carryDistances.push(
              Math.hypot(snap.charX - snap.cursorStealX, snap.charY - snap.cursorStealY),
            );
            // Simulate the OS echoing the pointer position back through the hook.
            seq += 1;
            sim.onPointer(pointer(seq, Math.round(snap.cursorStealX), Math.round(snap.cursorStealY), { dtMs: 8 }), now);
            snap = sim.snapshot(now);
            expect(snap.reactionKind).toBe("steal");
          }
        } else if (sawSteal) {
          endedAt = now;
          break;
        }
      }
      expect(sawSteal).toBe(true);
      expect(carryDistances.length).toBeGreaterThan(10);
      const min = Math.min(...carryDistances);
      const max = Math.max(...carryDistances);
      expect(max - min).toBeLessThan(1);
      expect(max).toBeLessThan(settings.appearance.characterSize * 0.28);
      expect(max).toBeGreaterThan(settings.appearance.characterSize * 0.14);
      // The heist runs its full timeline regardless of the speed settings.
      expect(endedAt - stealStartedAt).toBeGreaterThan(3000);
    }
  });

  it("starts the cursor-steal prank promptly when it is the only idle animation enabled", () => {
    const settings = settingsWith((s) => {
      s.behavior.idleDelay = 5;
      s.behavior.sleepDelay = 20;
      s.behavior.uppiesFrequency = 0;
      s.behavior.riceIdleFrequency = 0;
      s.behavior.cursorStealFrequency = 1;
    });
    const sim = new CompanionSimulation(settings);
    let now = 0;
    sim.onPointer(pointer(1, 960, 540), now);
    let stealStartedAt = 0;
    for (let i = 0; i < 400 && !stealStartedAt; i += 1) {
      now += 50;
      sim.step(0.05, now);
      if (sim.snapshot(now).reactionKind === "steal") stealStartedAt = now / 1000;
    }
    expect(stealStartedAt).toBeGreaterThanOrEqual(5.1);
    expect(stealStartedAt).toBeLessThan(5.4);
  });

  it("leaves the pointer alone when cursor-steal frequency is zero", () => {
    const settings = settingsWith((s) => {
      s.behavior.idleDelay = 5;
      s.behavior.sleepDelay = 12;
      s.behavior.uppiesFrequency = 0;
      s.behavior.riceIdleFrequency = 0;
      s.behavior.cursorStealFrequency = 0;
    });
    const sim = new CompanionSimulation(settings);
    let now = 0;
    sim.onPointer(pointer(1, 960, 540), now);
    let sawSteal = false;
    let sawPlayful = false;
    for (let i = 0; i < 300; i += 1) {
      now += 50;
      sim.step(0.05, now);
      const snap = sim.snapshot(now);
      if (snap.reactionKind === "steal") sawSteal = true;
      if (snap.playful) sawPlayful = true;
    }
    expect(sawSteal).toBe(false);
    expect(sawPlayful).toBe(true);
    expect(sim.snapshot(now).sleeping).toBe(true);
  });

  it("lets her own cursor echoes pass without resetting idle, and whistles innocently when caught", () => {
    const settings = settingsWith((s) => {
      s.behavior.idleDelay = 5;
      s.behavior.sleepDelay = 40;
      s.behavior.uppiesFrequency = 0;
      s.behavior.riceIdleFrequency = 0;
      s.behavior.cursorStealFrequency = 1;
    });
    const sim = new CompanionSimulation(settings);
    let now = 0;
    let seq = 1;
    sim.onPointer(pointer(seq, 960, 540), now);
    for (let i = 0; i < 172 && sim.snapshot(now).reactionKind !== "steal"; i += 1) {
      now += 50;
      sim.step(0.05, now);
    }
    let snap = sim.snapshot(now);
    expect(snap.reactionKind).toBe("steal");
    const startedIdle = snap.idleSeconds;

    // Advance into the carry. Her own OS echoes of SetCursorPos match the carry
    // target: they keep the prank running and do not count as user activity.
    const carryX = snap.cursorStealX;
    const carryY = snap.cursorStealY;
    for (let i = 0; i < 20; i += 1) {
      now += 50;
      sim.step(0.05, now);
      snap = sim.snapshot(now);
      if (Math.hypot(snap.cursorStealX - carryX, snap.cursorStealY - carryY) > 60) break;
    }
    for (let i = 0; i < 3; i += 1) {
      now += 50;
      sim.step(0.05, now);
      snap = sim.snapshot(now);
      seq += 1;
      sim.onPointer(pointer(seq, Math.round(snap.cursorStealX), Math.round(snap.cursorStealY), { dtMs: 8 }), now);
    }
    snap = sim.snapshot(now);
    expect(snap.reactionKind).toBe("steal");
    expect(snap.cursorStealActive).toBe(true);
    expect(snap.idleSeconds).toBeGreaterThan(startedIdle + 0.1);

    // Moving the pointer by hand catches her: the cursor is released where the
    // user moved it and she immediately switches to the innocent whistle face.
    now += 50;
    sim.step(0.05, now);
    const jumpX = Math.min(MONITOR.width - 20, snap.cursorStealX + 260);
    const jumpY = 300;
    seq += 1;
    sim.onPointer(pointer(seq, jumpX, jumpY, { dtMs: 16 }), now);
    snap = sim.snapshot(now);
    expect(snap.reactionKind).toBe("whistle");
    expect(snap.expression).toBe("whistle");
    expect(snap.cursorStealActive).toBe(false);
    expect(snap.cursorX).toBe(jumpX);
    expect(snap.cursorY).toBe(jumpY);
    expect(snap.idleSeconds).toBeLessThan(0.01);
    expect(sim.drainEvents().some((event) => event.type === "reaction" && event.kind === "whistle")).toBe(true);

    // The whistle is a short reaction; afterwards she can sneak a later prank.
    now += 60;
    sim.step(0.06, now);
    expect(sim.snapshot(now).reactionKind).toBe("whistle");
    now += WHISTLE_DURATION_MS;
    sim.step(0.05, now);
    snap = sim.snapshot(now);
    expect(snap.reactionKind).toBeNull();
    expect(snap.expression).toBe("");

    let laterSteal = false;
    // The interrupted prank takes the shared idle cancel cooldown (16 s at 1×).
    for (let i = 0; i < 360; i += 1) {
      now += 50;
      sim.step(0.05, now);
      if (sim.snapshot(now).reactionKind === "steal") laterSteal = true;
    }
    expect(laterSteal).toBe(true);
  });

  it("clamps into the new display when the overlay moves to a secondary monitor", () => {
    const sim = new CompanionSimulation(settingsWith());
    sim.onPointer(pointer(1, 700, 500), 0);
    const secondary = {
      monitorId: "\\\\.\\DISPLAY2",
      overlayX: 185,
      overlayY: -900,
      overlayWidth: 1600,
      overlayHeight: 900,
      monitorX: 185,
      monitorY: -900,
      monitorWidth: 1600,
      monitorHeight: 900,
      workX: 185,
      workY: -900,
      workWidth: 1600,
      workHeight: 860,
    };
    sim.onPointer(pointer(2, 700, -500, secondary), 16);
    const snap = sim.snapshot(16);
    expect(snap.monitorId).toBe("\\\\.\\DISPLAY2");
    expect(snap.monitorX).toBe(185);
    expect(snap.monitorY).toBe(-900);
    const bounds = characterBounds(
      { id: secondary.monitorId, x: 185, y: -900, width: 1600, height: 900, scaleFactor: 1 },
      DEFAULT_SETTINGS.appearance.characterSize,
    );
    expect(snap.charX).toBeGreaterThanOrEqual(bounds.minX - 1e-6);
    expect(snap.charX).toBeLessThanOrEqual(bounds.maxX + 1e-6);
    expect(snap.charY).toBeGreaterThanOrEqual(bounds.minY - 1e-6);
    expect(snap.charY).toBeLessThanOrEqual(bounds.maxY + 1e-6);
    expect(snap.local.charX).toBeGreaterThanOrEqual(0);
    expect(snap.local.charX).toBeLessThanOrEqual(1600);
  });

  it("walks to the screen edge before crossing to another display in auto mode", () => {
    const sim = new CompanionSimulation(settingsWith());
    sim.onPointer(pointer(1, 1700, 500), 0);
    let now = runSteps(sim, 0, 1400);
    const start = sim.snapshot(now);
    expect(start.monitorId).toBe(MONITOR.id);
    expect(start.monitorSwitchReady).toBe(false);

    // The cursor moves to a right-hand display. Native keeps the overlay on the
    // current monitor until the simulation says she has reached its edge.
    sim.onPointer(pointer(2, 2300, 500, { dtMs: 16 }), now + 16);
    now += 16;
    let snap = sim.snapshot(now);
    expect(snap.monitorId).toBe(MONITOR.id);
    expect(snap.monitorSwitchReady).toBe(false);

    const bounds = characterBounds(MONITOR, DEFAULT_SETTINGS.appearance.characterSize);
    let ready = false;
    for (let i = 0; i < 180 && !ready; i += 1) {
      now += 16;
      sim.step(0.016, now);
      snap = sim.snapshot(now);
      expect(snap.monitorId).toBe(MONITOR.id);
      ready = snap.monitorSwitchReady;
    }
    expect(ready).toBe(true);
    expect(snap.charX).toBeGreaterThan(bounds.maxX - 30);

    // The native overlay moves only now; she picks up from the new left edge.
    const secondary = {
      monitorId: "\\\\.\\DISPLAY2",
      overlayX: 1920,
      overlayY: 0,
      overlayWidth: 1920,
      overlayHeight: 1080,
      monitorX: 1920,
      monitorY: 0,
      monitorWidth: 1920,
      monitorHeight: 1080,
      workX: 1920,
      workY: 0,
      workWidth: 1920,
      workHeight: 1040,
    };
    sim.onPointer(pointer(3, 2300, 500, secondary), now + 16);
    now += 16;
    snap = sim.snapshot(now);
    const nextBounds = characterBounds(
      { id: secondary.monitorId, x: 1920, y: 0, width: 1920, height: 1080, scaleFactor: 1 },
      DEFAULT_SETTINGS.appearance.characterSize,
    );
    expect(snap.monitorId).toBe(secondary.monitorId);
    expect(snap.monitorSwitchReady).toBe(false);
    expect(snap.charX).toBeGreaterThanOrEqual(nextBounds.minX - 1e-6);
    expect(snap.charX).toBeLessThanOrEqual(nextBounds.minX + 2);
  });

  it("switches displays immediately when clicking on another screen", () => {
    const sim = new CompanionSimulation(settingsWith());
    sim.onPointer(pointer(1, 300, 500), 0);
    const now = runSteps(sim, 0, 300);
    sim.onPointer(pointer(2, 2300, 500, { clicks: ["left"] }), now + 16);
    expect(sim.snapshot(now + 16).monitorSwitchReady).toBe(true);
  });

  it("clears reactions and sleep when restarting the animation", () => {
    const settings = settingsWith((s) => {
      s.behavior.idleDelay = 1;
      s.behavior.sleepDelay = 2;
    });
    const sim = new CompanionSimulation(settings);
    let now = 0;
    sim.onPointer(pointer(1, 700, 500, { clicks: ["left"] }), 0);
    for (let i = 0; i < 80; i += 1) {
      now += 50;
      sim.step(0.05, now);
    }
    expect(sim.snapshot(now).sleeping).toBe(true);
    sim.restart(now);
    const restarted = sim.snapshot(now);
    expect(restarted.sleeping).toBe(false);
    expect(restarted.sleepBlend).toBe(0);
    expect(restarted.expression).toBe("");
    expect(restarted.reactionKind).toBeNull();
    expect(restarted.reactionDrag).toBe(false);
    expect(restarted.idleSeconds).toBeLessThan(0.01);
  });
});
