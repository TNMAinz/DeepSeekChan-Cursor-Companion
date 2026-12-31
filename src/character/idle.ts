import { RICE_REQUEST_DURATION_MS, RICE_REASK_GAP_MS } from "./riceMeal";
import type { BehaviorSettings } from "./types";
import {
  WATCHING_CANCEL_COOLDOWN_MS,
  WATCHING_DURATION_MS,
  WATCHING_REASK_GAP_MS,
} from "./watching";
import {
  UPPIES_FREQUENCY_DEFAULT,
  UPPIES_FREQUENCY_MAX,
  UPPIES_FREQUENCY_MIN,
  UPPIES_IDLE_COOLDOWN_MS,
  UPPIES_IDLE_DURATION_MS,
  UPPIES_REASK_GAP_MS,
} from "./uppies";

/** Idle animations that can play during playful idle. Add a new entry to extend the rotation. */
export type IdleAnimationId = "uppies" | "steal" | "rice" | "watching";

/** Idle mischief: she steals the pointer, carries it off somewhere random with a smug grin. */
export const STEAL_DURATION_MS = 3400;
/** Quiet gap after a completed cursor-steal prank at 1×. */
export const STEAL_REASK_GAP_MS = 5000;

/** Idle animations start this soon after playful idle begins. */
export const IDLE_ENTER_DELAY_S = 0.15;
/** Short quiet beat between one idle animation ending and the next beginning. */
export const IDLE_GAP_S = 0.25;
export const IDLE_GAP_MS = Math.round(IDLE_GAP_S * 1000);

export interface IdleAnimationSpec {
  id: IdleAnimationId;
  /** Behavior setting that stores this animation's 0–2.5 frequency multiplier. */
  frequencyKey:
    | "uppiesFrequency"
    | "cursorStealFrequency"
    | "riceIdleFrequency"
    | "watchingFrequency";
  /** How long one play holds the idle stage. */
  durationMs: number;
  /** Normal gap after a completed play at 1×; scaled inversely by the multiplier. */
  reaskGapMs: number;
  /** Quiet cooldown after an interrupted play at 1×. */
  cancelCooldownMs: number;
  /** Extra gates that predate the frequency system. */
  needsClickReactions?: boolean;
  needsFullMotion?: boolean;
  /** Long, calm idle moments (watching) may run past the sleep timer and then hand over to sleep. */
  mayOutlastSleep?: boolean;
}

export const IDLE_ANIMATIONS: readonly IdleAnimationSpec[] = [
  {
    id: "uppies",
    frequencyKey: "uppiesFrequency",
    durationMs: UPPIES_IDLE_DURATION_MS,
    reaskGapMs: UPPIES_REASK_GAP_MS,
    cancelCooldownMs: UPPIES_IDLE_COOLDOWN_MS,
  },
  {
    id: "steal",
    frequencyKey: "cursorStealFrequency",
    durationMs: STEAL_DURATION_MS,
    reaskGapMs: STEAL_REASK_GAP_MS,
    cancelCooldownMs: UPPIES_IDLE_COOLDOWN_MS,
  },
  {
    id: "rice",
    frequencyKey: "riceIdleFrequency",
    durationMs: RICE_REQUEST_DURATION_MS,
    reaskGapMs: RICE_REASK_GAP_MS,
    cancelCooldownMs: UPPIES_IDLE_COOLDOWN_MS,
    needsClickReactions: true,
    needsFullMotion: true,
  },
  {
    id: "watching",
    frequencyKey: "watchingFrequency",
    durationMs: WATCHING_DURATION_MS,
    reaskGapMs: WATCHING_REASK_GAP_MS,
    cancelCooldownMs: WATCHING_CANCEL_COOLDOWN_MS,
    mayOutlastSleep: true,
  },
];

export type IdleBehaviorSettings = Pick<
  BehaviorSettings,
  | "idleDelay"
  | "sleepDelay"
  | "uppiesFrequency"
  | "cursorStealFrequency"
  | "riceIdleFrequency"
  | "watchingFrequency"
  | "clickReactions"
>;

export function idleAnimationSpec(id: IdleAnimationId): IdleAnimationSpec {
  const spec = IDLE_ANIMATIONS.find((item) => item.id === id);
  if (!spec) throw new Error(`Unknown idle animation: ${id}`);
  return spec;
}

