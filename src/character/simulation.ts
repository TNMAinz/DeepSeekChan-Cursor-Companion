import type {
  FollowOffset,
  MonitorInfo,
  PointerPayload,
  Settings,
} from "./types";
import {
  IDLE_GAP_MS,
  STEAL_DURATION_MS,
  nextIdleDueAt,
  pickIdleAnimation,
  type IdleAnimationId,
} from "./idle";
import {
  UPPIES_HOLD_MS,
  UPPIES_SKIP_MS,
  UPPIES_VOICE_MS,
  type UppiesPhase,
} from "./uppies";
import {
  RICE_FEED_CUTOFF_MS,
  RICE_FEED_MIN_AT_MS,
  RICE_THANKS_DURATION_MS,
  type RicePhase,
} from "./riceMeal";
import {
  WATCHING_ARRIVE_RATIO,
  WATCHING_SIT_DROP_RATIO,
  WATCHING_WALK_EASE_RATIO,
  WATCHING_WALK_SPEED_RATIO,
  WATCHING_WATCH_MS,
  watchingBackYaw,
  watchingCornerFor,
  type WatchingCorner,
  type WatchingPhase,
} from "./watching";

export { STEAL_DURATION_MS } from "./idle";

export type { UppiesPhase } from "./uppies";
export type { RicePhase } from "./riceMeal";
export type { WatchingPhase, WatchingCorner } from "./watching";

export type LocomotionState = "idle" | "walk" | "run";
export type CompanionStateName = "idle" | "walking" | "running" | "reacting" | "sleeping";
export type ReactionKind =
  | "slapLeft"
  | "slapRight"
  | "catch"
  | "swipeUp"
  | "swipeDown"
  | "dizzy"
  | "shoeThrow"
  | "shoePickup"
  | "carry"
  | "grab"
  | "steal"
  | "whistle";
export type ReactionHand = "left" | "right" | "both";
export type SimEventType =
  | "click"
  | "reaction"
  | "reaction-end"
  | "pull-release"
  | "uppies"
  | "rice"
  | "watching"
  | "sleep"
  | "wake";

export interface SimEvent {
  type: SimEventType;
  kind?: ReactionKind;
  label?: string;
}

export interface MonitorFrame {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  scaleFactor: number;
}

export interface SimulationSnapshot {
  initialized: boolean;
  monitorId: string;
  monitorX: number;
  monitorY: number;
  monitorWidth: number;
  monitorHeight: number;
  /** Pointer is on another display and she has reached this display's edge in auto mode. */
  monitorSwitchReady: boolean;
  scaleFactor: number;
  cursorX: number;
  cursorY: number;
  charX: number;
  charY: number;
  velocityX: number;
  velocityY: number;
  accelX: number;
  accelY: number;
  charSpeedDps: number;
  pointerSpeedDps: number;
  targetDistDps: number;
  yaw: number;
  gazeX: number;
  gazeY: number;
  headYaw: number;
  headPitch: number;
  movingBlend: number;
  runningBlend: number;
  sleepBlend: number;
  playfulBlend: number;
  playful: boolean;
  sleeping: boolean;
  idleSeconds: number;
  dragging: boolean;
  expression: string;
  reactionKind: ReactionKind | null;
  reactionHand: ReactionHand | null;
  reactionTier: number;
  reactionHeld: boolean;
  reactionDrag: boolean;
  reactionTargetX: number;
  reactionTargetY: number;
  /** True while any of her shoes is off her foot (in her hand, in flight, on the floor, or being put back on). */
  shoeOut: boolean;
  /** Where the focused out shoe rests (global CSS px; valid while shoeOut). */
  shoeX: number;
  shoeY: number;
  /** Which leg the focused out shoe belongs to (0 = +X leg, 1 = -X leg). */
  shoeLeg: number;
  /** Both shoes tracked independently: index 0 = +X leg, 1 = -X leg. */
  shoes: { out: boolean; x: number; y: number }[];
  /** Pointer velocity in logical CSS px/s (+x right, +y down). */
  pointerVelX: number;
  pointerVelY: number;
  /** Unit screen-space direction (+x right, +y down) of the grab & haul pull. */
  pullHeadingX: number;
  pullHeadingY: number;
  /** Smoothed pointer speed during a grab & haul, logical CSS px/s. */
  pullSpeed: number;
  /** 0..1 pulse that peaks right after a sharp direction reversal. */
  pullReversal: number;
  reactionElapsed: number;
  reactionDuration: number;
  reactionProgress: number;
  /** Uppies request state: quiet idle ask, right-button hold call/happy, or release skip-walk. */
  uppiesPhase: UppiesPhase;
  /** Rice bowl idle: empty-bowl ask waiting for one left click, or the thanks meal. */
  ricePhase: RicePhase;
  /** Screen-watching idle: "walking" to a bottom corner, then "watching" the screen. */
  watchingPhase: WatchingPhase;
  /** Bottom corner she picked for the current watch session, or null while off. */
  watchingSide: WatchingCorner | null;
  /** Seconds since she sat down in the corner and turned around (0 while walking/off). */
  watchingElapsed: number;
  /** True while her idle prank is puppeteering the real pointer around her. */
  cursorStealActive: boolean;
  /** Global physical-pixel target for the stolen pointer while cursorStealActive. */
  cursorStealX: number;
  cursorStealY: number;
  scrollBiasY: number;
  state: CompanionStateName;
  locomotion: LocomotionState;
  local: {
    charX: number;
    charY: number;
    cursorX: number;
    cursorY: number;
  };
}

const TAU = Math.PI * 2;
const DEFAULT_OFFSET = { x: 0.7660444431, y: 0.6427876097 }; // ~40° below-right

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function damp(current: number, target: number, rate: number, dt: number): number {
  return current + (target - current) * (1 - Math.exp(-rate * dt));
}

function smoothstep(t: number): number {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
}

export function normalizeAngle(angle: number): number {
  let a = angle % TAU;
  if (a > Math.PI) a -= TAU;
  if (a < -Math.PI) a += TAU;
  return a;
}

/** Shortest signed angular difference from `from` to `to`. */
export function angleDelta(from: number, to: number): number {
  return normalizeAngle(to - from);
}

export function offsetVector(offset: FollowOffset, distance: number): { x: number; y: number } {
  switch (offset) {
    case "leftBelow":
      return { x: -DEFAULT_OFFSET.x * distance, y: DEFAULT_OFFSET.y * distance };
    case "above":
      return { x: 0, y: -distance };
    case "behind":
    case "rightBelow":
    default:
      return { x: DEFAULT_OFFSET.x * distance, y: DEFAULT_OFFSET.y * distance };
  }
}

export interface CharacterBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

/** Anchor bounds keep the whole character (plus a small breathing margin) on screen. */
export function characterBounds(monitor: MonitorFrame, characterSize: number): CharacterBounds {
  const scale = monitor.scaleFactor;
  const halfW = Math.min((characterSize * 0.44 + 6) * scale, monitor.width / 2);
  const halfH = Math.min((characterSize * 0.5 + 8) * scale, monitor.height / 2);
  return {
    minX: monitor.x + halfW,
    maxX: monitor.x + monitor.width - halfW,
    minY: monitor.y + halfH,
    maxY: monitor.y + monitor.height - halfH,
  };
}

export function clampPointToBounds(x: number, y: number, bounds: CharacterBounds): { x: number; y: number } {
  return {
    x: clamp(x, bounds.minX, Math.max(bounds.minX, bounds.maxX)),
    y: clamp(y, bounds.minY, Math.max(bounds.minY, bounds.maxY)),
  };
}

export const SHOE_THROW_DURATION_MS = 1500;
export const SHOE_PICKUP_DURATION_MS = 1750;
/** Character-anchor fractions: the floor (feet line) sits this far below the stage anchor. */
export const SHOE_FLOOR_RATIO = 1.08 / 2.2;
/** Clicks farther than this many character heights (or past the normal follow ring) throw the shoe instead. */
const SHOE_THROW_MIN_HEIGHTS = 1.5;
const SHOE_THROW_FOLLOW_MARGIN = 1.2;
/** She starts the pick-up once her anchor is this close (in character heights) to the fallen shoes. */
const SHOE_PICKUP_RADIUS = 0.12;
/** Longest auto monitor-following waits for her to reach the edge before switching anyway. */
const MONITOR_SWITCH_TIMEOUT_MS = 3500;
/** Dizzy spell: wobble -> topple -> butt landing -> dazed sit -> get up cutely. */
export const DIZZY_DURATION_MS = 4300;
/** Caught in the act: she plants the pointer and whistles innocently with floating notes. */
export const WHISTLE_DURATION_MS = 1650;
/** Happy skip-walk orbit around the cursor after releasing an Uppies hold. */
const UPPIES_SKIP_ANGULAR_RATE = 2.45;
const UPPIES_SKIP_ORBIT_ASPECT = 0.78;
/** Prank timeline fractions: step up and grab, carry it over, then let go. */
export const STEAL_GRAB_P = 0.14;
export const STEAL_MOVE_END_P = 0.78;
export const STEAL_RELEASE_P = 0.86;
/** The stolen pointer hugs her chest just inside her mittens while she carries it, in character heights. */
const STEAL_CARRY_SIDE_RATIO = 0.05;
const STEAL_CARRY_DROP_RATIO = 0.19;
/** Pointer moves this close (logical px) to a recent prank target count as her own. */
const STEAL_CURSOR_TOLERANCE_RATIO = 12;
/** Recent prank cursor targets kept around to recognise the OS pointer echoes she causes. */
const STEAL_CURSOR_TRAIL_MS = 220;

const REACTION_SPEC: Record<ReactionKind, { expression: string; durationMs: number }> = {
  slapLeft: { expression: "pout", durationMs: 1080 },
  slapRight: { expression: "pout", durationMs: 1140 },
  catch: { expression: "shock", durationMs: 1120 },
  swipeUp: { expression: "shock", durationMs: 560 },
  swipeDown: { expression: "shock", durationMs: 560 },
  dizzy: { expression: "shock", durationMs: DIZZY_DURATION_MS },
  shoeThrow: { expression: "pout", durationMs: SHOE_THROW_DURATION_MS },
  shoePickup: { expression: "happy", durationMs: SHOE_PICKUP_DURATION_MS },
  carry: { expression: "pout", durationMs: 3000 },
  grab: { expression: "pout", durationMs: 2400 },
  steal: { expression: "smirk", durationMs: STEAL_DURATION_MS },
  whistle: { expression: "whistle", durationMs: WHISTLE_DURATION_MS },
};

/**
 * Staging ratios (fractions of character height). The companion steps next to
 * the click point and turns toward it so the rigid arm can slap it without
 * stretching: her left hand stands on the point's left side (turning right to
 * face it) and her right hand mirrors that, with the point at shoulder height
 * just outside her hair. The two-hand catch stands squarely above the point
 * and scoops down to it in front of her apron.
 */
const SLAP_STANCE_SIDE = 0.227;
const SLAP_STANCE_RISE = 0.1;
const CATCH_STANCE_RISE = 0.2;
/**
 * Pick-up collar carry geometry (shared with the reaction choreographer). The
 * cursor pinches the collar/top of her head and she hangs below it, hoisted
 * clear of the ground like the DeepSeek-chan desktop pet's collar carry. The
 * character centre anchor sits 1.08 m above the floor (camera target), so the
 * hold point is the collar height plus the carry lift measured from there.
 */
export const CARRY_LIFT_M = 0.38;
export const CARRY_COLLAR_Y_M = 2.08;
export const HANG_STANCE_RISE = (CARRY_COLLAR_Y_M + CARRY_LIFT_M - 1.08) / 2.2;
/** Shared press gesture thresholds: hold this long on her to carry, or drag this far anywhere to haul. */
export const PULL_ENTER_MS = 180;
export const PULL_ENTER_PX = 5;
/** Grip release, knee soften, rebound and settle before normal following resumes. */
export const PULL_RELEASE_MS = 420;
/**
 * A drag that starts farther than this from her haul stance (in character
 * heights) makes her hurry over and grab the cursor on arrival instead of
 * snapping straight into the pull pose from across the screen.
 */
export const PULL_APPROACH_REACH_RATIO = 0.3;
/** Fixed speed for that walk/run over (character heights per second); never scaled by follow speed settings. */
const PULL_APPROACH_SPEED_RATIO = 3;
/** She eases down toward the grip stance over this distance, in character heights. */
const PULL_APPROACH_EASE_RATIO = 0.6;
/**
 * How quickly the tiny reach-in offset closes once her hands catch the grip.
 * After that she sits exactly on the haul stance every frame, so the cursor
 * cannot creep ahead of her hands at any drag speed.
 */
const PULL_SETTLE_RATE = 18;
/**
 * Release tail of the white-glove collar carry, matched to the choreography
 * timings in reactionPose (seconds): hoist, fall, dazed sit and stand back up.
 * A short hold lets go from barely off the floor, so it becomes a quick
 * put-down instead of a full fall and dazed spell.
 */
const CARRY_HOIST_DELAY_S = 0.07;
const CARRY_HOIST_TIME_S = 0.27;
const CARRY_FALL_TIME_S = 0.46;
const CARRY_DAZED_TIME_S = 1.12;
const CARRY_STAND_TIME_S = 0.5;

function carryReleaseDurationMs(heldMs: number): number {
  const heldSec = Math.max(0, heldMs / 1000);
  const hoistT = clamp((heldSec - CARRY_HOIST_DELAY_S) / CARRY_HOIST_TIME_S, 0, 1);
  const releaseRatio = clamp(1 - Math.pow(1 - hoistT, 3), 0, 1);
  const fallTime = CARRY_FALL_TIME_S * (0.32 + 0.68 * releaseRatio);
  const dazedT = clamp((releaseRatio - 0.18) / (0.8 - 0.18), 0, 1);
  const dazedTime = CARRY_DAZED_TIME_S * dazedT * dazedT * (3 - 2 * dazedT);
  return (fallTime + dazedTime + CARRY_STAND_TIME_S) * 1000 + 120;
}
/** Standoff between the grip (cursor) and her stage anchor while hauling, in character heights. */
export const PULL_STANDOFF_RATIO = 0.17;
/** Vertical grip bias for horizontal pulls, in character heights (keeps the grip at chest height). */
export const PULL_GRIP_BIAS_RATIO = 0.08;
/** Velocity dead-zone with hysteresis for the pull heading, logical CSS px/s. */
const PULL_HEADING_ENTER_DPS = 55;
const PULL_HEADING_EXIT_DPS = 28;
const PULL_HEADING_RATE = 11;
const PULL_REVERSAL_MS = 300;
const PULL_REVERSAL_ANGLE = 2.1;
/** Hit box of her 3D model around the stage anchor, in character heights. */
const PULL_HIT_HALF_W = 0.31;
const PULL_HIT_TOP = 0.54;
const PULL_HIT_BOTTOM = 0.5;
const WHEEL_BURST_WINDOW_MS = 420;
const DIZZY_TURNS = 2.75;
const DIZZY_WINDOW_MS = 5600;
const DIZZY_COOLDOWN_MS = 6200;
const CIRCLE_MIN_SPEED_DPS = 26;
const CIRCLE_STALE_MS = 420;

function swipeDuration(tier: number): number {
  if (tier >= 3) return 920;
  if (tier === 2) return 740;
  return 560;
}

function handForKind(kind: ReactionKind): ReactionHand | null {
  switch (kind) {
    case "slapLeft":
      return "left";
    case "slapRight":
      return "right";
    case "catch":
      return "both";
    default:
      return null;
  }
}

interface OffsetCandidate {
  offsetX: number;
  offsetY: number;
}

export class CompanionSimulation {
  settings: Settings;
  private monitor: MonitorFrame = {
    id: "",
    x: 0,
    y: 0,
    width: 1920,
    height: 1080,
    scaleFactor: 1,
  };
  private hasMonitor = false;
  initialized = false;
  cursorX = 0;
  cursorY = 0;
  charX = 0;
  charY = 0;
  velocityX = 0;
  velocityY = 0;
  accelX = 0;
  accelY = 0;

  private lastSeq = -1;
  private pointerSpeedSmooth = 0;
  private pointerVelX = 0;
  private pointerVelY = 0;
  private lastPointerMoveAt = -Infinity;
  private lastActivityAt = 0;
  private dragging = false;

  private movingBlend = 0;
  private runningBlend = 0;
  private sleepBlend = 0;
  private playfulBlend = 0;
  private wasSleeping = false;

  yaw = 0;
  private lastMoveYaw = 0;
  gazeX = 0;
  gazeY = 0;
  headYaw = 0;
  headPitch = 0;

