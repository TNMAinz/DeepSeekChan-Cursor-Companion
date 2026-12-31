import { Card, SettingRow, Slider, Toggle } from "../controls";
import { BehaviorIcon, EyeIcon, HeartIcon, SparkIcon } from "../icons";
import { ReactionGallery } from "../ReactionGallery";
import type { SectionProps } from "../sectionProps";

function IdleFrequencySlider({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
}) {
  return (
    <Slider
      label={label}
      value={value}
      min={0}
      max={2.5}
      step={0.05}
      onChange={onChange}
      format={(current) => (current <= 0 ? "Off" : `${current.toFixed(2)}×`)}
      minLabel="Off"
      maxLabel="Lively"
    />
  );
}

export function BehaviorSection({ settings, update }: SectionProps) {
  const behavior = settings.behavior;

  const patchBehavior = (patch: Partial<typeof behavior>) =>
    update((previous) => ({
      ...previous,
      behavior: { ...previous.behavior, ...patch },
    }));

  return (
    <div className="section-stack">
      <ReactionGallery showPreview={settings.general.showPreview} />

      <Card
        eyebrow="Movement"
        title="Following, walking & running"
        icon={<BehaviorIcon width={18} height={18} />}
      >
        <div className="slider-grid">
          <Slider
            label="Follow sensitivity"
            value={behavior.followSensitivity}
            min={0.3}
            max={2}
            step={0.05}
            onChange={(value) => patchBehavior({ followSensitivity: value })}
            format={(value) => `${value.toFixed(2)}×`}
            minLabel="Relaxed"
            maxLabel="Eager"
          />
          <Slider
            label="Movement acceleration"
            value={behavior.acceleration}
            min={0.3}
            max={2}
            step={0.05}
            onChange={(value) => patchBehavior({ acceleration: value })}
            format={(value) => `${value.toFixed(2)}×`}
            minLabel="Gentle"
            maxLabel="Snappy"
          />
          <Slider
            label="Movement smoothing"
            value={behavior.smoothing}
            min={0}
            max={1}
            step={0.01}
            onChange={(value) => patchBehavior({ smoothing: value })}
            format={(value) => `${Math.round(value * 100)}%`}
            minLabel="Responsive"
            maxLabel="Silky"
          />
        </div>

        <div className="row-divider" />

        <div className="slider-grid">
          <Slider
            label="Walk sensitivity"
            value={behavior.walkSensitivity}
            min={0.3}
            max={2}
            step={0.05}
            onChange={(value) => patchBehavior({ walkSensitivity: value })}
            format={(value) => `${value.toFixed(2)}×`}
            minLabel="Calm"
            maxLabel="Twitchy"
          />
          <Slider
            label="Run sensitivity"
            value={behavior.runSensitivity}
            min={0.3}
            max={2}
            step={0.05}
            onChange={(value) => patchBehavior({ runSensitivity: value })}
            format={(value) => `${value.toFixed(2)}×`}
            minLabel="Calm"
            maxLabel="Twitchy"
          />
        </div>
      </Card>

      <Card
        eyebrow="Playful idle"
        title="Timings & animation frequency"
        icon={<EyeIcon width={18} height={18} />}
        description="Once she settles into playful idle, Uppies, cursor stealing, the Rice bowl and screen watching take turns by frequency — one at a time, never interrupting each other."
      >
        <div className="slider-grid">
          <Slider
            label="Playful idle after"
            value={behavior.idleDelay}
            min={2}
            max={60}
            step={1}
            onChange={(value) =>
              update((previous) => {
                const idleDelay = value;
                const sleepDelay = Math.max(previous.behavior.sleepDelay, idleDelay + 1);
                return {
                  ...previous,
                  behavior: { ...previous.behavior, idleDelay, sleepDelay },
                };
              })
            }
            format={(value) => `${Math.round(value)} s`}
            minLabel="2 s"
            maxLabel="60 s"
          />
          <Slider
            label="Fall asleep after"
            value={behavior.sleepDelay}
            min={Math.max(6, Math.min(297, behavior.idleDelay + 1))}
            max={300}
            step={1}
            onChange={(value) =>
              update((previous) => {
                const idleDelay = previous.behavior.idleDelay;
                const sleepDelay = Math.max(value, idleDelay + 1);
                return {
                  ...previous,
                  behavior: { ...previous.behavior, sleepDelay },
                };
              })
            }
            format={(value) => `${Math.round(value)} s`}
            minLabel={`${Math.max(6, Math.round(behavior.idleDelay) + 1)} s`}
            maxLabel="5 min"
          />
        </div>

        <div className="row-divider" />

        <div className="offset-heading">
          <div>
            <div className="setting-title">Idle animation frequency</div>
            <div className="setting-description">
              Each slider scales how often its idle moment comes around; slide it to Off to turn that moment off.
            </div>
          </div>
        </div>

        <div className="slider-grid">
          <IdleFrequencySlider
            label="Uppies frequency"
            value={behavior.uppiesFrequency}
            onChange={(value) => patchBehavior({ uppiesFrequency: value })}
          />
          <IdleFrequencySlider
            label="Mischievous frequency"
            value={behavior.cursorStealFrequency}
            onChange={(value) => patchBehavior({ cursorStealFrequency: value })}
          />
          <IdleFrequencySlider
            label="Begging frequency"
            value={behavior.riceIdleFrequency}
            onChange={(value) => patchBehavior({ riceIdleFrequency: value })}
          />
          <IdleFrequencySlider
            label="Watching frequency"
            value={behavior.watchingFrequency}
            onChange={(value) => patchBehavior({ watchingFrequency: value })}
          />
        </div>
      </Card>

      <Card
        eyebrow="Reactions"
        title="Clicks & scrolling"
        icon={<HeartIcon width={18} height={18} />}
      >
        <SettingRow title="Click reactions">
          <Toggle
            label="Click reactions"
            checked={behavior.clickReactions}
            onChange={(value) => patchBehavior({ clickReactions: value })}
          />
        </SettingRow>
        <SettingRow title="Scroll reactions">
          <Toggle
            label="Scroll reactions"
            checked={behavior.scrollReactions}
            onChange={(value) => patchBehavior({ scrollReactions: value })}
          />
        </SettingRow>
      </Card>

      <Card
        eyebrow="Animation details"
        title="Secondary motion & blinking"
        icon={<SparkIcon width={18} height={18} />}
      >
        <SettingRow title="Secondary animations">
          <Toggle
            label="Secondary animations"
            checked={behavior.secondaryAnimations}
            onChange={(value) => patchBehavior({ secondaryAnimations: value })}
          />
        </SettingRow>
        <div className="row-divider" />
        <div className="single-slider">
          <Slider
            label="Blink frequency"
            value={behavior.blinkFrequency}
            min={0.2}
            max={2.5}
            step={0.05}
            onChange={(value) => patchBehavior({ blinkFrequency: value })}
            format={(value) => `${value.toFixed(2)}×`}
            minLabel="Rare"
            maxLabel="Lively"
          />
        </div>
      </Card>
    </div>
  );
}
