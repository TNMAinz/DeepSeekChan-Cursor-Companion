import * as THREE from "three";
import { clamp, type ReactionKind } from "./simulation";
import { DIZZY_IMPACT_S, type CarryEffectState, type ReactionImpact } from "./reactionPose";

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export interface ReactionEffectsUpdate {
  kind: ReactionKind | null;
  progress: number;
  elapsedMs: number;
  durationMs: number;
  /** 0..1 seated amount of the dizzy fall (lowers the star ring). */
  sit: number;
  /** Stage-local world point where a slap/catch lands, if one is active. */
  impact: ReactionImpact | null;
  /** Actor yaw, used to convert world-space impact points into actor space. */
  yaw: number;
  /** 1 normally, reduced when reduced-motion is on. */
  motionScale: number;
  /** Dizzy stars + landing dust from the collar-carry splat. */
  carry?: CarryEffectState | null;
  /** 0..1 effort bead on her temple while she hauls a heavy grab & pull. */
  pullSweat?: number;
  /** +1/-1 screen side her head is leaning away from the grip (sweat side). */
  pullSideX?: number;
}

const STAR_COLORS = [0xffe066, 0xffd1f0, 0x9fe8ff, 0xc7b3ff];
const CARRY_STAR_COLORS = [0xffc94a, 0xffe066, 0xffa53d, 0xfff1a8];
const Y_AXIS = new THREE.Vector3(0, 1, 0);
const IMPACT_LIFE = 0.34;

function makeStarGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  const points = 5;
  const outer = 0.108;
  const inner = 0.047;
  for (let i = 0; i < points * 2; i += 1) {
    const radius = i % 2 === 0 ? outer : inner;
    const angle = (Math.PI / points) * i - Math.PI / 2;
    const x = Math.cos(angle) * radius;
    const y = Math.sin(angle) * radius;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();
  return new THREE.ShapeGeometry(shape);
}