  expression = "";
  reactionKind: ReactionKind | null = null;
  reactionHand: ReactionHand | null = null;
  /** +1 if she stands to the right of a slap's click point, -1 if to the left. */
  private reactionSide = 1;
  reactionTier = 0;
  private reactionHeld = false;
  private reactionDrag = false;
  private reactionTargetX = 0;
  private reactionTargetY = 0;
  private reactionStartedAt = 0;
  private reactionUntil = 0;
  private reactionDuration = 0;
  private scrollBiasY = 0;
  private shoes: { out: boolean; x: number; y: number }[] = [
    { out: false, x: 0, y: 0 },
    { out: false, x: 0, y: 0 },
  ];
  /** Leg of the shoe currently being thrown / picked up (or the focus shoe). */
  private shoeLeg = 0;
  /** A far click aimed while the first shoe was still in the air, played next. */
  private pendingShoeThrow: { x: number; y: number } | null = null;

  private heldButton: string | null = null;
  private pressX = 0;
  private pressY = 0;
  /** Left button went down on her model; holding starts the white-glove collar carry. */
  private pressOnChar = false;
  /** Left button went down away from her model; dragging starts the grab & haul. */
  private pressAway = false;
  /** Dragging started too far away: she is walking over to grab the cursor first. */
  private pullApproach = false;
  /** Residual reach-in offset after gripping; decays to zero so the haul then tracks exactly. */
  private pullSettleX = 0;
  private pullSettleY = 0;
  private pressAt = 0;
  /** When the collar carry was picked up, used to size its release tail. */
  private carryHeldAt = 0;
  private pullHeadingX = 1;
  private pullHeadingY = 0;
  private pullHeadingTracking = false;
  private pullReversalAt = -Infinity;
  private pullLastTurnSign = 1;
  private wheelBurstDirection: "up" | "down" | null = null;
  private wheelBurstCount = 0;
  private wheelBurstLastAt = -Infinity;

  private circleHeading: number | null = null;
  private circleLastTurnAt = -Infinity;
  private circleWindowStart = -Infinity;
  private circleTurns = 0;
  private dizzyCooldownUntil = -Infinity;

  private stealPlan: {
    /** Her anchor where the prank began, used for the reach-in before the grab. */
    fromX: number;
    fromY: number;
    startX: number;
    startY: number;
    destX: number;
    destY: number;
    curve: number;
    wiggle: number;
    wiggleTurns: number;
    phase: number;
    hop: number;
    carryX: number;
    carryY: number;
    startedAt: number;
    durationMs: number;
  } | null = null;
  /** Recent emitted cursor positions during the steal, for recognising her own OS echoes. */
  private stealCursorTrail: { t: number; x: number; y: number }[] = [];

  /** Quiet idle request / right-button hold Uppies state (shared clock with reactions). */
  private uppiesPhase: UppiesPhase = "off";
  private uppiesDeadline = 0;
  private uppiesSkipStartAt = 0;
  private uppiesSkipAngle = 0;
  private uppiesSkipRadius = 0;
  /** Rice bowl idle state (shared clock with reactions and Uppies). */
  private ricePhase: RicePhase = "off";
  private riceStartedAt = 0;
  private riceDeadline = 0;
  /** Screen-watching idle state: walks to a bottom corner, turns away and sits. */
  private watchingPhase: WatchingPhase = "off";
  private watchingCorner: WatchingCorner = "left";
  private watchingCornerX = 0;
  private watchingCornerY = 0;
  private watchingSitStartedAt = 0;
  private watchingDeadline = 0;
  /** Per-animation timestamp when each playful idle moment is due again. */
  private idleDueAt: Record<IdleAnimationId, number> = {
    uppies: -Infinity,
    steal: -Infinity,
    rice: -Infinity,
    watching: -Infinity,
  };
  /** Short quiet beat after any idle animation ends before the next may start. */
  private idleGapUntil = -Infinity;
  /** Physical right button is currently down (from the hook's button mask when available). */
  private rightHeld = false;
  /** Physical left button is currently down (from the hook's button mask when available). */
  private leftHeld = false;
  /** When the cursor first left the overlay monitor while auto-following, for the edge-crossing wait. */
  private monitorOffscreenSince = -Infinity;
  /** A right-button down is waiting to be classified as a tap or a hold. */
  private rightPending = false;
  private rightDownAt = 0;
  private rightPressX = 0;
  private rightPressY = 0;

  clickCount = 0;
  wheelCount = 0;
  private eventQueue: SimEvent[] = [];
  /** Random source for idle selection; injectable so tests stay deterministic. */
  private readonly random: () => number;

  constructor(settings: Settings, random: () => number = Math.random) {
    this.settings = settings;
    this.random = random;
  }

  reset(settings?: Settings): void {
    if (settings) this.settings = settings;
    this.hasMonitor = false;
    this.initialized = false;
    this.cursorX = 0;
    this.cursorY = 0;
    this.charX = 0;
    this.charY = 0;
    this.velocityX = 0;
    this.velocityY = 0;
    this.accelX = 0;
    this.accelY = 0;
    this.lastSeq = -1;
    this.pointerSpeedSmooth = 0;
    this.pointerVelX = 0;
    this.pointerVelY = 0;
    this.lastPointerMoveAt = -Infinity;
    this.lastActivityAt = 0;
    this.dragging = false;
    this.movingBlend = 0;
    this.runningBlend = 0;
    this.sleepBlend = 0;
    this.playfulBlend = 0;
    this.wasSleeping = false;
    this.yaw = 0;
    this.lastMoveYaw = 0;
    this.gazeX = 0;
    this.gazeY = 0;
    this.headYaw = 0;
    this.headPitch = 0;
    this.expression = "";
    this.reactionKind = null;
    this.reactionHand = null;
    this.reactionSide = 1;
    this.reactionTier = 0;
    this.reactionHeld = false;
    this.reactionDrag = false;
    this.reactionTargetX = 0;
    this.reactionTargetY = 0;
    this.reactionStartedAt = 0;
    this.reactionUntil = 0;
    this.reactionDuration = 0;
    this.scrollBiasY = 0;
    this.shoes = [
      { out: false, x: 0, y: 0 },
      { out: false, x: 0, y: 0 },
    ];
    this.shoeLeg = 0;
    this.pendingShoeThrow = null;
    this.heldButton = null;
    this.pressX = 0;
    this.pressY = 0;
    this.pressOnChar = false;
    this.pressAway = false;
    this.pullApproach = false;
    this.pullSettleX = 0;
    this.pullSettleY = 0;
    this.pressAt = 0;
    this.carryHeldAt = 0;
    this.pullHeadingX = 1;
    this.pullHeadingY = 0;
    this.pullHeadingTracking = false;
    this.pullReversalAt = -Infinity;
    this.pullLastTurnSign = 1;
    this.wheelBurstDirection = null;
    this.wheelBurstCount = 0;
    this.wheelBurstLastAt = -Infinity;
    this.circleHeading = null;
    this.circleLastTurnAt = -Infinity;
    this.circleWindowStart = -Infinity;
    this.circleTurns = 0;
    this.dizzyCooldownUntil = -Infinity;
    this.stealPlan = null;
    this.stealCursorTrail = [];
    this.uppiesPhase = "off";
    this.uppiesDeadline = 0;
    this.uppiesSkipStartAt = 0;
    this.uppiesSkipAngle = 0;
    this.uppiesSkipRadius = 0;
    this.ricePhase = "off";
    this.riceStartedAt = 0;
    this.riceDeadline = 0;
    this.clearWatching();
    this.resetIdleSchedule();
    this.rightHeld = false;
    this.leftHeld = false;
    this.monitorOffscreenSince = -Infinity;
    this.rightPending = false;
    this.rightDownAt = 0;
    this.rightPressX = 0;
    this.rightPressY = 0;
    this.clickCount = 0;
    this.wheelCount = 0;
    this.eventQueue = [];
  }

  applySettings(settings: Settings): void {
    this.settings = settings;
    if (this.initialized) {
      const bounds = characterBounds(this.monitor, settings.appearance.characterSize);
      const clamped = clampPointToBounds(this.charX, this.charY, bounds);
      this.charX = clamped.x;
      this.charY = clamped.y;
    }
  }

  /** Re-centre animation gently without losing the companion's current position. */
  restart(nowMs: number): void {
    this.expression = "";
    this.reactionKind = null;
    this.reactionHand = null;
    this.reactionSide = 1;
    this.reactionTier = 0;
    this.reactionHeld = false;
    this.reactionDrag = false;
    this.reactionUntil = 0;
    this.scrollBiasY = 0;
    this.shoes = [
      { out: false, x: 0, y: 0 },
      { out: false, x: 0, y: 0 },
    ];
    this.shoeLeg = 0;
    this.pendingShoeThrow = null;
    this.heldButton = null;
    this.pressOnChar = false;
    this.pressAway = false;
    this.pullApproach = false;
    this.pullSettleX = 0;
    this.pullSettleY = 0;
    this.pressAt = 0;
    this.carryHeldAt = 0;
    this.pullHeadingTracking = false;
    this.pullReversalAt = -Infinity;
    this.wheelBurstDirection = null;
    this.wheelBurstCount = 0;
    this.wheelBurstLastAt = -Infinity;
    this.circleHeading = null;
    this.circleLastTurnAt = -Infinity;
    this.circleWindowStart = -Infinity;
    this.circleTurns = 0;
    this.stealPlan = null;
    this.stealCursorTrail = [];
    this.uppiesPhase = "off";
    this.uppiesDeadline = 0;
    this.uppiesSkipStartAt = 0;
    this.uppiesSkipAngle = 0;
    this.uppiesSkipRadius = 0;
    this.ricePhase = "off";
    this.riceStartedAt = 0;
    this.riceDeadline = 0;
    this.clearWatching();
    this.resetIdleSchedule();
    this.rightHeld = false;
    this.leftHeld = false;
    this.monitorOffscreenSince = -Infinity;
    this.rightPending = false;
    this.rightDownAt = 0;
    this.rightPressX = 0;
    this.rightPressY = 0;
    this.sleepBlend = 0;
    this.playfulBlend = 0;
    this.wasSleeping = false;
    this.movingBlend = 0;
    this.runningBlend = 0;
    this.yaw = 0;
    this.gazeX = 0;
    this.gazeY = 0;
    this.headYaw = 0;
    this.headPitch = 0;
    this.lastActivityAt = nowMs;
    this.eventQueue = [];
  }

  setMonitor(monitor: MonitorFrame, nowMs: number): boolean {
    const changed =
      !this.hasMonitor ||
      this.monitor.id !== monitor.id ||
      this.monitor.x !== monitor.x ||
      this.monitor.y !== monitor.y ||
      this.monitor.width !== monitor.width ||
      this.monitor.height !== monitor.height ||
      this.monitor.scaleFactor !== monitor.scaleFactor;
    if (!changed) return false;
    this.monitor = { ...monitor };
    this.hasMonitor = true;
    this.monitorOffscreenSince = -Infinity;
    if (this.hasMonitor && this.uppiesPhase !== "off") this.cancelUppies(nowMs);
    if (this.hasMonitor && this.ricePhase !== "off") this.cancelRice(nowMs);
    if (this.hasMonitor && this.watchingPhase !== "off") this.cancelWatching(nowMs);
    this.rightPending = false;
    if (this.initialized) {
      // Overlay windows cover one monitor at a time. If that window moved to a
      // different display, bring the character to the nearest edge of the new
      // monitor instead of leaving her at stale global coordinates.
      const bounds = characterBounds(this.monitor, this.settings.appearance.characterSize);
      const clamped = clampPointToBounds(this.charX, this.charY, bounds);
      const moved = Math.hypot(clamped.x - this.charX, clamped.y - this.charY);
      this.charX = clamped.x;
      this.charY = clamped.y;
      if (moved > 1) {
        this.velocityX *= 0.25;
        this.velocityY *= 0.25;
        this.accelX = 0;
        this.accelY = 0;
      }
    }
    return true;
  }

  private monitorFromPayload(payload: PointerPayload): MonitorFrame {
    return {
      id: payload.monitorId,
      x: payload.monitorX,
      y: payload.monitorY,
      width: payload.monitorWidth,
      height: payload.monitorHeight,
      scaleFactor: Math.max(0.5, payload.scaleFactor || 1),
    };
  }

  private cursorOutsideMonitor(): boolean {
    if (!this.hasMonitor) return false;
    return (
      this.cursorX < this.monitor.x ||
      this.cursorX >= this.monitor.x + this.monitor.width ||
      this.cursorY < this.monitor.y ||
      this.cursorY >= this.monitor.y + this.monitor.height
    );
  }

  /** Track a cursor that left the current display so crossing can wait for her to reach the edge. */
  private updateMonitorOffscreen(nowMs: number, urgent: boolean): void {
    if (
      this.settings.appearance.monitorSelection !== "auto" ||
      !this.initialized ||
      !this.cursorOutsideMonitor()
    ) {
      this.monitorOffscreenSince = -Infinity;
      return;
    }
    if (!Number.isFinite(this.monitorOffscreenSince)) {
      this.monitorOffscreenSince = nowMs;
      if (this.uppiesPhase !== "off") this.cancelUppies(nowMs);
      if (this.ricePhase !== "off") this.cancelRice(nowMs);
    }
    // Clicking, scrolling or dragging on another display switches at once.
    if (urgent) {
      this.monitorOffscreenSince = Math.min(
        this.monitorOffscreenSince,
        nowMs - MONITOR_SWITCH_TIMEOUT_MS,
      );
    }
  }

  private monitorSwitchReadyAt(nowMs: number): boolean {
    if (
      this.settings.appearance.monitorSelection !== "auto" ||
      !this.initialized ||
      !this.cursorOutsideMonitor() ||
      !Number.isFinite(this.monitorOffscreenSince)
    ) {
      return false;
    }
    const scale = this.monitor.scaleFactor;
    const target = this.targetForPointer(nowMs);
    const reach = Math.max(18, this.settings.appearance.characterSize * 0.16) * scale;
    return (
      Math.hypot(this.charX - target.x, this.charY - target.y) <= reach ||
      nowMs - this.monitorOffscreenSince >= MONITOR_SWITCH_TIMEOUT_MS
    );
  }

  private targetForPointer(nowMs: number): { x: number; y: number; bounds: CharacterBounds } {
    const scale = this.monitor.scaleFactor;
    const bounds = characterBounds(this.monitor, this.settings.appearance.characterSize);
    const distance = this.settings.appearance.followDistance * scale;

    const primary = offsetVector(this.settings.appearance.followOffset, distance);
    if (this.settings.appearance.followOffset === "behind") {
      const pointerSpeed = Math.hypot(this.pointerVelX, this.pointerVelY) / scale;
      if (pointerSpeed > 12) {
        primary.x = (-this.pointerVelX / (pointerSpeed * scale)) * distance;
        primary.y = (-this.pointerVelY / (pointerSpeed * scale)) * distance;
      } else {
        primary.x = 0;
        primary.y = -distance;
      }
    }

    const candidates: OffsetCandidate[] = [
      { offsetX: primary.x, offsetY: primary.y },
      { offsetX: -primary.x, offsetY: primary.y },
      { offsetX: primary.x, offsetY: -primary.y },
      { offsetX: -primary.x, offsetY: -primary.y },
      { offsetX: 0, offsetY: -distance },
      { offsetX: DEFAULT_OFFSET.x * distance, offsetY: DEFAULT_OFFSET.y * distance },
      { offsetX: -DEFAULT_OFFSET.x * distance, offsetY: DEFAULT_OFFSET.y * distance },
    ];

    const minSeparation = Math.max(distance * 0.76, 38 * scale);
    const primaryClamped = clampPointToBounds(
      this.cursorX + primary.x,
      this.cursorY + primary.y,
      bounds,
    );
    let best = primaryClamped;
    let bestScore = -Infinity;
    for (const candidate of candidates) {
      const clamped = clampPointToBounds(
        this.cursorX + candidate.offsetX,
        this.cursorY + candidate.offsetY,
        bounds,
      );
      const separation = Math.hypot(clamped.x - this.cursorX, clamped.y - this.cursorY);
      const drift = Math.hypot(clamped.x - primaryClamped.x, clamped.y - primaryClamped.y);
      const score = Math.min(separation, minSeparation) - 0.018 * drift;
      if (score > bestScore + 1e-6) {
        bestScore = score;
        best = clamped;
      }
    }

    void nowMs;
    return { x: best.x, y: best.y, bounds };
  }

