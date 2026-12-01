// Shrinking the page is Fold: a range collapse hides the passages between two picked ones, a squeeze mode keeps
// only marked passages or search hits. Every hidden run becomes one seam; opening a seam or a hit's neighbours
// brings those passages back. Unit indices are ladder.byUnit order.
export type SqueezeMode = "all" | "marks" | "hits";
export type Run = readonly [from: number, to: number];

export interface Squeeze {
  mode: SqueezeMode;
  // Ranges folded between two picked passages (inclusive unit indices).
  collapsed: readonly Run[];
  // Passages a seam or a hit's neighbours brought back; they stay shown whatever hides them.
  opened: ReadonlySet<number>;
  query: string;
}

export const openSqueeze: Squeeze = { mode: "all", collapsed: [], opened: new Set(), query: "" };

// Hidden units: in a collapsed range or, in a squeeze mode, not kept; never an opened one.
// `keep` null: the mode has nothing to keep by yet (an empty search), so it hides nothing.
export function hiddenUnits(count: number, squeeze: Squeeze, keep: ReadonlySet<number> | null) {
  const hidden = new Set<number>();
  for (const [from, to] of squeeze.collapsed) for (let at = Math.max(0, from); at <= Math.min(count - 1, to); at++) hidden.add(at);
  if (squeeze.mode !== "all" && keep) for (let at = 0; at < count; at++) if (!keep.has(at)) hidden.add(at);
  for (const at of squeeze.opened) hidden.delete(at);
  return hidden;
}

// Contiguous hidden runs, in page order: one seam each.
export function hiddenRuns(hidden: ReadonlySet<number>, count: number): Run[] {
  const runs: Run[] = [];
  for (let at = 0; at < count; at++) {
    if (!hidden.has(at)) continue;
    const from = at;
    while (at + 1 < count && hidden.has(at + 1)) at++;
    runs.push([from, at]);
  }
  return runs;
}

// Everything strictly between two picked passages, either order; null when they touch.
export function between(a: number, b: number): Run | null {
  const from = Math.min(a, b) + 1, to = Math.max(a, b) - 1;
  return from <= to ? [from, to] : null;
}

function excise(collapsed: readonly Run[], [from, to]: Run): Run[] {
  const kept: Run[] = [];
  for (const [start, end] of collapsed) {
    if (end < from || start > to) { kept.push([start, end]); continue; }
    if (start < from) kept.push([start, from - 1]);
    if (end > to) kept.push([to + 1, end]);
  }
  return kept;
}

export function collapse(squeeze: Squeeze, a: number, b: number): Squeeze {
  const range = between(a, b);
  if (!range) return squeeze;
  const opened = squeeze.mode === "all" ? new Set<number>() : new Set([...squeeze.opened].filter(at => at < range[0] || at > range[1]));
  return { ...squeeze, collapsed: [...squeeze.collapsed, range], opened };
}

// A seam opens its run: collapses touching it go, and in a squeeze mode its passages stay shown.
export function unfold(squeeze: Squeeze, range: Run): Squeeze {
  const collapsed = excise(squeeze.collapsed, range);
  if (squeeze.mode === "all") return { ...squeeze, collapsed, opened: new Set() };
  const opened = new Set(squeeze.opened);
  for (let at = range[0]; at <= range[1]; at++) opened.add(at);
  return { ...squeeze, collapsed, opened };
}

// Pinch apart on one shown passage: only the hidden passage right before and right after it come back.
export function openNeighbours(squeeze: Squeeze, at: number, hidden: ReadonlySet<number>): Squeeze {
  const near = [at - 1, at + 1].filter(index => hidden.has(index));
  if (!near.length) return squeeze;
  const collapsed = near.reduce((runs, index) => excise(runs, [index, index]), squeeze.collapsed);
  return { ...squeeze, collapsed, opened: squeeze.mode === "all" ? new Set() : new Set([...squeeze.opened, ...near]) };
}

export function setMode(squeeze: Squeeze, mode: SqueezeMode): Squeeze {
  return { ...squeeze, mode, opened: new Set() };
}

// Search text compared case- and accent-blind; `map` takes each folded character back to its source index.
function foldSearch(text: string) {
  let folded = "";
  const map: number[] = [];
  for (let at = 0; at < text.length; at++) {
    const plain = text[at].normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase();
    for (const char of plain) { folded += char; map.push(at); }
  }
  return { folded, map };
}

// Where `query` occurs in `text`, as source [start, end) offsets.
export function searchHits(text: string, query: string): Run[] {
  const needle = foldSearch(query.trim()).folded;
  if (!needle) return [];
  const { folded, map } = foldSearch(text), hits: Run[] = [];
  for (let at = folded.indexOf(needle); at >= 0; at = folded.indexOf(needle, at + needle.length)) hits.push([map[at], map[at + needle.length - 1] + 1]);
  return hits;
}

// The units whose text carries the query.
export function hitUnits(texts: readonly string[], query: string) {
  const needle = foldSearch(query.trim()).folded;
  if (!needle) return null;
  const keep = new Set<number>();
  texts.forEach((text, at) => { if (foldSearch(text).folded.includes(needle)) keep.add(at); });
  return keep;
}

// What a seam says for the passages it hides: their Takeaway lines, else their Key lines, cut short.
// `text(at, level)` is one passage's plain text at that level; reading stops once the seam is full.
const SEAM_CHARS = 240;
export function seamSummary([from, to]: Run, text: (at: number, level: "takeaway" | "key") => string) {
  const read = (level: "takeaway" | "key") => {
    const parts: string[] = [];
    for (let at = from, length = 0; at <= to && length <= SEAM_CHARS; at++) {
      const part = text(at, level).replace(/\s+/gu, " ").trim();
      if (part) { parts.push(part); length += part.length + 3; }
    }
    return parts.join(" · ");
  };
  const takeaway = read("takeaway"), level: "takeaway" | "key" = takeaway ? "takeaway" : "key", summary = takeaway || read("key");
  return { level, text: summary.length > SEAM_CHARS ? `${summary.slice(0, SEAM_CHARS - 1).trimEnd()}…` : summary };
}
