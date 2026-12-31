#!/usr/bin/env node
/**
 * Gate G1: verify the bundled DeepSeek-chan model, local Draco decoders,
 * notice/license texts, and original app icons are present and intact.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const failures = [];

function fail(message) {
  failures.push(message);
  console.error(`FAIL  ${message}`);
}

function pass(message) {
  console.log(`ok    ${message}`);
}

function assert(condition, message) {
  if (condition) pass(message);
  else fail(message);
}

function sha256(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

const MODEL_PATH = resolve(root, "public/models/deepseek-locomotion.glb");
const MODEL_SHA256 = "efb0923d76351910fb61c5e933c355f352fbbc93016674406728eb87a56e8755";
const MODEL_BYTES = 7555348;
/** Original banipest locomotion GLB before the Rice-Meal clips/props were merged. */
const UPSTREAM_MODEL_SHA256 = "e2dc3ef7779e13c0c6fc80c593c3df3208818e842669df153f5ba431300ade8b";

function readGlbJson(path) {
  const buffer = readFileSync(path);
  const magic = buffer.toString("ascii", 0, 4);
  const version = buffer.readUInt32LE(4);
  const declaredLength = buffer.readUInt32LE(8);
  const chunkLength = buffer.readUInt32LE(12);
  const chunkType = buffer.readUInt32LE(16);
  if (magic !== "glTF") throw new Error(`bad GLB magic: ${JSON.stringify(magic)}`);
  if (version !== 2) throw new Error(`unexpected GLB version ${version}`);
  if (declaredLength !== buffer.length) {
    throw new Error(`GLB length header ${declaredLength} does not match file size ${buffer.length}`);
  }
  if (chunkType !== 0x4e4f534a) throw new Error("first GLB chunk is not JSON");
  const json = JSON.parse(buffer.subarray(20, 20 + chunkLength).toString("utf8"));
  return { buffer, json };
}

function checkModel() {
  if (!existsSync(MODEL_PATH)) {
    fail(`model missing at ${MODEL_PATH}`);
    return;
  }
  const size = statSync(MODEL_PATH).size;
  assert(size === MODEL_BYTES, `model size is ${size} bytes (expected ${MODEL_BYTES})`);
  const digest = sha256(MODEL_PATH);
  assert(digest === MODEL_SHA256, `model SHA-256 matches notice (${digest.slice(0, 16)}…)`);
  const upstreamSource = resolve(root, ".model-src/docs/deepseek-locomotion.glb");
  if (existsSync(upstreamSource)) {
    assert(
      sha256(upstreamSource) === UPSTREAM_MODEL_SHA256,
      "local upstream source copy matches the pinned banipest GLB used as the base",
    );
  } else {
    pass("upstream source copy not present (optional local clone); notice hash is authoritative");
  }

  let parsed;
  try {
    parsed = readGlbJson(MODEL_PATH);
  } catch (error) {
    fail(`GLB parse failed: ${error instanceof Error ? error.message : String(error)}`);
    return;
  }
  const { json } = parsed;
  const extensions = Array.isArray(json.extensionsUsed) ? json.extensionsUsed : [];
  assert(
    extensions.includes("KHR_draco_mesh_compression"),
    "model uses KHR_draco_mesh_compression and therefore needs local Draco decoders",
  );
  assert(
    extensions.includes("KHR_materials_unlit"),
    "model uses KHR_materials_unlit toon shading extension",
  );
  const joints = json.skins?.[0]?.joints?.length ?? 0;
  assert(joints === 16, `model skeleton has ${joints} joints (expected 16)`);
  const names = json.nodes?.map((node) => node.name) ?? [];
  for (const bone of ["Root", "Body", "Head", "Blink", "Hair", "Sprout", "Tail", "Skirt", "Thigh1", "Shin1", "Shoe1", "Thigh-1", "Shin-1", "Shoe-1"]) {
    assert(names.includes(bone), `skeleton includes bone/node ${bone}`);
  }

  const animations = json.animations ?? [];
  for (const nodeName of ["RiceAnchor", "BowlLevel", "WhaleBowl", "RiceMound", "MealSpoon", "Spoonful", "MealHeart"]) {
    assert(names.includes(nodeName), `combined model includes Rice-Meal node ${nodeName}`);
  }
  for (const pour of [0, 1, 2, 3, 4, 5]) {
    assert(names.includes(`RicePour${pour}`), `combined model includes RicePour${pour}`);
  }
  const materialNames = json.materials?.map((material) => material.name) ?? [];
  for (const material of ["Rice_Porcelain", "Rice_HandPaint", "Rice_Ink", "Rice_Glint"]) {
    assert(materialNames.includes(material), `combined model includes Rice-Meal material ${material}`);
  }

  const expectedClips = [
    ["Idle", 5, 48],
    ["Walk", 7 / 6, 48],
    ["Run", 0.75, 48],
    ["RiceRequest", 7.5, 48],
    ["RiceThanks", 13.175, 48],
  ];
  for (const [clipName, expectedDuration, minChannels] of expectedClips) {
    const clip = animations.find((animation) => animation.name === clipName);
    if (!clip) {
      fail(`animation clip ${clipName} is missing`);
      continue;
    }
    const duration = Math.max(
      ...clip.samplers.map((sampler) => json.accessors?.[sampler.input]?.max?.[0] ?? 0),
    );
    assert(
      Math.abs(duration - expectedDuration) < 0.01 && clip.channels.length >= minChannels,
      `animation ${clipName} is ${duration.toFixed(3)} s with ${clip.channels.length} channels`,
    );
  }

  const extras = json.extras ?? {};
  for (const expression of [
    "lids", "shock", "cry", "pout", "happy", "shy",
    "ricePlease", "ricePleaseBlink", "riceWow", "riceYay", "riceScoop",
    "riceBite", "riceChew", "riceMmm", "riceFull",
  ]) {
    assert(
      typeof extras[expression] === "number",
      `model exposes facial expression texture extra "${expression}"`,
    );
  }
}