  /** Begin the 3 s happy skip-walk orbit around the pointer after a held Uppies release. */
  private beginUppiesSkip(nowMs: number): void {
    const scale = this.monitor.scaleFactor;
    const bounds = characterBounds(this.monitor, this.settings.appearance.characterSize);
    const unit = this.settings.appearance.characterSize * scale;
    const distance = Math.hypot(this.charX - this.cursorX, this.charY - this.cursorY);
    const maxRadius = Math.min(
      (bounds.maxX - bounds.minX) / 2,
      (bounds.maxY - bounds.minY) / (2 * UPPIES_SKIP_ORBIT_ASPECT),
    );
    const preferred = clamp(distance, 0.45 * unit, 0.9 * unit);
    const radius = Math.min(preferred, maxRadius);
    const cx = clamp(this.cursorX, bounds.minX + radius, bounds.maxX - radius);
    const cy = clamp(
      this.cursorY,
      bounds.minY + radius * UPPIES_SKIP_ORBIT_ASPECT,
      bounds.maxY - radius * UPPIES_SKIP_ORBIT_ASPECT,
    );
    this.uppiesSkipRadius = radius;
    this.uppiesSkipAngle = Math.atan2(
      (this.charY - cy) / UPPIES_SKIP_ORBIT_ASPECT,
      this.charX - cx,
    );
    this.uppiesSkipStartAt = nowMs;
    this.uppiesDeadline = nowMs + UPPIES_SKIP_MS;
    this.uppiesPhase = "skip";
    this.lastActivityAt = nowMs;
  }

  /** Current target on the happy skip-walk orbit, clamped inside her movement bounds. */
  private uppiesSkipTarget(nowMs: number): { x: number; y: number; bounds: CharacterBounds } {
    const bounds = characterBounds(this.monitor, this.settings.appearance.characterSize);
    const maxRadius = Math.min(
      (bounds.maxX - bounds.minX) / 2,
      (bounds.maxY - bounds.minY) / (2 * UPPIES_SKIP_ORBIT_ASPECT),
    );
    const radius = Math.min(this.uppiesSkipRadius, maxRadius);
    const cx = clamp(this.cursorX, bounds.minX + radius, bounds.maxX - radius);
    const cy = clamp(
      this.cursorY,
      bounds.minY + radius * UPPIES_SKIP_ORBIT_ASPECT,
      bounds.maxY - radius * UPPIES_SKIP_ORBIT_ASPECT,
    );
    const elapsed = Math.max(0, nowMs - this.uppiesSkipStartAt) / 1000;
    const angle = this.uppiesSkipAngle + elapsed * UPPIES_SKIP_ANGULAR_RATE;
    return {
      x: clamp(cx + Math.cos(angle) * radius, bounds.minX, bounds.maxX),
      y: clamp(
        cy + Math.sin(angle) * radius * UPPIES_SKIP_ORBIT_ASPECT,
        bounds.minY,
        bounds.maxY,
      ),
      bounds,
    };
  }

  /**
   * Where to stand so a rigid, un-stretched arm can place its palm on the
   * target: beside it on her hand's own side for a slap (turning toward the
   * point), or squarely above it for a catch where both hands meet.
   */
  private stanceForReaction(
    kind: ReactionKind,
    sideSign: number,
    targetX: number,
    targetY: number,
  ): { x: number; y: number; bounds: CharacterBounds } {
    const scale = this.monitor.scaleFactor;
    const size = this.settings.appearance.characterSize;
    const unit = size * scale;
    const bounds = characterBounds(this.monitor, size);
    // A slap stands beside the point on whichever side she is already on (so
    // she never crosses the cursor just to swap hands) and turns toward it; a
    // catch stands above it.
    const side = sideSign >= 0 ? 1 : -1;
    let x = targetX;
    let y = targetY - CATCH_STANCE_RISE * unit;
    if (kind !== "catch") {
      x = targetX + side * SLAP_STANCE_SIDE * unit;
      y = targetY - SLAP_STANCE_RISE * unit;
    }
    const clamped = clampPointToBounds(x, y, bounds);
    return { x: clamped.x, y: clamped.y, bounds };
  }

  private handleWheel(direction: "up" | "down", ticks: number, nowMs: number): void {
    const kind: ReactionKind = direction === "up" ? "swipeUp" : "swipeDown";
    const activeSwipe =
      (this.reactionKind === "swipeUp" || this.reactionKind === "swipeDown") &&
      !this.reactionHeld &&
      this.heldButton === null;
    const burstContinues =
      activeSwipe &&
      this.wheelBurstDirection === direction &&
      nowMs - this.wheelBurstLastAt <= WHEEL_BURST_WINDOW_MS;

    if (burstContinues) {
      this.wheelBurstCount += ticks;
      this.wheelBurstLastAt = nowMs;
    } else {
      this.wheelBurstDirection = direction;
      this.wheelBurstCount = ticks;
      this.wheelBurstLastAt = nowMs;
    }

    const tier = this.wheelBurstCount >= 4 ? 3 : this.wheelBurstCount >= 2 ? 2 : 1;
    // Scrolling while she is hauling the cursor (or hurrying over to grab it)
    // or dangling in the collar carry does not override that interaction.
    if (this.pullApproach || ((this.reactionKind === "grab" || this.reactionKind === "carry") && this.reactionHeld)) return;
    // Once the rice is served, ignore scroll reactions until she finishes eating.
    if (this.ricePhase === "thanks") return;
    // Use the arm on the cursor's side of the screen. Facing forward, her left
    // arm is the one on the right (+x) side of the model.
    const hand: ReactionHand = this.cursorX >= this.charX ? "left" : "right";
    const duration = swipeDuration(tier);
    if (burstContinues) {
      // Escalate the running swipe in place; keep its start so the arm keeps
      // moving forward while the new tier adds sweep, hop and a longer tail.
      this.reactionTier = tier;
      this.reactionHand = hand;
      this.reactionTargetX = this.cursorX;
      this.reactionTargetY = this.cursorY;
      this.reactionDuration = Math.max(duration, this.reactionDuration);
      this.reactionUntil = Math.max(
        this.reactionUntil,
        this.reactionStartedAt + this.reactionDuration,
        nowMs + 240,
      );
      this.reactionDuration = Math.max(this.reactionDuration, this.reactionUntil - this.reactionStartedAt);
      return;
    }

    this.triggerReaction(kind, nowMs, {
      hand,
      tier,
      targetX: this.cursorX,
      targetY: this.cursorY,
      durationMs: duration,
    });
  }

  /** Returns false for stale/out-of-order payloads that were ignored. */
  onPointer(payload: PointerPayload, nowMs: number): boolean {
    if (payload.seq <= this.lastSeq && this.lastSeq >= 0) return false;
    this.lastSeq = payload.seq;
    const monitor = this.monitorFromPayload(payload);
    const monitorChanged = this.setMonitor(monitor, nowMs);

    const previousX = this.cursorX;
    const previousY = this.cursorY;
    const hadPointer = this.initialized;
    const movedX = payload.cursorX - previousX;
    const movedY = payload.cursorY - previousY;
    const moved = Math.hypot(movedX, movedY);
    const realInput =
      payload.clicks.length > 0 ||
      Math.abs(payload.wheelDelta) > 0.0001 ||
      Math.abs(payload.wheelHorizontal) > 0.0001 ||
      payload.dragging;
    // While she is stealing the pointer, the OS echoes her own cursor moves
    // back through the mouse hook. Recognise those by how closely they match
    // her recent carry path; a click, wheel or drag releases it at once, while
    // a real hand-move catches her and makes her whistle innocently.
    let stealOwnMove = false;
    let stealInterruptedByMonitor = false;
    let stealCaughtByMove = false;
    if (this.reactionKind === "steal") {
      const tolerance = STEAL_CURSOR_TOLERANCE_RATIO * Math.max(0.5, this.monitor.scaleFactor);
      let matchesCarry = false;
      for (const point of this.stealCursorTrail) {
        if (
          nowMs - point.t <= STEAL_CURSOR_TRAIL_MS &&
          Math.hypot(payload.cursorX - point.x, payload.cursorY - point.y) <= tolerance
        ) {
          matchesCarry = true;
          break;
        }
      }
      if (!matchesCarry) {
        const live = this.stealCursorOutAt(nowMs);
        if (live && Math.hypot(payload.cursorX - live.x, payload.cursorY - live.y) <= tolerance) {
          matchesCarry = true;
        }
      }
      if (!monitorChanged && !realInput && moved > 0.01 && matchesCarry) {
        stealOwnMove = true;
      } else if (monitorChanged || realInput || moved > 0.01) {
        // A display switch or a click/wheel is an external interruption: release
        // the pointer and restart her idle clock so she does not re-grab it next
        // beat. A plain hand move instead catches her in the act: she lets the
        // pointer go right where the user moved it and starts whistling.
        if (monitorChanged) stealInterruptedByMonitor = true;
        else if (!realInput && moved > 0.01) stealCaughtByMove = true;
        this.cancelSteal(nowMs);
      }
    }
    if (stealInterruptedByMonitor) this.lastActivityAt = nowMs;
    if (monitorChanged && this.uppiesPhase !== "off") this.cancelUppies(nowMs);
    if (monitorChanged && this.ricePhase !== "off") this.cancelRice(nowMs);
    // Watching is a passive idle: a click, wheel, drag, monitor change or even
    // moving the pointer tells her you're active again, so she stops watching.
    if (this.watchingPhase !== "off" && (monitorChanged || realInput || moved > 0.01)) {
      this.cancelWatching(nowMs);
    }

    // Resolve the physical right-button state. The real hook payload carries
    // the full pressed-button list; older synthetic QA payloads omit it, so a
    // pre-released right `click` keeps its original instant-tap meaning and
    // `dragging` is used as the fallback release signal.
    const knownButtons = Array.isArray(payload.buttons);
    const hasRightClick = payload.clicks.includes("right");
    const hasLeftClick = payload.clicks.includes("left");
    const legacyInstantRight = !knownButtons && !payload.dragging;
    const previousRightHeld = this.rightHeld;
    const previousLeftHeld = this.leftHeld;
    this.leftHeld = knownButtons ? payload.buttons!.includes("left") : false;
    let nextRightHeld = previousRightHeld;
    if (knownButtons) nextRightHeld = payload.buttons!.includes("right");
    else if (hasRightClick && !legacyInstantRight) nextRightHeld = true;
    else if (previousRightHeld && !payload.dragging) nextRightHeld = false;
    this.rightHeld = nextRightHeld;

    const otherInput =
      payload.clicks.some((label) => label !== "right") ||
      Math.abs(payload.wheelDelta) > 0.0001 ||
      Math.abs(payload.wheelHorizontal) > 0.0001;
    if (
      (this.uppiesPhase === "calling" ||
        this.uppiesPhase === "happy" ||
        this.uppiesPhase === "skip" ||
        this.rightPending) &&
      otherInput
    ) {
      this.cancelUppies(nowMs);
    }
    const onlyRightPress = hasRightClick && payload.clicks.every((label) => label === "right");
    const idleAskLeftAccept =
      hasLeftClick &&
      payload.clicks.every((label) => label === "left") &&
      this.settings.behavior.clickReactions &&
      Math.abs(payload.wheelDelta) <= 0.0001 &&
      Math.abs(payload.wheelHorizontal) <= 0.0001;
    const idleAskInterrupt =
      payload.clicks.some((label) => label !== "right") ||
      Math.abs(payload.wheelDelta) > 0.0001 ||
      Math.abs(payload.wheelHorizontal) > 0.0001 ||
      payload.dragging;
    // A plain cursor move never cancels the quiet idle request: she stays put
    // and keeps asking for the full three seconds. A left click accepts the
    // request instead of interrupting it; real input still takes priority.
    if (
      this.uppiesPhase === "idle" &&
      !this.rightPending &&
      !onlyRightPress &&
      !idleAskLeftAccept &&
      !stealOwnMove &&
      idleAskInterrupt
    ) {
      this.cancelUppies(nowMs);
    }
    if (previousRightHeld && !nextRightHeld) this.releaseRightPress(nowMs);
    if (
      previousLeftHeld &&
      !this.leftHeld &&
      !this.rightHeld &&
      (this.uppiesPhase === "calling" || this.uppiesPhase === "happy")
    ) {
      this.beginUppiesSkip(nowMs);
    }

    this.cursorX = payload.cursorX;
    this.cursorY = payload.cursorY;
    this.dragging = payload.dragging;
    if (stealCaughtByMove) {
      this.triggerReaction("whistle", nowMs, { targetX: this.cursorX, targetY: this.cursorY });
    }

    const dtMs = clamp(payload.dtMs, 1, 250);
    const dt = dtMs / 1000;
    if (hadPointer && !monitorChanged) {
      const dx = movedX;
      const dy = movedY;
      if (moved > 0.01 && !stealOwnMove) {
        const instantSpeed = moved / dt;
        this.pointerSpeedSmooth = lerp(
          this.pointerSpeedSmooth,
          instantSpeed,
          1 - Math.exp(-16 * dt),
        );
        this.pointerVelX = lerp(this.pointerVelX, dx / dt, 1 - Math.exp(-16 * dt));
        this.pointerVelY = lerp(this.pointerVelY, dy / dt, 1 - Math.exp(-16 * dt));
        this.lastPointerMoveAt = nowMs;
        this.lastActivityAt = nowMs;
      }
    } else {
      this.pointerSpeedSmooth = 0;
      this.pointerVelX = 0;
      this.pointerVelY = 0;
    }

    if (!this.initialized) {
      this.initialized = true;
      this.lastActivityAt = nowMs;
      const target = this.targetForPointer(nowMs);
      this.charX = target.x;
      this.charY = target.y;
      this.velocityX = 0;
      this.velocityY = 0;
    }
    this.updateMonitorOffscreen(
      nowMs,
      payload.clicks.length > 0 ||
        Math.abs(payload.wheelDelta) > 0.0001 ||
        Math.abs(payload.wheelHorizontal) > 0.0001 ||
        payload.dragging,
    );

    if (payload.clicks.length > 0 || Math.abs(payload.wheelDelta) > 0.0001) {
      this.lastActivityAt = nowMs;
    }

    // Any motion, drag, click or wheel resets the inactivity timer.
    if (
      this.pointerSpeedSmooth > 0 &&
      this.initialized &&
      !stealOwnMove &&
      nowMs - this.lastPointerMoveAt < 20
    ) {
      this.lastActivityAt = nowMs;
    }

    for (const label of payload.clicks) {
      this.handleClick(label, nowMs, legacyInstantRight && label === "right");
    }

    // Press-and-hold on her model starts the white-glove collar carry; a
    // press-and-drag anywhere away from her starts the cursor grab & haul.
    // A quick left click still plays the normal slap / shoe throw.
    this.updatePull(payload.dragging, nowMs, dt);
    // A released button must not linger as "held": quick clicks (synthetic
    // clicks arrive already released) would otherwise block the scroll-burst
    // escalation for every swipe that follows them.
    if (!this.dragging && this.heldButton !== null) this.heldButton = null;

    if (Math.abs(payload.wheelDelta) > 0.0001 || Math.abs(payload.wheelHorizontal) > 0.0001) {
      this.wheelCount += 1;
      if (this.settings.behavior.scrollReactions) {
        if (Math.abs(payload.wheelDelta) > 0.0001) {
          const ticks = Math.max(1, Math.round(Math.abs(payload.wheelDelta)));
          this.handleWheel(payload.wheelDelta > 0 ? "up" : "down", ticks, nowMs);
        } else {
          // Horizontal scrolling uses the same directional swipe gesture.
          const ticks = Math.max(1, Math.round(Math.abs(payload.wheelHorizontal)));
          this.handleWheel(payload.wheelHorizontal > 0 ? "up" : "down", ticks, nowMs);
        }
      }
    }
    return true;
  }

