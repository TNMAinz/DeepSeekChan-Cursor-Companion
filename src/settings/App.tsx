import { useCallback, useEffect, useRef, useState, type ComponentType, type SVGProps } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type {
  CompanionState,
  OverlayDiagnostics,
  RuntimeStatus,
  Settings,
  TabId,
} from "../character/types";
import {
  AboutIcon,
  AlertIcon,
  AppearanceIcon,
  BehaviorIcon,
  BowIcon,
  CheckIcon,
  GeneralIcon,
  PerformanceIcon,
  RestartIcon,
  SoundIcon,
} from "./icons";
import { Button, Notice } from "./controls";
import { TitleBar } from "./TitleBar";
import type { SettingsActions, UpdateSettings } from "./sectionProps";
import { hotkeyParts } from "./sectionProps";
import { resolveCompanionStatus } from "./status";
import { applySettingsTheme, storeSettingsTheme } from "./theme";
import { useWindowSuspended } from "./usePreviewActive";
import { GeneralSection } from "./sections/GeneralSection";
import { AppearanceSection } from "./sections/AppearanceSection";
import { BehaviorSection } from "./sections/BehaviorSection";
import { SoundSection } from "./sections/SoundSection";
import { PerformanceSection } from "./sections/PerformanceSection";
import { AboutSection } from "./sections/AboutSection";
import "./styles/app.css";
import "./styles/chibi-theme.css";
import "./styles/chibi-theme-dark.css";

type IconComponent = ComponentType<SVGProps<SVGSVGElement>>;

const TABS: { id: TabId; label: string; icon: IconComponent }[] = [
  { id: "general", label: "General", icon: GeneralIcon },
  { id: "appearance", label: "Appearance", icon: AppearanceIcon },
  { id: "behavior", label: "Behavior", icon: BehaviorIcon },
  { id: "sound", label: "Sound", icon: SoundIcon },
  { id: "performance", label: "Performance", icon: PerformanceIcon },
  { id: "about", label: "About & licenses", icon: AboutIcon },
];

const TAB_TITLES: Record<TabId, string> = {
  general: "General",
  appearance: "Appearance",
  behavior: "Behavior",
  sound: "Sound",
  performance: "Performance",
  about: "About & licenses",
};

type SaveStatus = "idle" | "saving" | "saved" | "error";

interface ToastState {
  id: number;
  text: string;
  tone: "info" | "error";
}

function sideStatusTitle(artState: string): string {
  switch (artState) {
    case "error":
      return "Needs attention";
    case "paused":
      return "Paused";
    case "off":
      return "Hidden";
    case "loading":
      return "Starting up";
    case "sleeping":
      return "Napping";
    default:
      return "On desktop";
  }
}

function errorText(error: unknown): string {
  if (typeof error === "string") return error;
  if (error instanceof Error) return error.message;
  return "Something went wrong.";
}

