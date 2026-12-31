import { useCallback, useEffect, useRef, useState } from "react";
import { CharacterPreview, type PreviewState } from "../character/preview";
import { GALLERY_REACTIONS, type GalleryReaction } from "../character/reactions";
import { Card, Chip } from "./controls";
import { PlayIcon, SparkIcon } from "./icons";
import { usePreviewActive } from "./usePreviewActive";

/**
 * On-demand reaction previews: every interactive slap, swipe, catch, grab and
 * dizzy spell can be played on a live 3D stage right from the Behavior tab.
 */
export function ReactionGallery({ showPreview = true }: { showPreview?: boolean }) {
  if (!showPreview) {
    return (
      <Card
        eyebrow="Try them live"
        title="Reactions gallery"
        icon={<SparkIcon width={18} height={18} />}
        className="gallery-card"
      >
        <div className="preview-hidden-hint">
          <SparkIcon width={16} height={16} />
          <span>
            Reactions gallery is hidden. Turn on “Show character preview” in General to preview each reaction here.
          </span>
        </div>
      </Card>
    );
  }
  return <ReactionGalleryStage />;
}

function ReactionGalleryStage() {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const previewRef = useRef<CharacterPreview | null>(null);
  const timerRef = useRef<number | null>(null);
  const [loadState, setLoadState] = useState<PreviewState>("loading");
  const [errorMessage, setErrorMessage] = useState<string>("");
  const [active, setActive] = useState<GalleryReaction | null>(null);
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
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      preview.dispose();
    };
  }, []);

  useEffect(() => {
    previewRef.current?.setActive(previewActive);
  }, [previewActive]);

  const play = useCallback((id: GalleryReaction) => {
    const spec = GALLERY_REACTIONS.find((item) => item.id === id);
    if (!spec) return;
    previewRef.current?.playReaction(id);
    setActive(id);
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      setActive(null);
    }, spec.durationMs);
  }, []);

  const selected = active ? GALLERY_REACTIONS.find((item) => item.id === active) : null;
  const ready = loadState === "ready";

  return (
    <Card
      eyebrow="Try them live"
      title="Reactions gallery"
      icon={<SparkIcon width={18} height={18} />}
      className="gallery-card"
    >
      <div className="gallery-layout">
        <div className="gallery-stage" data-gallery-active={active ?? ""}>
          <div className="preview-aurora preview-aurora-a" aria-hidden="true" />
          <div className="preview-grid" aria-hidden="true" />
          <div ref={hostRef} className="gallery-host" />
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
            <span>Reactions preview</span>
          </div>
        </div>
        <div className="gallery-controls">
          <div className="gallery-actions" role="group" aria-label="Preview a reaction">
            {GALLERY_REACTIONS.map((item) => {
              const isActive = active === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`gallery-btn ${isActive ? "is-active" : ""}`}
                  data-reaction={item.id}
                  aria-pressed={isActive}
                  title={item.hint}
                  disabled={!ready}
                  onClick={() => play(item.id)}
                >
                  <PlayIcon width={13} height={13} />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
          <p className="gallery-hint" aria-live="polite">
            {selected ? selected.hint : "Choose a reaction above to watch it play on demand."}
          </p>
          {selected && <Chip tone="accent">Playing · {selected.label}</Chip>}
        </div>
      </div>
    </Card>
  );
}