  /**
   * Track the character's own travel heading. Repeated smooth circling in one
   * direction accumulates turns; enough of them triggers the dizzy spell.
   */
  private updateCircleDetection(dx: number, dy: number, dt: number, nowMs: number): void {
    if (
      this.reactionKind !== null ||
      this.ricePhase !== "off" ||
      this.watchingPhase !== "off" ||
      this.dragging ||
      this.anyShoeOut() ||
      nowMs < this.dizzyCooldownUntil
    ) {
      this.circleHeading = null;
      this.circleTurns = 0;
      this.circleWindowStart = -Infinity;
      this.circleLastTurnAt = -Infinity;
      return;
    }
    const moved = Math.hypot(dx, dy);
    const speed = moved / Math.max(dt, 1e-4);
    if (moved < 0.01 || speed < CIRCLE_MIN_SPEED_DPS) {
      if (nowMs - this.circleLastTurnAt > CIRCLE_STALE_MS) {
        this.circleHeading = null;
        this.circleTurns = 0;
        this.circleWindowStart = -Infinity;
      }
      return;
    }
    const heading = Math.atan2(dy, dx);
    if (this.circleHeading !== null && nowMs - this.circleLastTurnAt <= CIRCLE_STALE_MS) {
      let turn = normalizeAngle(heading - this.circleHeading);
      if (Math.abs(turn) > Math.PI * 0.75) turn = 0;
      if (Math.abs(turn) > 0.0002) {
        if (nowMs - this.circleWindowStart > DIZZY_WINDOW_MS) {
          this.circleWindowStart = nowMs;
          this.circleTurns = 0;
        }
        this.circleTurns += turn;
        if (Math.abs(this.circleTurns) >= DIZZY_TURNS * TAU) {
          this.circleHeading = null;
          this.circleLastTurnAt = -Infinity;
          this.circleWindowStart = -Infinity;
          this.circleTurns = 0;
          this.dizzyCooldownUntil = nowMs + DIZZY_COOLDOWN_MS;
          // Plant her feet immediately so the sit-down plays in place.
          this.velocityX = 0;
          this.velocityY = 0;
          this.accelX = 0;
          this.accelY = 0;
          this.triggerReaction("dizzy", nowMs, { targetX: this.charX, targetY: this.charY });
          return;
        }
      }
    } else {
      this.circleTurns = 0;
      this.circleWindowStart = nowMs;
    }
    this.circleHeading = heading;
    this.circleLastTurnAt = nowMs;
  }

  /** Logical CSS px beyond which a click is too far to walk to and slap. */
  private shoeThrowDistance(): number {
    const size = this.settings.appearance.characterSize;
    return Math.max(
      size * SHOE_THROW_MIN_HEIGHTS,
      this.settings.appearance.followDistance + size * SHOE_THROW_FOLLOW_MARGIN,
    );
  }

  private anyShoeOut(): boolean {
    return this.shoes[0].out || this.shoes[1].out;
  }

  private hasWornShoe(): boolean {
    return !this.shoes[0].out || !this.shoes[1].out;
  }

  /** Out shoe closest to where she would stand to pick it up, or null when both are on. */
  private nearestOutLeg(): number | null {
    const unit = this.settings.appearance.characterSize * this.monitor.scaleFactor;
    let best: number | null = null;
    let bestDist = Infinity;
    for (let i = 0; i < 2; i += 1) {
      const slot = this.shoes[i];
      if (!slot.out) continue;
      const dx = slot.x - this.charX;
      const dy = slot.y - SHOE_FLOOR_RATIO * unit - this.charY;
      const dist = Math.hypot(dx, dy);
      if (dist < bestDist - 0.001) {
        bestDist = dist;
        best = i;
      }
    }
    return best;
  }

  /**
   * Pop one worn shoe off and fling it at a far click point; it hits where the
   * user clicked and drops to the floor right below it (or stays right at the
   * clicked spot when clicked below her feet), then rests there. If the other
   * shoe is still on, a second far click throws that one too (at its own spot);
   * once both are out there is nothing left to throw.
   */
  private triggerShoeThrow(nowMs: number, aimX = this.cursorX, aimY = this.cursorY): void {
    const worn: number[] = [];
    for (let i = 0; i < 2; i += 1) if (!this.shoes[i].out) worn.push(i);
    if (worn.length === 0) return;
    const scale = this.monitor.scaleFactor;
    const unit = this.settings.appearance.characterSize * scale;
    // With both shoes on she throws the one on the clicked side; with one
    // already out only the remaining worn shoe can be thrown.
    const leg = worn.length === 2 ? (aimX >= this.charX ? 0 : 1) : worn[0];
    const margin = 0.3 * unit;
    const floorY = this.charY + SHOE_FLOOR_RATIO * unit;
    const slot = this.shoes[leg];
    slot.out = true;
    slot.x = clamp(aimX, this.monitor.x + margin, this.monitor.x + this.monitor.width - margin);
    // The drop floor follows the click, not her own feet line: a click above
    // her floor drops down to the floor beneath it, while a click thrown below
    // her stays down where it hit instead of flying back up to her level.
    slot.y = Math.min(
      this.monitor.y + this.monitor.height,
      Math.max(aimY, floorY),
    );
    this.shoeLeg = leg;
    this.triggerReaction("shoeThrow", nowMs, {
      // Throw with the hand on that shoe's side of her body.
      hand: leg === 0 ? "left" : "right",
      targetX: aimX,
      targetY: aimY,
      durationMs: SHOE_THROW_DURATION_MS,
    });
  }

  private resetIdleSchedule(): void {
    this.idleDueAt = { uppies: -Infinity, steal: -Infinity, rice: -Infinity, watching: -Infinity };
    this.idleGapUntil = -Infinity;
  }

  /** Record that an idle animation ended and schedule its next frequency-scaled turn. */
  private finishIdleAnimation(id: IdleAnimationId, nowMs: number, cancelled: boolean): void {
    const nextDue = nextIdleDueAt(this.settings.behavior, id, nowMs, cancelled);
    this.idleDueAt[id] = Math.max(this.idleDueAt[id], nextDue);
    this.idleGapUntil = Math.max(this.idleGapUntil, nowMs + IDLE_GAP_MS);
  }

  /** Cancel any pending/active Uppies request (real input, pause, input loss). */
  cancelUppies(nowMs: number): void {
    if (this.uppiesPhase === "idle") {
      this.finishIdleAnimation("uppies", nowMs, true);
    }
    if (this.uppiesPhase === "skip") {
      this.lastActivityAt = Math.max(this.lastActivityAt, nowMs);
    }
    this.uppiesPhase = "off";
    this.uppiesDeadline = 0;
    this.uppiesSkipStartAt = 0;
    this.uppiesSkipAngle = 0;
    this.uppiesSkipRadius = 0;
    this.rightPending = false;
  }

  private startRiceIdle(nowMs: number, durationMs: number): void {
    this.ricePhase = "asking";
    this.riceStartedAt = nowMs;
    this.riceDeadline = nowMs + durationMs;
    this.velocityX = 0;
    this.velocityY = 0;
    this.accelX = 0;
    this.accelY = 0;
    this.eventQueue.push({ type: "rice", label: "ask" });
  }

  /** Cancel the active Rice bowl request/meal (higher-priority input, pause, input loss). */
  cancelRice(nowMs: number): void {
    if (this.ricePhase === "off") return;
    if (this.ricePhase === "asking") {
      this.finishIdleAnimation("rice", nowMs, true);
    } else {
      this.lastActivityAt = Math.max(this.lastActivityAt, nowMs);
      this.finishIdleAnimation("rice", nowMs, true);
    }
    this.ricePhase = "off";
    this.riceStartedAt = 0;
    this.riceDeadline = 0;
    this.eventQueue.push({ type: "rice", label: "cancelled" });
  }

  /** Begin the screen-watching idle: walk to the nearest bottom corner, then turn and sit. */
  private startWatching(nowMs: number, durationMs: number): void {
    const bounds = characterBounds(this.monitor, this.settings.appearance.characterSize);
    const corner = watchingCornerFor(this.charX, this.monitor.x, this.monitor.width);
    this.watchingCorner = corner;
    this.watchingCornerX = corner === "left" ? bounds.minX : bounds.maxX;
    // Leave room for the seated root drop so her folded legs rest on the
    // bottom edge instead of sinking below the screen while she watches.
    const sitDrop = WATCHING_SIT_DROP_RATIO * this.settings.appearance.characterSize * this.monitor.scaleFactor;
    this.watchingCornerY = Math.max(bounds.minY, bounds.maxY - sitDrop);
    this.watchingPhase = "walking";
    this.watchingSitStartedAt = 0;
    this.watchingDeadline = nowMs + durationMs;
    this.eventQueue.push({ type: "watching", label: "start" });
  }

  private clearWatching(): void {
    this.watchingPhase = "off";
    this.watchingCorner = "left";
    this.watchingCornerX = 0;
    this.watchingCornerY = 0;
    this.watchingSitStartedAt = 0;
    this.watchingDeadline = 0;
  }

  /** Stop the screen-watching idle early (user activity, pause, monitor change, settings). */
  cancelWatching(nowMs: number): void {
    if (this.watchingPhase === "off") return;
    this.finishIdleAnimation("watching", nowMs, true);
    this.clearWatching();
    this.eventQueue.push({ type: "watching", label: "cancelled" });
  }

  private finishWatching(nowMs: number): void {
    if (this.watchingPhase === "off") return;
    this.finishIdleAnimation("watching", nowMs, false);
    this.clearWatching();
    this.eventQueue.push({ type: "watching", label: "end" });
  }

  /** One recognized ordinary left click while she is asking serves the rice. */
  private feedRice(nowMs: number): boolean {
    if (this.ricePhase !== "asking") return false;
    const elapsed = Math.max(0, nowMs - this.riceStartedAt);
    if (elapsed >= RICE_FEED_CUTOFF_MS) return false;
    const wait = Math.max(0, RICE_FEED_MIN_AT_MS - elapsed);
    this.ricePhase = "thanks";
    this.riceDeadline = nowMs + wait + RICE_THANKS_DURATION_MS;
    this.lastActivityAt = nowMs;
    this.velocityX = 0;
    this.velocityY = 0;
    this.accelX = 0;
    this.accelY = 0;
    this.eventQueue.push({ type: "rice", label: "feed" });
    return true;
  }

  /** Remember a physical right-button down and start its tap-vs-hold window. */
  private armRightPress(nowMs: number): void {
    if (this.rightPending) return;
    if (this.uppiesPhase === "skip") this.cancelUppies(nowMs);
    this.rightPending = true;
    this.rightDownAt = nowMs;
    this.rightPressX = this.cursorX;
    this.rightPressY = this.cursorY;
  }

  /** A right hold may start when no left drag/carry/grab or other busy routine owns her. */
  private canBeginUppiesHold(): boolean {
    if (!this.initialized || this.pullApproach || this.anyShoeOut()) return false;
    if (this.pressOnChar || this.pressAway) return false;
    if ((this.reactionKind === "grab" || this.reactionKind === "carry") && this.reactionHeld) return false;
    if (this.reactionKind === "dizzy" || this.reactionKind === "shoeThrow" || this.reactionKind === "shoePickup") {
      return false;
    }
    return true;
  }

  /** Start the calling Uppies hold from a right-button hold or a left click while she asks. */
  private beginUppiesHold(nowMs: number): boolean {
    if (!this.canBeginUppiesHold()) return false;
    this.cancelRice(nowMs);
    this.rightPending = false;
    if (this.uppiesPhase === "idle") {
      this.finishIdleAnimation("uppies", nowMs, true);
    }
    if (this.reactionKind === "steal") {
      this.finishIdleAnimation("steal", nowMs, true);
    }
    if (this.reactionKind) {
      this.reactionKind = null;
      this.reactionHand = null;
      this.reactionTier = 0;
      this.reactionHeld = false;
      this.reactionDrag = false;
      this.reactionUntil = 0;
      this.expression = "";
      this.scrollBiasY = 0;
      this.eventQueue.push({ type: "reaction-end" });
    }
    this.stealPlan = null;
    this.stealCursorTrail = [];
    this.pendingShoeThrow = null;
    this.uppiesPhase = "calling";
    this.uppiesDeadline = nowMs + UPPIES_VOICE_MS;
    this.lastActivityAt = nowMs;
    this.eventQueue.push({ type: "uppies" });
    return true;
  }

  /** Release a pending or held right press: short tap keeps slapRight, hold starts the happy skip-walk. */
  private releaseRightPress(nowMs: number): void {
    if (this.rightPending) {
      if (nowMs - this.rightDownAt >= UPPIES_HOLD_MS) {
        if (this.beginUppiesHold(nowMs)) {
          // It became a hold at release time: fall through to the happy skip-walk.
        } else {
          this.rightPending = false;
          return;
        }
      } else {
        this.rightPending = false;
        const x = this.rightPressX;
        const y = this.rightPressY;
        if (this.uppiesPhase === "idle") this.cancelUppies(nowMs);
        this.triggerClickAt("right", nowMs, x, y);
        return;
      }
    }
    if (this.uppiesPhase === "calling" || this.uppiesPhase === "happy") {
      this.beginUppiesSkip(nowMs);
    }
  }

  private handleClick(label: string, nowMs: number, completedTap = false): void {
    this.clickCount += 1;
    this.eventQueue.push({ type: "click", label });
    if (label !== "left" && label !== "right" && label !== "middle") return;
    this.heldButton = label;
    this.pressX = this.cursorX;
    this.pressY = this.cursorY;
    if (this.pullApproach || ((this.reactionKind === "grab" || this.reactionKind === "carry") && this.reactionHeld)) return;
    if (!this.settings.behavior.clickReactions) return;
    // Right button: hold 300 ms for Uppies, or resolve a short tap as the
    // original right-hand slap on release. A pre-released click payload
    // (legacy synthetic QA gestures) and busy shoe states keep the old path.
    if (label === "right") {
      if (completedTap || this.anyShoeOut()) {
        this.triggerClickAt("right", nowMs, this.cursorX, this.cursorY);
        return;
      }
      if (this.uppiesPhase === "calling" || this.uppiesPhase === "happy") return;
      this.armRightPress(nowMs);
      return;
    }
    // Left-button click or hold while she is asking accepts Uppies the same way
    // a right-button hold does: no slap, carry or grab interrupts her ask.
    if (label === "left" && this.uppiesPhase === "idle" && this.beginUppiesHold(nowMs)) {
      this.heldButton = null;
      this.pressOnChar = false;
      this.pressAway = false;
      return;
    }
    // Another button takes priority over a pending or active Uppies request.
    if (this.uppiesPhase !== "off" || this.rightPending) this.cancelUppies(nowMs);
    // Left button down while held is a gesture: pressing on her model arms the
    // white-glove collar carry (hold or drag to lift her); pressing anywhere
    // else arms the grab & haul (drag to go grip the cursor). Releasing before
    // moving/holding resolves as the normal click slap / far shoe throw. A
    // synthetic click payload that is already released acts immediately.
    if (label === "left") {
      if (this.dragging && this.canArmPress()) {
        this.pressAt = nowMs;
        this.pullHeadingTracking = false;
        if (this.hitCharacter(this.cursorX, this.cursorY)) {
          this.pressOnChar = true;
          this.pressAway = false;
        } else {
          this.pressAway = true;
          this.pressOnChar = false;
        }
        return;
      }
      this.triggerClickAt("left", nowMs, this.cursorX, this.cursorY);
      return;
    }
    this.triggerClickAt(label, nowMs, this.cursorX, this.cursorY);
  }

  /** Resolve a click (or released pending press) at a point: far throw, shoe
   *  queueing or the normal slap/catch reaction, exactly as before. */
  private triggerClickAt(label: "left" | "right" | "middle", nowMs: number, x: number, y: number): void {
    // Once the rice is served, ignore every ordinary click reaction until the
    // meal ends so nothing interrupts her spoonfuls. While she is asking, the
    // next ordinary left click serves it before the normal slap/carry rules.
    if (this.ricePhase === "thanks") return;
    if (label === "left" && this.ricePhase === "asking" && this.feedRice(nowMs)) return;
    const clickDistance = Math.hypot(x - this.charX, y - this.charY);
    const farClick = clickDistance > this.shoeThrowDistance() * this.monitor.scaleFactor;
    // While a shoe is out (in flight, resting on the floor, or being put back
    // on) near clicks wait: they never re-aim a landing spot or send her off to
    // slap somewhere else barefoot. A far click with a worn shoe left throws
    // that remaining shoe at its own spot — each shoe is thrown separately.
    if (this.anyShoeOut()) {
      if (!farClick || !this.hasWornShoe()) return;
      if (this.reactionKind === "shoeThrow") {
        // Mid-throw: queue the second throw to start as soon as the first one
        // finishes (or start it right away once the first shoe has landed).
        const progress = (nowMs - this.reactionStartedAt) / Math.max(1, this.reactionDuration);
        if (progress >= 0.88) {
          this.triggerShoeThrow(nowMs, x, y);
        } else {
          this.pendingShoeThrow = { x, y };
        }
        return;
      }
      if (this.reactionKind === "shoePickup") {
        // Mid pick-up of one fallen shoe; the other shoe is still on her foot.
        // Queue its throw so it starts right after this pick-up finishes.
        this.pendingShoeThrow = { x, y };
        return;
      }
      this.triggerShoeThrow(nowMs, x, y);
      return;
    }

    // A far-away click is too distant to walk to and slap from where she
    // stands: she throws a shoe at the point instead and fetches it later.
    if (farClick) {
      this.triggerShoeThrow(nowMs, x, y);
      return;
    }

    // Left click slaps with her left hand, right click with her right, middle
    // click catches with both. She stays on her own side of the point and
    // turns toward it (a cross-body swat when the hand is on the far side)
    // instead of walking around the cursor.
    if (label === "left") {
      this.triggerReaction("slapLeft", nowMs, { hand: "left", targetX: x, targetY: y });
    } else if (label === "right") {
      this.triggerReaction("slapRight", nowMs, { hand: "right", targetX: x, targetY: y });
    } else {
      this.triggerReaction("catch", nowMs, { hand: "both", targetX: x, targetY: y });
    }
  }

