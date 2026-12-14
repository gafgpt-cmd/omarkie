// OM-165: WebVTT and SubRip cue files (beside a media file, or fetched by yt-dlp) read into
// transcript cues in source seconds. Pure; shared by Electron and its tests.

export const captionDefaults = { bytes: 4 * 1024 * 1024, cues: 2_000, text: 4_000 };

const timing = /^\s*((?:\d+:)?\d{1,2}:\d{2}[.,]\d{1,3})\s*-->\s*((?:\d+:)?\d{1,2}:\d{2}[.,]\d{1,3})/u;
const entities = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " ", "#39": "'" };

function seconds(stamp) {
  return stamp.replace(",", ".").split(":").map(Number).reduce((total, part) => total * 60 + part, 0);
}

function plain(line) {
  return line.replace(/<[^>]*>/gu, "").replace(/&(amp|lt|gt|quot|apos|nbsp|#39);/gu, (_, name) => entities[name]).replace(/\s+/gu, " ").trim();
}

export function parseCaptions(text, limit = captionDefaults.cues) {
  if (typeof text !== "string") return [];
  const cues = [];
  let previous = [];
  for (const block of text.replace(/^\uFEFF/u, "").replace(/\r\n?/gu, "\n").split(/\n{2,}/u)) {
    const lines = block.split("\n"), at = lines.findIndex(line => timing.test(line));
    if (at < 0) continue;
    const [, from, to] = timing.exec(lines[at]);
    const body = lines.slice(at + 1).map(plain).filter(Boolean);
    // Rolling auto-captions repeat the line before the new one; keep each spoken line once.
    const fresh = body.filter(line => !previous.includes(line));
    previous = body;
    if (!fresh.length) continue;
    const start = seconds(from);
    cues.push({ start, end: Math.max(start + 0.05, seconds(to)), text: fresh.join(" ").slice(0, captionDefaults.text) });
    if (cues.length >= limit) break;
  }
  return cues.sort((left, right) => left.start - right.start);
}
