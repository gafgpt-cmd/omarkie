// G17 time scrub: the journal is append-only and every record carries an HLC whose `t`
// is the wall clock at the write. Scrubbing is a read: pick every record whose clock is at
// or before the chosen time, replay, and show that state. Nothing is ever rewritten.
import { hlcKey, magnetView, parseClock, replayJournalText, visibleMagnets } from "./glass-core.mjs";

const finite = value => typeof value === "number" && Number.isFinite(value);

export function parseScrubTime(value) {
  if (typeof value === "number" && finite(value)) return Math.round(value);
  if (typeof value !== "string" || !value.trim()) return null;
  const text = value.trim();
  if (/^\d+$/.test(text)) {
    const number = Number(text);
    if (!Number.isFinite(number)) return null;
    // Epoch seconds are ten digits; epoch milliseconds are thirteen.
    return Math.round(number < 1e11 ? number * 1000 : number);
  }
  const stamp = Date.parse(text);
  return Number.isFinite(stamp) ? stamp : null;
}

export function linesOf(source) {
  if (Array.isArray(source)) return source;
  return String(source ?? "").split("\n").map(line => line.replace(/\r$/, ""));
}

// Every state-changing record in clock order: one point per distinct wall-clock millisecond,
// which is what the scrub slider steps through.
export function journalTimeline(source) {
  const lines = linesOf(source);
  const seen = new Set(), points = new Map();
  let from = null, to = null, events = 0, invalid = 0;
  for (const line of lines) {
    if (!line.trim()) continue;
    if (seen.has(line)) continue;
    seen.add(line);
    let record;
    try { record = JSON.parse(line); } catch { invalid += 1; continue; }
    if (!record || typeof record !== "object" || Array.isArray(record)) { invalid += 1; continue; }
    if (!["set", "del", "delete", "restore"].includes(record.op)) continue;
    const clock = parseClock(record.hlc);
    if (!clock) { invalid += 1; continue; }
    const at = clock.t, entry = points.get(at) ?? { at, events: 0, kinds: [] };
    entry.events += 1;
    if (typeof record.field === "string" && record.field === "kind" && typeof record.value === "string" &&
        !entry.kinds.includes(record.value) && entry.kinds.length < 12) entry.kinds.push(record.value);
    points.set(at, entry);
    events += 1;
    if (from === null || at < from) from = at;
    if (to === null || at > to) to = at;
  }
  const ordered = [...points.values()].sort((left, right) => left.at - right.at);
  return { points: ordered, from, to, events, invalid, count: ordered.length };
}

// The glass as it stood at `at`: records after the chosen clock never happened.
export function magnetsAt(source, at) {
  const lines = linesOf(source);
  const kept = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    let record;
    try { record = JSON.parse(line); } catch { continue; }
    if (!record || typeof record !== "object") continue;
    const clock = parseClock(record.hlc);
    if (!clock || clock.t > at) continue;
    kept.push(line);
  }
  const replay = replayJournalText(kept.length ? `${kept.join("\n")}\n` : "");
  return { magnets: visibleMagnets(replay.magnets), at, lines: kept.length, invalid: replay.invalid };
}

// Prepare short histories once, from the same journal read as the slider stops.
// Do not multiply a long journal or a large image/ink payload across snapshots.
export function scrubPreviews(lines, points) {
  if (!points.length || points.length > 64) return undefined;
  const limit = Math.floor(1_048_576 / points.length);
  let size = 0;
  for (const line of lines) {
    size += line.length + 1;
    if (size > limit) return undefined;
  }
  return points.map(point => magnetsAt(lines, point.at).magnets);
}

// Past the preview cap a bounded journal goes to the reader once and replays there, one step at a time:
// a long history still steps without a journal read per step.
export function scrubJournal(lines) {
  let size = 0;
  for (const line of lines) {
    size += line.length + 1;
    if (size > 1_048_576) return undefined;
  }
  return [...lines];
}

// Every magnet that ever stood on the glass, with the spans it stood: [from, to] wall-clock ms,
// `to` null while it still stands. A first write opens a span, a delete closes it, a restore reopens it.
// Fields are the magnet as it stands now (or stood last), so the reader sees it where it sits today.
export function magnetLives(source) {
  const lines = linesOf(source), seen = new Set(), events = [];
  for (const line of lines) {
    if (!line.trim() || seen.has(line)) continue;
    seen.add(line);
    let record;
    try { record = JSON.parse(line); } catch { continue; }
    if (!record || typeof record !== "object" || typeof record.magnetId !== "string" || !record.magnetId) continue;
    if (!["set", "del", "delete", "restore"].includes(record.op)) continue;
    const key = hlcKey(record.hlc, typeof record.device === "string" ? record.device : "");
    if (key) events.push({ key, at: parseClock(record.hlc).t, id: record.magnetId, op: record.op });
  }
  events.sort((left, right) => left.key < right.key ? -1 : left.key > right.key ? 1 : 0);
  const state = new Map();
  for (const { at, id, op } of events) {
    let entry = state.get(id);
    if (!entry) state.set(id, entry = { written: false, deleted: false, lives: [] });
    const last = entry.lives.at(-1), standing = !!last && last[1] === null;
    if (op === "delete") {
      entry.deleted = true;
      if (standing) { if (last[0] === at) entry.lives.pop(); else last[1] = at; }
      continue;
    }
    if (op === "restore") entry.deleted = false; else entry.written = true;
    if (!standing && entry.written && !entry.deleted) entry.lives.push([at, null]);
  }
  const { magnets } = replayJournalText(lines.length ? `${lines.join("\n")}\n` : "");
  const result = [];
  for (const [id, entry] of state) {
    const magnet = magnets.get(id);
    if (!entry.lives.length || !magnet) continue;
    const view = magnetView(magnet);
    if (view.kind !== null) result.push({ ...view, lives: entry.lives });
  }
  return result;
}
