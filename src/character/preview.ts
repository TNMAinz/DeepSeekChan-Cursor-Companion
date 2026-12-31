import * as THREE from "three";
import {
  CHARACTER_WORLD_HEIGHT,
  assetUrl,
  disposeCharacterAsset,
  loadCharacterAsset,
  type CharacterAsset,
} from "./assetLoader";
import { CarryGlove } from "./carryGlove";
import {
  RICE_PREVIEW_DURATION_MS,
  RICE_PREVIEW_FEED_AT_MS,
  RiceMealController,
} from "./riceMeal";
import { ReactionEffects } from "./reactionEffects";
import { ReactionChoreographer, type ArmSide } from "./reactionPose";
import { GALLERY_REACTIONS, type GalleryReaction } from "./reactions";
import { ShoeProp } from "./shoeProp";
import type { ReactionHand, ReactionKind } from "./simulation";
import {
  DEFAULT_UPPIES_RELEASE_VARIATION,
  UPPIES_CLOUD_WIDTH,
  UPPIES_HEART_WIDTH,
  makeUppiesReleaseVariation,
  placeUppiesCloud,
  placeUppiesHeart,
  uppiesOverlayArt,
  uppiesPreviewAt,
  type UppiesPhase,
  type UppiesReleaseVariation,
} from "./uppies";

export type PreviewMode = "idle" | "walk" | "run";
export type PreviewState = "loading" | "ready" | "error";

const TAU = Math.PI * 2;
/** The settings preview is a secondary stage: 30 FPS and 1× is plenty and keeps
 * CPU/GPU contention with the desktop overlay low. */
const PREVIEW_FPS = 30;
const PREVIEW_PIXEL_RATIO = 1;
/** World metres from the character's stage anchor (mid-height) down to her feet. */
const FLOOR_DY_M = CHARACTER_WORLD_HEIGHT * 0.5 - 0.02;

function damp(current: number, target: number, rate: number, dt: number): number {
  return current + (target - current) * (1 - Math.exp(-rate * dt));
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function smoothRamp(value: number): number {
  const x = clamp(value, 0, 1);
  return x * x * (3 - 2 * x);
}

function makeShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const gradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    gradient.addColorStop(0, "rgba(2, 10, 24, 0.62)");
    gradient.addColorStop(0.55, "rgba(2, 10, 24, 0.28)");
    gradient.addColorStop(1, "rgba(2, 10, 24, 0)");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 128, 128);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/**
 * Live preview used inside Settings. It loads the same local GLB and runs its
 * own small renderer while the Appearance tab is mounted; it is fully disposed
 * when the tab closes or the preview is hidden.
 */
export class CharacterPreview {
  private container: HTMLElement;
  private canvas: HTMLCanvasElement | null = null;
  private renderer: THREE.WebGLRenderer | null = null;
  private scene: THREE.Scene | null = null;
  private camera: THREE.PerspectiveCamera | null = null;
  private actor: THREE.Group | null = null;
  private shadow: THREE.Mesh | null = null;
  private shadowMaterial: THREE.MeshBasicMaterial | null = null;
  private shadowTexture: THREE.Texture | null = null;
  private asset: CharacterAsset | null = null;
  private mixer: THREE.AnimationMixer | null = null;
  private idleAction: THREE.AnimationAction | null = null;
  private walkAction: THREE.AnimationAction | null = null;
  private runAction: THREE.AnimationAction | null = null;
  /** Bones and root transform reset before each mixer sample (see the overlay rig). */
  private controlled: THREE.Object3D[] = [];
  private restQuats: THREE.Quaternion[] = [];
  private rootRestPos = new THREE.Vector3();
  private rootRestScale = new THREE.Vector3(1, 1, 1);
  private resizeObserver: ResizeObserver | null = null;
  private choreographer: ReactionChoreographer | null = null;
  private reactionEffects: ReactionEffects | null = null;
  private carryGlove: CarryGlove | null = null;
  private shoeProp: ShoeProp | null = null;
  private riceMeal: RiceMealController | null = null;
  private viewHeight = 2.95;
  /** 0..1 how far the camera widens and tilts up to frame the collar carry. */
  private carryView = 0;
  private appliedCarryView = 0;
  private reactionYaw = 0;
  private reactionLift = 0;
  private reactionExpression: string | null = null;
  private uppiesCloud: HTMLImageElement | null = null;
  private uppiesHeart: HTMLImageElement | null = null;
  private uppiesCloudTail: "" | "left" | "right" = "";
  private uppiesReleaseVariation: UppiesReleaseVariation = DEFAULT_UPPIES_RELEASE_VARIATION;
  private currentFace = "__unset__";
  private reaction: {
    id: GalleryReaction;
    kind: ReactionKind;
    hand: ReactionHand | null;
    tier: number;
    drag: boolean;
    holdMs: number;
    durationMs: number;
    yaw: number;
    aimX: number;
    aimY: number;
    /** Shoe-throw / pick-up staging: per-shoe out flags and floor rests (world m). */
    shoeLeg: number;
    shoeSlots: { out: boolean; dx: number; dy: number }[];
    elapsedMs: number;
  } | null = null;