  /** True when a left press may arm a carry (on her) or haul (away from her). */
  private canArmPress(): boolean {
    if (!this.initialized || this.anyShoeOut() || this.pullApproach) return false;
    if (this.uppiesPhase !== "off") return false;
    const kind = this.reactionKind;
    if (kind === "dizzy" || kind === "shoeThrow" || kind === "shoePickup") return false;
    if ((kind === "grab" || kind === "carry") && this.reactionHeld) return false;
    return true;
  }

  /** Generous hit box around her 3D model: hair top to below her soles, DPI-scaled. */
  private hitCharacter(x: number, y: number): boolean {
    const unit = this.settings.appearance.characterSize * this.monitor.scaleFactor;
    return (
      Math.abs(x - this.charX) <= PULL_HIT_HALF_W * unit &&
      y >= this.charY - PULL_HIT_TOP * unit &&
      y <= this.charY + PULL_HIT_BOTTOM * unit
    );
  }

  /** Drive the press gesture, collar carry and grab & haul from pointer state. */
  private updatePull(dragging: boolean, nowMs: number, dt: number): void {
    const scale = this.monitor.scaleFactor;
    if (this.pressOnChar) {
      if (!dragging) {
        // Released before holding/dragging long enough: the normal quick click.
        this.pressOnChar = false;
        this.heldButton = null;
        this.triggerClickAt("left", nowMs, this.pressX, this.pressY);
      } else {
        const dragDistance = Math.hypot(this.cursorX - this.pressX, this.cursorY - this.pressY);
        const heldLongEnough = nowMs - this.pressAt >= PULL_ENTER_MS;
        if (dragDistance > PULL_ENTER_PX * scale || heldLongEnough) {
          this.pressOnChar = false;
          this.beginCarry(nowMs);
        }
      }
    }
    if (this.pressAway) {
      if (!dragging) {
        // Released without dragging: resolve as the normal left click at the press point.
        this.pressAway = false;
        this.heldButton = null;
        this.triggerClickAt("left", nowMs, this.pressX, this.pressY);
      } else {
        const dragX = this.cursorX - this.pressX;
        const dragY = this.cursorY - this.pressY;
        if (Math.hypot(dragX, dragY) > PULL_ENTER_PX * scale) {
          this.pressAway = false;
          this.beginPull(nowMs, dragX, dragY);
        }
      }
    }

    if (this.reactionKind === "carry") {
      if (this.reactionHeld) {
        if (!dragging) {
          // Let go (or missed mouse-up): drop, splat, lie dazed, then stand up.
          this.releaseCarry(nowMs);
          if (this.heldButton === "left") this.heldButton = null;
          return;
        }
        // She dangles from the cursor while the white hand carries her.
        this.reactionTargetX = this.cursorX;
        this.reactionTargetY = this.cursorY;
        this.reactionUntil = Math.max(this.reactionUntil, nowMs + 1000);
      }
      return;
    }

    if (this.pullApproach) {
      if (!dragging) {
        // Released before she reached the cursor: no grab, just stop.
        this.pullApproach = false;
        this.pullHeadingTracking = false;
        if (this.heldButton === "left") this.heldButton = null;
        return;
      }
      this.reactionTargetX = this.cursorX;
      this.reactionTargetY = this.cursorY;
      this.lastActivityAt = nowMs;
      this.updatePullHeading(nowMs, dt, scale);
      return;
    }

    if (this.reactionKind !== "grab") return;
    if (this.reactionHeld) {
      if (!dragging) {
        // Let go (or missed mouse-up): start the release/rebound tail.
        this.releasePull(nowMs);
        if (this.heldButton === "left") this.heldButton = null;
        return;
      }
      this.reactionTargetX = this.cursorX;
      this.reactionTargetY = this.cursorY;
      this.reactionUntil = Math.max(this.reactionUntil, nowMs + 1000);
      this.updatePullHeading(nowMs, dt, scale);
    }
  }

  /** Hoist her by the collar with the white glove; she follows the pointer while held. */
  private beginCarry(nowMs: number): void {
    this.cancelRice(nowMs);
    this.cancelWatching(nowMs);
    this.heldButton = null;
    this.carryHeldAt = nowMs;
    this.triggerReaction("carry", nowMs, { targetX: this.cursorX, targetY: this.cursorY });
    this.reactionHeld = true;
    this.reactionDrag = true;
    this.reactionUntil = Math.max(this.reactionUntil, nowMs + 1000);
    this.expression = "pout";
    this.lastActivityAt = nowMs;
  }

  /** Let her go; the reaction stays alive for the fall, dazed sit and get-up. */
  private releaseCarry(nowMs: number): void {
    this.reactionHeld = false;
    this.reactionUntil = nowMs + carryReleaseDurationMs(nowMs - this.carryHeldAt);
  }

  /** Enter the two-handed haul. She pulls opposite the drag to resist it. */
  private beginPull(nowMs: number, dragX: number, dragY: number): void {
    this.cancelRice(nowMs);
    this.cancelUppies(nowMs);
    this.cancelWatching(nowMs);
    let hx = this.charX - this.cursorX;
    let hy = this.charY - this.cursorY;
    const len = Math.hypot(hx, hy);
    const scale = Math.max(0.1, this.monitor.scaleFactor);
    const dragLen = Math.hypot(dragX, dragY);
    if (dragLen > PULL_ENTER_PX * scale) {
      // Pull heading is opposite the drag: a rightward drag makes her stand
      // left of the pointer and lean/pull back to the left, preventing it
      // from going where the cursor is being dragged.
      hx = -dragX / dragLen;
      hy = -dragY / dragLen;
    } else if (len > 1e-3) {
      hx /= len;
      hy /= len;
    } else {
      const offset = offsetVector(this.settings.appearance.followOffset, 1);
      const offsetLen = Math.max(1e-3, Math.hypot(offset.x, offset.y));
      hx = -offset.x / offsetLen;
      hy = -offset.y / offsetLen;
    }
    this.pullHeadingX = hx;
    this.pullHeadingY = hy;
    // The press-onset movement only picks the initial side; clear it so a
    // stationary hold does not keep rotating her heading with stale velocity.
    this.pointerVelX = 0;
    this.pointerVelY = 0;
    this.pointerSpeedSmooth = 0;
    this.pullHeadingTracking = false;
    this.pullReversalAt = -Infinity;
    // For an exact 180° reversal commit to the side with more room.
    this.pullLastTurnSign = this.monitor.x + this.monitor.width - this.cursorX >= this.cursorX - this.monitor.x ? 1 : -1;
    this.heldButton = null;
    if (this.reactionKind) {
      // Any stray reaction yields immediately to the pending grab.
      this.reactionKind = null;
      this.reactionHand = null;
      this.reactionTier = 0;
      this.reactionHeld = false;
      this.reactionDrag = false;
      this.expression = "";
      this.scrollBiasY = 0;
      this.eventQueue.push({ type: "reaction-end" });
    }
    // If she is not beside the cursor yet, she hurries over first (walk/run)
    // and only starts the two-handed haul once she reaches her grip stance.
    this.pullApproach = true;
    this.pullSettleX = 0;
    this.pullSettleY = 0;
    this.reactionTargetX = this.cursorX;
    this.reactionTargetY = this.cursorY;
    this.lastActivityAt = nowMs;
    this.tryEngagePull(nowMs);
  }

  /** True once she has hurried close enough to her haul stance to grip the cursor. */
  private pullInReach(): boolean {
    const stance = this.pullStance();
    const reach =
      PULL_APPROACH_REACH_RATIO * this.settings.appearance.characterSize * this.monitor.scaleFactor;
    return Math.hypot(this.charX - stance.x, this.charY - stance.y) <= reach;
  }

  /** Grip the cursor and start the two-handed haul. */
  private engagePull(nowMs: number): void {
    this.pullApproach = false;
    // She may still be a few steps from the exact haul stance; remember that
    // small reach-in offset and let it settle to zero so the cursor tracks her
    // hands exactly once gripped, without ever lagging behind the drag.
    const stance = this.pullStance();
    this.pullSettleX = this.charX - stance.x;
    this.pullSettleY = this.charY - stance.y;
    this.triggerReaction("grab", nowMs, { targetX: this.cursorX, targetY: this.cursorY });
    this.reactionHeld = true;
    this.reactionDrag = true;
    this.expression = "pout";
    this.lastActivityAt = nowMs;
  }

  private tryEngagePull(nowMs: number): void {
    if (this.pullInReach()) this.engagePull(nowMs);
  }

  /** Release the grip once; the reaction stays alive through the recovery tail. */
  private releasePull(nowMs: number): void {
    this.reactionHeld = false;
    this.pullSettleX = 0;
    this.pullSettleY = 0;
    this.velocityX = 0;
    this.velocityY = 0;
    this.reactionUntil = nowMs + PULL_RELEASE_MS;
    this.eventQueue.push({ type: "pull-release" });
  }

  /** Track the direction she pulls (opposite pointer travel) with a speed dead-zone and damping. */
  private updatePullHeading(nowMs: number, dt: number, scale: number): void {
    const speedDps = Math.hypot(this.pointerVelX, this.pointerVelY) / scale;
    if (!this.pullHeadingTracking) {
      if (speedDps >= PULL_HEADING_ENTER_DPS) this.pullHeadingTracking = true;
    } else if (speedDps <= PULL_HEADING_EXIT_DPS) {
      this.pullHeadingTracking = false;
    }
    if (!this.pullHeadingTracking) return;
    // Opposite the pointer travel: she resists wherever the cursor is dragged.
    const targetAngle = Math.atan2(-this.pointerVelY, -this.pointerVelX);
    const currentAngle = Math.atan2(this.pullHeadingY, this.pullHeadingX);
    let delta = angleDelta(currentAngle, targetAngle);
    if (Math.abs(delta) > PULL_REVERSAL_ANGLE) {
      let sign = delta >= 0 ? 1 : -1;
      if (Math.abs(Math.abs(delta) - Math.PI) < 0.15) {
        sign = this.pullLastTurnSign;
      } else {
        this.pullLastTurnSign = sign;
      }
      if (nowMs - this.pullReversalAt > 220) this.pullReversalAt = nowMs;
      delta = sign * Math.min(Math.abs(delta), Math.PI);
    }
    const nextAngle = currentAngle + delta * (1 - Math.exp(-PULL_HEADING_RATE * clamp(dt, 0.001, 0.1)));
    this.pullHeadingX = Math.cos(nextAngle);
    this.pullHeadingY = Math.sin(nextAngle);
  }

  /** Where she plants herself relative to the grip: pulling away from the drag. */
  private pullStance(): { x: number; y: number; bounds: CharacterBounds } {
    const scale = this.monitor.scaleFactor;
    const size = this.settings.appearance.characterSize;
    const unit = size * scale;
    const bounds = characterBounds(this.monitor, size);
    const hx = this.pullHeadingX;
    const hy = this.pullHeadingY;
    // Her arms are tiny: the grip has to sit at arm's length on screen so the
    // sleeves read as attached reaching arms instead of hands folded toward
    // the camera. Below the grip (upward drag, hy > 0) the pointer sits above
    // her head, so she tucks close under it; above the grip (downward drag,
    // hy < 0) she stands further back and reaches down. Horizontal pulls ease
    // her anchor up so the grip lands at chest height rather than over her face.
    const vertical = Math.max(0, -hy);
    const standoff =
      PULL_STANDOFF_RATIO * unit * (1 - 0.7 * Math.max(0, hy) + 0.41 * vertical);
    // Near screen edges shorten the offset (down to a diagonal stance) rather
    // than sliding her away from the grip past arm reach.
    let room = standoff;
    if (hx > 1e-3) room = Math.min(room, Math.max(0, (bounds.maxX - this.cursorX) / hx));
    else if (hx < -1e-3) room = Math.min(room, Math.max(0, (bounds.minX - this.cursorX) / hx));
    if (hy > 1e-3) room = Math.min(room, Math.max(0, (bounds.maxY - this.cursorY) / hy));
    else if (hy < -1e-3) room = Math.min(room, Math.max(0, (bounds.minY - this.cursorY) / hy));
    const offset = clamp(room, standoff * 0.35, standoff);
    const x = this.cursorX + hx * offset;
    const y = this.cursorY + hy * offset - PULL_GRIP_BIAS_RATIO * unit * Math.abs(hx);
    const clamped = clampPointToBounds(x, y, bounds);
    return { x: clamped.x, y: clamped.y, bounds };
  }

  /** True while the real pointer rests inside the overlay's monitor bounds. */
  private cursorOnOverlayMonitor(): boolean {
    return (
      this.cursorX >= this.monitor.x &&
      this.cursorX <= this.monitor.x + this.monitor.width &&
      this.cursorY >= this.monitor.y &&
      this.cursorY <= this.monitor.y + this.monitor.height
    );
  }

  /** Screen-space point the stolen pointer should reach at `nowMs`. */
  private stealCursorTargetAt(nowMs: number): { x: number; y: number } | null {
    const plan = this.stealPlan;
    if (this.reactionKind !== "steal" || !plan) return null;
    const scale = Math.max(0.5, this.monitor.scaleFactor);
    const edge = 2 * scale;
    const minX = this.monitor.x + edge;
    const maxX = Math.max(minX, this.monitor.x + this.monitor.width - edge);
    const minY = this.monitor.y + edge;
    const maxY = Math.max(minY, this.monitor.y + this.monitor.height - edge);
    const p = clamp((nowMs - plan.startedAt) / Math.max(1, plan.durationMs), 0, 1);
    if (p <= STEAL_GRAB_P) {
      return { x: clamp(plan.startX, minX, maxX), y: clamp(plan.startY, minY, maxY) };
    }
    const dest = { x: clamp(plan.destX, minX, maxX), y: clamp(plan.destY, minY, maxY) };
    if (p >= STEAL_MOVE_END_P) return dest;
    const t = smoothstep((p - STEAL_GRAB_P) / (STEAL_MOVE_END_P - STEAL_GRAB_P));
    const dx = plan.destX - plan.startX;
    const dy = plan.destY - plan.startY;
    const len = Math.max(1, Math.hypot(dx, dy));
    const perpX = -dy / len;
    const perpY = dx / len;
    const arc = Math.sin(Math.PI * t);
    const wiggle = arc * Math.sin(t * Math.PI * 2 * plan.wiggleTurns + plan.phase);
    const lateral = plan.curve * arc + plan.wiggle * wiggle;
    const x = lerp(plan.startX, dest.x, t) + perpX * lateral;
    const y = lerp(plan.startY, dest.y, t) + perpY * lateral - plan.hop * arc;
    return { x: clamp(x, minX, maxX), y: clamp(y, minY, maxY) };
  }

  /** True during the brief reach-in before she has her mittens on the pointer. */
  private stealReaching(nowMs: number): boolean {
    const plan = this.stealPlan;
    if (!plan) return false;
    const p = clamp((nowMs - plan.startedAt) / Math.max(1, plan.durationMs), 0, 1);
    return p <= STEAL_GRAB_P;
  }

  /**
   * Live screen-space pointer target during the prank. It waits at its resting
   * spot while she reaches in, then stays locked to her mittens for the whole
   * carry — the OS pointer is driven from her actual position, so it can never
   * race ahead and leave the model behind when speed settings change.
   */
  private stealCursorOutAt(nowMs: number): { x: number; y: number } | null {
    const plan = this.stealPlan;
    if (this.reactionKind !== "steal" || !plan) return null;
    const scale = Math.max(0.5, this.monitor.scaleFactor);
    const edge = 2 * scale;
    const minX = this.monitor.x + edge;
    const maxX = Math.max(minX, this.monitor.x + this.monitor.width - edge);
    const minY = this.monitor.y + edge;
    const maxY = Math.max(minY, this.monitor.y + this.monitor.height - edge);
    if (this.stealReaching(nowMs)) {
      return { x: clamp(plan.startX, minX, maxX), y: clamp(plan.startY, minY, maxY) };
    }
    return {
      x: clamp(this.charX - plan.carryX, minX, maxX),
      y: clamp(this.charY - plan.carryY, minY, maxY),
    };
  }

