import * as THREE from "three";
import { CHARACTER_WORLD_HEIGHT, type CharacterBones } from "./assetLoader";
import {
  CARRY_COLLAR_Y_M,
  CARRY_LIFT_M,
  clamp,
  lerp,
  STEAL_GRAB_P,
  STEAL_MOVE_END_P,
  STEAL_RELEASE_P,
  type ReactionHand,
  type ReactionKind,
} from "./simulation";
import {
  DEFAULT_UPPIES_RELEASE_VARIATION,
  type UppiesPhase,
  type UppiesReleaseVariation,
} from "./uppies";

export type ArmSide = "left" | "right";

const CAMERA_TARGET_Y = CHARACTER_WORLD_HEIGHT * 0.5 - 0.02;

/** Rest-pose geometry of the bundled model, in normalised world metres. */
const ARM_PALM_VECTORS: Record<ArmSide, THREE.Vector3> = {
  left: new THREE.Vector3(0.197, -0.334, 0.042),
  right: new THREE.Vector3(-0.197, -0.334, 0.042),
};
const ARM_PALM_DIRS: Record<ArmSide, THREE.Vector3> = {
  left: ARM_PALM_VECTORS.left.clone().normalize(),
  right: ARM_PALM_VECTORS.right.clone().normalize(),
};
const ARM_PALM_LENGTH = ARM_PALM_VECTORS.left.length();
const ARM_REST_GAMMA: Record<ArmSide, number> = {
  left: Math.atan2(ARM_PALM_VECTORS.left.y, ARM_PALM_VECTORS.left.x),
  right: Math.atan2(ARM_PALM_VECTORS.right.y, ARM_PALM_VECTORS.right.x),
};
/** Positive `lift` raises an arm outward/up on its own side for both arms. */
const ARM_OUT_SIGN: Record<ArmSide, number> = { left: 1, right: -1 };
/** Shoulder → middle of the mitten, in metres. Aiming with this reach puts the palm centre on the target. */
const MITTEN_REACH = 0.345;
/** The skeleton lives in a 132.35× scaled space: native units per world metre. */
const NATIVE_PER_METRE = 132.35;
const nm = (metres: number): number => metres * NATIVE_PER_METRE;

/** Dizzy spell timeline in seconds: wobble, topple, butt landing, dazed sit, cute get-up. */
export const DIZZY_IMPACT_S = 0.82;
export const DIZZY_DURATION_S = 4.3;
/** Progress (0..1) at which the dizzy spell's butt impact lands. */
export const DIZZY_IMPACT_P = DIZZY_IMPACT_S / DIZZY_DURATION_S;
export type DizzyFace = "dizzy" | "dizzy2";

/**
 * Each dizzy spell randomly picks one of the two dizzy faces (triangle-mouth
 * spiral eyes or wavy-mouth sweat drops) at the start and keeps that single
 * face for the whole spell, so the expression never changes mid-animation
 * while the next spell can look different.
 */
export function pickDizzyFace(roll: number = Math.random()): DizzyFace {
  return roll < 0.5 ? "dizzy" : "dizzy2";
}
/** Progress at which a slap or catch meets its target. */
export const HIT_P = 0.42;

/** Shoe-throw timeline (reaction progress 0..1): pop the thrown shoe off, wind up, release, hit point, land. */
export const SHOE_THROW_GRAB_P = 0.2;
export const SHOE_THROW_RELEASE_P = 0.46;
export const SHOE_THROW_HIT_P = 0.72;
export const SHOE_THROW_LAND_P = 0.88;
/** Shoe pick-up timeline: reach down, grab the shoe, show it, slip it on, happy hop. */
export const SHOE_PICKUP_GRAB_P = 0.16;
export const SHOE_PICKUP_PUT_ON_P = 0.58;
/** World-space geometry of the shoes resting on the stage floor. */
const SHOE_REST_Y = 0.088;
export const SHOE_REST_Z = 0.24;
/** World z-plane each shoe rests on, nudged apart so the pair never z-fights. */
export function shoeRestPlaneZ(legIndex: number): number {
  return SHOE_REST_Z + (legIndex === 0 ? 0.012 : -0.012);
}
/**
 * The shoe prop is drawn a touch oversized while it is off her foot so the
 * dark little shoes read clearly in her hands, in flight and on the floor; it
 * eases back to life size as she slips each one back onto its foot.
 */
const SHOE_PROP_SCALE = 1.42;
/** World z-plane the rig unprojects the clicked pixel onto for a thrown shoe's hit. */
export const SHOE_HIT_PLANE_Z = 0.22;
const SHOE_FLIGHT_Z = SHOE_HIT_PLANE_Z;
const SHOE_ARC_HEIGHT = 0.42;
const SHOE_THROW_HAND_TILT = 0.32;
const SHOE_IMPACT_LIFE = 0.34;
const SHOE_REST_QUAT = new THREE.Quaternion()
  .setFromAxisAngle(new THREE.Vector3(0, 1, 0), -0.52)
  .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -1.28))
  .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.12));
/** Mirror of the resting pose for the second shoe so the pair reads as a pair. */
const SHOE_REST_QUAT_OTHER = new THREE.Quaternion()
  .setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI)
  .multiply(SHOE_REST_QUAT);

/**
 * White-hand pinch carry timeline (research: DeepSeek-chan desktop pet drag chain):
 * a little white hand (thumb and index finger only) reaches down, pinches her
 * hair top between the two fingers and hoists her off the ground so she dangles
 * and sways from the pinch point, then lets go and retracts; she tumbles through
 * the air, splats flat on the floor with spread hair and orbiting stars, and
 * pushes herself back up. Times in seconds; angles in radians.
 */
const CARRY_REACH_TIME = 0.16;
const CARRY_HOIST_DELAY = 0.07;
const CARRY_HOIST_TIME = 0.27;
const CARRY_STRETCH_TIME = 0.2;
const CARRY_STRETCH = 0.055;
const CARRY_MAX_ANGLE = (15 * Math.PI) / 180;
/** Pendulum response to the hand's sideways speed, in rad per character height/s. */
const CARRY_DANGLE_PER_SPEED = 0.14;
const CARRY_STIFFNESS = 36;
const CARRY_DAMPING_HELD = 3.8;
const CARRY_HAND_TAU = 0.11;
const CARRY_IDLE_SWAY = 0.075;
const CARRY_FALL_TIME = 0.46;
/** Height of her body centre above her feet (used as the tumble pivot). */
const CARRY_BODY_CENTER_Y = 1.0;
/** Air tumble on release: tips head-first/diagonal before flattening. */
const CARRY_TUMBLE_ROLL = -1.05;
const CARRY_TUMBLE_PITCH = 0.62;
/** Landed belly-flop splat: squashed flat and spread out on the floor. */
const CARRY_SPLAT_SCALE_X = 1.28;
const CARRY_SPLAT_SCALE_Y = 0.68;
const CARRY_SPLAT_SCALE_Z = 1.2;
const CARRY_SPLAT_PITCH = 0.18;
const CARRY_SPLAT_ROLL = -0.06;
const CARRY_DAZED_TIME = 1.12;
const CARRY_STAND_TIME = 0.5;

/**
 * Click-and-hold grab & haul (reference: DeepSeek-Chan-Pull-Reference.png).
 * She grips the cursor with both hands, plants both shoes side by side and
 * leans back away from the grip like the cursor weighs more than she does,
 * blending smoothly through all 360 degrees of drag direction, then lets go,
 * rebalances and settles. Times in seconds; lengths in normalised metres.
 */
const PULL_GRIP_RATE = 22;
const PULL_RELEASE_RATE = 7;
const PULL_RELEASE_TIME = 0.42;
const PULL_LEAN_RATE = 8.5;
const PULL_KNEE_RATE = 9.5;
/** Lean targets in radians: hold still / slow / normal / strong pull. */
const PULL_LEAN_STILL = 0.085;
const PULL_LEAN_SLOW = 0.13;
const PULL_LEAN_NORMAL = 0.22;
const PULL_LEAN_STRONG = 0.33;
/** Split of the lean: the root tips from the ankles, the torso/dress leans further from the hips. */
const PULL_ROOT_LEAN_SHARE = 0.7;
const PULL_BODY_LEAN_SHARE = 0.42;
/** Both legs angle this far toward the grip (radians) so the shoes stay ahead of her hips, under the leaning dress. */
const PULL_STANCE_SHIFT = 0.5;
/** Inward thigh roll that closes the gap between the two shoes (inner edges almost touching). */
const PULL_FOOT_ADDUCT = 0.105;
/** World y of a baked shoe centre at rest (soles on the floor). */
const PULL_SHOE_GROUND_Y = 0.065;
/** Screen-pixel offsets from the cursor tip onto the pointer shaft the hands grip. */
const PULL_GRIP_OFFSET_X_PX = 4;
const PULL_GRIP_OFFSET_Y_PX = 7;
const WORLD_X = new THREE.Vector3(1, 0, 0);
const WORLD_Y = new THREE.Vector3(0, 1, 0);
const WORLD_Z = new THREE.Vector3(0, 0, 1);

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function damp(current: number, target: number, rate: number, dt: number): number {
  return current + (target - current) * (1 - Math.exp(-rate * dt));
}

/** 0 → 1 → 0 bell over [start, end]. */
function bell(x: number, start: number, end: number): number {
  return Math.sin(Math.PI * clamp((x - start) / Math.max(1e-5, end - start), 0, 1));
}

export interface ReactionPoseInput {
  kind: ReactionKind | null;
  hand: ReactionHand | null;
  tier: number;
  held: boolean;
  drag: boolean;
  /** Reaction progress 0..1. */
  progress: number;
  elapsedMs: number;
  durationMs: number;
  /** Target position relative to the character's stage anchor, in CSS pixels. */
  aimDxPx: number;
  aimDyPx: number;
  /** Pointer velocity in logical CSS px/s (+x right, +y down), drives the dangle swing. */
  dragVelX: number;
  dragVelY: number;
  /** Unit screen-space direction (+x right, +y down) of the grab & haul pull. */
  pullHeading?: { x: number; y: number } | null;
  /** Smoothed pointer speed during a grab & haul, logical CSS px/s. */
  pullSpeed?: number;
  /** 0..1 pulse peaking right after a sharp direction reversal. */
  pullReversal?: number;
  /** CSS pixels per normalised world metre (characterSize / CHARACTER_WORLD_HEIGHT). */
  pxPerWorld: number;
  /** 1 normally, reduced when reduced-motion is on. */
  motionScale: number;
  dt: number;
  /** Per-shoe state, index 0 = +X leg, 1 = -X leg. */
  shoes?: ReactionShoeInput[];
  /** Leg whose shoe is currently being thrown or picked up (0 = +X leg, 1 = -X leg). */
  shoeLeg?: number;
  /**
   * World-space point (stage-local, before the actor yaw) that the rig
   * unprojected the clicked pixel onto for a far-click throw, so the shoe
   * visibly reaches the exact spot the user clicked. When absent (settings
   * gallery preview) the choreographer falls back to the plain px mapping.
   */
  aimWorld?: { x: number; y: number; z: number } | null;
}

/** Rest state of one of her shoes (index 0 = +X leg, 1 = -X leg). */
export interface ReactionShoeInput {
  /** True while this shoe is off her foot (in her hand, in flight, on the floor, or being put on). */
  out: boolean;
  /** Where the shoe rests, relative to her anchor, in logical CSS px. */
  dxPx: number;
  dyPx: number;
  /**
   * Exact stage-local world rest point unprojected by the overlay rig from the
   * stored landing pixel, so the resting shoe sits exactly on its landing spot
   * even when that spot is far below her anchor. The gallery preview leaves
   * this unset and uses the plain pixel fallback.
   */
  worldRest?: { x: number; y: number; z: number } | null;
}

export interface ReactionImpact {
  /** Stage-local world point where the slap/catch lands. */
  x: number;
  y: number;
  z: number;
  kind: "slap" | "catch";
  /** Seconds since the hit landed, or a negative number before it lands. */
  age: number;
}

export interface CarryEffectState {
  /** 0..1 opacity/envelope of the orbiting stars above her head. */
  stars: number;
  /** Actor/world-space centre of the star ring above her landed head. */
  x: number;
  y: number;
  z: number;
  /** Seconds since the landing impact (negative while still falling). */
  landAge: number;
}

/** White cartoon hand (thumb + index pinch) that reaches down and lifts her. */
export interface CarryGloveState {
  /** 0..1 visibility (fades in on reach, out after letting go). */
  opacity: number;
  /** 0 = fingers spread wide, 1 = pinched closed on the top of her head. */
  pinch: number;
  /** Actor-space pinch point where the fingertips touch her hair, metres. */
  x: number;
  y: number;
  z: number;
  /** Upward offset while reaching in / pulling away, metres. */
  retract: number;
  /** Wrist tilt in radians. */
  tilt: number;
}

/** Actor-local pose of the thrown/picked-up shoe prop. */
export interface ShoePropState {
  leg: number;
  x: number;
  y: number;
  z: number;
  scale: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
}

export interface ReactionPoseOutput {
  /** 0..1 how far she is seated in the dizzy spell (used to lower particles). */
  dizzySit: number;
  /** 0..1 how far she is hoisted off the ground while carried (shrinks the shadow). */
  lift: number;
  /** 0..1 effort sweat bead while she hauls a heavy pull. */
  pullSweat: number;
  /** Slap/catch impact point for hit sparkles, when a hit reaction is active. */
  impact: ReactionImpact | null;
  /** Stage-specific facial expression override (e.g. shock during the drop). */
  expression: string | null;
  /** Dizzy stars and landing dust for the carry splat, when active. */
  carryFx: CarryEffectState | null;
  /** White pinch-hand prop for the drag carry, when active. */
  carryGlove: CarryGloveState | null;
  /** Her own thrown shoes (in her hands, in flight, on the floor or being put back on), when out. */
  shoeProps: ShoePropState[];
}

export interface ReactionChoreographerOptions {
  bones: CharacterBones;
  armLeft: THREE.Object3D;
  armRight: THREE.Object3D;
  armRestQuats: Record<ArmSide, THREE.Quaternion>;
  /** Rest-pose centres of each baked shoe prop (actor/root space), index = leg. */
  shoeCenters: THREE.Vector3[];
}

/**
 * Shared procedural choreography for interactive reactions. It only rotates
 * and translates the existing skeleton bones (shoulder joints stay attached
 * to the torso — the arm is never pushed forward or scaled), so the overlay
 * rig and the settings-window gallery preview play the exact same motion.
 *
 * Body leans use the character's own facing frame (X rotation = bow toward the
 * thing she faces), while arm poses are specified in camera space and
 * converted through the current torso orientation, so every action stays
 * readable whichever way she has turned to face the pointer.
 */
export class ReactionChoreographer {
  private bones: CharacterBones;
  private armLeft: THREE.Object3D;
  private armRight: THREE.Object3D;
  private armRestQuats: Record<ArmSide, THREE.Quaternion>;

  private swipePower = 1;
  private lastKind: ReactionKind | null = null;
  private lastElapsed = 0;
  private dizzySit = 0;
  private dizzyFace: DizzyFace = "dizzy";

  private actor: THREE.Object3D;
  private hairRestScale: THREE.Vector3;
  /** Actor-space palm centre of each mitten while the arm is in its rest pose. */
  private palmLocal: Record<ArmSide, THREE.Vector3>;
  /** Rest-pose centre of each baked shoe (world at construction) and shoe-bone inverse. */
  private shoeRestCenterWorld: THREE.Vector3[] = [];
  private shoeRestBoneInverse: THREE.Matrix4[] = [];
  private shoeRestScales: THREE.Vector3[] = [];
  // Throw flight bookkeeping (where each shoe left her hand).
  private shoeReleaseWorld = [new THREE.Vector3(), new THREE.Vector3()];
  private shoeReleaseValid = false;

  // Glove carry state (held drag, then drop/dazed/stand-up after release).
  private carryBlend = 0;
  private heldAge = 0;
  private releaseAge = -1;
  private releaseLift = 0;
  private releaseSwing = 0;
  private lift = 0;
  private suspended = 0;
  private handVel = 0;
  private swingAngle = 0;
  private swingVelocity = 0;
  private prevHeld = false;
  /** Actor-space pinch point of the glove while she hangs from it. */
  private gloveAnchor = new THREE.Vector3(0, CARRY_COLLAR_Y_M + CARRY_LIFT_M, 0);
  /** Frozen glove pinch point from the moment she was let go. */
  private releaseGlove = new THREE.Vector3(0, CARRY_COLLAR_Y_M + CARRY_LIFT_M, 0);

  // Grab & haul state: eased pose weight, hold/release timers, damped heading,
  // lean and knee compression.
  private pullBlend = 0;
  private pullAge = 0;
  private pullReleaseAge = -1;
  private prevPullHeld = false;
  private pullDirX = 1;
  private pullDirY = 0;
  private pullDirInit = false;
  private pullLean = 0;
  private pullKnee = 0;

