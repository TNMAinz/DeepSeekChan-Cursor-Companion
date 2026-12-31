import * as THREE from "three";
import type { ShoePropState } from "./reactionPose";

/**
 * Renders the character's own (baked) shoes as movable props: one in each hand
 * during the wind-up, tumbling in flight, lying as a pair on the floor until
 * she fetches them, and sliding back onto her feet during the pick-up. The
 * baked geometry and shared toon materials belong to the character asset.
 */
export class ShoeProp {
  private group = new THREE.Group();
  private variants: THREE.Group[];

  constructor(parent: THREE.Object3D, variants: THREE.Group[]) {
    this.group.name = "ShoeProp";
    this.group.visible = false;
    parent.add(this.group);
    this.variants = variants;
    for (const variant of variants) {
      variant.visible = false;
      this.group.add(variant);
    }
  }

  update(states: ShoePropState[] | null): void {
    const list = states ?? [];
    this.group.visible = list.length > 0;
    const used = new Set<number>();
    for (const state of list) {
      const index = Math.max(0, Math.min(this.variants.length - 1, Math.round(state.leg)));
      const variant = this.variants[index];
      if (!variant) continue;
      variant.visible = true;
      variant.position.set(state.x, state.y, state.z);
      variant.scale.setScalar(state.scale || 1);
      variant.quaternion.set(state.qx, state.qy, state.qz, state.qw).normalize();
      used.add(index);
    }
    for (let i = 0; i < this.variants.length; i += 1) {
      if (!used.has(i)) this.variants[i].visible = false;
    }
  }

  dispose(): void {
    this.group.parent?.remove(this.group);
  }
}
