// What an ink mark says: strokes that belong together make one card, named by the words they mark on the page.
import type { ArtefactInput, InkMarked, InkStrokeInput, PartInput, Rect } from "./explode-model";

// One word of a rendered block, where the page draws it. gap: white space comes before it.
export interface PageWord extends Rect { text: string; gap: boolean }
export interface PageStroke extends InkStrokeInput { stroke: string; line: number }
export interface PageInk { strokes: ReadonlyMap<string, PageStroke>; words: ReadonlyMap<number, readonly PageWord[]> }

// Page pixels: closer strokes on one paragraph are one mark; a mark further than `near` from any word marks none.
const together = 28, near = 48, sample = 4, wordsLimit = 60;

const extent = (strokes: readonly Pick<InkStrokeInput, "points">[]): Rect => {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const { points } of strokes) for (const [x, y] of points) {
    left = Math.min(left, x); top = Math.min(top, y); right = Math.max(right, x); bottom = Math.max(bottom, y);
  }
  return { x: left, y: top, w: right - left, h: bottom - top };
};
const apart = (a: Rect, b: Rect) => Math.hypot(Math.max(0, a.x - b.x - b.w, b.x - a.x - a.w), Math.max(0, a.y - b.y - b.h, b.y - a.y - a.h));

function phrase(words: readonly PageWord[], picked: readonly number[]): string {
  let text = "", last = -1;
  for (const at of picked) {
    // A word skipped between two marked ones is part of the phrase.
    if (last >= 0 && at - last > 3) text += " … ";
    else for (let between = last + 1; last >= 0 && between < at; between++) text += `${words[between].gap ? " " : ""}${words[between].text}`;
    text += `${last >= 0 && at - last <= 3 && words[at].gap ? " " : ""}${words[at].text}`;
    last = at;
  }
  return shorten(text.replace(/^[\s"'“”«»(,;:]+|[\s"'“”«»),;:.]+$/gu, ""));
}
export function shorten(text: string): string {
  const letters = [...text];
  if (letters.length <= wordsLimit) return text;
  const cut = letters.slice(0, wordsLimit).join(""), space = cut.lastIndexOf(" ");
  return `${(space > wordsLimit / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

// The words strokes run under, across or around; else the line they sit beside.
export function inkWords(strokes: readonly Pick<InkStrokeInput, "points">[], words: readonly PageWord[]): InkMarked | undefined {
  const box = extent(strokes), close = words.flatMap((word, at) => apart(box, word) <= near ? [at] : []);
  const hits = new Map<number, { low: number; high: number }>();
  let under = 0, total = 0;
  const touch = (x: number, y: number) => {
    let found = -1, below = false;
    for (const at of close) {
      const word = words[at], tall = word.h > near;
      if (x < word.x - 2 || x > word.x + word.w + 2 || y > word.y + word.h + Math.min(16, word.h * 0.6)) continue;
      // The upper edge of a line belongs to a stroke under the line above it.
      if (y < word.y + (tall ? 0 : word.h * 0.3)) continue;
      found = at; below = !tall && y > word.y + word.h * 0.75;
    }
    if (found < 0) return;
    const hit = hits.get(found) ?? { low: Infinity, high: -Infinity };
    hits.set(found, { low: Math.min(hit.low, x), high: Math.max(hit.high, x) });
    total += 1;
    if (below) under += 1;
  };
  for (const { points } of strokes) {
    let length = 0;
    for (let at = 0; at < points.length; at++) {
      const [x, y] = points[at], [fromX, fromY] = points[Math.max(0, at - 1)], step = Math.hypot(x - fromX, y - fromY), steps = Math.max(1, Math.ceil(step / sample));
      length += step;
      for (let part = 1; part <= steps; part++) touch(fromX + (x - fromX) * part / steps, fromY + (y - fromY) * part / steps);
    }
    const ring = extent([{ points }]), across = Math.hypot(ring.w, ring.h), [startX, startY] = points[0], [endX, endY] = points.at(-1)!;
    if (length < across * 2 || Math.hypot(endX - startX, endY - startY) > across * 0.35) continue;
    for (const at of close) {
      const word = words[at], x = word.x + word.w / 2, y = word.y + word.h / 2;
      if (x < ring.x || x > ring.x + ring.w || y < ring.y || y > ring.y + ring.h) continue;
      hits.set(at, { low: word.x, high: word.x + word.w });
      // A ring's own line runs over and under the words it holds; what counts is what it holds.
      total += length / sample;
    }
  }
  const share = (at: number) => { const hit = hits.get(at)!; return (hit.high - hit.low) / Math.max(1, words[at].w); };
  const marked = [...hits.keys()].sort((left, right) => left - right), most = marked.filter(at => share(at) >= 0.3);
  const picked = most.length ? most : marked.sort((left, right) => share(right) - share(left)).slice(0, 1);
  if (picked.length) {
    const text = phrase(words, picked);
    if (text) return { how: under * 2 > total ? "under" : "on", words: text };
  }
  const nearest = close.sort((left, right) => apart(box, words[left]) - apart(box, words[right]))[0];
  if (nearest === undefined) return undefined;
  const middle = words[nearest].y + words[nearest].h / 2;
  const text = phrase(words, words.flatMap((word, at) => Math.abs(word.y + word.h / 2 - middle) < word.h / 2 ? [at] : []));
  return text ? { how: "beside", words: text } : undefined;
}

// Strokes of one paragraph that nearly touch, and the pieces of one stroke drawn across paragraphs.
export function groupStrokes(strokes: readonly PageStroke[]): PageStroke[][] {
  const groups: { members: PageStroke[]; boxes: Rect[] }[] = [];
  for (const stroke of strokes) {
    const box = extent([stroke]);
    const joined = groups.filter(group => group.members.some((member, at) => member.stroke === stroke.stroke
      || member.line === stroke.line && apart(group.boxes[at], box) <= together));
    if (!joined.length) { groups.push({ members: [stroke], boxes: [box] }); continue; }
    const [home, ...others] = joined;
    for (const other of others) { home.members.push(...other.members); home.boxes.push(...other.boxes); groups.splice(groups.indexOf(other), 1); }
    home.members.push(stroke); home.boxes.push(box);
  }
  const order = new Map(strokes.map((stroke, at) => [stroke.id, at]));
  return groups.map(group => group.members.sort((left, right) => order.get(left.id)! - order.get(right.id)!));
}

// Ink cards the way the page shows the ink: one per group, under its first stroke's id; a `split` group gives each stroke
// its own card again. Ink the page cannot place keeps its card.
export function inkCards(artefacts: readonly ArtefactInput[], page: PageInk, split: ReadonlySet<string>): ArtefactInput[] {
  const groups = groupStrokes(artefacts.flatMap(item => page.strokes.get(item.id) ?? []));
  const groupOf = new Map(groups.flatMap(group => group.map(stroke => [stroke.id, group] as const)));
  return artefacts.flatMap(item => {
    const group = groupOf.get(item.id);
    if (!group) return [item];
    const id = group[0].id, alone = split.has(id) && group.length > 1;
    if (!alone && item.id !== id) return [];
    const strokes = alone ? [page.strokes.get(item.id)!] : group;
    const words = [...new Set(strokes.map(stroke => stroke.line))].flatMap(line => page.words.get(line) ?? []);
    const marked = inkWords(strokes, words);
    return [{ ...item, strokes: strokes.map(({ id: stroke, points, size, colour, tool }) => ({ id: stroke, points, size, colour, tool })),
      ...(marked ? { marked } : {}), ...(alone ? { group: id } : {}) }];
  });
}

const plain = (source: string) => source.replace(/!?\[\[([^\]|]*\|)?([^\]]*)\]\]/gu, "$2").replace(/!?\[([^\]]*)\]\([^)]*\)/gu, "$1")
  .replace(/\[!\w+\][+-]?|\[\^[^\]]*\]:?|<[^>]*>/gu, " ").replace(/^\s*(?:[-+*]|\d+[.)])\s+(?:\[.\]\s+)?/gmu, " ").replace(/[*`#>|~]|:?-{3,}:?|\b_|_\b/gu, " ").replace(/\s+/gu, " ").trim();
// Where a mark without words sits: its section's heading, else how its paragraph starts.
export function placeName(parts: readonly PartInput[], line: number): string {
  const above = parts.filter(part => part.line <= line).sort((left, right) => right.line - left.line);
  for (const part of [...above.filter(item => item.kind === "heading"), ...above, ...parts]) {
    const words = plain(part.source);
    if (words) return shorten(words);
  }
  return "";
}
