// Timeline glass: media time is stored in source seconds and never rewritten.
// Pins, transcript cues and the player all speak source time.
import type { GlassAnchor } from "./anchor-map";
import type { GlassMagnet } from "./glass-model";
import { anchorFrom } from "./glass-state.ts";
import { transcriptStamp } from "../../shared/voice.mjs";
import { youtubeId } from "../../shared/youtube.mjs";

export interface TranscriptCue { start: number; end: number; text: string }

export interface TimelineMark {
  id: string;
  kind: "timeline";
  src: string;
  title: string;
  // OM-165: "youtube" plays in a privacy-enhanced embed, only while remote media is on.
  media: "audio" | "video" | "youtube";
  duration: number;
  transcript: TranscriptCue[];
  // OM-163: lecture "## mm:ss" sections found beside the media, offered as pins.
  sections: { t: number; label: string }[];
  anchor?: GlassAnchor;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface TimestampMark {
  id: string;
  kind: "timestamp";
  timeline: string;
  t: number;
  label: string;
  // OM-163: the passage this moment belongs to; playback lights it, a click on it seeks.
  anchor?: GlassAnchor;
}

export const timelineDefaults = { w: 360, h: 300, duration: 0, maxTranscript: 2_000 } as const;

const clock = /^(?:(\d{1,2}):)?(\d{1,3}):([0-5]\d)(?:\.(\d{1,3}))?$/u;

// "mm:ss", "h:mm:ss" and a decimal fraction; never locale-dependent.
export function parseTime(text: string): number | null {
  const match = clock.exec(text.trim());
  if (!match) return null;
  const hours = Number(match[1] ?? 0), minutes = Number(match[2]), seconds = Number(match[3]), fraction = Number(`0.${match[4] ?? 0}`);
  return hours * 3600 + minutes * 60 + seconds + fraction;
}

export function formatTime(seconds: number, withHours = false): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  // Whole tenths from rounded milliseconds: 8.2 - 8 is 0.1999… in floating point and printed ".1".
  const tenths = Math.floor(Math.round(safe * 1000) / 100);
  const whole = Math.floor(tenths / 10), rest = tenths % 10;
  const h = Math.floor(whole / 3600), m = Math.floor((whole % 3600) / 60), s = whole % 60;
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${withHours || h > 0 ? `${h}:` : ""}${pad(m)}:${pad(s)}${rest ? `.${rest}` : ""}`;
}

function number(value: unknown, fallback = 0) {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function transcriptOf(value: unknown): TranscriptCue[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap(item => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return [];
    if (!("start" in item) || !("text" in item)) return [];
    const start = number(item.start, Number.NaN), text = typeof item.text === "string" ? item.text.trim().slice(0, 4_000) : "";
    if (!Number.isFinite(start) || start < 0 || !text) return [];
    const end = Math.max(start + 0.05, "end" in item ? number(item.end, start + 0.05) : start + 0.05);
    return [{ start, end, text }];
  }).sort((left, right) => left.start - right.start).slice(0, timelineDefaults.maxTranscript);
}

function sectionsOf(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value.flatMap(item => {
    const t = item && typeof item === "object" ? number(item.t, Number.NaN) : Number.NaN;
    return Number.isFinite(t) && t >= 0 ? [{ t, label: typeof item.label === "string" ? item.label.trim().slice(0, 120) : "" }] : [];
  }).slice(0, 400);
}

const noteAsset = /^omarkie-asset:\/\/local\/[^/]*\/(.+)$/u;

export function portableSrc(src: string): string {
  const match = noteAsset.exec(src);
  if (!match) return src;
  try { return decodeURIComponent(match[1]); } catch { return src; }
}

export function playableSrc(src: string, documentId?: string): string {
  const file = portableSrc(src);
  if (!documentId || /^[a-z][a-z0-9+.-]+:/iu.test(file)) return src;
  return `omarkie-asset://local/${encodeURIComponent(documentId)}/${encodeURIComponent(file)}`;
}

export function timelineFromMagnet(magnet: GlassMagnet, documentId?: string): TimelineMark | undefined {
  const fields = magnet.fields ?? {};
  if ((fields.kind ?? magnet.kind) !== "timeline") return;
  const src = playableSrc(typeof fields.src === "string" ? fields.src.trim().slice(0, 64_000) : "", documentId);
  if (!src) return;
  const media = youtubeId(src) ? "youtube" : fields.media === "video" || /\.(?:mp4|webm|mov)$/iu.test(src) ? "video" : "audio";
  return {
    id: magnet.id,
    kind: "timeline",
    src,
    title: typeof fields.title === "string" && fields.title.trim() ? fields.title.trim().slice(0, 120) : "Lecture",
    media,
    duration: Math.max(0, number(fields.duration)),
    transcript: transcriptOf(fields.transcript),
    sections: sectionsOf(fields.sections),
    anchor: anchorFrom(fields.anchor),
    x: number(fields.x), y: number(fields.y),
    w: Math.max(240, number(fields.w, timelineDefaults.w)),
    h: Math.max(160, number(fields.h, timelineDefaults.h)),
  };
}

export function timestampFromMagnet(magnet: GlassMagnet): TimestampMark | undefined {
  const fields = magnet.fields ?? {};
  if ((fields.kind ?? magnet.kind) !== "timestamp") return;
  const timeline = typeof fields.timeline === "string" ? fields.timeline : "";
  const t = number(fields.t, Number.NaN);
  const anchor = anchorFrom(fields.anchor);
  if (!timeline || !Number.isFinite(t) || t < 0) return;
  return {
    id: magnet.id,
    kind: "timestamp",
    timeline,
    t,
    label: typeof fields.label === "string" ? fields.label.trim().slice(0, 500) : "",
    ...(anchor && { anchor }),
  };
}

export function pinPercent(source: number, duration: number): number {
  if (!(duration > 0)) return 0;
  return Math.max(0, Math.min(1, source / duration));
}

// Transcript line: "[00:12] text", "1:02:03.5 text" or "00:12 - text". One grammar with Fold's lecture cards.
export function transcriptLine(text: string): TranscriptCue | null {
  const stamp = transcriptStamp(text);
  const rest = stamp ? text.slice(stamp.length).trimEnd() : "";
  if (!stamp || /[\n\r\u2028\u2029]/u.test(rest)) return null;
  return { start: stamp.seconds, end: stamp.seconds + 0.05, text: rest.slice(0, 4_000) };
}
