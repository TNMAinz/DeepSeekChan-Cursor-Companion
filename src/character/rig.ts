import * as THREE from "three";
import type { CharacterAsset } from "./assetLoader";
import { CHARACTER_WORLD_HEIGHT } from "./assetLoader";
import { CarryGlove } from "./carryGlove";
import { RiceMealController } from "./riceMeal";
import { ReactionEffects } from "./reactionEffects";
import { ShoeProp } from "./shoeProp";
import { SHOE_HIT_PLANE_Z, ReactionChoreographer, shoeRestPlaneZ, type ArmSide } from "./reactionPose";
import type { Settings } from "./types";
import { clamp, lerp, type SimulationSnapshot } from "./simulation";
import {
  DEFAULT_UPPIES_RELEASE_VARIATION,
  makeUppiesReleaseVariation,
  type UppiesPhase,
  type UppiesReleaseVariation,
} from "./uppies";
import { WATCHING_WATCH_MS } from "./watching";

export const STAGE_CSS_SIZE = 420;
/**
 * Largest stage the rig grows to while shoes rest far from her or a thrown
 * shoe is flying to a distant click: the whole flight (character, launch,
 * clicked hit point and both floor landing spots) must fit inside the canvas
 * or the shoe would be clipped mid-air before it reaches the cursor.
 */
export const STAGE_MAX_CSS_SIZE = 2600;
/**
 * Upper bound for the WebGL backing store so huge far-throw stages stay light
 * on GPU memory. Normal play (up to ~1024 CSS px stages) keeps full native DPI
 * on 2× displays; only extreme cross-screen shoe throws are capped.
 */
const STAGE_BACKING_LIMIT = 2048;
/** Margin kept around the character anchor inside the stage, logical CSS px. */
const STAGE_CHAR_MARGIN = 92;
/** Margin kept around resting shoes and the clicked throw target, logical CSS px. */
const STAGE_SHOE_MARGIN = 48;
const CAMERA_FOV = 26;
const CAMERA_ELEVATION = 0.11;
const TAU = Math.PI * 2;

/** True when a wrapping 0..1 gait phase passes a footfall marker. */
function crossedMarker(previous: number, current: number, marker: number): boolean {
  if (current < previous) {
    return marker > previous || marker <= current;
  }
  return previous < marker && marker <= current;
}

