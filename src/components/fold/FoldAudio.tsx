import { type RefObject } from "react";
import { clockLabel } from "../../../shared/voice.mjs";
import { t } from "../../i18n";
import { useMediaClock } from "../../voice/use-media-clock";

// Lecture player in the level bar (design §9.5): the compact face of the shared player clock.
export function FoldAudio({ audio }: { audio: RefObject<HTMLAudioElement | null> }) {
  const { time, playing, toggle } = useMediaClock(audio), second = Math.floor(time);
  const label = playing ? t("Pause lecture") : t("Play lecture");
  return <button type="button" className="fold-stop fold-play" aria-label={`${label}, ${clockLabel(second * 1000)}`} title={`${label} · Enter`}
    data-playing={playing || undefined} onClick={() => void toggle()}>
    <span aria-hidden="true">{playing ? "❚❚" : "▶"}</span><small>{clockLabel(second * 1000)}</small>
  </button>;
}