  /** Her exact anchor for each moment of the heist: reach in, carry along the route, then release. */
  private stealAnchorAt(nowMs: number): { x: number; y: number; bounds: CharacterBounds } | null {
    const plan = this.stealPlan;
    if (this.reactionKind !== "steal" || !plan) return null;
    const bounds = characterBounds(this.monitor, this.settings.appearance.characterSize);
    const p = clamp((nowMs - plan.startedAt) / Math.max(1, plan.durationMs), 0, 1);
    if (p <= STEAL_GRAB_P) {
      const t = smoothstep(clamp(p / STEAL_GRAB_P, 0, 1));
      const grabbed = clampPointToBounds(plan.startX + plan.carryX, plan.startY + plan.carryY, bounds);
      const clamped = clampPointToBounds(
        lerp(plan.fromX, grabbed.x, t),
        lerp(plan.fromY, grabbed.y, t),
        bounds,
      );
      return { x: clamped.x, y: clamped.y, bounds };
    }
    const pointer = this.stealCursorTargetAt(nowMs);
    if (!pointer) return null;
    const clamped = clampPointToBounds(pointer.x + plan.carryX, pointer.y + plan.carryY, bounds);
    return { x: clamped.x, y: clamped.y, bounds };
  }

  /**
   * Pick a random, comfortably distant drop spot for the stolen pointer. The
   * spot is kept inside the screen and close enough that she can waddle there
   * with the pointer in her hands while staying inside her own anchor bounds.
   */
  private pickStealDestination(
    carryX: number,
    carryY: number,
    pad: number,
  ): { x: number; y: number } {
    const scale = Math.max(0.5, this.monitor.scaleFactor);
    const bounds = characterBounds(this.monitor, this.settings.appearance.characterSize);
    const safeMinX = this.monitor.x + pad;
    const safeMaxX = this.monitor.x + this.monitor.width - pad;
    const safeMinY = this.monitor.y + pad;
    const safeMaxY = this.monitor.y + this.monitor.height - pad;
    const feasibleMinX = Math.max(safeMinX, bounds.minX - carryX);
    const feasibleMaxX = Math.min(safeMaxX, bounds.maxX - carryX);
    const feasibleMinY = Math.max(safeMinY, bounds.minY - carryY);
    const feasibleMaxY = Math.min(safeMaxY, bounds.maxY - carryY);
    const usable = feasibleMaxX > feasibleMinX + 1 && feasibleMaxY > feasibleMinY + 1;
    const minX = usable ? feasibleMinX : safeMinX;
    const maxX = usable ? feasibleMaxX : Math.max(safeMinX + 1, safeMaxX);
    const minY = usable ? feasibleMinY : safeMinY;
    const maxY = usable ? feasibleMaxY : Math.max(safeMinY + 1, safeMaxY);
    const minTrip = Math.max(
      90 * scale,
      Math.min(this.monitor.width, this.monitor.height) * 0.28,
    );
    // Keep the trip in a controlled, comfortable range: far enough to read as a
    // mischievous relocation, close enough that her skipping pace stays gentle
    // and the cursor can stay glued to her hands instead of racing across the
    // screen faster than the frames it is moved on.
    const maxTrip = minTrip * 1.35;
    const bandMin = minTrip * 0.9;
    const bandMax = maxTrip * 1.02;
    const dirs = 16;
    const phase = Math.random() * TAU;
    const inBand: { x: number; y: number }[] = [];
    let best = { x: clamp(this.cursorX + minTrip, minX, maxX), y: clamp(this.cursorY, minY, maxY) };
    let bestDist = -1;
    for (let i = 0; i < dirs; i += 1) {
      const angle = phase + (i / dirs) * TAU;
      const radius = minTrip + Math.random() * (maxTrip - minTrip);
      const x = clamp(this.cursorX + Math.cos(angle) * radius, minX, maxX);
      const y = clamp(this.cursorY + Math.sin(angle) * radius, minY, maxY);
      const dist = Math.hypot(x - this.cursorX, y - this.cursorY);
      if (dist > bestDist) {
        bestDist = dist;
        best = { x, y };
      }
      if (dist >= bandMin && dist <= bandMax) inBand.push({ x, y });
    }
    if (inBand.length > 0) return inBand[Math.floor(Math.random() * inBand.length)];
    // Cramped edges or a very small display: fall back to the best try.
    return best;
  }

  /** Begin the idle cursor-steal prank and cache its playful drop-off route. */
  private triggerSteal(nowMs: number, durationMs: number = STEAL_DURATION_MS): void {
    const scale = Math.max(0.5, this.monitor.scaleFactor);
    const unit = this.settings.appearance.characterSize * scale;
    const pad = 8 * scale;
    const startX = this.cursorX;
    const startY = this.cursorY;
    const follow = offsetVector(
      this.settings.appearance.followOffset === "behind"
        ? "rightBelow"
        : this.settings.appearance.followOffset,
      1,
    );
    // Clutch the pointer to her chest so both mittens hug it: the anchor rides
    // above the pointer by a fifth of her height (its chest height, well below
    // her face) and a touch to the side she approaches from.
    const followSide =
      Math.abs(follow.x) > 0.1 ? Math.sign(follow.x) : this.charX >= this.cursorX ? 1 : -1;
    const carryX = followSide * unit * STEAL_CARRY_SIDE_RATIO;
    const carryY = -unit * STEAL_CARRY_DROP_RATIO;
    const dest = this.pickStealDestination(carryX, carryY, pad);
    const dx = dest.x - startX;
    const dy = dest.y - startY;
    const dist = Math.hypot(dx, dy);
    const curve = (Math.random() < 0.5 ? -1 : 1) * clamp(dist * (0.12 + Math.random() * 0.12), 26 * scale, 170 * scale);
    const wiggle = clamp(dist * (0.025 + Math.random() * 0.03), 8 * scale, 34 * scale);
    const hop = clamp(dist * (0.03 + Math.random() * 0.03), 12 * scale, 52 * scale);
    const previousActivity = this.lastActivityAt;
    this.triggerReaction("steal", nowMs, {
      targetX: startX,
      targetY: startY,
      durationMs,
    });
    // Stealing is her own mischief, not user input: keep the original idle
    // clock so sleep still arrives on schedule right after the prank.
    this.lastActivityAt = previousActivity;
    this.stealPlan = {
      fromX: this.charX,
      fromY: this.charY,
      startX,
      startY,
      destX: dest.x,
      destY: dest.y,
      curve,
      wiggle,
      wiggleTurns: 1.4 + Math.random() * 1.1,
      phase: Math.random() * TAU,
      hop,
      carryX,
      carryY,
      startedAt: nowMs,
      durationMs,
    };
    this.stealCursorTrail = [{ t: nowMs, x: startX, y: startY }];
  }

  /** Release the stolen pointer immediately (real input, wake, monitor change). */
  private cancelSteal(nowMs: number): void {
    if (this.reactionKind !== "steal") return;
    this.finishIdleAnimation("steal", nowMs, true);
    this.reactionKind = null;
    this.reactionHand = null;
    this.reactionTier = 0;
    this.reactionHeld = false;
    this.reactionDrag = false;
    this.expression = "";
    this.scrollBiasY = 0;
    this.stealPlan = null;
    this.stealCursorTrail = [];
    this.reactionUntil = 0;
    this.eventQueue.push({ type: "reaction-end" });
  }

  private triggerReaction(
    kind: ReactionKind,
    nowMs: number,
    options: {
      hand?: ReactionHand;
      tier?: number;
      targetX?: number;
      targetY?: number;
      durationMs?: number;
    } = {},
  ): void {
    const spec = REACTION_SPEC[kind];
    const durationMs = options.durationMs ?? spec.durationMs;
    this.cancelRice(nowMs);
    this.cancelUppies(nowMs);
    this.cancelWatching(nowMs);
    this.pullApproach = false;
    if (kind !== "steal") {
      if (this.reactionKind === "steal") {
        this.finishIdleAnimation("steal", nowMs, true);
      }
      this.stealPlan = null;
      this.stealCursorTrail = [];
    }
    if (kind !== "shoeThrow") this.pendingShoeThrow = null;
    this.reactionKind = kind;
    this.reactionHand = options.hand ?? handForKind(kind);
    this.reactionTier = options.tier ?? 0;
    this.reactionHeld = false;
    this.reactionDrag = false;
    this.reactionTargetX = options.targetX ?? this.cursorX;
    this.reactionTargetY = options.targetY ?? this.cursorY;
    // Slaps act from whichever side of the point she is already on; ties fall
    // back to the acting hand's own side.
    if (this.initialized && Math.abs(this.charX - this.reactionTargetX) > 3) {
      this.reactionSide = this.charX >= this.reactionTargetX ? 1 : -1;
    } else {
      this.reactionSide = this.reactionHand === "right" ? 1 : -1;
    }
    this.expression = spec.expression;
    this.reactionStartedAt = nowMs;
    this.reactionDuration = durationMs;
    this.reactionUntil = nowMs + durationMs;
    this.scrollBiasY = kind === "swipeUp" ? -0.9 : kind === "swipeDown" ? 0.9 : 0;
    this.lastActivityAt = nowMs;
    this.eventQueue.push({ type: "reaction", kind });
  }

