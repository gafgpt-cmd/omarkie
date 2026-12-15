// OM-162: attach a picked audio or video file, read cues already beside it, transcribe it.
import type { TranscriptCue } from "../glass/timeline-model";

export interface MediaCues { transcript: TranscriptCue[]; sections: { t: number; label: string }[]; from: "captions" | "lecture" | null }
export interface AttachedMedia extends MediaCues { src: string; title: string; media: "audio" | "video" }
export interface MediaTranscript { ok: boolean; code?: string; cues: TranscriptCue[]; message?: string }

async function call<T>(request: Record<string, unknown>): Promise<T> {
  const reply = await window.desktop?.voice?.(request);
  if (!reply?.ok) throw new Error(reply?.error ?? "Audio and video need the desktop app.");
  return reply.value as T;
}

export const attachMedia = () => call<AttachedMedia | null>({ action: "attach" });

export async function mediaCues(src: string): Promise<MediaCues | null> {
  const value = await call<MediaCues & { ok: boolean }>({ action: "companions", src }).catch(() => null);
  return value?.ok ? value : null;
}

export const transcribeMedia = (src: string, id: string, language: string) => call<MediaTranscript>({ action: "transcribe-media", src, id, language });
