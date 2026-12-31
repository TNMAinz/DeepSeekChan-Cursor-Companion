import type { ThemeMode } from "../character/types";

export const SETTINGS_THEME_STORAGE_KEY = "deepseek-chan.settings-theme";

export function isThemeMode(value: unknown): value is ThemeMode {
  return value === "light" || value === "dark";
}

/** Apply the Settings panel palette to the document root. */
export function applySettingsTheme(theme: ThemeMode): void {
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.style.colorScheme = theme;
}

/** Last applied theme, read before React renders so reloads do not flash. */
export function readStoredSettingsTheme(): ThemeMode {
  try {
    const stored = window.localStorage.getItem(SETTINGS_THEME_STORAGE_KEY);
    return isThemeMode(stored) ? stored : "light";
  } catch {
    return "light";
  }
}

export function storeSettingsTheme(theme: ThemeMode): void {
  try {
    window.localStorage.setItem(SETTINGS_THEME_STORAGE_KEY, theme);
  } catch {
    // Storage is a convenience cache for the next launch, never required.
  }
}
