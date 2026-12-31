import * as THREE from "three";

/**
 * Rice-Meal timing, adapted from the supplied Rice-Meal pack's meal-timing.mjs
 * and rice-idle.mjs. All clip-local times are in seconds.
 */
export const RICE_REQUEST_DURATION_MS = 7500;
export const RICE_FEED_MIN_AT_MS = 500;
export const RICE_FEED_CUTOFF_MS = 7020;
export const RICE_THANKS_DURATION_MS = 13175;
/** Quiet gap after a Rice request ends (timeout or cancellation) so it does not loop immediately. */
export const RICE_REASK_GAP_MS = 6000;
export const RICE_PREVIEW_FEED_AT_MS = 1200;
export const RICE_PREVIEW_DURATION_MS = 14400;
export const RICE_EAT_START_S = 1.55;
export const RICE_EAT_END_S = 11.55;

/** All times are clip-local seconds. Unequal lengths give the bites a natural cadence. */
export const RICE_MEAL_CUES = Object.freeze([1.55, 3.35, 4.9, 6.65, 8.2, 9.8, 11.55]);

export type RicePhase = "off" | "asking" | "thanks";
export type RiceEndReason = "fed" | "timeout" | "cancelled";

export interface RiceBite {
  index: number;
  phase: number;
}

export function riceBiteAt(t: number): RiceBite {
  const n = RICE_MEAL_CUES.length - 1;
  let index = 0;
  while (index < n - 1 && t >= RICE_MEAL_CUES[index + 1]) index += 1;
  const start = RICE_MEAL_CUES[index];
  const end = RICE_MEAL_CUES[index + 1];
  const phase = Math.max(0, Math.min(1, (t - start) / (end - start)));
  return { index, phase };
}

export function riceMealFace(t: number): string {
  if (t < 0.085) return "ricePlease";
  if (t < 0.55) return "riceWow";
  if (t < 1.55) return "riceYay";
  if (t >= 12.86) return "";
  if (t >= 11.55) return "riceFull";
  const { phase: p } = riceBiteAt(t);
  if (p < 0.38) return "riceScoop";
  if (p < 0.55) return "riceBite";
  if (p < 0.66 || (p > 0.74 && p < 0.84) || p > 0.92) return "riceChew";
  return "riceMmm";
}

export const RICE_FACE_KEYS = [
  "ricePlease",
  "ricePleaseBlink",
  "riceWow",
  "riceYay",
  "riceScoop",
  "riceBite",
  "riceChew",
  "riceMmm",
  "riceFull",
] as const;

export interface RiceFaceState {
  face: THREE.MeshBasicMaterial;
  baseMap: THREE.Texture;
  lashes: THREE.Object3D | null;
  amount: { value: number } | null;
  lidUniform: { value: THREE.Texture } | null;
  faces: Record<string, THREE.Texture>;
  gaze: { value: THREE.Vector2 } | null;
}

export interface RiceMealControllerOptions {
  model: THREE.Object3D;
  mixer: THREE.AnimationMixer;
  requestClip: THREE.AnimationClip;
  thanksClip: THREE.AnimationClip;
  baseActions: THREE.AnimationAction[];
  faceState: RiceFaceState;
  onEnd?: (reason: RiceEndReason) => void;
}

const EXPECTED_RIG_NODES = [
  "Body",
  "Root",
  "Head",
  "Arm1",
  "Arm-1",
  "Shoe1",
  "Shoe-1",
  "Thigh1",
  "Thigh-1",
  "Shin1",
  "Shin-1",
  "Hair",
  "Skirt",
  "Sprout",
  "Tail",
  "Blink",
];

interface SavedFaceState {
  map: THREE.Texture | null;
  lashes: boolean | null;
  amount: number | null;
  lids: THREE.Texture | null;
  gaze: THREE.Vector2 | null;
}

function ramp(x: number): number {
  const clamped = Math.min(1, Math.max(0, x));
  return clamped * clamped * (3 - 2 * clamped);
}

/**
 * Plays the supplied RiceRequest / RiceThanks clips on the combined GLB rig,
 * including the whale bowl, spoon, rice mound, pour, heart and face maps.
 */