  /** Advance simulation by dt seconds. `nowMs` should be a monotonic timestamp. */
  step(dtRaw: number, nowMs: number): void {
    // Allow the 10 FPS sleep cadence (100 ms + jitter) to keep real-time speed.
    const dt = clamp(dtRaw, 0, 0.15);
    if (dt <= 0) return;
    const scale = this.monitor.scaleFactor;
    const behavior = this.settings.behavior;

    // Right-button tap-vs-hold and Uppies phase deadlines share the simulation clock.
    if (this.rightPending && !this.rightHeld) this.rightPending = false;
    if (this.rightPending && nowMs - this.rightDownAt >= UPPIES_HOLD_MS) {
      if (!this.beginUppiesHold(nowMs)) this.rightPending = false;
    }
    if (
      (this.uppiesPhase === "calling" || this.uppiesPhase === "happy") &&
      !this.rightHeld &&
      !this.leftHeld
    ) {
      this.beginUppiesSkip(nowMs);
    }
    if (this.uppiesPhase === "calling" && nowMs >= this.uppiesDeadline) {
      this.uppiesPhase = "happy";
      this.uppiesDeadline = Infinity;
    }
    if (this.uppiesPhase === "idle" && !this.rightPending && nowMs >= this.uppiesDeadline) {
      this.uppiesPhase = "off";
      this.uppiesDeadline = 0;
      this.finishIdleAnimation("uppies", nowMs, false);
    }
    if (this.uppiesPhase === "skip" && nowMs >= this.uppiesDeadline) {
      this.uppiesPhase = "off";
      this.uppiesDeadline = 0;
      this.lastActivityAt = nowMs;
    }
    if (
      this.uppiesPhase === "calling" ||
      this.uppiesPhase === "happy" ||
      this.uppiesPhase === "skip"
    ) {
      this.lastActivityAt = nowMs;
    }
    if (this.ricePhase !== "off" && nowMs >= this.riceDeadline) {
      const wasThanks = this.ricePhase === "thanks";
      this.ricePhase = "off";
      this.riceStartedAt = 0;
      this.riceDeadline = 0;
      this.finishIdleAnimation("rice", nowMs, false);
      if (wasThanks) this.lastActivityAt = Math.max(this.lastActivityAt, nowMs);
      this.eventQueue.push({ type: "rice", label: wasThanks ? "fed" : "timeout" });
    }
    if (this.watchingPhase !== "off" && nowMs >= this.watchingDeadline) {
      this.finishWatching(nowMs);
    }
    // She stays focused on her meal until the last spoonful is gone.
    if (this.ricePhase === "thanks") this.lastActivityAt = nowMs;

    // Decay pointer velocity once movement events stop arriving.
    if (nowMs - this.lastPointerMoveAt > 55) {
      const decay = Math.exp(-12 * dt);
      this.pointerSpeedSmooth *= decay;
      this.pointerVelX *= decay;
      this.pointerVelY *= decay;
      if (this.pointerSpeedSmooth < 0.5) this.pointerSpeedSmooth = 0;
    }

    // Armed press on her: a stationary hold that reaches 180 ms starts the
    // white-glove collar carry (or, if the button was already released without
    // another event, resolves as the normal quick click). A press armed away
    // from her only becomes the grab & haul once the pointer is dragged and
    // updatePull sees the movement, so holding still there never starts it.
    if (this.pressOnChar) {
      if (!this.dragging) {
        this.pressOnChar = false;
        this.heldButton = null;
        this.triggerClickAt("left", nowMs, this.pressX, this.pressY);
      } else if (nowMs - this.pressAt >= PULL_ENTER_MS) {
        this.pressOnChar = false;
        this.beginCarry(nowMs);
      }
    }

    // A held carry / grab keeps its reaction alive even while the pointer is still.
    if (this.reactionKind && this.reactionHeld) {
      this.reactionUntil = Math.max(this.reactionUntil, nowMs + 500);
      this.lastActivityAt = nowMs;
    }
    // A pending grab: while the drag holds she keeps hurrying to the cursor and
    // starts hauling the moment she arrives; releasing cancels it cleanly.
    if (this.pullApproach) {
      if (!this.dragging) {
        this.pullApproach = false;
        this.pullHeadingTracking = false;
        if (this.heldButton === "left") this.heldButton = null;
      } else {
        this.lastActivityAt = nowMs;
        this.tryEngagePull(nowMs);
      }
    }

    // The cursor-steal prank never overlaps sleep: if the sleep timer comes due
    // while she is still puppeteering the pointer, release it right away so the
    // normal sleep transition can begin on time.
    if (
      this.reactionKind === "steal" &&
      (nowMs - this.lastActivityAt) / 1000 >= behavior.sleepDelay - 0.001
    ) {
      this.reactionUntil = Math.min(this.reactionUntil, nowMs);
    }

    // Expire transient reactions.
    if (this.reactionKind && nowMs >= this.reactionUntil) {
      const finishedKind = this.reactionKind;
      this.reactionKind = null;
      this.reactionHand = null;
      this.reactionTier = 0;
      this.reactionHeld = false;
      this.reactionDrag = false;
      this.expression = "";
      this.scrollBiasY = 0;
      if (finishedKind === "steal") {
        // The OS pointer is resting at the drop spot now; line up the internal
        // cursor position with it so her follow target does not keep chasing
        // a slightly stale OS echo (the prank usually ends right before sleep).
        if (this.stealPlan) {
          this.cursorX = this.stealPlan.destX;
          this.cursorY = this.stealPlan.destY;
        }
        this.stealPlan = null;
        this.stealCursorTrail = [];
        this.finishIdleAnimation("steal", nowMs, false);
      }
      if (finishedKind === "shoePickup") {
        // That shoe is back on her foot; resume following the pointer, or head
        // off to fetch the other one if it is still out on the floor.
        this.shoes[this.shoeLeg].out = false;
        this.shoes[this.shoeLeg].x = 0;
        this.shoes[this.shoeLeg].y = 0;
        if (this.anyShoeOut()) this.shoeLeg = this.nearestOutLeg() ?? this.shoeLeg;
      }
      if (this.pendingShoeThrow) {
        const pending = this.pendingShoeThrow;
        this.pendingShoeThrow = null;
        if ((finishedKind === "shoeThrow" || finishedKind === "shoePickup") && this.hasWornShoe()) {
          this.triggerShoeThrow(nowMs, pending.x, pending.y);
        }
      }
      this.eventQueue.push({ type: "reaction-end" });
    }

    const idleSeconds = Math.max(0, (nowMs - this.lastActivityAt) / 1000);
    // Playful idle: once the idle delay passes, Uppies, the cursor-steal prank
    // and the Rice bowl take turns according to their own frequency sliders.
    // Only one can own the stage at a time, and each play must fit fully before
    // the sleep timer so a nap never cuts an idle animation short.
    const idleSlotFree =
      this.initialized &&
      !this.rightPending &&
      !this.rightHeld &&
      !this.reactionKind &&
      this.uppiesPhase === "off" &&
      this.ricePhase === "off" &&
      this.watchingPhase === "off" &&
      !this.dragging &&
      !this.anyShoeOut() &&
      this.sleepBlend < 0.05 &&
      this.cursorOnOverlayMonitor() &&
      idleSeconds < behavior.sleepDelay;
    if (idleSlotFree) {
      const nextIdle = pickIdleAnimation({
        nowMs,
        idleSeconds,
        behavior,
        reducedMotion: this.settings.performance.reducedMotion,
        dueAt: this.idleDueAt,
        gapUntilMs: this.idleGapUntil,
        random: this.random,
      });
      if (nextIdle?.id === "uppies") {
        this.uppiesPhase = "idle";
        this.uppiesDeadline = nowMs + nextIdle.durationMs;
      } else if (nextIdle?.id === "steal") {
        this.triggerSteal(nowMs, nextIdle.durationMs);
      } else if (nextIdle?.id === "rice") {
        this.startRiceIdle(nowMs, nextIdle.durationMs);
      } else if (nextIdle?.id === "watching") {
        this.startWatching(nowMs, nextIdle.durationMs);
      }
    }

    const wantSleep =
      idleSeconds >= behavior.sleepDelay &&
      !this.reactionKind &&
      this.ricePhase === "off" &&
      this.watchingPhase === "off";
    if (wantSleep && (this.uppiesPhase === "idle" || this.uppiesPhase === "skip")) {
      this.cancelUppies(nowMs);
    }
    this.sleepBlend = damp(this.sleepBlend, wantSleep ? 1 : 0, wantSleep ? 1.7 : 6.5, dt);
    if (this.sleepBlend > 0.985) this.sleepBlend = 1;
    if (this.sleepBlend < 0.005) this.sleepBlend = 0;

    const sleepingNow = this.sleepBlend > 0.62;
    if (sleepingNow && !this.wasSleeping) {
      this.eventQueue.push({ type: "sleep" });
    } else if (!sleepingNow && this.wasSleeping) {
      this.eventQueue.push({ type: "wake" });
    }
    this.wasSleeping = sleepingNow;

    // Playful idling runs from the idle delay until sleep arrives, keeping the
    // idle-animation rotation available throughout the wind-down.
    const wantPlayful =
      idleSeconds >= behavior.idleDelay && !wantSleep && this.watchingPhase === "off";
    this.playfulBlend = damp(this.playfulBlend, wantPlayful ? 1 : 0, 1.8, dt);

    const pointerSpeedDps = this.pointerSpeedSmooth / scale;
    const walkThreshold = 48 / clamp(behavior.walkSensitivity, 0.3, 2);
    const runThreshold = 520 / clamp(behavior.runSensitivity, 0.3, 2);

    let targetX = this.cursorX;
    let targetY = this.cursorY;
    let bounds: CharacterBounds | null = null;
    if (this.initialized) {
      const target = this.targetForPointer(nowMs);
      targetX = target.x;
      targetY = target.y;
      bounds = target.bounds;
    }

    // Targeted interactions move her next to the click/catch point (always on
    // the near hand's own side, never across the cursor); dizzy sits, shoe
    // throws and pick-ups are planted in place; with a shoe left on the floor
    // she walks back to it to pick it up.
    const reactionKind = this.reactionKind;
    const interacting = reactionKind !== null;
    const unit = this.settings.appearance.characterSize * scale;
    if (this.initialized && this.pullApproach) {
      // Hurry over to the side of the cursor from which she will haul it.
      const stance = this.pullStance();
      targetX = stance.x;
      targetY = stance.y;
      bounds = stance.bounds;
    } else if (this.initialized && reactionKind) {
      if (reactionKind === "steal") {
        // Reach in, then carry the hugged pointer along its route: her anchor
        // and the pointer are solved together so the cursor stays at her hands.
        const anchor = this.stealAnchorAt(nowMs);
        if (anchor) {
          targetX = anchor.x;
          targetY = anchor.y;
          bounds = anchor.bounds;
        } else {
          targetX = this.charX;
          targetY = this.charY;
        }
      } else if (reactionKind === "grab") {
        // She hauls the cursor: planted ahead of the grip in her pull heading,
        // and held on the same spot through the release/rebound tail.
        const stance = this.pullStance();
        targetX = stance.x;
        targetY = stance.y;
        bounds = stance.bounds;
      } else if (reactionKind === "carry") {
        // Hoisted by the collar with the white glove: she dangles below the
        // cursor while held, then stays where she was dropped for the fall,
        // dazed sit and get-up (never sliding after the pointer once let go).
        const carryBounds = characterBounds(this.monitor, this.settings.appearance.characterSize);
        bounds = carryBounds;
        if (this.reactionHeld) {
          const rise = HANG_STANCE_RISE * unit;
          const clampX = clampPointToBounds(this.cursorX, this.cursorY + rise, carryBounds);
          targetX = clampX.x;
          targetY = clampX.y;
          this.reactionTargetX = this.cursorX;
          this.reactionTargetY = this.cursorY;
        } else {
          targetX = this.charX;
          targetY = this.charY;
        }
      } else if (reactionKind === "slapLeft" || reactionKind === "slapRight" || reactionKind === "catch") {
        const stance = this.stanceForReaction(
          reactionKind,
          this.reactionSide,
          this.reactionTargetX,
          this.reactionTargetY,
        );
        targetX = stance.x;
        targetY = stance.y;
        bounds = stance.bounds;
      } else {
        targetX = this.charX;
        targetY = this.charY;
      }
    } else if (this.initialized && this.watchingPhase !== "off") {
      // Watching: walk to her chosen bottom corner, then stay planted there.
      bounds = characterBounds(this.monitor, this.settings.appearance.characterSize);
      if (this.watchingPhase === "walking") {
        targetX = this.watchingCornerX;
        targetY = this.watchingCornerY;
      } else {
        targetX = this.charX;
        targetY = this.charY;
      }
    } else if (this.initialized && this.ricePhase !== "off") {
      // Holding the rice bowl (asking or eating): stay planted and face the viewer.
      targetX = this.charX;
      targetY = this.charY;
      bounds = characterBounds(this.monitor, this.settings.appearance.characterSize);
    } else if (this.initialized && this.uppiesPhase === "skip") {
      // Release celebration: skip happily around the cursor for three seconds.
      const skip = this.uppiesSkipTarget(nowMs);
      targetX = skip.x;
      targetY = skip.y;
      bounds = skip.bounds;
    } else if (this.initialized && this.uppiesPhase === "idle") {
      // Asking for Uppies: hold her ground even if the cursor moves; she stays
      // put for the whole request instead of chasing the pointer.
      targetX = this.charX;
      targetY = this.charY;
      bounds = characterBounds(this.monitor, this.settings.appearance.characterSize);
    } else if (this.initialized && this.anyShoeOut()) {
      // Fetch the nearest out shoe: walk to where it fell, then pick it up. If
      // both are out at different spots she fetches the closest first and comes
      // back for the other one after the first is back on her foot.
      const fetchBounds = characterBounds(this.monitor, this.settings.appearance.characterSize);
      const leg = this.nearestOutLeg() ?? this.shoeLeg;
      this.shoeLeg = leg;
      const slot = this.shoes[leg];
      const pickup = clampPointToBounds(slot.x, slot.y - SHOE_FLOOR_RATIO * unit, fetchBounds);
      targetX = pickup.x;
      targetY = pickup.y;
      bounds = fetchBounds;
      if (Math.hypot(this.charX - pickup.x, this.charY - pickup.y) <= SHOE_PICKUP_RADIUS * unit) {
        // Plant her right on the spot so the crouch reaches the shoe she ran to
        // instead of sliding past it with leftover run momentum.
        this.charX = pickup.x;
        this.charY = pickup.y;
        this.velocityX = 0;
        this.velocityY = 0;
        this.accelX = 0;
        this.accelY = 0;
        this.triggerReaction("shoePickup", nowMs, { targetX: slot.x, targetY: slot.y });
      }
    }

    const targetDist = Math.hypot(targetX - this.charX, targetY - this.charY);
    const targetDistDps = targetDist / scale;
    const charSpeedDps = Math.hypot(this.velocityX, this.velocityY) / scale;

    // She normally plants her feet for reactions, but during the steal prank
    // she actually skips across the screen carrying the pointer to its drop spot.
    const riceHold = this.ricePhase !== "off";
    const watchingWalking = this.watchingPhase === "walking";
    const watchingSitting = this.watchingPhase === "watching";
    const uppiesIdleHold = this.uppiesPhase === "idle" || riceHold;
    const uppiesSkipping = this.uppiesPhase === "skip";
    const locomotionAllowed = (!interacting || reactionKind === "steal" || this.pullApproach) && !watchingSitting;
    const wantRun =
      !uppiesIdleHold &&
      !uppiesSkipping &&
      !watchingWalking &&
      !watchingSitting &&
      locomotionAllowed &&
      (pointerSpeedDps > runThreshold ||
        targetDistDps > 240 ||
        ((this.pullApproach || reactionKind === "steal") && charSpeedDps > 170));
    const wantWalk =
      !uppiesIdleHold &&
      (watchingWalking
        ? targetDistDps > 4 || charSpeedDps > 16
        : uppiesSkipping ||
          (locomotionAllowed &&
            (wantRun ||
              pointerSpeedDps > walkThreshold ||
              targetDistDps > 18 ||
              charSpeedDps > 26 ||
              (this.dragging && (pointerSpeedDps > 6 || targetDistDps > 10)))));

    // Entering the haul drops any walk/run stride fast so both shoes are paired
    // by the time her hands make contact and never take a step while tugging.
    const stopRate =
      reactionKind === "grab" ||
      reactionKind === "carry" ||
      reactionKind === "steal" ||
      reactionKind === "whistle" ||
      uppiesIdleHold ||
      riceHold ||
      watchingSitting
        ? 24
        : 8;
    this.movingBlend = damp(this.movingBlend, wantWalk ? 1 : 0, wantWalk ? 14 : stopRate, dt);
    this.runningBlend = damp(this.runningBlend, wantRun ? 1 : 0, wantRun ? 11 : stopRate, dt);
    if (this.runningBlend > 0.985) this.runningBlend = 1;
    if (this.runningBlend < 0.005) this.runningBlend = 0;

    const locomotion: LocomotionState =
      this.runningBlend > 0.55 ? "run" : this.movingBlend > 0.3 ? "walk" : "idle";

    const previousCharX = this.charX;
    const previousCharY = this.charY;
    if (this.initialized && bounds) {
      const previousVX = this.velocityX;
      const previousVY = this.velocityY;
      const directMaxAccel = 24000 * scale;
      const recordDirectAccel = (): void => {
        this.accelX = damp(
          this.accelX,
          clamp((this.velocityX - previousVX) / dt, -directMaxAccel, directMaxAccel),
          12,
          dt,
        );
        this.accelY = damp(
          this.accelY,
          clamp((this.velocityY - previousVY) / dt, -directMaxAccel, directMaxAccel),
          12,
          dt,
        );
      };
      if (this.pullApproach) {
        // Jog over to the cursor at a fixed, comfortable pace: independent of
        // follow sensitivity/smoothing/acceleration, so a far drag never turns
        // into a screen-crossing zoom.
        const dx = targetX - this.charX;
        const dy = targetY - this.charY;
        const dist = Math.hypot(dx, dy);
        const maxSpeed = PULL_APPROACH_SPEED_RATIO * unit;
        const ease = smoothstep(dist / Math.max(1, PULL_APPROACH_EASE_RATIO * unit));
        const speed = maxSpeed * ease;
        const desiredVX = dist > 1e-4 ? (dx / dist) * speed : 0;
        const desiredVY = dist > 1e-4 ? (dy / dist) * speed : 0;
        this.velocityX = damp(this.velocityX, desiredVX, 12, dt);
        this.velocityY = damp(this.velocityY, desiredVY, 12, dt);
        this.charX += this.velocityX * dt;
        this.charY += this.velocityY * dt;
        const clamped = clampPointToBounds(this.charX, this.charY, bounds);
        if (clamped.x !== this.charX) {
          this.charX = clamped.x;
          if ((clamped.x <= bounds.minX && this.velocityX < 0) || (clamped.x >= bounds.maxX && this.velocityX > 0)) {
            this.velocityX = 0;
          }
        }
        if (clamped.y !== this.charY) {
          this.charY = clamped.y;
          if ((clamped.y <= bounds.minY && this.velocityY < 0) || (clamped.y >= bounds.maxY && this.velocityY > 0)) {
            this.velocityY = 0;
          }
        }
        recordDirectAccel();
      } else if (reactionKind === "grab" && this.reactionHeld) {
        // She sits exactly on the haul stance every frame, so the cursor and
        // her hands move at the same speed no matter how fast the drag is or
        // how the follow-speed settings are tuned. Only the small reach-in
        // offset from the moment she gripped decays away smoothly.
        const settled = clampPointToBounds(targetX, targetY, bounds);
        const decay = Math.exp(-PULL_SETTLE_RATE * dt);
        this.pullSettleX *= decay;
        this.pullSettleY *= decay;
        if (Math.hypot(this.pullSettleX, this.pullSettleY) < 0.05) {
          this.pullSettleX = 0;
          this.pullSettleY = 0;
        }
        const anchored = clampPointToBounds(
          settled.x + this.pullSettleX,
          settled.y + this.pullSettleY,
          bounds,
        );
        this.charX = anchored.x;
        this.charY = anchored.y;
        this.velocityX = (this.charX - previousCharX) / dt;
        this.velocityY = (this.charY - previousCharY) / dt;
        recordDirectAccel();
      } else if (reactionKind === "steal" && this.stealPlan) {
        // The heist runs on its own timeline, unaffected by follow-speed
        // settings: her anchor moves exactly along the planned route so the
        // pointer (driven from her anchor) stays in her mittens the whole way.
        const clamped = clampPointToBounds(targetX, targetY, bounds);
        this.charX = clamped.x;
        this.charY = clamped.y;
        this.velocityX = (this.charX - previousCharX) / dt;
        this.velocityY = (this.charY - previousCharY) / dt;
        recordDirectAccel();
        const pointer = this.stealCursorOutAt(nowMs);
        if (pointer) {
          this.reactionTargetX = pointer.x;
          this.reactionTargetY = pointer.y;
        }
      } else if (this.watchingPhase === "walking") {
        // Walk to the bottom corner at a steady walking pace (never a run),
        // easing in over the last stretch, then turn and sit down.
        const dx = targetX - this.charX;
        const dy = targetY - this.charY;
        const dist = Math.hypot(dx, dy);
        const maxSpeed = WATCHING_WALK_SPEED_RATIO * unit;
        const ease = smoothstep(dist / Math.max(1, WATCHING_WALK_EASE_RATIO * unit));
        const speed = maxSpeed * Math.max(0.22, ease);
        const desiredVX = dist > 1e-4 ? (dx / dist) * speed : 0;
        const desiredVY = dist > 1e-4 ? (dy / dist) * speed : 0;
        this.velocityX = damp(this.velocityX, desiredVX, 14, dt);
        this.velocityY = damp(this.velocityY, desiredVY, 14, dt);
        this.charX += this.velocityX * dt;
        this.charY += this.velocityY * dt;
        const clamped = clampPointToBounds(this.charX, this.charY, bounds);
        this.charX = clamped.x;
        this.charY = clamped.y;
        recordDirectAccel();
        if (Math.hypot(targetX - this.charX, targetY - this.charY) <= WATCHING_ARRIVE_RATIO * unit) {
          this.charX = targetX;
          this.charY = targetY;
          this.velocityX = 0;
          this.velocityY = 0;
          this.accelX = 0;
          this.accelY = 0;
          this.watchingPhase = "watching";
          this.watchingSitStartedAt = nowMs;
          // The 20 s watch clock starts once she is seated in the corner, so
          // the walk over never eats into her screen-watching time.
          this.watchingDeadline = nowMs + WATCHING_WATCH_MS;
          this.eventQueue.push({ type: "watching", label: "sit" });
        }
      } else {
        // Frame-rate independent, critically-ish damped spring with acceleration cap.
        const smoothing = clamp(behavior.smoothing, 0, 1);
        const targeted =
          reactionKind === "slapLeft" ||
          reactionKind === "slapRight" ||
          reactionKind === "catch" ||
          reactionKind === "grab" ||
          reactionKind === "carry" ||
          reactionKind === "steal";
        const reactionBoost = targeted
          ? reactionKind === "steal"
            ? 2.8
            : this.reactionHeld
              ? reactionKind === "grab"
                ? 5.4
                : 2
              : 1.35
          : 1;
        const omega = lerp(15, 4.2, smoothing) * clamp(behavior.followSensitivity, 0.3, 2) * reactionBoost;
        const damping = lerp(0.62, 1.0, smoothing);
        const maxAccel =
          (900 + 2500 * clamp(behavior.acceleration, 0.3, 2)) *
          scale *
          (this.settings.performance.lowPowerMode ? 0.9 : 1) *
          reactionBoost;
        const substeps = Math.max(1, Math.ceil(dt / 0.012));
        const h = dt / substeps;
        for (let i = 0; i < substeps; i += 1) {
          let ax = (targetX - this.charX) * omega * omega - this.velocityX * 2 * damping * omega;
          let ay = (targetY - this.charY) * omega * omega - this.velocityY * 2 * damping * omega;
          const accelMag = Math.hypot(ax, ay);
          if (accelMag > maxAccel) {
            ax = (ax / accelMag) * maxAccel;
            ay = (ay / accelMag) * maxAccel;
          }
          this.velocityX += ax * h;
          this.velocityY += ay * h;
          this.charX += this.velocityX * h;
          this.charY += this.velocityY * h;
          const clamped = clampPointToBounds(this.charX, this.charY, bounds);
          if (clamped.x !== this.charX) {
            this.charX = clamped.x;
            if ((clamped.x <= bounds.minX && this.velocityX < 0) || (clamped.x >= bounds.maxX && this.velocityX > 0)) {
              this.velocityX = 0;
            }
          }
          if (clamped.y !== this.charY) {
            this.charY = clamped.y;
            if ((clamped.y <= bounds.minY && this.velocityY < 0) || (clamped.y >= bounds.maxY && this.velocityY > 0)) {
              this.velocityY = 0;
            }
          }
        }
        const newAX = (this.velocityX - previousVX) / dt;
        const newAY = (this.velocityY - previousVY) / dt;
        this.accelX = damp(this.accelX, clamp(newAX, -maxAccel * 1.5, maxAccel * 1.5), 12, dt);
        this.accelY = damp(this.accelY, clamp(newAY, -maxAccel * 1.5, maxAccel * 1.5), 12, dt);
      }
    }

    // Keep a short history of the exact cursor targets she asked the OS to move
    // to, so her own pointer echoes can be told apart from a real hand move.
    if (this.reactionKind === "steal") {
      const pointer = this.stealCursorOutAt(nowMs);
      if (pointer) {
        this.stealCursorTrail.push({ t: nowMs, x: pointer.x, y: pointer.y });
        const cutoff = nowMs - STEAL_CURSOR_TRAIL_MS;
        while (this.stealCursorTrail.length > 0 && this.stealCursorTrail[0].t < cutoff) {
          this.stealCursorTrail.shift();
        }
      }
    }

    // Circling the model repeatedly winds up a dizzy spell (see updateCircle).
    const movedX = (this.charX - previousCharX) / scale;
    const movedY = (this.charY - previousCharY) / scale;
    this.updateCircleDetection(movedX, movedY, dt, nowMs);

    // Gaze: where the pointer (or click/shoe target) is relative to her head.
    const size = this.settings.appearance.characterSize;
    const focusReaction =
      reactionKind === "slapLeft" ||
      reactionKind === "slapRight" ||
      reactionKind === "catch" ||
      reactionKind === "shoeThrow" ||
      reactionKind === "shoePickup" ||
      reactionKind === "grab" ||
      reactionKind === "carry" ||
      reactionKind === "steal";
    const focusX = focusReaction ? this.reactionTargetX : this.cursorX;
    const focusY = focusReaction ? this.reactionTargetY : this.cursorY;
    const dxCss = (focusX - this.charX) / scale;
    const dyCss = (focusY - this.charY) / scale;
    // While hauling she locks her eyes onto the grip itself, and during the
    // cursor-steal prank her sideways smirk-eyes chase the circling pointer, so
    // the gaze is solved over a tighter span than the relaxed following gaze.
    const gazeSpan =
      reactionKind === "grab"
        ? Math.max(64, size * 0.2)
        : reactionKind === "steal"
          ? Math.max(72, size * 0.55)
          : Math.max(170, size * 1.8);
    const awake = 1 - this.sleepBlend;
    const watchingFacingAway = this.watchingPhase === "watching";
    const uppiesFacingViewer =
      this.ricePhase !== "off" ||
      this.uppiesPhase === "idle" ||
      this.uppiesPhase === "calling" ||
      this.uppiesPhase === "happy";
    const turningTowardTarget =
      interacting &&
      reactionKind !== "dizzy" &&
      reactionKind !== "grab" &&
      reactionKind !== "carry" &&
      reactionKind !== "steal" &&
      reactionKind !== "whistle";
    const targetGazeX =
      watchingFacingAway || uppiesFacingViewer
        ? 0
        : (turningTowardTarget ? 0 : clamp(dxCss / gazeSpan, -1, 1)) * awake;
    let targetGazeY =
      watchingFacingAway || uppiesFacingViewer ? 0 : clamp(dyCss / gazeSpan, -1, 1) * awake;
    if (this.reactionKind && this.scrollBiasY !== 0) {
      const remaining = this.reactionUntil - nowMs;
      const fade = clamp(remaining / 280, 0, 1);
      targetGazeY = clamp(targetGazeY + this.scrollBiasY * fade, -1, 1);
    }
    this.gazeX = damp(this.gazeX, targetGazeX, 14, dt);
    this.gazeY = damp(this.gazeY, targetGazeY, 14, dt);

    // Orientation: face travel direction while moving and relax toward the
    // pointer while idle. Actions turn her three-quarters toward the click
    // point (enough to face the action while keeping the acting hand readable),
    // swipes tilt her slightly toward the cursor side, and the dizzy spell
    // stays facing the camera so the sit-down reads.
    let desiredYaw: number;
    if (this.watchingPhase === "watching") {
      // She turns her back to the user and watches the screen from the corner.
      desiredYaw = watchingBackYaw(this.watchingCorner);
    } else if (uppiesFacingViewer) {
      // Asking for uppies faces the viewer so the drawn asking/calling/happy smile reads.
      desiredYaw = 0;
    } else if (interacting) {
      if (reactionKind === "dizzy") {
        desiredYaw = 0;
      } else if (reactionKind === "whistle") {
        // Caught red-handed: she faces the viewer and looks off sideways while
        // whistling, keeping her body still and innocent.
        desiredYaw = 0;
      } else if (reactionKind === "steal") {
        // While skipping off with the pointer she turns only a gentle
        // three-quarters toward her travel direction so her smug face and the
        // hugged pointer stay in view; once she stops to grab or let it go she
        // turns toward the pointer.
        const travelSpeed = Math.hypot(this.velocityX, this.velocityY);
        if (locomotion !== "idle" && charSpeedDps > 24 && travelSpeed > 1e-3) {
          desiredYaw = (this.velocityX / travelSpeed) * 0.42;
        } else {
          const chase = clamp((this.reactionTargetX - this.charX) / Math.max(1, size * scale), -1, 1);
          desiredYaw = chase * 0.32;
        }
      } else if (reactionKind === "grab") {
        // Face the grip she is hauling: sideways pulls turn her into a reading
        // three-quarter view toward the cursor, vertical pulls stay front-on.
        // Driven by the pull heading (not the spring-lagged position) so she
        // commits to the reference three-quarter pose right away.
        const facing = clamp(-this.pullHeadingX / 0.85, -1, 1);
        desiredYaw = facing * 0.8;
      } else if (this.reactionDrag) {
        // Faces the camera while a legacy drag reaction plays.
        desiredYaw = 0;
      } else if (reactionKind === "swipeUp" || reactionKind === "swipeDown") {
        desiredYaw = (this.cursorX >= this.charX ? 1 : -1) * Math.PI * 0.1;
      } else if (reactionKind === "shoeThrow") {
        // Turn slightly toward the far click point she is throwing at, keeping
        // mostly front-on so the wind-up arm and shoe stay visible.
        const facing = this.reactionTargetX >= this.charX ? 1 : -1;
        desiredYaw = facing * Math.PI * 0.13;
      } else if (reactionKind === "shoePickup") {
        // Turn toward the fallen shoe while crouching to pick it up.
        const facing = this.shoes[this.shoeLeg].x >= this.charX ? 1 : -1;
        desiredYaw = facing * Math.PI * 0.18;
      } else {
        // Face the click: she stands beside the point on her own side and
        // turns toward it, slapping with the button's hand even when that is a
        // cross-body swat. The catch faces straight ahead, looking down at
        // the point in front of her apron.
        const facing = reactionKind === "catch" ? 0 : -this.reactionSide;
        const ty = this.reactionTargetY - this.charY;
        const vertical = clamp(-ty / (20 * scale), -0.5, 0.5);
        desiredYaw = facing * (Math.PI * 0.3 + vertical * 0.1);
      }
    } else if (locomotion !== "idle" && (charSpeedDps > 16 || this.movingBlend > 0.55)) {
      if (charSpeedDps > 6) this.lastMoveYaw = Math.atan2(this.velocityX, this.velocityY);
      desiredYaw = this.lastMoveYaw;
    } else {
      desiredYaw = targetGazeX * 0.28;
    }
    const deltaYaw = angleDelta(this.yaw, desiredYaw);
    const yawRate =
      this.watchingPhase === "watching" ? 7.2 : interacting ? 12 : locomotion !== "idle" ? 9.5 : 4.2;
    const maxYawStep = (this.watchingPhase === "watching" ? 8.5 : interacting ? 11 : 7.5) * dt;
    const yawStep = clamp(deltaYaw * (1 - Math.exp(-yawRate * dt)), -maxYawStep, maxYawStep);
    this.yaw = normalizeAngle(this.yaw + yawStep);

    const turnLead = clamp(deltaYaw, -0.8, 0.8) * (locomotion !== "idle" ? 0.25 : 0.05);
    const targetHeadYaw = (turningTowardTarget ? 0 : targetGazeX * 0.36) + turnLead * 0.5;
    const targetHeadPitch = targetGazeY * 0.2 + this.sleepBlend * 0.14;
    this.headYaw = damp(this.headYaw, targetHeadYaw, 8, dt);
    this.headPitch = damp(this.headPitch, targetHeadPitch, 8, dt);
  }