function makeSparkleGeometry(): THREE.BufferGeometry {
  // Four-point diamond twinkle used beside her face during the smug prank.
  const shape = new THREE.Shape();
  const outer = 0.13;
  const inner = 0.03;
  for (let i = 0; i < 8; i += 1) {
    const radius = i % 2 === 0 ? outer : inner;
    const angle = (Math.PI / 4) * i + Math.PI / 2;
    const x = Math.cos(angle) * radius;
    const y = Math.sin(angle) * radius;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();
  return new THREE.ShapeGeometry(shape);
}

/** Original blue cartoon music notes drawn on a canvas for the whistle prank. */
function makeNoteTexture(doubleNote: boolean): THREE.Texture {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    const outline = "#132654";
    const gradient = ctx.createLinearGradient(0, 8, 0, 118);
    gradient.addColorStop(0, "#9bdcff");
    gradient.addColorStop(0.55, "#5da3ff");
    gradient.addColorStop(1, "#3b73ea");
    const head = (x: number, y: number, rotation: number): void => {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rotation);
      ctx.beginPath();
      ctx.ellipse(0, 0, 14, 10, 0, 0, Math.PI * 2);
      ctx.fillStyle = gradient;
      ctx.fill();
      ctx.lineWidth = 7;
      ctx.strokeStyle = outline;
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(-4, -3, 4.2, 2.4, -0.3, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(255, 255, 255, 0.55)";
      ctx.fill();
      ctx.restore();
    };
    const stem = (x1: number, y1: number, x2: number, y2: number): void => {
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.lineWidth = 12;
      ctx.strokeStyle = outline;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.lineWidth = 5.5;
      ctx.strokeStyle = gradient;
      ctx.stroke();
    };
    if (doubleNote) {
      stem(44, 101, 50, 27);
      stem(92, 89, 98, 15);
      head(30, 104, -0.32);
      head(78, 92, -0.32);
      ctx.beginPath();
      ctx.moveTo(47, 20);
      ctx.lineTo(102, 9);
      ctx.lineTo(102, 30);
      ctx.lineTo(47, 41);
      ctx.closePath();
      ctx.fillStyle = gradient;
      ctx.fill();
      ctx.lineWidth = 7;
      ctx.strokeStyle = outline;
      ctx.stroke();
    } else {
      stem(56, 94, 64, 27);
      head(42, 100, -0.32);
      ctx.beginPath();
      ctx.moveTo(62, 25);
      ctx.bezierCurveTo(88, 34, 100, 52, 87, 76);
      ctx.bezierCurveTo(90, 53, 82, 39, 64, 40);
      ctx.closePath();
      ctx.fillStyle = gradient;
      ctx.fill();
      ctx.lineWidth = 7;
      ctx.strokeStyle = outline;
      ctx.stroke();
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function makeDropTexture(): THREE.Texture {
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    // Glossy sky-blue teardrop pointing up: soft gradient, blue rim, white shine.
    const grad = ctx.createLinearGradient(20, 8, 46, 58);
    grad.addColorStop(0, "#c8effb");
    grad.addColorStop(0.55, "#8fd3ee");
    grad.addColorStop(1, "#66b6dc");
    ctx.beginPath();
    ctx.moveTo(32, 4);
    ctx.bezierCurveTo(36, 14, 52, 28, 52, 40);
    ctx.arc(32, 40, 20, 0, Math.PI, false);
    ctx.bezierCurveTo(12, 28, 28, 14, 32, 4);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = "#5ca9cf";
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(24, 36, 4.2, 8, -0.35, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(255, 255, 255, 0.8)";
    ctx.fill();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function makeDustTexture(): THREE.Texture {
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  if (context) {
    const gradient = context.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
    gradient.addColorStop(0, "rgba(255, 255, 255, 0.9)");
    gradient.addColorStop(0.45, "rgba(215, 235, 255, 0.55)");
    gradient.addColorStop(1, "rgba(190, 220, 255, 0)");
    context.fillStyle = gradient;
    context.fillRect(0, 0, size, size);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/**
 * Deterministic particle layer for reactions:
 * - dizzy: four orbiting stars around her head while she wobbles/sits, blue
 *   sweat droplets popping off her temples during the dazed sit, plus a
 *   ring of dust puffs kicked out where she lands on her bum;
 * - slap/catch: a quick star-burst, expanding ring and spark rays right where
 *   the palm lands.
 */
export class ReactionEffects {
  private group = new THREE.Group();
  private stars: { mesh: THREE.Mesh; material: THREE.MeshBasicMaterial; phase: number; radius: number; speed: number }[] = [];
  private sweat: { sprite: THREE.Sprite; material: THREE.SpriteMaterial; side: number; offset: number }[] = [];
  private dust: { sprite: THREE.Sprite; material: THREE.SpriteMaterial; baseX: number; baseZ: number; dirX: number; dirZ: number; size: number; delay: number }[] = [];
  private sparkles: { mesh: THREE.Mesh; material: THREE.MeshBasicMaterial; phase: number; baseX: number; baseY: number; baseScale: number }[] = [];
  private notes: { sprite: THREE.Sprite; material: THREE.SpriteMaterial; phase: number; size: number; wave: number }[] = [];
  private noteTextures: THREE.Texture[] = [];
  private impactGroup = new THREE.Group();
  private impactBurst: THREE.Mesh;
  private impactBurstMaterial: THREE.MeshBasicMaterial;
  private impactRing: THREE.Mesh;
  private impactRingMaterial: THREE.MeshBasicMaterial;
  private impactSparks: { mesh: THREE.Mesh; material: THREE.MeshBasicMaterial; angle: number; distance: number }[] = [];
  /** Thin orbit ellipse drawn around the carry stars (like the reference). */
  private carryRing: THREE.Mesh;
  private carryRingMaterial: THREE.MeshBasicMaterial;
  private geometries: THREE.BufferGeometry[] = [];
  private materials: THREE.Material[] = [];
  private dustTexture: THREE.Texture;
  private dropTexture: THREE.Texture;

  constructor(parent: THREE.Object3D) {
    this.group.visible = false;
    parent.add(this.group);

    const starGeometry = makeStarGeometry();
    this.geometries.push(starGeometry);
    const arrangements = [
      { radius: 0.42, speed: 4.6, y: 1.78, color: STAR_COLORS[0], phase: 0 },
      { radius: 0.5, speed: -4.1, y: 1.86, color: STAR_COLORS[1], phase: 1.7 },
      { radius: 0.4, speed: 5.0, y: 1.72, color: STAR_COLORS[2], phase: 3.1 },
      { radius: 0.48, speed: -4.4, y: 1.82, color: STAR_COLORS[3], phase: 4.5 },
    ];
    for (const arrangement of arrangements) {
      const material = new THREE.MeshBasicMaterial({
        color: arrangement.color,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
      });
      this.materials.push(material);
      const mesh = new THREE.Mesh(starGeometry, material);
      mesh.renderOrder = 8;
      this.group.add(mesh);
      this.stars.push({
        mesh,
        material,
        phase: arrangement.phase,
        radius: arrangement.radius,
        speed: arrangement.speed,
      });
      mesh.userData.baseY = arrangement.y;
    }

    // Blue sweat droplets that pop off her temples while she sits there dazed,
    // so the sit keeps moving between the two dizzy face swaps.
    this.dropTexture = makeDropTexture();
    for (let i = 0; i < 4; i += 1) {
      const material = new THREE.SpriteMaterial({
        map: this.dropTexture,
        transparent: true,
        opacity: 0,
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
      });
      this.materials.push(material);
      const sprite = new THREE.Sprite(material);
      sprite.visible = false;
      sprite.renderOrder = 9;
      this.group.add(sprite);
      this.sweat.push({ sprite, material, side: i % 2 === 0 ? -1 : 1, offset: i * 0.31 });
    }

    const carryRingGeometry = new THREE.RingGeometry(0.72, 0.755, 48);
    this.geometries.push(carryRingGeometry);
    this.carryRingMaterial = new THREE.MeshBasicMaterial({
      color: 0xfff0c2,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    this.materials.push(this.carryRingMaterial);
    this.carryRing = new THREE.Mesh(carryRingGeometry, this.carryRingMaterial);
    this.carryRing.visible = false;
    this.carryRing.renderOrder = 7;
    this.carryRing.scale.set(1.04, 0.36, 1);
    this.group.add(this.carryRing);

    this.dustTexture = makeDustTexture();
    const dustSpecs = [
      { x: -0.26, z: 0.08, dx: -1, dz: 0.35, size: 0.5, delay: 0 },
      { x: 0.26, z: 0.08, dx: 1, dz: 0.35, size: 0.5, delay: 0.02 },
      { x: -0.15, z: 0.22, dx: -0.55, dz: 0.9, size: 0.44, delay: 0.05 },
      { x: 0.15, z: 0.22, dx: 0.55, dz: 0.9, size: 0.44, delay: 0.07 },
      { x: 0.0, z: 0.3, dx: 0, dz: 1, size: 0.4, delay: 0.1 },
      { x: -0.36, z: 0.02, dx: -1, dz: -0.1, size: 0.36, delay: 0.13 },
      { x: 0.36, z: 0.02, dx: 1, dz: -0.1, size: 0.36, delay: 0.15 },
    ];
    for (const spec of dustSpecs) {
      const material = new THREE.SpriteMaterial({
        map: this.dustTexture,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      this.materials.push(material);
      const sprite = new THREE.Sprite(material);
      sprite.visible = false;
      this.group.add(sprite);
      this.dust.push({
        sprite,
        material,
        baseX: spec.x,
        baseZ: spec.z,
        dirX: spec.dx,
        dirZ: spec.dz,
        size: spec.size,
        delay: spec.delay,
      });
    }

    // Smug thief sparkles beside her face (reference-style golden twinkle).
    const sparkleGeometry = makeSparkleGeometry();
    this.geometries.push(sparkleGeometry);
    const sparkleSpecs = [
      { x: -0.42, y: 1.82, phase: 0.3, scale: 1.05, color: 0xffd866 },
      { x: 0.4, y: 1.98, phase: 2.2, scale: 0.72, color: 0xfff0a6 },
    ];
    for (const spec of sparkleSpecs) {
      const material = new THREE.MeshBasicMaterial({
        color: spec.color,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
      });
      this.materials.push(material);
      const mesh = new THREE.Mesh(sparkleGeometry, material);
      mesh.visible = false;
      mesh.renderOrder = 10;
      this.group.add(mesh);
      this.sparkles.push({ mesh, material, phase: spec.phase, baseX: spec.x, baseY: spec.y, baseScale: spec.scale });
    }

    // Innocent whistle music notes that drift away from her mouth side.
    const singleNote = makeNoteTexture(false);
    const doubleNote = makeNoteTexture(true);
    this.noteTextures.push(singleNote, doubleNote);
    const noteSpecs = [
      { phase: 0.0, size: 0.32, wave: 0.2, texture: singleNote },
      { phase: 0.27, size: 0.26, wave: 1.5, texture: doubleNote },
      { phase: 0.53, size: 0.29, wave: 2.6, texture: singleNote },
      { phase: 0.78, size: 0.24, wave: 3.4, texture: doubleNote },
    ];
    for (const spec of noteSpecs) {
      const material = new THREE.SpriteMaterial({
        map: spec.texture,
        transparent: true,
        opacity: 0,
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
      });
      this.materials.push(material);
      const sprite = new THREE.Sprite(material);
      sprite.visible = false;
      sprite.renderOrder = 11;
      this.group.add(sprite);
      this.notes.push({ sprite, material, phase: spec.phase, size: spec.size, wave: spec.wave });
    }

    // Impact sparkle layer (slap / catch): star-burst, ring and spark rays.
    this.impactGroup.visible = false;
    parent.add(this.impactGroup);
    const impactMat = (color: number): THREE.MeshBasicMaterial => {
      const material = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
      });
      this.materials.push(material);
      return material;
    };
    this.impactBurstMaterial = impactMat(0xfff3bf);
    this.impactBurst = new THREE.Mesh(starGeometry, this.impactBurstMaterial);
    this.impactBurst.renderOrder = 14;
    this.impactGroup.add(this.impactBurst);
    const ringGeometry = new THREE.RingGeometry(0.108, 0.14, 28);
    this.geometries.push(ringGeometry);
    this.impactRingMaterial = impactMat(0xffd58a);
    this.impactRing = new THREE.Mesh(ringGeometry, this.impactRingMaterial);
    this.impactRing.renderOrder = 13;
    this.impactGroup.add(this.impactRing);
    for (let i = 0; i < 6; i += 1) {
      const material = impactMat(0xffe8a6);
      const mesh = new THREE.Mesh(starGeometry, material);
      mesh.renderOrder = 14;
      this.impactGroup.add(mesh);
      this.impactSparks.push({
        mesh,
        material,
        angle: (Math.PI * 2 * i) / 6 + 0.35,
        distance: 0.42 + (i % 2) * 0.12,
      });
    }
  }

  update(update: ReactionEffectsUpdate): void {
    const dizzy = update.kind === "dizzy";
    const seconds = update.elapsedMs / 1000;
    // Stars orbit through the fall and dazed sit, then float away as she gets up.
    const dizzyVisible = dizzy && seconds > 0.06 && seconds < Math.min(3.6, update.durationMs / 1000);
    const carry = update.carry ?? null;
    const carryStars = Boolean(carry && carry.stars > 0.02 && update.motionScale > 0.01);
    const pullSweatAmount = clamp(update.pullSweat ?? 0, 0, 1);
    const pullSweatActive = pullSweatAmount > 0.02 && update.motionScale > 0.01 && !dizzyVisible;
    const sparkleActive =
      update.kind === "steal" && update.motionScale > 0.01 && update.progress < 0.995;
    const whistleActive = update.kind === "whistle" && update.motionScale > 0.01;
    const dustActive = this.dust.some((puff) => puff.sprite.visible);
    this.group.visible =
      dizzyVisible || carryStars || dustActive || pullSweatActive || sparkleActive || whistleActive;
    if (dizzyVisible) {
      this.updateDizzyStars(update);
      this.updateDizzySweat(seconds, update.sit, update.motionScale);
      this.updateDust(seconds - DIZZY_IMPACT_S, update.motionScale, 0, 0, 1, 1.15);
    } else {
      if (pullSweatActive) this.updatePullSweat(seconds, pullSweatAmount, update.pullSideX ?? 1, update.motionScale);
      else if (whistleActive) this.updateWhistleSweat(seconds, update.progress, update.motionScale);
      else this.hideSweat();
      if (sparkleActive) this.updateSmugSparkles(seconds, update.progress, update.motionScale);
      else this.hideSmugSparkles();
      if (whistleActive) this.updateWhistleNotes(seconds, update.progress, update.motionScale);
      else this.hideWhistleNotes();
      if (carry) {
        if (carryStars) this.updateCarryStars(update, carry);
        else this.hideStars();
        this.updateDust(carry.landAge, update.motionScale, 0, 0.05, 1.55, 1.05);
      } else {
        this.hideStars();
        this.updateDust(-1, update.motionScale, 0, 0, 1, 1);
      }
    }
    if (!dizzyVisible) {
      // Keep any lingering dust visible even after the stars have gone; the
      // helper above hides puffs when the age is negative.
    }
    this.updateImpact(update);
  }

  private hideSweat(): void {
    for (const drop of this.sweat) {
      drop.sprite.visible = false;
      drop.material.opacity = 0;
    }
  }

  private hideSmugSparkles(): void {
    for (const sparkle of this.sparkles) {
      sparkle.mesh.visible = false;
      sparkle.material.opacity = 0;
    }
  }

  /** Golden four-point twinkles that pop and spin beside her smug face. */
  private updateSmugSparkles(seconds: number, progress: number, motion: number): void {
    const fade = smoothstep(0, 0.07, progress) * (1 - smoothstep(0.88, 0.995, progress));
    for (const sparkle of this.sparkles) {
      const twinkle = 0.5 + 0.5 * Math.sin(seconds * 7.8 + sparkle.phase * 2.1);
      sparkle.mesh.visible = true;
      sparkle.mesh.position.set(
        sparkle.baseX + 0.025 * Math.sin(seconds * 2.6 + sparkle.phase),
        sparkle.baseY + 0.035 * Math.sin(seconds * 3.4 + sparkle.phase * 1.3),
        0.44,
      );
      const scale = sparkle.baseScale * (0.72 + 0.38 * twinkle) * (0.9 + 0.1 * motion);
      sparkle.mesh.scale.set(scale * 0.82, scale * 1.16, 1);
      sparkle.mesh.rotation.z =
        seconds * 0.9 * (sparkle.phase < 1 ? 1 : -1) + sparkle.phase;
      sparkle.material.opacity = fade * (0.7 + 0.3 * twinkle);
    }
  }

  private hideWhistleNotes(): void {
    for (const note of this.notes) {
      note.sprite.visible = false;
      note.material.opacity = 0;
    }
  }

  /** Cartoon music notes floating up and away from her pursed lips as she whistles. */
  private updateWhistleNotes(seconds: number, progress: number, motion: number): void {
    const fade = smoothstep(0, 0.08, progress) * (1 - smoothstep(0.82, 0.995, progress));
    const period = 1.32;
    for (const note of this.notes) {
      const u = ((seconds / period + note.phase) % 1 + 1) % 1;
      const ease = 1 - Math.pow(1 - u, 1.7);
      const appear = smoothstep(0, 0.12, u);
      const vanish = 1 - smoothstep(0.68, 1, u);
      const visible = fade * appear * vanish > 0.012;
      note.sprite.visible = visible;
      if (!visible) {
        note.material.opacity = 0;
        continue;
      }
      const x = -0.25 - 0.46 * ease + 0.045 * Math.sin(u * 7.2 + note.wave);
      const y = 1.62 + 0.36 * ease + 0.05 * Math.sin(Math.PI * u);
      note.sprite.position.set(x, y, 0.46);
      const scale =
        note.size *
        (0.55 + 0.55 * appear) *
        (1 - 0.25 * smoothstep(0.72, 1, u)) *
        (0.88 + 0.12 * motion);
      note.sprite.scale.set(scale, scale, 1);
      note.material.rotation = -0.22 + 0.26 * Math.sin(u * 4.2 + note.wave);
      note.material.opacity = fade * appear * vanish * 0.96;
    }
  }

  /** One glossy sweat bead sliding down her temple while she plays innocent. */
  private updateWhistleSweat(seconds: number, progress: number, motion: number): void {
    for (let i = 0; i < this.sweat.length; i += 1) {
      if (i === 1) continue;
      const drop = this.sweat[i];
      drop.sprite.visible = false;
      drop.material.opacity = 0;
    }
    const bead = this.sweat[1];
    if (!bead) return;
    const fade = smoothstep(0.02, 0.1, progress) * (1 - smoothstep(0.86, 0.995, progress));
    const cycle = ((seconds / 1.08) % 1 + 1) % 1;
    const slide = smoothstep(0, 0.86, cycle);
    const dropFade = smoothstep(0, 0.12, cycle) * (1 - smoothstep(0.78, 1, cycle));
    const visible = fade * dropFade > 0.012 && motion > 0.01;
    bead.sprite.visible = visible;
    if (!visible) {
      bead.material.opacity = 0;
      return;
    }
    bead.sprite.position.set(0.29 - 0.008 * slide, 1.74 - 0.12 * slide, 0.38);
    bead.material.rotation = 0.24;
    const scale = 0.1 * (0.88 + 0.12 * motion) * (0.75 + 0.25 * Math.min(1, cycle * 6));
    bead.sprite.scale.set(scale, scale, 1);
    bead.material.opacity = fade * dropFade * 0.95;
  }

  /** Single effort bead glistening at her temple while she hauls a strong pull. */
  private updatePullSweat(seconds: number, amount: number, sideX: number, motion: number): void {
    for (let i = 0; i < this.sweat.length; i += 1) {
      const drop = this.sweat[i];
      if (i > 0) {
        drop.sprite.visible = false;
        drop.material.opacity = 0;
      }
    }
    const bead = this.sweat[0];
    if (!bead) return;
    const side = sideX >= 0 ? 1 : -1;
    const slide = 0.5 - 0.5 * Math.cos(seconds * 5.6);
    const scale = (0.085 + 0.035 * amount) * (0.9 + 0.1 * motion) * (0.75 + 0.25 * amount);
    bead.sprite.visible = true;
    bead.sprite.position.set(
      side * (0.34 + 0.02 * Math.sin(seconds * 3.1)),
      1.45 - 0.035 * slide,
      0.24,
    );
    bead.material.rotation = side * -0.35;
    bead.sprite.scale.set(scale, scale, 1);
    bead.material.opacity = clamp(amount * 1.15, 0, 1);
  }

  /** Glossy blue sweat droplets arcing off her temples while she sits dazed. */
  private updateDizzySweat(seconds: number, sit: number, motion: number): void {
    const active = seconds > DIZZY_IMPACT_S + 0.12 && seconds < 3.1 && motion > 0.01;
    for (const drop of this.sweat) {
      if (!active) {
        drop.sprite.visible = false;
        drop.material.opacity = 0;
        continue;
      }
      const period = 1.24;
      const life = 0.62;
      const age = (seconds + drop.offset + DIZZY_IMPACT_S) % period;
      if (age > life) {
        drop.sprite.visible = false;
        drop.material.opacity = 0;
        continue;
      }
      const u = clamp(age / life, 0, 1);
      const ease = 1 - Math.pow(1 - u, 2.2);
      const side = drop.side;
      const reach = 0.6 + 0.4 * motion;
      drop.sprite.visible = true;
      drop.sprite.position.set(
        side * (0.3 + 0.46 * ease * reach),
        1.44 - sit * 0.4 + 0.14 * Math.sin(Math.PI * u) * reach - 0.16 * u * u,
        0.18 + 0.04 * Math.sin(u * 3 + drop.offset),
      );
      drop.material.rotation = -side * (0.55 - 0.75 * u);
      const scale = (0.11 + 0.05 * motion) * (0.7 + 0.3 * Math.min(1, u * 5));
      drop.sprite.scale.set(scale, scale, 1);
      drop.material.opacity = Math.pow(Math.sin(Math.PI * u), 0.6) * 0.95;
    }
  }

  private hideStars(): void {
    for (const star of this.stars) {
      star.mesh.visible = false;
      star.material.opacity = 0;
    }
    this.carryRing.visible = false;
    this.carryRingMaterial.opacity = 0;
  }

  private updateDizzyStars(update: ReactionEffectsUpdate): void {
    const motion = update.motionScale;
    const seconds = update.elapsedMs / 1000;
    const fade = smoothstep(0.08, 0.3, seconds) * (1 - smoothstep(2.86, 3.5, seconds));
    const lift = smoothstep(2.86, 3.5, seconds) * 0.22;
    this.carryRing.visible = false;
    this.carryRingMaterial.opacity = 0;

    // Orbiting stars around the top of her head; they drop and drift back with
    // her when she sits down, then drift up and fade as she gets back up.
    for (let i = 0; i < this.stars.length; i += 1) {
      const star = this.stars[i];
      star.material.color.setHex(STAR_COLORS[i % STAR_COLORS.length]);
      const angle = star.phase + seconds * star.speed;
      const radius = star.radius * (0.75 + 0.25 * motion);
      const baseY = Number(star.mesh.userData.baseY ?? 1.56);
      star.mesh.visible = true;
      star.mesh.position.set(
        Math.cos(angle) * radius,
        baseY - update.sit * 0.4 + lift + Math.sin(seconds * 5.4 + star.phase) * 0.045 * motion,
        Math.sin(angle) * radius * 0.66 - update.sit * 0.22,
      );
      star.mesh.rotation.set(0.3 * Math.sin(seconds * 3 + star.phase), seconds * 2.2 * Math.sign(star.speed), angle);
      const pulse = 0.8 + 0.2 * Math.sin(seconds * 9 + star.phase);
      star.mesh.scale.setScalar(pulse * (0.85 + 0.15 * motion));
      star.material.opacity = fade * (0.78 + 0.22 * pulse);
    }
  }

  private updateCarryStars(update: ReactionEffectsUpdate, carry: CarryEffectState): void {
    const motion = update.motionScale;
    const seconds = update.elapsedMs / 1000;
    for (let i = 0; i < this.stars.length; i += 1) {
      const star = this.stars[i];
      star.material.color.setHex(CARRY_STAR_COLORS[i % CARRY_STAR_COLORS.length]);
      const angle = star.phase + seconds * star.speed * 0.85;
      const radius = star.radius * 0.92;
      star.mesh.visible = true;
      star.mesh.position.set(
        carry.x + Math.cos(angle) * radius,
        carry.y +
          Math.sin(angle) * radius * 0.22 +
          Math.sin(seconds * 5.4 + star.phase) * 0.045 * motion,
        carry.z + Math.sin(angle) * radius * 0.42,
      );
      star.mesh.rotation.set(0.3 * Math.sin(seconds * 3 + star.phase), seconds * 2.2 * Math.sign(star.speed), angle);
      const pulse = 0.8 + 0.2 * Math.sin(seconds * 9 + star.phase);
      star.mesh.scale.setScalar(pulse * (0.85 + 0.15 * motion));
      star.material.opacity = carry.stars * (0.78 + 0.22 * pulse);
    }
    this.carryRing.visible = true;
    this.carryRing.position.set(carry.x, carry.y - 0.015, carry.z + 0.02);
    this.carryRing.rotation.z = -0.06 + 0.05 * Math.sin(seconds * 1.8);
    this.carryRingMaterial.opacity = carry.stars * 0.55;
  }

  /** Expanding dust puffs on an impact at `centerX/centerZ` (age < 0 hides them). */
  private updateDust(
    impactAge: number,
    motion: number,
    centerX: number,
    centerZ: number,
    spread: number,
    strength: number,
  ): void {
    for (const puff of this.dust) {
      const age = impactAge - puff.delay;
      const life = 0.95;
      if (age < 0 || age > life || motion <= 0.01) {
        puff.sprite.visible = false;
        puff.material.opacity = 0;
        continue;
      }
      const t = age / life;
      const eased = 1 - (1 - t) * (1 - t);
      const travel = 0.36 * eased * motion * spread;
      puff.sprite.visible = true;
      puff.sprite.position.set(
        centerX + puff.baseX * spread + puff.dirX * travel,
        0.04 + 0.2 * eased * motion,
        centerZ + puff.baseZ * spread + puff.dirZ * travel - 0.06,
      );
      const scale = puff.size * (0.5 + 1.0 * eased) * (0.9 + 0.1 * spread);
      puff.sprite.scale.setScalar(scale);
      puff.material.opacity = Math.pow(1 - t, 1.3) * 0.9 * clamp(motion * 2, 0, 1) * strength;
    }
  }

  private updateImpact(update: ReactionEffectsUpdate): void {
    const impact = update.impact;
    if (!impact || impact.age < 0 || impact.age >= IMPACT_LIFE || update.motionScale <= 0.01) {
      this.impactGroup.visible = false;
      return;
    }
    const t = clamp(impact.age / IMPACT_LIFE, 0, 1);
    const ease = 1 - Math.pow(1 - t, 2.2);
    const pop = 1 - Math.pow(1 - Math.min(1, t * 3.2), 2);
    const fade = Math.pow(1 - t, 1.5);
    const motion = update.motionScale;
    // Convert the stage-local hit point into actor space (the actor only yaws).
    this.impactGroup.visible = true;
    this.impactGroup.quaternion.setFromAxisAngle(Y_AXIS, -update.yaw);
    this.impactGroup.position.set(impact.x, impact.y, impact.z).applyAxisAngle(Y_AXIS, -update.yaw);

    const slap = impact.kind === "slap";
    const burstColor = slap ? 0xfff3bf : 0xd6f6ff;
    const ringColor = slap ? 0xffd58a : 0x9fe6ff;
    const sparkColor = slap ? 0xffe8a6 : 0xc9f3ff;
    this.impactBurstMaterial.color.setHex(burstColor);
    this.impactRingMaterial.color.setHex(ringColor);

    this.impactBurst.scale.setScalar((0.5 + 1.15 * pop) * (0.85 + 0.15 * motion));
    this.impactBurst.rotation.z = 0.5 * t + 0.3;
    this.impactBurstMaterial.opacity = fade * 0.95;
    this.impactRing.scale.setScalar(0.7 + 1.7 * ease);
    this.impactRingMaterial.opacity = fade * 0.8;

    for (const spark of this.impactSparks) {
      spark.material.color.setHex(sparkColor);
      const distance = 0.08 + spark.distance * ease * motion;
      spark.mesh.position.set(
        Math.cos(spark.angle) * distance,
        Math.sin(spark.angle) * distance * 0.9,
        0.01,
      );
      spark.mesh.scale.setScalar(0.42 * (1 - 0.55 * t));
      spark.mesh.rotation.z = spark.angle + t * 2.4;
      spark.material.opacity = fade * 0.95;
    }
  }

  dispose(): void {
    this.group.parent?.remove(this.group);
    this.impactGroup.parent?.remove(this.impactGroup);
    for (const geometry of this.geometries) geometry.dispose();
    for (const material of this.materials) material.dispose();
    for (const texture of this.noteTextures) texture.dispose();
    this.dustTexture.dispose();
    this.dropTexture.dispose();
  }
}
