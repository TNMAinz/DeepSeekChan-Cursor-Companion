// Generates the DeepSeekChan Cursor app and tray icons from the supplied
// illustration, then lets the Tauri CLI derive the platform icon set (icon.ico,
// PNG sizes, Windows Store tiles, mobile icons).
import { Resvg } from "@resvg/resvg-js";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const sourcePath = resolve(root, "assets", "app-icon-source.png");
if (!existsSync(sourcePath)) {
  throw new Error("Missing icon source at assets/app-icon-source.png");
}
const source = readFileSync(sourcePath);
if (source.toString("ascii", 1, 4) !== "PNG") {
  throw new Error("assets/app-icon-source.png is not a PNG file");
}
const sourceWidth = source.readUInt32BE(16);
const sourceHeight = source.readUInt32BE(20);
const sourceDataUrl = `data:image/png;base64,${source.toString("base64")}`;

const outDir = resolve(root, "public");
mkdirSync(outDir, { recursive: true });

function renderSvg(svg, width) {
  const resvg = new Resvg(svg, { fitTo: { mode: "width", value: width } });
  return resvg.render().asPng();
}

// Full app icon: the whole rounded-square illustration, downscaled cleanly.
const appSvg = `
<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 ${sourceWidth} ${sourceHeight}">
  <image href="${sourceDataUrl}" x="0" y="0" width="${sourceWidth}" height="${sourceHeight}" preserveAspectRatio="xMidYMid meet"/>
</svg>`;
const appPng = renderSvg(appSvg, 1024);
const pngPath = resolve(outDir, "app-icon.png");
writeFileSync(pngPath, appPng);

// Tray icon: a close-up crop of her face and headpiece so the silhouette and
// expression stay readable at 16–32 px in the Windows notification area.
const cropSize = Math.round(Math.min(sourceWidth, sourceHeight) * 0.72);
const cropX = Math.round((sourceWidth - cropSize) * 0.5);
const cropY = Math.round(sourceHeight * 0.035);
const traySvg = `
<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 ${cropSize} ${cropSize}">
  <defs>
    <clipPath id="tray-round"><rect x="0" y="0" width="${cropSize}" height="${cropSize}" rx="${Math.round(cropSize * 0.22)}"/></clipPath>
  </defs>
  <g clip-path="url(#tray-round)">
    <image href="${sourceDataUrl}" x="${-cropX}" y="${-cropY}" width="${sourceWidth}" height="${sourceHeight}"/>
  </g>
</svg>`;
const trayPng = renderSvg(traySvg, 256);
writeFileSync(resolve(outDir, "tray-icon.png"), trayPng);

const tauriJs = resolve(root, "node_modules", "@tauri-apps", "cli", "tauri.js");
execFileSync(process.execPath, [tauriJs, "icon", pngPath, "--output", resolve(root, "src-tauri", "icons")], {
  cwd: root,
  stdio: "inherit",
});
// Use the compact tray image for the Windows notification area.
writeFileSync(resolve(root, "src-tauri", "icons", "tray.png"), trayPng);
console.log("Icon generation completed from assets/app-icon-source.png.");
