import { useState } from "react";
import { Button, Card, Chip, Notice, SettingRow, Toggle } from "../controls";
import { AlertIcon, BowIcon, PauseIcon, PlayIcon, RestartIcon, ShieldIcon } from "../icons";
import { hotkeyParts, type SectionProps } from "../sectionProps";
import { resolveCompanionStatus } from "../status";

export function GeneralSection(props: SectionProps) {
  const { settings, runtime, diagnostics, update, actions, shortcutLabel } = props;
  const [confirmReset, setConfirmReset] = useState(false);
  const status = resolveCompanionStatus(props);
  const enabled = settings.general.enabled;
  const hotkey = hotkeyParts(shortcutLabel);

  const enabledNotice =
    runtime.settingsRepaired ? (
      <Notice tone="info">
        Your settings file was unreadable or invalid, so a safe backup was kept and defaults were restored.
      </Notice>
    ) : runtime.hotkeyError ? (
      <Notice tone="warn">
        {runtime.hotkeyError} The tray menu and the Pause / Resume controls below still work.
      </Notice>
    ) : null;

  return (
    <div className="section-stack">
      {enabledNotice}

      {runtime.modelStatus === "error" && (
        <Notice
          tone="error"
          action={
            <Button variant="secondary" icon={<RestartIcon width={16} height={16} />} onClick={actions.reloadCharacter}>
              Retry
            </Button>
          }
        >
          <strong>Could not load the 3D character.</strong>{" "}
          {runtime.modelError ?? "The local GLB file failed to load."}
        </Notice>
      )}
      {runtime.inputError && (
        <Notice tone="error">
          <strong>Global mouse tracking failed to start.</strong> {runtime.inputError}
        </Notice>
      )}

      <div className={`hero-card hero-${status.artState}`}>
        <div className="hero-copy">
          <div className="eyebrow">Companion status</div>
          <h2 className="hero-title">{status.title}</h2>
          <div className="hero-meta">
            <Chip tone={status.pillTone === "success" ? "success" : status.pillTone}>{status.pill}</Chip>
            {diagnostics?.loaded && (
              <Chip tone="muted">
                {diagnostics.fps > 0 ? `${Math.round(diagnostics.fps)} FPS` : "Live"}
              </Chip>
            )}
            <Chip tone="muted">
              {settings.appearance.characterSize} px · {settings.performance.fpsLimit} FPS cap
            </Chip>
          </div>
          <div className="hero-actions">
            <Button
              variant="primary"
              disabled={!enabled || runtime.modelStatus === "loading"}
              icon={runtime.paused ? <PlayIcon width={16} height={16} /> : <PauseIcon width={16} height={16} />}
              onClick={actions.pauseResume}
            >
              {runtime.paused ? "Resume companion" : "Pause companion"}
            </Button>
            <Button
              variant="secondary"
              icon={<RestartIcon width={16} height={16} />}
              onClick={actions.restartAnimation}
            >
              Restart animation
            </Button>
          </div>
        </div>
        <div className="hero-art" aria-hidden="true">
          <div className="hero-ring hero-ring-outer" />
          <div className="hero-ring hero-ring-inner" />
          <div className="hero-orbit-dot" />
          <div className="hero-emblem">
            <img src="./app-icon.png" alt="" draggable={false} />
            <BowIcon className="hero-bow" />
          </div>
          <div className="hero-wave" />
        </div>
      </div>

      <Card eyebrow="Companion" title="Desktop presence">
        <SettingRow title="Show DeepSeek-chan on the desktop">
          <Toggle
            label="Show DeepSeek-chan on the desktop"
            checked={enabled}
            onChange={(value) =>
              update((previous) => ({ ...previous, general: { ...previous.general, enabled: value } }))
            }
          />
        </SettingRow>
        <SettingRow title="Show character preview in Settings">
          <Toggle
            label="Show character preview"
            checked={settings.general.showPreview}
            onChange={(value) =>
              update((previous) => ({ ...previous, general: { ...previous.general, showPreview: value } }))
            }
          />
        </SettingRow>
        <SettingRow title="Character animation">
          <div className="button-row">
            <Button variant="soft" icon={<RestartIcon width={16} height={16} />} onClick={actions.restartAnimation}>
              Restart
            </Button>
            <Button
              variant="soft"
              icon={<RestartIcon width={16} height={16} />}
              onClick={actions.reloadCharacter}
              disabled={runtime.modelStatus === "loading"}
            >
              Reload model
            </Button>
          </div>
        </SettingRow>
      </Card>

      <div className="card-grid">
        <Card
          eyebrow="Startup"
          title="Launch behaviour"
          icon={<ShieldIcon width={18} height={18} />}
        >
          <SettingRow title="Start with Windows">
            <Toggle
              label="Start with Windows"
              checked={settings.general.startWithWindows}
              onChange={(value) =>
                update((previous) => ({
                  ...previous,
                  general: { ...previous.general, startWithWindows: value },
                }))
              }
            />
          </SettingRow>
          <SettingRow title="Launch minimized to system tray">
            <Toggle
              label="Launch minimized to system tray"
              checked={settings.general.launchMinimized}
              onChange={(value) =>
                update((previous) => ({
                  ...previous,
                  general: { ...previous.general, launchMinimized: value },
                }))
              }
            />
          </SettingRow>
          {runtime.autostartError && (
            <Notice tone="warn">
              Windows startup could not be updated: {runtime.autostartError}
            </Notice>
          )}
        </Card>

        <Card
          eyebrow="Global shortcut"
          title="Pause or wake from anywhere"
          icon={<ShieldIcon width={18} height={18} />}
        >
          <div className="shortcut-display" aria-label={`Shortcut: ${shortcutLabel}`}>
            {hotkey.map((part, index) => (
              <span key={`${part}-${index}`} className="shortcut-part">
                <kbd>{part}</kbd>
                {index < hotkey.length - 1 && <span className="shortcut-plus">+</span>}
              </span>
            ))}
          </div>
          {runtime.hotkeyRegistered ? (
            <div className="inline-status inline-status-ok">
              <span className="status-dot status-dot-ok" /> Registered globally
            </div>
          ) : (
            <Notice tone="warn" icon={<AlertIcon width={17} height={17} />}>
              Shortcut unavailable. Another application has probably claimed this key combination. Use the tray menu
              or the buttons here instead.
            </Notice>
          )}
        </Card>
      </div>

      <Card eyebrow="Defaults" title="Fresh start">
        <SettingRow title="Restore default settings">
          {confirmReset ? (
            <div className="confirm-inline">
              <span>Reset everything?</span>
              <Button variant="ghost" onClick={() => setConfirmReset(false)}>
                Cancel
              </Button>
              <Button
                variant="danger"
                onClick={() => {
                  setConfirmReset(false);
                  actions.resetDefaults();
                }}
              >
                Reset settings
              </Button>
            </div>
          ) : (
            <Button variant="secondary" onClick={() => setConfirmReset(true)}>
              Restore defaults
            </Button>
          )}
        </SettingRow>
      </Card>
    </div>
  );
}
