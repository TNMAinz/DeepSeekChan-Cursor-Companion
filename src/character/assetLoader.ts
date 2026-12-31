import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";

/** Normalised world height; any screen size maps linearly from this. */
export const CHARACTER_WORLD_HEIGHT = 2.2;
export const CHARACTER_GLB_PATH = "models/deepseek-locomotion.glb";
export const DRACO_DECODER_PATH = "draco/";

export interface CharacterUniforms {
  blink: { value: number };
  gaze: { value: THREE.Vector2 };
  /** 1 while either dizzy face is mapped onto the face material. */
  dizzy: { value: number };
  /** 0 for the triangle-mouth dizzy face, 1 for the alternate sweat-drop face. */
  dizzyVariant: { value: number };
  /** Timeline seconds used to spin the dizzy eyes and animate their sweat drops. */
  time: { value: number };
}

export interface LegBones {
  thigh: THREE.Object3D;
  shin: THREE.Object3D;
  shoe: THREE.Object3D;
}

export interface CharacterBones {
  /** Skeleton root: moving or tilting it moves the whole character, legs included. */
  root: THREE.Object3D;
  head: THREE.Object3D;
  body: THREE.Object3D;
  tail: THREE.Object3D;
  hair: THREE.Object3D | null;
  sprout: THREE.Object3D | null;
  blink: THREE.Object3D;
  arms: THREE.Object3D[];
  /** Both legs; index 0 is the +X (viewer-right) leg, index 1 the -X leg. */
  legs: LegBones[];
}

export interface CharacterClips {
  idle: THREE.AnimationClip;
  walk: THREE.AnimationClip;
  run: THREE.AnimationClip;
  riceRequest: THREE.AnimationClip;
  riceThanks: THREE.AnimationClip;
}

export interface CharacterAssetOptions {
  /**
   * "preview" loads only the facial textures the settings preview uses.
   * Textures are downscaled to 512px by default for both the overlay and the
   * preview stage: her on-screen height is at most 240 CSS px (480 device px
   * at 2× DPI), so 512px maps stay sharp while using a quarter of the texture
   * memory and sampling bandwidth of 1024px maps.
   */
  variant?: "full" | "preview";
  maxTextureSize?: number;
}

export interface CharacterAsset {
  /** Parsed combined GLB, kept for the Rice-Meal controller's clips and face maps. */
  source: GLTF;
  /** Normalised root: feet at y = 0, character height = CHARACTER_WORLD_HEIGHT, centred on x/z. */
  root: THREE.Group;
  /** The loaded glTF scene (inside root) used by AnimationMixer. */
  model: THREE.Group;
  faces: Record<string, THREE.Texture>;
  baseFaceMap: THREE.Texture;
  lids: THREE.Texture;
  /** Shared eyelid-map uniform; the smug/whistle faces swap in their blink maps. */
  lidUniform: { value: THREE.Texture };
  faceMaterial: THREE.MeshBasicMaterial;
  lashes: THREE.Object3D | null;
  bones: CharacterBones;
  clips: CharacterClips;
  uniforms: CharacterUniforms;
  materials: THREE.Material[];
  textures: THREE.Texture[];
  /**
   * Detached, rest-pose baked copies of each shoe (index 0 = +X leg, 1 = -X
   * leg), centred on their own origin. They reuse the model's materials and
   * toon shader so a thrown shoe is the character's real shoe; the overlay and
   * the gallery preview place them from reaction choreography.
   */
  shoeProps: THREE.Group[];
}

interface ExtrasParser {
  json: { extras?: Record<string, number> };
  textureLoader: unknown;
  loadImageSource(index: number, loader: unknown): Promise<THREE.Texture>;
}

export function assetUrl(relativePath: string): string {
  const base = import.meta.env.BASE_URL || "/";
  const normalizedBase = base.endsWith("/") ? base : `${base}/`;
  return `${normalizedBase}${relativePath}`;
}

