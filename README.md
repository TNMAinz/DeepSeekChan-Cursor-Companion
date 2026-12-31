# DeepSeekChan Cursor

A 3D DeepSeek-chan companion for Windows. She hangs out on your desktop in a click-through overlay, follows your cursor, reacts to clicks and scrolling, wanders around, and naps when you leave her alone.

> **Unofficial, fan-made project.** DeepSeekChan Cursor is not affiliated with, endorsed by, or sponsored by DeepSeek or its affiliates. Built on the community-created, MIT-licensed [banipest/deepseek-chan-3d](https://github.com/banipest/deepseek-chan-3d) model. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for credits and licenses.

![DeepSeekChan Cursor on the desktop](docs/screenshots/showcase-hero.png)

## Download

Grab the [latest release](https://github.com/TNMAinz/DeepSeekChan-Cursor-Companion/releases/latest) for the Windows MSI installer.

The installer requires Windows 10 (1809+) or Windows 11, x64 and includes the WebView2 bootstrapper if the runtime is missing. It is not code-signed yet, so SmartScreen may show a warning.

## Highlights

- Real 3D DeepSeek-chan with `Idle`, `Walk`, and `Run` animations from the bundled model.
- Transparent, click-through overlay that works across monitors.
- Left click slaps, right click backhands, middle click catches, scrolling swipes. Click far away and she throws a shoe at that spot, then goes to put it back on.
- Press and hold on her to pick her up; press and drag elsewhere to grab the cursor and haul against it.
- Circle the pointer around her to make her dizzy.
- Idle moments: Uppies, cursor stealing, Rice bowl idle, and watching the screen from a bottom corner for 20 seconds. Turn each one down or off in Settings → Behavior.
- Settings with light/dark themes, live 3D preview, reactions gallery, sound, performance, and monitor options.
- Tray icon, Start with Windows, and `Ctrl + Alt + Shift + D` to show or hide.
- Offline, with no accounts, API keys, analytics, telemetry, ads, or background network requests.

![DeepSeekChan Cursor reactions](docs/screenshots/showcase-reactions.png)

## Settings

![Settings window with live 3D preview](docs/screenshots/settings-appearance.png)

Settings has six tabs: General, Appearance, Behavior, Sound, Performance, and About & licenses. You can change size, opacity, follow distance, monitor, theme, reactions, idle frequency, sound, and FPS limit. Behavior also has a gallery for previewing every reaction.

Settings are stored in `%APPDATA%\DeepSeekChanCursor\settings.json`. Closing Settings hides it in the tray; use **Exit Application** in the tray menu to quit.

## Controls

| Input | What she does |
| --- | --- |
| Move the pointer | Follows at the configured offset and distance; walks slowly and runs on fast movement. |
| Left / right / middle click | Left-hand slap, right-hand backhand, or two-hand catch toward the pointer. |
| Scroll wheel | One-hand swipe, bigger for quick repeated scrolls. |
| Click far away | Throws that side's shoe at the spot, then later walks over and puts it back on. |
| Right click and hold on her | Uppies: she asks to be picked up, and celebrates when you let go. |
| Press and hold or drag on her | Grab & carry: a white pinch hand lifts her by the head; release to drop her. |
| Press and drag away from her | Grab & haul: she grabs the pointer and pulls back against your drag. |
| Circle the pointer around her | Dizzy spell; she plops down and gets back up. |
| Leave her idle | Idle animations, then sleep after the sleep delay. |
| `Ctrl + Alt + Shift + D` | Show or hide the companion. |
| Tray icon | Left click opens Settings; right click has enable, pause, resume, sounds, reload, and exit. |

## Architecture

Tauri 2 (Rust) handles the native Windows overlay, system-wide mouse hook, tray, global shortcut, monitor layout, and settings persistence. The overlay and Settings UI are TypeScript (React for Settings); the character renders with Three.js and a bundled GLB model using a local Google Draco decoder. Nothing is fetched at runtime.

## Requirements

- Windows 10 (1809+) or Windows 11, x64.
- Microsoft Edge WebView2 Runtime (the MSI includes Microsoft's bootstrapper for when it is missing).
- To build: Bun 1.4+, Rust 1.77.2+ with the MSVC toolchain, and Visual Studio C++ Build Tools.

## Getting started

```bash
bun install
bun run tauri dev
```

Build the release app and MSI installer with:

```bash
bun run tauri build
```

The MSI is written to `src-tauri/target/release/bundle/msi/DeepSeekChan Cursor_1.0.0_x64_en-US.msi`. `bun run icons` regenerates the app and tray icons, plus the installer artwork.

## Verification & QA

```bash
bun run verify:assets
bun run verify:frontend
bun run verify:rust
bun run verify:docs
bun run verify:release
```

The Windows QA harness needs an interactive desktop session: `scripts/qa/run-settings-ui.mjs`, `scripts/qa/run-live-scenario.mjs`, `scripts/qa/run-window-chrome.mjs`, and `scripts/qa/ClickThroughQa.ps1`. Reports and screenshots are in `artifacts/qa/`.

## Attribution & licenses

- **DeepSeek-chan 3D model:** `public/models/deepseek-locomotion.glb` is derived from [banipest/deepseek-chan-3d](https://github.com/banipest/deepseek-chan-3d) with clips and props from the supplied DeepSeek-Rice-Meal pack (`RiceRequest`, `RiceThanks`) merged in. Upstream model SHA-256: `e2dc3ef7779e13c0c6fc80c593c3df3208818e842669df153f5ba431300ade8b`. Combined GLB SHA-256: `efb0923d76351910fb61c5e933c355f352fbbc93016674406728eb87a56e8755`. MIT License; see [licenses/DeepSeek-chan-3D-MIT.txt](licenses/DeepSeek-chan-3D-MIT.txt) and [licenses/Rice-Meal-MIT.txt](licenses/Rice-Meal-MIT.txt).
- **Three.js** — MIT. [licenses/three.js-MIT.txt](licenses/three.js-MIT.txt).
- **Google Draco** — Apache License 2.0. [licenses/Draco-Apache-2.0.txt](licenses/Draco-Apache-2.0.txt).
- **Carry pinch-hand artwork:** adapted from OpenMoji's "OK hand" emoji, CC BY-SA 4.0, at [public/carry-hand/pinch-hand.png](public/carry-hand/pinch-hand.png). [licenses/OpenMoji-CC-BY-SA-4.0.txt](licenses/OpenMoji-CC-BY-SA-4.0.txt).
- **Dizzy faces:** spiral-eye artwork adapted from OpenMoji, CC BY-SA 4.0, at [public/faces/dizzy-face.png](public/faces/dizzy-face.png) and [public/faces/dizzy-face-2.png](public/faces/dizzy-face-2.png), generated from [assets/dizzy-face.svg](assets/dizzy-face.svg) and [assets/dizzy-face-2.svg](assets/dizzy-face-2.svg).
- **Whistling and mischievous faces:** custom DeepSeek-chan Faces pack artwork, MIT, at `public/faces/mischievous.webp`, `public/faces/mischievousBlink.webp`, `public/faces/whistling.webp`, and `public/faces/whistlingBlink.webp`. [licenses/DeepSeek-chan-Faces-MIT.txt](licenses/DeepSeek-chan-Faces-MIT.txt).
- **Whale artwork:** [public/DeepSeek-Whale.svg](public/DeepSeek-Whale.svg), supplied for the whale-handle sliders.
- **Other libraries:** Tauri 2, React, Vite, TypeScript, ESLint, Vitest, and others under their respective licenses. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
- **Project work:** code, UI, and synthesized audio are original, under the [MIT License](LICENSE). App and tray icons come from [assets/app-icon-source.png](assets/app-icon-source.png). No code, art, audio, branding, or UI from Cat Cursor or brocketdesign is used; Cat Cursor and similar desktop pets were only general inspiration.

## Privacy

She only observes pointer position, mouse buttons, and wheel input. She never reads keyboard input, typed text, clipboard contents, screenshots, or window contents. Settings are stored locally in `%APPDATA%\DeepSeekChanCursor\settings.json`. There are no accounts, API keys, analytics, telemetry, ads, or background network requests. Network access only happens if you click a link in Settings → About, or when Windows downloads the WebView2 bootstrapper during installation if it is missing.
