/** Right-button hold must reach this long before she switches from a tap to Uppies. */
export const UPPIES_HOLD_MS = 300;
/** The calling face lasts for one synthesized Uppies cue before settling to the expectant face. */
export const UPPIES_VOICE_MS = 700;
/** Quiet idle request length. */
export const UPPIES_IDLE_DURATION_MS = 3000;
/** Happy skip-walk celebration after letting go of a held Uppies request. */
export const UPPIES_SKIP_MS = 3000;
/** Quiet cooldown after an interrupted idle request at 1× so she does not immediately ask again. */
export const UPPIES_IDLE_COOLDOWN_MS = 16_000;
/** Starting CSS width of the supplied 2:1 "Uppies?" cloud. */
export const UPPIES_CLOUD_WIDTH = 140;
/** Width of the supplied square Happy-heart asset. */
export const UPPIES_HEART_WIDTH = 54;
/** Idle-request frequency multiplier limits; 0 turns idle Uppies requests off. */
export const UPPIES_FREQUENCY_MIN = 0;
export const UPPIES_FREQUENCY_MAX = 2.5;
export const UPPIES_FREQUENCY_DEFAULT = 1;
/** Quiet gap after a completed idle request before she may ask again at 1×. */
export const UPPIES_REASK_GAP_MS = 4000;
/** Settings gallery preview length for the full ask → call → happy → skip sequence. */
export const UPPIES_PREVIEW_DURATION_MS = 6700;

export type UppiesPhase = "off" | "idle" | "calling" | "happy" | "skip";

export interface UppiesPreviewBeat {
  phase: UppiesPhase;
  expression: string;
  /** Milliseconds since this beat began, for the procedural pose clock. */
  phaseElapsedMs: number;
}

const UPPIES_PREVIEW_BEATS: { phase: UppiesPhase; untilMs: number; expression: string }[] = [
  // Match the real idle request: keep asking "Uppies?" for the full three seconds.
  { phase: "idle", untilMs: UPPIES_IDLE_DURATION_MS, expression: "uppiesWait" },
  { phase: "calling", untilMs: UPPIES_IDLE_DURATION_MS + UPPIES_VOICE_MS, expression: "uppies" },
  { phase: "happy", untilMs: UPPIES_IDLE_DURATION_MS + UPPIES_VOICE_MS + 1100, expression: "uppiesJoy" },
  { phase: "skip", untilMs: UPPIES_PREVIEW_DURATION_MS, expression: "uppiesJoy" },
];

/** Map a gallery-preview timestamp onto the ask → call → happy → skip beats. */
export function uppiesPreviewAt(elapsedMs: number): UppiesPreviewBeat {
  const t = Number.isFinite(elapsedMs) ? Math.max(0, elapsedMs) : 0;
  let start = 0;
  for (const beat of UPPIES_PREVIEW_BEATS) {
    if (t < beat.untilMs || beat.phase === "skip") {
      return { phase: beat.phase, expression: beat.expression, phaseElapsedMs: Math.max(0, t - start) };
    }
    start = beat.untilMs;
  }
  return { phase: "skip", expression: "uppiesJoy", phaseElapsedMs: 0 };
}

export function clampUppiesFrequency(value: number | undefined): number {
  if (value === undefined) return UPPIES_FREQUENCY_DEFAULT;
  if (!Number.isFinite(value)) return UPPIES_FREQUENCY_MIN;
  return Math.min(UPPIES_FREQUENCY_MAX, Math.max(UPPIES_FREQUENCY_MIN, value));
}

/** Quiet gap after a completed request at the configured frequency (off = 0; no schedule runs anyway). */
export function uppiesIdleReaskMs(frequency: number | undefined): number {
  const f = clampUppiesFrequency(frequency);
  return f <= 0 ? 0 : UPPIES_REASK_GAP_MS / f;
}

/** Quiet cooldown after an interrupted/cancelled request at the configured frequency (off = 0). */
export function uppiesIdleCancelCooldownMs(frequency: number | undefined): number {
  const f = clampUppiesFrequency(frequency);
  return f <= 0 ? 0 : UPPIES_IDLE_COOLDOWN_MS / f;
}

export interface UppiesReleaseVariation {
  hopHeight: number;
  cadence: number;
  swing: number;
  bounce: number;
  roll: number;
  tail: number;
  lean: number;
  /** Alternates which leg kicks first so consecutive releases do not mirror-lock. */
  lead: 1 | -1;
}

