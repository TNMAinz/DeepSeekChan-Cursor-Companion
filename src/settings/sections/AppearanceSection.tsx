import type { CSSProperties } from "react";
import { PreviewPanel } from "../PreviewPanel";
import { Card, Chip, Segmented, Select, SettingRow, Slider, Toggle, WHALE_ART_URL } from "../controls";
import { MonitorIcon, MoonIcon, SparkIcon, SunIcon } from "../icons";
import type { SectionProps } from "../sectionProps";
import type { FollowOffset, RenderingQuality, ThemeMode } from "../../character/types";

const OFFSET_OPTIONS: { value: FollowOffset; label: string }[] = [
  { value: "rightBelow", label: "Right & below" },
  { value: "leftBelow", label: "Left & below" },
  { value: "above", label: "Above" },
  { value: "behind", label: "Behind pointer" },
];

const QUALITY_OPTIONS: { value: RenderingQuality; label: string; hint: string }[] = [
  { value: "low", label: "Low", hint: "Softest edges, lightest GPU use" },
  { value: "medium", label: "Medium", hint: "Balanced sharpness and cost" },
  { value: "high", label: "High", hint: "Native display sharpness" },
];

const THEME_OPTIONS: { value: ThemeMode; label: string }[] = [
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

export function AppearanceSection({ settings, runtime, diagnostics, monitors, update }: SectionProps) {
  const appearance = settings.appearance;
  const quality = settings.performance.renderingQuality;

  const monitorOptions = [
    { value: "auto", label: "Automatic — follow the pointer between displays" },
    ...monitors.map((monitor) => ({
      value: monitor.id,
      label: `${monitor.name} · ${monitor.width} × ${monitor.height} · ${Math.round(monitor.scaleFactor * 100)}%${
        monitor.isPrimary ? " · Primary" : ""
      }${monitor.y < 0 ? " · Above" : monitor.x < 0 ? " · Left" : ""}`,
    })),
  ];
  if (
    appearance.monitorSelection !== "auto" &&
    !monitors.some((monitor) => monitor.id === appearance.monitorSelection)
  ) {
    monitorOptions.push({
      value: appearance.monitorSelection,
      label: "Unavailable display — falls back to the pointer's display",
    });
  }

  return (
    <div className="section-stack">
      <Card
        className="theme-card"
        eyebrow="Settings window"
        title="Panel theme"
        icon={<SparkIcon width={18} height={18} />}
      >
        <div className="theme-picker" role="radiogroup" aria-label="Settings panel theme">
          {THEME_OPTIONS.map((option) => {
            const selected = appearance.theme === option.value;
            const ThemeIcon = option.value === "light" ? SunIcon : MoonIcon;
            return (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={selected}
                className={`theme-option theme-option-${option.value} ${selected ? "is-selected" : ""}`}
                onClick={() =>
                  update((previous) => ({
                    ...previous,
                    appearance: { ...previous.appearance, theme: option.value },
                  }))
                }
              >
                <span className={`theme-swatch theme-swatch-${option.value}`} aria-hidden="true">
                  <ThemeIcon className="theme-swatch-sunmoon" width={15} height={15} />
                  <span className="theme-swatch-panel">
                    <span className="theme-swatch-line" />
                    <span className="theme-swatch-line is-short" />
                    <span className="theme-swatch-toggle" />
                  </span>
                  <img className="theme-swatch-whale" src={WHALE_ART_URL} alt="" draggable={false} />
                </span>
                <span className="theme-option-copy">
                  <strong>{option.label}</strong>
                </span>
                <span className="theme-radio" aria-hidden="true" />
              </button>
            );
          })}
        </div>
      </Card>

      {settings.general.showPreview ? (
        <PreviewPanel />
      ) : (
        <div className="preview-hidden-hint">
          <SparkIcon width={16} height={16} />
          <span>Live preview is hidden. Turn on “Show character preview” in General to see her here.</span>
        </div>
      )}

      <Card eyebrow="Character" title="Size, presence & placement">
        <div className="slider-grid">
          <Slider
            label="Character size"
            value={appearance.characterSize}
            min={80}
            max={240}
            step={1}
            onChange={(value) =>
              update((previous) => ({
                ...previous,
                appearance: { ...previous.appearance, characterSize: value },
              }))
            }
            format={(value) => `${Math.round(value)} px`}
            minLabel="80 px"
            maxLabel="240 px"
          />
          <Slider
            label="Character opacity"
            value={appearance.opacity}
            min={0.25}
            max={1}
            step={0.01}
            onChange={(value) =>
              update((previous) => ({
                ...previous,
                appearance: { ...previous.appearance, opacity: value },
              }))
            }
            format={(value) => `${Math.round(value * 100)}%`}
            minLabel="25%"
            maxLabel="100%"
          />
        </div>

        <SettingRow title="Character visibility">
          <Toggle
            label="Character visibility"
            checked={settings.general.enabled}
            onChange={(value) =>
              update((previous) => ({ ...previous, general: { ...previous.general, enabled: value } }))
            }
          />
        </SettingRow>

        <div className="divider" />

        <div className="offset-heading">
          <div>
            <div className="setting-title">Follow offset</div>
          </div>
        </div>
        <div className="offset-grid" role="radiogroup" aria-label="Follow offset">
          {OFFSET_OPTIONS.map((option) => {
            const selected = appearance.followOffset === option.value;
            return (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={selected}
                className={`offset-option ${selected ? "is-selected" : ""}`}
                onClick={() =>
                  update((previous) => ({
                    ...previous,
                    appearance: { ...previous.appearance, followOffset: option.value },
                  }))
                }
              >
                <span className={`offset-diagram offset-${option.value}`} aria-hidden="true">
                  <span className="offset-trail" />
                  <span className="offset-cursor" />
                  <span className="offset-char" />
                </span>
                <span className="offset-copy">
                  <strong>{option.label}</strong>
                </span>
              </button>
            );
          })}
        </div>

        <div className="offset-slider">
          <Slider
            label="Follow distance"
            value={appearance.followDistance}
            min={32}
            max={120}
            step={1}
            onChange={(value) =>
              update((previous) => ({
                ...previous,
                appearance: { ...previous.appearance, followDistance: value },
              }))
            }
            format={(value) => `${Math.round(value)} px`}
            minLabel="Close · 32 px"
            maxLabel="Roomy · 120 px"
          />
        </div>
      </Card>

      <Card
        eyebrow="Display"
        title="Monitors & rendering"
        icon={<MonitorIcon width={18} height={18} />}
      >
        <SettingRow title="Monitor selection" htmlFor="monitor-select">
          <Select
            id="monitor-select"
            ariaLabel="Monitor selection"
            value={appearance.monitorSelection}
            options={monitorOptions}
            onChange={(value) =>
              update((previous) => ({
                ...previous,
                appearance: { ...previous.appearance, monitorSelection: value },
              }))
            }
          />
        </SettingRow>
        <SettingRow title="Rendering quality">
          <Segmented<RenderingQuality>
            ariaLabel="Rendering quality"
            value={quality}
            onChange={(value) =>
              update((previous) => ({
                ...previous,
                performance: { ...previous.performance, renderingQuality: value },
              }))
            }
            options={QUALITY_OPTIONS}
          />
        </SettingRow>
        <SettingRow title="Visual effects">
          <Toggle
            label="Visual effects"
            checked={appearance.visualEffects}
            onChange={(value) =>
              update((previous) => ({
                ...previous,
                appearance: { ...previous.appearance, visualEffects: value },
              }))
            }
          />
        </SettingRow>
        <div className="display-strip">
          <div className="display-strip-item">
            <span className="display-strip-label">Displays detected</span>
            <strong>{monitors.length}</strong>
          </div>
          <div className="display-strip-item">
            <span className="display-strip-label">Overlay monitor</span>
            <strong>
              {diagnostics?.overlayMonitorId
                ? monitors.find((monitor) => monitor.id === diagnostics.overlayMonitorId)?.name ??
                  diagnostics.overlayMonitorId
                : "Waiting for pointer"}
            </strong>
          </div>
          <div className="display-strip-item">
            <span className="display-strip-label">DPI scale</span>
            <strong>{Math.round((diagnostics?.scaleFactor ?? 1) * 100)}%</strong>
          </div>
          <div className="display-strip-item">
            <span className="display-strip-label">Engine</span>
            <Chip tone="muted">{diagnostics?.renderer ? "WebGL local" : runtime.modelStatus === "error" ? "Unavailable" : "Starting"}</Chip>
          </div>
        </div>
      </Card>
    </div>
  );
}

export const appearanceSliderStyle = (percent: number): CSSProperties =>
  ({ "--fill": `${percent}%` }) as CSSProperties;
