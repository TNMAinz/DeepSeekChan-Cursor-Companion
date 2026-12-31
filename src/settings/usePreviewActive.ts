import { useEffect, useState, type RefObject } from "react";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";

/**
 * True only while the settings window is visible (not hidden in the tray or
 * minimized), the page is visible and the observed stage is on screen. Both
 * the Appearance preview and the Behavior reactions gallery use this to
 * suspend their WebGL loops whenever they cannot be seen.
 */
export function usePreviewActive(hostRef: RefObject<HTMLElement | null>): boolean {
  const [windowActive, setWindowActive] = useState(true);
  const [inView, setInView] = useState(true);
  const [pageVisible, setPageVisible] = useState(() => document.visibilityState !== "hidden");

  useEffect(() => {
    let mounted = true;
    let unlisten: UnlistenFn | undefined;
    const appWindow = getCurrentWindow();

    const syncWindowState = async () => {
      try {
        const [visible, minimized] = await Promise.all([appWindow.isVisible(), appWindow.isMinimized()]);
        if (mounted) setWindowActive(visible && !minimized);
      } catch {
        // Running outside the desktop shell; keep the preview active.
      }
    };

    void syncWindowState();
    listen<boolean>("companion://settings-visibility", (event) => {
      if (mounted) setWindowActive(event.payload);
    })
      .then((stop) => {
        if (mounted) unlisten = stop;
        else stop();
      })
      .catch(() => {
        // Native visibility events are unavailable outside Tauri.
      });

    const onVisibilityChange = () => setPageVisible(document.visibilityState !== "hidden");
    const onFocus = () => {
      void syncWindowState();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("focus", onFocus);
    return () => {
      mounted = false;
      unlisten?.();
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("focus", onFocus);
    };
  }, []);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1];
        if (entry) setInView(entry.isIntersecting);
      },
      { threshold: 0.01 },
    );
    observer.observe(host);
    return () => observer.disconnect();
  }, [hostRef]);

  return windowActive && pageVisible && inView;
}

/**
 * Suspend decorative CSS animations while the native Settings window is hidden
 * in the tray or minimized. WebView2 still reports a hidden host window's page
 * as visible, so infinite animations (the hero orbit ring and its floating dot)
 * would otherwise keep the compositor busy at display refresh rate and burn
 * CPU/GPU the whole time the companion sits idle or asleep. Adds
 * `html.is-window-suspended` (see app.css), which pauses every CSS animation,
 * and removes it as soon as the window is back on screen.
 */
export function useWindowSuspended(): void {
  useEffect(() => {
    let mounted = true;
    let unlisten: UnlistenFn | undefined;
    const root = document.documentElement;
    const apply = (visible: boolean) => {
      root.classList.toggle("is-window-suspended", !visible);
    };
    const appWindow = getCurrentWindow();

    const syncWindowState = async () => {
      try {
        const [visible, minimized] = await Promise.all([appWindow.isVisible(), appWindow.isMinimized()]);
        if (mounted) apply(visible && !minimized);
      } catch {
        // Running outside the desktop shell; keep animations running.
        if (mounted) apply(true);
      }
    };

    void syncWindowState();
    listen<boolean>("companion://settings-visibility", (event) => {
      if (mounted) apply(event.payload);
    })
      .then((stop) => {
        if (mounted) unlisten = stop;
        else stop();
      })
      .catch(() => {
        // Native visibility events are unavailable outside Tauri.
      });

    window.addEventListener("focus", syncWindowState);
    return () => {
      mounted = false;
      unlisten?.();
      window.removeEventListener("focus", syncWindowState);
      root.classList.remove("is-window-suspended");
    };
  }, []);
}