function configureFaceTexture(texture: THREE.Texture, name: string): void {
  texture.name = name;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.flipY = false;
  texture.needsUpdate = true;
}

/**
 * Load the real, bundled DeepSeek-chan GLB plus its Draco decoder, then prepare
 * the skeleton, expression textures and toon/unlit shaders. Nothing is fetched
 * from the network: both the model and decoder live in the app's local bundle.
 */
export async function loadCharacterAsset(options: CharacterAssetOptions = {}): Promise<CharacterAsset> {
  const draco = new DRACOLoader();
  draco.setDecoderPath(assetUrl(DRACO_DECODER_PATH));
  const loader = new GLTFLoader();
  loader.setDRACOLoader(draco);

  let gltf: GLTF;
  try {
    gltf = await loader.loadAsync(assetUrl(CHARACTER_GLB_PATH));
  } finally {
    draco.dispose();
  }
  return prepareCharacterAsset(gltf, options);
}

function downscaleImageSource(source: CanvasImageSource & { width?: number; height?: number; close?: () => void }, maxSize: number): HTMLCanvasElement | null {
  const width = Number(source.width ?? 0);
  const height = Number(source.height ?? 0);
  if (!width || !height) return null;
  const scale = Math.min(1, maxSize / Math.max(width, height));
  if (scale >= 1) return null;
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext("2d");
  if (!context) return null;
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  source.close?.();
  return canvas;
}

/** Replace preview textures with small canvases so the settings preview does not
 * upload full 1536/2048px maps just to draw a 270px tall stage. */
function downscaleTextures(textures: THREE.Texture[], maxSize: number): void {
  const replacements = new Map<object, HTMLCanvasElement>();
  for (const texture of textures) {
    const source = texture.image as (CanvasImageSource & { width?: number; height?: number; close?: () => void }) | null;
    if (!source || typeof source !== "object") continue;
    let replacement = replacements.get(source);
    if (!replacement) {
      const next = downscaleImageSource(source, maxSize);
      if (!next) continue;
      replacements.set(source, next);
      replacement = next;
    }
    texture.image = replacement;
    texture.needsUpdate = true;
  }
}

/**
 * The source rig puts the bodice on `Body` but the waistband, apron, silk
 * skirt and petticoat on a separate `Skirt` bone parented to `Root`. Those two
 * halves are therefore free to drift apart whenever the clips or procedural
 * poses rotate them differently. Rebind every Skirt-weighted vertex to Body
 * so the entire dress deforms as one connected garment. Returns the number of
 * joint influences moved (exposed for tests and diagnostics).
 */
export function connectDressToBody(model: THREE.Object3D): number {
  const bodyBone = model.getObjectByName("Body");
  const skirtBone = model.getObjectByName("Skirt");
  if (!bodyBone || !skirtBone) return 0;

  let moved = 0;
  model.traverse((object) => {
    if (!(object instanceof THREE.SkinnedMesh)) return;
    const { bones } = object.skeleton;
    const bodyIndex = bones.indexOf(bodyBone as THREE.Bone);
    const skirtIndex = bones.indexOf(skirtBone as THREE.Bone);
    if (bodyIndex < 0 || skirtIndex < 0) return;

    const skinIndex = object.geometry.getAttribute("skinIndex") as THREE.BufferAttribute | undefined;
    const skinWeight = object.geometry.getAttribute("skinWeight") as THREE.BufferAttribute | undefined;
    if (!skinIndex || !skinWeight) return;

    const indices = skinIndex.array;
    const stride = skinIndex.itemSize;
    let changed = false;
    for (let i = 0; i < skinIndex.count; i += 1) {
      for (let k = 0; k < stride; k += 1) {
        const offset = i * stride + k;
        if (Number(indices[offset]) !== skirtIndex) continue;
        indices[offset] = bodyIndex;
        moved += 1;
        changed = true;
      }
    }
    if (changed) skinIndex.needsUpdate = true;
  });
  return moved;
}