function makeRadialTexture(size = 128, inner = "rgba(5, 13, 28, 0.62)", outer = "rgba(5, 13, 28, 0)"): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    gradient.addColorStop(0, inner);
    gradient.addColorStop(0.55, "rgba(5, 13, 28, 0.28)");
    gradient.addColorStop(1, outer);
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, size, size);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function makeZTexture(): THREE.CanvasTexture {
  const size = 160;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.clearRect(0, 0, size, size);
    const gradient = ctx.createLinearGradient(0, 24, 0, 140);
    gradient.addColorStop(0, "#d9fbff");
    gradient.addColorStop(0.55, "#70dcff");
    gradient.addColorStop(1, "#2a8fe6");
    ctx.font = '900 132px "Segoe UI", "Arial Rounded MT Bold", sans-serif';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "rgba(4, 18, 40, 0.85)";
    ctx.lineWidth = 16;
    ctx.strokeText("Z", size / 2, size / 2 + 4);
    ctx.fillStyle = gradient;
    ctx.fillText("Z", size / 2, size / 2 + 4);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export interface RigRendererInfo {
  description: string;
}

/**
 * Owns the single Three.js renderer for the desktop overlay. The canvas is a
 * small transparent stage that is translated with CSS transforms; the rest of
 * the monitor-sized overlay window is untouched, fully transparent, click-through.
 */
export class CharacterRig {
  private canvas: HTMLCanvasElement;
  private asset: CharacterAsset;
  private settings: Settings;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private actor: THREE.Group;
  private mixer: THREE.AnimationMixer;
  private idleAction: THREE.AnimationAction;
  private walkAction: THREE.AnimationAction;
  private runAction: THREE.AnimationAction;

  private controlled: THREE.Object3D[];
  private restQuats: THREE.Quaternion[];
  private rootRestPos: THREE.Vector3;
  private rootRestScale: THREE.Vector3;
  private armLeft: THREE.Object3D;
  private armRight: THREE.Object3D;
  private armRestPositions: Record<ArmSide, THREE.Vector3>;
  private choreographer: ReactionChoreographer;
  private reactionEffects: ReactionEffects;
  private carryGlove: CarryGlove;
  private shoeProp: ShoeProp;
  private riceMeal: RiceMealController | null = null;
  private dizzySit = 0;
  private reactionLift = 0;
  private shadowBaseOpacity = 0.58;
  private uppiesBlend = 0;
  private uppiesLastPhase: UppiesPhase = "off";
  private uppiesPhaseStartedAt = 0;
  private uppiesReleaseVariation: UppiesReleaseVariation = DEFAULT_UPPIES_RELEASE_VARIATION;
  private watchingBlend = 0;
  private watchingPoseElapsed = 0;

  private phase = 0;
  private timeline = 0;
  private footstepCount = 0;
  private pixelRatio = -1;
  private currentOpacity = -1;
  private currentExpression = "__unset__";
  private monitorScale = 1;
  private stageSize = STAGE_CSS_SIZE;
  private stageOffsetX = 0;
  private stageOffsetY = 0;

  private nextBlinkAt = 0;
  private blinkStartedAt = -1;
  private blinkDurationMs = 165;

  // Particle layers
  private shadow: THREE.Mesh;
  private shadowMaterial: THREE.MeshBasicMaterial;
  private zSprites: THREE.Sprite[] = [];
  private zMaterials: THREE.SpriteMaterial[] = [];
  private particleTextures: THREE.Texture[] = [];
  private stageTextures: THREE.Texture[] = [];

  constructor(canvas: HTMLCanvasElement, asset: CharacterAsset, settings: Settings, monitorScale: number) {
    this.canvas = canvas;
    this.asset = asset;
    this.settings = settings;
    this.monitorScale = Math.max(0.5, monitorScale || 1);

    // MSAA costs ~4× the framebuffer bandwidth. On ≥1.5× DPI displays the
    // physical pixels are already small enough that edge stair-stepping is
    // barely visible without it, so skip MSAA there to protect 120 FPS at High
    // resolution; 1× / 1.25× displays keep MSAA for clean silhouettes.
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: this.monitorScale < 1.5,
      premultipliedAlpha: true,
      powerPreference: "high-performance",
      preserveDrawingBuffer: false,
    });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.autoClear = true;
    canvas.style.width = `${STAGE_CSS_SIZE}px`;
    canvas.style.height = `${STAGE_CSS_SIZE}px`;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(CAMERA_FOV, 1, 0.1, 120);
    this.actor = new THREE.Group();
    this.actor.name = "DeepSeekChanActor";
    this.actor.add(asset.root);
    this.scene.add(this.actor);

    // Soft contact shadow, tinted to stay transparent outside the ellipse.
    const shadowTexture = makeRadialTexture(128);
    this.stageTextures.push(shadowTexture);
    this.shadowMaterial = new THREE.MeshBasicMaterial({
      map: shadowTexture,
      transparent: true,
      opacity: 0.58,
      depthWrite: false,
      toneMapped: false,
    });
    this.shadow = new THREE.Mesh(new THREE.CircleGeometry(0.72, 40), this.shadowMaterial);
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.position.set(0, 0.012, 0.04);
    this.shadow.renderOrder = 0;
    this.scene.add(this.shadow);

    // Sleep "Z" indicators share the same transparent canvas; dizzy stars and
    // impact dust live in the shared ReactionEffects layer.
    const zTexture = makeZTexture();
    this.particleTextures.push(zTexture);
    for (let i = 0; i < 3; i += 1) {
      const material = new THREE.SpriteMaterial({
        map: zTexture,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        opacity: 0,
        toneMapped: false,
      });
      const sprite = new THREE.Sprite(material);
      sprite.visible = false;
      sprite.renderOrder = 12 + i;
      this.zMaterials.push(material);
      this.zSprites.push(sprite);
      this.scene.add(sprite);
    }
    this.reactionEffects = new ReactionEffects(this.actor);
    this.carryGlove = new CarryGlove(this.actor);

    // Shared skeletal actions.
    this.mixer = new THREE.AnimationMixer(asset.model);
    this.idleAction = this.mixer.clipAction(asset.clips.idle);
    this.walkAction = this.mixer.clipAction(asset.clips.walk);
    this.runAction = this.mixer.clipAction(asset.clips.run);
    this.idleAction.play();
    this.walkAction.play();
    this.runAction.play();
    this.walkAction.paused = true;
    this.runAction.paused = true;

    const bones = asset.bones;
    // The dress is bound to Body (see connectDressToBody) so every cloth layer
    // moves as one piece; the source Skirt bone is intentionally not animated.
    this.controlled = [
      bones.root,
      bones.body,
      bones.head,
      bones.tail,
      bones.hair,
      bones.sprout,
      ...bones.arms,
      ...bones.legs.flatMap((leg) => [leg.thigh, leg.shin, leg.shoe]),
    ].filter((bone): bone is THREE.Object3D => bone !== null);
    this.controlled = Array.from(new Set(this.controlled));
    this.restQuats = this.controlled.map((bone) => bone.quaternion.clone());
    this.rootRestPos = bones.root.position.clone();
    this.rootRestScale = bones.root.scale.clone();
    this.armLeft = bones.arms.find((bone) => bone.name === "Arm1") ?? bones.arms[0];
    this.armRight = bones.arms.find((bone) => bone.name === "Arm-1") ?? bones.arms[1] ?? bones.arms[0];
    const armRestQuats = {
      left: this.armLeft.quaternion.clone(),
      right: this.armRight.quaternion.clone(),
    };
    this.armRestPositions = {
      left: this.armLeft.position.clone(),
      right: this.armRight.position.clone(),
    };
    this.choreographer = new ReactionChoreographer({
      bones,
      armLeft: this.armLeft,
      armRight: this.armRight,
      armRestQuats,
      shoeCenters: asset.shoeProps.map(
        (prop) => (prop.userData.restCenter as THREE.Vector3 | undefined)?.clone() ?? new THREE.Vector3(),
      ),
    });
    this.shoeProp = new ShoeProp(this.actor, asset.shoeProps);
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

    this.nextBlinkAt = performance.now() + 2100 + Math.random() * 1600;
    this.applySettings(settings, monitorScale);
  }

  /** Consume pending footstep triggers for synthesized movement audio. */
  consumeFootsteps(): number {
    const count = this.footstepCount;
    this.footstepCount = 0;
    return count;
  }

  get rendererInfo(): RigRendererInfo {
    const gl = this.renderer.getContext();
    const version = this.renderer.capabilities.isWebGL2 ? "WebGL2" : "WebGL1";
    let rendererName = "GPU";
    try {
      const ext = gl.getExtension("WEBGL_debug_renderer_info");
      if (ext) {
        const raw = gl.getParameter(ext.UNMASKED_RENDERER_WEBGL);
        if (typeof raw === "string" && raw.length > 0) rendererName = raw;
      }
    } catch {
      // Renderer identification is diagnostic only.
    }
    return { description: `${version} · ${rendererName}` };
  }

  setMonitorScale(scale: number): void {
    const next = Math.max(0.5, scale || 1);
    if (Math.abs(next - this.monitorScale) > 0.001) {
      this.monitorScale = next;
      this.updateRendererResolution();
    }
  }

  applySettings(settings: Settings, monitorScale?: number): void {
    this.settings = settings;
    if (monitorScale !== undefined) {
      this.monitorScale = Math.max(0.5, monitorScale || 1);
    }

    this.updateCamera();

    const opacity = clamp(settings.appearance.opacity, 0.25, 1);
    if (Math.abs(opacity - this.currentOpacity) > 0.0005) {
      this.currentOpacity = opacity;
      for (const material of this.asset.materials) {
        const nextTransparent = opacity < 0.999;
        if (material.transparent !== nextTransparent) {
          material.transparent = nextTransparent;
          material.needsUpdate = true;
        }
        material.opacity = opacity;
        material.depthWrite = !nextTransparent;
      }
      this.shadowBaseOpacity = 0.58 * (0.55 + 0.45 * opacity);
      this.shadowMaterial.opacity = this.shadowBaseOpacity;
    }

    this.updateRendererResolution();
  }

  private updateCamera(): void {
    const size = clamp(this.settings.appearance.characterSize, 80, 240);
    const pxPerWorld = size / CHARACTER_WORLD_HEIGHT;
    const viewHeight = this.stageSize / pxPerWorld;
    const halfFov = THREE.MathUtils.degToRad(CAMERA_FOV / 2);
    const distance = viewHeight / (2 * Math.tan(halfFov));
    const targetX = this.stageOffsetX / pxPerWorld;
    const targetY = CHARACTER_WORLD_HEIGHT * 0.5 - 0.02 - this.stageOffsetY / pxPerWorld;
    this.camera.aspect = 1;
    this.camera.near = Math.max(0.1, distance * 0.05);
    this.camera.far = distance * 4 + 10;
    this.camera.position.set(
      targetX,
      targetY + Math.sin(CAMERA_ELEVATION) * distance,
      Math.cos(CAMERA_ELEVATION) * distance,
    );
    this.camera.lookAt(targetX, targetY, 0);
    this.camera.updateProjectionMatrix();
  }

  private updateRendererResolution(): void {
    const quality = this.settings.performance.renderingQuality;
    const qualityFactor =
      quality === "low" ? 0.72 : quality === "medium" ? 0.9 : 1.0;
    const lowPowerFactor = this.settings.performance.lowPowerMode ? 0.86 : 1;
    const maxByStage = STAGE_BACKING_LIMIT / Math.max(1, this.stageSize);
    const ratio = Math.min(
      clamp(this.monitorScale * qualityFactor * lowPowerFactor, 0.6, 2.0),
      Math.max(0.6, maxByStage),
    );
    if (Math.abs(ratio - this.pixelRatio) > 0.001) {
      this.pixelRatio = ratio;
      this.renderer.setPixelRatio(ratio);
    }
    this.renderer.setSize(this.stageSize, this.stageSize, false);
  }

  private applyStage(size: number, offsetX: number, offsetY: number): void {
    if (size === this.stageSize && offsetX === this.stageOffsetX && offsetY === this.stageOffsetY) return;
    this.stageSize = size;
    this.stageOffsetX = offsetX;
    this.stageOffsetY = offsetY;
    this.canvas.style.width = `${size}px`;
    this.canvas.style.height = `${size}px`;
    this.updateRendererResolution();
    this.updateCamera();
  }

  /**
   * Position the transparent stage so the character's anchor matches local CSS
   * coords. While shoes rest far away or a thrown shoe flies to a distant click
   * the stage grows (up to STAGE_MAX_CSS_SIZE) and pans so she, the clicked hit
   * point and every landed shoe stay inside the rendered canvas.
   */
  place(snapshot: SimulationSnapshot): void {
    const anchorX = snapshot.local.charX;
    const anchorY = snapshot.local.charY;
    let size = STAGE_CSS_SIZE;
    let offsetX = 0;
    let offsetY = 0;
    if (snapshot.shoeOut || snapshot.reactionKind === "shoeThrow") {
      const m = Math.max(0.5, snapshot.scaleFactor);
      // Fit the character, every shoe that is out on the floor (each keeps its
      // own landing spot) and the clicked throw target (the shoe's hit point
      // is projected from that exact pixel, so it must lie inside the canvas).
      const outShoes = (
        snapshot.shoes?.length ? snapshot.shoes : [{ out: true, x: snapshot.shoeX, y: snapshot.shoeY }]
      ).filter((slot) => slot.out);
      let minX = 0;
      let maxX = 0;
      let minY = 0;
      let maxY = 0;
      const include = (x: number, y: number): void => {
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
        minY = Math.min(minY, y);
        maxY = Math.max(maxY, y);
      };
      for (const slot of outShoes) {
        include((slot.x - snapshot.monitorX) / m - anchorX, (slot.y - snapshot.monitorY) / m - anchorY);
      }
      if (snapshot.reactionKind === "shoeThrow") {
        include(
          (snapshot.reactionTargetX - snapshot.monitorX) / m - anchorX,
          (snapshot.reactionTargetY - snapshot.monitorY) / m - anchorY,
        );
      }
      const leftNeed = Math.max(STAGE_CHAR_MARGIN, -minX + STAGE_SHOE_MARGIN);
      const rightNeed = Math.max(STAGE_CHAR_MARGIN, maxX + STAGE_SHOE_MARGIN);
      const topNeed = Math.max(STAGE_CHAR_MARGIN, -minY + STAGE_SHOE_MARGIN);
      const bottomNeed = Math.max(STAGE_CHAR_MARGIN, maxY + STAGE_SHOE_MARGIN);
      const needed = Math.max(leftNeed + rightNeed, topNeed + bottomNeed);
      size = clamp(Math.ceil(needed / 20) * 20, STAGE_CSS_SIZE, STAGE_MAX_CSS_SIZE);
      const lim = Math.max(0, size / 2 - STAGE_CHAR_MARGIN);
      offsetX = clamp((rightNeed - leftNeed) / 2, -lim, lim);
      offsetY = clamp((bottomNeed - topNeed) / 2, -lim, lim);
    }
    this.applyStage(size, offsetX, offsetY);
    const left = Math.round(anchorX + offsetX - size / 2);
    const top = Math.round(anchorY + offsetY - size / 2);
    const transform = `translate3d(${left}px, ${top}px, 0)`;
    if (this.canvas.style.transform !== transform) {
      this.canvas.style.transform = transform;
    }
  }

  restart(): void {
    this.riceMeal?.cancel();
    this.phase = 0;
    this.timeline = 0;
    this.blinkStartedAt = -1;
    this.nextBlinkAt = performance.now() + 1400 + Math.random() * 1800;
    this.mixer.setTime(0);
    this.currentExpression = "__unset__";
    this.choreographer.reset();
    this.dizzySit = 0;
    this.reactionLift = 0;
    this.uppiesBlend = 0;
    this.uppiesLastPhase = "off";
    this.uppiesPhaseStartedAt = 0;
    this.uppiesReleaseVariation = DEFAULT_UPPIES_RELEASE_VARIATION;
    this.watchingBlend = 0;
    this.watchingPoseElapsed = 0;
    this.shadowMaterial.opacity = this.shadowBaseOpacity;
    this.applyStage(STAGE_CSS_SIZE, 0, 0);
  }

  updateAndRender(snapshot: SimulationSnapshot, dt: number, nowMs: number): void {
    const safeDt = clamp(dt, 0, 0.15);
    this.timeline += safeDt;

    // Rice bowl idle: the supplied RiceMeal controller advances the mixer and
    // owns the face/eyelid textures while the bowl, spoon, rice and heart play.
    const ricePhase = snapshot.ricePhase ?? "off";
    if (ricePhase !== "off" && this.riceMeal) {
      if (!this.riceMeal.active && ricePhase === "asking") this.riceMeal.begin();
      if (this.riceMeal.active) {
        if (ricePhase === "thanks") this.riceMeal.feed();
        this.actor.rotation.y = snapshot.yaw;
        this.uppiesBlend = 0;
        this.uppiesLastPhase = "off";
        this.watchingBlend = 0;
        this.watchingPoseElapsed = 0;
        this.reactionLift = 0;
        this.currentExpression = "__unset__";
        this.asset.uniforms.time.value = this.timeline;
        this.riceMeal.update(safeDt);
        this.reactionEffects.update({
          kind: null,
          progress: 0,
          elapsedMs: 0,
          durationMs: 1,
          sit: 0,
          impact: null,
          yaw: snapshot.yaw,
          motionScale: 1,
          carry: null,
        });
        this.carryGlove.update(null);
        this.shoeProp.update(null);
        this.shadow.scale.set(1, 1, 1);
        this.shadowMaterial.opacity = this.shadowBaseOpacity;
        this.renderer.render(this.scene, this.camera);
        return;
      }
    }
    if (this.riceMeal?.active) {
      this.riceMeal.cancel();
      this.currentExpression = "__unset__";
      this.uppiesBlend = 0;
      this.uppiesLastPhase = "off";
      this.watchingBlend = 0;
      this.watchingPoseElapsed = 0;
    }

    const behavior = this.settings.behavior;
    const performance = this.settings.performance;
    const reducedMotion = performance.reducedMotion;
    const motionScale = reducedMotion ? 0.45 : 1;
    const secondaryEnabled = behavior.secondaryAnimations;
    const secondaryScale = secondaryEnabled ? (reducedMotion ? 0.45 : 1) : 0;

    // 1. Locomotion blending: walk/run are phase-locked so footsteps never slide.
    const charSpeedDps = snapshot.charSpeedDps;
    const moving = snapshot.movingBlend;
    const running = snapshot.runningBlend;
    const speedForRate = Math.max(charSpeedDps, snapshot.pointerSpeedDps * 0.55, moving > 0.05 ? 22 : 0);
    const walkRate = clamp(speedForRate / 88, 0.55, 2.2);
    const runRate = clamp(speedForRate / 225, 0.6, 2.9);
    const cycleRate = lerp(walkRate, runRate, running);
    if (moving > 0.01) {
      const previousPhase = this.phase;
      this.phase = (this.phase + safeDt * cycleRate) % 1;
      if (moving > 0.2 && snapshot.sleepBlend < 0.5) {
        if (crossedMarker(previousPhase, this.phase, 0.25)) this.footstepCount += 1;
        if (crossedMarker(previousPhase, this.phase, 0.75)) this.footstepCount += 1;
      }
    }

    const idleWeight = 1 - moving;
    const walkWeight = moving * (1 - running);
    const runWeight = moving * running;

    // Undo the previous frame's procedural offsets, then let the mixer sample.
    for (let i = 0; i < this.controlled.length; i += 1) {
      this.controlled[i].quaternion.copy(this.restQuats[i]);
    }
    this.armLeft.position.copy(this.armRestPositions.left);
    this.armRight.position.copy(this.armRestPositions.right);
    this.asset.bones.root.position.copy(this.rootRestPos);
    this.asset.bones.root.scale.copy(this.rootRestScale);

    this.idleAction.setEffectiveWeight(idleWeight);
    this.walkAction.setEffectiveWeight(walkWeight);
    this.runAction.setEffectiveWeight(runWeight);
    this.walkAction.paused = true;
    this.runAction.paused = true;
    this.walkAction.time = this.phase * this.asset.clips.walk.duration;
    this.runAction.time = this.phase * this.asset.clips.run.duration;
    this.idleAction.timeScale = lerp(1, 0.32, snapshot.sleepBlend);

    this.mixer.update(safeDt);

    // Remember the clean mixer pose (never the procedural pose) for next frame.
    for (let i = 0; i < this.controlled.length; i += 1) {
      this.restQuats[i].copy(this.controlled[i].quaternion);
    }
    this.rootRestPos.copy(this.asset.bones.root.position);

    // 2. Gaze / head look-at.
    const bones = this.asset.bones;
    const root = bones.root;
    const head = bones.head;
    const tail = bones.tail;
    const hair = bones.hair;
    const sprout = bones.sprout;
    const legs = bones.legs;

    // Leg offsets are layered on top of the clean Idle/locomotion pose.
    // hipX < 0 swings a thigh forward, kneeX > 0 bends the knee; the shoe
    // cancels hip + knee so the sole stays level unless toeX adds a tilt.
    const poseLeg = (
      index: number,
      hipX: number,
      kneeX: number,
      options: { sideZ?: number; twistY?: number; toeX?: number } = {},
    ): void => {
      const leg = legs[index];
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
    };

    head.rotation.y += snapshot.headYaw;
    head.rotation.x += snapshot.headPitch;

    // 3. Sleep pose, breathing and playful idle.
    const sleep = snapshot.sleepBlend;
    if (sleep > 0.001) {
      const breath = Math.sin(this.timeline * 1.65);
      head.rotation.x += sleep * (0.15 + 0.018 * breath);
      head.rotation.z += sleep * (0.115 + 0.014 * Math.sin(this.timeline * 0.82));
      head.rotation.y += sleep * 0.045;
      // Whole-character slump/breath goes through the skeleton root so her
      // dress, tail, and legs stay attached to the leaning upper body.
      root.rotation.x += sleep * 0.035;
      root.position.y += sleep * (1.7 * breath - 1.4);
      tail.rotation.x += sleep * (-0.08 + 0.04 * Math.sin(this.timeline * 1.15));
      tail.rotation.y += sleep * 0.11 * Math.sin(this.timeline * 0.9);
    }

    const playful = snapshot.playfulBlend * (1 - sleep) * (reducedMotion ? 0.55 : 1);
    if (playful > 0.001) {
      const t = this.timeline;
      head.rotation.z += playful * 0.062 * Math.sin(t * 0.92);
      head.rotation.y += playful * 0.075 * Math.sin(t * 0.58 + 0.4);
      root.rotation.z += playful * 0.012 * Math.sin(t * 0.75);
      root.position.y += playful * 1.15 * Math.sin(t * 1.7);
      tail.rotation.y += playful * 0.22 * Math.sin(t * 2.15);
      tail.rotation.x += playful * 0.05 * Math.sin(t * 1.4 + 0.6);
      if (sprout) sprout.rotation.z += playful * 0.08 * Math.sin(t * 1.25);
      const kneeBounce = playful * 0.22 * Math.max(0, Math.sin(t * 1.7));
      for (let i = 0; i < legs.length; i += 1) {
        poseLeg(i, -kneeBounce * 0.45, kneeBounce);
      }
      if (hair) hair.rotation.z += playful * 0.035 * Math.sin(t * 0.75 + 0.9);
    }

    // 4. Interaction choreography: slaps/catch, white-hand pinch carry, swipes, dizzy sit.
    this.actor.rotation.y = snapshot.yaw;
    const kind = snapshot.reactionKind;
    const scaleFactor = Math.max(0.5, snapshot.scaleFactor);
    const shoeSlots = snapshot.shoes?.length === 2
      ? snapshot.shoes
      : [
          { out: snapshot.shoeOut, x: snapshot.shoeX, y: snapshot.shoeY },
          { out: false, x: snapshot.charX, y: snapshot.charY },
        ];
    const reaction = this.choreographer.apply({
      kind,
      hand: snapshot.reactionHand,
      tier: snapshot.reactionTier,
      held: snapshot.reactionHeld,
      drag: snapshot.reactionDrag,
      progress: snapshot.reactionProgress,
      elapsedMs: snapshot.reactionElapsed,
      durationMs: snapshot.reactionDuration,
      aimDxPx: (snapshot.reactionTargetX - snapshot.charX) / scaleFactor,
      aimDyPx: (snapshot.reactionTargetY - snapshot.charY) / scaleFactor,
      pxPerWorld: clamp(this.settings.appearance.characterSize, 80, 240) / CHARACTER_WORLD_HEIGHT,
      dragVelX: snapshot.pointerVelX,
      dragVelY: snapshot.pointerVelY,
      pullHeading: { x: snapshot.pullHeadingX, y: snapshot.pullHeadingY },
      pullSpeed: snapshot.pullSpeed,
      pullReversal: snapshot.pullReversal,
      motionScale,
      dt: safeDt,
      shoes: shoeSlots.map((slot, index) => ({
        out: slot.out,
        dxPx: (slot.x - snapshot.charX) / scaleFactor,
        dyPx: (slot.y - snapshot.charY) / scaleFactor,
        worldRest: slot.out
          ? this.unprojectScreenPoint(snapshot, slot.x, slot.y, shoeRestPlaneZ(index))
          : null,
      })),
      shoeLeg: snapshot.shoeLeg,
      aimWorld: kind === "shoeThrow" ? this.unprojectClickPoint(snapshot, SHOE_HIT_PLANE_Z) : null,
    });
    this.dizzySit = reaction.dizzySit;
    this.reactionLift = reaction.lift;

    // Uppies ask/call/happy/skip: raises and swings her mittens while the
    // matching drawn face and overlay art are active. Fade back smoothly so
    // releasing or returning to idle never snaps the arms down in one frame.
    const showUppies = snapshot.uppiesPhase !== "off" && kind === null;
    if (showUppies) {
      if (snapshot.uppiesPhase !== this.uppiesLastPhase) {
        this.uppiesLastPhase = snapshot.uppiesPhase;
        this.uppiesPhaseStartedAt = this.timeline;
        if (snapshot.uppiesPhase === "skip") {
          this.uppiesReleaseVariation = makeUppiesReleaseVariation();
        }
      }
    }
    const uppiesRate = showUppies ? 12 : 14;
    this.uppiesBlend += ((showUppies ? 1 : 0) - this.uppiesBlend) * (1 - Math.exp(-uppiesRate * safeDt));
    if (this.uppiesBlend < 0.002) {
      this.uppiesBlend = 0;
      this.uppiesLastPhase = "off";
    }
    if (this.uppiesBlend > 0.001 && this.uppiesLastPhase !== "off") {
      const phaseElapsed = Math.max(0, this.timeline - this.uppiesPhaseStartedAt);
      this.choreographer.poseUppies(
        this.uppiesLastPhase,
        this.uppiesBlend,
        phaseElapsed,
        motionScale,
        this.uppiesReleaseVariation,
      );
    }

    // Screen-watching idle: she sits in a bottom corner with her back to the
    // user and watches the display, following the screen with slow glances,
    // a lean-in peer, a point, and a cheek-rest. Standing back up blends out
    // over the last beat; another reaction interrupts it immediately.
    const watchingInterrupted =
      kind !== null || snapshot.uppiesPhase !== "off" || snapshot.ricePhase !== "off";
    if (watchingInterrupted) {
      this.watchingBlend = 0;
      this.watchingPoseElapsed = 0;
    } else {
      const showWatching = snapshot.watchingPhase === "watching";
      if (showWatching) this.watchingPoseElapsed = Math.max(0, snapshot.watchingElapsed);
      else if (this.watchingBlend > 0.001) this.watchingPoseElapsed += safeDt;
      const watchLeftS = WATCHING_WATCH_MS / 1000 - this.watchingPoseElapsed;
      const watchTarget = showWatching ? clamp(watchLeftS / 0.65, 0, 1) : 0;
      const watchRate = showWatching ? 5.2 : 9.5;
      this.watchingBlend +=
        (watchTarget - this.watchingBlend) * (1 - Math.exp(-watchRate * safeDt));
      if (this.watchingBlend < 0.002) {
        this.watchingBlend = 0;
        this.watchingPoseElapsed = 0;
      }
      if (this.watchingBlend > 0.001) {
        this.choreographer.poseWatching(this.watchingBlend, this.watchingPoseElapsed, motionScale);
      }
    }

    // 5. Secondary follow-through: tail, hair and sprout lag behind acceleration.
    if (secondaryScale > 0.001) {
      const accelX = snapshot.accelX / snapshot.scaleFactor;
      const accelY = snapshot.accelY / snapshot.scaleFactor;
      const lagX = clamp(-accelX * 0.000105, -0.32, 0.32) * secondaryScale;
      const lagY = clamp(accelY * 0.000085, -0.22, 0.22) * secondaryScale;
      tail.rotation.y += lagX;
      tail.rotation.x += lagY;
      if (hair) {
        hair.rotation.y += lagX * 0.52;
        hair.rotation.x += lagY * 0.5;
      }
      if (sprout) {
        sprout.rotation.z += lagX * 0.75;
        sprout.rotation.x += lagY * 0.6;
      }
      const runWind = running * secondaryScale * clamp(snapshot.pointerSpeedDps / 900, 0.35, 1);
      tail.rotation.x += runWind * 0.11 * Math.sin(this.phase * TAU * 2 + 0.7);
      tail.rotation.y += runWind * 0.12 * Math.sin(this.phase * TAU + 0.4);
      if (hair) hair.rotation.x += runWind * 0.045 * Math.sin(this.phase * TAU * 2 + 1.3);
    }

    // Keep gaze/reaction pose from twisting the neck unnaturally if extreme offsets stack.
    head.rotation.x = clamp(head.rotation.x, -0.65, 0.75);
    head.rotation.y = clamp(head.rotation.y, -0.9, 0.9);
    head.rotation.z = clamp(head.rotation.z, -0.55, 0.55);


    // 6. Face: expression texture, gaze shader, natural procedural blinks, eyelids.
    const faceRequested = reaction.expression ?? snapshot.expression;
    const faceName = faceRequested && this.asset.faces[faceRequested] ? faceRequested : "";
    if (faceName !== this.currentExpression) {
      this.currentExpression = faceName;
      this.asset.faceMaterial.map = faceName ? this.asset.faces[faceName] : this.asset.baseFaceMap;
    }
    const expressionActive = faceName !== "";
    // The mischievous (smirk), whistling and Uppies open-eyed faces ship with
    // matching closed-eye blink maps that keep the drawn side glance, mouth and
    // blush in place, so they blink with the shared weight instead of freezing
    // open-eyed. UppiesJoy already has smiling closed eyes, and the other
    // expression maps (dizzy, pout, ...) still hold their eyes open.
    const specialFace =
      faceName === "smirk" ||
      faceName === "whistle" ||
      faceName === "uppies" ||
      faceName === "uppiesWait";
    const blinkTexture = specialFace ? this.asset.faces[`${faceName}Blink`] : undefined;
    this.asset.uniforms.time.value = this.timeline;
    this.asset.uniforms.dizzy.value = faceName === "dizzy" || faceName === "dizzy2" ? 1 : 0;
    this.asset.uniforms.dizzyVariant.value = faceName === "dizzy2" ? 1 : 0;
    this.asset.lidUniform.value = blinkTexture ?? this.asset.lids;
    const baseBlink = clamp(this.asset.bones.blink.position.x, 0, 1);
    const proceduralBlink = this.updateBlink(
      nowMs,
      (expressionActive && !specialFace) || snapshot.sleeping,
    );
    const combinedBlink = clamp(1 - (1 - baseBlink) * (1 - proceduralBlink) * (1 - sleep), 0, 1);
    this.asset.uniforms.blink.value = expressionActive && !specialFace ? 0 : combinedBlink;
    if (expressionActive) {
      // Expression faces carry their own drawn gaze; keep the shader's eye
      // warp neutral so the artwork is never shifted or warped.
      this.asset.uniforms.gaze.value.set(0, 0);
    } else {
      this.asset.uniforms.gaze.value.set(snapshot.gazeX, snapshot.gazeY);
    }
    if (this.asset.lashes) {
      this.asset.lashes.visible = !expressionActive && combinedBlink < 0.35;
    }

    // 7. Particles: sleeping Zs, smart sparkles and the innocent whistle notes.
    const effects = this.settings.appearance.visualEffects;
    this.updateSleepParticles(effects, sleep, reducedMotion);
    this.reactionEffects.update({
      kind: effects ? kind : null,
      progress: snapshot.reactionProgress,
      elapsedMs: snapshot.reactionElapsed,
      durationMs: snapshot.reactionDuration,
      sit: this.dizzySit,
      impact: effects ? reaction.impact : null,
      yaw: snapshot.yaw,
      motionScale,
      carry: effects ? reaction.carryFx : null,
      pullSweat: effects ? reaction.pullSweat : 0,
      pullSideX: snapshot.pullHeadingX,
    });
    this.carryGlove.update(reaction.carryGlove);
    this.shoeProp.update(reaction.shoeProps);

    // Shadow subtly tightens while running / hopping; while she is carried off
    // the ground it shrinks and fades to sell the height.
    const shadowBoost = 1 + running * 0.06;
    const carryLift = clamp(this.reactionLift, 0, 1);
    const shadowScale = shadowBoost * (1 - 0.4 * carryLift);
    this.shadow.scale.set(shadowScale, shadowScale, 1);
    this.shadowMaterial.opacity = this.shadowBaseOpacity * (1 - 0.65 * carryLift);

    this.renderer.render(this.scene, this.camera);
  }

  /**
   * Unproject the snapshot's click target pixel onto a world z-plane using the
   * live stage camera, so a thrown shoe's hit lands exactly under the cursor.
   * Returns scene/world coordinates (actor yaw is applied later by the
   * choreographer's world-to-actor conversion).
   */
  private unprojectClickPoint(
    snapshot: SimulationSnapshot,
    planeZ: number,
  ): { x: number; y: number; z: number } | null {
    return this.unprojectScreenPoint(
      snapshot,
      snapshot.reactionTargetX,
      snapshot.reactionTargetY,
      planeZ,
    );
  }

  /** Unproject any monitor-space pixel onto a world z-plane with the live stage camera. */
  private unprojectScreenPoint(
    snapshot: SimulationSnapshot,
    screenX: number,
    screenY: number,
    planeZ: number,
  ): { x: number; y: number; z: number } | null {
    const scale = Math.max(0.5, snapshot.scaleFactor);
    const left = Math.round(snapshot.local.charX + this.stageOffsetX - this.stageSize / 2);
    const top = Math.round(snapshot.local.charY + this.stageOffsetY - this.stageSize / 2);
    const sx = (screenX - snapshot.monitorX) / scale - left;
    const sy = (screenY - snapshot.monitorY) / scale - top;
    const ndcX = (sx / this.stageSize) * 2 - 1;
    const ndcY = 1 - (sy / this.stageSize) * 2;
    this.camera.updateMatrixWorld();
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.camera);
    const { origin, direction } = raycaster.ray;
    if (Math.abs(direction.z) < 1e-6) return null;
    const t = (planeZ - origin.z) / direction.z;
    if (!Number.isFinite(t) || t <= 0) return null;
    const point = origin.clone().addScaledVector(direction, t);
    return { x: point.x, y: point.y, z: point.z };
  }

  /**
   * Project the centre of the top of her head (normalised crown point) into
   * overlay-local CSS pixels so the HTML speech bubble tracks her every frame,
   * including stage offsets and DPI scaling.
   */
  projectHeadTop(
    snapshot: SimulationSnapshot,
  ): { x: number; y: number; halfWidth: number } | null {
    if (!this.camera) return null;
    const left = Math.round(snapshot.local.charX + this.stageOffsetX - this.stageSize / 2);
    const top = Math.round(snapshot.local.charY + this.stageOffsetY - this.stageSize / 2);
    this.camera.updateMatrixWorld();
    const crown = new THREE.Vector3(0, 2.16, 0).project(this.camera);
    if (!Number.isFinite(crown.x) || !Number.isFinite(crown.y)) return null;
    const x = left + (crown.x * 0.5 + 0.5) * this.stageSize;
    const y = top + (1 - (crown.y * 0.5 + 0.5)) * this.stageSize;
    const halfWidth = clamp(this.settings.appearance.characterSize, 80, 240) * 0.34;
    return { x, y, halfWidth };
  }

  private updateBlink(nowMs: number, suppressExtra: boolean): number {
    const frequency = clamp(this.settings.behavior.blinkFrequency, 0.2, 2.5);
    if (nowMs >= this.nextBlinkAt) {
      this.blinkStartedAt = nowMs;
      this.blinkDurationMs = 150 + Math.random() * 35;
      this.nextBlinkAt = nowMs + (2200 + Math.random() * 3000) / frequency;
    }
    if (suppressExtra || this.blinkStartedAt < 0) return 0;
    const elapsed = nowMs - this.blinkStartedAt;
    if (elapsed < 0 || elapsed >= this.blinkDurationMs) {
      if (elapsed >= this.blinkDurationMs) this.blinkStartedAt = -1;
      return 0;
    }
    const x = elapsed / this.blinkDurationMs;
    return Math.pow(Math.sin(Math.PI * x), 0.8);
  }

  private updateSleepParticles(visible: boolean, sleep: number, reducedMotion: boolean): void {
    const show = visible && sleep > 0.35;
    const speed = reducedMotion ? 0.16 : 0.28;
    for (let i = 0; i < this.zSprites.length; i += 1) {
      const sprite = this.zSprites[i];
      const material = this.zMaterials[i];
      if (!show) {
        sprite.visible = false;
        continue;
      }
      const u = (this.timeline * speed + i / this.zSprites.length) % 1;
      const fade = Math.sin(Math.PI * clamp(u, 0, 1));
      const side = 1;
      const x = side * (0.32 + 0.2 * u) + 0.06 * Math.sin(this.timeline * 1.2 + i * 2.1);
      const y = 1.9 + 0.58 * u + 0.04 * i;
      const scale = (0.11 + 0.08 * u) * (0.85 + 0.15 * sleep);
      sprite.visible = fade > 0.02;
      sprite.position.set(x, y, 0.45);
      sprite.scale.set(scale, scale, 1);
      material.opacity = fade * 0.9 * sleep;
      material.rotation = 0.12 * Math.sin(this.timeline * 1.1 + i);
    }
  }

  dispose(): void {
    this.riceMeal?.dispose();
    this.riceMeal = null;
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.asset.model);
    for (const material of this.zMaterials) material.dispose();
    this.reactionEffects.dispose();
    this.carryGlove.dispose();
    this.shoeProp.dispose();
    for (const texture of this.particleTextures) texture.dispose();
    for (const texture of this.stageTextures) texture.dispose();
    this.shadow.geometry.dispose();
    this.shadowMaterial.dispose();
    this.scene.remove(this.actor);
    this.renderer.dispose();
    try {
      this.renderer.forceContextLoss();
    } catch {
      // Context may already be lost during shutdown.
    }
  }
}
