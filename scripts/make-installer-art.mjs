// Generates the WiX MSI installer's banner (493x58) and welcome dialog (493x312)
// artwork from the bundled DeepSeek-chan icon and whale illustration, matching
// the Settings panel's deep-sea maid stationery palette.
import { Resvg } from "@resvg/resvg-js";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { inflateSync } from "node:zlib";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const trayPath = resolve(root, "public", "tray-icon.png");
const whalePath = resolve(root, "public", "DeepSeek-Whale.svg");
if (!existsSync(trayPath)) {
  throw new Error("Missing public/tray-icon.png; run `bun run icons` first.");
}
if (!existsSync(whalePath)) {
  throw new Error("Missing public/DeepSeek-Whale.svg.");
}

const trayDataUrl = `data:image/png;base64,${readFileSync(trayPath).toString("base64")}`;
const whaleSvg = readFileSync(whalePath, "utf8");
const whaleInner = whaleSvg.match(/<svg[^>]*>([\s\S]*)<\/svg>/)?.[1];
if (!whaleInner) throw new Error("Could not read the whale illustration.");

const outDir = resolve(root, "src-tauri", "wix");
mkdirSync(outDir, { recursive: true });

function renderSvg(svg, width) {
  const resvg = new Resvg(svg, { fitTo: { mode: "width", value: width } });
  return resvg.render().asPng();
}

function decodePng(png) {
  if (png.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") {
    throw new Error("Expected a PNG image.");
  }
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idat = [];
  while (offset < png.length) {
    const length = png.readUInt32BE(offset);
    const type = png.toString("ascii", offset + 4, offset + 8);
    const data = png.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === "IDAT") {
      idat.push(data);
    } else if (type === "IEND") {
      break;
    }
    offset += 12 + length;
  }
  if (bitDepth !== 8 || colorType !== 6 || interlace !== 0) {
    throw new Error(`Unsupported PNG format for installer art: depth ${bitDepth}, type ${colorType}, interlace ${interlace}.`);
  }
  const raw = inflateSync(Buffer.concat(idat));
  const bpp = 4;
  const stride = width * bpp;
  const pixels = Buffer.alloc(stride * height);
  const paeth = (a, b, c) => {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)];
    const row = y * (stride + 1) + 1;
    const out = y * stride;
    for (let x = 0; x < stride; x += 1) {
      const value = raw[row + x];
      const left = x >= bpp ? pixels[out + x - bpp] : 0;
      const up = y > 0 ? pixels[out - stride + x] : 0;
      const upLeft = x >= bpp && y > 0 ? pixels[out - stride + x - bpp] : 0;
      let predictor = 0;
      if (filter === 1) predictor = left;
      else if (filter === 2) predictor = up;
      else if (filter === 3) predictor = (left + up) >> 1;
      else if (filter === 4) predictor = paeth(left, up, upLeft);
      else if (filter !== 0) throw new Error(`Unsupported PNG filter ${filter}.`);
      pixels[out + x] = (value + predictor) & 0xff;
    }
  }
  return { width, height, pixels };
}

function writeBmp24(path, { width, height, pixels }) {
  const rowSize = Math.ceil((width * 3) / 4) * 4;
  const pixelSize = rowSize * height;
  const header = Buffer.alloc(54);
  header.write("BM", 0, "ascii");
  header.writeUInt32LE(54 + pixelSize, 2);
  header.writeUInt32LE(54, 10);
  header.writeUInt32LE(40, 14);
  header.writeInt32LE(width, 18);
  header.writeInt32LE(height, 22);
  header.writeUInt16LE(1, 26);
  header.writeUInt16LE(24, 28);
  header.writeUInt32LE(0, 30);
  header.writeUInt32LE(pixelSize, 34);
  header.writeInt32LE(3780, 38);
  header.writeInt32LE(3780, 42);
  const body = Buffer.alloc(pixelSize);
  for (let y = 0; y < height; y += 1) {
    const sourceY = height - 1 - y;
    const destination = y * rowSize;
    for (let x = 0; x < width; x += 1) {
      const source = (sourceY * width + x) * 4;
      const target = destination + x * 3;
      body[target] = pixels[source + 2];
      body[target + 1] = pixels[source + 1];
      body[target + 2] = pixels[source];
    }
  }
  writeFileSync(path, Buffer.concat([header, body]));
}