/**
 * Shoe materials in the bundled model (outline, white sock/patch, navy upper,
 * gold buckle). Used to pull just the shoe triangles out of the skinned mesh.
 */
const SHOE_MATERIAL_NAMES = new Set(["191c3b", "fffaff", "27294c", "efc078"]);

/**
 * Bake each shoe into a standalone, non-skinned prop in the character's root
 * space. Every shoe vertex is rigidly weighted to its Shoe joint, so the
 * current world transform of that joint maps the bind-pose geometry exactly;
 * baking preserves the original smooth normals for the toon shader and reuses
 * the model's own materials (so the thrown shoe is literally her shoe).
 */
function buildShoeProps(model: THREE.Group, shoes: THREE.Object3D[]): THREE.Group[] {
  const skinned: THREE.SkinnedMesh[] = [];
  model.updateMatrixWorld(true);
  model.traverse((object) => {
    if (object instanceof THREE.SkinnedMesh && SHOE_MATERIAL_NAMES.has(object.material.name)) {
      skinned.push(object);
    }
  });
  return shoes.map((shoeBone, legIndex) => {
    const group = new THREE.Group();
    group.name = `ShoeProp${legIndex}`;
    const children: THREE.Mesh[] = [];
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

    for (const mesh of skinned) {
      const geometry = mesh.geometry;
      const skinIndex = geometry.getAttribute("skinIndex") as THREE.BufferAttribute | undefined;
      const skinWeight = geometry.getAttribute("skinWeight") as THREE.BufferAttribute | undefined;
      const position = geometry.getAttribute("position") as THREE.BufferAttribute | undefined;
      const normal = geometry.getAttribute("normal") as THREE.BufferAttribute | undefined;
      const uv = geometry.getAttribute("uv") as THREE.BufferAttribute | undefined;
      if (!skinIndex || !skinWeight || !position || !normal) continue;
      const bones = mesh.skeleton.bones;
      const joint = bones.findIndex((bone) => bone === shoeBone);
      if (joint < 0) continue;
      const isShoeVertex = (index: number): boolean => {
        for (let k = 0; k < skinWeight.itemSize; k += 1) {
          if (skinWeight.getComponent(index, k) > 0.5) {
            return skinIndex.getComponent(index, k) === joint;
          }
        }
        return false;
      };
      const index = geometry.getIndex();
      const triangleCount = index ? index.count / 3 : position.count / 3;
      const remap = new Map<number, number>();
      const localPosition: number[] = [];
      const localNormal: number[] = [];
      const localUv: number[] = [];
      const localIndex: number[] = [];
      const boneMatrix = new THREE.Matrix4().multiplyMatrices(
        bones[joint].matrixWorld,
        mesh.skeleton.boneInverses[joint],
      );
      const fullTransform = new THREE.Matrix4()
        .copy(mesh.matrixWorld)
        .multiply(mesh.bindMatrixInverse)
        .multiply(boneMatrix)
        .multiply(mesh.bindMatrix);
      const normalMatrix = new THREE.Matrix3().getNormalMatrix(fullTransform);
      const p = new THREE.Vector3();
      const n = new THREE.Vector3();
      for (let t = 0; t < triangleCount; t += 1) {
        const a = index ? index.getX(t * 3) : t * 3;
        const b = index ? index.getX(t * 3 + 1) : t * 3 + 1;
        const c = index ? index.getX(t * 3 + 2) : t * 3 + 2;
        if (!isShoeVertex(a) || !isShoeVertex(b) || !isShoeVertex(c)) continue;
        for (const source of [a, b, c]) {
          let mapped = remap.get(source);
          if (mapped === undefined) {
            mapped = localPosition.length / 3;
            remap.set(source, mapped);
            p.fromBufferAttribute(position, source);
            mesh.applyBoneTransform(source, p);
            p.applyMatrix4(mesh.matrixWorld);
            localPosition.push(p.x, p.y, p.z);
            minX = Math.min(minX, p.x);
            minY = Math.min(minY, p.y);
            minZ = Math.min(minZ, p.z);
            maxX = Math.max(maxX, p.x);
            maxY = Math.max(maxY, p.y);
            maxZ = Math.max(maxZ, p.z);
            n.fromBufferAttribute(normal, source).applyMatrix3(normalMatrix).normalize();
            localNormal.push(n.x, n.y, n.z);
            if (uv) localUv.push(uv.getX(source), uv.getY(source));
          }
          localIndex.push(mapped);
        }
      }
      if (localIndex.length === 0) continue;
      const baked = new THREE.BufferGeometry();
      baked.setAttribute("position", new THREE.Float32BufferAttribute(localPosition, 3));
      baked.setAttribute("normal", new THREE.Float32BufferAttribute(localNormal, 3));
      if (localUv.length > 0) baked.setAttribute("uv", new THREE.Float32BufferAttribute(localUv, 2));
      baked.setIndex(localIndex);
      const material = mesh.material as THREE.Material;
      const bakedMesh = new THREE.Mesh(baked, material);
      bakedMesh.name = `ShoeProp${legIndex}:${material.name}`;
      children.push(bakedMesh);
      group.add(bakedMesh);
    }
    if (children.length === 0 || !Number.isFinite(minX)) return group;
    // Re-centre the shoe on its own bounding box so the prop rotates about its
    // middle (hand holds, in-flight tumble and resting on the floor).
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const cz = (minZ + maxZ) / 2;
    for (const child of children) {
      const attr = child.geometry.getAttribute("position") as THREE.BufferAttribute;
      for (let i = 0; i < attr.count; i += 1) {
        attr.setXYZ(i, attr.getX(i) - cx, attr.getY(i) - cy, attr.getZ(i) - cz);
      }
      attr.needsUpdate = true;
      child.geometry.computeBoundingSphere();
      child.geometry.computeBoundingBox();
    }
    group.userData.size = new THREE.Vector3(maxX - minX, maxY - minY, maxZ - minZ);
    // Where the shoe sits on the foot in root space (metres); the choreographer
    // uses it to line the prop up with the lifted foot when she puts it back on.
    group.userData.restCenter = new THREE.Vector3(cx, cy, cz);
    return group;
  });
}

