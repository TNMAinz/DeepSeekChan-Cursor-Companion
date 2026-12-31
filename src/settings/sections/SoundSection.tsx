import { Card, Chip, SettingRow, Slider, Toggle } from "../controls";
import { SoundIcon } from "../icons";
import type { SectionProps } from "../sectionProps";

export function SoundSection({ settings, update }: SectionProps) {
  const sound = settings.sound;

  const setSound = (patch: Partial<typeof sound>) => {
    update((previous) => ({ ...previous, sound: { ...previous.sound, ...patch } }));
  };

  return (
    <div className="section-stack">
      <div className={`sound-hero ${sound.enabled ? "is-on" : ""}`}>
        <div className="sound-hero-copy">
          <div className="eyebrow">Sound effects</div>
          <h2 className="card-title">{sound.enabled ? "Little chimes are on" : "Quiet by default"}</h2>
          <div className="hero-meta">
            <Chip tone={sound.enabled ? "success" : "muted"}>{sound.enabled ? "Enabled" : "Muted"}</Chip>
          </div>
        </div>
        <div className="sound-visual" aria-hidden="true">
          <span />
          <span />
          <span />
          <span />
          <span />
          <span />
          <span />
        </div>
      </div>

      <Card
        eyebrow="Mix"
        title="Master switch & volume"
        icon={<SoundIcon width={18} height={18} />}
      >
        <SettingRow title="Enable sound effects">
          <Toggle label="Enable sound effects" checked={sound.enabled} onChange={(value) => setSound({ enabled: value })} />
        </SettingRow>
        <div className="slider-grid">
          <Slider
            label="Master volume"
            value={sound.masterVolume}
            min={0}
            max={1}
            step={0.01}
            disabled={!sound.enabled}
            onChange={(value) => setSound({ masterVolume: value })}
            format={(value) => `${Math.round(value * 100)}%`}
            minLabel="Silent"
            maxLabel="Full"
          />
        </div>
      </Card>

      <Card eyebrow="Cue groups" title="What should speak up?">
        <div className="sound-toggle-grid">
          <div className="sound-toggle-card">
            <div className="setting-title">Click sound</div>
            <Toggle
              label="Click sound"
              checked={sound.clickSound}
              disabled={!sound.enabled}
              onChange={(value) => setSound({ clickSound: value })}
            />
          </div>
          <div className="sound-toggle-card">
            <div className="setting-title">Movement sound</div>
            <Toggle
              label="Movement sound"
              checked={sound.movementSound}
              disabled={!sound.enabled}
              onChange={(value) => setSound({ movementSound: value })}
            />
          </div>
          <div className="sound-toggle-card">
            <div className="setting-title">Reaction sound</div>
            <Toggle
              label="Reaction sound"
              checked={sound.reactionSound}
              disabled={!sound.enabled}
              onChange={(value) => setSound({ reactionSound: value })}
            />
          </div>
          <div className="sound-toggle-card">
            <div className="setting-title">Sleep sound</div>
            <Toggle
              label="Sleep sound"
              checked={sound.sleepSound}
              disabled={!sound.enabled}
              onChange={(value) => setSound({ sleepSound: value })}
            />
          </div>
        </div>
      </Card>
    </div>
  );
}