function bannerSvg() {
  return `
<svg xmlns="http://www.w3.org/2000/svg" width="493" height="58" viewBox="0 0 493 58">
  <defs>
    <linearGradient id="banner-bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#fffefb"/>
      <stop offset="1" stop-color="#f3f8ff"/>
    </linearGradient>
    <linearGradient id="banner-stripe" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#6183ed"/>
      <stop offset="0.58" stop-color="#4465db"/>
      <stop offset="1" stop-color="#3452c5"/>
    </linearGradient>
    <radialGradient id="banner-glow" cx="0.5" cy="0.5" r="0.5">
      <stop offset="0" stop-color="#bfe0ff" stop-opacity="0.72"/>
      <stop offset="1" stop-color="#bfe0ff" stop-opacity="0"/>
    </radialGradient>
    <clipPath id="banner-round">
      <circle cx="458" cy="29" r="20"/>
    </clipPath>
    <pattern id="banner-dots" width="9" height="9" patternUnits="userSpaceOnUse">
      <circle cx="1.5" cy="1.5" r="0.7" fill="#a9c6f3" opacity="0.5"/>
    </pattern>
  </defs>
  <rect width="493" height="58" fill="url(#banner-bg)"/>
  <rect x="0" y="0" width="4" height="58" fill="url(#banner-stripe)"/>
  <path d="M5 53.2 C 32 46.5 53 58.4 80 52.2 S 130 46.5 158 52.6 S 208 58.2 236 52.2 S 286 46.8 314 52.6 S 364 58.1 392 52.2 S 443 46.6 493 52.2"
        fill="none" stroke="#cbdcf5" stroke-width="1.4" stroke-linecap="round" opacity="0.9"/>
  <rect x="396" y="4" width="74" height="48" fill="url(#banner-dots)" opacity="0.45"/>
  <circle cx="458" cy="29" r="29" fill="url(#banner-glow)"/>
  <circle cx="458" cy="29" r="23.5" fill="#fffdf8" stroke="#bad0f3" stroke-width="1.4"/>
  <circle cx="458" cy="29" r="20" fill="#dceaff"/>
  <image href="${trayDataUrl}" x="438" y="9" width="40" height="40" preserveAspectRatio="xMidYMid slice" clip-path="url(#banner-round)"/>
</svg>`;
}

