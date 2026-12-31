import type { PerformanceSettings } from "../character/types";

/**
 * Demand-driven pacing for the transparent overlay.
 *
 * A permanently running requestAnimationFrame loop makes WebView2 ask the
 * compositor for a frame on every display refresh (240 Hz on high-refresh
 * monitors), even when the overlay only paints 60 frames or is asleep. The
 * overlay therefore waits with a timer between frames and lowers the cadence
 * while the companion is resting.
 */

/** Awake but calm idle poses (slow sway, blink) look smooth at 20 FPS. */
export const IDLE_FPS_CAP = 20;
/** Asleep: very slow breathing and drifting Z particles are fine at 10 FPS. */
export const SLEEP_FPS_CAP = 10;
/** A moving pointer keeps idle gazing/playful poses at full cadence this long. */
export const POINTER_GRACE_MS = 600;
/**
 * Longest simulation step the simulation/rig accept. Covers the 100 ms sleep
 * cadence plus timer/rAF jitter so resting animations keep real-time speed;
 * active frames are many times shorter than this.
 */
export const MAX_FRAME_DT = 0.15;

export type OverlayRestState = "active" | "idle" | "sleeping" | "paused";

export interface FramePacing {
  fps: number;
  intervalMs: number;
  /** True when the frame is throttled below the configured awake cadence. */
  resting: boolean;
}

export function resolveFramePacing(
  performance: Pick<PerformanceSettings, "fpsLimit" | "lowPowerMode">,
  rest: OverlayRestState,
): FramePacing {
  const requested = Number.isFinite(performance.fpsLimit) ? performance.fpsLimit : 60;
  let fps = Math.max(1, requested);
  if (performance.lowPowerMode) fps = Math.min(fps, 30);
  if (rest === "paused" || rest === "idle") fps = Math.min(fps, IDLE_FPS_CAP);
  else if (rest === "sleeping") fps = Math.min(fps, SLEEP_FPS_CAP);
  return { fps, intervalMs: 1000 / fps, resting: rest !== "active" };
}

export function resolveRestState(input: {
  paused: boolean;
  sleeping: boolean;
  calmIdle: boolean;
}): OverlayRestState {
  if (input.paused) return "paused";
  if (input.sleeping) return "sleeping";
  if (input.calmIdle) return "idle";
  return "active";
}

export interface IdlePoseSnapshot {
  state: string;
  reactionKind: string | null;
  shoeOut: boolean;
  dragging: boolean;
  movingBlend: number;
}

/** True while asleep with no recent pointer input waking her up. */
export function isSettledSleep(sleeping: boolean, lastPointerAt: number, nowMs: number): boolean {
  return sleeping && nowMs - lastPointerAt > POINTER_GRACE_MS;
}

/**
 * True when she is idling in place: standing or playful idling (the slow
 * bounce after the idle delay), with no reaction, shoes or pointer movement
 * needing the full awake cadence.
 */
export function isCalmIdle(
  snapshot: IdlePoseSnapshot | null,
  lastPointerAt: number,
  nowMs: number,
): boolean {
  if (!snapshot) return false;
  if (snapshot.state !== "idle" || snapshot.dragging) return false;
  if (snapshot.reactionKind !== null || snapshot.shoeOut) return false;
  if (snapshot.movingBlend > 0.05) return false;
  return nowMs - lastPointerAt > POINTER_GRACE_MS;
}

/**
 * Deadline (real time) for the next frame on a fixed-rate grid.
 *
 * A frame that ran slightly late keeps the grid phase so timer/rAF delivery
 * lateness does not add up and slow the cadence down. After an early wakeup
 * (deadline still in the future) or a long stall/render overrun the grid is
 * re-anchored from the frame start instead of bursting catch-up frames.
 */
export function advanceFrameDue(
  pendingDueAt: number,
  frameStartedAt: number,
  intervalMs: number,
): number {
  const onGrid =
    pendingDueAt > 0 &&
    frameStartedAt >= pendingDueAt &&
    frameStartedAt - pendingDueAt < intervalMs * 0.5 &&
    pendingDueAt + intervalMs > frameStartedAt;
  return onGrid ? pendingDueAt + intervalMs : frameStartedAt + intervalMs;
}