export function App() {
  useWindowSuspended();
  const [state, setState] = useState<CompanionState | null>(null);
  const [draft, setDraft] = useState<Settings | null>(null);
  const [tab, setTab] = useState<TabId>("general");
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("idle");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [bootNonce, setBootNonce] = useState(0);
  const [toast, setToast] = useState<ToastState | null>(null);

  const draftRef = useRef<Settings | null>(null);
  const savedJsonRef = useRef<string>("");
  const saveTimerRef = useRef<number | null>(null);
  const saveSeqRef = useRef(0);
  const savingRef = useRef(false);
  const mainRef = useRef<HTMLElement | null>(null);

  const notify = useCallback((text: string, tone: "info" | "error" = "info") => {
    setToast({ id: Date.now() + Math.random(), text, tone });
  }, []);

  const persist = useCallback(
    async (candidate: Settings) => {
      const json = JSON.stringify(candidate);
      // Always round-trip through the backend, even if this draft matches the
      // last known saved value, so an older in-flight save can never win.
      const seq = ++saveSeqRef.current;
      savingRef.current = true;
      setSaveStatus("saving");
      try {
        const saved = await invoke<Settings>("save_settings", { settings: candidate });
        if (seq !== saveSeqRef.current) return;
        savedJsonRef.current = JSON.stringify(saved);
        setState((previous) => (previous ? { ...previous, settings: saved } : previous));
        const latest = draftRef.current;
        const latestJson = latest ? JSON.stringify(latest) : "";
        const savedJson = JSON.stringify(saved);
        if (latest && (latestJson === json || latestJson === savedJson)) {
          draftRef.current = saved;
          setDraft(saved);
          setSaveStatus("saved");
        }
      } catch (error) {
        if (seq === saveSeqRef.current) {
          setSaveStatus("error");
          setToast({
            id: Date.now(),
            text: `Could not save settings: ${errorText(error)}`,
            tone: "error",
          });
        }
      } finally {
        if (seq === saveSeqRef.current) savingRef.current = false;
      }
    },
    [],
  );

  const update = useCallback<UpdateSettings>(
    (recipe) => {
      const previous = draftRef.current;
      if (!previous) return;
      const next = recipe(previous);
      draftRef.current = next;
      setDraft(next);
      setSaveStatus("saving");
      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = null;
        void persist(next);
      }, 240);
    },
    [persist],
  );

  useEffect(() => {
    let mounted = true;
    const unsubs: UnlistenFn[] = [];

    const refreshEnvironment = async () => {
      try {
        const fresh = await invoke<CompanionState>("get_companion_state");
        if (!mounted) return;
        setState((previous) =>
          previous
            ? {
                ...previous,
                monitors: fresh.monitors,
                runtime: fresh.runtime,
                diagnostics: fresh.diagnostics,
                version: fresh.version,
                settingsPath: fresh.settingsPath,
              }
            : previous,
        );
      } catch {
        // Environment refresh is best-effort and never blocks the UI.
      }
    };

    const onWindowFocus = () => {
      void refreshEnvironment();
    };

    const onSettingsEvent = (incoming: Settings) => {
      const json = JSON.stringify(incoming);
      if (json === savedJsonRef.current) {
        setState((previous) => (previous ? { ...previous, settings: incoming } : previous));
        return;
      }
      savedJsonRef.current = json;
      setState((previous) => (previous ? { ...previous, settings: incoming } : previous));
      if (saveTimerRef.current === null && !savingRef.current) {
        draftRef.current = incoming;
        setDraft(incoming);
        setSaveStatus("saved");
      }
    };

    async function boot() {
      setLoadError(null);
      try {
        const initial = await invoke<CompanionState>("get_companion_state");
        if (!mounted) return;
        savedJsonRef.current = JSON.stringify(initial.settings);
        draftRef.current = initial.settings;
        setState(initial);
        setDraft(initial.settings);
        setSaveStatus("saved");
      } catch (error) {
        if (mounted) setLoadError(errorText(error));
        return;
      }

      try {
        unsubs.push(
          await listen<Settings>("companion://settings", (event) => {
            if (mounted) onSettingsEvent(event.payload);
          }),
        );
        unsubs.push(
          await listen<RuntimeStatus>("companion://runtime", (event) => {
            if (!mounted) return;
            setState((previous) => (previous ? { ...previous, runtime: event.payload } : previous));
          }),
        );
        unsubs.push(
          await listen<OverlayDiagnostics>("companion://diagnostics", (event) => {
            if (!mounted) return;
            setState((previous) => (previous ? { ...previous, diagnostics: event.payload } : previous));
          }),
        );
      } catch (error) {
        console.warn("Could not subscribe to companion events", error);
      }
    }

    void boot();
    window.addEventListener("focus", onWindowFocus);
    return () => {
      mounted = false;
      window.removeEventListener("focus", onWindowFocus);
      for (const unlisten of unsubs) {
        try {
          unlisten();
        } catch {
          // ignore
        }
      }
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
    };
  }, [bootNonce]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 3400);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const panelTheme = draft?.appearance.theme ?? null;
  useEffect(() => {
    if (!panelTheme) return;
    applySettingsTheme(panelTheme);
    storeSettingsTheme(panelTheme);
  }, [panelTheme]);

  const reduceMotion = draft?.performance.reducedMotion ?? false;
  useEffect(() => {
    document.documentElement.dataset.reducedMotion = reduceMotion ? "true" : "false";
  }, [reduceMotion]);

  const selectTab = (next: TabId) => {
    setTab(next);
    mainRef.current?.scrollTo({ top: 0, left: 0 });
  };

  if (loadError) {
    return (
      <div className="window-frame">
        <TitleBar />
        <div className="boot-screen">
          <div className="boot-card boot-card-error">
            <img src="./app-icon.png" alt="" className="boot-icon" draggable={false} />
            <h1>Settings could not connect</h1>
            <p>{loadError}</p>
            <Button variant="primary" onClick={() => setBootNonce((value) => value + 1)}>
              Try again
            </Button>
          </div>
        </div>
      </div>
    );
  }

  if (!state || !draft) {
    return (
      <div className="window-frame">
        <TitleBar />
        <div className="boot-screen">
          <div className="boot-card">
            <span className="spinner" aria-hidden="true" />
            <span>Loading settings…</span>
          </div>
        </div>
      </div>
    );
  }

  const status = resolveCompanionStatus({ settings: draft, runtime: state.runtime, diagnostics: state.diagnostics });
  const tabTitle = TAB_TITLES[tab];
  const globalError =
    tab !== "general" &&
    (state.runtime.modelStatus === "error" || state.runtime.inputError);
  const hotkeys = hotkeyParts(state.shortcutLabel);

  const actions: SettingsActions = {
    pauseResume: async () => {
      try {
        const runtime = await invoke<RuntimeStatus>("set_paused", { paused: !state.runtime.paused });
        setState((previous) => (previous ? { ...previous, runtime } : previous));
      } catch (error) {
        notify(errorText(error), "error");
      }
    },
    restartAnimation: async () => {
      try {
        await invoke("restart_animation");
        notify("Character animation restarted.");
      } catch (error) {
        notify(errorText(error), "error");
      }
    },
    reloadCharacter: async () => {
      try {
        await invoke("reload_character");
        notify("Reloading DeepSeek-chan from the local model…");
      } catch (error) {
        notify(errorText(error), "error");
      }
    },
    resetDefaults: async () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      saveSeqRef.current += 1;
      try {
        const saved = await invoke<Settings>("reset_settings");
        savedJsonRef.current = JSON.stringify(saved);
        draftRef.current = saved;
        setDraft(saved);
        setState((previous) => (previous ? { ...previous, settings: saved } : previous));
        setSaveStatus("saved");
        notify("Default settings restored.");
      } catch (error) {
        notify(errorText(error), "error");
      }
    },
    openExternal: async (url: string) => {
      try {
        await invoke("open_external", { url });
      } catch (error) {
        notify(errorText(error), "error");
      }
    },
    notify,
  };

  const sectionProps = {
    settings: draft,
    runtime: state.runtime,
    diagnostics: state.diagnostics,
    monitors: state.monitors,
    version: state.version,
    settingsPath: state.settingsPath,
    shortcutLabel: state.shortcutLabel,
    update,
    actions,
  };

  let content: React.ReactNode;
  switch (tab) {
    case "appearance":
      content = <AppearanceSection {...sectionProps} />;
      break;
    case "behavior":
      content = <BehaviorSection {...sectionProps} />;
      break;
    case "sound":
      content = <SoundSection {...sectionProps} />;
      break;
    case "performance":
      content = <PerformanceSection {...sectionProps} />;
      break;
    case "about":
      content = <AboutSection {...sectionProps} />;
      break;
    case "general":
    default:
      content = <GeneralSection {...sectionProps} />;
  }

  return (
    <div className="window-frame">
      <TitleBar />
      <div className="app-shell" data-ready="true">
        <aside className="sidebar">
        <div className="brand">
          <span className="brand-avatar">
            <img src="./app-icon.png" alt="" className="brand-icon" draggable={false} />
            <BowIcon className="brand-bow" />
          </span>
          <div className="brand-copy">
            <div className="brand-name">DeepSeek-chan</div>
            <div className="brand-sub">Cursor Companion</div>
          </div>
        </div>

        <div className="fan-badge">
          <span className="fan-badge-dot" aria-hidden="true" />
          Unofficial fan project
        </div>

        <nav className="nav" aria-label="Settings sections">
          {TABS.map((item) => {
            const Icon = item.icon;
            const selected = item.id === tab;
            return (
              <button
                key={item.id}
                type="button"
                id={`tab-${item.id}`}
                data-tab={item.id}
                className={`nav-item ${selected ? "is-active" : ""}`}
                aria-current={selected ? "page" : undefined}
                onClick={() => selectTab(item.id)}
              >
                <span className="nav-icon">
                  <Icon width={18} height={18} />
                </span>
                <span>{item.label}</span>
                {selected && <span className="nav-glint" aria-hidden="true" />}
              </button>
            );
          })}
        </nav>

        <div className="sidebar-spacer" />

        <div className="side-status">
          <span className={`side-status-orb orb-${status.artState}`} aria-hidden="true" />
          <div className="side-status-copy">
            <strong>{sideStatusTitle(status.artState)}</strong>
            <span>
              {status.pill} · v{state.version}
            </span>
          </div>
        </div>

        <div className="side-hotkey">
          <span className="side-hotkey-label">Global toggle</span>
          <div className="side-hotkey-keys">
            {hotkeys.map((key, index) => (
              <span key={`${key}-${index}`} className="side-key-group">
                <kbd>{key}</kbd>
                {index < hotkeys.length - 1 && <span className="side-key-plus">+</span>}
              </span>
            ))}
          </div>
        </div>
      </aside>

      <main className="main" ref={mainRef}>
        <div className="main-inner">
          <header className="page-head">
            <div className="page-head-copy">
              <h1>{tabTitle}</h1>
            </div>
            <div
              className={`save-pill save-${saveStatus}`}
              data-save-status={saveStatus}
              role="status"
              aria-live="polite"
            >
              {saveStatus === "saving" && <RestartIcon width={14} height={14} className="save-spin" />}
              {saveStatus === "saved" && <CheckIcon width={14} height={14} />}
              {saveStatus === "error" && <AlertIcon width={14} height={14} />}
              {saveStatus === "idle" && <span className="save-dot" aria-hidden="true" />}
              <span>
                {saveStatus === "saving"
                  ? "Saving…"
                  : saveStatus === "error"
                    ? "Save failed"
                    : "All changes saved"}
              </span>
            </div>
          </header>

          {globalError && (
            <div className="global-error">
              {state.runtime.modelStatus === "error" && (
                <Notice
                  tone="error"
                  action={
                    <Button
                      variant="secondary"
                      icon={<RestartIcon width={15} height={15} />}
                      onClick={() => void actions.reloadCharacter()}
                    >
                      Retry
                    </Button>
                  }
                >
                  <strong>3D character unavailable.</strong>{" "}
                  {state.runtime.modelError ?? "The local model failed to load."}
                </Notice>
              )}
              {state.runtime.inputError && !state.runtime.modelError && (
                <Notice tone="error">
                  <strong>Mouse tracking unavailable.</strong> {state.runtime.inputError}
                </Notice>
              )}
            </div>
          )}

          <div className="tab-content" key={tab} id={`panel-${tab}`} role="tabpanel" aria-labelledby={`tab-${tab}`}>
            {content}
          </div>

        </div>
      </main>

        {toast && (
          <div className={`toast toast-${toast.tone}`} role="status" aria-live="polite">
            <span className="toast-mark" aria-hidden="true" />
            <span>{toast.text}</span>
          </div>
        )}
      </div>
    </div>
  );
}
