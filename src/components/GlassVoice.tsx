import { t } from "../i18n";
import { useEffect, useRef, useState } from "react";
import { Pause, Play, Trash2 } from "lucide-react";
import type { VoiceMemo } from "../glass/voice-model";
import { timestampLabel } from "../../shared/voice.mjs";
import type { DesktopReply } from "../types";

// G21: the memo magnet is the audio plus its transcript; the audio bytes stay in the vault.
async function audioUrl(note: string, magnet: string, vault?: string | null) {
  const reply = await window.desktop?.glass?.<DesktopReply<{ base64?: string; mime?: string } | null>>({ note, ...(vault ? { vault } : {}), magnet, action: "asset", which: "audio" });
  if (!reply?.ok) throw new Error(reply?.error ?? t("The recording could not be opened."));
  const { base64, mime } = reply.value ?? {};
  if (typeof base64 !== "string" || !base64) throw new Error(t("The recording is missing."));
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return URL.createObjectURL(new Blob([bytes], { type: typeof mime === "string" ? mime : "audio/webm" }));
}

interface Place { x: number; y: number; width: number; height: number }

export default function GlassVoice({ memo, place, note, vault, selected, onSelect, onDelete }: {
  memo: VoiceMemo; place: Place; note: string; vault?: string | null; selected: boolean;
  onSelect(): void; onDelete(): void;
}) {
  const [playing, setPlaying] = useState(false), [position, setPosition] = useState(0), [error, setError] = useState("");
  const audio = useRef<HTMLAudioElement | undefined>(undefined), url = useRef("");
  const opening = useRef(false), shown = useRef(false);

  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
      audio.current?.pause();
      if (url.current) URL.revokeObjectURL(url.current);
      url.current = "";
    };
  }, []);

  async function toggle() {
    // One load at a time: a second press while the recording loads would start a second, unstoppable player.
    if (opening.current) return;
    setError("");
    try {
      if (!audio.current || !url.current) {
        opening.current = true;
        let opened: string;
        try { opened = await audioUrl(note, memo.id, vault); } finally { opening.current = false; }
        if (!shown.current) { URL.revokeObjectURL(opened); return; }
        url.current = opened;
        const element = new Audio(url.current);
        element.addEventListener("timeupdate", () => setPosition(element.currentTime * 1000));
        element.addEventListener("ended", () => { setPlaying(false); setPosition(0); });
        element.addEventListener("error", () => { setPlaying(false); setError(t("The recording could not be played.")); });
        audio.current = element;
      }
      if (audio.current.paused) { await audio.current.play(); setPlaying(true); }
      else { audio.current.pause(); setPlaying(false); }
    } catch (failure) { setPlaying(false); setError((failure as Error).message); }
  }

  const duration = memo.duration || memo.segments.at(-1)?.endMs || 0;
  return <div className="glass-voice" data-glass-magnet={memo.id} data-glass-layer="media" data-voice-memo={memo.id}
    data-selected={selected || undefined} data-voice-playing={playing || undefined} role="group" aria-label={t("Voice memo")}
    style={{ left: `${place.x}px`, top: `${place.y}px`, width: `${place.width}px` }}
    onPointerDown={event => { event.stopPropagation(); onSelect(); }}>
    <button type="button" className="glass-voice-play" data-voice-play aria-label={t(playing ? "Pause voice memo" : "Play voice memo")}
      title={t(playing ? "Pause" : "Play")} onClick={() => void toggle()}>
      {playing ? <Pause size={14} /> : <Play size={14} />}
    </button>
    <div className="glass-voice-body">
      <div className="glass-voice-meta">
        <span>{t("Voice memo")}</span>
        <time data-voice-clock>{timestampLabel(playing ? position : duration)}</time>
        {memo.lang !== "auto" && <small data-voice-lang>{memo.lang}</small>}
      </div>
      <p className="glass-voice-text" data-voice-text title={memo.text}>{memo.text || t("No transcript")}</p>
      {error && <p className="glass-voice-error" role="alert">{error}</p>}
    </div>
    <button type="button" className="glass-voice-delete" data-voice-delete aria-label={t("Delete voice memo")} title={t("Delete")}
      onClick={onDelete}><Trash2 size={13} /></button>
  </div>;
}
