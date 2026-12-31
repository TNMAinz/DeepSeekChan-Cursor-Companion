export type FollowOffset = "rightBelow" | "leftBelow" | "above" | "behind";
export type RenderingQuality = "low" | "medium" | "high";
export type ThemeMode = "light" | "dark";

export interface GeneralSettings {
  enabled: boolean;
  startWithWindows: boolean;
  launchMinimized: boolean;
  showPreview: boolean;
}

export interface AppearanceSettings {
  characterSize: number;
  opacity: number;
  followOffset: FollowOffset;
  followDistance: number;
  monitorSelection: string;
  visualEffects: boolean;
  theme: ThemeMode;
}

export interface BehaviorSettings {
  followSensitivity: number;
  acceleration: number;
  smoothing: number;
  walkSensitivity: number;
  runSensitivity: number;
  idleDelay: number;
  sleepDelay: number;
  uppiesFrequency: number;
  cursorStealFrequency: number;
  riceIdleFrequency: number;
  watchingFrequency: number;
  clickReactions: boolean;
  scrollReactions: boolean;
  blinkFrequency: number;
  secondaryAnimations: boolean;
}

export interface SoundSettings {
  enabled: boolean;
  masterVolume: number;
  clickSound: boolean;
  movementSound: boolean;
  reactionSound: boolean;
  sleepSound: boolean;
}

export interface PerformanceSettings {
  fpsLimit: number;
  renderingQuality: RenderingQuality;
  reducedMotion: boolean;
  lowPowerMode: boolean;
  pauseWhenInactive: boolean;
}

export interface Settings {
  schemaVersion: number;
  general: GeneralSettings;
  appearance: AppearanceSettings;
  behavior: BehaviorSettings;
  sound: SoundSettings;
  performance: PerformanceSettings;
}

export type ModelStatus = "loading" | "ready" | "error";

export interface RuntimeStatus {
  paused: boolean;
  overlayReady: boolean;
  hotkeyRegistered: boolean;
  hotkeyError: string | null;
  modelStatus: ModelStatus;
  modelError: string | null;
  overlayMonitorId: string | null;
  autostartError: string | null;
  inputError: string | null;
  settingsRepaired: boolean;
}

export interface MonitorInfo {
  id: string;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  workX: number;
  workY: number;
  workWidth: number;
  workHeight: number;
  scaleFactor: number;
  isPrimary: boolean;
}

export interface OverlayDiagnostics {
  state: string;
  locomotion: string;
  expression: string;
  uppiesPhase: string;
  ricePhase: string;
  watchingPhase: string;
  watchingSide: string | null;
  playful: boolean;
  loaded: boolean;
  fps: number;
  overlayMonitorId: string;
  cursorX: number;
  cursorY: number;
  charX: number;
  charY: number;
  scaleFactor: number;
  yaw: number;
  gazeX: number;
  gazeY: number;
  headYaw: number;
  headPitch: number;
  movingBlend: number;
  runningBlend: number;
  sleepBlend: number;
  idleSeconds: number;
  targetDistDps: number;
  charSpeedDps: number;
  pointerSpeedDps: number;
  dragging: boolean;
  clickCount: number;
  wheelCount: number;
  reaction: string | null;
  reactionHand: string | null;
  reactionTier: number;
  reactionTargetX: number;
  reactionTargetY: number;
  reactionHeld: boolean;
  reactionDrag: boolean;
  shoeOut: boolean;
  shoeX: number;
  shoeY: number;
  modelError: string | null;
  renderer: string | null;
  event: string | null;
  detail: string | null;
}

export interface CompanionState {
  settings: Settings;
  runtime: RuntimeStatus;
  diagnostics: OverlayDiagnostics | null;
  monitors: MonitorInfo[];
  version: string;
  settingsPath: string;
  shortcutLabel: string;
}

export interface PointerPayload {
  seq: number;
  cursorX: number;
  cursorY: number;
  overlayX: number;
  overlayY: number;
  overlayWidth: number;
  overlayHeight: number;
  scaleFactor: number;
  monitorId: string;
  monitorX: number;
  monitorY: number;
  monitorWidth: number;
  monitorHeight: number;
  workX: number;
  workY: number;
  workWidth: number;
  workHeight: number;
  clicks: string[];
  /** Currently held mouse buttons; older synthetic payloads may omit this. */
  buttons?: string[];
  wheelDelta: number;
  wheelHorizontal: number;
  dragging: boolean;
  dtMs: number;
}

export interface ActionPayload {
  action: string;
}

export interface NativeWindowInfo {
  label: string;
  hwnd: number;
  visible: boolean;
  exStyle: number;
  clickThrough: boolean;
  toolWindow: boolean;
  noActivate: boolean;
  layered: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
}

export const DEFAULT_SETTINGS: Settings = {
  schemaVersion: 1,
  general: {
    enabled: true,
    startWithWindows: false,
    launchMinimized: true,
    showPreview: true,
  },
  appearance: {
    characterSize: 132,
    opacity: 1,
    followOffset: "rightBelow",
    followDistance: 64,
    monitorSelection: "auto",
    visualEffects: true,
    theme: "light",
  },
  behavior: {
    followSensitivity: 1,
    acceleration: 1,
    smoothing: 0.55,
    walkSensitivity: 1,
    runSensitivity: 1,
    idleDelay: 5,
    sleepDelay: 15,
    uppiesFrequency: 1,
    cursorStealFrequency: 1,
    riceIdleFrequency: 1,
    watchingFrequency: 1,
    clickReactions: true,
    scrollReactions: true,
    blinkFrequency: 1,
    secondaryAnimations: true,
  },
  sound: {
    enabled: false,
    masterVolume: 0.4,
    clickSound: true,
    movementSound: true,
    reactionSound: true,
    sleepSound: true,
  },
  performance: {
    fpsLimit: 60,
    renderingQuality: "high",
    reducedMotion: false,
    lowPowerMode: false,
    pauseWhenInactive: true,
  },
};

export const DEFAULT_RUNTIME: RuntimeStatus = {
  paused: false,
  overlayReady: false,
  hotkeyRegistered: false,
  hotkeyError: null,
  modelStatus: "loading",
  modelError: null,
  overlayMonitorId: null,
  autostartError: null,
  inputError: null,
  settingsRepaired: false,
};

export type TabId = "general" | "appearance" | "behavior" | "sound" | "performance" | "about";
