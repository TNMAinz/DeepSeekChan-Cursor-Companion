import { useEffect, useRef, useState } from "react";
import { CharacterPreview, type PreviewMode, type PreviewState } from "../character/preview";
import { Segmented } from "./controls";
import { SparkIcon } from "./icons";
import { usePreviewActive } from "./usePreviewActive";

export function PreviewPanel() {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const previewRef = useRef<CharacterPreview | null>(null);
  const [loadState, setLoadState] = useState<PreviewState>("loading");
  const [errorMessage, setErrorMessage] = useState<string>("");
  const [mode, setMode] = useState<PreviewMode>("idle");
  const previewActive = usePreviewActive(hostRef);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const preview = new CharacterPreview(host, "idle", (state, message) => {
      setLoadState(state);
      setErrorMessage(message ?? "");
    });
    previewRef.current = preview;
    void preview.init();
    return () => {
      previewRef.current = null;
      preview.dispose();
    };
  }, []);

  useEffect(() => {
    previewRef.current?.setMode(mode);
  }, [mode]);

  useEffect(() => {
    previewRef.current?.setActive(previewActive);
  }, [previewActive]);

  return (
    <div className="preview-shell" data-preview-active={previewActive ? "true" : "false"}>
      <div className="preview-stage">
        <div className="preview-aurora preview-aurora-a" aria-hidden="true" />
        <div className="preview-aurora preview-aurora-b" aria-hidden="true" />
        <div className="preview-grid" aria-hidden="true" />
        <div ref={hostRef} className="preview-host" />
        {loadState === "loading" && (
          <div className="preview-overlay" role="status">
            <span className="spinner" aria-hidden="true" />
            <span>Waking DeepSeek-chan…</span>
          </div>
        )}
        {loadState === "error" && (
          <div className="preview-overlay preview-overlay-error" role="alert">
            <span>Preview unavailable</span>
            <small>{errorMessage}</small>
          </div>
        )}
        <div className="preview-badge">
          <SparkIcon width={14} height={14} />
          <span>Live 3D preview</span>
        </div>
      </div>
      <div className="preview-footer">
        <div className="preview-caption">
          <strong>DeepSeek-chan</strong>
        </div>
        <Segmented<PreviewMode>
          ariaLabel="Preview animation"
          value={mode}
          onChange={setMode}
          options={[
            { value: "idle", label: "Idle" },
            { value: "walk", label: "Walk" },
            { value: "run", label: "Run" },
          ]}
        />
      </div>
    </div>
  );
}
