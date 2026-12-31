#!/usr/bin/env node
/**
 * Gate G3: enforce Rust formatting, clippy with warnings denied, and the
 * backend's unit tests.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const appDir = resolve(root, "src-tauri");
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
  console.log(`\n$ cargo ${args.join(" ")}   (${label})`);
  const result = spawnSync("cargo", args, {
    cwd: appDir,
    stdio: "inherit",
    env: { ...process.env, CARGO_TERM_COLOR: "never" },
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

assert(existsSync(resolve(appDir, "Cargo.toml")), "src-tauri/Cargo.toml exists");
assert(existsSync(resolve(appDir, "Cargo.lock")), "src-tauri/Cargo.lock is committed for reproducible builds");
const rustFiles = readdirSync(resolve(appDir, "src")).filter((name) => name.endsWith(".rs"));
const rustSource = rustFiles
  .map((name) => readFileSync(resolve(appDir, "src", name), "utf8"))
  .join("\n");
const testCount = (rustSource.match(/#\[test\]/g) ?? []).length;
assert(testCount >= 10, `backend contains ${testCount} unit tests`);
assert(
  rustSource.includes("windows_subsystem = \"windows\""),
  "release binary suppresses the console window",
);
for (const required of [
  "SetWindowsHookExW",
  "WH_MOUSE_LL",
  "WS_EX_TRANSPARENT",
  "WS_EX_LAYERED",
  "WS_EX_TOOLWINDOW",
  "WS_EX_NOACTIVATE",
  "HWND_TOPMOST",
]) {
  assert(rustSource.includes(required), `Windows overlay/input code references ${required}`);
}
assert(
  rustSource.includes("tauri_plugin_single_instance") &&
    rustSource.includes("tauri_plugin_global_shortcut") &&
    rustSource.includes("tauri_plugin_autostart"),
  "Tauri singleton, shortcut, and autostart plugins are wired",
);

runStep("cargo fmt --check", ["fmt", "--all", "--", "--check"]);
const clippyOk = runStep("cargo clippy (warnings denied)", [
  "clippy",
  "--all-targets",
  "--",
  "-D",
  "warnings",
]);
const testsOk = runStep("cargo test", ["test"]);

if (clippyOk && testsOk) pass("Rust backend compiles cleanly with clippy -D warnings and tests pass");

if (failures.length > 0) {
  console.error(`\nRUST VERIFICATION FAILED (${failures.length} problem${failures.length === 1 ? "" : "s"})`);
  process.exit(1);
}
console.log("\nRUST VERIFICATION PASSED");
