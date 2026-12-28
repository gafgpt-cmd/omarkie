import { useEffect, useRef, useState } from "react";
import { RotateCcw, RotateCw, X } from "lucide-react";
import { t } from "../i18n";
import { useRightPanel } from "./right-panel";
import "./media-panel.css";

const SPEEDS = [1, 1.25, 1.5, 2] as const;

interface MediaPanelProps {
  docId: string;
  url: string;
  name: string;
  kind: "video" | "audio";
  startSeconds: number;
  requestSeq: number;
  close(): void;
}

export default function MediaPanel({ docId, url, name, kind, startSeconds, requestSeq, close }: MediaPanelProps) {
  const side = useRightPanel("media");
  const mediaRef = useRef<HTMLVideoElement | HTMLAudioElement | null>(null);
  const [speed, setSpeed] = useState<number>(1);
  const [failed, setFailed] = useState(false);

  const src = `omarkie-asset://vault-media/${encodeURIComponent(docId)}/${encodeURIComponent(url)}`;

  useEffect(() => {
    const el = mediaRef.current;
    if (!el) return;
    el.playbackRate = speed;
  }, [speed]);

  useEffect(() => {
    const el = mediaRef.current;
    if (!el || startSeconds <= 0) return;
    if (el.readyState >= 1) el.currentTime = startSeconds;
  }, [startSeconds, requestSeq]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [close]);

  const seekBy = (delta: number) => {
    const el = mediaRef.current;
    if (!el) return;
    const duration = Number.isFinite(el.duration) ? el.duration : Infinity;
    el.currentTime = Math.min(duration, Math.max(0, el.currentTime + delta));
  };

  return (
    <aside className="payload-panel media-panel" data-media-panel aria-label={t("Media player")} {...side.attributes}>
      {side.edge}
      <header className="media-panel-header">
        <h2 title={name}>{name}</h2>
        <span className="right-panel-actions">
          {side.toggle}
          <button type="button" className="icon-button" aria-label={t("Close media player")} title={t("Close media player")} onClick={close}>
            <X size={15} aria-hidden="true" />
          </button>
        </span>
      </header>
      <div className="media-panel-toolbar">
        <div className="media-panel-group">
          <button type="button" className="icon-button" aria-label={t("Back 10 seconds")} title={t("Back 10 seconds")} onClick={() => seekBy(-10)}>
            <RotateCcw size={14} aria-hidden="true" />
          </button>
          <button type="button" className="icon-button" aria-label={t("Forward 10 seconds")} title={t("Forward 10 seconds")} onClick={() => seekBy(10)}>
            <RotateCw size={14} aria-hidden="true" />
          </button>
        </div>
        <div className="media-panel-group" role="group" aria-label={t("Playback speed")}>
          {SPEEDS.map(rate => (
            <button
              key={rate}
              type="button"
              className={`media-speed-btn${speed === rate ? " is-active" : ""}`}
              aria-pressed={speed === rate}
              onClick={() => setSpeed(rate)}
            >
              {rate}x
            </button>
          ))}
        </div>
      </div>
      <div className="media-panel-stage">
        {failed ? (
          <p className="media-panel-error" role="alert">{t("Media file could not be loaded.")}</p>
        ) : kind === "video" ? (
          <video
            ref={node => { mediaRef.current = node; }}
            className="media-panel-video"
            src={src}
            controls
            playsInline
            onLoadedMetadata={event => {
              event.currentTarget.playbackRate = speed;
              if (startSeconds > 0) event.currentTarget.currentTime = startSeconds;
            }}
            onError={() => setFailed(true)}
          />
        ) : (
          <audio
            ref={node => { mediaRef.current = node; }}
            className="media-panel-audio"
            src={src}
            controls
            onLoadedMetadata={event => {
              event.currentTarget.playbackRate = speed;
              if (startSeconds > 0) event.currentTarget.currentTime = startSeconds;
            }}
            onError={() => setFailed(true)}
          />
        )}
      </div>
    </aside>
  );
}