export async function prepareCharacterAsset(
  gltf: GLTF,
  options: CharacterAssetOptions = {},
): Promise<CharacterAsset> {
  const previewVariant = options.variant === "preview";
  const parser = gltf.parser as unknown as ExtrasParser;
  const extras = parser.json.extras ?? {};
  const extrasEntries = Object.entries(extras).filter(
    (entry): entry is [string, number] => typeof entry[1] === "number",
  );
  if (extrasEntries.length === 0) {
    throw new Error("The model is missing its facial-expression texture extras.");
  }

  const faces: Record<string, THREE.Texture> = {};
  const textures: THREE.Texture[] = [];
  const riceFaceNames = [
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
  const baseExpressionNames = new Set(["lids", "shock", "cry", "pout", "happy", "shy"]);
  const riceExpressionNames = new Set<string>(riceFaceNames);
  // The combined Rice-Meal GLB also embeds the earlier Uppies / Faces maps,
  // which are loaded from public/faces at full resolution instead. The lighter
  // settings preview needs the eyelids and the rice face maps it previews.
  const expressionEntries = extrasEntries.filter(([name]) =>
    previewVariant
      ? name === "lids" || riceExpressionNames.has(name)
      : baseExpressionNames.has(name) || riceExpressionNames.has(name),
  );
  await Promise.all(
    expressionEntries.map(async ([name, index]) => {
      const texture = await parser.loadImageSource(index, parser.textureLoader);
      configureFaceTexture(texture, name);
      faces[name] = texture;
      textures.push(texture);
    }),
  );
  const lids = faces.lids;
  if (!lids) {
    throw new Error("The model's closed-eyelid texture is missing.");
  }
  for (const name of riceFaceNames) {
    if (!faces[name]) {
      throw new Error(`The model is missing the rice facial texture "${name}".`);
    }
  }
  // Bundled dizzy expressions (spiral eyes adapted from OpenMoji, CC BY-SA 4.0):
  // face A has the chunky pink triangle mouth, face B the uneven swirls, wavy
  // mouth and sweat drops. Both the overlay and the preview gallery load them
  // so the spell can swap faces between beats.
  const dizzyFace = await new THREE.TextureLoader().loadAsync(assetUrl("faces/dizzy-face.png"));
  configureFaceTexture(dizzyFace, "dizzy");
  faces.dizzy = dizzyFace;
  textures.push(dizzyFace);
  const dizzyFace2 = await new THREE.TextureLoader().loadAsync(assetUrl("faces/dizzy-face-2.png"));
  configureFaceTexture(dizzyFace2, "dizzy2");
  faces.dizzy2 = dizzyFace2;
  textures.push(dizzyFace2);
  // Whistling & mischievous character face maps (with matching closed-eye
  // blink maps), aligned to the upstream model's face UVs. The mischievous
  // face backs the cursor-steal smirk; the whistling face backs the innocent
  // captured whistle. Swapping the lid map to the matching blink frame keeps
  // the drawn eyes, mouth and blush intact while her shared blink weight closes
  // her eyes, so the side glance / fang / pursed lips never flicker.
  const expressionFaces: Array<[key: string, file: string, name: string]> = [
    ["smirk", "faces/mischievous.webp", "mischievous"],
    ["smirkBlink", "faces/mischievousBlink.webp", "mischievousBlink"],
    ["whistle", "faces/whistling.webp", "whistling"],
    ["whistleBlink", "faces/whistlingBlink.webp", "whistlingBlink"],
    // Uppies request faces (calling, expectant wait, happy release) plus their
    // matching drawn blink frames. The preview gallery only shows existing
    // reactions, so skip these extra maps on the lighter preview stage.
    ...(previewVariant
      ? []
      : ([ 
          ["uppies", "faces/uppies.webp", "uppies"],
          ["uppiesBlink", "faces/uppiesBlink.webp", "uppiesBlink"],
          ["uppiesWait", "faces/uppiesWait.webp", "uppiesWait"],
          ["uppiesWaitBlink", "faces/uppiesWaitBlink.webp", "uppiesWaitBlink"],
          ["uppiesJoy", "faces/uppiesJoy.webp", "uppiesJoy"],
        ] as Array<[key: string, file: string, name: string]>)),
  ];
  await Promise.all(
    expressionFaces.map(async ([key, file, name]) => {
      const texture = await new THREE.TextureLoader().loadAsync(assetUrl(file));
      configureFaceTexture(texture, name);
      faces[key] = texture;
      textures.push(texture);
    }),
  );

  const model = gltf.scene;
  let faceMaterial: THREE.MeshBasicMaterial | null = null;
  let baseFaceMap: THREE.Texture | null = null;
  let lashes: THREE.Object3D | null = null;
  const materials: THREE.Material[] = [];
  // The face shader keeps a single lids uniform object so the rig and the
  // gallery preview can point it at a special face's blink map per frame.
  const lidUniform: { value: THREE.Texture } = { value: lids };
  const uniforms: CharacterUniforms = {
    blink: { value: 0 },
    gaze: { value: new THREE.Vector2(0, 0) },
    dizzy: { value: 0 },
    dizzyVariant: { value: 0 },
    time: { value: 0 },
  };

  model.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    if (object instanceof THREE.SkinnedMesh) {
      // Skeleton bounds change dramatically between poses; skipping culling
      // avoids the character vanishing during big turns or run cycles.
      object.frustumCulled = false;
    }
    const rawMaterial = object.material;
    const list: THREE.Material[] = Array.isArray(rawMaterial) ? rawMaterial : [rawMaterial];
    for (const material of list) {
      if (!materials.includes(material)) materials.push(material);
      const name = material.name || "";
      const mapped = material as THREE.Material & { map?: THREE.Texture | null };
      if (mapped.map && !textures.includes(mapped.map)) textures.push(mapped.map);
      // The Rice-Meal pack's baked bowl, rice, spoon and heart materials ship
      // their own hand-painted / ink / glint shading: keep them untouched.
      if (name.startsWith("Rice_")) continue;
      if (material instanceof THREE.MeshBasicMaterial) {
        material.side = THREE.FrontSide;
        if (material.map) {
          material.map.colorSpace = THREE.SRGBColorSpace;
          if (!textures.includes(material.map)) textures.push(material.map);
        }
      }

      if (name === "face" && material instanceof THREE.MeshBasicMaterial) {
        faceMaterial = material;
        baseFaceMap = material.map;
      }
      if (name === "Eyelashes") {
        lashes = object;
        continue;
      }
      if (name === "191c3b") {
        // Inverted-hull outline; keep its unlit dark-navy look untouched.
        continue;
      }

      material.customProgramCacheKey = () => name;
      material.onBeforeCompile = (shader: any) => {
        if (name === "face") {
          Object.assign(shader.uniforms, {
            lids: lidUniform,
            blink: uniforms.blink,
            gaze: uniforms.gaze,
            dizzy: uniforms.dizzy,
            dizzyVariant: uniforms.dizzyVariant,
            time: uniforms.time,
          });
          shader.fragmentShader =
            "uniform sampler2D lids; uniform float blink; uniform vec2 gaze; uniform float dizzy; uniform float dizzyVariant; uniform float time;\n" +
            shader.fragmentShader.replace(
              "#include <map_fragment>",
              `vec2 fuv = vMapUv;
              vec4 baseCol = texture2D(map, fuv, -0.42);
              // Dizzy spell: two expression reels that swap between beats.
              // Face A spins the OpenMoji spiral eyes; face B spins its uneven
              // swirls the other way and makes the temple sweat drops drip.
              // Every sampling disc and drip zone stays on clean flat skin.
              if (dizzy > 0.001) {
                if (dizzyVariant > 0.5) {
                  // Live sweat drops on the right temple: slide the cluster down
                  // and back on a loop. The zone sits on clean skin beside the
                  // small swirl, so the offset stays seamless.
                  float dripR = 0.5 + 0.5 * sin(time * 6.1 + 1.9);
                  if (fuv.x > 0.825 && fuv.x < 0.920 && fuv.y > 0.500 && fuv.y < 0.790) {
                    baseCol = texture2D(map, vec2(fuv.x - 0.0025 * sin(time * 5.2 + 0.8), fuv.y - 0.05 * dripR), -0.42);
                  }
                  vec2 bC = vec2(0.28125, 0.58984);
                  vec2 bL = fuv - bC;
                  if (dot(bL, bL) < 0.12305 * 0.12305) {
                    float a = -time * 6.3 + sin(time * 2.5) * 0.5;
                    float pulse = 1.0 - 0.055 * (0.5 + 0.5 * sin(time * 7.2));
                    float s = sin(a) * pulse;
                    float c = cos(a) * pulse;
                    bL = vec2(c * bL.x - s * bL.y, s * bL.x + c * bL.y);
                    baseCol = texture2D(map, bC + bL, -0.42);
                  }
                  vec2 sC = vec2(0.72656, 0.62109);
                  vec2 bR = fuv - sC;
                  if (dot(bR, bR) < 0.08984 * 0.08984) {
                    float a = time * 5.1 + sin(time * 2.1 + 1.1) * 0.42;
                    float pulse = 1.0 - 0.05 * (0.5 + 0.5 * sin(time * 6.4 + 0.7));
                    float s = sin(a) * pulse;
                    float c = cos(a) * pulse;
                    bR = vec2(c * bR.x - s * bR.y, s * bR.x + c * bR.y);
                    baseCol = texture2D(map, sC + bR, -0.42);
                  }
                } else {
                  // Face A: spin both spiral eyes around their own centres
                  // (left clockwise, right counter-clockwise) with a tiny pulse.
                  vec2 cL = vec2(0.27598, 0.59863);
                  vec2 cR = vec2(0.72363, 0.59863);
                  float r2 = 0.1172 * 0.1172;
                  vec2 pL = fuv - cL;
                  if (dot(pL, pL) < r2) {
                    float a = time * 5.4 + sin(time * 2.1) * 0.42;
                    float pulse = 1.0 - 0.045 * (0.5 + 0.5 * sin(time * 6.2));
                    float s = sin(a) * pulse;
                    float c = cos(a) * pulse;
                    pL = vec2(c * pL.x - s * pL.y, s * pL.x + c * pL.y);
                    baseCol = texture2D(map, cL + pL, -0.42);
                  }
                  vec2 pR = fuv - cR;
                  if (dot(pR, pR) < r2) {
                    float a = -time * 5.9 - sin(time * 1.8) * 0.38;
                    float pulse = 1.0 - 0.045 * (0.5 + 0.5 * sin(time * 5.5 + 1.4));
                    float s = sin(a) * pulse;
                    float c = cos(a) * pulse;
                    pR = vec2(c * pR.x - s * pR.y, s * pR.x + c * pR.y);
                    baseCol = texture2D(map, cR + pR, -0.42);
                  }
                }
              }
              float ax = abs(fuv.x - 0.5);
              float inEyeX = step(0.103, ax) * step(ax, 0.345);
              float inEyeY = step(0.478, fuv.y) * step(fuv.y, 0.719);
              float inEye = inEyeX * inEyeY;
              if (inEye > 0.5 && blink < 0.99 && dot(gaze, gaze) > 0.000001) {
                float topMask = smoothstep(0.476, 0.502, fuv.y);
                float sideMask = smoothstep(0.350, 0.328, ax) * smoothstep(0.098, 0.120, ax);
                float botMask = smoothstep(0.724, 0.704, fuv.y);
                float mask = topMask * sideMask * botMask;
                vec2 off = gaze * vec2(0.025, 0.018) * mask;
                vec2 suv = fuv - off;
                float sx = clamp(abs(suv.x - 0.5), 0.110, 0.338);
                suv.x = 0.5 + sign(suv.x - 0.5) * sx;
                suv.y = clamp(suv.y, 0.484, 0.714);
                vec4 eyeCol = texture2D(map, suv, -0.42);
                baseCol = mix(baseCol, eyeCol, mask);
              }
              diffuseColor *= mix(baseCol, texture2D(lids, fuv), blink);`,
            );
          return;
        }

        const isHair = name === "wave" || name === "lock";
        const tint = ["fff1e8", "fffaff", "bib", "lace"].includes(name)
          ? "vec3(.86,.78,.89)"
          : "vec3(.64,.66,.84)";
        shader.vertexShader =
          "varying vec3 toonNormal;\n" +
          shader.vertexShader.replace(
            "#include <defaultnormal_vertex>",
            "#include <defaultnormal_vertex>\n toonNormal = transformedNormal;",
          );
        shader.fragmentShader =
          "varying vec3 toonNormal;\n" +
          shader.fragmentShader.replace(
            "#include <map_fragment>",
            `#include <map_fragment>
            float lightAmount = dot(normalize(toonNormal), vec3(-.38, .81, .44));
            diffuseColor.rgb *= mix(${tint}, vec3(1.), ${
              isHair ? "smoothstep(-.65,.5,lightAmount)" : "step(.065,lightAmount)"
            });`,
          );
      };
    }
  });

  if (!faceMaterial || !baseFaceMap) {
    throw new Error("The model is missing its face material.");
  }
  if (!lids) {
    throw new Error("The model is missing its eyelid texture.");
  }

  connectDressToBody(model);

  const named = (name: string): THREE.Object3D | null => model.getObjectByName(name) ?? null;
  const blink = named("Blink");
  const head = named("Head") ?? blink?.parent ?? null;
  const body = named("Body");
  const tail = named("Tail");
  const skeletonRoot = named("Root");
  if (!blink || !head || !body || !tail || !skeletonRoot) {
    throw new Error("The model's skeleton is incomplete.");
  }
  const requiredBone = (name: string): THREE.Object3D => {
    const bone = named(name);
    if (!bone) throw new Error(`The model's skeleton is missing the ${name} bone.`);
    return bone;
  };
  const legs: LegBones[] = [
    { thigh: requiredBone("Thigh1"), shin: requiredBone("Shin1"), shoe: requiredBone("Shoe1") },
    { thigh: requiredBone("Thigh-1"), shin: requiredBone("Shin-1"), shoe: requiredBone("Shoe-1") },
  ];

  const findClip = (name: string): THREE.AnimationClip => {
    const clip = THREE.AnimationClip.findByName(gltf.animations, name);
    if (!clip) {
      const available = gltf.animations.map((item) => item.name).join(", ");
      throw new Error(`Required animation clip "${name}" is missing (found: ${available}).`);
    }
    return clip;
  };
  const clips: CharacterClips = {
    idle: findClip("Idle"),
    walk: findClip("Walk"),
    run: findClip("Run"),
    riceRequest: findClip("RiceRequest"),
    riceThanks: findClip("RiceThanks"),
  };

  // Normalise the imported hierarchy: feet on y = 0 and total height = 2.2.
  // The RiceAnchor prop sits hidden at a scale of zero and a forward offset;
  // exclude it from the bounds so it never shifts her centre or height.
  const riceAnchor = model.getObjectByName("RiceAnchor");
  if (riceAnchor) riceAnchor.removeFromParent();
  model.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  if (!Number.isFinite(size.y) || size.y <= 0.0001) {
    throw new Error("The model has invalid bounds.");
  }
  const scale = CHARACTER_WORLD_HEIGHT / size.y;

  const root = new THREE.Group();
  root.name = "DeepSeekChanRoot";
  const scaleGroup = new THREE.Group();
  scaleGroup.name = "DeepSeekChanScale";
  scaleGroup.add(model);
  if (riceAnchor) body.add(riceAnchor);
  scaleGroup.scale.setScalar(scale);
  scaleGroup.position.set(-center.x * scale, -box.min.y * scale, -center.z * scale);
  root.add(scaleGroup);
  root.updateMatrixWorld(true);
  downscaleTextures(textures, options.maxTextureSize ?? 512);
  const shoeProps = buildShoeProps(model, [legs[0].shoe, legs[1].shoe]);

  return {
    source: gltf,
    root,
    model,
    faces,
    baseFaceMap,
    lids,
    lidUniform,
    faceMaterial,
    lashes,
    bones: {
      root: skeletonRoot,
      head,
      body,
      tail,
      hair: named("Hair"),
      sprout: named("Sprout"),
      blink,
      arms: [named("Arm1"), named("Arm-1")].filter(
        (bone): bone is THREE.Object3D => bone !== null,
      ),
      legs,
    },
    clips,
    uniforms,
    materials,
    textures,
    shoeProps,
  };
}

/** Release the model's GPU allocations (used on reload and window teardown). */
export function disposeCharacterAsset(asset: CharacterAsset): void {
  const geometries = new Set<THREE.BufferGeometry>();
  asset.root.traverse((object) => {
    if (object instanceof THREE.Mesh) {
      if (object.geometry) geometries.add(object.geometry);
    }
  });
  for (const geometry of geometries) geometry.dispose();
  for (const prop of asset.shoeProps) {
    prop.traverse((object) => {
      if (object instanceof THREE.Mesh) {
        if (object.geometry) object.geometry.dispose();
      }
    });
    prop.removeFromParent();
  }
  for (const material of asset.materials) material.dispose();
  for (const texture of asset.textures) texture.dispose();
  asset.root.removeFromParent();
}
