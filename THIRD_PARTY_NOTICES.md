# Third-Party Notices & Attribution

**DeepSeekChan Cursor** is an unofficial, fan-made desktop companion. It is not affiliated with, endorsed by, or sponsored by DeepSeek (Hangzhou DeepSeek Artificial Intelligence Basic Technology Research Co., Ltd.) or any of its affiliates. "DeepSeek" and the DeepSeek-chan character design belong to their respective rights holders. The companion is a non-commercial fan project that uses a community-created, openly licensed 3D model.

The desktop-companion interaction idea (a character that follows the pointer, walks, runs and naps) was inspired in general terms by Cat Cursor and similar desktop pets. **No source code, artwork, animations, sounds, branding, or UI from Cat Cursor or brocketdesign are copied, forked, extracted, or otherwise used in this project.** All application code, UI design, and synthesized audio in this repository were created originally for DeepSeekChan Cursor; the application and tray icons derive from a separately supplied DeepSeek-chan fan illustration, the carry pinch-hand artwork and the dizzy face artwork's spiral eyes derive from OpenMoji emoji, and the whistling and mischievous face maps come from the supplied DeepSeek-chan Faces pack (see Artwork below).

## Bundled 3D character model

- **Asset:** `deepseek-locomotion.glb` (combined Draco-compressed glTF 2.0 binary, 7,555,348 bytes)
- **Bundled at:** `public/models/deepseek-locomotion.glb` (packaged inside the application's local frontend bundle)
- **SHA-256:** `efb0923d76351910fb61c5e933c355f352fbbc93016674406728eb87a56e8755`
- **Source repository:** <https://github.com/banipest/deepseek-chan-3d> · upstream base model SHA-256 `e2dc3ef7779e13c0c6fc80c593c3df3208818e842669df153f5ba431300ade8b`
- **Interactive upstream preview:** <https://banipest.github.io/deepseek-chan-3d/>
- **Author / copyright:** banipest and the deepseek-chan-3d contributors, Copyright (c) 2026; Rice-Meal additions Copyright (c) 2026 (see below)
- **License:** MIT License — full license texts are preserved at `licenses/DeepSeek-chan-3D-MIT.txt` and `licenses/Rice-Meal-MIT.txt`
- **Contents used:** the actual rigged character, toon materials, inverted-hull outlines, 16-bone skeleton (`Root`, `Body`, `Head`, `Blink`, `Hair`, `Sprout`, `Tail`, `Skirt`, arms, legs), `Idle` (5 s), `Walk` (1.167 s) and `Run` (0.75 s) clips, the supplied Rice-Meal additions (`RiceRequest` 7.5 s and `RiceThanks` 13.175 s clips, the `RiceAnchor` bowl/spoon/rice/heart props, and the rice face maps), and the facial-expression texture extras (`lids`, `shock`, `cry`, `pout`, `happy`, `shy`, plus the Uppies/faces/rice maps described below). The GLB is loaded locally at runtime; the upstream GitHub Pages site and the upstream CDN fallbacks are never contacted.

The upstream model was generated procedurally with Blender Python and is distributed under the MIT License. The MIT license covers the repository's code and 3D assets; underlying character-design and trademark rights, if any, remain with their respective owners. This project identifies itself as an unofficial fan-made companion and does not claim official status.

## Runtime renderer and decoders

### Three.js

- **Version:** 0.180.0
- **Use:** WebGL rendering, glTF loading, skeletal animation, Draco decoding integration
- **License:** MIT — full text at `licenses/three.js-MIT.txt`
- **Project:** <https://threejs.org/> · <https://github.com/mrdoob/three.js>
- **Copyright:** © 2010-2026 three.js authors

### Google Draco (glTF decoder assets)

- **Files bundled:** `public/draco/draco_decoder.js`, `public/draco/draco_decoder.wasm`, `public/draco/draco_wasm_wrapper.js`
- **Use:** local decompression of the Draco-compressed DeepSeek-chan GLB. No decoder is fetched from a CDN.
- **License:** Apache License 2.0 — full text at `licenses/Draco-Apache-2.0.txt`
- **Project:** <https://github.com/google/draco>
- **Copyright:** Google LLC

## Desktop shell and libraries

- **Tauri** 2.x (MIT / Apache-2.0) and **tao** / **wry** (MIT / Apache-2.0) — native window, WebView2 integration and IPC.
- **tauri-plugin-single-instance**, **tauri-plugin-autostart**, **tauri-plugin-global-shortcut** (MIT / Apache-2.0) — single-instance forwarding, optional Windows startup registration, and the `Ctrl+Alt+Shift+D` toggle registration.
- **Rust standard library** and crates listed in `src-tauri/Cargo.lock` (predominantly MIT / Apache-2.0), including `serde`, `serde_json`, `windows-sys`, `global-hotkey`, and `auto-launch`.
- **WebView2 Runtime** — Microsoft Edge WebView2, provided by Microsoft and used as the embedded browser runtime; it is not redistributed by this project.
- **React** 19 (MIT) — Settings window UI only. The overlay animation loop does not use React.
- **Vite** 7 (MIT), **TypeScript** 5.9 (Apache-2.0), **ESLint** 9 (MIT), **Vitest** 4 (MIT) — development and build tooling; not needed at runtime.

## Audio

All sound effects are generated at runtime with the Web Audio API using original oscillator and noise synthesis written for this project. No third-party or Cat Cursor audio samples are included.

## Artwork

The application and tray icons (`public/app-icon.png`, `public/tray-icon.png`, `src-tauri/icons/*`) are generated from the DeepSeek-chan fan illustration supplied for this project at `assets/app-icon-source.png` (source SHA-256 `405d37c41a8148dd140e954730d55e5ffcf60fd36f4da83e66ed8158bac098ac`). It is an unofficial fan illustration of DeepSeek-chan and is not DeepSeek's corporate logo. Rights in the character design and supplied illustration remain with their respective rights holders; this project does not claim ownership of them.

### Whale slider artwork (supplied for this project)

- **Asset:** `DeepSeek-Whale.svg`, a blue whale with three water droplets bundled unmodified at `public/DeepSeek-Whale.svg`
- **SHA-256:** `6526e3e6c9ab5a67e011ba9daa22de23ff58dc8d9c452cef8ff2a161573f4255`
- **Source:** the "DeepSeek Whale Slider" artwork pack supplied for this project (`DeepSeek-Whale-Slider.zip`); custom artwork.
- **Use:** displayed as a transparent image at 32×24 CSS px as the Settings slider handle and panel-theme swatch whale.

### Carry pinch-hand artwork (OpenMoji)

- **Asset:** `pinch-hand.png` (512×512 PNG) bundled at `public/carry-hand/pinch-hand.png`; modified SVG source at `assets/carry-hand-pinch.svg`
- **SHA-256:** `6850ea454adbcb02df6191f1c89f76a185fa8a88c177d5c711ca3045234ac64b`
- **Source artwork:** OpenMoji "OK hand" emoji (U+1F44C), <https://openmoji.org/data/color/svg/1F44C.svg>
- **Author / project:** OpenMoji — the open-source emoji and icon project (HfG Schwäbisch Gmünd), <https://openmoji.org> · <https://github.com/hfg-gmuend/openmoji>
- **License:** Creative Commons Attribution-ShareAlike 4.0 International (CC BY-SA 4.0) — full license text preserved at `licenses/OpenMoji-CC-BY-SA-4.0.txt`
- **Modifications:** recoloured to a white glove fill (`#ffffff`) with navy (`#1b2447`) lines, rotated 90° counterclockwise, rescaled, and positioned as a hand only — the source is a hand-only emoji and no arm or sleeve was added — so the thumb-and-index pinch point sits at the bottom centre of the texture. The adapted artwork is likewise licensed under CC BY-SA 4.0. The rest of this project remains under the MIT License.

### Whistling & mischievous face artwork (DeepSeek-chan Faces pack)

- **Assets:** lossless 2048×2048 WebP face maps bundled at `public/faces/mischievous.webp`, `public/faces/mischievousBlink.webp`, `public/faces/whistling.webp` and `public/faces/whistlingBlink.webp` (internal expression keys `smirk` / `smirkBlink` and `whistle` / `whistleBlink`). Each open-eyed map has a matching closed-eye blink frame that keeps the same mouth, brows and blush.
- **SHA-256:** `mischievous.webp` `83429415d94feea498b8bd712dd32c1331ef6d9b2da346aaf8a25e36d8e2d6c8`; `mischievousBlink.webp` `bb407d87ddc80e9bfbdf30f2d914507e3a191febb475d0925b87474d4916b7dd`; `whistling.webp` `df31493b36075ebd723e1a5a8dcda70f6b2f660f83f58c27f1f46a9e3d0f93c6`; `whistlingBlink.webp` `d34bdff0eb544bf555f4891f5fd780fbb5e218f829b38fc159c41d907824da0c`
- **Source:** the "DeepSeek-chan · Whistling and Mischievous" DeepSeek-chan Faces pack supplied for this project (`DeepSeek-Chan-Faces.zip`), custom face artwork aligned to banipest's `deepseek-locomotion.glb` face UVs.
- **Author / copyright:** custom additions, Copyright (c) 2026
- **License:** MIT License — full license text preserved at `licenses/DeepSeek-chan-Faces-MIT.txt`
- **Use:** mapped onto the `face` material on the bundled upstream GLB — the mischievous map backs the mischievous cursor-steal smirk, and the whistling map backs the innocent caught-in-the-act whistle. Her shared blink weight swaps the eyelid map to the matching closed-eye frame so the drawn side glance, fang and pursed lips remain in place. Body poses, golden twinkles, sweat drops, music notes and audio remain original project work.

### Uppies face and bubble artwork (DeepSeek-Uppies pack)

- **Assets:** lossless 2048×2048 WebP face maps bundled at `public/faces/uppies.webp`, `public/faces/uppiesBlink.webp`, `public/faces/uppiesWait.webp`, `public/faces/uppiesWaitBlink.webp` and `public/faces/uppiesJoy.webp` (internal expression keys `uppies` / `uppiesBlink`, `uppiesWait` / `uppiesWaitBlink` and `uppiesJoy`); the 2:1 "Uppies?" cloud bubbles `public/uppies/Uppies-tail-left.svg` and `public/uppies/Uppies-tail-right.svg`; and the square heart `public/uppies/Happy-heart.svg`.
- **SHA-256:** `uppies.webp` `a13aa32c6a4e32b2415f06e463dddca877c9fb326de80586edc09ee9f0f44a10`; `uppiesBlink.webp` `7af660082b02e2ea2012afe7633f3f3e017ee491ecd0350d87dc07885e1e98dd`; `uppiesWait.webp` `c06e2b96f8a516d85c012d26afac8f4cfdf14d470661305270a109503f1ca1d9`; `uppiesWaitBlink.webp` `2fa1f512f0a55a3e18668dbbfb0057ce7f08150e6cc3b448c059603b1815fac5`; `uppiesJoy.webp` `77e857de28f05bf775dd2aa1c628c41082e072ac9db7a2328d92ed576d5542af`; `Uppies-tail-left.svg` `e3d5fc090cc498ddc6e7964703ac51b7f309e389e8fe99557e95d6a1247eeb9e`; `Uppies-tail-right.svg` `b1eb67df9341bd8b9dfcd01e466e35ef4ec5a987c63db9988e00a713db6486ae`; `Happy-heart.svg` `acd23f75be301a549a1a293603974e1357ab9d347aa1b11aec8fd397daeb8c57`
- **Source:** the "DeepSeek-Uppies" pack supplied for this project (`DeepSeek-Uppies.zip`), custom face, bubble and heart artwork aligned to banipest's `deepseek-locomotion.glb` face UVs.
- **Author / copyright:** custom additions, Copyright (c) 2026
- **License:** MIT License — full license text preserved at `licenses/Uppies-MIT.txt`
- **Use:** the face maps back the quiet idle Uppies request (`uppiesWait`), the held right-button call (`uppies`) and release joy (`uppiesJoy`), with matching blink frames; the two supplied cloud SVGs display the exact "Uppies?" wording above her head without mirroring or overlaid text, and the heart appears on release. Body poses, audio and placement logic remain original project work.

### Rice bowl idle and meal artwork (DeepSeek-Rice-Meal pack)

- **Assets:** merged into the bundled `public/models/deepseek-locomotion.glb` (combined GLB SHA-256 `efb0923d76351910fb61c5e933c355f352fbbc93016674406728eb87a56e8755`): the `RiceRequest` (7.5 s) and `RiceThanks` (13.175 s) animation clips, the `RiceAnchor` rig (`BowlLevel`, `WhaleBowl`, `RiceMound`, `RicePour0`–`RicePour5`, `MealSpoon`, `Spoonful`, `MealHeart`, `RiceSpark0`–`RiceSpark3`), the `Rice_Porcelain`, `Rice_HandPaint`, `Rice_Ink` and `Rice_Glint` hand-painted bowl/rice materials, and the embedded rice face maps `ricePlease`, `ricePleaseBlink`, `riceWow`, `riceYay`, `riceScoop`, `riceBite`, `riceChew`, `riceMmm` and `riceFull`.
- **Source:** the "DeepSeek-Rice-Meal" pack supplied for this project (`DeepSeek-Rice-Meal.zip`), custom bowl, rice, spoon, heart, face and animation artwork derived from [banipest/deepseek-chan-3d](https://github.com/banipest/deepseek-chan-3d) and the earlier Uppies and rice packs.
- **Author / copyright:** custom additions, Copyright (c) 2026
- **License:** MIT License — full license text preserved at `licenses/Rice-Meal-MIT.txt`
- **Use:** the `RiceRequest` clip plays the quiet idle ask where she raises the empty blue whale bowl in both hands; one ordinary left click serves white rice and plays `RiceThanks` (rice pour, happy hop, six spoonfuls over ten seconds, empty-bowl smile and heart), then restores her idle pose. The overlay and Settings gallery share `src/character/riceMeal.ts`; timing, scheduling, the optional Behavior toggle and UI copy remain project work.

### Dizzy face artwork (OpenMoji spiral eyes)

- **Assets:** `dizzy-face.png` and `dizzy-face-2.png` (512×512 PNGs) bundled at `public/faces/dizzy-face.png` and `public/faces/dizzy-face-2.png`; modified SVG sources at `assets/dizzy-face.svg` and `assets/dizzy-face-2.svg`
- **SHA-256:** `dizzy-face.png` `cd132c1a317e3f3226b2b2e7775fa846dc96ad6f09d9a56f413732838608cfec`; `dizzy-face.svg` `49e4208234250ca23f95557f553aa68cef3f3559aa03d56cfa1774f8923828c2`; `dizzy-face-2.png` `b220c759b678e70485ac566b90636e32a69ebc3445eb131eaaf1bba8eefd5f08`; `dizzy-face-2.svg` `16a70b5a1534ebd1b647f826201666e6605a614a31e32f4e02ec6e074d9f8393`
- **Source artwork:** OpenMoji "face with spiral eyes" emoji (U+1F635 U+200D U+1F4AB), <https://openmoji.org/data/color/svg/1F635-200D-1F4AB.svg>
- **Author / project:** OpenMoji — the open-source emoji and icon project (HfG Schwäbisch Gmünd), <https://openmoji.org> · <https://github.com/hfg-gmuend/openmoji>
- **License:** Creative Commons Attribution-ShareAlike 4.0 International (CC BY-SA 4.0) — full license text preserved at `licenses/OpenMoji-CC-BY-SA-4.0.txt`
- **Modifications:** `dizzy-face.png` / `dizzy-face.svg` recolour the two OpenMoji spiral pupils to the face's warm brown (`#965a3e`), rescale and recompose them onto DeepSeek-chan's skin-tone face texture with new raised eyebrows, soft hatched blush and a chunky pink triangle mouth with a thick dark outline. `dizzy-face-2.png` / `dizzy-face-2.svg` are an alternate reeling expression in the same style with original uneven round swirl eyes, lopsided brows, a wavy open mouth and blue sweat drops. During the dizzy reaction both faces are animated in the face shader: the spiral/swirl eyes spin around their own centres and the right temple sweat drops slide down and back, while glossy blue droplet sprites fly off her temples. The adapted artwork is likewise licensed under CC BY-SA 4.0. The rest of this project remains under the MIT License.

## Privacy and offline behavior

DeepSeekChan Cursor runs entirely on the local computer. It has no online accounts, API keys, AI inference, analytics, telemetry, advertising, or background network requests. It listens only to system-wide pointer position and mouse-button/wheel events (never keyboard input, typed text, clipboard, screenshots, or application contents), and stores settings locally at `%APPDATA%/DeepSeekChanCursor/settings.json`. Network access happens only if the user explicitly clicks an attribution link, or during Windows installation if the WebView2 bootstrapper needs to be downloaded.