  private mode: PreviewMode;
  private modeBlend = 0;
  private runBlend = 0;
  private phase = 0;
  private timeline = 0;
  private lastTime = 0;
  private raf = 0;
  private active = true;
  private lastRenderTime = 0;
  private disposed = false;
  private nextBlinkAt = 0;
  private blinkStartedAt = -1;
  private onState?: (state: PreviewState, message?: string) => void;

  constructor(
    container: HTMLElement,
    mode: PreviewMode = "idle",
    onState?: (state: PreviewState, message?: string) => void,
  ) {
    this.container = container;
    this.mode = mode;
    this.onState = onState;
  }

  async init(): Promise<void> {
    this.onState?.("loading");
    try {
      const asset = await loadCharacterAsset({ variant: "preview" });
      if (this.disposed) {
        disposeCharacterAsset(asset);
        return;
      }
      this.asset = asset;
      this.setupScene(asset);
      this.onState?.("ready");
      this.lastTime = performance.now();
      this.nextBlinkAt = this.lastTime + 1800 + Math.random() * 1600;
      this.schedule();
    } catch (error) {
      if (this.disposed) return;
      const message =
        error instanceof Error ? error.message : typeof error === "string" ? error : "Preview failed to load";
      this.onState?.("error", message);
    }
  }

