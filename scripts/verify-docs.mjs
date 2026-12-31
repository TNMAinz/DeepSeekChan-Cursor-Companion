#!/usr/bin/env node
/**
 * Gate G6: verify that README, attribution, notices, licenses, and the
 * verification/gate wiring are present, internally consistent, and accurate.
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

function read(relative) {
  const path = resolve(root, relative);
  return existsSync(path) ? readFileSync(path, "utf8") : "";
}

function sha256(relative) {
  return createHash("sha256").update(readFileSync(resolve(root, relative))).digest("hex");
}

const readme = read("README.md");
const notices = read("THIRD_PARTY_NOTICES.md");
const license = read("LICENSE");
const gates = read("GATES.md");
const pkg = JSON.parse(read("package.json") || "{}");

assert(readme.length > 2000, `README.md is substantial (${readme.length} chars)`);
for (const heading of [
  "## Highlights",
  "## Settings",
  "## Controls",
  "## Architecture",
  "## Requirements",
  "## Getting started",
  "## Verification & QA",
  "## Attribution & licenses",
  "## Privacy",
]) {
  assert(readme.includes(heading), `README contains section ${heading}`);
}

for (const phrase of [
  "Unofficial, fan-made project",
  "not affiliated with, endorsed by, or sponsored by DeepSeek",
  "https://github.com/banipest/deepseek-chan-3d",
  "DeepSeek-chan 3D model",
  "MIT License",
  "Three.js",
  "Google Draco",
  "Apache License 2.0",
  "e2dc3ef7779e13c0c6fc80c593c3df3208818e842669df153f5ba431300ade8b",
  "No code, art, audio, branding, or UI from Cat Cursor",
  "Ctrl + Alt + Shift + D",
  "%APPDATA%\\DeepSeekChanCursor\\settings.json",
  "bun run tauri build",
  "bun run tauri dev",
  "bun run verify:assets",
  "bun run verify:frontend",
  "bun run verify:rust",
  "bun run verify:docs",
  "bun run verify:release",
  "scripts/qa/run-live-scenario.mjs",
  "scripts/qa/run-settings-ui.mjs",
  "scripts/qa/run-window-chrome.mjs",
  "scripts/qa/ClickThroughQa.ps1",
  "WebView2",
  "no accounts, API keys, analytics, telemetry, ads, or background network requests",
  "THIRD_PARTY_NOTICES.md",
  "licenses/DeepSeek-chan-3D-MIT.txt",
  "licenses/three.js-MIT.txt",
  "licenses/Draco-Apache-2.0.txt",
  "licenses/OpenMoji-CC-BY-SA-4.0.txt",
  "OpenMoji",
  "CC BY-SA 4.0",
  "public/carry-hand/pinch-hand.png",
  "public/faces/dizzy-face.png",
  "public/faces/dizzy-face-2.png",
  "public/faces/mischievous.webp",
  "public/faces/mischievousBlink.webp",
  "public/faces/whistling.webp",
  "public/faces/whistlingBlink.webp",
  "licenses/DeepSeek-chan-Faces-MIT.txt",
  "licenses/Rice-Meal-MIT.txt",
  "Rice bowl idle",
  "RiceRequest",
  "RiceThanks",
  "DeepSeek-Rice-Meal pack",
  "public/DeepSeek-Whale.svg",
  "whale-handle sliders",
  "assets/dizzy-face.svg",
  "assets/dizzy-face-2.svg",
  "spiral-eye",
  "assets/app-icon-source.png",
  "bun run icons",
]) {
  assert(readme.includes(phrase), `README mentions: ${phrase.slice(0, 68)}`);
}

// All README-local images and links must resolve.
const markdownLinks = [...readme.matchAll(/!?\[[^\]]*\]\(([^)\s]+)\)/g)].map((match) => match[1]);
const localLinks = markdownLinks.filter((target) => !/^https?:\/\//.test(target));
for (const target of localLinks) {
  const clean = decodeURIComponent(target.split("#")[0]);
  assert(existsSync(resolve(root, clean)), `README local link resolves: ${clean}`);
}
assert(localLinks.length >= 3, `README has ${localLinks.length} local links/images`);
for (const shot of [
  "docs/screenshots/showcase-hero.png",
  "docs/screenshots/showcase-reactions.png",
  "docs/screenshots/settings-general.png",
  "docs/screenshots/settings-appearance.png",
  "docs/screenshots/settings-behavior.png",
]) {
  const path = resolve(root, shot);
  assert(existsSync(path) && statSync(path).size > 20_000, `screenshot present: ${shot}`);
}

const modelHash = sha256("public/models/deepseek-locomotion.glb");
const modelSize = statSync(resolve(root, "public/models/deepseek-locomotion.glb")).size;
assert(
  notices.includes(modelHash) && readme.includes(modelHash),
  "model SHA-256 in notices and README matches the bundled GLB",
);
const iconHash = sha256("assets/app-icon-source.png");
assert(
  notices.includes(iconHash),
  "notices record the SHA-256 of the supplied app icon illustration",
);
assert(
  notices.includes("supplied for this project") && !notices.includes("original vector artwork"),
  "notices describe the app icon artwork provenance accurately",
);
assert(
  notices.includes(modelSize.toLocaleString("en-US")),
  `notices state the actual bundled model size (${modelSize.toLocaleString("en-US")} bytes)`,
);
for (const phrase of [
  "unofficial, fan-made desktop companion",
  "not affiliated with, endorsed by, or sponsored by DeepSeek",
  "No source code, artwork, animations, sounds, branding, or UI from Cat Cursor",
  "licenses/DeepSeek-chan-3D-MIT.txt",
  "licenses/Draco-Apache-2.0.txt",
  "licenses/OpenMoji-CC-BY-SA-4.0.txt",
  "licenses/three.js-MIT.txt",
  "licenses/DeepSeek-chan-Faces-MIT.txt",
  "DeepSeek-Rice-Meal pack",
  "RiceRequest",
  "RiceThanks",
  "Rice bowl idle",
  "licenses/Rice-Meal-MIT.txt",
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
  "Whale slider artwork",
  "DeepSeek-Whale.svg",
  "no online accounts, API keys, AI inference, analytics, telemetry, advertising, or background network requests",
]) {
  assert(notices.includes(phrase), `notices contain: ${phrase.slice(0, 68)}`);
}

assert(license.includes("MIT License") && license.includes("Permission is hereby granted"), "project LICENSE is MIT");
assert(license.includes("DeepSeekChan Cursor contributors"), "project LICENSE names the contributors");
for (const [file, marker] of [
  ["licenses/DeepSeek-chan-3D-MIT.txt", "MIT License"],
  ["licenses/three.js-MIT.txt", "MIT License"],
  ["licenses/Draco-Apache-2.0.txt", "Apache License"],
  ["licenses/OpenMoji-CC-BY-SA-4.0.txt", "Attribution-ShareAlike 4.0 International"],
  ["licenses/DeepSeek-chan-Faces-MIT.txt", "MIT License"],
  ["licenses/Rice-Meal-MIT.txt", "MIT License"],
]) {
  const text = read(file).replace(/\s+/g, " ");
  assert(text.length > 800 && text.includes(marker), `third-party license text present: ${file}`);
}

// Package scripts must point at real files, and GATES must reference them.
for (const [name, command] of Object.entries(pkg.scripts ?? {})) {
  if (name.startsWith("verify:")) {
    const target = String(command).replace(/^node\s+/, "").trim();
    assert(existsSync(resolve(root, target)), `package script ${name} points at ${target}`);
    assert(gates.includes(`node ${target}`), `GATES.md references node ${target}`);
  }
}
for (const gate of ["G1", "G2", "G3", "G4", "G5", "G6"]) {
  assert(gates.includes(`- [`) && gates.includes(`${gate}:`), `GATES.md defines ${gate}`);
}
assert(
  gates.includes("ASSET VERIFICATION PASSED") &&
    gates.includes("FRONTEND VERIFICATION PASSED") &&
    gates.includes("RUST VERIFICATION PASSED") &&
    gates.includes("RELEASE VERIFICATION PASSED") &&
    gates.includes("DOCS VERIFICATION PASSED"),
  "GATES.md lists the expected verification markers",
);

// Ensure the bundled screenshot folder is not accidentally git-ignored.
const gitignore = read(".gitignore");
assert(
  !gitignore.split(/\r?\n/).some((line) => line.trim() === "docs/" || line.trim() === "docs/screenshots/"),
  "docs/screenshots is not git-ignored",
);
assert(existsSync(resolve(root, "overlay.html")) && existsSync(resolve(root, "index.html")), "both entry HTML files exist");

if (failures.length > 0) {
  console.error(`\nDOCS VERIFICATION FAILED (${failures.length} problem${failures.length === 1 ? "" : "s"})`);
  process.exit(1);
}
console.log("\nDOCS VERIFICATION PASSED");
