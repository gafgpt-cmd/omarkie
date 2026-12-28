// Pure parser for relative local video/audio links (e.g. `videos/lecture.mp4#t=90`, `audio/clip.m4a#t=1m30s`).

const SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i;
const VIDEO_RE = /\.(?:mp4|webm|m4v|mov)$/i;
const AUDIO_RE = /\.(?:mp3|wav|m4a|ogg)$/i;

export function parseMediaTimestamp(fragment) {
  if (typeof fragment !== "string" || !fragment) return 0;
  let decoded = fragment;
  try { decoded = decodeURIComponent(fragment); } catch { /* keep raw */ }
  const match = /(?:^|&)t=([^&]+)/i.exec(decoded);
  if (!match) return 0;
  const raw = match[1].trim();
  if (/^\d+(?:\.\d+)?$/.test(raw)) return Math.max(0, Math.floor(Number(raw)));
  const hms = /^(?:(\d+):)?(\d{1,2}):(\d{1,2})$/.exec(raw);
  if (hms) {
    const h = Number(hms[1] ?? 0), m = Number(hms[2]), s = Number(hms[3]);
    return Math.max(0, h * 3600 + m * 60 + s);
  }
  const units = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/i.exec(raw);
  if (units && (units[1] || units[2] || units[3])) {
    return Math.max(0, Number(units[1] ?? 0) * 3600 + Number(units[2] ?? 0) * 60 + Number(units[3] ?? 0));
  }
  return 0;
}

export function parseMediaLink(rawUrl) {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.includes("\0") || SCHEME_RE.test(trimmed) || trimmed.startsWith("//")) return null;
  const hashAt = trimmed.indexOf("#");
  const withoutHash = hashAt >= 0 ? trimmed.slice(0, hashAt) : trimmed;
  const fragment = hashAt >= 0 ? trimmed.slice(hashAt + 1) : "";
  const queryAt = withoutHash.indexOf("?");
  const rawPath = queryAt >= 0 ? withoutHash.slice(0, queryAt) : withoutHash;
  if (!rawPath) return null;

  let decoded;
  try { decoded = decodeURIComponent(rawPath); } catch { return null; }
  if (!decoded || decoded.startsWith("/") || decoded.includes("\\") || decoded.includes(":") || decoded.includes("\0")) return null;

  const kind = VIDEO_RE.test(decoded) ? "video" : AUDIO_RE.test(decoded) ? "audio" : null;
  if (!kind) return null;
  return { path: decoded, kind, startSeconds: parseMediaTimestamp(fragment) };
}