  constructor(options: ReactionChoreographerOptions) {
    this.bones = options.bones;
    this.armLeft = options.armLeft;
    this.armRight = options.armRight;
    this.armRestQuats = {
      left: options.armRestQuats.left.clone(),
      right: options.armRestQuats.right.clone(),
    };
    // The topmost node below the scene is the rig/preview actor group; glove
    // coordinates are returned in its local space so the overlay matches.
    let top: THREE.Object3D = options.bones.root;
    while (top.parent && top.parent.type !== "Scene") top = top.parent;
    this.actor = top;
    this.hairRestScale = options.bones.hair
      ? options.bones.hair.scale.clone()
      : new THREE.Vector3(1, 1, 1);

    // Capture rest-pose anchors while the skeleton is still in its bind/idle
    // pose: the palm of each rigid mitten relative to its arm bone, and each
    // shoe's centre relative to its shoe bone, so the shoe prop can ride the
    // hand or the lifted foot without any extra rigging.
    this.actor.updateWorldMatrix(true, true);
    const restShoulder: Record<ArmSide, THREE.Vector3> = {
      left: this.armLeft.getWorldPosition(new THREE.Vector3()),
      right: this.armRight.getWorldPosition(new THREE.Vector3()),
    };
    const palmWorld: Record<ArmSide, THREE.Vector3> = {
      left: restShoulder.left.clone().add(ARM_PALM_VECTORS.left),
      right: restShoulder.right.clone().add(ARM_PALM_VECTORS.right),
    };
    this.palmLocal = {
      left: this.armLeft.worldToLocal(palmWorld.left),
      right: this.armRight.worldToLocal(palmWorld.right),
    };
    for (let i = 0; i < options.bones.legs.length; i += 1) {
      const bone = options.bones.legs[i].shoe;
      bone.updateWorldMatrix(true, false);
      this.shoeRestBoneInverse[i] = bone.matrixWorld.clone().invert();
      const center = options.shoeCenters[i]?.clone() ?? new THREE.Vector3();
      this.shoeRestCenterWorld[i] = center.applyMatrix4(this.actor.matrixWorld);
      this.shoeRestScales[i] = bone.scale.clone();
    }
  }

  private resetShoes(): void {
    this.shoeReleaseValid = false;
  }

  reset(): void {
    this.resetCarry();
    this.resetPull();
    this.swipePower = 1;
    this.lastKind = null;
    this.lastElapsed = 0;
    this.dizzySit = 0;
    this.resetShoes();
  }

  private resetPull(): void {
    this.pullBlend = 0;
    this.pullAge = 0;
    this.pullReleaseAge = -1;
    this.prevPullHeld = false;
    this.pullDirX = 1;
    this.pullDirY = 0;
    this.pullDirInit = false;
    this.pullLean = 0;
    this.pullKnee = 0;
  }

  private resetCarry(): void {
    this.carryBlend = 0;
    this.heldAge = 0;
    this.releaseAge = -1;
    this.releaseLift = 0;
    this.releaseSwing = 0;
    this.lift = 0;
    this.suspended = 0;
    this.handVel = 0;
    this.swingAngle = 0;
    this.swingVelocity = 0;
    this.prevHeld = false;
    this.gloveAnchor.set(0, CARRY_COLLAR_Y_M + CARRY_LIFT_M, 0);
    this.releaseGlove.set(0, CARRY_COLLAR_Y_M + CARRY_LIFT_M, 0);
  }

