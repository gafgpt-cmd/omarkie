import { useEffect, useState, type RefObject } from "react";

function moveTo(element: HTMLMediaElement, seconds: number) {
  element.currentTime = Math.max(0, Math.min(element.duration || seconds, seconds));
  return element.currentTime;
}

// Resolves false when the browser refused to start playback (no user gesture, bad file).
async function flip(element: HTMLMediaElement | null) {
  if (!element) return false;
  if (!element.paused) { element.pause(); return true; }
  return element.play().then(() => true, () => false);
}

// OM-163: one player clock for every face of it (Timeline card, Fold lecture bar): time, playing,
// duration, play/pause and seek over one media element.
export function useMediaClock(media: RefObject<HTMLMediaElement | null>, source?: string) {
  const [time, setTime] = useState(0), [playing, setPlaying] = useState(false), [duration, setDuration] = useState(0);
  const [failedOn, setFailedOn] = useState<string>();
  useEffect(() => {
    const element = media.current;
    if (!element) return;
    const loaded = () => { if (Number.isFinite(element.duration) && element.duration > 0) setDuration(element.duration); };
    const tick = () => setTime(element.currentTime);
    const state = () => setPlaying(!element.paused);
    const fail = () => setFailedOn(source ?? "");
    const events = [["loadedmetadata", loaded], ["durationchange", loaded], ["timeupdate", tick], ["seeked", tick],
      ["play", state], ["pause", state], ["ended", state], ["error", fail]] as const;
    for (const [name, listener] of events) element.addEventListener(name, listener);
    if (element.readyState >= 1) queueMicrotask(loaded);
    return () => { for (const [name, listener] of events) element.removeEventListener(name, listener); };
  }, [media, source]);
  const seek = (seconds: number) => { if (media.current) setTime(moveTo(media.current, seconds)); };
  const toggle = () => flip(media.current);
  return { time, playing, duration, failed: failedOn !== undefined && failedOn === (source ?? ""), seek, toggle };
}