export class RiceMealController {
  private readonly model: THREE.Object3D;
  private readonly mixer: THREE.AnimationMixer;
  private readonly request: THREE.AnimationAction;
  private readonly thanks: THREE.AnimationAction;
  private readonly requestClip: THREE.AnimationClip;
  private readonly thanksClip: THREE.AnimationClip;
  private readonly baseActions: THREE.AnimationAction[];
  private readonly face: THREE.MeshBasicMaterial;
  private readonly baseMap: THREE.Texture;
  private readonly lashes: THREE.Object3D | null;
  private readonly amount: { value: number } | null;
  private readonly lidUniform: { value: THREE.Texture } | null;
  private readonly gaze: { value: THREE.Vector2 } | null;
  private readonly blinkBone: THREE.Object3D;
  private readonly anchor: THREE.Object3D;
  private readonly maps: Record<string, THREE.Texture> = {};
  private readonly onEnd: (reason: RiceEndReason) => void;

  private phase: RicePhase = "off";
  private t = 0;
  private queued = false;
  private disposed = false;
  private lastRequest = 0;
  private baseline: number[] = [];
  private saved: SavedFaceState | null = null;

  constructor(options: RiceMealControllerOptions) {
    this.model = options.model;
    this.mixer = options.mixer;
    this.requestClip = options.requestClip;
    this.thanksClip = options.thanksClip;
    this.baseActions = options.baseActions;
    this.face = options.faceState.face;
    this.baseMap = options.faceState.baseMap;
    this.lashes = options.faceState.lashes;
    this.amount = options.faceState.amount;
    this.lidUniform = options.faceState.lidUniform;
    this.gaze = options.faceState.gaze;
    this.onEnd = options.onEnd ?? (() => {});

    if (!this.mixer || this.baseActions.length === 0 || !this.face || !this.baseMap) {
      throw new Error("Rice-Meal needs a mixer, active locomotion actions and the face material.");
    }
    for (const name of EXPECTED_RIG_NODES) {
      if (!this.model.getObjectByName(name)) {
        throw new Error(`Rice-Meal rig is missing node ${name}`);
      }
    }
    const body = this.model.getObjectByName("Body");
    const anchor = this.model.getObjectByName("RiceAnchor");
    if (!anchor || !anchor.getObjectByName("MealSpoon")) {
      throw new Error("Rice-Meal expected the combined DeepSeek-Rice-Meal GLB with RiceAnchor.");
    }
    if (anchor.parent !== body) {
      throw new Error("RiceAnchor must be parented to Body.");
    }
    if (this.thanksClip.duration < 13) {
      throw new Error("Rice-Meal expected the full RiceThanks clip.");
    }
    const blink = this.model.getObjectByName("Blink");
    if (!blink) throw new Error("Rice-Meal rig is missing Blink.");
    this.blinkBone = blink;
    this.anchor = anchor;
    this.anchor.visible = false;

    for (const name of RICE_FACE_KEYS) {
      const map = options.faceState.faces[name];
      if (!map) throw new Error(`Rice-Meal is missing the ${name} face map.`);
      this.maps[name] = map;
    }

    const request = this.mixer.clipAction(this.requestClip, this.model).setLoop(THREE.LoopOnce, 1);
    const thanks = this.mixer.clipAction(this.thanksClip, this.model).setLoop(THREE.LoopOnce, 1);
    request.clampWhenFinished = true;
    thanks.clampWhenFinished = true;
    this.request = request;
    this.thanks = thanks;
  }

  private play(action: THREE.AnimationAction): void {
    action.reset().setEffectiveWeight(0).play();
    action.paused = true;
  }

  /** Start the empty-bowl asking idle. Returns false while already active or disposed. */
  begin(): boolean {
    if (this.phase !== "off" || this.disposed) return false;
    this.baseline = this.baseActions.map((action) => action.weight);
    this.saved = {
      map: this.face.map,
      lashes: this.lashes ? this.lashes.visible : null,
      amount: this.amount ? this.amount.value : null,
      lids: this.lidUniform ? this.lidUniform.value : null,
      gaze: this.gaze ? this.gaze.value.clone() : null,
    };
    this.phase = "asking";
    this.t = 0;
    this.queued = false;
    this.anchor.visible = true;
    this.play(this.request);
    return true;
  }

