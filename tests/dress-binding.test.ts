import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { connectDressToBody } from "../src/character/assetLoader";

function makeDressModel() {
  const model = new THREE.Group();
  const root = new THREE.Bone();
  root.name = "Root";
  const body = new THREE.Bone();
  body.name = "Body";
  const skirt = new THREE.Bone();
  skirt.name = "Skirt";
  const head = new THREE.Bone();
  head.name = "Head";
  root.add(body, skirt, head);
  model.add(root);

  const vertexCount = 4;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(vertexCount * 3), 3));
  geometry.setAttribute(
    "skinIndex",
    new THREE.BufferAttribute(
      new Uint16Array([
        2, 0, 0, 0, // rigid Skirt vertex
        0, 1, 0, 0, // Root + Body vertex, untouched
        2, 3, 0, 0, // blended Skirt + Head vertex
        2, 2, 0, 0, // two Skirt influences
      ]),
      4,
    ),
  );
  geometry.setAttribute(
    "skinWeight",
    new THREE.BufferAttribute(
      new Float32Array([
        1, 0, 0, 0, // vertex 0
        0.5, 0.5, 0, 0, // vertex 1
        0.25, 0.75, 0, 0, // vertex 2
        0.5, 0.5, 0, 0, // vertex 3
      ]),
      4,
    ),
  );

  const mesh = new THREE.SkinnedMesh(geometry, new THREE.MeshBasicMaterial());
  // Joint order: Root 0, Body 1, Skirt 2, Head 3.
  mesh.skeleton = new THREE.Skeleton([root, body, skirt, head]);
  model.add(mesh);

  return { model, geometry, skirtIndex: 2, bodyIndex: 1, headIndex: 3 };
}

describe("connectDressToBody", () => {
  it("rebinds every Skirt joint influence to Body while preserving other bones and weights", () => {
    const { model, geometry, skirtIndex, bodyIndex, headIndex } = makeDressModel();
    const moved = connectDressToBody(model);
    expect(moved).toBe(4);

    const skinIndex = geometry.getAttribute("skinIndex") as THREE.BufferAttribute;
    const skinWeight = geometry.getAttribute("skinWeight") as THREE.BufferAttribute;
    expect(skinIndex.version).toBeGreaterThan(0);

    // Vertex 0: rigid skirt -> rigid body.
    expect(skinIndex.getX(0)).toBe(bodyIndex);
    expect(skinWeight.getX(0)).toBe(1);

    // Vertex 1: non-skirt influences stay untouched.
    expect(skinIndex.getX(1)).toBe(0);
    expect(skinIndex.getY(1)).toBe(bodyIndex);

    // Vertex 2: blended skirt + head -> body + head, weights preserved.
    expect(skinIndex.getX(2)).toBe(bodyIndex);
    expect(skinIndex.getY(2)).toBe(headIndex);
    expect(skinWeight.getX(2)).toBeCloseTo(0.25);
    expect(skinWeight.getY(2)).toBeCloseTo(0.75);

    // Vertex 3: two skirt influences -> two body influences.
    expect(skinIndex.getX(3)).toBe(bodyIndex);
    expect(skinIndex.getY(3)).toBe(bodyIndex);

    for (let i = 0; i < skinIndex.count; i += 1) {
      expect(skinIndex.getX(i)).not.toBe(skirtIndex);
      expect(skinIndex.getY(i)).not.toBe(skirtIndex);
    }
  });

  it("is idempotent and reports zero moved influences on a second pass", () => {
    const { model } = makeDressModel();
    expect(connectDressToBody(model)).toBe(4);
    expect(connectDressToBody(model)).toBe(0);
  });
});
