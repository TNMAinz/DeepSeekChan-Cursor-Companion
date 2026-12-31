import notices from "../../../THIRD_PARTY_NOTICES.md?raw";
import { Button, Card, Chip, Notice } from "../controls";
import { ExternalIcon, HeartIcon, ShieldIcon, SparkIcon } from "../icons";
import type { SectionProps } from "../sectionProps";

const MODEL_URL = "https://github.com/banipest/deepseek-chan-3d";
const PREVIEW_URL = "https://banipest.github.io/deepseek-chan-3d/";
const WRITEUP_URL = "https://banipest.com/posts/deepseek-chan-3d/en/";

export function AboutSection({ version, settingsPath, runtime, diagnostics, actions }: SectionProps) {
  return (
    <div className="section-stack">
      <div className="about-hero">
        <div className="about-identity">
          <img src="./app-icon.png" alt="" className="about-icon" draggable={false} />
          <div>
            <div className="eyebrow">About this companion</div>
            <h2 className="about-title">DeepSeekChan Cursor</h2>
            <div className="about-meta">
              <Chip tone="accent">Version {version}</Chip>
              <Chip tone="muted">Windows 10 / 11 · x64</Chip>
              <Chip tone="warn">Unofficial fan project</Chip>
            </div>
          </div>
        </div>
        <Notice tone="info" icon={<HeartIcon width={17} height={17} />}>
          <strong>Fan-made and unofficial.</strong> DeepSeekChan Cursor is not affiliated with, endorsed by, or
          sponsored by DeepSeek or its affiliates. “DeepSeek” and the DeepSeek-chan character belong to their
          respective rights holders. Cat Cursor served only as general inspiration for the desktop-companion concept —
          none of its code, art, animations, sounds, branding or UI are used here.
        </Notice>
      </div>

      <div className="card-grid">
        <Card
          eyebrow="3D character"
          title="Model attribution"
          icon={<SparkIcon width={18} height={18} />}
        >
          <dl className="fact-list">
            <div>
              <dt>Bundled asset</dt>
              <dd>
                <code>deepseek-locomotion.glb</code> · 7.56 MB · Draco glTF 2.0
              </dd>
            </div>
            <div>
              <dt>Creator</dt>
              <dd>
                <a href={MODEL_URL} onClick={(event) => { event.preventDefault(); actions.openExternal(MODEL_URL); }}>
                  banipest / deepseek-chan-3d
                </a>{" "}
                contributors
              </dd>
            </div>
            <div>
              <dt>License</dt>
              <dd>MIT License · code &amp; 3D assets · Copyright © 2026</dd>
            </div>
            <div>
              <dt>Rig &amp; clips</dt>
              <dd>16-bone skeleton · Idle (5.0 s), Walk (1.167 s), Run (0.75 s), RiceRequest (7.5 s), RiceThanks (13.175 s)</dd>
            </div>
            <div>
              <dt>Shading</dt>
              <dd>Original toon materials, inverted-hull outline, expression textures, eye-gaze shader</dd>
            </div>
          </dl>
          <div className="button-row about-links">
            <Button variant="soft" icon={<ExternalIcon width={15} height={15} />} onClick={() => actions.openExternal(MODEL_URL)}>
              Model repository
            </Button>
            <Button variant="soft" icon={<ExternalIcon width={15} height={15} />} onClick={() => actions.openExternal(PREVIEW_URL)}>
              Upstream 3D preview
            </Button>
            <Button variant="ghost" icon={<ExternalIcon width={15} height={15} />} onClick={() => actions.openExternal(WRITEUP_URL)}>
              Making-of write-up
            </Button>
          </div>
        </Card>

        <Card
          eyebrow="Project"
          title="Private & offline by design"
          icon={<ShieldIcon width={18} height={18} />}
        >
          <dl className="fact-list">
            <div>
              <dt>Application</dt>
              <dd>DeepSeekChan Cursor {version}</dd>
            </div>
            <div>
              <dt>Architecture</dt>
              <dd>Tauri 2 · Rust native backend · Three.js WebGL overlay · React settings UI</dd>
            </div>
            <div>
              <dt>Input scope</dt>
              <dd>Global pointer position, mouse buttons and wheel only — never keyboard input, clipboard or typed text</dd>
            </div>
            <div>
              <dt>Settings file</dt>
              <dd className="path-value" title={settingsPath}>
                {settingsPath}
              </dd>
            </div>
            <div>
              <dt>Live engine</dt>
              <dd>{diagnostics?.renderer ?? "Waiting for the overlay renderer"}</dd>
            </div>
            <div>
              <dt>Project license</dt>
              <dd>MIT for original app code, UI and synthesized audio · icon from the supplied fan illustration · carry hand and dizzy face art: OpenMoji spiral eyes (CC BY-SA 4.0)</dd>
            </div>
          </dl>
          <ul className="check-list">
            <li>No account, API key, cloud inference or AI service</li>
            <li>No telemetry, analytics, tracking, advertising or background network calls</li>
            <li>Single-instance guard; closing Settings leaves only the tray and overlay</li>
            <li>Settings saved atomically as versioned JSON with validation, migration and corrupt-file recovery</li>
            <li>Clean shutdown removes the mouse hook, tray icon, overlay and GPU resources</li>
          </ul>
          {runtime.settingsRepaired && (
            <Notice tone="info">A corrupted settings file was backed up and replaced with clean defaults.</Notice>
          )}
        </Card>
      </div>

      <Card eyebrow="Licensing" title="Third-party notices & open-source licenses">
        <div className="license-chips">
          <Chip tone="accent">DeepSeek-chan 3D — MIT</Chip>
          <Chip tone="accent">Rice-Meal art &amp; clips — MIT</Chip>
          <Chip tone="accent">Three.js — MIT</Chip>
          <Chip tone="accent">Google Draco — Apache-2.0</Chip>
          <Chip tone="accent">OpenMoji hand &amp; face art — CC BY-SA 4.0</Chip>
          <Chip tone="muted">Tauri / tao / wry — MIT or Apache-2.0</Chip>
          <Chip tone="muted">React — MIT</Chip>
          <Chip tone="muted">Icon — supplied fan illustration</Chip>
          <Chip tone="muted">Rust crates — see Cargo.lock</Chip>
        </div>
        <p className="card-note">
          License files included with this build: <code>licenses/DeepSeek-chan-3D-MIT.txt</code>,{" "}
          <code>licenses/Rice-Meal-MIT.txt</code>, <code>licenses/three.js-MIT.txt</code>,{" "}
          <code>licenses/Draco-Apache-2.0.txt</code>, <code>licenses/OpenMoji-CC-BY-SA-4.0.txt</code>, and{" "}
          <code>THIRD_PARTY_NOTICES.md</code>.
        </p>
        <pre className="notices-text" tabIndex={0} aria-label="Third-party notices">
          {notices}
        </pre>
      </Card>
    </div>
  );
}
