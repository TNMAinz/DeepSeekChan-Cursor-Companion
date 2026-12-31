import { useEffect, useState, type PointerEvent as ReactPointerEvent } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { UnlistenFn } from "@tauri-apps/api/event";

function ignoreRejected(promise: Promise<unknown>): void {
  void promise.catch(() => {
    // Window controls are native-only; a browser preview simply ignores them.
  });
}

type ResizeDirection = "North" | "NorthWest" | "West" | "SouthWest" | "South" | "SouthEast" | "East";

const RESIZE_HANDLES: { direction: ResizeDirection; className: string }[] = [
  { direction: "North", className: "window-resize-n" },
  { direction: "NorthWest", className: "window-resize-nw" },
  { direction: "West", className: "window-resize-w" },
  { direction: "SouthWest", className: "window-resize-sw" },
  { direction: "South", className: "window-resize-s" },
  { direction: "SouthEast", className: "window-resize-se" },
  { direction: "East", className: "window-resize-e" },
];

/** The native rounded window region has no OS resize border left, so invisible
 * edge strips hand edge drags to Tauri's native resize loop instead. */
function ResizeHandles() {
  const startResize = (direction: ResizeDirection) => (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    ignoreRejected(getCurrentWindow().startResizeDragging(direction));
  };
  return (
    <div className="window-resize-handles" aria-hidden="true">
      {RESIZE_HANDLES.map((handle) => (
        <div
          key={handle.direction}
          className={`window-resize-handle ${handle.className}`}
          data-resize={handle.direction}
          onPointerDown={startResize(handle.direction)}
        />
      ))}
    </div>
  );
}

export function TitleBar() {
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    let disposed = false;
    let unlisten: UnlistenFn | undefined;
    const window = getCurrentWindow();

    const syncMaximized = async () => {
      try {
        const next = await window.isMaximized();
        if (!disposed) setMaximized(next);
      } catch {
        // Not running inside the Tauri shell.
      }
    };

    void syncMaximized();
    window
      .onResized(() => {
        void syncMaximized();
      })
      .then((stop) => {
        if (disposed) stop();
        else unlisten = stop;
      })
      .catch(() => {
        // Resize events are unavailable outside the desktop shell.
      });

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    document.documentElement.dataset.maximized = maximized ? "true" : "false";
    return () => {
      delete document.documentElement.dataset.maximized;
    };
  }, [maximized]);

  const handleMinimize = () => {
    ignoreRejected(getCurrentWindow().minimize());
  };

  const handleToggleMaximize = async () => {
    const appWindow = getCurrentWindow();
    // Toggle the icon immediately and let the resize event confirm the native
    // state; querying isMaximized() right after toggleMaximize() can still
    // return the pre-toggle value and overwrite the resize sync.
    setMaximized((current) => !current);
    try {
      await appWindow.toggleMaximize();
    } catch {
      // Not running inside the Tauri shell; revert the optimistic toggle.
      setMaximized(maximized);
    }
  };

  const handleClose = () => {
    ignoreRejected(getCurrentWindow().close());
  };

  return (
    <>
    <header className="titlebar" data-tauri-drag-region="deep" aria-label="Window title bar">
      <div className="titlebar-brand">
        <img src="./app-icon.png" alt="" className="titlebar-icon" draggable={false} />
        <span className="titlebar-name">DeepSeekChan Cursor</span>
        <span className="titlebar-divider" aria-hidden="true" />
        <span className="titlebar-context">Settings</span>
      </div>
      <div className="titlebar-drag-space" />
      <div className="titlebar-controls">
        <button
          type="button"
          id="titlebar-minimize"
          className="titlebar-button"
          aria-label="Minimize window"
          title="Minimize"
          onClick={handleMinimize}
        >
          <svg viewBox="0 0 12 12" aria-hidden="true">
            <path d="M2 6.5h8" fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" />
          </svg>
        </button>
        <button
          type="button"
          id="titlebar-maximize"
          className="titlebar-button"
          aria-label={maximized ? "Restore window" : "Maximize window"}
          title={maximized ? "Restore" : "Maximize"}
          data-maximized={maximized ? "true" : "false"}
          onClick={() => void handleToggleMaximize()}
        >
          {maximized ? (
            <svg viewBox="0 0 12 12" aria-hidden="true">
              <rect x="2" y="3.3" width="6.7" height="6.7" rx="0.8" fill="none" stroke="currentColor" strokeWidth="1.05" />
              <path d="M4.2 3.2V2.7a.8.8 0 0 1 .8-.8h4.6a.8.8 0 0 1 .8.8v4.6a.8.8 0 0 1-.8.8h-.5" fill="none" stroke="currentColor" strokeWidth="1.05" />
            </svg>
          ) : (
            <svg viewBox="0 0 12 12" aria-hidden="true">
              <rect x="2.2" y="2.2" width="7.6" height="7.6" rx="0.9" fill="none" stroke="currentColor" strokeWidth="1.05" />
            </svg>
          )}
        </button>
        <button
          type="button"
          id="titlebar-close"
          className="titlebar-button titlebar-close"
          aria-label="Close window"
          title="Close"
          onClick={handleClose}
        >
          <svg viewBox="0 0 12 12" aria-hidden="true">
            <path d="M2.6 2.6l6.8 6.8M9.4 2.6L2.6 9.4" fill="none" stroke="currentColor" strokeWidth="1.15" strokeLinecap="round" />
          </svg>
        </button>
      </div>
    </header>
    <ResizeHandles />
    </>
  );
}
