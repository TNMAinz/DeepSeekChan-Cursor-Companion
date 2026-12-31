# DeepSeekChan Cursor

**A living 3D DeepSeek-chan desktop companion for Windows.** She lives directly on your desktop in a transparent, click-through overlay, follows your pointer, walks and runs with the bundled model's real skeletal animations, turns to look at you, reacts to clicks and scrolling, and naps when you leave her alone.

> **Unofficial, fan-made project.** DeepSeekChan Cursor is not affiliated with, endorsed by, or sponsored by DeepSeek or its affiliates. "DeepSeek" and the DeepSeek-chan character belong to their respective rights holders. This is a non-commercial fan project built around the community-created, MIT-licensed [banipest/deepseek-chan-3d](https://github.com/banipest/deepseek-chan-3d) model. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for full attribution.

![DeepSeekChan Cursor showcase — the live 3D preview showing the Uppies idle](docs/screenshots/showcase-hero.png)

## Highlights

- **Real 3D character, not a sprite.** The app bundles the actual rigged DeepSeek-chan GLB (toon materials, inverted-hull outlines, 16-bone skeleton) together with its local Draco decoder. Her `Idle`, `Walk`, and `Run` clips genuinely drive the skeleton in a Three.js WebGL2 stage.
- **True transparent click-through overlay.** A native Tauri window covers the active monitor, renders only the 3D character stage, and uses `WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE` so every click, drag, scroll, and keypress passes straight through to the desktop and apps underneath.
- **Native Windows pointer tracking.** A `WH_MOUSE_LL` low-level mouse hook captures pointer position, button, wheel, and drag state system-wide without ever touching keyboard input. Events are coalesced on a worker thread so the hook never stalls.
- **Expressive animation state machine.** Damped spring follow physics, speed-based walk/run blending, skeletal stride/footstep sync, gaze and head tracking clamped to natural ranges, blinking, playful idle, and a sleepy transition with closed eyelids.
- **Reactive personality.** Left click = she stays on her own side, turns toward the point, does a tiny hop and slaps it with her left hand, right click = a different right-hand backhand swat turned the same way, middle click = a two-hand catch, scroll = a one-hand screen swipe (slight for one tick, big for 2–3 quick ticks, big with a hop for 4+), a click too far away to reach = she turns, pops off the shoe on that side and flings it on an arc that hits the exact pixel you clicked and falls straight down beneath the click (to the floor line below it, or settling right where it struck when you click below her instead of flying back up to her level), staying exactly where it lands; another far click while her other shoe is still on throws that shoe to its own click spot (one shoe at a time, never both together), then she walks to the nearest fallen shoe, sits down, slips it back on, fetches the other and slips that one on too before a happy hop, press-and-hold or drag on her model = grab & carry (a white pinch hand reaches down, pinches the top of her head and hoists her off her feet to dangle and sway below the pointer; when you let go she tumbles, lands flat with a bounce, dust and orbiting stars, lies dazed and pushes herself back up; a quick click on her stays the normal left slap), press-and-drag anywhere away from her model = grab & haul (she moves to the side of the grip opposite your drag, grips the real cursor with both hands, keeps both shoes planted side by side, looks at it, leans back and hauls against your drag through all 360° of direction — on a rightward drag she is left of the pointer, leaning and pulling back left to hold it back, with both arms reaching to the shaft — then lets go once, retracts both hands, softens both knees and settles over ~0.4 s), and circling the pointer around her repeatedly makes her dizzy with orbiting stars and one of two animated spiral-eye dizzy faces picked at random for each spell — a chunky pink triangle mouth on one, uneven swirls with a wavy mouth and blue sweat drops on the other — as she loses her balance, plops onto her bum, sits there swaying, rolling her head and wiggling her feet, then gets back up again with a cute little scramble. She never walks around the cursor just to swap hands and never stretches her arms — every reaction is a whole-body pose in place, with head, arms, hair, tail, knees, legs and shoes moving together. Reactions can be toggled independently and are paired with original synthesized Web Audio cues.
- **Deliberate sleep and low-power behavior.** After the idle delay she daydreams, after the sleep delay she naps. Rendering cadence eases to 20 FPS while calmly idling and 10 FPS while asleep; optional low-power mode caps at 30 FPS with reduced internal resolution.
- **Mischievous cursor stealing.** When the pointer sits still for a few seconds she sneaks off to it, hugs it with both hands and skips away to drop it somewhere random while wearing a mischievous, lidded-eye fang smirk with a golden sparkle twinkle — then pats her hands and lets go. If you move the pointer while she is carrying it, she lets it go where you moved it and tucks her hands behind her back to whistle innocently, with a drawn sideways glance and pursed lips, a sliding sweat drop and floating cartoon music notes. Both faces ship with matching closed-eye blink frames, so their drawn expressions stay put through every blink. Like the other playful-idle moments it runs on its own **Mischievous frequency** slider in Settings → Behavior (0 turns it off), taking turns with Uppies and the Rice bowl so they never overlap or interrupt each other, and it only starts when the full prank fits before the sleep timer — so a sleeping character never steals the cursor.
- **Rice bowl idle.** After the idle delay she sometimes lifts an empty blue whale bowl in both hands and looks up expectantly for 7.5 seconds. One ordinary left click fills the bowl with white rice — she beams with a little happy hop, then steadies the bowl and eats six spoonfuls over ten seconds until it is empty, tipping the bowl forward with a smile and a little heart. It runs on its own **Begging frequency** slider in Settings → Behavior (0 turns it off) and rotates one-at-a-time with the Uppies ask and cursor-steal prank, and plays the full sequence on demand from the Reactions gallery's **Rice bowl** preview.
- **Screen-watching idle.** After the idle delay she sometimes walks to the nearest bottom corner of the screen, turns her back to you and sits down to watch what is on the display for 20 seconds. She follows the screen with slow figure-eight glances, leans in to peer at something interesting, points at it with one mitten, then props her cheek on her hand to keep watching, with interested toe taps and a lazy tail swish. Moving the pointer, clicking, scrolling or dragging stops the session (and the interrupted session waits out a cooldown before she wanders back). It runs on its own **Watching frequency** slider in Settings → Behavior (0 turns it off), takes turns one-at-a-time with Uppies, cursor stealing and the Rice bowl, and since the seated watch is a long calm moment it may run past the sleep timer before she naps.
- **Monitor aware.** In Automatic mode she walks to the screen edge before the overlay crosses to the monitor under your pointer (clicks, scrolls or drags on another display switch right away), or the overlay can be pinned to a specific display. Negative-coordinate and mixed-DPI monitor layouts are handled.
- **Polished desktop Settings window.** A full React settings UI dressed in a cute DeepSeek-chan chibi theme (porcelain pastel Light mode and a midnight deep-sea Dark mode), whale-handle sliders that wiggle, swim and blow bubbles while you drag, live companion status, a real interactive 3D preview, toggles, monitor picker, performance controls, sound mixing, and an About & licenses page.
- **Own title bar, real desktop chrome.** Settings is a frameless desktop window with softly rounded corners (14 px, with a subtle theme-aware rim; square only while maximized) clipped natively by Windows so the frame and shadow follow the curve, plus invisible edge/corner drag strips so the window still resizes normally. Its own title bar lets you drag the strip to move it, double-click to maximize or restore, and use the custom minimize, maximize/restore, and close buttons on the right. No browser chrome or stock Windows caption is shown.
- **Light on resources while idle or asleep.** The overlay renders on demand instead of keeping a permanent 60–240 Hz `requestAnimationFrame`/compositor loop alive: it runs at the configured FPS limit while tracking, walking, reacting or dragging, eases to 20 FPS when she is calmly idling and 10 FPS while asleep (never above the user's FPS limit or low-power cap), and wakes immediately on accepted pointer input or state changes (stale/out-of-order pointer payloads never wake the resting timer). The live preview also runs at 30 FPS with downscaled maps and a 1× canvas, and both its render loop and all decorative CSS animations stop while Settings is hidden in the tray, minimized, or the preview is scrolled out of view; hidden webviews also request WebView2's low-memory target level. Model textures are capped at 512 px, MSAA is skipped on ≥1.5× DPI displays to protect 120 FPS at High quality, and switching the companion off unloads the GLB and WebGL context (it reloads lazily when enabled again), keeping both webviews and the shared GPU process much lighter.
- **Native integrations.** System tray menu, `Ctrl + Alt + Shift + D` global show/hide toggle, optional Start with Windows, single-instance behavior, and durable JSON settings.
- **Private and offline by design.** No accounts, telemetry, analytics, ads, API keys, AI inference, or background network calls. The model, decoder, icons, CSS, and audio are all local.

![DeepSeekChan Cursor reactions — Rice bowl, Cursor steal and Dizzy](docs/screenshots/showcase-reactions.png)

## Settings

![Settings — Appearance tab with live 3D preview](docs/screenshots/settings-appearance.png)

| Tab | What you can tune |
| --- | --- |
| **General** | Live status, show/hide the companion, live preview toggle, restart animation, reload model, Start with Windows, launch minimized, global shortcut reference, restore defaults. |
| **Appearance** | Settings panel Light / Dark theme, live 3D preview (Idle / Walk / Run clips), character size (80–240 px), opacity (25–100%), follow offset (right & below, left & below, above, behind pointer), follow distance (32–120 px), automatic or pinned monitor selection, rendering quality (Low / Medium / High), visual effects. |
| **Behavior** | Reactions gallery (preview every slap, swipe, catch, shoe throw, shoe pick-up, grab-and-carry, grab-and-haul, cursor-steal, Uppies, Rice bowl and dizzy animation on demand), Movement (follow sensitivity, acceleration, smoothing, walk sensitivity, run sensitivity), Playful idle (idle delay, sleep delay, and shared 0–2.5× frequency sliders for Uppies, cursor-stealing, the Rice bowl and screen watching that rotate one at a time), Reactions (click reactions, scroll reactions), and Animation details (secondary animations, blink frequency). |
| **Sound** | Master switch (off by default), volume, and independent cues for clicks, footsteps/movement, reactions, and sleep. All synthesized locally with the Web Audio API. |
| **Performance** | FPS limit (30 / 60 / 120), rendering quality, reduced motion, low-power mode, pause animations when inactive, live FPS and WebGL renderer readout. |
| **About & licenses** | Model attribution and checksum, project privacy details, bundled third-party notices, license chips, live engine details, and links to the model source/preview/write-up. |

![Settings — General tab](docs/screenshots/settings-general.png)

![Settings — Behavior tab and live reactions gallery](docs/screenshots/settings-behavior.png)

### Controls

| Input | Behavior |
| --- | --- |
| Move the pointer | She follows at the configured offset and distance, walks on slower movement, runs on fast flicks. |
| Hover / approach | Her gaze and head turn toward the pointer; the body relaxes toward it while idle. |
| Left click | She stays on her own side of the point, turns toward it, does a tiny hop and slaps it with her left hand (pouty face, overhead swat). |
| Right click | Same idea with a distinct right-hand backhand sweep onto the clicked point — she turns toward it instead of walking around you. |
| Middle click | She closes both hands on the clicked point like catching something (surprised face). |
| Right click and hold on her | Uppies: after 300 ms she calls for uppies, beams with the heart while you keep holding, and on release skips around happily for three seconds. Leave her idle and she occasionally asks “Uppies?” on her own during playful idle — tune or turn this off with **Uppies frequency** in Behavior; while she asks, a left click or hold accepts it the same way. |
| Left click while she holds the rice bowl | Rice bowl idle: she lifts an empty blue whale bowl in both hands and waits 7.5 seconds. A left click fills it with white rice; she hops with happy excitement, then eats six spoonfuls over ten seconds until it is empty, tips the bowl forward with a smile and a little heart, and returns to idle. She asks on her own during playful idle based on **Begging frequency**, rotating one-at-a-time with Uppies and cursor stealing; slide it to Off in Behavior or preview it from the gallery. |
| Click too far away to reach | Too distant to walk over: she turns toward the click, pops off the shoe on that side and throws it at the point, where it visibly hits the pixel you clicked before dropping straight down to the floor below the click (when clicked below her feet, it settles right where it struck instead of flying back up to her level) and staying put. Each far click throws one shoe at its own spot: click the opposite corner while her other shoe is still on (even mid-throw or mid-pick-up) and she throws that shoe there too — never both at once. With both shoes out at different places she walks to the nearest one first, sits down, slips it back on with a sparkle, then fetches the other shoe and slips that one on before a happy hop. A drag during the wind-up keeps the throw going; the white-hand carry starts only when a left press begins on her model, while the grab & haul starts from a press-drag away from her model. |
| Scroll wheel / horizontal scroll | Swipes up/down with the hand on the cursor's side: slightly for 1 tick, big for 2–3 quick ticks, big with a little jump for 4+ ticks. |
| Press and hold on her model (left button) | Grab & carry: a quick click stays the normal left slap, but moving beyond ~5 DPI-adjusted px or holding ~180 ms makes a white pinch hand reach down, pinch the top of her head, hoist her clear of the floor and dangle her below the pointer as she follows it, swaying like a pendulum. On release the pinch lets go, she tumbles, lands flat with a bounce, dust and orbiting stars, lies dazed, then pushes herself back up and settles back into idle. A short hold becomes a quick put-down. |
| Press and drag anywhere away from her model (left button) | Grab & haul: moving past ~5 DPI-adjusted px starts the haul. If she is not already beside the pointer she first walks or runs over to the grip stance at a fixed, comfortable pace (independent of the follow-speed sliders; releasing on the way cancels cleanly, with no snap across the screen), then grips the pointer shaft with both hands. Once she has gripped it, she sits exactly on the grip stance every frame (only the little reach-in offset settles out) so the pointer and her model move at the same speed at any drag speed and with any follow-speed settings. She stands on the side of the grip opposite your drag and braces there, keeps both shoes paired (parallel, toes aligned, on the same ground plane, never stepping) and leans back against the drag through all 360° of direction — on a rightward drag she is left of the pointer, pulling and leaning back left; left drag mirrors; upward drag keeps her tucked below the grip reaching up; downward drag puts her above the grip reaching down; diagonals blend continuously. Her heading follows smoothed mouse travel with a dead zone, hysteresis and a 200–300 ms reversal arc around the grip, and the overhead shot keeps both arms reaching to the shaft. Near screen edges the standoff shortens. On release she lets go once, retracts both hands, softens both knees, rebounds gently and settles over ~0.4 s; early release, a missed mouse-up and a new press mid-recovery are handled cleanly. Right and middle clicks keep their slap/catch reactions. |
| Circle the pointer around her several times | Dizzy spell: orbiting stars, wobbling, a plop down onto her bum with a diminishing bounce as her dress squashes and settles, then a dazed sit where she rocks side to side, rolls her head in tipsy circles, wiggles her knees alternately and bobs her hands while glossy blue sweat droplets pop off her temples; then she tucks her knees, pushes off the floor and springs back onto her feet with a little bounce. Each dizzy spell randomly picks one of two animated expressions and keeps it for the whole spell: warm brown spiral eyes that spin in opposite directions with raised eyebrows, soft hatched blush and a chunky pink triangle mouth with a thick dark outline, or uneven round swirl eyes with lopsided brows, a wavy open mouth, blue cheek sweat drops and a dripping temple drop. |
| Leave the pointer still | Mischievous cursor stealing (on by default at 1×; tune its frequency or slide it to Off in Settings → Behavior): during playful idle it takes a turn with Uppies and the Rice bowl, one at a time and never overlapping; it only starts when the full prank fits before the sleep delay, so it may wait for a later idle stretch when the window is tight. She skips to the resting pointer, grabs it with both hands and carries it along an arcing, hopping path to a random spot on screen, drops it with a smug pat and a happy hop, then settles. Her carry runs on its own fixed timeline and the stolen cursor is driven straight from her actual position after the frame is submitted, staying locked at her mittens and never racing ahead the way follow-speed settings used to let it; the trip is kept to a gentle, controlled distance so the cursor glides with her hands instead of snapping across the screen. If you move the pointer while she is carrying it, she releases it immediately at your new position and plays the innocent whistle — hands behind her back, head turned away, a drawn sideways glance and pursed lips on her face (with its own blink frame), a sweat drop sliding down her temple and blue music notes floating off toward her side. Clicking or scrolling interrupts the caper without the whistle. |
| Leave her alone | Playful daydream after the idle delay, then sleep after the sleep delay. During playful idle, Uppies, cursor stealing, the Rice bowl and screen watching are played one at a time whenever their frequency sliders make them due (0 turns one off), never interrupting each other. Uppies, cursor stealing and the Rice bowl only start when the whole moment fits before sleep; the long screen-watching session walks to the nearest bottom corner, sits facing away and watches for 20 seconds, and can run past the sleep timer before she naps. Pointer or click input wakes her and interrupts a watch session. |
| Tray left click / double click | Opens Settings. |
| Tray right click | Opens the context menu: Open Settings, Enable Companion, Pause Companion, Resume Companion, Toggle Sounds, Reload Character, Exit Application. |
| `Ctrl + Alt + Shift + D` | Global toggle for the companion, from any application. |
| Settings title bar | Drag the strip to move the window; double-click to maximize or restore; use its own minimize, maximize/restore, and close buttons. Drag any window edge or corner to resize. |
| Close Settings (`X`) | Hides back to the tray and pauses the live preview; use the tray's **Exit Application** to quit cleanly. |

## Architecture

```
┌──────────────────────────── Tauri 2 (Rust) ────────────────────────────┐
│  lib.rs            app setup, single instance, plugin wiring           │
│  mouse_tracker.rs  WH_MOUSE_LL hook → coalescing worker → pointer IPC  │
│  overlay.rs        transparent, topmost, click-through overlay window  │
│  monitors.rs       EnumDisplayMonitors + DPI + nearest-monitor lookup  │
│  settings.rs       versioned JSON schema, validation, atomic saves     │
│  lifecycle.rs      settings/runtime state, tray/shortcut actions, exit │
│  tray.rs           tray icon + menu with state synchronisation         │
│  shortcut.rs       Ctrl+Alt+Shift+D global shortcut                    │
└───────────────┬──────────────────────────────────────┬─────────────────┘
                │ companion://pointer, settings,       │
                │ runtime, action, diagnostics         │
┌───────────────▼──────────────────────────────────────▼─────────────────┐
│  Overlay webview                         Settings webview (React 19)   │
│  src/overlay/main.ts                     src/settings/App.tsx          │
│  src/character/simulation.ts             live 3D preview + controls    │
│  src/character/rig.ts (Three.js)         src/settings/sections/*       │
│  src/character/assetLoader.ts                                          │
│  src/character/audio.ts (Web Audio)                                    │
└─────────────────────────────────────────────────────────────────────────┘
```

- **Rust owns system integration and truth.** Settings live in `%APPDATA%\DeepSeekChanCursor\settings.json`. Every write is normalized, validated, written atomically, and broadcast to both webviews. Corrupt files are backed up as `settings.corrupt-<timestamp>.json` and replaced with safe defaults; missing or legacy flat files are migrated.
- **The overlay webview is plain TypeScript and Three.js.** It receives 8 ms-coalesced pointer payloads, runs the deterministic simulation, and renders only a small stage around the character on a transparent canvas. The settings window is React and owns its frameless title bar; the overlay animation loop does not use React.
- **One choreography for the overlay and the reactions gallery.** Interactive reactions (slaps, two-hand catch, far-click single-shoe throws and sit-down pick-up, swipe tiers, click-and-hold white-hand collar carry (hoist, dangle, drop, dazed stars and get-up), press-drag grab-and-haul with its two-handed reach and paired-shoe stance, the idle cursor-steal with its smug thief face and innocently whistling cover-up, dizzy sit-and-get-up with its randomly chosen animated spiral-eye face and flying sweat droplets) live in `src/character/reactionPose.ts` and `src/character/reactionEffects.ts`, with her own two baked shoes rendered as movable props by `src/character/shoeProp.ts`; the desktop overlay and the Settings → Behavior gallery both drive the exact same procedural rig and particle layer, so previews match live behaviour frame for frame.
- **The Settings preview is visibility-aware.** It loads a lighter variant of the bundled model (512 px maps; it keeps only the eyelids, the rice face maps it previews, and the bundled dizzy, mischievous and whistling maps), renders at 30 FPS at 1× pixel ratio with low-power GPU preference, and stops its animation loop when the window is hidden or minimized (`companion://settings-visibility`) or when the preview leaves the viewport; the same native visibility signal pauses the window's decorative CSS animations while it is off screen. Both the overlay and preview downscale model textures to 512 px; the overlay skips MSAA on ≥1.5× DPI displays, and disabling the companion releases the GLB, textures and WebGL context until it is enabled again.
- **The model and decoder are bundled.** `public/models/deepseek-locomotion.glb` is pinned by SHA-256, and `public/draco/*` decodes it locally. No CDN or network fetch is ever used at runtime.
- **The overlay never receives focus.** The native window is a non-activating tool window and the overlay never needs keyboard input. Only pointer position, mouse buttons, and wheel are observed.

## Requirements

- **OS:** Windows 10 (1809+) or Windows 11, x64.
- **Runtime:** Microsoft Edge WebView2 Runtime (the MSI installer embeds Microsoft's signed WebView2 bootstrapper and runs it if missing).
- **Build tools:** [Bun](https://bun.sh/) 1.4+ (package manager/scripts), Rust 1.77.2+ with the MSVC toolchain, and the Visual Studio C++ Build Tools. Tauri CLI and all frontend dependencies are installed locally via `bun install`.
- **GPU:** Any WebGL2-capable GPU/ANGLE driver. The tested machine used AMD Radeon integrated graphics through ANGLE Direct3D11.

## Getting started

```bash
bun install
bun run tauri dev
```

`bun run tauri dev` starts Vite on `http://localhost:1420` and launches the native app. On first run Settings opens automatically; after that the companion starts quietly in the tray according to your launch preference.

### Production build & installer

```bash
bun run tauri build
```

Artifacts are written under `src-tauri/target/release/`:

- `bundle/msi/DeepSeekChan Cursor_1.0.0_x64_en-US.msi` — per-machine WiX MSI installer (elevates for installation, branded welcome/destination artwork, embedded Microsoft WebView2 bootstrapper when needed).
- `deepseekchan-cursor.exe` — standalone release binary.

The MSI is the supported Windows installer (the NSIS `.exe` package was retired after VirusTotal engines flagged it). It is a local build and is not code-signed, so Windows SmartScreen may show a warning. The MSI embeds `THIRD_PARTY_NOTICES.md` and the `licenses/` folder as resources, and its installer copy and artwork are defined in `src-tauri/wix/`.

### Settings file

Settings are stored at `%APPDATA%\DeepSeekChanCursor\settings.json` (`schemaVersion: 1`). Everything in the settings UI persists immediately, including size, opacity, follow offset/distance, monitor pin, behavior timings, sound toggles, FPS limit, low-power mode, and launch preferences. Exiting the app saves once more before shutdown.

## Verification & QA

Every gate is scripted. Run from the project root:

```bash
bun run verify:assets     # Gate G1: model hash/content, Draco, licenses, notices, icons
bun run verify:frontend   # Gate G2: typecheck, lint, Vitest unit tests, production build
bun run verify:rust       # Gate G3: cargo fmt --check, clippy -D warnings, cargo test
bun run verify:docs       # Gate G6: README, notices, attribution and disclosure accuracy
bun run verify:release    # Gate G4: release binary + MSI installer checks (after tauri build)
```

`bun run icons` regenerates `public/app-icon.png`, `public/tray-icon.png`, and the `src-tauri/icons/*` set (including `icon.ico` and `tray.png`) from `assets/app-icon-source.png`, then regenerates the branded MSI wizard artwork (`src-tauri/wix/banner.bmp` and `dialog.bmp`) with `scripts/make-installer-art.mjs`.

`bun run verify:frontend` also verifies the built bundle contains the model checksum, local Draco files, local-only script references, both HTML entries, and no source maps. `verify:rust` runs the 17 backend unit tests plus clippy with warnings denied (including settings clamping and migration of the legacy cursor-steal/Rice toggle settings into frequency sliders); frontend tests live in `tests/simulation.test.ts` (41 cases), `tests/uppies.test.ts` (18 cases), `tests/rice.test.ts` (7 cases), `tests/idle.test.ts` (9 cases), `tests/watching.test.ts` (6 cases), `tests/overlay-frame-pacing.test.ts` (15 cases) and two dress-binding tests (98 total), and cover follow placement, monitor clamping, gaze, walk/run transitions, in-place left/right/middle slap and catch stance (turning toward the click without crossing the cursor), far-click single-shoe throws that hit each clicked spot and land at the click when thrown below her feet (second far click queued mid-throw or mid-pick-up, nearest-first fetch), sit-down put-back-on with both landing spots pinned (a drag during the wind-up no longer cancels the throw), scroll-tier swipes and hand selection, pressing and holding her model for the white-hand pinch carry (drag threshold, hold trigger, collar hang follow, drop/dazed/get-up release tail, restart mid-recovery, quick-click stays a slap), pressing and dragging away from her model for the grab & haul (far-start approach at a fixed pace independent of speed settings, release-before-arrival cancellation, exact lockstep haul tracking under fast drags and the slowest follow settings, two-handed 360° pull against the drag including reversals, the upward closing standoff and downward reach bias, release/recovery, input counting), the shared playful-idle scheduler (`tests/idle.test.ts`: idle-delay/enter/intro gap and sleep-window gates, 0–2.5 frequency scaling and gates, random selection across every ready Uppies / cursor steal / Rice / Watching animation instead of fixed table order, every animation completing its full duration one at a time with zero overlaps over a 55 s run, and all-zero frequencies turning playful idle quiet), screen-watching idle (`tests/watching.test.ts`: bottom-left/right corner choice, 20-second seated watch timing, backward yaw, walk/sit/end events, input cancellation and cancel cooldown, and frequency zero disabling it), cursor-steal carry (isolated frequency scheduling, nap-safe fit, gentle-trip pace with cursor locked to her anchor, lockstep carry under slow and fast follow settings, echo recognition, completion cooldown), circling-induced dizziness including the random one-face-per-spell roll (`pickDizzyFace`), suppression, idle → sleep → wake, restart, and stale-event handling. The pick-up choreography keeps her legs under the dress — the bow comes from a whole-root lean instead of a deep waist bend.

### Live Windows verification

The `scripts/qa/` folder contains the Windows QA harness used to exercise the real debug app (not a mock):

- `scripts/qa/Start-Companion.ps1` — launches the app with isolated `APPDATA`, diagnostics, QA log, WebView2 user-data folder, and optional CDP port.
- `scripts/qa/WinQa.ps1` — native window inspection (styles, topmost, layered, click-through, tool window, no-activate, rects), screenshots, pixel sampling, real pointer movement, clicks, wheel, drag, keyboard chord, hit-testing, and window show/hide.
- `scripts/qa/run-settings-ui.mjs` — drives the React Settings UI over CDP: every tab, controls, live 3D preview clip switching, reactions gallery playback (all thirteen reactions previewed on demand, including Grab & carry, Grab & haul, Cursor steal, Uppies, Rice bowl and the shoe throw), settings persistence to disk, overlay sync, and the global shortcut.
- `scripts/qa/run-live-scenario.mjs` — drives the overlay simulation and visuals: window styles, click-through hit testing, primary/secondary monitor placement, tracking, gaze from all sides, walk/run, left/right/middle slap reactions, far-click shoe throw with sit-down fetch and put-back-on, scroll-tier swipes and hand side, reaction toggles, press-and-hold grab & carry on her model (white-hand pinch, hoisted dangle following the pointer, release and dazed get-up) and press-drag away from her model for the grab & haul (two-handed pull against the drag from the opposite side of the pointer, release/recovery and settle), circling-induced dizziness, idle/playful/sleep/wake, sleep FPS cadence, pause semantics, restart, reload, and console-error checks.
- `scripts/qa/ClickThroughQa.ps1` — places a real topmost WinForms target inside the overlay's coverage, injects real `SendInput` clicks and wheel events through the overlay, and records the target's events.
- `scripts/qa/run-window-chrome.mjs` — verifies the frameless Settings window: custom title bar and controls, native drag, maximize/restore via button and double-click, close-to-tray, minimize/restore, and preview pausing/resuming when scrolled out of view, hidden, or minimized.
- `scripts/qa/Request-Quit.ps1` — posts `WM_QUIT` for clean-shutdown verification.

Reports, diagnostics, and screenshots from the latest runs are written to `artifacts/qa/` (see `final-verify-ui/` and `final-verify-live/`) and summarized in `GATES.md`. The QA scripts are Windows-only and require an interactive desktop session.

## Project structure

```
src/                 Overlay + Settings frontend (TypeScript, Three.js, React)
  character/         Asset loader, rig, simulation, audio
  overlay/           Transparent overlay entry + styles
  settings/          Settings app, sections, controls, live preview, reactions gallery
src-tauri/           Tauri 2 Rust backend, frameless window config, capabilities, icons, WiX/MSI installer config and art
public/              Bundled combined GLB model (locomotion + Rice-Meal), local Draco decoder, carry-hand artwork, dizzy-face + whistling/mischievous/uppies face textures, Uppies artwork, DeepSeek whale slider artwork, generated app/tray icons
assets/              App icon source illustration, modified SVG sources (carry-hand-pinch.svg, dizzy-face.svg, dizzy-face-2.svg)
tests/               Vitest unit tests
scripts/             Icon and installer-art generators, verification gates, Windows QA harness
licenses/            Full upstream license texts
docs/screenshots/    Project-only showcase renders and Settings screenshots
THIRD_PARTY_NOTICES.md, LICENSE, GATES.md
```

## Attribution & licenses

- **DeepSeek-chan 3D model + Rice-Meal additions:** the combined bundled `deepseek-locomotion.glb` derives from [banipest/deepseek-chan-3d](https://github.com/banipest/deepseek-chan-3d) (upstream model SHA-256 `e2dc3ef7779e13c0c6fc80c593c3df3208818e842669df153f5ba431300ade8b`) with the supplied DeepSeek-Rice-Meal pack's `RiceRequest`/`RiceThanks` clips, whale bowl/spoon/rice/heart props and rice face maps merged in (combined GLB SHA-256 `efb0923d76351910fb61c5e933c355f352fbbc93016674406728eb87a56e8755`). MIT License, © 2026 banipest and contributors; Rice-Meal additions © 2026. Full texts: [licenses/DeepSeek-chan-3D-MIT.txt](licenses/DeepSeek-chan-3D-MIT.txt) and [licenses/Rice-Meal-MIT.txt](licenses/Rice-Meal-MIT.txt).
- **Three.js** 0.180.0 — MIT, © three.js authors. [licenses/three.js-MIT.txt](licenses/three.js-MIT.txt).
- **Google Draco** decoder assets — Apache License 2.0, Google LLC. [licenses/Draco-Apache-2.0.txt](licenses/Draco-Apache-2.0.txt).
- **Carry pinch-hand artwork:** derived from OpenMoji's "OK hand" emoji (U+1F44C), OpenMoji — the open-source emoji and icon project (HfG Schwäbisch Gmünd), <https://openmoji.org>. Licensed CC BY-SA 4.0; recoloured to the app's white-glove/navy palette, rotated 90° counterclockwise, rescaled and bundled as `public/carry-hand/pinch-hand.png`. Full text: [licenses/OpenMoji-CC-BY-SA-4.0.txt](licenses/OpenMoji-CC-BY-SA-4.0.txt); the adapted artwork is likewise CC BY-SA 4.0.
- **Whale slider artwork:** the blue whale with three water droplets used by the Settings whale-handle sliders and panel-theme swatch is custom artwork supplied for this project (`DeepSeek-Whale-Slider.zip`), bundled unmodified as `public/DeepSeek-Whale.svg` (SHA-256 `6526e3e6c9ab5a67e011ba9daa22de23ff58dc8d9c452cef8ff2a161573f4255`) and rendered as a transparent image at 32×24 CSS px.
- **Whistling & mischievous face artwork (DeepSeek-chan Faces pack):** the mischievous cursor-steal smirk and its innocent-whistle counterpart come from the supplied *DeepSeek-chan · Whistling and Mischievous* face pack, custom artwork aligned to the bundled model's face UVs and licensed MIT, © 2026. Four lossless 2048×2048 WebP maps are bundled: `public/faces/mischievous.webp`, `public/faces/mischievousBlink.webp`, `public/faces/whistling.webp` and `public/faces/whistlingBlink.webp`; the blink maps are matching closed-eye frames that keep the drawn side glance, fang and pursed lips intact while she blinks. Full text: [licenses/DeepSeek-chan-Faces-MIT.txt](licenses/DeepSeek-chan-Faces-MIT.txt). Golden twinkles, the sliding temple sweat drop, blue music notes and the whistle audio remain original project work.
- **Dizzy face artwork:** the spiral eyes derive from OpenMoji's "face with spiral eyes" emoji (U+1F635 U+200D U+1F4AB), OpenMoji — the open-source emoji and icon project (HfG Schwäbisch Gmünd), <https://openmoji.org>. Licensed CC BY-SA 4.0; they were recoloured, rescaled and recomposed onto the character's skin-tone face with new brows, hatched blush and a chunky pink triangle mouth, bundled as `public/faces/dizzy-face.png` from `assets/dizzy-face.svg`. The alternate dizzy face, bundled as `public/faces/dizzy-face-2.png` from `assets/dizzy-face-2.svg`, adds original uneven round swirl eyes, lopsided brows, a wavy open mouth and blue sweat drops in the same style. Full text: [licenses/OpenMoji-CC-BY-SA-4.0.txt](licenses/OpenMoji-CC-BY-SA-4.0.txt); the adapted artwork is likewise CC BY-SA 4.0.
- **Tauri 2 / tao / wry / plugins, React 19, Vite, TypeScript, ESLint, Vitest** — their respective MIT / Apache-2.0 licenses. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
- **Project work & icon source:** application code, UI design, and synthesized audio are original to DeepSeekChan Cursor under the [MIT License](LICENSE). The application and tray icons are generated from the DeepSeek-chan fan illustration supplied for this project at [assets/app-icon-source.png](assets/app-icon-source.png); rights in the character design and supplied illustration remain with their respective rights holders. No code, art, audio, branding, or UI from Cat Cursor or brocketdesign is used; Cat Cursor and similar desktop pets were only general inspiration for the interaction concept.

## Privacy

DeepSeekChan Cursor listens only to system-wide pointer position and mouse button/wheel events. It never reads keyboard input, typed text, clipboard contents, screenshots, or window contents. It stores only its own settings file and extracts the bundled model locally. There are no accounts, API keys, analytics, telemetry, ads, or background network requests. Network access occurs only if you click an attribution link in Settings → About, or while Windows downloads the WebView2 bootstrapper if it is missing during installation.
