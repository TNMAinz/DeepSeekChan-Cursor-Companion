#!/usr/bin/env node
/**
 * Gate G2: run TypeScript typechecking, ESLint, Vitest, and the production
 * Vite build, then verify the built bundle actually contains the local model,
 * Draco decoder, icons, and both HTML entry points.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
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

function runStep(label, args) {
  console.log(`\n$ bun ${args.join(" ")}   (${label})`);
  const result = spawnSync("bun", args, {
    cwd: root,
    stdio: "inherit",
    env: { ...process.env, CI: "1" },
  });
  if (result.error) {
    fail(`${label} could not start: ${result.error.message}`);
    return false;
  }
  if (result.status !== 0) {
    fail(`${label} exited with status ${result.status}`);
    return false;
  }
  pass(`${label} succeeded`);
  return true;
}

function sha256(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function walk(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const full = resolve(directory, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
}

const testFiles = existsSync(resolve(root, "tests"))
  ? readdirSync(resolve(root, "tests")).filter((name) => name.endsWith(".test.ts"))
  : [];
assert(testFiles.length > 0, `unit test files present (${testFiles.join(", ") || "none"})`);

runStep("typecheck", ["run", "typecheck"]);
runStep("lint", ["run", "lint"]);
runStep("unit tests", ["run", "test"]);
const built = runStep("production build", ["run", "build"]);

if (built) {
  const dist = resolve(root, "dist");
  const required = [
    "index.html",
    "overlay.html",
    "models/deepseek-locomotion.glb",
    "draco/draco_decoder.js",
    "draco/draco_decoder.wasm",
    "draco/draco_wasm_wrapper.js",
    "carry-hand/pinch-hand.png",
    "faces/dizzy-face.png",
    "faces/dizzy-face-2.png",
    "faces/mischievous.webp",
    "faces/mischievousBlink.webp",
    "faces/whistling.webp",
    "faces/whistlingBlink.webp",
    "faces/uppies.webp",
    "faces/uppiesBlink.webp",
    "faces/uppiesWait.webp",
    "faces/uppiesWaitBlink.webp",
    "faces/uppiesJoy.webp",
    "uppies/Uppies-tail-left.svg",
    "uppies/Uppies-tail-right.svg",
    "uppies/Happy-heart.svg",
    "DeepSeek-Whale.svg",
    "app-icon.png",
    "tray-icon.png",
  ];
  for (const relative of required) {
    const path = resolve(dist, relative);
    assert(existsSync(path) && statSync(path).size > 0, `dist/${relative} exists`);
  }
  const distModel = resolve(dist, "models/deepseek-locomotion.glb");
  if (existsSync(distModel)) {
    assert(
      sha256(distModel) === "efb0923d76351910fb61c5e933c355f352fbbc93016674406728eb87a56e8755",
      "dist model matches the pinned combined DeepSeek-chan + Rice-Meal GLB checksum",
    );
  }
  for (const face of [
    "faces/dizzy-face.png",
    "faces/dizzy-face-2.png",
    "faces/mischievous.webp",
    "faces/mischievousBlink.webp",
    "faces/whistling.webp",
    "faces/whistlingBlink.webp",
    "faces/uppies.webp",
    "faces/uppiesBlink.webp",
    "faces/uppiesWait.webp",
    "faces/uppiesWaitBlink.webp",
    "faces/uppiesJoy.webp",
    "uppies/Uppies-tail-left.svg",
    "uppies/Uppies-tail-right.svg",
    "uppies/Happy-heart.svg",
  ]) {
    const distFace = resolve(dist, face);
    const sourceFace = resolve(root, `public/${face}`);
    if (existsSync(distFace) && existsSync(sourceFace)) {
      assert(
        sha256(distFace) === sha256(sourceFace),
        `dist ${face} matches the bundled face artwork`,
      );
    }
  }
  const whaleArt = resolve(dist, "DeepSeek-Whale.svg");
  const whaleSource = resolve(root, "public/DeepSeek-Whale.svg");
  if (existsSync(whaleArt) && existsSync(whaleSource)) {
    assert(sha256(whaleArt) === sha256(whaleSource), "dist DeepSeek-Whale.svg matches the bundled slider artwork");
  }
  const files = walk(dist);
  const scripts = files.filter((file) => file.endsWith(".js"));
  const css = files.filter((file) => file.endsWith(".css"));
  assert(scripts.length >= 2, `dist contains built JS chunks (${scripts.length} files)`);
  assert(css.length >= 2, `dist contains built CSS chunks (${css.length} files)`);
  assert(
    files.every((file) => !file.endsWith(".map")),
    "dist contains no source maps",
  );
  const allJs = scripts.map((file) => readFileSync(file, "utf8")).join("\n");
  assert(
    allJs.includes("models/deepseek-locomotion.glb") &&
      allJs.includes("draco/") &&
      allJs.includes("carry-hand/pinch-hand.png") &&
      allJs.includes("faces/dizzy-face.png") &&
      allJs.includes("faces/dizzy-face-2.png") &&
      allJs.includes("faces/mischievous.webp") &&
      allJs.includes("faces/mischievousBlink.webp") &&
      allJs.includes("faces/whistling.webp") &&
      allJs.includes("faces/whistlingBlink.webp") &&
      allJs.includes("faces/uppies.webp") &&
      allJs.includes("faces/uppiesBlink.webp") &&
      allJs.includes("faces/uppiesWait.webp") &&
      allJs.includes("faces/uppiesWaitBlink.webp") &&
      allJs.includes("faces/uppiesJoy.webp") &&
      allJs.includes("uppies/Uppies-tail-left.svg") &&
      allJs.includes("uppies/Uppies-tail-right.svg") &&
      allJs.includes("uppies/Happy-heart.svg") &&
      allJs.includes("RiceRequest") &&
      allJs.includes("RiceThanks") &&
      allJs.includes("DeepSeek-Whale.svg"),
    "built bundle references the local combined model, local Draco decoder, pinch-hand, dizzy-face paths, mischievous/whistling/uppies face + blink paths, Uppies bubble/heart artwork, Rice clips and the whale slider artwork",
  );
  for (const remote of ["cdn.jsdelivr.net", "unpkg.com", "cdnjs.cloudflare.com", "raw.githubusercontent.com"]) {
    assert(!allJs.includes(remote), `built JS does not reference remote CDN ${remote}`);
  }
  for (const html of ["index.html", "overlay.html"]) {
    const content = readFileSync(resolve(dist, html), "utf8");
    const scriptSrcs = [...content.matchAll(/<script[^>]+src="([^"]+)"/g)].map((match) => match[1]);
    assert(scriptSrcs.length > 0, `${html} loads a bundled script`);
    assert(
      scriptSrcs.every((src) => !/^https?:/i.test(src)),
      `${html} loads scripts only from the local bundle (${scriptSrcs.join(", ")})`,
    );
    assert(
      !/<script[^>]+src="[^"]*localhost:1420/i.test(content),
      `${html} has no dev-server URL in the production HTML`,
    );
  }
  const settingsJs = scripts
    .filter((file) => /settings-.*\.js$/.test(file))
    .map((file) => readFileSync(file, "utf8"))
    .join("\n");
  assert(
    settingsJs.includes("Ctrl") && settingsJs.includes("Alt") && settingsJs.includes("Shift"),
    "settings bundle contains the global shortcut UI",
  );
  pass(`built bundle has ${files.length} files and ${(files.reduce((sum, file) => sum + statSync(file).size, 0) / 1024 / 1024).toFixed(2)} MiB`);
}

if (failures.length > 0) {
  console.error(`\nFRONTEND VERIFICATION FAILED (${failures.length} problem${failures.length === 1 ? "" : "s"})`);
  process.exit(1);
}
console.log("\nFRONTEND VERIFICATION PASSED");