function checkDraco() {
  const files = [
    ["public/draco/draco_decoder.js", 400_000, "DracoDecoderModule"],
    ["public/draco/draco_decoder.wasm", 150_000, null],
    ["public/draco/draco_wasm_wrapper.js", 40_000, "DracoDecoderModule"],
  ];
  for (const [relative, minimumBytes, marker] of files) {
    const path = resolve(root, relative);
    if (!existsSync(path)) {
      fail(`missing local Draco asset ${relative}`);
      continue;
    }
    const size = statSync(path).size;
    assert(size >= minimumBytes, `${relative} is present (${size} bytes)`);
    const content = readFileSync(path);
    if (relative.endsWith(".wasm")) {
      assert(content.subarray(0, 4).toString("hex") === "0061736d", `${relative} has a valid WASM header`);
    } else if (marker) {
      assert(content.includes(Buffer.from(marker)), `${relative} exports ${marker}`);
    }
  }
}

function checkNoticesAndIcons() {
  const licenses = [
    ["licenses/DeepSeek-chan-3D-MIT.txt", "MIT License"],
    ["licenses/Draco-Apache-2.0.txt", "Apache License"],
    ["licenses/three.js-MIT.txt", "MIT License"],
    ["licenses/OpenMoji-CC-BY-SA-4.0.txt", "Attribution-ShareAlike 4.0 International"],
    ["licenses/DeepSeek-chan-Faces-MIT.txt", "MIT License"],
    ["licenses/Uppies-MIT.txt", "MIT License"],
    ["licenses/Rice-Meal-MIT.txt", "MIT License"],
    ["LICENSE", "MIT License"],
  ];
  for (const [relative, marker] of licenses) {
    const path = resolve(root, relative);
    assert(existsSync(path), `license file exists: ${relative}`);
    if (existsSync(path)) {
      const text = readFileSync(path, "utf8").replace(/\s+/g, " ");
      assert(text.includes(marker), `${relative} contains ${marker}`);
    }
  }

  const noticesPath = resolve(root, "THIRD_PARTY_NOTICES.md");
  const notices = existsSync(noticesPath) ? readFileSync(noticesPath, "utf8") : "";
  if (!existsSync(noticesPath)) {
    fail("THIRD_PARTY_NOTICES.md is missing");
  } else {
    const required = [
      "unofficial, fan-made",
      "not affiliated with, endorsed by, or sponsored by DeepSeek",
      "https://github.com/banipest/deepseek-chan-3d",
      MODEL_SHA256,
      "deepseek-locomotion.glb",
      "MIT License",
      "Three.js",
      "Google Draco",
      "Apache License 2.0",
      "Cat Cursor",
      "No source code, artwork, animations, sounds, branding, or UI from Cat Cursor",
      "licenses/DeepSeek-chan-3D-MIT.txt",
      "licenses/Draco-Apache-2.0.txt",
      "licenses/three.js-MIT.txt",
      "Web Audio API",
      "no online accounts, API keys, AI inference, analytics, telemetry, advertising, or background network requests",
      "%APPDATA%/DeepSeekChanCursor/settings.json",
      "OpenMoji",
      "CC BY-SA 4.0",
      "https://openmoji.org",
      "pinch-hand.png",
      "dizzy-face.png",
      "dizzy-face-2.png",
      "face with spiral eyes",
      "wavy open mouth",
      "DeepSeek-chan Faces pack",
      "mischievous.webp",
      "mischievousBlink.webp",
      "whistling.webp",
      "whistlingBlink.webp",
      "licenses/DeepSeek-chan-Faces-MIT.txt",
      "DeepSeek-Uppies pack",
      "uppiesWait.webp",
      "uppiesWaitBlink.webp",
      "uppiesJoy.webp",
      "Uppies-tail-left.svg",
      "Uppies-tail-right.svg",
      "Happy-heart.svg",
      "licenses/Uppies-MIT.txt",
      "DeepSeek-Rice-Meal pack",
      "RiceRequest",
      "RiceThanks",
      "RiceAnchor",
      "WhaleBowl",
      "MealSpoon",
      "empty blue whale bowl",
      "licenses/Rice-Meal-MIT.txt",
      "DeepSeek-Whale.svg",
      "Whale slider artwork",
    ];
    for (const phrase of required) {
      assert(notices.includes(phrase), `notices mention: ${phrase.slice(0, 62)}`);
    }
  }

  for (const relative of [
    "assets/app-icon-source.png",
    "public/app-icon.png",
    "public/tray-icon.png",
    "src-tauri/icons/icon.ico",
    "src-tauri/icons/32x32.png",
    "src-tauri/icons/128x128.png",
    "src-tauri/icons/128x128@2x.png",
    "src-tauri/icons/tray.png",
  ]) {
    const path = resolve(root, relative);
    assert(existsSync(path) && statSync(path).size > 500, `icon asset exists: ${relative}`);
  }

  const pngSize = (relative) => {
    const buffer = readFileSync(resolve(root, relative));
    const signature = buffer.subarray(0, 8).toString("hex");
    return {
      isPng: signature === "89504e470d0a1a0a",
      width: buffer.readUInt32BE(16),
      height: buffer.readUInt32BE(20),
    };
  };
  const sourceIcon = pngSize("assets/app-icon-source.png");
  assert(
    sourceIcon.isPng && sourceIcon.width === 1254 && sourceIcon.height === 1254,
    `icon source illustration is 1254×1254 PNG (${sourceIcon.width}×${sourceIcon.height})`,
  );
  const webpSize = (path) => {
    const buffer = readFileSync(path);
    const isWebp =
      buffer.length > 32 &&
      buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
      buffer.subarray(8, 12).toString("ascii") === "WEBP";
    let width = 0;
    let height = 0;
    if (isWebp) {
      const chunk = buffer.subarray(12, 16).toString("ascii");
      if (chunk === "VP8X") {
        width = 1 + buffer.readUIntLE(24, 3);
        height = 1 + buffer.readUIntLE(27, 3);
      } else if (chunk === "VP8L") {
        const bits = buffer.readUInt32LE(21);
        width = (bits & 0x3fff) + 1;
        height = ((bits >> 14) & 0x3fff) + 1;
      } else if (chunk === "VP8 ") {
        width = buffer.readUInt16LE(26) & 0x3fff;
        height = buffer.readUInt16LE(28) & 0x3fff;
      }
    }
    return { isWebp, width, height };
  };
  for (const [relative, expected] of [
    ["public/app-icon.png", 1024],
    ["public/carry-hand/pinch-hand.png", 512],
    ["public/faces/dizzy-face.png", 512],
    ["public/faces/dizzy-face-2.png", 512],
    ["public/tray-icon.png", 256],
    ["src-tauri/icons/tray.png", 256],
    ["src-tauri/icons/32x32.png", 32],
    ["src-tauri/icons/128x128.png", 128],
    ["src-tauri/icons/128x128@2x.png", 256],
  ]) {
    const size = pngSize(relative);
    assert(
      size.isPng && size.width === expected && size.height === expected,
      `${relative} is a ${expected}×${expected} PNG`,
    );
  }
  const iconSourceHash = sha256(resolve(root, "assets/app-icon-source.png"));
  assert(
    notices.includes(iconSourceHash),
    "notices record the supplied illustration's SHA-256",
  );
  const handPath = resolve(root, "public/carry-hand/pinch-hand.png");
  if (existsSync(handPath)) {
    const handHash = sha256(handPath);
    assert(notices.includes(handHash), "notices record the pinch-hand artwork's SHA-256");
  }
  const handSource = resolve(root, "assets/carry-hand-pinch.svg");
  assert(
    existsSync(handSource) && statSync(handSource).size > 500,
    "carry pinch-hand SVG source exists at assets/carry-hand-pinch.svg",
  );
  for (const [relative, expectedWidth, expectedHeight] of [
    ["public/faces/mischievous.webp", 2048, 2048],
    ["public/faces/mischievousBlink.webp", 2048, 2048],
    ["public/faces/whistling.webp", 2048, 2048],
    ["public/faces/whistlingBlink.webp", 2048, 2048],
    ["public/faces/uppies.webp", 2048, 2048],
    ["public/faces/uppiesBlink.webp", 2048, 2048],
    ["public/faces/uppiesWait.webp", 2048, 2048],
    ["public/faces/uppiesWaitBlink.webp", 2048, 2048],
    ["public/faces/uppiesJoy.webp", 2048, 2048],
  ]) {
    const path = resolve(root, relative);
    if (!existsSync(path)) {
      fail(`missing bundled face map ${relative}`);
      continue;
    }
    const info = webpSize(path);
    assert(
      info.isWebp && info.width === expectedWidth && info.height === expectedHeight,
      `${relative} is a ${expectedWidth}×${expectedHeight} lossless WebP (${info.width}×${info.height})`,
    );
    assert(
      notices.includes(sha256(path)),
      `notices record the ${relative.split("/").pop()} face map's SHA-256`,
    );
  }
  for (const relative of [
    "public/uppies/Uppies-tail-left.svg",
    "public/uppies/Uppies-tail-right.svg",
    "public/uppies/Happy-heart.svg",
  ]) {
    const path = resolve(root, relative);
    if (!existsSync(path)) {
      fail(`missing bundled Uppies artwork ${relative}`);
      continue;
    }
    const svg = readFileSync(path, "utf8");
    assert(
      svg.includes("<svg") && !svg.includes("<script") && !svg.includes("<foreignObject"),
      `bundled Uppies artwork is script-free SVG: ${relative}`,
    );
    assert(
      notices.includes(sha256(path)),
      `notices record the ${relative.split("/").pop()} artwork's SHA-256`,
    );
  }
  const uppiesLicense = resolve(root, "licenses/Uppies-MIT.txt");
  assert(
    existsSync(uppiesLicense) && readFileSync(uppiesLicense, "utf8").includes("MIT License"),
    "licenses/Uppies-MIT.txt preserves the supplied Uppies pack license",
  );
  for (const retired of [
    "public/faces/smirk-face.png",
    "public/faces/whistle-face.png",
    "assets/smirk-face.svg",
    "assets/whistle-face.svg",
  ]) {
    assert(!existsSync(resolve(root, retired)), `the retired prototype face asset is removed: ${retired}`);
  }
  for (const [facePng, faceSvg] of [
    ["public/faces/dizzy-face.png", "assets/dizzy-face.svg"],
    ["public/faces/dizzy-face-2.png", "assets/dizzy-face-2.svg"],
  ]) {
    const facePngPath = resolve(root, facePng);
    if (existsSync(facePngPath)) {
      const faceHash = sha256(facePngPath);
      assert(
        notices.includes(faceHash),
        `notices record the ${facePng.split("/").pop()} texture's SHA-256`,
      );
    }
    const faceSource = resolve(root, faceSvg);
    assert(
      existsSync(faceSource) && statSync(faceSource).size > 500,
      `dizzy face SVG source exists at ${faceSvg}`,
    );
    if (existsSync(faceSource)) {
      const svg = readFileSync(faceSource, "utf8");
      assert(
        svg.includes("openmoji.org/data/color/svg/1F635-200D-1F4AB.svg") &&
          svg.includes("CC BY-SA 4.0"),
        `${faceSvg} documents its OpenMoji source and CC BY-SA 4.0 license`,
      );
      assert(
        notices.includes(sha256(faceSource)),
        `notices record the ${faceSvg} source's SHA-256`,
      );
    }
  }
  const whaleArt = resolve(root, "public/DeepSeek-Whale.svg");
  if (!existsSync(whaleArt)) {
    fail("missing bundled whale slider artwork public/DeepSeek-Whale.svg");
  } else {
    const svg = readFileSync(whaleArt, "utf8");
    assert(
      svg.includes('viewBox="0 0 144 108"') &&
        svg.includes("Blue apron whale with three water droplets") &&
        !svg.includes("<script"),
      "bundled whale slider SVG keeps the supplied 4:3 artwork with three water droplets and no scripts",
    );
    assert(
      notices.includes(sha256(whaleArt)),
      "notices record the DeepSeek-Whale.svg slider artwork's SHA-256",
    );
  }
  assert(
    !existsSync(resolve(root, "public/app-icon.svg")),
    "the retired whale SVG icon has been removed",
  );
  assert(
    !readFileSync(resolve(root, "THIRD_PARTY_NOTICES.md"), "utf8").includes("original vector artwork"),
    "notices no longer claim the old icon as original vector artwork",
  );
}

console.log("Verifying bundled model, Draco decoders, licenses, notices, and icons…");
checkModel();
checkDraco();
checkNoticesAndIcons();

if (failures.length > 0) {
  console.error(`\nASSET VERIFICATION FAILED (${failures.length} problem${failures.length === 1 ? "" : "s"})`);
  process.exit(1);
}
console.log("\nASSET VERIFICATION PASSED");