  /** Accept one ordinary left click while she is still asking for rice. */
  feed(): boolean {
    if (this.phase !== "asking" || this.queued || this.t >= RICE_FEED_CUTOFF_MS / 1000) return false;
    this.queued = true;
    return true;
  }

  cancel(): void {
    this.finish("cancelled");
  }

  private finish(reason: RiceEndReason): void {
    if (this.phase === "off") return;
    this.request.stop();
    this.thanks.stop();
    this.baseline.forEach((weight, index) => {
      this.baseActions[index]?.setEffectiveWeight(weight);
    });
    this.mixer.update(0);
    this.anchor.visible = false;
    if (this.saved) {
      this.face.map = this.saved.map;
      if (this.lashes && this.saved.lashes !== null) this.lashes.visible = this.saved.lashes;
      if (this.amount && this.saved.amount !== null) this.amount.value = this.saved.amount;
      if (this.lidUniform && this.saved.lids) this.lidUniform.value = this.saved.lids;
      if (this.gaze && this.saved.gaze) this.gaze.value.copy(this.saved.gaze);
    }
    this.phase = "off";
    this.queued = false;
    this.t = 0;
    this.onEnd(reason);
  }

  /**
   * Advance one active frame. Returns true while the rice action owns the rig,
   * so callers skip their normal mixer and procedural pose writes.
   */
  update(dt: number): boolean {
    if (this.phase === "off") return false;
    if (!Number.isFinite(dt) || dt < 0) {
      throw new Error("Rice-Meal expected nonnegative delta seconds");
    }
    if (this.phase === "asking" && this.queued && this.t + dt >= RICE_FEED_MIN_AT_MS / 1000) {
      const elapsed = Math.max(0, RICE_FEED_MIN_AT_MS / 1000 - this.t);
      this.lastRequest = this.t + elapsed;
      this.t = dt - elapsed;
      this.phase = "thanks";
      this.play(this.thanks);
    } else {
      this.t += dt;
    }

    const asking = this.phase === "asking";
    const duration = asking ? this.requestClip.duration : this.thanksClip.duration;
    if (this.t >= duration) {
      this.finish(asking ? "timeout" : "fed");
      return true;
    }

    const blend = (asking ? ramp(this.t / 0.2) : 1) * ramp((duration - this.t) / 0.22);
    const mix = asking ? 0 : ramp(this.t / 0.115);
    this.request.time = asking ? this.t : this.lastRequest;
    this.request.setEffectiveWeight(blend * (1 - mix));
    if (!asking) {
      this.thanks.time = this.t;
      this.thanks.setEffectiveWeight(blend * mix);
    }
    this.baseline.forEach((weight, index) => {
      this.baseActions[index]?.setEffectiveWeight(weight * (1 - blend));
    });
    this.mixer.update(dt);

    const closed = Math.max(0, Math.min(1, this.blinkBone.position.x));
    const key = asking ? (this.t < 0.15 || this.t > 7.18 ? "" : "ricePlease") : riceMealFace(this.t);
    const blinkKey = key === "ricePlease" ? this.maps.ricePleaseBlink : key ? null : this.maps.lids;
    this.face.map = this.maps[key] ?? this.baseMap;
    if (this.amount && this.lidUniform && blinkKey) {
      this.amount.value = closed;
      this.lidUniform.value = blinkKey;
    } else {
      if (this.amount) this.amount.value = 0;
      if (blinkKey && closed > 0.5) this.face.map = blinkKey;
    }
    if (this.lashes) this.lashes.visible = !key && closed < 0.35;
    if (this.gaze) this.gaze.value.set(0, 0);
    return true;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.finish("cancelled");
    this.mixer.uncacheAction(this.requestClip, this.model);
    this.mixer.uncacheAction(this.thanksClip, this.model);
  }

  get active(): boolean {
    return this.phase !== "off";
  }

  get canFeed(): boolean {
    return this.phase === "asking" && !this.queued && this.t < RICE_FEED_CUTOFF_MS / 1000;
  }

  get state(): RicePhase {
    return this.phase;
  }

  get eating(): boolean {
    return this.phase === "thanks" && this.t >= RICE_EAT_START_S && this.t < RICE_EAT_END_S;
  }

  get elapsed(): number {
    return this.t;
  }
}
