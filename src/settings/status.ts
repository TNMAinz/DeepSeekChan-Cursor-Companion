import type { OverlayDiagnostics, RuntimeStatus, Settings } from "../character/types";

export type StatusArtState =
  | "awake"
  | "walking"
  | "running"
  | "reacting"
  | "sleeping"
  | "paused"
  | "off"
  | "loading"
  | "error";

export interface StatusCopy {
  title: string;
  pill: string;
  pillTone: "accent" | "warn" | "success" | "muted";
  artState: StatusArtState;
}

export function resolveCompanionStatus(input: {
  settings: Settings;
  runtime: RuntimeStatus;
  diagnostics: OverlayDiagnostics | null;
}): StatusCopy {
  const { settings, runtime, diagnostics } = input;
  if (runtime.modelStatus === "error") {
    return { title: "DeepSeek-chan needs a wake-up", pill: "Model error", pillTone: "warn", artState: "error" };
  }
  if (runtime.inputError) {
    return { title: "Mouse tracking is offline", pill: "Input error", pillTone: "warn", artState: "error" };
  }
  if (!settings.general.enabled) {
    return { title: "DeepSeek-chan is resting", pill: "Disabled", pillTone: "muted", artState: "off" };
  }
  if (runtime.paused) {
    return { title: "DeepSeek-chan is paused", pill: "Paused", pillTone: "warn", artState: "paused" };
  }
  if (runtime.modelStatus !== "ready" || !runtime.overlayReady) {
    return { title: "Waking DeepSeek-chan…", pill: "Starting", pillTone: "accent", artState: "loading" };
  }
  switch (diagnostics?.state) {
    case "sleeping":
      return { title: "DeepSeek-chan is napping", pill: "Sleeping", pillTone: "muted", artState: "sleeping" };
    case "reacting":
      return { title: "DeepSeek-chan is reacting", pill: "Reacting", pillTone: "accent", artState: "reacting" };
    case "running":
      return { title: "DeepSeek-chan is running", pill: "Running", pillTone: "success", artState: "running" };
    case "walking":
      return { title: "DeepSeek-chan is walking", pill: "Walking", pillTone: "accent", artState: "walking" };
    default:
      return {
        title: diagnostics?.playful ? "DeepSeek-chan is daydreaming" : "DeepSeek-chan is awake",
        pill: "Idle",
        pillTone: "success",
        artState: "awake",
      };
  }
}