export const DEFAULT_UPPIES_RELEASE_VARIATION: UppiesReleaseVariation = {
  hopHeight: 1,
  cadence: 1,
  swing: 1,
  bounce: 1,
  roll: 1,
  tail: 1,
  lean: 1,
  lead: 1,
};

/** Roll a fresh set of release skip-walk proportions so each let-go feels different. */
export function makeUppiesReleaseVariation(random: () => number = Math.random): UppiesReleaseVariation {
  const roll = (): number => {
    const value = random();
    return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0.5;
  };
  const between = (min: number, max: number): number => min + (max - min) * roll();
  return {
    hopHeight: between(0.72, 1.3),
    cadence: between(0.86, 1.14),
    swing: between(0.8, 1.22),
    bounce: between(0.8, 1.22),
    roll: between(0.8, 1.22),
    tail: between(0.9, 1.12),
    lean: between(0.85, 1.15),
    lead: roll() < 0.5 ? 1 : -1,
  };
}

/** Which overlay art belongs to each phase: only the idle ask shows the cloud, and the happy held beat shows the heart. */
export function uppiesOverlayArt(phase: UppiesPhase): { cloud: boolean; heart: boolean } {
  return { cloud: phase === "idle", heart: phase === "happy" };
}

export interface UppiesHeadPoint {
  /** Head-top centre in overlay-local CSS pixels. */
  x: number;
  y: number;
  /** Rough half-width of her hair at the crown, overlay-local CSS pixels. */
  halfWidth: number;
}

export interface UppiesBounds {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface UppiesCloudPlacement {
  left: number;
  top: number;
  width: number;
  height: number;
  /** Which supplied cloud SVG to use: tail-left sits to her right, tail-right to her left. */
  tail: "left" | "right";
}

export interface UppiesHeartPlacement {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Place the 2:1 "Uppies?" bubble above her projected crown, flipping which
 * side the tail points to when a screen edge crowds the preferred side. The
 * artwork itself is never mirrored; the two supplied tail images are used
 * as drawn. Returns null when there is genuinely no clear space.
 */
export function placeUppiesCloud(
  head: UppiesHeadPoint,
  bounds: UppiesBounds,
  width: number = UPPIES_CLOUD_WIDTH,
): UppiesCloudPlacement | null {
  const { x, y, halfWidth } = head;
  const pad = 6;
  const L = bounds.left + pad;
  const R = bounds.right - pad;
  const T = bounds.top + pad;
  const B = bounds.bottom - pad;
  const w = Math.min(width, R - L);
  const h = w / 2;
  if (w < 72 || B - T < h) return null;
  const clamp = (n: number, a: number, b: number): number => Math.max(a, Math.min(n, b));
  const preferRight = R - x >= x - L;
  for (const right of [preferRight, !preferRight]) {
    const top = y - h - 5;
    const left = clamp(x - (right ? 0.1 : 0.9) * w, L, R - w);
    if (top >= T && top + h <= B && (right ? left + w / 2 >= x : left + w / 2 <= x)) {
      return { left, top, width: w, height: h, tail: right ? "left" : "right" };
    }
  }
  for (const right of [preferRight, !preferRight]) {
    const left = right ? x + halfWidth + pad : x - halfWidth - pad - w;
    if (left >= L && left + w <= R) {
      return {
        left,
        top: clamp(y, T, B - h),
        width: w,
        height: h,
        tail: right ? "left" : "right",
      };
    }
  }
  return null;
}

/** Place the square Happy-heart above the crown, falling back beside her at the top edge. */
export function placeUppiesHeart(
  head: UppiesHeadPoint,
  bounds: UppiesBounds,
  width: number = UPPIES_HEART_WIDTH,
): UppiesHeartPlacement | null {
  const { x, y, halfWidth } = head;
  const pad = 6;
  const L = bounds.left + pad;
  const R = bounds.right - pad;
  const T = bounds.top + pad;
  const B = bounds.bottom - pad;
  const w = Math.min(width, R - L);
  if (w < 32 || B - T < w) return null;
  const clamp = (n: number, a: number, b: number): number => Math.max(a, Math.min(n, b));
  const aboveTop = y - w - 6;
  if (aboveTop >= T && aboveTop + w <= B) {
    return { left: clamp(x - w / 2, L, R - w), top: aboveTop, width: w, height: w };
  }
  const preferRight = R - x >= x - L;
  for (const right of [preferRight, !preferRight]) {
    const left = right ? x + halfWidth + pad : x - halfWidth - pad - w;
    if (left >= L && left + w <= R) {
      return { left, top: clamp(y - w / 2, T, B - w), width: w, height: w };
    }
  }
  return null;
}