  drainEvents(): SimEvent[] {
    if (this.eventQueue.length === 0) return [];
    const events = this.eventQueue;
    this.eventQueue = [];
    return events;
  }

  snapshot(nowMs: number): SimulationSnapshot {
    const scale = this.monitor.scaleFactor;
    const charSpeedDps = Math.hypot(this.velocityX, this.velocityY) / scale;
    const pointerSpeedDps = this.pointerSpeedSmooth / scale;
    const idleSeconds = Math.max(0, (nowMs - this.lastActivityAt) / 1000);
    const sleeping = this.sleepBlend > 0.62;
    const locomotion: LocomotionState =
      this.runningBlend > 0.55 ? "run" : this.movingBlend > 0.3 ? "walk" : "idle";

    let targetDistDps = 0;
    if (this.initialized) {
      const target = this.targetForPointer(nowMs);
      targetDistDps = Math.hypot(target.x - this.charX, target.y - this.charY) / scale;
    }

    const reactionElapsed = this.reactionKind ? Math.max(0, nowMs - this.reactionStartedAt) : 0;
    const reactionProgress =
      this.reactionKind && this.reactionDuration > 0
        ? clamp((nowMs - this.reactionStartedAt) / this.reactionDuration, 0, 1)
        : 0;
    const stealTarget = this.stealCursorOutAt(nowMs);
    const uppiesPhase = this.uppiesPhase;
    const ricePhase = this.ricePhase;
    const uppiesExpression =
      uppiesPhase === "idle"
        ? "uppiesWait"
        : uppiesPhase === "calling"
          ? "uppies"
          : uppiesPhase === "happy" || uppiesPhase === "skip"
            ? "uppiesJoy"
            : "";
    // The Rice-Meal controller owns the face map for every active frame, so the
    // simulation keeps the generic expression empty while it runs.
    const expression = this.reactionKind
      ? this.expression
      : ricePhase !== "off"
        ? ""
        : uppiesExpression || this.expression;

    let state: CompanionStateName;
    if (sleeping) state = "sleeping";
    else if (this.reactionKind) state = "reacting";
    else if (ricePhase !== "off") state = "reacting";
    else if (uppiesPhase === "calling" || uppiesPhase === "happy") {
      state = "reacting";
    } else if (locomotion === "run") state = "running";
    else if (locomotion === "walk") state = "walking";
    else state = "idle";

    let scrollBiasY = 0;
    if (this.reactionKind && this.scrollBiasY !== 0) {
      const remaining = this.reactionUntil - nowMs;
      scrollBiasY = this.scrollBiasY * clamp(remaining / 280, 0, 1);
    }
    const reactionActive = this.reactionKind !== null;
    const anyOut = this.anyShoeOut();
    const focusLeg =
      this.reactionKind === "shoeThrow" || this.reactionKind === "shoePickup"
        ? this.shoeLeg
        : (this.nearestOutLeg() ?? this.shoeLeg);
    const focusSlot = this.shoes[focusLeg] ?? this.shoes[0];

    return {
      initialized: this.initialized,
      monitorId: this.monitor.id,
      monitorX: this.monitor.x,
      monitorY: this.monitor.y,
      monitorWidth: this.monitor.width,
      monitorHeight: this.monitor.height,
      monitorSwitchReady: this.monitorSwitchReadyAt(nowMs),
      scaleFactor: scale,
      cursorX: this.cursorX,
      cursorY: this.cursorY,
      charX: this.charX,
      charY: this.charY,
      velocityX: this.velocityX,
      velocityY: this.velocityY,
      accelX: this.accelX,
      accelY: this.accelY,
      charSpeedDps,
      pointerSpeedDps,
      targetDistDps,
      yaw: this.yaw,
      gazeX: this.gazeX,
      gazeY: this.gazeY,
      headYaw: this.headYaw,
      headPitch: this.headPitch,
      movingBlend: this.movingBlend,
      runningBlend: this.runningBlend,
      sleepBlend: this.sleepBlend,
      playfulBlend: this.playfulBlend,
      playful: this.playfulBlend > 0.5 && !sleeping,
      sleeping,
      idleSeconds,
      dragging: this.dragging,
      expression,
      uppiesPhase,
      ricePhase,
      watchingPhase: this.watchingPhase,
      watchingSide: this.watchingPhase === "off" ? null : this.watchingCorner,
      watchingElapsed:
        this.watchingPhase === "watching"
          ? Math.max(0, nowMs - this.watchingSitStartedAt) / 1000
          : 0,
      reactionKind: this.reactionKind,
      reactionHand: reactionActive ? this.reactionHand : null,
      reactionTier: reactionActive ? this.reactionTier : 0,
      reactionHeld: reactionActive && this.reactionHeld,
      reactionDrag: reactionActive && this.reactionDrag,
      reactionTargetX: reactionActive ? this.reactionTargetX : this.charX,
      reactionTargetY: reactionActive ? this.reactionTargetY : this.charY,
      shoeOut: anyOut,
      shoeX: anyOut ? focusSlot.x : this.charX,
      shoeY: anyOut ? focusSlot.y : this.charY,
      shoeLeg: focusLeg,
      shoes: this.shoes.map((slot) => ({ out: slot.out, x: slot.x, y: slot.y })),
      pointerVelX: this.pointerVelX / scale,
      pointerVelY: this.pointerVelY / scale,
      pullHeadingX: this.pullHeadingX,
      pullHeadingY: this.pullHeadingY,
      pullSpeed: pointerSpeedDps,
      pullReversal: clamp(1 - (nowMs - this.pullReversalAt) / PULL_REVERSAL_MS, 0, 1),
      reactionElapsed,
      reactionDuration: this.reactionDuration,
      reactionProgress,
      cursorStealActive: stealTarget !== null,
      cursorStealX: stealTarget ? stealTarget.x : this.cursorX,
      cursorStealY: stealTarget ? stealTarget.y : this.cursorY,
      scrollBiasY,
      state,
      locomotion,
      local: {
        charX: (this.charX - this.monitor.x) / scale,
        charY: (this.charY - this.monitor.y) / scale,
        cursorX: (this.cursorX - this.monitor.x) / scale,
        cursorY: (this.cursorY - this.monitor.y) / scale,
      },
    };
  }
}

export function monitorFrameFromInfo(monitor: MonitorInfo): MonitorFrame {
  return {
    id: monitor.id,
    x: monitor.x,
    y: monitor.y,
    width: monitor.width,
    height: monitor.height,
    scaleFactor: monitor.scaleFactor,
  };
}
