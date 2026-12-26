import {
  captureAnchor, normalizeText, resolveAnchor, type GlassAnchor, type GlassBlock,
} from "./anchor-map";
import { anchorFrom } from "./glass-state";
import type { GlassMagnet } from "./glass-model";
import {
  boxHit, boxPart, boxPoints, inkLimits, splitRuns, validInkBox, validInkColor, validInkDrawn, validInkPoints, validInkSize, validInkTool,
  type InkBoxRef, type InkDrawn, type InkPoint, type InkTool,
} from "../../shared/ink-core.mjs";

// Ink is text-relative: every part of a stroke is anchored to one element box (paragraph,
// list item, table cell, formula, code block) and its points are fractions of that box.
// `drawn` is that box's size when ink left it, which keeps the ink's distance from the text.
// A note with no text has no such box: its ink hangs from the page and stays there once text is typed.
export interface InkSample { x: number; y: number; pressure: number }
export interface InkPart { box: InkBoxRef; anchor: GlassAnchor; points: InkPoint[]; drawn?: InkDrawn }
export interface InkStroke { id: string; tool: InkTool; color: string; size: number; parts: InkPart[] }
export interface InkBox { key: string; ref: InkBoxRef; block: GlassBlock; element: HTMLElement }

export interface InkPlacement {
  stroke: InkStroke;
  part: number;
  points: InkPoint[];
  rect: { left: number; top: number; width: number; height: number };
  x: number;
  y: number;
  width: number;
  height: number;
}

const boxText = (element: HTMLElement) => normalizeText(element.textContent ?? "").slice(0, 512);