  private setupScene(asset: CharacterAsset): void {
    const width = Math.max(240, this.container.clientWidth);
    const height = Math.max(180, this.container.clientHeight);

    const canvas = document.createElement("canvas");
    canvas.className = "preview-canvas";
    canvas.setAttribute("aria-hidden", "true");
    this.container.appendChild(canvas);
    this.canvas = canvas;

    const cloud = document.createElement("img");
    cloud.className = "preview-uppies-cloud";
    cloud.alt = "";
    cloud.draggable = false;
    cloud.decoding = "async";
    cloud.setAttribute("aria-hidden", "true");
    cloud.src = assetUrl("uppies/Uppies-tail-right.svg");
    this.container.appendChild(cloud);
    this.uppiesCloud = cloud;
    this.uppiesCloudTail = "right";
    const heart = document.createElement("img");
    heart.className = "preview-uppies-heart";
    heart.alt = "";
    heart.draggable = false;
    heart.decoding = "async";
    heart.setAttribute("aria-hidden", "true");
    heart.src = assetUrl("uppies/Happy-heart.svg");
    this.container.appendChild(heart);
    this.uppiesHeart = heart;

    const renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
      powerPreference: "low-power",
    });
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.setPixelRatio(PREVIEW_PIXEL_RATIO);
    renderer.setSize(width, height, false);
    this.renderer = renderer;

    const scene = new THREE.Scene();
    this.scene = scene;
    const camera = new THREE.PerspectiveCamera(26, width / height, 0.1, 80);
    this.camera = camera;

    const actor = new THREE.Group();
    actor.add(asset.root);
    scene.add(actor);
    this.actor = actor;

    const shadowTexture = makeShadowTexture();
    this.shadowTexture = shadowTexture;
    const shadowMaterial = new THREE.MeshBasicMaterial({
      map: shadowTexture,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
      toneMapped: false,
    });
    const shadow = new THREE.Mesh(new THREE.CircleGeometry(0.75, 40), shadowMaterial);
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.set(0, 0.012, 0.04);
    scene.add(shadow);
    this.shadow = shadow;
    this.shadowMaterial = shadowMaterial;

    this.mixer = new THREE.AnimationMixer(asset.model);
    this.idleAction = this.mixer.clipAction(asset.clips.idle);
    this.walkAction = this.mixer.clipAction(asset.clips.walk);
    this.runAction = this.mixer.clipAction(asset.clips.run);
    this.idleAction.play();
    this.walkAction.play();
    this.runAction.play();
    this.walkAction.paused = true;
    this.runAction.paused = true;

    asset.uniforms.blink.value = 0;
    asset.uniforms.gaze.value.set(0, 0);

    // Same contract as the overlay rig: every reaction composes from the clean
    // mixer pose, so the procedural root offsets, scale and rotations applied by
    // the collar carry (and the other reactions) must be undone before each
    // mixer sample instead of accumulating frame over frame.
    const bones = asset.bones;
    this.controlled = Array.from(
      new Set(
        [
          bones.root,
          bones.body,
          bones.head,
          bones.tail,
          bones.hair,
          bones.sprout,
          ...bones.arms,
          ...bones.legs.flatMap((leg) => [leg.thigh, leg.shin, leg.shoe]),
        ].filter((bone): bone is THREE.Object3D => bone !== null),
      ),
    );
    this.restQuats = this.controlled.map((bone) => bone.quaternion.clone());
    this.rootRestPos = bones.root.position.clone();
    this.rootRestScale = bones.root.scale.clone();

    // The reactions gallery plays the exact same procedural choreography and
    // particle layer as the desktop overlay, here on the preview stage.
    const armLeft = asset.bones.arms.find((bone) => bone.name === "Arm1") ?? asset.bones.arms[0];
    const armRight =
      asset.bones.arms.find((bone) => bone.name === "Arm-1") ?? asset.bones.arms[1] ?? asset.bones.arms[0];
    if (armLeft && armRight) {
      const armRestQuats: Record<ArmSide, THREE.Quaternion> = {
        left: armLeft.quaternion.clone(),
        right: armRight.quaternion.clone(),
      };
      this.choreographer = new ReactionChoreographer({
        bones: asset.bones,
        armLeft,
        armRight,
        armRestQuats,
        shoeCenters: asset.shoeProps.map(
          (prop) => (prop.userData.restCenter as THREE.Vector3 | undefined)?.clone() ?? new THREE.Vector3(),
        ),
      });
    }
    this.reactionEffects = new ReactionEffects(actor);
    this.carryGlove = new CarryGlove(actor);
    this.shoeProp = new ShoeProp(actor, asset.shoeProps);
    if (this.idleAction && this.walkAction && this.runAction) {
      this.riceMeal = new RiceMealController({
        model: asset.model,
        mixer: this.mixer,
        requestClip: asset.clips.riceRequest,
        thanksClip: asset.clips.riceThanks,
        baseActions: [this.idleAction, this.walkAction, this.runAction],
        faceState: {
          face: asset.faceMaterial,
          baseMap: asset.baseFaceMap,
          lashes: asset.lashes,
          amount: asset.uniforms.blink,
          lidUniform: asset.lidUniform,
          faces: asset.faces,
          gaze: asset.uniforms.gaze,
        },
      });
    }

    this.updateCamera();
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(this.container);
  }

  private resize(): void {
    if (!this.renderer || !this.camera) return;
    const width = Math.max(200, this.container.clientWidth);
    const height = Math.max(160, this.container.clientHeight);
    this.renderer.setPixelRatio(PREVIEW_PIXEL_RATIO);
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.updateCamera();
  }

  private updateCamera(): void {
    if (!this.camera) return;
    const aspect = this.camera.aspect || 2;
    const baseView = 2.95 * Math.max(1, 1.2 / Math.max(aspect, 0.5));
    // The gallery's "Grab & carry" preview widens and tilts up a little so the
    // hoisted character and the glove pinching her stay inside the stage.
    const viewHeight = baseView * (1 + 0.2 * this.carryView);
    this.viewHeight = viewHeight;
    const halfFov = THREE.MathUtils.degToRad(this.camera.fov / 2);
    const distance = viewHeight / (2 * Math.tan(halfFov));
    const targetY = CHARACTER_WORLD_HEIGHT * 0.5 - 0.02 + 0.34 * this.carryView;
    const elevation = 0.1;
    this.camera.position.set(
      0,
      targetY + Math.sin(elevation) * distance,
      Math.cos(elevation) * distance,
    );
    this.camera.lookAt(0, targetY, 0);
    this.camera.near = Math.max(0.1, distance * 0.05);
    this.camera.far = distance * 4 + 10;
    this.camera.updateProjectionMatrix();
  }

  setMode(mode: PreviewMode): void {
    this.mode = mode;
  }

  /** Play one of the interactive reactions on the preview stage. */
  playReaction(id: GalleryReaction): void {
    const spec = GALLERY_REACTIONS.find((item) => item.id === id);
    if (!spec) return;
    this.updateUppiesPreviewArt("off");
    if (id !== "rice") {
      this.riceMeal?.cancel();
      this.currentFace = "__unset__";
    }
    this.choreographer?.reset();
    const base = {
      id,
      kind: "slapLeft" as ReactionKind,
      hand: null as ReactionHand | null,
      tier: 0,
      drag: false,
      holdMs: 0,
      durationMs: spec.durationMs,
      yaw: 0,
      aimX: 0,
      aimY: 0,
      shoeLeg: 0,
      shoeSlots: [
        { out: false, dx: 0, dy: FLOOR_DY_M },
        { out: false, dx: 0, dy: FLOOR_DY_M },
      ],
      elapsedMs: 0,
    };
    switch (id) {
      case "slapLeft":
        // Target up-left of her: she turns toward it and swats across with her
        // left hand, the near arm the camera sees (the default overlay layout).
        this.reaction = { ...base, kind: "slapLeft", hand: "left", yaw: -Math.PI * 0.24, aimX: -0.5, aimY: 0.22 };
        break;
      case "slapRight":
        // Mirrored: target up-right, right hand on the camera side doing the backhand.
        this.reaction = { ...base, kind: "slapRight", hand: "right", yaw: Math.PI * 0.24, aimX: 0.5, aimY: 0.22 };
        break;
      case "shoeThrow":
        this.reaction = {
          ...base,
          kind: "shoeThrow",
          hand: "left",
          yaw: Math.PI * 0.16,
          aimX: 1.0,
          aimY: 0.1,
          shoeLeg: 0,
          shoeSlots: [
            { out: true, dx: 1.0, dy: FLOOR_DY_M },
            { out: false, dx: 0, dy: FLOOR_DY_M },
          ],
        };
        break;
      case "shoePickup":
        this.reaction = {
          ...base,
          kind: "shoePickup",
          yaw: 0,
          aimX: 0,
          aimY: FLOOR_DY_M,
          shoeLeg: 0,
          shoeSlots: [
            { out: true, dx: 0, dy: FLOOR_DY_M },
            { out: false, dx: 0, dy: FLOOR_DY_M },
          ],
        };
        break;
      case "catch":
        this.reaction = { ...base, kind: "catch", hand: "both", aimY: 0.44 };
        break;
      case "swipeUp":
        this.reaction = { ...base, kind: "swipeUp", hand: "left", tier: 3, yaw: Math.PI * 0.1 };
        break;
      case "swipeDown":
        this.reaction = { ...base, kind: "swipeDown", hand: "right", tier: 3, yaw: -Math.PI * 0.1 };
        break;
      case "carry":
        // White-glove collar carry: pinch her hair top, hoist her to dangle,
        // then let go for the fall, dazed splat and get-up.
        this.reaction = {
          ...base,
          kind: "carry",
          drag: true,
          holdMs: 1100,
          durationMs: spec.durationMs,
          yaw: 0,
        };
        break;
      case "grab":
        // Grab & haul: the grip sits to her left, so she faces the pointer and
        // leans away to haul it against the drag (the Pull-Reference pose)
        // until the timeline lets go and she rebalances.
        this.reaction = {
          ...base,
          kind: "grab",
          drag: true,
          holdMs: Math.max(400, spec.durationMs - 550),
          durationMs: spec.durationMs,
          yaw: -1.05,
          aimX: -0.62,
          aimY: -0.04,
        };
        break;
      case "steal":
        // Mischievous cursor steal: the pointer sits hugged against her chest,
        // just inside her mittens, while she skips off with a smug grin.
        this.reaction = { ...base, kind: "steal", yaw: 0, aimX: -0.11, aimY: 0.41 };
        break;
      case "uppies":
        // Played directly through poseUppies in frame() as an ask → call →
        // happy → skip sequence, with the supplied bubble/heart artwork.
        this.uppiesReleaseVariation = makeUppiesReleaseVariation();
        this.reaction = { ...base, yaw: 0 };
        break;
      case "dizzy":
        this.reaction = { ...base, kind: "dizzy" };
        break;
      case "rice":
        // Rice bowl idle: ask with the empty bowl, then the gallery auto-serves
        // one left-click feed so the full serve -> hop -> six bites -> empty
        // bowl sequence previews without input.
        this.riceMeal?.cancel();
        this.riceMeal?.begin();
        this.reaction = { ...base, durationMs: RICE_PREVIEW_DURATION_MS, yaw: 0 };
        break;
    }
    this.reactionYaw = this.actor ? this.actor.rotation.y : 0;
  }

  private pxPerWorld(): number {
    const height = this.container.clientHeight || 270;
    return height / Math.max(0.1, this.viewHeight);
  }

  /** Suspend rendering when the window is hidden/minimized or the preview is
   * scrolled out of view; resuming restarts the frame clock without a jump. */
  setActive(active: boolean): void {
    if (this.active === active) return;
    this.active = active;
    if (!active) {
      if (this.raf) cancelAnimationFrame(this.raf);
      this.raf = 0;
      return;
    }
    this.lastTime = performance.now();
    this.lastRenderTime = 0;
    this.schedule();
  }

  private schedule(): void {
    if (this.disposed || !this.active || this.raf) return;
    this.raf = requestAnimationFrame((ts) => this.frame(ts));
  }

  private frame(timestamp: number): void {
    this.raf = 0;
    if (this.disposed || !this.active) return;
    if (!this.renderer || !this.scene || !this.camera || !this.mixer || !this.asset) return;
    this.schedule();

    const interval = 1000 / PREVIEW_FPS;
    if (timestamp - this.lastRenderTime < interval - 1) return;
    this.lastRenderTime = timestamp;

    const dt = clamp((timestamp - this.lastTime) / 1000, 0, 0.05);
    this.lastTime = timestamp;
    this.timeline += dt;

    const wantCarryView = this.reaction && this.reaction.kind === "carry" ? 1 : 0;
    this.carryView = damp(this.carryView, wantCarryView, 5, dt);
    if (Math.abs(this.carryView - this.appliedCarryView) > 0.0005) {
      this.appliedCarryView = this.carryView;
      this.updateCamera();
    }

    // The Rice-Meal controller advances the mixer itself; skip the normal
    // locomotion/procedural pose and face writes while it owns the stage.
    if (this.reaction?.id === "rice" && this.riceMeal) {
      const rice = this.reaction;
      rice.elapsedMs += dt * 1000;
      if (rice.elapsedMs >= RICE_PREVIEW_FEED_AT_MS) this.riceMeal.feed();
      this.reactionYaw = damp(this.reactionYaw, 0, 14, dt);
      if (this.actor) this.actor.rotation.y = this.reactionYaw;
      this.currentFace = "__unset__";
      this.riceMeal.update(dt);
      if (this.shadow) {
        this.shadow.scale.set(1, 1, 1);
        if (this.shadowMaterial) this.shadowMaterial.opacity = 0.62;
      }
      if (rice.elapsedMs >= rice.durationMs) {
        this.riceMeal.cancel();
        this.reaction = null;
      }
      this.renderer.render(this.scene, this.camera);
      return;
    }

    const wantMoving = this.mode === "idle" ? 0 : 1;
    const wantRunning = this.mode === "run" ? 1 : 0;
    this.modeBlend = damp(this.modeBlend, wantMoving, 6.5, dt);
    this.runBlend = damp(this.runBlend, wantRunning, 5.5, dt);
    const movingBlend = this.modeBlend;
    const runningBlend = this.runBlend * this.modeBlend;

    const cycleRate = this.mode === "run" ? 1.12 : 0.88;
    if (movingBlend > 0.01) {
      this.phase = (this.phase + dt * cycleRate) % 1;
    }

    const idleWeight = 1 - movingBlend;
    const walkWeight = movingBlend * (1 - runningBlend);
    const runWeight = movingBlend * runningBlend;

    const bones = this.asset.bones;
    // Undo the previous frame's procedural offsets before sampling the clips.
    for (let i = 0; i < this.controlled.length; i += 1) {
      this.controlled[i].quaternion.copy(this.restQuats[i]);
    }
    bones.root.position.copy(this.rootRestPos);
    bones.root.scale.copy(this.rootRestScale);

    if (this.idleAction && this.walkAction && this.runAction) {
      this.idleAction.setEffectiveWeight(idleWeight);
      this.walkAction.setEffectiveWeight(walkWeight);
      this.runAction.setEffectiveWeight(runWeight);
      this.walkAction.paused = true;
      this.runAction.paused = true;
      this.walkAction.time = this.phase * this.asset.clips.walk.duration;
      this.runAction.time = this.phase * this.asset.clips.run.duration;
    }

    this.mixer.update(dt);
    // Remember the clean mixer pose for the next frame's reset.
    for (let i = 0; i < this.controlled.length; i += 1) {
      this.restQuats[i].copy(this.controlled[i].quaternion);
    }
    this.rootRestPos.copy(bones.root.position);

    const t = this.timeline;
    bones.head.rotation.y += Math.sin(t * 0.62 + 0.5) * 0.09;
    bones.head.rotation.x += Math.sin(t * 0.5) * 0.035 + runningBlend * 0.035;
    bones.head.rotation.z += Math.sin(t * 0.37 + 1.2) * 0.022;
    bones.tail.rotation.y += Math.sin(t * 1.9) * 0.13 + runningBlend * 0.1 * Math.sin(this.phase * TAU + 0.5);
    bones.tail.rotation.x += runningBlend * 0.08 * Math.sin(this.phase * TAU * 2 + 0.8);

    // Reactions gallery playback (or the gentle idle sway when nothing plays).
    const reaction = this.reaction;
    let uppiesArtPhase: UppiesPhase = "off";
    let targetYaw = Math.sin(t * 0.46) * 0.24;
    if (reaction) {
      reaction.elapsedMs += dt * 1000;
      const progress = clamp(reaction.elapsedMs / reaction.durationMs, 0, 1);
      const held = reaction.drag && reaction.elapsedMs < reaction.holdMs;
      targetYaw = reaction.yaw;
      if (reaction.id === "uppies") {
        const beat = uppiesPreviewAt(reaction.elapsedMs);
        const elapsedSec = reaction.elapsedMs / 1000;
        const totalSec = reaction.durationMs / 1000;
        const blend = Math.min(
          smoothRamp(elapsedSec / 0.18),
          smoothRamp((totalSec - elapsedSec) / 0.22),
        );
        this.choreographer?.poseUppies(
          beat.phase,
          blend,
          beat.phaseElapsedMs / 1000,
          1,
          this.uppiesReleaseVariation,
        );
        this.reactionLift = 0;
        this.reactionExpression = beat.expression;
        this.carryGlove?.update(null);
        this.shoeProp?.update(null);
        this.reactionEffects?.update({
          kind: null,
          progress: 0,
          elapsedMs: 0,
          durationMs: 1,
          sit: 0,
          impact: null,
          yaw: 0,
          motionScale: 1,
          carry: null,
        });
        uppiesArtPhase = beat.phase;
      } else if (this.choreographer) {
        const pxPerWorld = this.pxPerWorld();
        const hLen = Math.max(1e-3, Math.hypot(reaction.aimX, reaction.aimY));
        const pullHeading = { x: -reaction.aimX / hLen, y: -reaction.aimY / hLen };
        const result = this.choreographer.apply({
          kind: reaction.kind,
          hand: reaction.hand,
          tier: reaction.tier,
          held,
          drag: reaction.drag,
          progress,
          elapsedMs: reaction.elapsedMs,
          durationMs: reaction.durationMs,
          aimDxPx: reaction.aimX * pxPerWorld,
          aimDyPx: reaction.aimY * pxPerWorld,
          pxPerWorld,
          dragVelX: 0,
          dragVelY: 0,
          pullHeading,
          pullSpeed: held ? pxPerWorld * 1.6 : 0,
          pullReversal: 0,
          motionScale: 1,
          dt,
          shoeLeg: reaction.shoeLeg,
          shoes: reaction.shoeSlots.map((slot) => ({
            out: slot.out,
            dxPx: slot.dx * pxPerWorld,
            dyPx: slot.dy * pxPerWorld,
          })),
        });
        this.reactionLift = result.lift;
        this.reactionExpression = result.expression;
        this.reactionEffects?.update({
          kind: reaction.kind,
          progress,
          elapsedMs: reaction.elapsedMs,
          durationMs: reaction.durationMs,
          sit: result.dizzySit,
          impact: result.impact,
          yaw: reaction.yaw,
          motionScale: 1,
          carry: result.carryFx,
          pullSweat: result.pullSweat,
          pullSideX: pullHeading.x,
        });
        this.carryGlove?.update(result.carryGlove);
        this.shoeProp?.update(result.shoeProps);
      }
      if (progress >= 1) this.reaction = null;
    } else {
      this.reactionLift = 0;
      this.reactionExpression = null;
      this.carryGlove?.update(null);
      this.shoeProp?.update(null);
      this.reactionEffects?.update({
        kind: null,
        progress: 0,
        elapsedMs: 0,
        durationMs: 1,
        sit: 0,
        impact: null,
        yaw: 0,
        motionScale: 1,
        carry: null,
      });
    }
    this.updateUppiesPreviewArt(uppiesArtPhase);
    this.reactionYaw = damp(this.reactionYaw, targetYaw, reaction ? 14 : 6, dt);
    if (this.actor) this.actor.rotation.y = this.reactionYaw;

    // Blink + gaze shader, mirroring the desktop companion's facial rig.
    const baseBlink = clamp(bones.blink.position.x, 0, 1);
    let procedural = 0;
    if (timestamp >= this.nextBlinkAt) {
      this.blinkStartedAt = timestamp;
      this.nextBlinkAt = timestamp + 2300 + Math.random() * 3000;
    }
    if (this.blinkStartedAt >= 0) {
      const u = (timestamp - this.blinkStartedAt) / 165;
      if (u >= 1) this.blinkStartedAt = -1;
      else procedural = Math.pow(Math.sin(Math.PI * clamp(u, 0, 1)), 0.8);
    }
    const faceRequested = this.reactionExpression;
    const faceName = faceRequested && this.asset.faces[faceRequested] ? faceRequested : "";
    if (faceName !== this.currentFace) {
      this.currentFace = faceName;
      this.asset.faceMaterial.map = faceName ? this.asset.faces[faceName] : this.asset.baseFaceMap;
    }
    const expressionActive = faceName !== "";
    // Mirror the overlay rig: the mischievous, whistling and Uppies open-eyed
    // faces blink with their matching closed-eye maps, while the other
    // expression maps hold their eyes open.
    const specialFace =
      faceName === "smirk" ||
      faceName === "whistle" ||
      faceName === "uppies" ||
      faceName === "uppiesWait";
    const blinkTexture = specialFace ? this.asset.faces[`${faceName}Blink`] : undefined;
    const blink = expressionActive && !specialFace ? 0 : clamp(1 - (1 - baseBlink) * (1 - procedural), 0, 1);
    this.asset.uniforms.blink.value = blink;
    this.asset.uniforms.time.value = this.timeline;
    this.asset.uniforms.dizzy.value = faceName === "dizzy" || faceName === "dizzy2" ? 1 : 0;
    this.asset.uniforms.dizzyVariant.value = faceName === "dizzy2" ? 1 : 0;
    this.asset.lidUniform.value = blinkTexture ?? this.asset.lids;
    if (expressionActive) {
      this.asset.uniforms.gaze.value.set(0, 0);
    } else {
      this.asset.uniforms.gaze.value.set(Math.sin(t * 0.52) * 0.42, Math.sin(t * 0.4 + 0.7) * 0.14);
    }
    if (this.asset.lashes) this.asset.lashes.visible = !expressionActive && blink < 0.35;

    // A soft highlight glint on the glass stage shadow while hopping in run
    // mode; the shadow shrinks and fades while she is carried in the gallery.
    if (this.shadow) {
      const lift = clamp(this.reactionLift, 0, 1);
      const s = (1 + runningBlend * 0.05 * Math.abs(Math.sin(this.phase * TAU * 2))) * (1 - 0.4 * lift);
      this.shadow.scale.set(s, s, 1);
      if (this.shadowMaterial) this.shadowMaterial.opacity = 0.62 * (1 - 0.65 * lift);
    }

    this.renderer.render(this.scene, this.camera);
  }

  /** Position the supplied Uppies bubble/heart over the gallery stage character. */
  private updateUppiesPreviewArt(phase: UppiesPhase): void {
    const cloud = this.uppiesCloud;
    const heart = this.uppiesHeart;
    if (!cloud || !heart) return;
    const art = uppiesOverlayArt(phase);
    if (!art.cloud && !art.heart) {
      cloud.classList.remove("is-visible");
      heart.classList.remove("is-visible");
      return;
    }
    if (!this.camera) return;
    const width = this.container.clientWidth;
    const height = this.container.clientHeight;
    if (width <= 0 || height <= 0) return;
    this.camera.updateMatrixWorld();
    const crown = new THREE.Vector3(0, 2.16, 0).project(this.camera);
    if (!Number.isFinite(crown.x) || !Number.isFinite(crown.y)) return;
    const head = {
      x: (crown.x * 0.5 + 0.5) * width,
      y: (1 - (crown.y * 0.5 + 0.5)) * height,
      halfWidth: clamp(width * 0.13, 30, 66),
    };
    const bounds = { left: 0, top: 0, right: width, bottom: height };
    if (art.cloud) {
      const placed = placeUppiesCloud(
        head,
        bounds,
        Math.min(UPPIES_CLOUD_WIDTH, width * 0.32),
      );
      if (placed) {
        if (this.uppiesCloudTail !== placed.tail) {
          this.uppiesCloudTail = placed.tail;
          cloud.dataset.tail = placed.tail;
          cloud.src = assetUrl(
            placed.tail === "left" ? "uppies/Uppies-tail-left.svg" : "uppies/Uppies-tail-right.svg",
          );
        }
        cloud.style.left = `${placed.left.toFixed(2)}px`;
        cloud.style.top = `${placed.top.toFixed(2)}px`;
        cloud.style.width = `${placed.width.toFixed(2)}px`;
        cloud.style.height = `${placed.height.toFixed(2)}px`;
        cloud.classList.add("is-visible");
      } else {
        cloud.classList.remove("is-visible");
      }
    } else {
      cloud.classList.remove("is-visible");
    }
    if (art.heart) {
      const placed = placeUppiesHeart(
        head,
        bounds,
        Math.min(UPPIES_HEART_WIDTH, width * 0.16),
      );
      if (placed) {
        heart.style.left = `${placed.left.toFixed(2)}px`;
        heart.style.top = `${placed.top.toFixed(2)}px`;
        heart.style.width = `${placed.width.toFixed(2)}px`;
        heart.style.height = `${placed.height.toFixed(2)}px`;
        heart.classList.add("is-visible");
      } else {
        heart.classList.remove("is-visible");
      }
    } else {
      heart.classList.remove("is-visible");
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.riceMeal?.dispose();
    this.riceMeal = null;
    if (this.mixer && this.asset) {
      this.mixer.stopAllAction();
      this.mixer.uncacheRoot(this.asset.model);
    }
    if (this.shadow) {
      this.shadow.geometry.dispose();
      const material = this.shadow.material;
      if (Array.isArray(material)) material.forEach((m) => m.dispose());
      else material.dispose();
    }
    this.shadowTexture?.dispose();
    this.shadowMaterial = null;
    this.reactionEffects?.dispose();
    this.reactionEffects = null;
    this.carryGlove?.dispose();
    this.carryGlove = null;
    this.shoeProp?.dispose();
    this.shoeProp = null;
    this.uppiesCloud?.remove();
    this.uppiesCloud = null;
    this.uppiesHeart?.remove();
    this.uppiesHeart = null;
    this.choreographer = null;
    this.reaction = null;
    if (this.renderer) {
      this.renderer.dispose();
      try {
        this.renderer.forceContextLoss();
      } catch {
        // Context already gone.
      }
    }
    if (this.asset) {
      disposeCharacterAsset(this.asset);
      this.asset = null;
    }
    this.canvas?.remove();
    this.canvas = null;
    this.renderer = null;
    this.scene = null;
    this.camera = null;
    this.actor = null;
    this.shadow = null;
    this.mixer = null;
  }
}