/** Clamp a frequency multiplier to the shared 0–2.5 range (0 turns the animation off). */
export function clampIdleFrequency(value: number | undefined): number {
  if (value === undefined) return UPPIES_FREQUENCY_DEFAULT;
  if (!Number.isFinite(value)) return UPPIES_FREQUENCY_MIN;
  return Math.min(UPPIES_FREQUENCY_MAX, Math.max(UPPIES_FREQUENCY_MIN, value));
}

export function idleFrequency(
  behavior: Partial<IdleBehaviorSettings>,
  id: IdleAnimationId,
): number {
  return clampIdleFrequency(behavior[idleAnimationSpec(id).frequencyKey]);
}

/** Scale a quiet cooldown by the frequency multiplier (0 means off; no cooldown needed). */
export function scaleIdleCooldownMs(frequency: number | undefined, baseMs: number): number {
  const f = clampIdleFrequency(frequency);
  return f <= 0 ? 0 : baseMs / f;
}

export function idleReaskMs(
  behavior: Partial<IdleBehaviorSettings>,
  id: IdleAnimationId,
): number {
  const spec = idleAnimationSpec(id);
  return scaleIdleCooldownMs(idleFrequency(behavior, id), spec.reaskGapMs);
}

export function idleCancelCooldownMs(
  behavior: Partial<IdleBehaviorSettings>,
  id: IdleAnimationId,
): number {
  const spec = idleAnimationSpec(id);
  return scaleIdleCooldownMs(idleFrequency(behavior, id), spec.cancelCooldownMs);
}

/** Timestamp when an idle animation may next come around after finishing (or being cancelled). */
export function nextIdleDueAt(
  behavior: Partial<IdleBehaviorSettings>,
  id: IdleAnimationId,
  nowMs: number,
  cancelled = false,
): number {
  const cooldown = cancelled ? idleCancelCooldownMs(behavior, id) : idleReaskMs(behavior, id);
  return nowMs + cooldown;
}

export interface IdlePickOptions {
  nowMs: number;
  idleSeconds: number;
  behavior: IdleBehaviorSettings;
  reducedMotion?: boolean;
  /** Per-animation timestamp when it next becomes due; missing means ready now. */
  dueAt?: Partial<Record<IdleAnimationId, number>>;
  /** Do not start before this timestamp so animations keep a short quiet beat. */
  gapUntilMs?: number;
  /** Random roll in [0, 1) used to pick among ready animations (defaults to Math.random). */
  random?: () => number;
}

export interface IdleAnimationPlan {
  id: IdleAnimationId;
  durationMs: number;
  frequency: number;
  /** The due timestamp that won this pick (useful in tests). */
  dueAt: number;
}

/**
 * Choose the next idle animation for playful idle. Only animations with a
 * positive frequency, whose extra gates pass, whose cooldown has elapsed, and
 * whose full play plus quiet beat fits before sleep are considered. One of
 * those ready animations is picked at random so turns never settle into table
 * order, while each animation's frequency slider scales how soon its own
 * cooldown comes back around. Only one is returned so idle moments never
 * overlap.
 */
export function pickIdleAnimation(options: IdlePickOptions): IdleAnimationPlan | null {
  const { nowMs, idleSeconds, behavior, reducedMotion = false } = options;
  const dueAt = options.dueAt ?? {};
  const gapUntilMs = options.gapUntilMs ?? -Infinity;
  const random = options.random ?? Math.random;
  const idle = Math.max(0, behavior.idleDelay);
  const sleep = behavior.sleepDelay;
  if (!Number.isFinite(sleep) || sleep <= 0) return null;
  if (idleSeconds < idle + IDLE_ENTER_DELAY_S) return null;
  if (idleSeconds >= sleep) return null;
  if (nowMs < gapUntilMs) return null;

  const ready: IdleAnimationPlan[] = [];
  for (const spec of IDLE_ANIMATIONS) {
    const frequency = clampIdleFrequency(behavior[spec.frequencyKey]);
    if (frequency <= 0) continue;
    if (spec.needsClickReactions && !behavior.clickReactions) continue;
    if (spec.needsFullMotion && reducedMotion) continue;
    if (!spec.mayOutlastSleep && idleSeconds + spec.durationMs / 1000 + IDLE_GAP_S > sleep + 1e-6) {
      continue;
    }
    const readyAt = dueAt[spec.id] ?? -Infinity;
    if (nowMs < readyAt) continue;
    ready.push({ id: spec.id, durationMs: spec.durationMs, frequency, dueAt: readyAt });
  }
  if (ready.length === 0) return null;
  const roll = random();
  const normalized = Number.isFinite(roll) ? Math.min(0.999999, Math.max(0, roll)) : 0;
  return ready[Math.floor(normalized * ready.length)];
}