export function newInkId() {
  return `m-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function inkStrokeFromMagnet(magnet: GlassMagnet): InkStroke | undefined {
  const fields = magnet.fields ?? {};
  if ((fields.kind ?? magnet.kind) !== "ink") return;
  if (!validInkTool(fields.tool) || !validInkColor(fields.tool, fields.color) || !validInkSize(fields.tool, fields.size)) return;
  if (!Array.isArray(fields.parts) || !fields.parts.length || fields.parts.length > inkLimits.parts) return;
  const parts: InkPart[] = [];
  let total = 0;
  for (const raw of fields.parts) {
    if (!raw || typeof raw !== "object") return;
    const { box, anchor, points, drawn } = raw as Record<string, unknown>;
    const stored = anchorFrom(anchor);
    if (!validInkBox(box) || !stored || !Array.isArray(points) || !points.length) return;
    if (drawn !== undefined && !validInkDrawn(drawn)) return;
    if (!points.every(point => validInkPoints([point], drawn))) return;
    total += points.length;
    if (total > inkLimits.points) return;
    parts.push({ box, anchor: stored, points: points as InkPoint[], ...(drawn ? { drawn } : {}) });
  }
  return { id: magnet.id, tool: fields.tool, color: fields.color, size: fields.size, parts };
}

export function inkFields(stroke: InkStroke): Record<string, unknown> {
  return { kind: "ink", layer: "ink", tool: stroke.tool, color: stroke.color, size: stroke.size, parts: stroke.parts };
}

// Every box ink may be anchored to: blocks, then the list items and table cells inside them.
export function liveBoxes(blocks: readonly GlassBlock[]): InkBox[] {
  const boxes: InkBox[] = [];
  for (const block of blocks) {
    const element = block.element;
    if (!element) continue;
    const kind = element.dataset.kind ?? block.kind ?? "";
    if (/list/.test(kind)) {
      const items = Array.from(element.querySelectorAll("li"));
      items.forEach((item, index) => boxes.push({ key: `${block.line}:item:${index}`, ref: { kind: "item", index, text: boxText(item) }, block, element: item }));
      if (!items.length) boxes.push({ key: `${block.line}:block`, ref: { kind: "block" }, block, element });
      continue;
    }
    if (/table/.test(kind)) {
      const cells = Array.from(element.querySelectorAll("td, th"));
      cells.forEach((cell, index) => {
        const row = (cell.closest("tr") as HTMLTableRowElement | null)?.rowIndex ?? Math.floor(index / 4);
        const column = (cell as HTMLTableCellElement).cellIndex ?? index % 4;
        boxes.push({ key: `${block.line}:cell:${row}:${column}`, ref: { kind: "cell", row, col: column, text: boxText(cell as HTMLElement) }, block, element: cell as HTMLElement });
      });
      if (!cells.length) boxes.push({ key: `${block.line}:block`, ref: { kind: "block" }, block, element });
      continue;
    }
    boxes.push({ key: `${block.line}:block`, ref: { kind: "block" }, block, element });
  }
  return boxes;
}

// Inside a box wins; over the margins the nearest box does, so a doodle in the desk still
// travels with the page.
export function boxAt(boxes: readonly InkBox[], point: { x: number; y: number }): InkBox | undefined {
  // A hidden block measures 0 × 0 at the window's corner; ink given to it would vanish with it.
  const plain = boxes.map(box => ({ box, ...box.element.getBoundingClientRect().toJSON() })).filter(({ width, height }) => width || height);
  return boxHit(plain, point)?.box;
}

// The journal wants an anchor on every part; page ink is placed by its box alone.
const pageAnchor: GlassAnchor = { version: 2, landmarks: [{ kind: "position", value: { line: 1, char: 0, word: 0, percent: 0 } }] };

// The text column from its first line down. One pixel tall, so that heights stay pixels: the page grows with its text
// and its window, and ink measured against that height would move with them.
export function pageRect(page: HTMLElement): InkPlacement["rect"] {
  const { left, top, width } = page.getBoundingClientRect(), style = getComputedStyle(page);
  const side = (value: string) => parseFloat(value) || 0;
  return { left: left + side(style.paddingLeft), top: top + side(style.paddingTop), width: Math.max(1, width - side(style.paddingLeft) - side(style.paddingRight)), height: 1 };
}

// One gesture becomes as many parts as boxes it crossed; the crossing sample is shared so
// the halves meet on screen and both follow their own element.
export function splitStroke(samples: readonly InkSample[], boxes: readonly InkBox[], blocks: readonly GlassBlock[], page: HTMLElement): InkPart[] {
  if (!samples.length) return [];
  const byKey = new Map(boxes.map(box => [box.key, box]));
  const runs = splitRuns(samples, sample => boxAt(boxes, sample)?.key ?? "", inkLimits.parts);
  const parts: InkPart[] = [];
  for (const run of runs) {
    const box = byKey.get(run.key) ?? boxAt(boxes, run.points[0]);
    if (!box) continue;
    const rect = box.element.getBoundingClientRect();
    parts.push({ box: box.ref, anchor: captureAnchor(box.block, blocks),
      ...boxPart(run.points.map(sample => [sample.x, sample.y, sample.pressure]), rect) });
  }
  return parts.length ? parts : [{ box: { kind: "page" }, anchor: pageAnchor,
    ...boxPart(samples.map(sample => [sample.x, sample.y, sample.pressure]), pageRect(page)) }];
}

export function resolveBox(block: HTMLElement, ref: Exclude<InkBoxRef, { kind: "page" }>): HTMLElement | undefined {
  if (ref.kind === "block") return block;
  if (ref.kind === "item") {
    const items = Array.from(block.querySelectorAll<HTMLElement>("li"));
    const byIndex = items[ref.index];
    // The drawn item wins while it still holds its text; a duplicate elsewhere must not steal the ink.
    if (!ref.text || (byIndex && boxText(byIndex) === ref.text)) return byIndex ?? block;
    return items.find(item => boxText(item) === ref.text) ?? byIndex ?? block;
  }
  const cells = Array.from(block.querySelectorAll<HTMLElement>("td, th"));
  const byGrid = (block as HTMLTableElement).rows?.[ref.row]?.cells?.[ref.col] as HTMLElement | undefined;
  if (!ref.text || (byGrid && boxText(byGrid) === ref.text)) return byGrid ?? block;
  return cells.find(cell => boxText(cell) === ref.text) ?? byGrid ?? block;
}

// What a part's points are measured against: its box in this block, or the page it hangs from.
export function inkRect(ref: InkBoxRef, block: HTMLElement | undefined, page: HTMLElement): InkPlacement["rect"] | undefined {
  if (ref.kind === "page") return pageRect(page);
  return block && resolveBox(block, ref)?.getBoundingClientRect();
}

// Resolve every part against the live page; `origin` is the ink SVG's own rect and each
// placement's points are local to its element box, drawn under a translate.
export function placeInk(strokes: readonly InkStroke[], blocks: readonly GlassBlock[], origin: { left: number; top: number }, page: HTMLElement): {
  placed: InkPlacement[]; orphans: number;
} {
  const byLine = new Map(blocks.map(block => [block.line, block]));
  const bounds = new Map<HTMLElement, InkPlacement["rect"]>();
  const placed: InkPlacement[] = [];
  let orphans = 0;
  for (const stroke of strokes) {
    stroke.parts.forEach((part, index) => {
      let element: HTMLElement | undefined = page;
      if (part.box.kind !== "page") {
        const resolved = resolveAnchor(part.anchor, blocks);
        const block = resolved.line === null || resolved.confidence < 0.5 ? undefined : byLine.get(resolved.line);
        element = block?.element ? resolveBox(block.element, part.box) : undefined;
      }
      if (!element) { orphans += 1; return; }
      let box = bounds.get(element);
      if (!box) {
        const { left, top, width, height } = part.box.kind === "page" ? pageRect(page) : element.getBoundingClientRect();
        bounds.set(element, box = { left, top, width, height });
      }
      placed.push({ stroke, part: index, points: boxPoints(part, box), rect: box,
        x: box.left - origin.left, y: box.top - origin.top, width: box.width, height: box.height });
    });
  }
  return { placed, orphans };
}