  /** Rotate one bone about a world axis (premultiplied onto its current local rotation). */
  private rotateBoneWorld(bone: THREE.Object3D, axis: THREE.Vector3, angle: number): void {
    if (!bone.parent || Math.abs(angle) < 1e-5) return;
    bone.updateWorldMatrix(true, false);
    const parentQuat = new THREE.Quaternion();
    bone.parent.getWorldQuaternion(parentQuat);
    const localAxis = axis.clone().applyQuaternion(parentQuat.invert());
    bone.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(localAxis, angle));
  }

  /** Move one bone (e.g. a thigh joint) by a world-space delta in metres. */
  private translateBoneWorld(bone: THREE.Object3D, dx: number, dy: number, dz: number): void {
    if (!bone.parent) return;
    bone.parent.updateWorldMatrix(true, false);
    const parentQuat = new THREE.Quaternion();
    bone.parent.getWorldQuaternion(parentQuat);
    const local = new THREE.Vector3(dx, dy, dz).applyQuaternion(parentQuat.invert());
    bone.position.x += nm(local.x);
    bone.position.y += nm(local.y);
    bone.position.z += nm(local.z);
  }

  /** Move the skeleton root by a world-space delta (metres). */
  private translateRootWorld(root: THREE.Object3D, dx: number, dy: number, dz: number): void {
    if (!root.parent) return;
    root.parent.updateWorldMatrix(true, false);
    const parentQuat = new THREE.Quaternion();
    root.parent.getWorldQuaternion(parentQuat);
    const local = new THREE.Vector3(dx, dy, dz).applyQuaternion(parentQuat.invert());
    root.position.x += nm(local.x);
    root.position.y += nm(local.y);
    root.position.z += nm(local.z);
  }

  /**
   * Rotate the whole skeleton around a world-space pivot about a world axis
   * (default camera Z). The carry uses this so the pinch point stays glued to
   * the glove while her body, dress, tail and legs arc below it like a
   * pendulum, and to tumble/flop the whole rig into its landed pose.
   */
  private swingAroundPivot(
    root: THREE.Object3D,
    pivot: THREE.Vector3,
    angle: number,
    axis: THREE.Vector3 = WORLD_Z,
  ): void {
    if (!root.parent || Math.abs(angle) < 1e-5) return;
    root.updateWorldMatrix(true, false);
    const origin = new THREE.Vector3().setFromMatrixPosition(root.matrixWorld);
    const parentQuat = new THREE.Quaternion();
    root.parent.getWorldQuaternion(parentQuat);
    const localAxis = axis.clone().applyQuaternion(parentQuat.clone().invert());
    const worldRot = new THREE.Quaternion().setFromAxisAngle(axis, angle);
    root.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(localAxis, angle));
    const nextOrigin = pivot.clone().add(origin.sub(pivot).applyQuaternion(worldRot));
    root.position.copy(root.parent.worldToLocal(nextOrigin));
    root.updateWorldMatrix(true, false);
  }

  /** Convert a world-space point into the actor/preview group's local space. */
  private worldToActor(point: THREE.Vector3): THREE.Vector3 {
    this.actor.updateWorldMatrix(true, false);
    return this.actor.worldToLocal(point.clone());
  }

  private armFor(side: ArmSide): THREE.Object3D {
    return side === "left" ? this.armLeft : this.armRight;
  }

  /** Current world-space centre of the mitten on the given arm. */
  private palmWorld(side: ArmSide): THREE.Vector3 {
    return this.armFor(side).localToWorld(this.palmLocal[side].clone());
  }

  /** Build an arm quaternion that aims the palm from its shoulder at a world point. */
  private armQuatTowardWorld(side: ArmSide, target: THREE.Vector3): THREE.Quaternion {
    const shoulder = this.armFor(side).getWorldPosition(new THREE.Vector3());
    const dir = target.clone().sub(shoulder);
    if (dir.lengthSq() < 1e-8) dir.set(0, -1, 0);
    return this.cameraArmQuat(side, dir.normalize());
  }

  /**
   * Reach-solved version of armQuatTowardWorld: solves the depth so the mitten
   * centre lands on the world target whenever it is inside arm reach; beyond
   * reach the arm simply points straight at it (never stretches).
   */
  private armQuatSolve(side: ArmSide, target: THREE.Vector3, minForward = 0.02): THREE.Quaternion {
    const shoulder = this.armFor(side).getWorldPosition(new THREE.Vector3());
    const dx = target.x - shoulder.x;
    const dy = target.y - shoulder.y;
    const horizontal = Math.hypot(dx, dy);
    const forward =
      horizontal < MITTEN_REACH * 0.985
        ? Math.sqrt(MITTEN_REACH * MITTEN_REACH - horizontal * horizontal)
        : minForward;
    const dir = new THREE.Vector3(dx, dy, Math.max(minForward, forward));
    if (dir.lengthSq() < 1e-8) dir.set(0, -1, minForward);
    return this.cameraArmQuat(side, dir.normalize());
  }

  /** Normalised per-shoe input (index 0 = +X leg, 1 = -X leg). */
  private resolveShoeInputs(input: ReactionPoseInput): ReactionShoeInput[] {
    const result: ReactionShoeInput[] = [];
    for (let i = 0; i < 2; i += 1) {
      const slot = input.shoes?.[i];
      result.push({
        out: Boolean(slot?.out),
        dxPx: slot?.dxPx ?? input.aimDxPx,
        dyPx: slot?.dyPx ?? input.aimDyPx,
        worldRest: slot?.worldRest ?? null,
      });
    }
    return result;
  }

  /** World-space centre of the baked shoe as it sits on the foot, following leg poses. */
  private shoeCenterWorld(legIndex: number): THREE.Vector3 {
    const rest = this.shoeRestCenterWorld[legIndex];
    const inv = this.shoeRestBoneInverse[legIndex];
    const leg = this.bones.legs[legIndex];
    if (!rest || !inv || !leg) return new THREE.Vector3();
    leg.shoe.updateWorldMatrix(true, false);
    const delta = leg.shoe.matrixWorld.clone().multiply(inv);
    return rest.clone().applyMatrix4(delta);
  }

  /** Build an arm quaternion that points the palm along a body-local direction. */
  private armQuatFromDir(side: ArmSide, dir: THREE.Vector3): THREE.Quaternion {
    const unit = dir.lengthSq() > 1e-8 ? dir.clone().normalize() : new THREE.Vector3(0, 0, 1);
    const delta = new THREE.Quaternion().setFromUnitVectors(ARM_PALM_DIRS[side], unit);
    return delta.multiply(this.armRestQuats[side]);
  }

  /** Build an arm quaternion for a palm direction specified in camera space. */
  private cameraArmQuat(side: ArmSide, cameraDir: THREE.Vector3): THREE.Quaternion {
    const body = this.bones.body;
    body.updateWorldMatrix(true, false);
    const inverse = new THREE.Quaternion();
    body.getWorldQuaternion(inverse).invert();
    const localDir = cameraDir.clone().applyQuaternion(inverse);
    return this.armQuatFromDir(side, localDir);
  }

  /** Camera-space direction helper for explicit arm poses. */
  private camArmQuat(side: ArmSide, x: number, y: number, z: number): THREE.Quaternion {
    return this.cameraArmQuat(side, new THREE.Vector3(x, y, z));
  }

  /**
   * Camera-space palm angle (`gamma`, radians from screen +X toward screen +Y)
   * with an optional push toward the viewer (`forward`, metres).
   */
  private angleArmQuat(side: ArmSide, gamma: number, forward: number): THREE.Quaternion {
    const f = clamp(forward, -0.12, ARM_PALM_LENGTH * 0.9);
    const horizontal = Math.sqrt(Math.max(0.0001, ARM_PALM_LENGTH * ARM_PALM_LENGTH - f * f));
    const dir = new THREE.Vector3(Math.cos(gamma) * horizontal, Math.sin(gamma) * horizontal, f);
    return this.cameraArmQuat(side, dir);
  }

  /** Lift an arm from its rest direction in camera space: positive lifts outward/up. */
  private liftArmQuat(side: ArmSide, lift: number, forward: number): THREE.Quaternion {
    const gamma = ARM_REST_GAMMA[side] + ARM_OUT_SIGN[side] * lift;
    return this.angleArmQuat(side, gamma, forward);
  }

  /**
   * Aim the palm so the mitten's screen projection lands on the interaction's
   * click / drag point. The direction is solved in true world space from the
   * current shoulder position to the target point on the character plane, so
   * the arm points at the spot in front of her instead of being pushed at the
   * camera — the shoulder stays attached and the arm never stretches.
   */
  private aimArm(
    side: ArmSide,
    input: ReactionPoseInput,
  ): { quat: THREE.Quaternion; worldDir: THREE.Vector3; hit: THREE.Vector3 } {
    const arm = this.armFor(side);
    const body = this.bones.body;
    body.updateWorldMatrix(true, false);
    const shoulder = arm.getWorldPosition(new THREE.Vector3());
    const scale = Math.max(0.1, input.pxPerWorld);
    const target = new THREE.Vector3(input.aimDxPx / scale, CAMERA_TARGET_Y - input.aimDyPx / scale, 0);
    const dx = target.x - shoulder.x;
    const dy = target.y - shoulder.y;
    const horizontal = Math.hypot(dx, dy);
    // Solve the depth so the mitten centre lands exactly on the screen target
    // whenever it is within reach; beyond reach the arm points straight at it.
    const forward = horizontal < MITTEN_REACH * 0.985
      ? Math.sqrt(MITTEN_REACH * MITTEN_REACH - horizontal * horizontal)
      : 0.02;
    const worldDir = new THREE.Vector3(dx, dy, forward);
    if (worldDir.lengthSq() < 1e-8) worldDir.set(0, -1, 0);
    worldDir.normalize();
    const hit = target.clone();
    hit.z = Math.max(0.2, shoulder.z + forward * 0.6);
    return { quat: this.cameraArmQuat(side, worldDir), worldDir, hit };
  }

  /** Leg offsets layered on top of the clean Idle/locomotion pose. */
  private poseLeg(
    index: number,
    hipX: number,
    kneeX: number,
    options: { sideZ?: number; twistY?: number; toeX?: number } = {},
  ): void {
    const leg = this.bones.legs[index];
    if (!leg) return;
    leg.thigh.rotation.x += hipX;
    leg.shin.rotation.x += kneeX;
    leg.shoe.rotation.x -= hipX + kneeX;
    if (options.toeX) leg.shoe.rotation.x += options.toeX;
    if (options.sideZ) {
      leg.thigh.rotation.z += options.sideZ;
      leg.shin.rotation.z -= options.sideZ;
    }
    if (options.twistY) leg.thigh.rotation.y += options.twistY;
  }

  apply(input: ReactionPoseInput): ReactionPoseOutput {
    const dt = clamp(input.dt, 0, 0.05);
    const motion = input.motionScale;
    const bones = this.bones;
    const root = bones.root;
    const body = bones.body;
    const head = bones.head;
    const tail = bones.tail;
    const hair = bones.hair;
    const sprout = bones.sprout;
    const legs = bones.legs;
    const armLeft = this.armLeft;
    const armRight = this.armRight;
    const baseLeft = armLeft.quaternion.clone();
    const baseRight = armRight.quaternion.clone();
    // Hair and shoe scales are only written by the carry splat / shoe throw;
    // restore them every frame before the active reaction hides what it needs.
    if (hair) hair.scale.copy(this.hairRestScale);
    for (let i = 0; i < legs.length; i += 1) {
      const restScale = this.shoeRestScales[i];
      if (restScale) legs[i].shoe.scale.copy(restScale);
    }

    let targetLeft: THREE.Quaternion | null = null;
    let targetRight: THREE.Quaternion | null = null;
    let weightLeft = 0;
    let weightRight = 0;
    let impact: ReactionImpact | null = null;
    let expressionOverride: string | null = null;
    let carryFx: CarryEffectState | null = null;
    let carryGlove: CarryGloveState | null = null;
    let shoeProps: ShoePropState[] = [];
    let shadowLift = 0;
    let pullSweat = 0;

    const kind = input.kind;
    const p = clamp(input.progress, 0, 1);
    const elapsed = input.elapsedMs / 1000;
    const seconds = input.durationMs / 1000;
    this.dizzySit = 0;

    // Detect a fresh reaction that reuses the same kind (rapid repeated input).
    if (kind !== this.lastKind) {
      if (kind === "swipeUp" || kind === "swipeDown") {
        this.swipePower = Math.max(1, input.tier || 1);
      }
      if (kind === "dizzy") {
        // Roll once per spell so the whole dizzy animation uses one face.
        this.dizzyFace = pickDizzyFace();
      }
      // Any reaction change away from the collar carry ends its state (the
      // release tail has already finished by the time the reaction clears).
      if (kind !== "carry") this.resetCarry();
      if (kind !== "grab" && kind !== null) this.resetPull();
      this.lastKind = kind;
      this.lastElapsed = input.elapsedMs;
    } else if (input.elapsedMs + 35 < this.lastElapsed) {
      if (kind === "swipeUp" || kind === "swipeDown") {
        this.swipePower = Math.max(1, input.tier || 1);
      }
      if (kind === "dizzy") {
        this.dizzyFace = pickDizzyFace();
      }
      if (kind === "grab") this.resetPull();
      if (kind === "carry" || !input.drag) {
        this.resetCarry();
      }
    }
    this.lastElapsed = input.elapsedMs;

    // The white-glove collar carry is its own reaction; the input's drag flag
    // keeps its held/release timeline alive through the recovery tail.
    const dragActive = kind === "carry" && input.drag;
    const held = dragActive && input.held;

    // Ease the carry in (and keep it through the release timeline) so a click
    // that turns into a drag flows into the pick-up without a snap.
    const inCarry = held || (dragActive && this.releaseAge >= 0);
    this.carryBlend = damp(this.carryBlend, inCarry ? 1 : 0, inCarry ? 18 : 10, dt);
    if (this.carryBlend < 0.002) this.carryBlend = 0;

    if (held && !this.prevHeld) {
      this.heldAge = 0;
      this.releaseAge = -1;
      this.handVel = 0;
      this.swingVelocity = 0;
    }
    if (this.prevHeld && !held) {
      // Let go: freeze the current lift, swing and glove pinch point as the
      // drop's starting point, while the glove opens and retracts on its own.
      this.releaseAge = 0;
      this.releaseLift = this.lift;
      this.releaseSwing = this.swingAngle;
      this.handVel = 0;
      this.releaseGlove.copy(this.gloveAnchor);
    }
    this.prevHeld = held;
    if (held) {
      this.heldAge += dt;
    } else if (this.releaseAge >= 0 && dragActive) {
      this.releaseAge += dt;
    } else if (!dragActive) {
      this.releaseAge = -1;
    }

    if (held) {
      // The glove pinches her hair top first, then hoists her off the floor
      // with a quick ease-out and a little settle bounce while the pendulum
      // follows the hand's sideways speed plus a calm idle sway.
      const hoistT = clamp((this.heldAge - CARRY_HOIST_DELAY) / CARRY_HOIST_TIME, 0, 1);
      const hoistEase = 1 - Math.pow(1 - hoistT, 3);
      const settleBounce = 0.03 * Math.sin(Math.PI * smoothstep(0.55, 1, hoistT));
      this.lift = CARRY_LIFT_M * (hoistEase + settleBounce);
      this.suspended = smoothstep(CARRY_HOIST_DELAY * 0.45, CARRY_HOIST_DELAY + 0.15, this.heldAge);

      const heightPx = Math.max(1, input.pxPerWorld * CHARACTER_WORLD_HEIGHT);
      const handTarget = clamp(input.dragVelX / heightPx, -4, 4);
      this.handVel += (handTarget - this.handVel) * (1 - Math.exp(-dt / CARRY_HAND_TAU));
      const idleFade = smoothstep(0.16, 0.6, this.heldAge);
      const idleSway = CARRY_IDLE_SWAY * idleFade * Math.sin(this.heldAge * 2.5);
      const angleTarget = clamp(this.handVel * CARRY_DANGLE_PER_SPEED, -CARRY_MAX_ANGLE, CARRY_MAX_ANGLE) + idleSway;
      this.swingVelocity +=
        (CARRY_STIFFNESS * (angleTarget - this.swingAngle) - CARRY_DAMPING_HELD * this.swingVelocity) * dt;
      this.swingAngle += this.swingVelocity * dt;
      this.swingAngle = clamp(this.swingAngle, -CARRY_MAX_ANGLE * 1.35, CARRY_MAX_ANGLE * 1.35);
    } else if (dragActive && this.releaseAge >= 0) {
      this.lift = 0;
      this.suspended = 0;
    } else {
      this.suspended = 0;
      this.lift = 0;
      this.swingAngle = 0;
      this.swingVelocity = 0;
    }
    if (this.suspended < 0.001) this.suspended = 0;
    if (this.lift < 0.0005 || !held) this.lift = 0;
    if (kind === "swipeUp" || kind === "swipeDown") {
      this.swipePower = damp(this.swipePower, Math.max(1, input.tier), 14, dt);
    }

    if (kind) {
      if (kind === "slapLeft" || kind === "slapRight") {
        const side: ArmSide = input.hand === "right" ? "right" : "left";
        const other: ArmSide = side === "left" ? "right" : "left";
        const armSign = side === "left" ? 1 : -1;
        // The simulation stands her on the click's side and turns her toward
        // it, so the target normally lies on the acting arm's side. Right click
        // is a backhand sweep; left click keeps the overhead swat.
        const backhand = kind === "slapRight";
        const sideSign = Math.abs(input.aimDxPx) > 0.5 ? (input.aimDxPx > 0 ? 1 : -1) : armSign;
        const aim = this.aimArm(side, input);
        if (!input.drag) {
          impact = {
            x: aim.hit.x,
            y: aim.hit.y,
            z: aim.hit.z,
            kind: "slap",
            age: p >= HIT_P ? (p - HIT_P) * seconds : -1,
          };
        }

        {
          // During a click-to-drag handoff the slap's body pose fades out as
          // the carry takes over instead of snapping away on the first frame.
          const hitBlend = input.drag ? Math.max(0, 1 - this.carryBlend) : 1;
          const hitMotion = motion * hitBlend;
          const windup = smoothstep(0.03, 0.2, p) * (1 - smoothstep(0.2, backhand ? 0.34 : 0.32, p));
          const strike = smoothstep(backhand ? 0.28 : 0.26, HIT_P, p) * (1 - smoothstep(backhand ? 0.58 : 0.53, backhand ? 0.82 : 0.78, p));
          const hop = bell(p, backhand ? 0.22 : 0.19, backhand ? 0.5 : 0.5);
          const crouch = smoothstep(0.03, 0.15, p) * (1 - smoothstep(0.15, 0.26, p));
          const land = smoothstep(0.45, 0.52, p) * (1 - smoothstep(0.52, 0.7, p));
          const actionEnv = smoothstep(0.03, 0.12, p) * (1 - smoothstep(0.86, 0.995, p));
          const pop = p >= HIT_P ? Math.exp(-(p - HIT_P) * seconds * 11) * Math.sin((p - HIT_P) * seconds * 34) : 0;

          root.position.y += nm(hop * (backhand ? 0.085 : 0.115) - crouch * 0.05 - land * 0.04) * hitMotion;
          if (backhand) {
            // Coil the torso across her body, then unwind it through the point
            // as the arm sweeps out wide with the back of the mitten leading.
            root.rotation.x += (0.03 * windup + 0.07 * strike) * hitMotion;
            root.rotation.y += sideSign * (-0.07 * windup + 0.11 * strike) * hitMotion;
            root.rotation.z += sideSign * (0.025 * windup - 0.04 * strike) * hitMotion;
            body.rotation.x += (0.03 * windup + 0.08 * strike) * hitMotion;
            body.rotation.y += sideSign * (-0.24 * windup + 0.34 * strike) * hitMotion;
            body.rotation.z += sideSign * (0.03 * windup - 0.05 * strike) * hitMotion;
            head.rotation.x += (0.03 * windup - 0.05 * strike + 0.03 * pop) * actionEnv * hitMotion;
            head.rotation.y += sideSign * (0.14 * windup - 0.16 * strike) * actionEnv * hitMotion;
            head.rotation.z += sideSign * (-0.03 * windup + 0.05 * strike) * actionEnv * hitMotion;
            tail.rotation.y += sideSign * (0.36 * windup - 0.6 * strike) * hitMotion;
            tail.rotation.x += (0.04 * windup + 0.16 * strike + 0.08 * pop) * hitMotion;
          } else {
            // Bow toward the target and twist the acting shoulder forward on the swat.
            root.rotation.x += (-0.06 * windup + 0.15 * strike) * hitMotion;
            root.rotation.y += sideSign * (-0.1 * windup + 0.12 * strike) * hitMotion;
            root.rotation.z += sideSign * (0.045 * windup - 0.06 * strike) * hitMotion;
            body.rotation.x += (-0.08 * windup + 0.14 * strike) * hitMotion;
            body.rotation.y += sideSign * (-0.14 * windup + 0.2 * strike) * hitMotion;
            body.rotation.z += sideSign * (0.05 * windup - 0.07 * strike) * hitMotion;
            head.rotation.x += (0.04 * windup - 0.1 * strike + 0.03 * pop) * actionEnv * hitMotion;
            head.rotation.y += sideSign * (-0.05 * windup + 0.09 * strike) * actionEnv * hitMotion;
            head.rotation.z += sideSign * (0.03 * windup - 0.06 * strike) * actionEnv * hitMotion;
            tail.rotation.y += sideSign * (-0.28 * windup + 0.5 * strike) * hitMotion;
            tail.rotation.x += (-0.05 * windup + 0.2 * strike + 0.08 * pop) * hitMotion;
          }
          if (hair) {
            hair.rotation.z += sideSign * ((backhand ? 0.03 : 0.035) * windup + (backhand ? -0.06 : -0.055) * strike) * hitMotion;
            hair.rotation.x += (-0.02 * windup - 0.05 * strike) * hitMotion;
          }
          if (sprout) sprout.rotation.z += sideSign * ((backhand ? 0.09 : 0.1) * windup - 0.16 * strike) * hitMotion;
          for (let i = 0; i < legs.length; i += 1) {
            const legSide = i === 0 ? 1 : -1;
            // The leg on the target side bends a touch more, like a small step.
            const lead = (i === 0 ? 1 : -1) === sideSign ? 1 : 0;
            const bend = (crouch * (0.3 + 0.1 * lead) + hop * 0.3 + land * 0.24) * hitMotion;
            this.poseLeg(i, -bend * 0.45, bend, { sideZ: -legSide * hop * 0.05 * hitMotion });
          }
        }

        const restQuat = this.armRestQuats[side];
        // Wind up low on the acting side, whip up to the click point, follow
        // through past it, then relax back to her side.
        const windupQuat = backhand
          ? this.camArmQuat(side, -sideSign * 0.86, -0.1, 0.5)
          : this.camArmQuat(side, sideSign * 0.52, -0.5, 0.7);
        const impactQuat = aim.quat;
        const followDir = backhand
          ? aim.worldDir.clone().multiplyScalar(0.35).add(new THREE.Vector3(sideSign * 0.86, 0.08, 0.08)).normalize()
          : aim.worldDir.clone().multiplyScalar(0.5).add(new THREE.Vector3(sideSign * 0.5, 0.32, 0.1)).normalize();
        const followQuat = this.cameraArmQuat(side, followDir);
        const windupEnd = backhand ? 0.26 : 0.24;
        const strikeStart = backhand ? 0.28 : 0.26;
        const strikeEnd = HIT_P;
        const followEnd = backhand ? 0.6 : 0.57;
        const returnEnd = 0.93;
        let armQuat: THREE.Quaternion;
        if (p < strikeStart) {
          armQuat = restQuat.clone().slerp(windupQuat, smoothstep(0.04, windupEnd, p));
        } else if (p < strikeEnd) {
          armQuat = windupQuat.clone().slerp(impactQuat, smoothstep(strikeStart, strikeEnd, p));
        } else if (p < followEnd) {
          armQuat = impactQuat.clone().slerp(followQuat, smoothstep(strikeEnd, followEnd, p));
        } else {
          armQuat = followQuat.clone().slerp(restQuat, smoothstep(followEnd + 0.01, returnEnd, p));
        }
        const actionWeight = smoothstep(0.035, 0.1, p) * (1 - smoothstep(0.9, 0.995, p));
        if (side === "left") {
          targetLeft = armQuat;
          weightLeft = actionWeight;
        } else {
          targetRight = armQuat;
          weightRight = actionWeight;
        }

        // The free arm swings back as a counterweight.
        const brace = smoothstep(0.05, 0.2, p) * (1 - smoothstep(0.58, 0.9, p));
        const braceQuat = this.liftArmQuat(other, 0.34 * brace, 0.1);
        if (other === "left") {
          targetLeft = braceQuat;
          weightLeft = brace * 0.7;
        } else {
          targetRight = braceQuat;
          weightRight = brace * 0.7;
        }
      } else if (kind === "catch") {
        const sideSign = input.aimDxPx >= 0 ? 1 : -1;
        const aimLeft = this.aimArm("left", input);
        const aimRight = this.aimArm("right", input);
        if (!input.drag) {
          impact = {
            x: aimLeft.hit.x,
            y: aimLeft.hit.y,
            z: aimLeft.hit.z,
            kind: "catch",
            age: p >= HIT_P ? (p - HIT_P) * seconds : -1,
          };
        }
        {
          const hitBlend = input.drag ? Math.max(0, 1 - this.carryBlend) : 1;
          const hitMotion = motion * hitBlend;
          const windup = smoothstep(0.04, 0.21, p) * (1 - smoothstep(0.22, 0.34, p));
          const strike = smoothstep(0.27, HIT_P, p) * (1 - smoothstep(0.56, 0.8, p));
          const hop = bell(p, 0.2, 0.51);
          const crouch = smoothstep(0.04, 0.16, p) * (1 - smoothstep(0.16, 0.27, p));
          const land = smoothstep(0.46, 0.53, p) * (1 - smoothstep(0.53, 0.72, p));
          const actionEnv = smoothstep(0.03, 0.12, p) * (1 - smoothstep(0.86, 0.995, p));
          const pop = p >= HIT_P ? Math.exp(-(p - HIT_P) * seconds * 11) * Math.sin((p - HIT_P) * seconds * 34) : 0;

          root.position.y += nm(hop * 0.12 - crouch * 0.05 - land * 0.04) * hitMotion;
          root.rotation.x += (-0.05 * windup + 0.14 * strike) * hitMotion;
          root.rotation.z += sideSign * (-0.025 * windup + 0.035 * strike) * hitMotion;
          body.rotation.x += (-0.07 * windup + 0.13 * strike) * hitMotion;
          body.rotation.z += sideSign * (0.03 * windup - 0.04 * strike) * hitMotion;
          head.rotation.x += (0.05 * windup - 0.09 * strike + 0.03 * pop) * actionEnv * hitMotion;
          head.rotation.z += sideSign * (0.03 * windup - 0.05 * strike) * actionEnv * hitMotion;
          tail.rotation.y += sideSign * 0.24 * (windup - 1.4 * strike) * hitMotion;
          tail.rotation.x += (0.05 * windup + 0.18 * strike + 0.07 * pop) * hitMotion;
          if (hair) {
            hair.rotation.x += (-0.02 * windup - 0.05 * strike) * hitMotion;
            hair.rotation.z += sideSign * (0.025 * windup - 0.04 * strike) * hitMotion;
          }
          if (sprout) sprout.rotation.z += sideSign * (0.1 * windup - 0.15 * strike) * hitMotion;
          for (let i = 0; i < legs.length; i += 1) {
            const legSide = i === 0 ? 1 : -1;
            const bend = (crouch * 0.3 + hop * 0.3 + land * 0.24) * hitMotion;
            this.poseLeg(i, -bend * 0.45, bend, { sideZ: -legSide * hop * 0.05 * hitMotion });
          }
        }

        const restLeft = this.armRestQuats.left;
        const restRight = this.armRestQuats.right;
        // Both hands spread out to their own sides, scoop down to the click
        // point in front of her apron, close around it, then release.
        const readyLeft = this.camArmQuat("left", 0.9, -0.32, 0.3);
        const readyRight = this.camArmQuat("right", -0.9, -0.32, 0.3);
        const caughtLeft = aimLeft.quat;
        const caughtRight = aimRight.quat;
        const readyEnd = 0.25;
        const strikeStart = 0.27;
        const strikeEnd = HIT_P;
        const releaseStart = 0.62;
        const releaseEnd = 0.94;
        let qLeft: THREE.Quaternion;
        let qRight: THREE.Quaternion;
        if (p < strikeStart) {
          const t = smoothstep(0.04, readyEnd, p);
          qLeft = restLeft.clone().slerp(readyLeft, t);
          qRight = restRight.clone().slerp(readyRight, t);
        } else if (p < strikeEnd) {
          const t = smoothstep(strikeStart, strikeEnd, p);
          qLeft = readyLeft.clone().slerp(caughtLeft, t);
          qRight = readyRight.clone().slerp(caughtRight, t);
        } else if (p < releaseStart) {
          qLeft = caughtLeft.clone();
          qRight = caughtRight.clone();
        } else {
          const t = smoothstep(releaseStart, releaseEnd, p);
          qLeft = caughtLeft.clone().slerp(restLeft, t);
          qRight = caughtRight.clone().slerp(restRight, t);
        }
        const actionWeight = smoothstep(0.035, 0.1, p) * (1 - smoothstep(0.9, 0.995, p));
        targetLeft = qLeft;
        weightLeft = actionWeight;
        targetRight = qRight;
        weightRight = actionWeight;
      } else if (kind === "swipeUp" || kind === "swipeDown") {
        const hand: ArmSide = input.hand === "right" ? "right" : "left";
        const other: ArmSide = hand === "left" ? "right" : "left";
        // Swipe with the arm on that side of the screen (her left arm is the
        // +x arm), keeping the sweep beside her head where it stays readable.
        const outX = hand === "left" ? 1 : -1;
        const dir = kind === "swipeUp" ? 1 : -1;
        const power = clamp(this.swipePower, 1, 3);
        const amp = clamp((power - 1) / 2, 0, 1);
        const hopPower = smoothstep(2.2, 2.95, power);
        const hop = bell(p, 0.15, 0.63);
        const crouch = smoothstep(0.03, 0.14, p) * (1 - smoothstep(0.14, 0.26, p));
        const land = smoothstep(0.6, 0.67, p) * (1 - smoothstep(0.69, 0.86, p));
        const sweepEnv = smoothstep(0.04, 0.14, p) * (1 - smoothstep(0.78, 0.995, p));

        root.position.y += nm(hop * 0.16 * hopPower - crouch * 0.05 * (0.35 + 0.65 * amp) - land * 0.045 * hopPower) * motion;
        root.position.x += outX * nm(0.045 * amp * bell(p, 0.1, 0.72)) * motion;
        root.rotation.x += -dir * 0.055 * amp * bell(p, 0.1, 0.66) * motion;
        root.rotation.z += outX * 0.08 * amp * bell(p, 0.1, 0.72) * motion;
        body.rotation.x += -dir * 0.06 * amp * bell(p, 0.14, 0.62) * motion;
        body.rotation.y += -outX * (0.05 + 0.09 * amp) * sweepEnv * motion;
        body.rotation.z += outX * 0.055 * amp * bell(p, 0.1, 0.7) * motion;
        head.rotation.x += (dir * 0.06 - dir * 0.13 * smoothstep(0.12, 0.55, p) + dir * 0.07 * smoothstep(0.6, 0.85, p)) * (0.5 + 0.5 * amp) * sweepEnv * motion;
        head.rotation.y += -outX * 0.07 * sweepEnv * motion;
        head.rotation.z += outX * 0.035 * amp * Math.sin(Math.PI * p) * motion;
        tail.rotation.x += -dir * 0.16 * bell(p, 0.1, 0.66) * motion;
        tail.rotation.y += outX * 0.2 * bell(p, 0.1, 0.72) * motion;
        if (hair) {
          hair.rotation.x += -dir * 0.05 * amp * bell(p, 0.1, 0.66) * motion;
          hair.rotation.z += outX * 0.035 * amp * bell(p, 0.1, 0.72) * motion;
        }
        if (sprout) sprout.rotation.z += outX * 0.09 * amp * bell(p, 0.1, 0.72) * motion;
        for (let i = 0; i < legs.length; i += 1) {
          const legSide = i === 0 ? 1 : -1;
          const air = hop * clamp(hopPower, 0, 1);
          const bend = (air * 0.32 + crouch * 0.26 * (0.35 + 0.65 * amp) + land * 0.22 * hopPower) * motion;
          this.poseLeg(i, -bend * 0.45, bend, { sideZ: -legSide * air * 0.05 * motion });
        }

        // Vertical touch-screen style swipe on the cursor's side of her body:
        // low palm → high palm for scroll up (reversed for down), swept out past
        // the edge of her hair so the sleeve and mitten stay readable.
        const lowV = new THREE.Vector3(outX * 0.82, lerp(-0.62, -0.82, amp), 0.32);
        const highV = new THREE.Vector3(outX * lerp(0.74, 0.82, amp), lerp(0.62, 0.9, amp), 0.28);
        const sweepStart = 0.13;
        const sweepEnd = 0.57;
        let s = smoothstep(sweepStart, sweepEnd, p);
        // Tier 1 is a modest flick; quick bursts sweep the whole arc and overshoot.
        const span = 0.62 + 0.38 * amp;
        const s0 = (1 - span) * 0.35;
        s = s0 + s * span;
        const overshoot = amp * 0.1 * bell(p, 0.57, 0.74);
        const anticipation = -0.1 * bell(p, 0.02, 0.16);
        let f = clamp(s + overshoot + anticipation, -0.15, 1.2);
        if (dir < 0) f = 1 - f;
        const handDir = new THREE.Vector3().lerpVectors(lowV, highV, f).normalize();
        const handQuat = this.cameraArmQuat(hand, handDir);
        const actionWeight = smoothstep(0.035, 0.11, p) * (1 - smoothstep(0.88, 0.995, p));
        if (hand === "left") {
          targetLeft = handQuat;
          weightLeft = actionWeight;
        } else {
          targetRight = handQuat;
          weightRight = actionWeight;
        }
        const braceQuat = this.camArmQuat(other, -outX * 0.5, -0.2, 0.6);
        const braceWeight = actionWeight * 0.72;
        if (other === "left") {
          targetLeft = braceQuat;
          weightLeft = braceWeight;
        } else {
          targetRight = braceQuat;
          weightRight = braceWeight;
        }
      } else if (kind === "dizzy") {
        // Circled dizzy: 1) wobble on unsteady legs with stars, 2) topple back
        // onto her bum with a plop, squash and diminishing bounces, 3) sit
        // dazed (one hand on the floor, the other by her cheek), 4) tuck her
        // feet under and push up for real (hips lift, knees straighten),
        // 5) pop upright and finish with a cute little wobble.
        const t = elapsed;
        const k = smoothstep(0.02, 0.1, t) * (1 - smoothstep(seconds - 0.18, seconds, t)) * motion;
        const wobble = smoothstep(0.0, 0.14, t) * (1 - smoothstep(0.34, 0.5, t));
        const fallRaw = clamp((t - 0.4) / (DIZZY_IMPACT_S - 0.4), 0, 1);
        const fall = Math.pow(fallRaw, 1.6);
        const imp = t - DIZZY_IMPACT_S;
        const landed = imp >= 0;
        const jolt = landed ? Math.exp(-imp * 8.5) : 0;
        // Cartoony plop: quickly decaying bum hops and squash pulses.
        const bounce = landed ? Math.abs(Math.sin(imp * 11.2)) * Math.exp(-imp * 3.0) : 0;
        const squash = landed ? Math.cos(imp * 11.2) * Math.exp(-imp * 5.6) : 0;
        // Get-up beats: tuck (2.28-2.72 s), hips lift (2.74-3.3 s) while the
        // torso is still bowed, torso straightens (2.98-3.44 s), pop hop, cute finish.
        const tuck = smoothstep(2.28, 2.72, t);
        const riseHip = smoothstep(2.74, 3.3, t);
        const rise = smoothstep(2.98, 3.44, t);
        const leanFwd = tuck * (1 - rise);
        const riseArc = Math.sin(Math.PI * rise);
        const popUp = bell(t, 3.42, 3.7);
        const popLand = smoothstep(3.64, 3.76, t) * (1 - smoothstep(3.78, 3.94, t));
        const cute = smoothstep(3.68, 3.94, t) * (1 - smoothstep(seconds - 0.24, seconds - 0.06, t));
        const onButt = fall * (1 - riseHip);
        const dazed = landed ? smoothstep(0.06, 0.42, imp) * (1 - tuck) : 0;
        const flail = bell(t, 0.42, 0.88);
        this.dizzySit = onButt;

        // Sitting dizzy groove: while dazed she rocks from side to side, rolls
        // her head in tipsy circles, wiggles her knees alternately and bobs her
        // hands to an off-kilter rhythm, so the sit never freezes.
        const sitT = t - DIZZY_IMPACT_S;
        const groove = smoothstep(0.14, 0.36, sitT) * (1 - smoothstep(1.3, 1.56, sitT));
        const grooveWave = sitT * 6.8;

        // Sink her hips down to the floor, bounce the whole rig on her bum, then
        // lift her back up along an arc as her legs straighten under her.
        root.position.y +=
          nm(
            -0.34 * onButt +
              0.05 * bounce * (1 - rise) +
              0.02 * popLand +
              0.06 * popUp +
              0.02 * wobble * Math.abs(Math.sin(t * 6.4)),
          ) * k;
        root.position.x +=
          nm(
            0.03 * wobble * Math.sin(t * 5.2) +
              0.016 * dazed * Math.sin(t * 2.2) +
              0.034 * groove * Math.sin(grooveWave),
          ) * k;
        root.position.z += nm(-0.05 * onButt + 0.05 * riseArc) * k;
        root.rotation.x +=
          (-0.08 * onButt + 0.05 * bounce * (1 - rise) + 0.2 * leanFwd + 0.06 * riseArc - 0.03 * popUp) * k;
        root.rotation.z +=
          (0.06 * wobble * Math.sin(t * 5.1) +
            0.022 * dazed * Math.sin(t * 2.3) +
            0.07 * groove * Math.sin(grooveWave) +
            0.025 * riseArc * Math.sin(t * 3.4)) *
          k;
        root.rotation.y +=
          (0.1 * wobble * Math.sin(t * 4.2) +
            0.03 * dazed * Math.sin(t * 1.7) +
            0.05 * groove * Math.sin(grooveWave * 0.5)) *
          k;

        // Torso: rocks back as she tips onto her bum, snaps with the plop,
        // slumps while dazed, bows forward over her knees to push up, then
        // settles with a slight backward overshoot at full height.
        body.rotation.x +=
          (-0.14 * onButt -
            0.08 * jolt * onButt +
            0.07 * bounce * (1 - rise) +
            0.09 * dazed +
            0.36 * leanFwd +
            0.08 * riseArc -
            0.05 * popUp) *
          k;
        body.rotation.z +=
          (0.028 * dazed * Math.sin(t * 2.8) +
            0.02 * wobble * Math.sin(t * 6.1) +
            0.034 * groove * Math.sin(grooveWave + 0.5) +
            0.022 * cute * Math.sin(t * 5.4)) *
          k;
        body.rotation.y += 0.04 * dazed * Math.sin(t * 2.0) * k;

        // Gentle squash at each bum impact; the seated skirt pools outward in x/z
        // (no vertical squash so the dress never flattens into a disc).
        const sq = squash * (1 - rise) * k;
        root.scale.x *= 1 + 0.06 * sq + 0.03 * onButt * k;
        root.scale.z *= 1 + 0.06 * sq + 0.05 * onButt * k;
        root.scale.y *= 1 - 0.08 * sq;

        head.rotation.x +=
          (0.05 * wobble * Math.sin(t * 8.6) +
            0.07 * dazed +
            0.07 * groove * Math.cos(grooveWave + 0.4) -
            0.14 * jolt * onButt +
            0.04 * bounce * (1 - rise) -
            0.24 * leanFwd -
            0.26 * riseArc -
            0.06 * popUp +
            0.04 * cute) *
          k;
        head.rotation.z +=
          (0.1 * wobble * Math.sin(t * 7.8) +
            0.08 * dazed * Math.sin(t * 3.2) +
            0.14 * groove * Math.sin(grooveWave + 0.8) +
            0.13 * cute) *
          k;
        head.rotation.y +=
          (0.1 * wobble * Math.cos(t * 6.3) +
            0.06 * dazed * Math.sin(t * 2.5) +
            0.1 * groove * Math.sin(grooveWave * 0.5 + 0.3) -
            0.05 * riseArc) *
          k;

        tail.rotation.y +=
          (0.28 * wobble * Math.sin(t * 6.0) +
            0.12 * dazed * Math.sin(t * 2.6) +
            0.26 * groove * Math.sin(grooveWave + 1.1) +
            0.3 * cute * Math.sin(t * 6.4)) *
          k;
        tail.rotation.x +=
          (0.1 * wobble * Math.sin(t * 5.3) + 0.22 * bounce * (1 - rise) + 0.1 * squash * (1 - rise) + 0.12 * popUp) * k;
        if (hair) {
          hair.rotation.z +=
            (0.05 * wobble * Math.sin(t * 7.0) + 0.07 * bounce * (1 - rise) + 0.04 * cute) * k;
          hair.rotation.x +=
            (0.03 * wobble * Math.sin(t * 6.2) + 0.12 * bounce * (1 - rise) + 0.06 * squash * (1 - rise)) * k;
        }
        if (sprout) {
          sprout.rotation.z +=
            (0.12 * wobble * Math.sin(t * 6.6) + 0.18 * bounce * (1 - rise) + 0.14 * cute * Math.sin(t * 7.2)) * k;
        }

        // Arms: windmill while wobbling, fly up as she slips, right hand plants
        // on the floor while dazed and the left comes up to her cheek; both push
        // off the floor to get up, spread for balance during the rise, then the
        // left hand returns to her cheek for a cute "phew" pose.
        const cheek = 2.02 + 0.05 * Math.sin(t * 3.1);
        const wobbleArmL = this.liftArmQuat("left", 0.82 + 0.24 * Math.sin(t * 8.0), 0.12);
        const wobbleArmR = this.liftArmQuat("right", 0.78 + 0.24 * Math.sin(t * 7.3 + 2.1), 0.12);
        const flailArmL = this.liftArmQuat("left", 1.15 + 0.25 * Math.sin(t * 21), 0.18);
        const flailArmR = this.liftArmQuat("right", 1.1 + 0.25 * Math.sin(t * 20 + 1.3), 0.18);
        const dazedArmL = this.liftArmQuat("left", cheek, 0.2);
        const dazedArmR = this.liftArmQuat("right", -0.28, 0.1);
        const pushArmL = this.camArmQuat("left", 0.42, -0.8, 0.45);
        const pushArmR = this.camArmQuat("right", -0.42, -0.8, 0.45);
        const riseArmL = this.liftArmQuat("left", 0.72 + 0.08 * Math.sin(t * 9.1), 0.1);
        const riseArmR = this.liftArmQuat("right", 0.72 + 0.08 * Math.sin(t * 8.6 + 1), 0.1);
        const cuteArmL = this.liftArmQuat("left", cheek + 0.06, 0.22);
        const cuteArmR = this.liftArmQuat("right", 0.28, 0.08);
        // Dizzy groove arms: cheek hand bounces, floor hand lifts and taps.
        const grooveArmL = this.liftArmQuat("left", cheek + 0.1 * Math.sin(grooveWave + 0.6), 0.3);
        const grooveArmR = this.liftArmQuat("right", 0.12 + 0.22 * Math.sin(grooveWave + Math.PI), 0.16);
        const armEnd = smoothstep(seconds - 0.18, seconds - 0.01, t);
        const armChain = (
          restQ: THREE.Quaternion,
          wobbleQ: THREE.Quaternion,
          flailQ: THREE.Quaternion,
          dazedQ: THREE.Quaternion,
          pushQ: THREE.Quaternion,
          riseQ: THREE.Quaternion,
          cuteQ: THREE.Quaternion,
        ): THREE.Quaternion => {
          const q = restQ.clone();
          q.slerp(wobbleQ, wobble * (1 - fall * 0.6));
          q.slerp(flailQ, flail * 0.6);
          q.slerp(dazedQ, dazed);
          q.slerp(pushQ, leanFwd);
          q.slerp(riseQ, rise);
          q.slerp(cuteQ, cute);
          q.slerp(restQ, armEnd);
          return q;
        };
        targetLeft = armChain(
          this.armRestQuats.left,
          wobbleArmL,
          flailArmL,
          dazedArmL,
          pushArmL,
          riseArmL,
          cuteArmL,
        );
        targetRight = armChain(
          this.armRestQuats.right,
          wobbleArmR,
          flailArmR,
          dazedArmR,
          pushArmR,
          riseArmR,
          cuteArmR,
        );
        if (groove > 0.001) {
          targetLeft.slerp(grooveArmL, 0.5 * groove);
          targetRight.slerp(grooveArmR, 0.62 * groove);
        }
        weightLeft = smoothstep(0.0, 0.08, t) * (1 - smoothstep(seconds - 0.2, seconds - 0.02, t));
        weightRight = weightLeft;
        // One randomly rolled dizzy face for the whole spell.
        expressionOverride = this.dizzyFace;

        // Legs blend from standing to the W-sit (thighs out to the sides, shins
        // folded under), then to feet planted under her knees for the push-up,
        // and finally straighten to standing as her hips lift off the floor.
        const sitHip = -1.3;
        const sitKnee = 0.34;
        const sitSpread = 0.36;
        const plantHip = -1.05;
        const plantKnee = 1.55;
        const plantSpread = 0.16;
        const standBend = wobble * (0.32 + 0.22 * Math.sin(t * 6.8));
        const wSit = fall * (1 - tuck);
        const wPlant = tuck * (1 - rise);
        const standW = rise;
        for (let i = 0; i < legs.length; i += 1) {
          const legSide = i === 0 ? 1 : -1;
          const kick = bounce * (1 - rise) * (i === 0 ? 1 : -0.6);
          const grooveKick = groove * Math.max(0, Math.sin(grooveWave + i * Math.PI));
          const hip =
            wSit * sitHip +
            wPlant * plantHip -
            standBend * (1 - onButt) -
            flail * 0.9 * (i === 0 ? 0.85 : 1) -
            0.12 * popLand +
            0.08 * cute;
          const knee =
            wSit * sitKnee +
            wPlant * plantKnee +
            standBend * 1.7 * (1 - onButt) +
            flail * (i === 0 ? 0.3 : 0.45) +
            kick * 0.12 +
            grooveKick * 0.18 +
            popUp * 0.32 +
            popLand * 0.25 +
            0.06 * cute +
            0.1 * standW * riseArc;
          const spread =
            wSit * sitSpread +
            wPlant * plantSpread +
            flail * 0.05 +
            grooveKick * 0.06 +
            popUp * 0.05 +
            cute * 0.08;
          this.poseLeg(i, hip, knee, {
            sideZ: legSide * spread,
            twistY: -legSide * wSit * 0.08,
            toeX: -wSit * 0.3 + popUp * 0.25 + grooveKick * 0.3 + cute * 0.12 * Math.sin(t * 12 + i * 1.4),
          });
        }
      } else if (kind === "shoeThrow") {
        // Far click: 1) a quick knee-flick pops the thrown shoe off into her
        // hand, 2) the throwing arm winds up beside her while the other arm
        // counterbalances, 3) she hops and hurls it at the far click point (it
        // hits exactly where the user clicked and drops to the floor below it),
        // 4) follow through, land and watch where it rests. Only one shoe is
        // thrown per reaction; a shoe already resting from an earlier throw is
        // handled by the prop layer and stays where it landed.
        const facing = input.aimDxPx >= 0 ? 1 : -1;
        const thrownLeg = clamp(Math.round(input.shoeLeg ?? 0), 0, 1);
        const throwSide: ArmSide = thrownLeg === 0 ? "left" : "right";
        const pop = bell(p, 0.03, 0.36);
        const windup = smoothstep(0.22, 0.34, p) * (1 - smoothstep(0.36, 0.46, p));
        const strike = smoothstep(0.33, SHOE_THROW_RELEASE_P, p) * (1 - smoothstep(0.56, 0.82, p));
        const follow = smoothstep(SHOE_THROW_RELEASE_P, 0.62, p) * (1 - smoothstep(0.8, 0.98, p));
        const hop = bell(p, 0.4, 0.7);
        const land = smoothstep(0.66, 0.73, p) * (1 - smoothstep(0.76, 0.9, p));
        const watch = smoothstep(0.46, 0.64, p) * (1 - smoothstep(0.9, 0.995, p));
        const actionEnv = smoothstep(0.02, 0.08, p) * (1 - smoothstep(0.9, 0.995, p));

        root.position.y += nm(0.085 * hop - 0.03 * pop - 0.03 * land) * motion;
        root.rotation.x += (0.05 * pop - 0.06 * windup + 0.05 * strike) * motion;
        root.rotation.y += facing * (0.03 * pop - 0.08 * windup + 0.09 * strike) * motion;
        root.rotation.z += facing * (-0.035 * pop + 0.025 * windup - 0.03 * strike) * motion;
        // Tilt back into the wind-up, then throw the shoulders and torso through
        // the far point.
        body.rotation.x += (0.05 * pop - 0.1 * windup + 0.17 * strike - 0.04 * follow) * motion;
        body.rotation.y += facing * (-0.05 * pop - 0.16 * windup + 0.2 * strike) * motion;
        body.rotation.z += facing * (0.05 * pop + 0.03 * windup - 0.05 * strike) * motion;
        head.rotation.x += (0.2 * pop - 0.05 * windup - 0.06 * watch) * actionEnv * motion;
        head.rotation.y += facing * (-0.08 * pop + 0.18 * watch) * actionEnv * motion;
        head.rotation.z += facing * 0.05 * strike * actionEnv * motion;
        tail.rotation.y += facing * (0.26 * windup - 0.42 * strike + 0.24 * watch * Math.sin(elapsed * 6.2)) * motion;
        tail.rotation.x += (0.14 * pop - 0.08 * windup + 0.22 * strike + 0.08 * hop) * motion;
        if (hair) {
          hair.rotation.z += facing * (0.03 * pop - 0.03 * windup + 0.06 * strike) * motion;
          hair.rotation.x += (-0.02 * pop - 0.02 * windup - 0.05 * strike) * motion;
        }
        if (sprout) sprout.rotation.z += facing * (-0.08 * pop - 0.1 * windup + 0.16 * strike) * motion;
        const crouch = hop * 0.2 + land * 0.22 + windup * 0.14;
        for (let i = 0; i < legs.length; i += 1) {
          const legSide = i === 0 ? 1 : -1;
          // Only the thrown shoe's leg flicks up to pop its shoe into her hand.
          const air = i === thrownLeg ? bell(p, 0.03, 0.36) : 0;
          this.poseLeg(i, -crouch * 0.5 - air * 1.15, crouch + air * 1.45, {
            sideZ: legSide * air * 0.22 - legSide * hop * 0.05 * motion,
            twistY: legSide * air * 0.16,
            toeX: air * 0.15,
          });
        }

        // Throwing arm: rest → scoop low so the palm meets the popped shoe →
        // wind up and out beside her → whip toward the far point → follow
        // through → rest. The other arm swings out to counterbalance.
        this.actor.updateWorldMatrix(true, true);
        const armSeq = (side: ArmSide): THREE.Quaternion => {
          const outSign = side === "left" ? 1 : -1;
          const restQuat = this.armRestQuats[side];
          const q = restQuat.clone();
          if (side === throwSide) {
            const aim = this.aimArm(side, input);
            const scoopQuat = this.camArmQuat(side, outSign * 0.62, -0.5, 0.5);
            const windupQuat = this.camArmQuat(side, outSign * 0.86, 0.62, 0.26);
            const followDir = aim.worldDir
              .clone()
              .multiplyScalar(0.45)
              .add(new THREE.Vector3(facing * 0.5, -0.4, 0.18))
              .normalize();
            const followQuat = this.cameraArmQuat(side, followDir);
            q.slerp(scoopQuat, smoothstep(0.07, 0.2, p));
            q.slerp(windupQuat, smoothstep(0.22, 0.35, p));
            q.slerp(aim.quat, smoothstep(0.36, SHOE_THROW_RELEASE_P, p));
            q.slerp(followQuat, smoothstep(SHOE_THROW_RELEASE_P, 0.62, p));
            q.slerp(restQuat, smoothstep(0.66, 0.95, p));
          } else {
            const balanceQuat = this.camArmQuat(side, outSign * 0.82, 0.22, 0.28);
            q.slerp(balanceQuat, smoothstep(0.08, 0.25, p));
            q.slerp(restQuat, smoothstep(0.64, 0.92, p));
          }
          return q;
        };
        targetLeft = armSeq("left");
        targetRight = armSeq("right");
        const actionWeight = smoothstep(0.02, 0.06, p) * (1 - smoothstep(0.93, 0.995, p));
        weightLeft = actionWeight;
        weightRight = actionWeight;
      } else if (kind === "shoePickup") {
        // Back at a fallen shoe: 1) bend right down and scoop the active shoe
        // into the matching hand, 2) straighten up showing it, 3) lift that
        // foot and slip the shoe back on, 4) both feet down with a happy hop
        // and toe wiggle. Any other shoe still out keeps resting off to the side.
        const shoeInfo = this.resolveShoeInputs(input);
        const activeLeg = clamp(Math.round(input.shoeLeg ?? 0), 0, 1);
        const activeSide: ArmSide = activeLeg === 0 ? "left" : "right";
        const scale = Math.max(0.1, input.pxPerWorld);
        const activeInfo = shoeInfo[activeLeg];
        const restDxPx = activeInfo?.dxPx ?? input.aimDxPx;
        const restDyPx = activeInfo?.dyPx ?? input.aimDyPx;
        const floorY = CAMERA_TARGET_Y - restDyPx / scale;
        const descent = smoothstep(0.02, 0.15, p) * (1 - smoothstep(0.26, 0.44, p));
        const lift = bell(p, 0.32, 0.72);
        const put = smoothstep(0.34, SHOE_PICKUP_PUT_ON_P, p) * (1 - smoothstep(0.64, 0.76, p));
        const tada = smoothstep(0.74, 0.84, p) * (1 - smoothstep(0.95, 0.995, p));
        const tadaHop = bell(p, 0.78, 0.95);
        const actionEnv = smoothstep(0.02, 0.08, p) * (1 - smoothstep(0.92, 0.995, p));
        const leanSign = activeLeg === 0 ? 1 : -1;

        root.position.y += nm(-0.08 * descent - 0.05 * put + 0.085 * tadaHop) * motion;
        // The whole-root lean does the bowing so the dress, skirt and legs stay
        // rigid together; the waist only adds a tiny bend, because the dress is
        // bound to Body and a deep waist bend tipped the skirt up and let her
        // legs poke through the cloth.
        root.rotation.x += (0.5 * descent + 0.34 * put - 0.03 * tada) * motion;
        root.rotation.z +=
          (-leanSign * 0.11 * descent - 0.05 * tada * Math.sin(elapsed * 15)) * motion;
        body.rotation.x += (0.16 * descent + 0.13 * put + 0.06 * tada) * motion;
        body.rotation.y += (0.05 * descent * Math.sin(elapsed * 2.2) + 0.08 * leanSign * put) * motion;
        body.rotation.z += 0.05 * tada * Math.sin(elapsed * 15) * motion;
        head.rotation.x +=
          (-0.28 * descent - 0.2 * put - 0.06 * tada + 0.03 * tada * Math.sin(elapsed * 12)) * actionEnv * motion;
        head.rotation.y += (0.1 * descent * Math.sin(elapsed * 2.4) + 0.06 * tada * Math.sin(elapsed * 9)) * actionEnv * motion;
        head.rotation.z += (0.05 * leanSign * put + 0.08 * tada * Math.sin(elapsed * 10)) * actionEnv * motion;
        tail.rotation.y +=
          (0.24 * descent + 0.2 * put * Math.sin(elapsed * 7) + 0.42 * tada * Math.sin(elapsed * 11)) * motion;
        tail.rotation.x += (0.3 * descent - 0.06 * put + 0.1 * tada + 0.14 * tadaHop) * motion;
        if (hair) {
          hair.rotation.z += (0.03 * descent + 0.02 * put - 0.05 * tada * Math.sin(elapsed * 11)) * motion;
          hair.rotation.x += (0.04 * descent + 0.06 * put - 0.03 * tadaHop) * motion;
        }
        if (sprout) sprout.rotation.z += (0.1 * descent - 0.08 * put + 0.16 * tada * Math.sin(elapsed * 13)) * motion;
        for (let i = 0; i < legs.length; i += 1) {
          const legSide = i === 0 ? 1 : -1;
          const active = i === activeLeg;
          const air = active ? lift : 0;
          // Small squat under the skirt; the active leg stays planted (only a
          // tiny heel lift) so it never swings up through the dress cloth.
          const bend = descent * 0.5 + (active ? put * 0.4 : 0);
          const worn = active && p > SHOE_PICKUP_PUT_ON_P
            ? smoothstep(SHOE_PICKUP_PUT_ON_P, SHOE_PICKUP_PUT_ON_P + 0.05, p)
            : 0;
          this.poseLeg(i, -bend * 0.62 - air * 0.16, bend * 1.15 + air * 0.3 + tadaHop * 0.3, {
            sideZ: legSide * (0.08 * descent + air * 0.06 + put * 0.05) - legSide * tadaHop * 0.05 * motion,
            twistY: legSide * air * 0.05,
            toeX: air * 0.18 + worn * (0.16 + 0.14 * tada * Math.sin(elapsed * 14 + i * 2)),
          });
        }

        // Active arm: reach down to the shoe → hold it up → bring it to the
        // planted foot → release → happy raised hand → rest. The other arm
        // braces during the dip, comes up, then joins the happy hop.
        this.actor.updateWorldMatrix(true, true);
        const armSeq = (side: ArmSide): THREE.Quaternion => {
          const outSign = side === "left" ? 1 : -1;
          const restQuat = this.armRestQuats[side];
          const q = restQuat.clone();
          if (side === activeSide) {
            const restSpot = activeInfo?.worldRest
              ? new THREE.Vector3(activeInfo.worldRest.x, activeInfo.worldRest.y, activeInfo.worldRest.z)
              : new THREE.Vector3(restDxPx / scale, floorY + SHOE_REST_Y, SHOE_REST_Z);
            const footWorld = this.shoeCenterWorld(activeLeg);
            const reachQuat = this.armQuatTowardWorld(side, restSpot.clone().add(new THREE.Vector3(0, 0.06, 0.06)));
            const showQuat = this.camArmQuat(side, outSign * 0.78, -0.2, 0.55);
            const footQuat = this.armQuatTowardWorld(side, footWorld.clone().add(new THREE.Vector3(0, 0.03, 0.04)));
            const tadaQuat = this.liftArmQuat(side, 0.55 + 0.15 * Math.sin(elapsed * 14), 0.15);
            q.slerp(reachQuat, smoothstep(0.02, 0.14, p));
            q.slerp(showQuat, smoothstep(0.25, 0.36, p));
            q.slerp(footQuat, smoothstep(0.4, SHOE_PICKUP_PUT_ON_P - 0.01, p));
            q.slerp(showQuat, smoothstep(SHOE_PICKUP_PUT_ON_P + 0.03, SHOE_PICKUP_PUT_ON_P + 0.11, p));
            q.slerp(tadaQuat, smoothstep(0.74, 0.84, p));
            q.slerp(restQuat, smoothstep(0.92, 0.995, p));
          } else {
            const braceQuat = this.camArmQuat(side, outSign * 0.46, -0.62, 0.42);
            const tadaQuat = this.liftArmQuat(side, 0.6 + 0.15 * Math.sin(elapsed * 14 + 1.3), 0.15);
            q.slerp(braceQuat, smoothstep(0.03, 0.15, p));
            q.slerp(restQuat, smoothstep(0.48, 0.64, p));
            q.slerp(tadaQuat, smoothstep(0.74, 0.84, p));
            q.slerp(restQuat, smoothstep(0.92, 0.995, p));
          }
          return q;
        };
        targetLeft = armSeq("left");
        targetRight = armSeq("right");
        const armWeight = smoothstep(0.015, 0.06, p) * (1 - smoothstep(0.93, 0.995, p));
        weightLeft = armWeight;
        weightRight = armWeight;
        expressionOverride = p < 0.36 ? "pout" : "happy";
      } else if (kind === "steal") {
        // Mischievous cursor heist: she skips up to the resting pointer, hugs it
        // with both mittens at chest height and carries it off to its random
        // drop spot, then lets go with a smug little hop and a pat of her hands.
        const armEnv =
          smoothstep(0.015, 0.095, p) *
          (1 - smoothstep(STEAL_MOVE_END_P, STEAL_RELEASE_P + 0.06, p)) *
          motion;
        const bodyEnv =
          smoothstep(0.015, 0.1, p) * (1 - smoothstep(0.9, 0.995, p)) * motion;
        const t = elapsed;
        const scale = Math.max(0.1, input.pxPerWorld);
        const reach = clamp(input.aimDxPx / Math.max(1, scale * 0.75), -1, 1);
        const sneak =
          smoothstep(0.01, 0.1, p) * (1 - smoothstep(STEAL_GRAB_P, 0.25, p));
        const carrying =
          smoothstep(STEAL_GRAB_P, 0.23, p) *
          (1 - smoothstep(STEAL_MOVE_END_P - 0.02, STEAL_RELEASE_P, p));
        const release = smoothstep(STEAL_MOVE_END_P, STEAL_RELEASE_P, p);
        const skip = Math.sin(t * 6.9);
        const sway = Math.sin(t * 4.3);
        const happyHop = bell(p, 0.8, 0.925);

        body.rotation.x +=
          (0.07 * sneak +
            0.032 * carrying -
            0.015 * release +
            0.02 * skip * carrying) *
          bodyEnv;
        body.rotation.y += reach * 0.06 * carrying * bodyEnv;
        body.rotation.z += (reach * 0.03 + 0.05 * sway * carrying) * bodyEnv;
        head.rotation.x +=
          (0.05 * sneak + (0.03 + 0.025 * skip) * carrying - 0.03 * release) * bodyEnv;
        head.rotation.y += reach * 0.2 * carrying * bodyEnv;
        head.rotation.z +=
          (-reach * 0.13 + 0.035 * Math.sin(t * 5.6)) * carrying * bodyEnv;
        tail.rotation.y +=
          (0.35 * carrying +
            0.5 * Math.sin(t * 7.8) +
            0.35 * release * Math.sin(t * 11.5)) *
          bodyEnv;
        tail.rotation.x +=
          (0.1 + 0.08 * Math.sin(t * 6.1) + 0.14 * happyHop) * bodyEnv;
        if (hair) {
          hair.rotation.z +=
            (reach * 0.04 + 0.035 * Math.sin(t * 5.3 + 0.3)) * bodyEnv;
          hair.rotation.x += 0.03 * Math.sin(t * 6.7) * bodyEnv;
        }
        if (sprout) {
          sprout.rotation.z += (reach * 0.12 + 0.18 * Math.sin(t * 7.4)) * bodyEnv;
        }
        root.position.y += nm(0.055 * happyHop) * motion;
        if (happyHop > 0.001) {
          for (let i = 0; i < legs.length; i += 1) {
            const legSide = i === 0 ? 1 : -1;
            this.poseLeg(i, -0.16 * happyHop, 0.3 * happyHop, {
              sideZ: legSide * 0.05 * happyHop,
              toeX: 0.12 * happyHop,
            });
          }
        }

        // Both mittens hug the pointer, one slightly above and one below it, and
        // bounce with her skipping steps. After dropping it they pop up for a
        // quick smug pat-and-dust-off while she hops.
        this.actor.updateWorldMatrix(true, true);
        const spread = Math.max(4, scale * 0.085);
        const wobble = 1.2 * Math.sin(t * 8.4);
        const leftHold = this.aimArm("left", {
          ...input,
          aimDxPx: input.aimDxPx + spread,
          aimDyPx: input.aimDyPx + spread * 0.5 + wobble,
        }).quat;
        const rightHold = this.aimArm("right", {
          ...input,
          aimDxPx: input.aimDxPx - spread,
          aimDyPx: input.aimDyPx - spread * 0.5 + wobble,
        }).quat;
        const patBeat = Math.sin(t * 12.0);
        const leftPat = this.liftArmQuat("left", 0.46 + 0.08 * patBeat, 0.24);
        const rightPat = this.liftArmQuat("right", 0.38 - 0.08 * patBeat, 0.22);
        const patWeight =
          smoothstep(STEAL_RELEASE_P, STEAL_RELEASE_P + 0.055, p) *
          (1 - smoothstep(0.95, 0.995, p));
        targetLeft = leftHold.clone().slerp(leftPat, patWeight);
        targetRight = rightHold.clone().slerp(rightPat, patWeight);
        weightLeft = armEnv;
        weightRight = armEnv;
        expressionOverride = "smirk";
      } else if (kind === "whistle") {
        // Caught in the act: hands tucked behind her back, shoulders up, head
        // turned away to the side and a little innocent sway on the tune. A tiny
        // bob keeps the pose alive while floating notes and a sweat drop pop in.
        const env =
          smoothstep(0.03, 0.12, p) * (1 - smoothstep(0.88, 0.995, p)) * motion;
        const t = elapsed;
        const sway = Math.sin(t * 3.3);
        const bob = Math.sin(t * 10.5);
        const breathe = Math.sin(t * 5.2);
        targetLeft = this.liftArmQuat("left", -0.32 + 0.02 * bob, -0.1);
        targetRight = this.liftArmQuat("right", -0.32 + 0.02 * bob, -0.1);
        weightLeft = env;
        weightRight = env;
        body.rotation.x += (-0.015 + 0.014 * bob + 0.008 * breathe) * env;
        body.rotation.y += 0.1 * Math.sin(t * 1.7) * env;
        body.rotation.z += 0.032 * sway * env;
        head.rotation.x += (-0.04 + 0.025 * bob) * env;
        head.rotation.y += (-0.24 + 0.055 * Math.sin(t * 2.2)) * env;
        head.rotation.z += (0.09 + 0.04 * sway) * env;
        tail.rotation.y += (0.32 * Math.sin(t * 5.2) + 0.15) * env;
        tail.rotation.x += (0.12 + 0.05 * Math.sin(t * 4.6)) * env;
        if (hair) {
          hair.rotation.z += (0.035 * sway + 0.02 * Math.sin(t * 6.1)) * env;
          hair.rotation.x += 0.025 * breathe * env;
        }
        if (sprout) sprout.rotation.z += (0.14 * Math.sin(t * 6.4) + 0.08) * env;
        root.position.y += nm(0.012 * (0.5 + 0.5 * bob)) * env;
        expressionOverride = "whistle";
      }
    }

    // Hand-pinch carry (DeepSeek-chan drag chain): a little white hand reaches down
    // and pinches the top of her head between two fingers, hoists her off her feet
    // so she dangles and sways from the pinch point, then lets go and retracts; she
    // tumbles through the air, splats flat on the floor with spread hair and
    // stars, and pushes herself back up to her feet.
    if (dragActive && (this.carryBlend > 0.001 || held || this.releaseAge >= 0)) {
      const w = clamp(this.carryBlend, 0, 1);
      const handWeight = w * motion;
      const holding = held;
      const age = this.heldAge;
      const releasing = !holding && this.releaseAge >= 0;
      // Letting go right after the pinch only drops her from a few centimetres,
      // so shorten that fall and skip most of the dazed spell: a quick put-down
      // instead of a full-height tumble. Once she is hoisted clear of the floor
      // the complete fall, splat, dazed and stand-up timeline plays.
      const releaseRatio = clamp(this.releaseLift / Math.max(0.05, CARRY_LIFT_M), 0, 1);
      const fallTime = CARRY_FALL_TIME * (0.32 + 0.68 * releaseRatio);
      const dazedTime = CARRY_DAZED_TIME * smoothstep(0.18, 0.8, releaseRatio);
      const fallU = releasing ? clamp(this.releaseAge / fallTime, 0, 1) : 0;
      const impactAge = releasing ? this.releaseAge - fallTime : -1;
      const landed = impactAge >= 0;
      const standT = landed ? clamp((impactAge - dazedTime) / CARRY_STAND_TIME, 0, 1) : 0;
      const standU = smoothstep(0, 1, standT);
      const hangFade = holding ? 1 : 1 - smoothstep(0, 0.2, fallU);
      const spreadW = releasing ? smoothstep(0.02, 0.28, fallU) * (1 - standU) : 0;
      const splatW = releasing ? smoothstep(0.56, 1, fallU) * (1 - standU) : 0;
      const startle = holding ? Math.exp(-age * 9) : 0;
      const settle = holding ? smoothstep(0.08, 0.42, age) : 1;
      const swingBase = holding ? this.swingAngle : this.releaseSwing * (1 - smoothstep(0.04, 0.42, fallU));
      const anglePose = swingBase * motion;

      // Landing bounce/squash envelope: starts at 1 on impact and decays
      // through a couple of diminishing rebounds while she lies dazed.
      const bounceDecay = landed ? Math.exp(-impactAge * 4.2) : 0;
      const bounceHop = landed ? Math.abs(Math.sin(impactAge * 10.4)) * bounceDecay * (1 - standU) : 0;
      const bounceSquash = landed ? Math.cos(impactAge * 10.4) * bounceDecay * (1 - standU) : 0;

      // 1) Body, head, cloth and legs: limp dangling, spread-eagle tumble, and
      //    the flattened splat with hair flared out.
      const hangPose = (holding ? this.suspended : hangFade) * handWeight;
      if (hangPose > 0.001) {
        const flinch = startle * (1 - settle);
        body.rotation.x += (0.06 + 0.028 * Math.sin(elapsed * 2.4) + 0.05 * flinch) * hangPose;
        body.rotation.z += (-anglePose * 0.22 + 0.03 * flinch * Math.sin(age * 14)) * hangPose;
        body.rotation.y += (0.03 * Math.sin(elapsed * 1.7) + 0.035 * flinch * Math.sin(age * 13)) * hangPose;
        // Her head tips up toward the glove and counter-swings to stay upright.
        head.rotation.x += (-0.16 + 0.03 * Math.sin(elapsed * 2.9) - 0.06 * flinch) * hangPose;
        head.rotation.z += (-anglePose * 0.45 - 0.035 * Math.sin(elapsed * 2.1) + 0.04 * flinch) * hangPose;
        head.rotation.y += (0.05 * Math.sin(elapsed * 1.6) + 0.03 * flinch * Math.sin(age * 12)) * hangPose;
        tail.rotation.x += (0.1 + 0.03 * Math.sin(elapsed * 2.2) - 0.14 * flinch) * hangPose;
        tail.rotation.y += (-anglePose * 0.85 + 0.12 * Math.sin(elapsed * 3.3)) * hangPose;
        if (hair) {
          hair.rotation.z += (-anglePose * 0.5 + 0.02 * Math.sin(elapsed * 2.6)) * hangPose;
          hair.rotation.x += (0.04 + 0.04 * flinch) * hangPose;
        }
        if (sprout) sprout.rotation.z += (anglePose * 0.8 + 0.06 * Math.sin(elapsed * 4.7)) * hangPose;
        for (let i = 0; i < legs.length; i += 1) {
          const legSide = i === 0 ? 1 : -1;
          const kick = flinch * Math.sin(age * 15 + i * Math.PI) * 0.12;
          const sway = 0.04 * Math.sin(elapsed * 2.3 + i * 1.4);
          const legLag = clamp(this.swingVelocity * 0.035, -0.13, 0.13) * (i === 0 ? 0.85 : 1);
          const hip = (-0.22 + sway + legLag + kick) * hangPose;
          const knee = (0.48 + 0.16 * flinch + 0.06 * Math.max(0, kick) - 0.07 * sway) * hangPose;
          this.poseLeg(i, hip, knee, { sideZ: -legSide * 0.05 * hangPose, toeX: 0.2 * hangPose });
        }
      }

      const spread = spreadW * handWeight;
      if (spread > 0.001) {
        // Shocked spread-eagle tumble: limbs flung wide, body twisting in air.
        const flutter = Math.sin(elapsed * 9.2);
        body.rotation.x += (-0.1 + 0.05 * flutter) * spread;
        body.rotation.z += 0.04 * Math.sin(elapsed * 7.1) * spread;
        head.rotation.x += (0.1 + 0.03 * Math.sin(elapsed * 8.4)) * spread;
        head.rotation.z += 0.03 * Math.sin(elapsed * 7.3) * spread;
        tail.rotation.x += (-0.15 + 0.08 * Math.sin(elapsed * 8.1)) * spread;
        tail.rotation.y += 0.18 * Math.sin(elapsed * 6.6) * spread;
        if (hair) {
          hair.rotation.x += -0.1 * spread;
          hair.rotation.z += 0.05 * Math.sin(elapsed * 7.8) * spread;
        }
        if (sprout) sprout.rotation.z += 0.1 * Math.sin(elapsed * 9.6) * spread;
        for (let i = 0; i < legs.length; i += 1) {
          const legSide = i === 0 ? 1 : -1;
          const kick = 0.08 * Math.sin(elapsed * 10.2 + i * 2.1);
          const hip = (-0.5 - (i === 0 ? 0.24 : 0.06) + kick) * spread;
          const knee = (0.74 + (i === 0 ? 0.28 : 0.06) + 0.1 * Math.sin(elapsed * 9 + i)) * spread;
          this.poseLeg(i, hip, knee, { sideZ: legSide * 0.16 * spread, toeX: 0.22 * spread });
        }
      }

      // Flat landed splat: wide flared hair, arms splayed low, legs tucked out
      // to the sides, tail sticking up, plus a dazed wobble and bounce.
      const splat = splatW * handWeight;
      if (splat > 0.001) {
        const dazed = landed ? (1 - standU) * handWeight : 0;
        body.rotation.x += (0.16 + 0.05 * bounceSquash) * splat;
        body.rotation.z += 0.035 * Math.sin(elapsed * 3.1 + 0.6) * Math.exp(-Math.max(0, impactAge) * 1.3) * splat;
        head.rotation.x += (-0.24 + 0.05 * bounceSquash + 0.04 * Math.sin(elapsed * 3.4)) * splat;
        head.rotation.z += (-0.09 + 0.07 * Math.sin(elapsed * 3.8) + 0.03 * Math.sin(elapsed * 2.1)) * dazed;
        head.rotation.y += (0.06 * Math.sin(elapsed * 2.7) + 0.05 * bounceSquash) * splat;
        tail.rotation.x += (0.68 + 0.28 * bounceSquash + 0.06 * Math.sin(elapsed * 4.1)) * splat;
        tail.rotation.y += (0.3 + 0.2 * Math.sin(elapsed * 3.3)) * splat;
        if (hair) {
          hair.rotation.x += (-0.06 + 0.05 * bounceSquash) * splat;
          hair.rotation.z += 0.05 * Math.sin(elapsed * 3.0) * splat;
          hair.scale.x *= 1 + 0.3 * splat;
          hair.scale.y *= 1 - 0.2 * splat;
          hair.scale.z *= 1 + 0.06 * splat;
        }
        if (sprout) sprout.rotation.z += (0.22 + 0.12 * bounceSquash + 0.06 * Math.sin(elapsed * 5.1)) * splat;
        for (let i = 0; i < legs.length; i += 1) {
          const legSide = i === 0 ? 1 : -1;
          const flutter = 0.04 * Math.sin(elapsed * 5.2 + i * 1.6) + 0.12 * bounceSquash;
          const hip = (-1.26 - (i === 0 ? 0.06 : 0.0) + flutter) * splat;
          const knee = (0.3 + (i === 0 ? 0.08 : 0.02) + 0.18 * Math.abs(bounceSquash)) * splat;
          this.poseLeg(i, hip, knee, { sideZ: legSide * (0.56 + 0.06 * bounceSquash) * splat, toeX: 0.22 * splat });
        }
      }

      // 2) Push back up to standing.
      if (standU > 0.001 && standU < 0.999) {
        const push = Math.sin(Math.PI * standU) * handWeight;
        body.rotation.x += 0.28 * push;
        head.rotation.x += -0.16 * push;
        for (let i = 0; i < legs.length; i += 1) {
          this.poseLeg(i, -0.28 * push, 0.5 * push);
        }
      }

      // 3) Whole-rig root transforms: hoist lift + grab stretch + fall drop.
      const fallDrop = releasing ? 1 - fallU * fallU : 1;
      const liftNow = holding ? this.lift : this.releaseLift * fallDrop;
      const liftApplied = liftNow * (holding ? 1 : 1 - standU) * handWeight;
      if (liftApplied > 0.0005) {
        this.translateRootWorld(root, 0, liftApplied, 0);
      }
      if (holding && age < CARRY_STRETCH_TIME) {
        const e = Math.sin((Math.PI * age) / CARRY_STRETCH_TIME) * handWeight;
        root.scale.x *= 1 - CARRY_STRETCH * e;
        root.scale.z *= 1 - CARRY_STRETCH * e;
        root.scale.y *= 1 + CARRY_STRETCH * e;
      }

      // 4) Pendulum swing about the hair-top pinch point: the glove stays put
      //    while her whole body, dress, tail and legs arc below it.
      root.parent?.updateWorldMatrix(true, false);
      const parentQuat = new THREE.Quaternion();
      root.parent?.getWorldQuaternion(parentQuat);
      const up = new THREE.Vector3(0, 1, 0).applyQuaternion(parentQuat);
      const rootNow = root.getWorldPosition(new THREE.Vector3());
      const collar = rootNow.clone().addScaledVector(up, CARRY_COLLAR_Y_M);
      const swingEff = swingBase * handWeight;
      this.swingAroundPivot(root, collar, swingEff);
      if (holding) this.gloveAnchor.copy(this.worldToActor(collar));

      // 5) Air tumble and landed splat orientation, pivoting about her body
      //    centre so she flips head-first, then flattens onto the floor.
      if (releasing) {
        const pivotLift = lerp(1, 0.78, splatW);
        const pivot = rootNow.clone().addScaledVector(up, CARRY_BODY_CENTER_Y * pivotLift);
        const airProfile = Math.sin(Math.PI * smoothstep(0.04, 0.97, fallU));
        const airRoll = CARRY_TUMBLE_ROLL * airProfile * (1 - standU) * handWeight;
        const airPitch = CARRY_TUMBLE_PITCH * airProfile * (1 - standU) * handWeight;
        const landRoll =
          (CARRY_SPLAT_ROLL * splatW + 0.04 * Math.sin(elapsed * 2.6) * splatW * (landed ? 1 : 0)) * handWeight;
        const landPitch = CARRY_SPLAT_PITCH * splatW * handWeight;
        if (Math.abs(airPitch + landPitch) > 0.0001) {
          this.swingAroundPivot(root, pivot, airPitch + landPitch, WORLD_X);
        }
        if (Math.abs(airRoll + landRoll) > 0.0001) {
          this.swingAroundPivot(root, pivot, airRoll + landRoll, WORLD_Z);
        }
      }

      // 6) Splat scale (flattened & spread), impact bounce, and a little hop.
      if (splatW > 0.001) {
        const standStretch = Math.sin(Math.PI * standU) * 0.05;
        const flare = splatW * handWeight;
        root.scale.x *=
          lerp(1, CARRY_SPLAT_SCALE_X, flare) * (1 + 0.07 * bounceSquash * splatW) * (1 - 0.4 * standStretch);
        root.scale.y *=
          lerp(1, CARRY_SPLAT_SCALE_Y, flare) * (1 - 0.15 * bounceSquash * splatW) * (1 + 1.3 * standStretch);
        root.scale.z *=
          lerp(1, CARRY_SPLAT_SCALE_Z, flare) * (1 + 0.06 * bounceSquash * splatW) * (1 - 0.3 * standStretch);
      }
      if (landed && bounceHop > 0.002) {
        this.translateRootWorld(root, 0, bounceHop * 0.055 * handWeight, 0);
      }

      // 7) Paws: brief flinch at the pinch, calm dangle, then wide spread-eagle
      //    in the air and low splayed paws on the floor.
      for (const armSide of ["left", "right"] as ArmSide[]) {
        const phase = armSide === "left" ? 0 : 1.7;
        const dangleLift = 0.34 + 0.05 * Math.sin(elapsed * 2.2 + phase);
        const dangleQ = this.liftArmQuat(armSide, dangleLift, 0.09);
        const flinchLift = 0.9 + 0.05 * Math.sin(age * 22 + phase);
        const flinchQ = this.liftArmQuat(armSide, flinchLift, 0.16);
        const dangleFlinchQ = dangleQ.clone().slerp(flinchQ, clamp(startle * 0.85, 0, 1));
        const spreadLift = (armSide === "left" ? 1.3 : 1.37) + 0.07 * Math.sin(elapsed * 5.2 + phase);
        const spreadQ = this.liftArmQuat(armSide, spreadLift, 0.24);
        const splatLift =
          (armSide === "left" ? 0.52 : 0.6) + 0.06 * Math.sin(elapsed * 3.8 + phase) + 0.12 * bounceSquash;
        const splatQ = this.liftArmQuat(armSide, splatLift, 0.09);
        const armQ = dangleFlinchQ
          .clone()
          .slerp(spreadQ, clamp(spreadW, 0, 1))
          .slerp(splatQ, clamp(splatW, 0, 1));
        const pawWeight = w * (holding ? 1 : 1 - standU);
        if (armSide === "left") {
          targetLeft = armQ;
          weightLeft = weightLeft * (1 - w) + pawWeight;
        } else {
          targetRight = armQ;
          weightRight = weightRight * (1 - w) + pawWeight;
        }
      }

      // 8) Stage feedback: shadow lift, shock face in the drop, stars + dust.
      shadowLift = holding
        ? clamp(liftApplied / Math.max(0.1, CARRY_LIFT_M), 0, 1)
        : 1 - smoothstep(0, 0.78, fallU);
      if (holding && age < CARRY_REACH_TIME * 0.95) {
        expressionOverride = "shock";
      }
      if (releasing && fallU < 1) {
        expressionOverride = "shock";
      }
      if (landed) {
        const starIn = smoothstep(0, 0.14, impactAge);
        const starOut =
          1 -
          smoothstep(
            dazedTime + CARRY_STAND_TIME * 0.15,
            dazedTime + CARRY_STAND_TIME * 0.62,
            impactAge,
          );
        carryFx = {
          stars: starIn * starOut,
          x: 0,
          y: 1.47,
          z: 0.12,
          landAge: impactAge,
        };
      }

      // 9) White hand prop: reach in from above, pinch the hair top between
      //    thumb and index finger while she hangs, then open and pull away on release.
      if (holding) {
        const reachU = clamp(age / CARRY_REACH_TIME, 0, 1);
        const reachEase = 1 - Math.pow(1 - reachU, 2.4);
        carryGlove = {
          opacity: smoothstep(0, 0.055, age),
          pinch: smoothstep(CARRY_REACH_TIME * 0.35, CARRY_REACH_TIME * 0.92, age),
          x: this.gloveAnchor.x,
          y: this.gloveAnchor.y,
          z: this.gloveAnchor.z,
          retract: (1 - reachEase) * 0.58,
          tilt: -this.swingAngle * 0.18,
        };
      } else if (releasing) {
        const gloveFade = 1 - smoothstep(0.06, 0.34, this.releaseAge);
        if (gloveFade > 0.01) {
          carryGlove = {
            opacity: gloveFade,
            pinch: 1 - smoothstep(0, 0.1, this.releaseAge),
            x: this.releaseGlove.x,
            y: this.releaseGlove.y,
            z: this.releaseGlove.z,
            retract: 0.46 * smoothstep(0, 0.32, this.releaseAge),
            tilt: 0.12 * smoothstep(0, 0.28, this.releaseAge),
          };
        }
      }
    }

    // Grab & haul: click-and-hold the cursor and drag her around; she grips
    // the pointer with both hands, keeps both shoes planted side by side and
    // leans back to haul it away from the grip (DeepSeek-Chan-Pull-Reference).
    // Blending continues after the reaction ends so the release settles softly.
    const pulling = kind === "grab";
    const pullHeld = pulling && input.held;
    if (pullHeld && !this.prevPullHeld) {
      this.pullAge = 0;
      this.pullReleaseAge = -1;
      this.pullDirInit = false;
    }
    if (this.prevPullHeld && !pullHeld && pulling) {
      this.pullReleaseAge = 0;
    }
    this.prevPullHeld = pullHeld;
    if (pullHeld) this.pullAge += dt;
    else if (this.pullReleaseAge >= 0) this.pullReleaseAge += dt;
    if (!pulling) this.pullReleaseAge = -1;
    const pullTarget = pullHeld ? 1 : 0;
    this.pullBlend = damp(
      this.pullBlend,
      pullTarget,
      pullTarget > this.pullBlend ? PULL_GRIP_RATE : PULL_RELEASE_RATE,
      dt,
    );
    if (this.pullBlend < 0.0015 && !pulling) this.pullBlend = 0;

    if (this.pullBlend > 0.0015) {
      // Unit heading from the grip back to her (also the drag travel direction).
      let hx = input.pullHeading?.x ?? 0;
      let hy = input.pullHeading?.y ?? 0;
      const hlen = Math.hypot(hx, hy);
      if (hlen < 0.5) {
        const ax = -input.aimDxPx;
        const ay = -input.aimDyPx;
        const al = Math.hypot(ax, ay);
        if (al > 0.5) {
          hx = ax / al;
          hy = ay / al;
        } else {
          hx = 1;
          hy = 0;
        }
      } else {
        hx /= hlen;
        hy /= hlen;
      }
      if (!this.pullDirInit) {
        this.pullDirX = hx;
        this.pullDirY = hy;
        this.pullDirInit = true;
      } else {
        this.pullDirX = damp(this.pullDirX, hx, 16, dt);
        this.pullDirY = damp(this.pullDirY, hy, 16, dt);
        const nl = Math.hypot(this.pullDirX, this.pullDirY);
        if (nl > 1e-4) {
          this.pullDirX /= nl;
          this.pullDirY /= nl;
        }
      }

      const scale = Math.max(0.1, input.pxPerWorld);
      const speedPx = Math.max(0, input.pullSpeed ?? Math.hypot(input.dragVelX, input.dragVelY));
      const worldSpeed = speedPx / scale;
      const releaseT =
        this.pullReleaseAge >= 0 ? clamp(this.pullReleaseAge / PULL_RELEASE_TIME, 0, 1) : 1;
      let leanTarget: number;
      let effort: number;
      if (!pullHeld) {
        // Release: her own weight carries her a touch further back, softly.
        leanTarget =
          PULL_LEAN_STILL * (1 - releaseT) +
          Math.sin(Math.PI * clamp(releaseT * 1.1, 0, 1)) * 0.15;
        effort = 0;
      } else {
        if (worldSpeed <= 0.25) leanTarget = PULL_LEAN_STILL;
        else if (worldSpeed <= 0.7)
          leanTarget = lerp(PULL_LEAN_STILL, PULL_LEAN_SLOW, (worldSpeed - 0.25) / 0.45);
        else if (worldSpeed <= 1.8)
          leanTarget = lerp(PULL_LEAN_SLOW, PULL_LEAN_NORMAL, (worldSpeed - 0.7) / 1.1);
        else
          leanTarget = lerp(
            PULL_LEAN_NORMAL,
            PULL_LEAN_STRONG,
            clamp((worldSpeed - 1.8) / 2.4, 0, 1),
          );
        effort = worldSpeed <= 0.25 ? 0 : clamp((worldSpeed - 0.25) / 3.4, 0, 1);
      }
      // A sharp reversal eases the lean toward neutral and dips both knees
      // while she carries the paired stance around to the new side.
      const rev = clamp(input.pullReversal ?? 0, 0, 1);
      if (pullHeld) leanTarget *= 1 - 0.85 * rev;
      const kneeTarget = !pullHeld
        ? 0.08 + 0.22 * Math.sin(Math.PI * clamp(releaseT * 1.2, 0, 1))
        : 0.07 +
          0.2 * effort +
          Math.max(0, this.pullDirY) * (0.26 + 0.22 * effort) +
          Math.max(0, -this.pullDirY) * (0.04 + 0.1 * effort) +
          0.3 * rev +
          0.025 * effort * Math.sin(this.pullAge * 9.5) ** 2;
      this.pullLean = damp(this.pullLean, clamp(leanTarget, 0, 0.5), PULL_LEAN_RATE, dt);
      this.pullKnee = damp(this.pullKnee, clamp(kneeTarget, 0, 0.9), PULL_KNEE_RATE, dt);

      const w = clamp(this.pullBlend * motion, 0, 1);
      if (w > 0.001) {
        this.actor.updateWorldMatrix(true, true);
        const ground = this.actor.localToWorld(new THREE.Vector3(0, 0.02, 0.17));
        const leanAngle = -this.pullLean * this.pullDirX * w;
        const rootLean = leanAngle * PULL_ROOT_LEAN_SHARE;
        const bodyLean = leanAngle * PULL_BODY_LEAN_SHARE;
        // Her ankles tip back from the ground while the torso, dress and head
        // lean further from the hips, like the reference's heavy haul.
        this.swingAroundPivot(root, ground, rootLean, WORLD_Z);
        if (Math.abs(bodyLean) > 1e-4 || Math.abs(this.pullDirX) > 0.05) {
          body.updateWorldMatrix(true, false);
          const hipWorld = body.getWorldPosition(new THREE.Vector3());
          if (Math.abs(bodyLean) > 1e-4) {
            this.swingAroundPivot(body, hipWorld, bodyLean, WORLD_Z);
          }
          // Upper body turns a little further toward the grip than her planted
          // shoes: both shoulders line up toward the pointer so BOTH mittens
          // can reach it while the paired stance stays in a readable 3/4 view.
          const twist = -clamp(this.pullDirX, -1, 1) * 0.34 * w;
          if (Math.abs(twist) > 1e-4) {
            this.swingAroundPivot(body, hipWorld, twist, WORLD_Y);
          }
        }
        // Upward haul: she bends over the grip she is hauling upward so her
        // shoulders come forward with her tiny arms and the mittens stay in
        // front of the apron instead of disappearing inside the dress.
        const bow = Math.max(0, -this.pullDirY) * 0.5 * w;
        if (bow > 1e-4) {
          body.updateWorldMatrix(true, true);
          const bodyWorld = body.getWorldPosition(new THREE.Vector3());
          this.swingAroundPivot(body, bodyWorld, bow, WORLD_X);
          this.rotateBoneWorld(head, WORLD_X, -bow * 0.6);
        }
        // Both shoes stay side by side: identical hip/knee bend on both legs,
        // thighs rolled inward by the same amount so their inner edges sit
        // just clear of each other, toes aligned and soles level. Each leg is
        // counter-rotated about its hip so the shoes stay vertical, then both
        // angle toward the grip together so the pair sits a little closer to
        // the cursor than her hips and stays visible under the leaning dress
        // (no leading, lifting, crossing or alternating stride).
        const kneeX = this.pullKnee * w;
        const hipX = -0.5 * kneeX;
        const stanceAngle = -this.pullDirX * PULL_STANCE_SHIFT * w;
        for (let i = 0; i < legs.length && i < 2; i += 1) {
          const legSide = i === 0 ? 1 : -1;
          this.poseLeg(i, hipX, kneeX, { sideZ: -legSide * PULL_FOOT_ADDUCT * w });
          this.rotateBoneWorld(legs[i].thigh, WORLD_Z, -rootLean + stanceAngle);
          this.rotateBoneWorld(legs[i].shoe, WORLD_Z, -stanceAngle);
        }
        // Tilted hips move one socket a hair higher than the other; slide both
        // thigh joints (hidden under the dress) to keep the two shoes level.
        this.actor.updateWorldMatrix(true, true);
        const shoeYa = this.shoeCenterWorld(0).y;
        const shoeYb = this.shoeCenterWorld(1).y;
        const shoeDiff = shoeYa - shoeYb;
        if (Math.abs(shoeDiff) > 0.0004) {
          this.translateBoneWorld(legs[0].thigh, 0, -shoeDiff / 2, 0);
          this.translateBoneWorld(legs[1].thigh, 0, shoeDiff / 2, 0);
        }
        // Keep both shoe centres on the rest ground plane: bending both knees
        // drops her hips (and a downward pull sinks her lower) instead of
        // lifting her feet, and the paired stance never floats or sinks.
        this.actor.updateWorldMatrix(true, true);
        const minShoeY = Math.min(this.shoeCenterWorld(0).y, this.shoeCenterWorld(1).y);
        this.translateRootWorld(root, 0, PULL_SHOE_GROUND_Y - minShoeY, 0);
        // As she leans into a horizontal haul the tilted dress would bury the
        // far shoe under its hem. Ride the upper body (dress, torso, head and
        // arms) up a few centimetres — the seam at her waist is hidden inside
        // the dress — so both shoes stay visible below the lifted frill.
        if (Math.abs(this.pullDirX) > 0.05) {
          this.translateBoneWorld(body, 0, 0.06 * Math.abs(this.pullDirX) * w, 0);
        }
        // Keep her head upright relative to the desktop and turned back
        // toward the viewer (and the grip) while her profile hauls.
        const upperLean = rootLean + bodyLean;
        this.rotateBoneWorld(head, WORLD_Z, -upperLean * 0.72);
        const headTurn = clamp(this.pullDirX, -1, 1) * 0.66 * w;
        if (Math.abs(headTurn) > 1e-4) this.rotateBoneWorld(head, WORLD_Y, headTurn);
        // Hair trails slightly behind and the tail hangs just a touch heavier.
        if (hair) this.rotateBoneWorld(hair, WORLD_Z, -upperLean * 0.1);
        if (tail) this.rotateBoneWorld(tail, WORLD_Z, -rootLean * 0.45);

        // Both arms reach to the pointer shaft with soft elbows; the hands
        // stack around the grip and the real OS pointer stays untouched. On
        // vertical hauls the grip slides a little further down the shaft and
        // the hands open slightly so the mittens stay clear of her face (or
        // show beside her apron) instead of disappearing under the pointer.
        this.actor.updateWorldMatrix(true, true);
        // pullDirY points from the grip toward her: +1 = she is below the
        // cursor (reaching up), -1 = she is above the cursor (reaching down).
        const reachUp = Math.max(0, this.pullDirY);
        const reachDown = Math.max(0, -this.pullDirY);
        const gripX = (input.aimDxPx + PULL_GRIP_OFFSET_X_PX) / scale;
        const gripY =
          CAMERA_TARGET_Y -
          (input.aimDyPx + PULL_GRIP_OFFSET_Y_PX - reachDown * 5) / scale;
        // Vertical hauls flank the pointer shaft with both hands (arms rise
        // beside her face when she reaches up, reach down her apron sides
        // when she reaches down) instead of stacking the hands on top of each
        // other — and wide enough to stay visible past her big hair.
        const spread = reachUp * 0.36 + reachDown * 0.09;
        // Horizontal hauls stack both mittens visibly on the pointer shaft (one
        // above the other) instead of overlapping into a single white blob.
        const shaftGap = lerp(0.065, 0.035, Math.max(reachUp, reachDown));
        const handTop = new THREE.Vector3(gripX + 0.018 + spread, gripY + shaftGap, 0.04);
        const handBottom = new THREE.Vector3(gripX - 0.016 - spread, gripY - shaftGap, 0.03);
        targetLeft = this.armQuatSolve("left", handTop, 0.14);
        weightLeft = Math.max(weightLeft, w);
        targetRight = this.armQuatSolve("right", handBottom, 0.14);
        weightRight = Math.max(weightRight, w);
        pullSweat = pullHeld ? clamp(smoothstep(0.5, 0.95, effort) * w, 0, 1) : 0;
      }
    }

    // Apply arm overrides on top of the clean mixer pose (weight-slerped,
    // rotation only — the shoulder never translates or scales).
    const applyArm = (
      arm: THREE.Object3D,
      baseQuat: THREE.Quaternion,
      actionQuat: THREE.Quaternion | null,
      actionWeight: number,
    ): void => {
      arm.quaternion.copy(baseQuat);
      if (actionQuat && actionWeight > 0.001) {
        arm.quaternion.slerp(actionQuat, clamp(actionWeight, 0, 1));
      }
    };
    applyArm(armLeft, baseLeft, targetLeft, weightLeft);
    applyArm(armRight, baseRight, targetRight, weightRight);

    // Her own shoe prop (thrown, lying on the floor, or being put back on).
    // Skipped while the glove carry is active so the two props never mix.
    if (this.carryBlend <= 0.001) {
      const shoe = this.updateShoe(kind, p, seconds, input, legs);
      shoeProps = shoe.props;
      if (shoe.impact && !impact) impact = shoe.impact;
    }

    return {
      dizzySit: this.dizzySit,
      lift: clamp(shadowLift, 0, 1),
      impact,
      expression: expressionOverride,
      carryFx,
      carryGlove,
      shoeProps,
      pullSweat,
    };
  }

  /**
   * Screen-watching idle: she settles onto the floor in a W-sit with her back
   * turned to the user, quietly following whatever is on screen. Her head and
   * shoulders sweep slowly across the display, she leans in to peer at an
   * interesting patch, points at the screen with one mitten, then props her
   * cheek on the other hand to keep watching, with small foot taps and a lazy
   * tail swish the whole time. The rig's blend weight handles sitting down and
   * standing back up so the pose never snaps.
   */
  poseWatching(blend: number, elapsed: number, motionScale: number): void {
    const w = clamp(blend, 0, 1);
    if (w <= 0.001) return;
    const motion = clamp(motionScale, 0, 1);
    const t = Math.max(0, elapsed);
    const bones = this.bones;
    const root = bones.root;
    const body = bones.body;
    const head = bones.head;
    const tail = bones.tail;
    const hair = bones.hair;
    const sprout = bones.sprout;
    const legs = bones.legs;

    const breath = Math.sin(t * 1.45);
    // A slow figure-eight glance across the screen, like following a video or
    // reading a long thread; never a mechanical side-to-side metronome.
    const scan = Math.sin(t * 0.5 + 0.3) * 0.72 + Math.sin(t * 0.21 + 1.1) * 0.28;
    const peer = smoothstep(2.8, 4.0, t) * (1 - smoothstep(7.8, 9.0, t));
    const point = smoothstep(10.4, 11.4, t) * (1 - smoothstep(13.2, 14.4, t));
    const think = smoothstep(15.0, 16.0, t) * (1 - smoothstep(18.2, 19.2, t));
    const wiggle = motion * w;

    root.position.y += nm((-0.34 + 0.006 * breath * motion) * w);
    root.position.z += nm(-0.05 * w);
    root.position.x += nm((0.014 * scan + 0.026 * peer) * wiggle);
    root.rotation.x += (-0.05 + 0.06 * peer + 0.02 * think + 0.008 * breath) * w;
    root.rotation.z += (0.022 * scan * motion + 0.012 * think) * w;
    body.rotation.x += (-0.10 + 0.16 * peer + 0.05 * think + 0.014 * breath) * wiggle;
    body.rotation.y += (0.045 * scan - 0.035 * point) * wiggle;
    body.rotation.z += (0.03 * scan * motion + 0.02 * think) * wiggle;

    head.rotation.x += (-0.06 + 0.10 * peer + 0.025 * think + 0.018 * Math.sin(t * 1.6)) * wiggle;
    head.rotation.y += (0.34 * scan + 0.13 * point - 0.08 * think) * wiggle;
    head.rotation.z +=
      (0.075 * Math.sin(t * 0.62 + 0.4) + 0.045 * scan * motion + 0.15 * think) * wiggle;

    tail.rotation.y += (0.22 * Math.sin(t * 1.15) + 0.09 * scan) * wiggle;
    tail.rotation.x += (0.11 + 0.03 * breath) * w;
    if (hair) {
      hair.rotation.z += (0.035 * Math.sin(t * 0.8 + 0.6) + 0.018 * scan * motion) * w;
      hair.rotation.x += 0.02 * Math.sin(t * 0.65 + 0.2) * w;
    }
    if (sprout) {
      sprout.rotation.z += (0.1 * Math.sin(t * 1.3 + 0.5) + 0.06 * scan * motion) * wiggle;
    }

    // Hands rest beside her hips while she settles in; one lifts to point at
    // the screen, then the other props up her cheek for a thoughtful stare.
    const sitLeft = this.liftArmQuat("left", 0.26, 0.12);
    const sitRight = this.liftArmQuat("right", 0.26, 0.12);
    const pointQuat = this.camArmQuat("left", 0.78, 0.52, -0.18);
    const thinkQuat = this.liftArmQuat("right", 1.75 + 0.06 * Math.sin(t * 1.7), 0.2);
    const targetLeft = sitLeft.clone().slerp(pointQuat, clamp(point * motion, 0, 1));
    const targetRight = sitRight.clone().slerp(thinkQuat, clamp(think * motion, 0, 1));
    this.armLeft.quaternion.slerp(targetLeft, w);
    this.armRight.quaternion.slerp(targetRight, w);

    // W-sit with her legs folded out to the sides, just like the dizzy sit,
    // plus tiny interested toe taps that get lively when she points or leans in.
    const sitHip = -1.3;
    const sitKnee = 0.34;
    const sitSpread = 0.36;
    for (let i = 0; i < legs.length; i += 1) {
      const legSide = i === 0 ? 1 : -1;
      const tap =
        Math.max(0, Math.sin(t * 3.1 + i * Math.PI)) * (0.03 + 0.18 * point + 0.05 * peer) * motion;
      const kneeBounce = 0.018 * Math.sin(t * 1.9 + i * 1.2) * motion + 0.05 * tap;
      this.poseLeg(i, sitHip * w, (sitKnee + kneeBounce) * w, {
        sideZ: legSide * sitSpread * w,
        twistY: -legSide * 0.08 * w,
        toeX: (-0.3 - tap) * w,
      });
    }
  }

  /**
   * Uppies ask/call/happy/skip pose layered over the clean mixer pose. Both
   * mittens open out to the sides and slightly up in front of her hair in a
   * pick-me-up reach: her arms are shorter than her oversized head, so a true
   * straight-overhead pose would disappear behind the hair. The quiet idle
   * request alternates them in a gentle grabby motion, the right-button call
   * flaps and bounces excitedly, holding settles into a happy bounce, and
   * release plays a bouncy skip-walk around the pointer. Only bone rotations
   * and translations are used, so the shoulder stays attached and the rig
   * never stretches or pops.
   */
  poseUppies(
    phase: UppiesPhase,
    blend: number,
    elapsed: number,
    motionScale: number,
    variation: UppiesReleaseVariation = DEFAULT_UPPIES_RELEASE_VARIATION,
  ): void {
    const w = clamp(blend, 0, 1);
    if (phase === "off" || w <= 0.001) return;
    const motion = clamp(motionScale, 0, 1);
    if (phase === "skip") {
      this.poseUppiesSkip(w, elapsed, motion, variation);
      return;
    }
    const bones = this.bones;
    const root = bones.root;
    const body = bones.body;
    const head = bones.head;
    const tail = bones.tail;
    const hair = bones.hair;
    const sprout = bones.sprout;
    const legs = bones.legs;
    const t = elapsed;

    // Lifts stay low enough that the mittens sit beside/outside the huge hair
    // silhouette instead of vanishing into it; `forward` pushes them toward the
    // camera so they visibly overlap in front of the hair rather than behind.
    let baseLift = 1.3;
    let waveAmp = 0.085;
    let waveRate = 5.2;
    let hopAmp = 0.014;
    let hopRate = 5.2;
    const forward = 0.2;
    let alternating = true;
    let bounceStyle: "bob" | "hop" = "bob";
    let happyTilt = 0;
    switch (phase) {
      case "idle":
        break;
      case "calling":
        baseLift = 1.36;
        waveAmp = 0.13;
        waveRate = 11.5;
        hopAmp = 0.045;
        hopRate = 9.6;
        alternating = false;
        bounceStyle = "hop";
        break;
      case "happy":
        // Still holding the right button after the call: full happy face and
        // joyful bouncing arms instead of the old expectant wait pose.
        baseLift = 1.34;
        waveAmp = 0.12;
        waveRate = 12;
        hopAmp = 0.058;
        hopRate = 9.8;
        alternating = false;
        bounceStyle = "hop";
        happyTilt = 0.65;
        break;
    }

    const osc = motion;
    const wave = Math.sin(t * waveRate);
    const leftLift = baseLift + waveAmp * wave * osc;
    const rightLift = alternating ? baseLift - waveAmp * wave * osc : baseLift + waveAmp * 0.85 * wave * osc;
    const targetLeft = this.liftArmQuat("left", leftLift, forward);
    const targetRight = this.liftArmQuat("right", rightLift, forward);
    this.armLeft.quaternion.slerp(targetLeft, w);
    this.armRight.quaternion.slerp(targetRight, w);

    const bounce =
      bounceStyle === "hop"
        ? Math.abs(Math.sin(t * hopRate))
        : 0.5 - 0.5 * Math.cos(t * hopRate);
    const bob = bounce * hopAmp * osc * w;
    root.position.y += nm(bob);
    root.rotation.x += -0.018 * w;
    root.rotation.z += 0.018 * Math.sin(t * 2.6) * osc * w;
    body.rotation.x += (-0.02 + 0.018 * bounce) * w;
    body.rotation.z +=
      (0.028 * Math.sin(t * 2.4 + 0.4) + (alternating ? 1 : 0) * 0.02 * Math.sin(t * waveRate)) * osc * w;
    head.rotation.x += (-0.045 + 0.025 * bounce) * w;
    head.rotation.z +=
      (0.065 * Math.sin(t * 2.1 + 0.4) + happyTilt * 0.07 + (phase === "calling" ? 0.05 * wave : 0)) * osc * w;
    head.rotation.y += 0.06 * Math.sin(t * 1.9 + 0.2) * osc * w;
    const tailWag = Math.sin(t * (phase === "calling" || phase === "happy" ? 10.5 : 3.8));
    tail.rotation.y += (0.26 * tailWag + 0.08) * osc * w;
    tail.rotation.x += (0.07 + 0.035 * Math.sin(t * waveRate * 0.5)) * w;
    if (hair) {
      hair.rotation.z += (0.03 * Math.sin(t * 2.3 + 0.5) + 0.02 * tailWag) * osc * w;
      hair.rotation.x += 0.02 * Math.sin(t * waveRate * 0.55) * osc * w;
    }
    if (sprout) {
      sprout.rotation.z += (0.12 * Math.sin(t * (phase === "calling" || phase === "happy" ? 9.5 : 3.9)) + 0.05) * osc * w;
    }
    const bend = (0.16 + 0.16 * bounce) * osc * w;
    for (let i = 0; i < legs.length; i += 1) {
      const legSide = i === 0 ? 1 : -1;
      this.poseLeg(i, -bend * 0.45, bend, {
        sideZ: -legSide * 0.025 * bounce * osc * w,
        toeX: 0.05 * bounce * osc * w,
      });
    }
  }

  /**
   * Happy skip-walk after letting go of a held Uppies request: an alternating
   * one-foot kick-hop with swinging mittens, a springy torso and a wagging
   * tail. The entry blends from the overhead happy-held arms so the phase
   * change never snaps; the rig's walk clip supplies the stride while this
   * layers the skip lift on top.
   */
  private poseUppiesSkip(
    w: number,
    t: number,
    motion: number,
    variation: UppiesReleaseVariation,
  ): void {
    const bones = this.bones;
    const root = bones.root;
    const body = bones.body;
    const head = bones.head;
    const tail = bones.tail;
    const hair = bones.hair;
    const sprout = bones.sprout;
    const legs = bones.legs;
    const osc = motion;
    const v = variation;
    const cycle = t * Math.PI * 2 * 1.95 * v.cadence;
    const hop = Math.abs(Math.sin(cycle));
    const swing = Math.sin(cycle) * v.swing;
    // A fresh lead sign mirrors which leg kicks first while keeping the arms in
    // sync with the stride, so consecutive releases do not replay the same hop.
    const led = swing * v.lead;
    const entry = smoothstep(0, 0.28, t);
    const leftLift = lerp(1.34, 0.86 + 0.5 * led * osc, entry);
    const rightLift = lerp(1.34, 0.86 - 0.5 * led * osc, entry);
    const forward = 0.2;
    this.armLeft.quaternion.slerp(this.liftArmQuat("left", leftLift, forward), w);
    this.armRight.quaternion.slerp(this.liftArmQuat("right", rightLift, forward), w);

    root.position.y += nm(hop * 0.052 * v.hopHeight * osc * w);
    root.rotation.x += -0.032 * v.lean * w;
    root.rotation.z += 0.04 * v.roll * led * osc * w;
    body.rotation.x += (-0.025 + 0.028 * v.bounce * hop) * w;
    body.rotation.y += 0.06 * led * osc * w;
    body.rotation.z += 0.055 * v.roll * led * osc * w;
    head.rotation.x += (-0.05 + 0.035 * v.bounce * hop) * w;
    head.rotation.z += (0.065 + 0.055 * v.roll * led) * osc * w;
    head.rotation.y += 0.08 * Math.sin(cycle + 0.6) * v.lead * osc * w;
    tail.rotation.y += (0.34 * Math.sin(t * Math.PI * 2 * 2.35 * v.tail) + 0.08) * osc * w;
    tail.rotation.x += (0.1 + 0.045 * v.hopHeight * hop) * w;
    if (hair) {
      hair.rotation.z += 0.05 * Math.sin(cycle + 0.8) * v.lead * osc * w;
      hair.rotation.x += 0.03 * Math.sin(cycle * 2 + 0.4) * osc * w;
    }
    if (sprout) {
      sprout.rotation.z += 0.13 * Math.sin(t * Math.PI * 2 * 2.15 * v.tail + 0.5) * osc * w;
    }
    for (let i = 0; i < legs.length; i += 1) {
      const legSide = i === 0 ? 1 : -1;
      const wave = i === 0 ? led : -led;
      const kick = Math.max(0, wave);
      const back = Math.max(0, -wave);
      const hip = (-kick * 0.55 + back * 0.14) * osc * w;
      const knee = (kick * 0.78 + hop * 0.1 * v.bounce) * osc * w;
      this.poseLeg(i, hip, knee, {
        sideZ: legSide * kick * 0.065 * osc * w,
        toeX: kick * 0.16 * osc * w,
      });
    }
  }

  /**
   * Place her own thrown shoes: the active shoe is gripped during the wind-up,
   * arcs to the exact clicked point (the rig passes the unprojected world hit),
   * drops and bounces onto the floor below it, lies there until she walks over,
   * then rides a hand back onto its lifted foot. Each shoe keeps its own landing
   * spot, so a shoe thrown earlier stays put while the other one is thrown,
   * fetched or put back on. Returns prop poses in actor space plus an optional
   * hit / put-on sparkle impact.
   */
  private updateShoe(
    kind: ReactionKind | null,
    p: number,
    seconds: number,
    input: ReactionPoseInput,
    legs: CharacterBones["legs"],
  ): { props: ShoePropState[]; impact: ReactionImpact | null } {
    const isThrow = kind === "shoeThrow";
    const isPickup = kind === "shoePickup";
    const shoes = this.resolveShoeInputs(input);
    const anyOut = shoes[0].out || shoes[1].out;
    if (!anyOut && !isThrow && !isPickup) {
      this.shoeReleaseValid = false;
      return { props: [], impact: null };
    }

    const scale = Math.max(0.1, input.pxPerWorld);
    const activeLeg = clamp(Math.round(input.shoeLeg ?? 0), 0, 1);
    const faces: ArmSide[] = ["left", "right"];
    // Per-shoe rest world point: each shoe stays on its own landing column on
    // the floor; there is no shared pair offset any more.
    const restWorld = (legIndex: number): THREE.Vector3 => {
      const slot = shoes[legIndex];
      if (slot?.worldRest) {
        return new THREE.Vector3(slot.worldRest.x, slot.worldRest.y, slot.worldRest.z);
      }
      const dxPx = slot?.dxPx ?? input.aimDxPx;
      const dyPx = slot?.dyPx ?? input.aimDyPx;
      return new THREE.Vector3(
        dxPx / scale,
        CAMERA_TARGET_Y - dyPx / scale + SHOE_REST_Y,
        shoeRestPlaneZ(legIndex),
      );
    };
    const restQuatAt = (legIndex: number): THREE.Quaternion =>
      (legIndex === 1 ? SHOE_REST_QUAT_OTHER : SHOE_REST_QUAT).clone();

    this.actor.updateWorldMatrix(true, true);
    const actorInv = this.actor.getWorldQuaternion(new THREE.Quaternion()).invert();
    const toLocal = (
      legIndex: number,
      worldPos: THREE.Vector3,
      worldQuat: THREE.Quaternion,
      propScale = SHOE_PROP_SCALE,
    ): ShoePropState => {
      const pos = this.worldToActor(worldPos);
      const q = actorInv.clone().multiply(worldQuat);
      return { leg: legIndex, x: pos.x, y: pos.y, z: pos.z, scale: propScale, qx: q.x, qy: q.y, qz: q.z, qw: q.w };
    };

    // Hide the real shoe on every foot whose shoe is out; the active shoe in
    // a throw stays visible on the foot until the knee-flick pops it, and in a
    // pick-up stays hidden only until it has been slipped back on.
    for (let i = 0; i < legs.length && i < 2; i += 1) {
      let hideRealShoe = shoes[i]?.out ?? false;
      if (isThrow && i === activeLeg) hideRealShoe = p >= SHOE_THROW_GRAB_P;
      if (isPickup && i === activeLeg) hideRealShoe = p < SHOE_PICKUP_PUT_ON_P;
      if (hideRealShoe) legs[i].shoe.scale.setScalar(0.0001);
    }

    // Any other shoe that is still out keeps lying on its own landing spot.
    const restingProps = (exceptLeg = -1): ShoePropState[] => {
      const props: ShoePropState[] = [];
      for (let i = 0; i < 2; i += 1) {
        if (i !== exceptLeg && shoes[i]?.out) {
          props.push(toLocal(i, restWorld(i), restQuatAt(i)));
        }
      }
      return props;
    };

    if (isPickup) {
      const props = restingProps(activeLeg);
      let impact: ReactionImpact | null = null;
      const foot = this.shoeCenterWorld(activeLeg);
      if (p < SHOE_PICKUP_PUT_ON_P) {
        const palm = this.palmWorld(faces[activeLeg]);
        const rest = restWorld(activeLeg);
        const grabT = smoothstep(SHOE_PICKUP_GRAB_P, SHOE_PICKUP_GRAB_P + 0.1, p);
        const toFoot = smoothstep(SHOE_PICKUP_PUT_ON_P - 0.14, SHOE_PICKUP_PUT_ON_P, p);
        const pos = rest.clone().lerp(palm, grabT).lerp(foot, toFoot);
        pos.y += 0.05 * Math.sin(Math.PI * grabT) * (1 - toFoot);
        // Rest on its side on the floor, swing upright into the hand, then sit
        // at the baked foot orientation (identity) as it slips onto the foot.
        const q = restQuatAt(activeLeg).slerp(new THREE.Quaternion(), grabT);
        props.push(toLocal(activeLeg, pos, q, lerp(SHOE_PROP_SCALE, 1, toFoot)));
      } else {
        const putOnAge = (p - SHOE_PICKUP_PUT_ON_P) * seconds;
        if (putOnAge < SHOE_IMPACT_LIFE) {
          impact = { x: foot.x, y: foot.y + 0.06, z: foot.z, kind: "catch", age: putOnAge };
        }
      }
      return { props, impact };
    }

    if (isThrow) {
      if (p < SHOE_THROW_GRAB_P) return { props: restingProps(activeLeg), impact: null };
      const palm = this.palmWorld(faces[activeLeg]);
      // Capture where the hand let go the moment the throw leaves her fingers.
      if (p < SHOE_THROW_RELEASE_P - 0.002) {
        this.shoeReleaseValid = false;
      } else if (!this.shoeReleaseValid) {
        this.shoeReleaseWorld[activeLeg].copy(palm);
        this.shoeReleaseValid = true;
      }
      const hitWorld = input.aimWorld
        ? new THREE.Vector3(input.aimWorld.x, input.aimWorld.y, input.aimWorld.z)
        : new THREE.Vector3(
            input.aimDxPx / scale,
            clamp(CAMERA_TARGET_Y - input.aimDyPx / scale, 0.32, 2.0),
            SHOE_FLIGHT_Z + (activeLeg === 0 ? 0.015 : -0.015),
          );
      const hitAge = p >= SHOE_THROW_HIT_P ? (p - SHOE_THROW_HIT_P) * seconds : -1;
      const impact: ReactionImpact | null =
        hitAge >= 0 && hitAge < SHOE_IMPACT_LIFE
          ? { x: hitWorld.x, y: hitWorld.y, z: hitWorld.z, kind: "slap", age: hitAge }
          : null;
      const props = restingProps(activeLeg);
      const dir = activeLeg === 0 ? -1 : 1;
      // Held tipped so the pale sole shows toward the camera instead of the
      // dark upper blending into her hair.
      const heldQuat = new THREE.Quaternion()
        .setFromAxisAngle(new THREE.Vector3(0, 1, 0), dir * SHOE_THROW_HAND_TILT)
        .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -0.95));
      const restQ = restQuatAt(activeLeg);
      const rest = restWorld(activeLeg);
      if (p < SHOE_THROW_RELEASE_P) {
        // The shoe pops off its raised foot, hops into her palm, then rides the
        // hand through the wind-up and release.
        const pop = smoothstep(SHOE_THROW_GRAB_P, SHOE_THROW_GRAB_P + 0.1, p);
        const foot = this.shoeCenterWorld(activeLeg);
        const palmHold = palm.clone();
        palmHold.y += 0.025;
        palmHold.z += 0.02;
        let pos = palmHold;
        if (pop < 1) {
          pos = foot.lerp(palmHold, pop);
          pos.y += 0.12 * Math.sin(Math.PI * pop);
        }
        const q = new THREE.Quaternion().slerp(heldQuat, pop);
        props.push(toLocal(activeLeg, pos, q));
      } else if (p < SHOE_THROW_HIT_P) {
        const u = (p - SHOE_THROW_RELEASE_P) / (SHOE_THROW_HIT_P - SHOE_THROW_RELEASE_P);
        const pos = this.shoeReleaseWorld[activeLeg].clone().lerp(hitWorld, u);
        pos.y += 4 * SHOE_ARC_HEIGHT * u * (1 - u);
        const spin = new THREE.Quaternion()
          .setFromAxisAngle(new THREE.Vector3(1, 0, 0), dir * u * Math.PI * 2.15)
          .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), dir * u * Math.PI * 1.1))
          .multiply(heldQuat);
        props.push(toLocal(activeLeg, pos, spin));
      } else if (p < SHOE_THROW_LAND_P) {
        const u = (p - SHOE_THROW_HIT_P) / (SHOE_THROW_LAND_P - SHOE_THROW_HIT_P);
        const pos = hitWorld.clone().lerp(rest, smoothstep(0, 1, u));
        pos.y = lerp(hitWorld.y, rest.y, u * u);
        const landedSpin = new THREE.Quaternion()
          .setFromAxisAngle(new THREE.Vector3(1, 0, 0), dir * Math.PI * 2.15)
          .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), dir * Math.PI * 1.1))
          .multiply(heldQuat);
        const q = landedSpin.slerp(restQ, smoothstep(0, 1, u));
        props.push(toLocal(activeLeg, pos, q));
      } else {
        const age = Math.max(0, (p - SHOE_THROW_LAND_P) * seconds);
        const hop = Math.abs(Math.sin(age * 11)) * Math.exp(-age * 4.6) * 0.05;
        const wobble = Math.exp(-age * 4.2) * Math.sin(age * 13) * 0.2 * dir;
        const pos = rest.clone();
        pos.y += hop;
        const q = restQ.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), wobble));
        props.push(toLocal(activeLeg, pos, q));
      }
      return { props, impact };
    }

    // Shoes out on the floor between reactions: leave each one where it landed.
    this.shoeReleaseValid = false;
    return { props: restingProps(), impact: null };
  }
}