function dialogSvg() {
  return `
<svg xmlns="http://www.w3.org/2000/svg" width="493" height="312" viewBox="0 0 493 312">
  <defs>
    <linearGradient id="ocean" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#142a60"/>
      <stop offset="0.55" stop-color="#1c3c7c"/>
      <stop offset="1" stop-color="#2a58ab"/>
    </linearGradient>
    <linearGradient id="cream" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#fffefb"/>
      <stop offset="0.58" stop-color="#fffdf8"/>
      <stop offset="1" stop-color="#f4f9ff"/>
    </linearGradient>
    <radialGradient id="emblem-glow" cx="0.5" cy="0.5" r="0.5">
      <stop offset="0" stop-color="#8dc2ff" stop-opacity="0.48"/>
      <stop offset="0.62" stop-color="#6da5ff" stop-opacity="0.16"/>
      <stop offset="1" stop-color="#6da5ff" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="right-glow" cx="0.5" cy="0.5" r="0.5">
      <stop offset="0" stop-color="#d9eaff" stop-opacity="0.62"/>
      <stop offset="1" stop-color="#d9eaff" stop-opacity="0"/>
    </radialGradient>
    <clipPath id="emblem-clip">
      <circle cx="82" cy="94" r="45"/>
    </clipPath>
    <pattern id="stars" width="26" height="24" patternUnits="userSpaceOnUse">
      <circle cx="3" cy="4" r="0.8" fill="#eaf4ff" opacity="0.45"/>
      <circle cx="18" cy="14" r="0.55" fill="#ffe3a8" opacity="0.6"/>
      <circle cx="11" cy="21" r="0.5" fill="#ffd0d9" opacity="0.45"/>
    </pattern>
    <pattern id="right-dots" width="13" height="13" patternUnits="userSpaceOnUse">
      <circle cx="2" cy="2" r="0.9" fill="#bcd3f4" opacity="0.42"/>
    </pattern>
  </defs>

  <rect width="493" height="312" fill="url(#cream)"/>

  <!-- Left brand panel -->
  <rect x="0" y="0" width="164" height="312" fill="url(#ocean)"/>
  <rect x="0" y="0" width="164" height="312" fill="url(#stars)" opacity="0.7"/>
  <circle cx="82" cy="96" r="82" fill="url(#emblem-glow)"/>
  <circle cx="82" cy="94" r="57" fill="none" stroke="#cfe3ff" stroke-opacity="0.32" stroke-width="1.4" stroke-dasharray="2.4 5.2"/>
  <circle cx="82" cy="94" r="50.5" fill="#fffdf8" stroke="#bad0f3" stroke-width="1.6"/>
  <circle cx="82" cy="94" r="47.5" fill="#e5f1ff"/>
  <image href="${trayDataUrl}" x="37" y="49" width="90" height="90" preserveAspectRatio="xMidYMid slice" clip-path="url(#emblem-clip)"/>
  <g transform="translate(111 51) rotate(12) scale(1.05)">
    <path d="M16 10.6C12.2 3.8 3 2.8 3 10.8s9.2 7 13 0.2z" fill="#7899f5" stroke="#fffdf8" stroke-width="2" stroke-linejoin="round"/>
    <path d="M18 10.6c3.8-6.8 13-7.8 13 0.2s-9.2 7-13 0.2z" fill="#4d70df" stroke="#fffdf8" stroke-width="2" stroke-linejoin="round"/>
    <path d="M15.2 12.6c-1.4 1.9-2.5 4-2.4 6.3 1.8-.4 3.3-1.7 3.9-3.5.6 1.8 2.1 3.1 3.9 3.5.1-2.3-1-4.4-2.4-6.3z" fill="#3d5fcb" stroke="#fffdf8" stroke-width="1.6" stroke-linejoin="round"/>
    <circle cx="17" cy="10.8" r="3.4" fill="#3858c4" stroke="#fffdf8" stroke-width="2"/>
  </g>

  <text x="82" y="181" text-anchor="middle" font-family="Segoe UI" font-size="18" font-weight="700" fill="#fffdf8" letter-spacing="-0.3">DeepSeek-chan</text>
  <text x="82" y="197" text-anchor="middle" font-family="Segoe UI" font-size="7.1" font-weight="700" fill="#dceaff" letter-spacing="1.55">CURSOR COMPANION</text>
  <rect x="24" y="210" width="116" height="18" rx="9" fill="#ffffff" fill-opacity="0.12" stroke="#ffffff" stroke-opacity="0.3" stroke-width="1"/>
  <circle cx="35" cy="219" r="2.2" fill="#efbe58"/>
  <text x="74" y="221.7" text-anchor="middle" font-family="Segoe UI" font-size="6.6" font-weight="700" fill="#eff6ff" letter-spacing="0.8">UNOFFICIAL FAN PROJECT</text>

  <!-- Layered waves -->
  <path d="M0 253 C 26 239 47 264 74 253 S 122 240 146 252 S 161 255 164 251 L164 312 L0 312 Z" fill="#4a7fe0" fill-opacity="0.55"/>
  <path d="M0 270 C 30 257 50 281 80 270 S 130 258 164 270 L164 312 L0 312 Z" fill="#6fa5f4" fill-opacity="0.42"/>
  <path d="M0 286 C 32 276 54 294 86 286 S 136 276 164 284 L164 312 L0 312 Z" fill="#bfe2ff" fill-opacity="0.3"/>
  <path d="M0 253 C 26 239 47 264 74 253 S 122 240 146 252 S 161 255 164 251" fill="none" stroke="#d8ebff" stroke-opacity="0.5" stroke-width="1.4"/>
  <path d="M0 286 C 32 276 54 294 86 286 S 136 276 164 284" fill="none" stroke="#ffffff" stroke-opacity="0.45" stroke-width="1.2"/>
  <circle cx="26" cy="302" r="2.2" fill="#fffdf8" opacity="0.52"/>
  <circle cx="34" cy="296" r="1.2" fill="#fffdf8" opacity="0.42"/>
  <circle cx="139" cy="300" r="1.8" fill="#fffdf8" opacity="0.48"/>
  <circle cx="146" cy="294" r="1" fill="#fffdf8" opacity="0.38"/>

  <!-- Right porcelains content panel -->
  <rect x="164" y="0" width="329" height="312" fill="url(#cream)"/>
  <circle cx="461" cy="270" r="86" fill="url(#right-glow)"/>
  <rect x="424" y="222" width="69" height="66" fill="url(#right-dots)" opacity="0.55"/>
  <path d="M170 297 C 202 291 224 302 256 296 S 310 290 342 296 S 396 302 428 296 S 470 290 493 295"
        fill="none" stroke="#cbdcf5" stroke-width="1.5" stroke-linecap="round" opacity="0.85"/>
  <path d="M170 304 C 206 298 226 308 260 302 S 316 297 348 303 S 400 308 434 302 S 472 297 493 302"
        fill="none" stroke="#e0ecfb" stroke-width="1.2" stroke-linecap="round" opacity="0.9"/>
  <g transform="translate(423 245) scale(0.36)" opacity="0.72">
    ${whaleInner}
  </g>
  <circle cx="470" cy="237" r="2.2" fill="#cfe6ff" opacity="0.8"/>
  <circle cx="477" cy="230" r="1.3" fill="#ffd4dc" opacity="0.75"/>
  <rect x="163" y="0" width="2" height="312" fill="#d9e8fb"/>
</svg>`;
}

const banner = decodePng(renderSvg(bannerSvg(), 493));
if (banner.width !== 493 || banner.height !== 58) {
  throw new Error(`Banner rendered at ${banner.width}x${banner.height}, expected 493x58.`);
}
const dialog = decodePng(renderSvg(dialogSvg(), 493));
if (dialog.width !== 493 || dialog.height !== 312) {
  throw new Error(`Dialog rendered at ${dialog.width}x${dialog.height}, expected 493x312.`);
}

writeBmp24(resolve(outDir, "banner.bmp"), banner);
writeBmp24(resolve(outDir, "dialog.bmp"), dialog);
console.log("Installer art generated: src-tauri/wix/banner.bmp (493x58), src-tauri/wix/dialog.bmp (493x312).");
