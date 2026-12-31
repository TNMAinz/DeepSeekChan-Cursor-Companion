import type {
  MonitorInfo,
  OverlayDiagnostics,
  RuntimeStatus,
  Settings,
} from "../character/types";

export interface SettingsActions {
  pauseResume: () => void;
  restartAnimation: () => void;
  reloadCharacter: () => void;
  resetDefaults: () => void;
  openExternal: (url: string) => void;
  notify: (message: string, tone?: "info" | "error") => void;
}

export type UpdateSettings = (recipe: (previous: Settings) => Settings) => void;

export interface SectionProps {
  settings: Settings;
  runtime: RuntimeStatus;
  diagnostics: OverlayDiagnostics | null;
  monitors: MonitorInfo[];
  version: string;
  settingsPath: string;
  shortcutLabel: string;
  update: UpdateSettings;
  actions: SettingsActions;
}

export function hotkeyParts(label: string): string[] {
  return label.split("+").map((part) => part.trim()).filter(Boolean);
}
