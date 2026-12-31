import { Card, Chip, Segmented, SettingRow, Toggle } from "../controls";
import { PerformanceIcon, SparkIcon } from "../icons";
import type { SectionProps } from "../sectionProps";
import type { RenderingQuality } from "../../character/types";

const FPS_OPTIONS: { value: string; label: string; hint: string }[] = [
  { value: "30", label: "30 FPS", hint: "Lower GPU use" },
  { value: "60", label: "60 FPS", hint: "Smooth default" },
  { value: "120", label: "120 FPS", hint: "For high-refresh displays" },
];

const QUALITY_OPTIONS: { value: RenderingQuality; label: string; hint: string }[] = [
  { value: "low", label: "Low", hint: "0.72× internal resolution" },
  { value: "medium", label: "Medium", hint: "0.9× internal resolution" },
  { value: "high", label: "High", hint: "Native DPI, capped at 2×" },
];

export function PerformanceSection({ settings, runtime, diagnostics, update }: SectionProps) {
  const performance = settings.performance;
  const liveFps = diagnostics?.fps ? Math.round(diagnostics.fps) : null;
  const stateLabel = !runtime.overlayReady
    ? "Starting"
    : runtime.paused
      ? "Paused"
      : !settings.general.enabled
        ? "Disabled"
        : diagnostics?.state
          ? diagnostics.state.charAt(0).toUpperCase() + diagnostics.state.slice(1)
          : "Waiting";

  return (
    <div className="section-stack">
      <div className="stat-strip">
        <div className="stat-tile">
          <span>Live frame rate</span>
          <strong>{liveFps !== null && liveFps > 0 ? `${liveFps} FPS` : "—"}</strong>
        </div>
        <div className="stat-tile">
          <span>Companion state</span>
          <strong>{stateLabel}</strong>
        </div>
        <div className="stat-tile stat-tile-wide">
          <span>Render engine</span>
          <strong>{runtime.modelStatus === "error" ? "Unavailable" : "Local WebGL · Three.js"}</strong>
        </div>
      </div>

      <Card
        eyebrow="Frame pacing"
        title="Smoothness & resolution"
        icon={<PerformanceIcon width={18} height={18} />}
      >
        <SettingRow title="FPS limit">
          <Segmented<string>
            ariaLabel="FPS limit"
            value={String(performance.fpsLimit)}
            onChange={(value) =>
              update((previous) => ({
                ...previous,
                performance: { ...previous.performance, fpsLimit: Number(value) },
              }))
            }
            options={FPS_OPTIONS}
          />
        </SettingRow>
        <SettingRow title="Rendering quality">
          <Segmented<RenderingQuality>
            ariaLabel="Rendering quality"
            value={performance.renderingQuality}
            onChange={(value) =>
              update((previous) => ({
                ...previous,
                performance: { ...previous.performance, renderingQuality: value },
              }))
            }
            options={QUALITY_OPTIONS}
          />
        </SettingRow>
        {performance.lowPowerMode && (
          <div className="chip-row">
            <Chip tone="accent">Low-power mode caps rendering at 30 FPS</Chip>
          </div>
        )}
      </Card>

      <Card
        eyebrow="Efficiency"
        title="Comfort & battery"
        icon={<SparkIcon width={18} height={18} />}
      >
        <SettingRow title="Reduced motion">
          <Toggle
            label="Reduced motion"
            checked={performance.reducedMotion}
            onChange={(value) =>
              update((previous) => ({
                ...previous,
                performance: { ...previous.performance, reducedMotion: value },
              }))
            }
          />
        </SettingRow>
        <SettingRow title="Low-power mode">
          <Toggle
            label="Low-power mode"
            checked={performance.lowPowerMode}
            onChange={(value) =>
              update((previous) => ({
                ...previous,
                performance: { ...previous.performance, lowPowerMode: value },
              }))
            }
          />
        </SettingRow>
        <SettingRow title="Pause animations when inactive">
          <Toggle
            label="Pause animations when inactive"
            checked={performance.pauseWhenInactive}
            onChange={(value) =>
              update((previous) => ({
                ...previous,
                performance: { ...previous.performance, pauseWhenInactive: value },
              }))
            }
          />
        </SettingRow>
      </Card>
    </div>
  );
}
