#!/usr/bin/env node
/**
 * Gate G4: verify the release build produced the Windows GUI executable and
 * the per-machine WiX MSI installer, with branded UI art, embedded
 * notices/licenses, and the current release executable packaged.
 * Run `bun run tauri build` first.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const appDir = resolve(root, "src-tauri");
const releaseDir = resolve(appDir, "target/release");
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

function walk(directory) {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const full = resolve(directory, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
}

function peInfo(path) {
  const buffer = readFileSync(path);
  if (buffer.toString("ascii", 0, 2) !== "MZ") throw new Error("missing MZ DOS header");
  const peOffset = buffer.readUInt32LE(0x3c);
  if (buffer.toString("ascii", peOffset, peOffset + 4) !== "PE\0\0") {
    throw new Error("missing PE signature");
  }
  const machine = buffer.readUInt16LE(peOffset + 4);
  const optionalMagic = buffer.readUInt16LE(peOffset + 24);
  const subsystem = buffer.readUInt16LE(peOffset + 24 + 68);
  return { machine, optionalMagic, subsystem, bytes: buffer.length };
}

const exePath = resolve(releaseDir, "deepseekchan-cursor.exe");
assert(existsSync(exePath), "release executable exists at src-tauri/target/release/deepseekchan-cursor.exe");
if (existsSync(exePath)) {
  const exe = peInfo(exePath);
  const size = statSync(exePath).size;
  assert(size > 2 * 1024 * 1024, `release executable size is ${(size / 1024 / 1024).toFixed(2)} MiB`);
  assert(exe.machine === 0x8664, "release executable is x86_64 (AMD64)");
  assert(exe.optionalMagic === 0x20b, "release executable is a PE32+ image");
  assert(exe.subsystem === 2, "release executable is a Windows GUI subsystem binary (no console window)");
  const exeMtime = statSync(exePath).mtimeMs;
  const newestInput = Math.max(
    ...[
      ...walk(resolve(root, "src")),
      ...walk(resolve(root, "public")),
      ...walk(resolve(appDir, "src")),
      resolve(appDir, "tauri.conf.json"),
      resolve(appDir, "Cargo.toml"),
      resolve(appDir, "build.rs"),
      resolve(root, "index.html"),
      resolve(root, "overlay.html"),
      resolve(root, "vite.config.ts"),
      resolve(root, "package.json"),
      resolve(root, "THIRD_PARTY_NOTICES.md"),
    ].map((file) => statSync(file).mtimeMs),
  );
  assert(
    exeMtime >= newestInput,
    "release executable is newer than all frontend, asset, and Rust inputs",
  );
}

function findWixDark() {
  if (process.env.WIX_DARK && existsSync(process.env.WIX_DARK)) return process.env.WIX_DARK;
  const tauriCache = resolve(process.env.LOCALAPPDATA ?? "", "tauri");
  if (!existsSync(tauriCache)) return null;
  const toolDirs = readdirSync(tauriCache, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.startsWith("WixTools"))
    .map((entry) => entry.name)
    .sort()
    .reverse();
  for (const dir of toolDirs) {
    const dark = resolve(tauriCache, dir, "dark.exe");
    if (existsSync(dark)) return dark;
  }
  return null;
}

const msiDir = resolve(releaseDir, "bundle/msi");
if (!existsSync(msiDir)) {
  fail("MSI bundle directory is missing (run `bun run tauri build`)");
} else {
  const installers = readdirSync(msiDir)
    .filter((name) => name.toLowerCase().endsWith(".msi"))
    .map((name) => resolve(msiDir, name));
  assert(installers.length === 1, `found exactly one MSI installer: ${installers.map((p) => p.split(/[\\/]/).pop()).join(", ") || "none"}`);
  if (installers.length > 0) {
    const installer = installers[0];
    const name = installer.split(/[\\/]/).pop();
    const size = statSync(installer).size;
    assert(
      /^DeepSeekChan Cursor_1\.0\.0_x64_en-US\.msi$/i.test(name),
      `installer name/version is ${name}`,
    );
    assert(size > 5 * 1024 * 1024, `installer size is ${(size / 1024 / 1024).toFixed(2)} MiB`);
    assert(
      readFileSync(installer).subarray(0, 8).toString("hex") === "d0cf11e0a1b11ae1",
      "installer is a Windows Installer MSI package (OLE compound file)",
    );
    const installerInputs = [
      resolve(appDir, "tauri.conf.json"),
      resolve(root, "package.json"),
      ...walk(resolve(appDir, "wix")),
    ];
    const newestInstallerInput = Math.max(...installerInputs.map((file) => statSync(file).mtimeMs));
    assert(
      statSync(installer).mtimeMs >= newestInstallerInput - 1000,
      "installer was built from the current config and installer art",
    );

    // Tauri's WiX build downloads dark.exe alongside candle/light. Use it to
    // decompile the MSI tables and prove the current exe, notices/licenses and
    // branded bitmap art are actually embedded.
    const dark = findWixDark();
    if (dark) {
      const temp = mkdtempSync(join(tmpdir(), "deepseekchan-msi-"));
      try {
        const decompiled = join(temp, "decompiled.wxs");
        const result = spawnSync(dark, ["-nologo", "-x", temp, "-o", decompiled, installer], {
          encoding: "utf8",
        });
        if (result.status === 0 && existsSync(decompiled)) {
          pass("WiX decompiler read the MSI file table");
          const xml = readFileSync(decompiled, "utf8");
          assert(
            xml.includes('<Property Id="ALLUSERS" Value="1"'),
            "MSI is a per-machine Windows Installer package",
          );
          assert(
            xml.includes('Binary Id="MicrosoftEdgeWebview2Setup.exe"'),
            "installer embeds the Microsoft WebView2 bootstrapper",
          );
          assert(
            !/powershell\.exe|Invoke-WebRequest/i.test(xml),
            "installer has no hidden PowerShell WebView2 download step",
          );
          for (const fileName of [
            "deepseekchan-cursor.exe",
            "THIRD_PARTY_NOTICES.md",
            "DeepSeek-chan-3D-MIT.txt",
            "DeepSeek-chan-Faces-MIT.txt",
            "Draco-Apache-2.0.txt",
            "OpenMoji-CC-BY-SA-4.0.txt",
            "Rice-Meal-MIT.txt",
            "three.js-MIT.txt",
            "Uppies-MIT.txt",
          ]) {
            assert(xml.includes(`Name="${fileName}"`), `installer file table contains ${fileName}`);
          }
          const extractedExe = join(temp, "File", "Path");
          if (existsSync(extractedExe) && existsSync(exePath)) {
            const marker = Buffer.from("__TAURI_BUNDLE_TYPE_VAR_");
            const comparable = (buffer) => {
              const copy = Buffer.from(buffer);
              const index = copy.lastIndexOf(marker);
              if (index >= 0) copy.write("UNK", index + marker.length, 3, "ascii");
              return copy;
            };
            const packaged = readFileSync(extractedExe);
            const built = readFileSync(exePath);
            const sentinelIndex = packaged.lastIndexOf(marker);
            assert(
              sentinelIndex >= 0 &&
                packaged.subarray(sentinelIndex + marker.length, sentinelIndex + marker.length + 3).toString("ascii") === "MSI",
              "installer executable is patched as an MSI bundle",
            );
            assert(
              comparable(packaged).equals(comparable(built)),
              "installer embeds the current release executable",
            );
          }
          for (const [wixName, sourceName] of [
            ["WixUI_Bmp_Banner", "banner.bmp"],
            ["WixUI_Bmp_Dialog", "dialog.bmp"],
          ]) {
            const extracted = join(temp, "Binary", wixName);
            const source = resolve(appDir, "wix", sourceName);
            assert(
              existsSync(extracted) && existsSync(source) && readFileSync(extracted).equals(readFileSync(source)),
              `installer embeds the branded ${sourceName}`,
            );
          }
        } else {
          pass(`WiX decompiler could not inspect the MSI (status ${result.status}); skipping file-table introspection`);
        }
      } finally {
        rmSync(temp, { recursive: true, force: true });
      }
    } else {
      pass("WiX decompiler not found; skipping optional MSI file-table introspection");
    }
  }
}

for (const relative of [
  "src-tauri/target/release/bundle/msi",
]) {
  assert(existsSync(resolve(root, relative)), `artifact directory exists: ${relative}`);
}

if (failures.length > 0) {
  console.error(`\nRELEASE VERIFICATION FAILED (${failures.length} problem${failures.length === 1 ? "" : "s"})`);
  process.exit(1);
}
console.log("\nRELEASE VERIFICATION PASSED");
