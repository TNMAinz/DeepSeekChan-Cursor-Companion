import * as THREE from "three";
import { assetUrl } from "./assetLoader";
import type { CarryGloveState } from "./reactionPose";

/** Bundled pinch-hand artwork (derived from OpenMoji's OK hand emoji, CC BY-SA 4.0). */
const HAND_TEXTURE_PATH = "carry-hand/pinch-hand.png";
/** World size of the hand plane (metres). */
const HAND_SIZE = 0.74;
/** Normalised texture height (0 = top, 1 = bottom) of the thumb/index pinch point. */
const PINCH_V = 238 / 256;
const HAND_CENTER_OFFSET = (PINCH_V - 0.5) * HAND_SIZE;

/**
 * White cartoon glove hand that reaches down from above and pinches the top
 * of her head between thumb and index finger during the drag carry, then opens
 * and pulls away on release. It is a hand only (no arm): bundled OK-pinch
 * artwork in the app's white-glove + navy line palette, rendered as a
 * camera-facing textured plane that is never depth-tested so it stays readable
 * in front of her hair, positioned at the hold point returned by the
 * choreographer.
 */
export class CarryGlove {
  private group = new THREE.Group();
  private hand: THREE.Mesh;
  private handTexture: THREE.Texture;
  private handMaterial: THREE.MeshBasicMaterial;
  private handGeometry: THREE.PlaneGeometry;

  constructor(parent: THREE.Object3D) {
    this.group.name = "CarryGlove";
    this.group.visible = false;
    parent.add(this.group);

    this.handTexture = new THREE.TextureLoader().load(assetUrl(HAND_TEXTURE_PATH));
    this.handTexture.colorSpace = THREE.SRGBColorSpace;
    this.handTexture.minFilter = THREE.LinearFilter;
    this.handTexture.magFilter = THREE.LinearFilter;
    this.handTexture.generateMipmaps = false;

    this.handMaterial = new THREE.MeshBasicMaterial({
      map: this.handTexture,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    this.handGeometry = new THREE.PlaneGeometry(HAND_SIZE, HAND_SIZE);
    this.hand = new THREE.Mesh(this.handGeometry, this.handMaterial);
    this.hand.renderOrder = 30;
    this.group.add(this.hand);
  }

  /** Update visibility, pose and position from the choreographer's glove state. */
  update(state: CarryGloveState | null): void {
    const visible = Boolean(state && state.opacity > 0.015);
    this.group.visible = visible;
    if (!state || !visible) return;

    // The artwork is a closed OK-pinch hand; closing the grip shows as a
    // slightly raised, larger gripper easing down into the resting pinch.
    const open = Math.max(0, Math.min(1, 1 - state.pinch));
    const scale = 1 + open * 0.05;
    this.hand.position.set(
      state.x,
      state.y + HAND_CENTER_OFFSET * scale + state.retract,
      state.z + 0.3,
    );
    this.hand.rotation.z = state.tilt + open * 0.05;
    this.hand.scale.setScalar(scale);
    this.handMaterial.opacity = state.opacity;
  }

  dispose(): void {
    this.group.parent?.remove(this.group);
    this.handGeometry.dispose();
    this.handMaterial.dispose();
    this.handTexture.dispose();
  }
}
