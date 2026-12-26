// Exploded note: the page pulled apart into its parts (one column, reading order), Glass artefacts docked
// beside the part they ride, by kind. Keys and clicks frame one thing (a part, an artefact, a section or the
// whole note) at the zoom that thing reads best at; the mouse pans, zooms and moves cards freely in between.
import { inkSvg } from "../../../shared/board-powers.mjs";
import { boxPoints, inkPath } from "../../../shared/ink-core.mjs";
import { imageAttributes } from "../../../shared/document-syntax.mjs";
import type { InkBoxRef, InkDrawn } from "../../../shared/ink-core.mjs";

export type PartKind = "heading" | "text" | "list" | "callout" | "code" | "table" | "image";
export type ArtefactKind = "highlight" | "ink" | "card" | "note" | "question" | "clip" | "drawing" | "label";
export type ExplodeKind = PartKind | ArtefactKind;
export type ExplodeLayer = "cards" | "notes" | "highlights" | "ink" | "clips";
export const explodeLayers: readonly ExplodeLayer[] = ["cards", "notes", "highlights", "ink", "clips"];
export function layerOf(kind: ArtefactKind): ExplodeLayer {
  if (kind === "card" || kind === "question") return "cards";
  if (kind === "highlight") return "highlights";
  if (kind === "ink") return "ink";
  if (kind === "clip" || kind === "drawing") return "clips";
  return "notes";
}
export type Side = "left" | "right";
export type SideMode = "kind" | "right" | "left";
export type Level = "element" | "section" | "note";

export interface Rect { x: number; y: number; w: number; h: number }
export interface View { w: number; h: number }
export interface Viewport { x: number; y: number; zoom: number }
export interface Size { w: number; h: number }

// float: a block the reader floated on the page (Glass tile offset); Explode starts from that place.
export interface PartInput { cid?: string; line: number; kind: PartKind; source: string; level?: number; float?: { dx: number; dy: number } }
type InkPoints = [number, number, number][];
export interface InkStrokeInput { id: string; points: InkPoints; size?: number; colour?: string; tool?: string }
export interface InkMarked { how: "under" | "on" | "beside"; words: string }
// label: what a card with no words of its own is called. strokes: ink in page pixels, several when they make one mark
// (`marked` words); group: the mark a stroke shown on its own came from.
export interface ArtefactWords { text?: string; question?: string; answer?: string; label?: string; points?: InkPoints; drawn?: InkDrawn; size?: number; colour?: string; tool?: string; strokes?: InkStrokeInput[]; group?: string }
export interface ArtefactInput extends ArtefactWords { id: string; line: number; kind: ArtefactKind; box?: InkBoxRef; marked?: InkMarked }
export interface InkLinkInput { id: string; from: string; to: string; label?: string; color?: string }

// moved: the reader dragged it to where it is.
export interface Placed extends Rect { id: string; kind: ExplodeKind; line: number; section: number; moved?: boolean }
export interface PlacedPart extends Placed { kind: PartKind; source: string }
export interface PlacedArtefact extends Placed, ArtefactWords { kind: ArtefactKind; side: Side; part: string }
export interface Section extends Rect { index: number; title: string; line: number }
export interface ExplodeLayout { parts: PlacedPart[]; artefacts: PlacedArtefact[]; sections: Section[]; world: Rect; order: string[] }

export const explodeSizes = {
  column: 680, dock: 280, dockGap: 72, partGap: 28, sectionGap: 96, stackGap: 16, margin: 160,
  // Body text is 16 px at zoom 1: the reading zoom is 1.
  read: 1, maxZoom: 3, cardZoom: 2, frame: 32,
} as const;

// How the camera frames each kind. read: body text at reading size (fit the width if the view is narrower);
// third: the mark fills about a third of the view; fit: the whole thing with `pad` of the view around it.
type Rule = { mode: "read" } | { mode: "third" } | { mode: "fit"; pad: number; cap: number };
const explodeRules: Readonly<Record<ExplodeKind, Rule>> = {
  heading: { mode: "read" }, text: { mode: "read" }, list: { mode: "read" }, callout: { mode: "read" }, code: { mode: "read" },
  highlight: { mode: "third" }, ink: { mode: "third" },
  card: { mode: "fit", pad: 0.15, cap: explodeSizes.cardZoom }, note: { mode: "fit", pad: 0.15, cap: explodeSizes.cardZoom },
  question: { mode: "fit", pad: 0.15, cap: explodeSizes.cardZoom }, label: { mode: "fit", pad: 0.15, cap: explodeSizes.cardZoom },
  table: { mode: "fit", pad: 0.06, cap: explodeSizes.maxZoom }, image: { mode: "fit", pad: 0.06, cap: explodeSizes.maxZoom },
  clip: { mode: "fit", pad: 0.06, cap: explodeSizes.maxZoom }, drawing: { mode: "fit", pad: 0.06, cap: explodeSizes.maxZoom },
};

// D8 by kind: practice (cards, questions, the reader's own notes) docks right; reference (highlights, ink,
// clips, drawings, labels) docks left.
const practice: ReadonlySet<ArtefactKind> = new Set(["card", "question", "note"]);
export function sideFor(kind: ArtefactKind, mode: SideMode): Side {
  return mode === "kind" ? practice.has(kind) ? "right" : "left" : mode;
}
const sideModes: readonly SideMode[] = ["kind", "right", "left"];
export const nextSideMode = (mode: SideMode) => sideModes[(sideModes.indexOf(mode) + 1) % sideModes.length];

const markdownImage = /^!\[(?:\\.|[^\\\]])*\]\([^)\n]*\)/u;
const wikiEmbed = /^!\[\[([^[\]\n|]+)(?:\|[^[\]\n]*)?\]\]/u;
const imageExtension = /\.(?:png|jpe?g|gif|webp|avif|svg)$/i;
function isImageOnly(source: string): boolean {
  const trimmed = source.trim();
  const wiki = wikiEmbed.exec(trimmed);
  let rest: string;
  if (wiki) {
    if (!imageExtension.test(wiki[1].trim().split("#")[0].trim())) return false;
    rest = trimmed.slice(wiki[0].length);
  } else {
    const md = markdownImage.exec(trimmed);
    if (!md) return false;
    rest = trimmed.slice(md[0].length);
  }
  if (!rest) return true;
  const attrs = imageAttributes(rest);
  return attrs !== null && attrs.source.length === rest.length;
}
// A rendered block's kind from the editor node that holds it; undefined: not a part (blank, frontmatter, rule).
export function partKind(kind: string, source: string): PartKind | undefined {
  if (!source.trim()) return undefined;
  switch (kind) {
    case "heading_open": return "heading";
    case "bullet_list_open": case "ordered_list_open": return "list";
    case "blockquote_open": return /^\s*>\s*\[!/u.test(source) ? "callout" : "text";
    case "fence": case "code_block": case "math_block": return "code";
    case "table_open": return "table";
    case "paragraph_open": return isImageOnly(source) ? "image" : "text";
    case "html_block": case "html_preview": case "footnote_definition": return "text";
    default: return undefined;
  }
}

// A Fold mark (study highlight, Glass magnet, ink part) as an artefact; a mark no paragraph holds stays in its tray.
export interface MarkInput { id: string; kind: string; line: number | null; type?: string; text?: string; quote?: string; question?: string; answer?: string; colour?: string; ink?: { color?: string; size?: number; tool?: string; part?: { points: InkPoints; drawn?: InkDrawn; box?: InkBoxRef } } }
const magnetKinds: Readonly<Record<string, ArtefactKind>> = {
  clip: "clip", card: "card", image: "drawing", question: "question", label: "label", arrow: "label", comment: "note", voice: "note", other: "label",
};
export function artefactFrom(mark: MarkInput): ArtefactInput | undefined {
  if (mark.line == null) return undefined;
  const kind: ArtefactKind | undefined = mark.kind === "highlight" ? "highlight" : mark.kind === "ink" ? "ink" : mark.kind === "sticky" ? "note"
    : mark.kind === "card" ? "card" : mark.kind === "magnet" ? magnetKinds[mark.type ?? "other"] ?? "label" : undefined;
  if (!kind) return undefined;
  const question = mark.question?.trim(), answer = mark.answer?.trim(), points = mark.ink?.part?.points, drawn = mark.ink?.part?.drawn, size = mark.ink?.size;
  let text = (mark.text || mark.quote || "").trim();
  // An untitled card is named after its question: say it once.
  if (question && question.replace(/\s+/gu, " ").slice(0, 120) === text) text = "";
  const colour = mark.ink?.color || mark.colour;
  return { id: mark.id, line: mark.line, kind, ...(text ? { text } : {}), ...(question ? { question } : {}), ...(answer ? { answer } : {}),
    ...(points?.length ? { points, size, ...(drawn ? { drawn } : {}) } : {}), ...(mark.ink?.tool ? { tool: mark.ink.tool } : {}), ...(mark.ink?.part?.box ? { box: mark.ink.part.box } : {}), ...(colour ? { colour } : {}) };
}

// Every stroke of a mark, as the page draws them together.
function strokesSvg(strokes: readonly InkStrokeInput[]) {
  const reach = strokes.map(({ points, size = 4 }) => ({ left: Math.min(...points.map(point => point[0])) - size * 2, right: Math.max(...points.map(point => point[0])) + size * 2,
    top: Math.min(...points.map(point => point[1])) - size * 2, bottom: Math.max(...points.map(point => point[1])) + size * 2 }));
  const x = Math.floor(Math.min(...reach.map(box => box.left))), y = Math.floor(Math.min(...reach.map(box => box.top)));
  const width = Math.max(40, Math.ceil(Math.max(...reach.map(box => box.right)) - x)), height = Math.max(24, Math.ceil(Math.max(...reach.map(box => box.bottom)) - y));
  const body = strokes.map(({ points, size = 4, colour = "#b42318", tool = "pen" }) =>
    `<path d="${inkPath(points.map(([px, py, pressure]) => [px - x, py - y, pressure]), { tool, size })}" fill="${colour}"${tool === "highlighter" ? ' fill-opacity="0.42"' : ""}/>`).join("");
  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${body}</svg>\n`, x, y, width, height };
}

// Ink rides the paragraph it was drawn on, at the size that part has here.
export function inkShape({ strokes, points, drawn, colour, size }: ArtefactWords, part: Size) {
  if (strokes?.length) return strokesSvg(strokes);
  return points ? inkSvg(boxPoints({ points, drawn }, { width: part.w, height: part.h }), { color: colour, size }) : null;
}

const estimate = (part: PartInput): Size => ({
  w: explodeSizes.column,
  h: part.kind === "image" ? 320 : part.kind === "heading" ? 48 : 28 + 26 * Math.ceil(Math.max(1, part.source.length) / 80),
});
const union = (rects: readonly Rect[]): Rect => {
  const left = Math.min(...rects.map(rect => rect.x)), top = Math.min(...rects.map(rect => rect.y));
  const right = Math.max(...rects.map(rect => rect.x + rect.w)), bottom = Math.max(...rects.map(rect => rect.y + rect.h));
  return { x: left, y: top, w: right - left, h: bottom - top };
};
const title = (source: string) => source.replace(/^#+\s*/u, "").trim();

// Parts stack in reading order, a wider gap before each heading; artefacts stack beside their part in
// document order on their side, so leaders never cross. `sizes` holds measured sizes by id.
export function layoutExplode(parts: readonly PartInput[], artefacts: readonly ArtefactInput[], mode: SideMode, sizes: ReadonlyMap<string, Size> = new Map(), overrides?: Readonly<Record<string, Side>>): ExplodeLayout {
  const { column, dock, dockGap, partGap, sectionGap, stackGap } = explodeSizes;
  const sorted = [...parts].sort((left, right) => left.line - right.line);
  const placedParts: PlacedPart[] = [], placedArtefacts: PlacedArtefact[] = [], order: string[] = [];
  const sectionsAt: { title: string; line: number }[] = [];
  const byPart = new Map<number, ArtefactInput[]>();
  for (const artefact of artefacts) {
    // An artefact rides the last part at or above its line.
    const owner = sorted.findLast(part => part.line <= artefact.line) ?? sorted[0];
    if (!owner) continue;
    byPart.set(owner.line, [...byPart.get(owner.line) ?? [], artefact]);
  }
  let y = 0;
  const bottom: Record<Side, number> = { left: -Infinity, right: -Infinity };
  for (const part of sorted) {
    if (part.kind === "heading" || !sectionsAt.length) {
      if (placedParts.length) y += sectionGap - partGap;
      sectionsAt.push({ title: part.kind === "heading" ? title(part.source) : "", line: part.line });
    }
    const section = sectionsAt.length - 1, id = `p:${part.line}`, size = sizes.get(id) ?? estimate(part);
    const placed: PlacedPart = { id, kind: part.kind, line: part.line, source: part.source, section, x: part.float?.dx ?? 0, y: y + (part.float?.dy ?? 0), w: column, h: size.h };
    placedParts.push(placed);
    order.push(id);
    for (const artefact of byPart.get(part.line) ?? []) {
      const side = overrides?.[artefact.id] ?? sideFor(artefact.kind, mode), artefactId = `a:${artefact.id}`, box = sizes.get(artefactId) ?? { w: dock, h: 96 };
      const top = Math.max(y, bottom[side] + stackGap);
      const item: PlacedArtefact = { id: artefactId, kind: artefact.kind, line: artefact.line, section, side, part: id,
        x: side === "right" ? column + dockGap : -dockGap - dock, y: top, w: dock, h: box.h,
        text: artefact.text, question: artefact.question, answer: artefact.answer, label: artefact.label, points: artefact.points, drawn: artefact.drawn, size: artefact.size, colour: artefact.colour,
        strokes: artefact.strokes, group: artefact.group };
      bottom[side] = top + box.h;
      placedArtefacts.push(item);
      order.push(artefactId);
    }
    y += size.h + partGap;
  }
  return bounded(placedParts, placedArtefacts, sectionsAt, order);
}

// Each section holds its members where they are; the world holds them all.
function bounded(parts: PlacedPart[], artefacts: PlacedArtefact[], heads: readonly { title: string; line: number }[], order: string[]): ExplodeLayout {
  const { column, dock, dockGap, margin } = explodeSizes;
  const members: Rect[][] = heads.map(() => []);
  for (const item of [...parts, ...artefacts]) members[item.section].push(item);
  const sections = heads.map((head, index) => ({ index, title: head.title, line: head.line, ...union(members[index]) }));
  const content = sections.length ? union(sections) : { x: 0, y: 0, w: column, h: 0 };
  // The world always holds both dock lanes, so a side switch never moves the page itself.
  const left = Math.min(content.x, -dockGap - dock), right = Math.max(content.x + content.w, column + dockGap + dock);
  const world = { x: left - margin, y: content.y - margin, w: right - left + margin * 2, h: content.h + margin * 2 };
  return { parts, artefacts, sections, world, order };
}

export interface Spot { x: number; y: number }
// Cards the reader dragged stay where they were dropped; a card's side follows the side of its part it is on now.
export function placeMoved(layout: ExplodeLayout, moved: ReadonlyMap<string, Spot>): ExplodeLayout {
  if (!moved.size) return layout;
  const put = <Item extends Placed>(item: Item): Item => { const spot = moved.get(item.id); return spot ? { ...item, ...spot, moved: true } : item; };
  const parts = layout.parts.map(put), byId = new Map(parts.map(part => [part.id, part]));
  const artefacts = layout.artefacts.map(item => {
    const next = put(item), part = byId.get(item.part)!;
    if (!next.moved && !part.moved) return next;
    return { ...next, side: next.x + next.w / 2 >= part.x + part.w / 2 ? "right" as const : "left" as const };
  });
  return bounded(parts, artefacts, layout.sections, layout.order);
}

const fitZoom = (rect: Rect, view: View, pad: number) =>
  Math.min(view.w * (1 - pad * 2) / Math.max(1, rect.w), view.h * (1 - pad * 2) / Math.max(1, rect.h));

// The zoom-out floor: the whole note (the map) fills the view.
export const minZoom = (world: Rect, view: View) => Math.min(explodeSizes.read, fitZoom(world, view, 0));

// Keep the view inside the world: centred on an axis the world does not fill, never past an edge otherwise.
export function clampViewport(viewport: Viewport, world: Rect, view: View): Viewport {
  const axis = (offset: number, start: number, length: number, screen: number) => {
    const size = length * viewport.zoom;
    if (size <= screen) return (screen - size) / 2 - start * viewport.zoom;
    return Math.min(-start * viewport.zoom, Math.max(screen - (start + length) * viewport.zoom, offset));
  };
  return { zoom: viewport.zoom, x: axis(viewport.x, world.x, world.w, view.w), y: axis(viewport.y, world.y, world.h, view.h) };
}

// The mouse may leave the frame, not the note: some of it always stays in view.
const inSight = 96;
export function keepInSight(viewport: Viewport, layout: ExplodeLayout, view: View): Viewport {
  if (!layout.sections.length) return viewport;
  const content = union(layout.sections);
  const axis = (offset: number, start: number, length: number, screen: number) => {
    const edge = Math.min(inSight, screen / 4, length * viewport.zoom);
    return Math.max(edge - (start + length) * viewport.zoom, Math.min(screen - edge - start * viewport.zoom, offset));
  };
  return { zoom: viewport.zoom, x: axis(viewport.x, content.x, content.w, view.w), y: axis(viewport.y, content.y, content.h, view.h) };
}
// Zoom by `factor`, never out past `floor`, with the world point under the pointer held still.
export function zoomAt(viewport: Viewport, pointer: Spot, factor: number, floor: number): Viewport {
  const zoom = Math.min(explodeSizes.maxZoom, Math.max(floor, viewport.zoom * factor)), by = zoom / viewport.zoom;
  return { zoom, x: pointer.x - (pointer.x - viewport.x) * by, y: pointer.y - (pointer.y - viewport.y) * by };
}

// Pictures may shrink to fit; anything holding text never drops below the zoom it reads at.
const pictures: ReadonlySet<ExplodeKind | "section" | "whole"> = new Set(["image", "drawing", "section", "whole"]);
const pageShare = 0.85;
function ruleFor(kind: ExplodeKind | "section" | "whole"): Rule {
  return kind === "section" || kind === "whole" ? { mode: "fit", pad: 0.04, cap: explodeSizes.read } : explodeRules[kind];
}
function zoomFor(rect: Rect, kind: ExplodeKind | "section" | "whole", view: View, world: Rect): number {
  const { frame, read, maxZoom } = explodeSizes;
  const rule = ruleFor(kind);
  const reading = Math.min(read, (view.w - frame * 2) / Math.max(1, rect.w));
  let zoom = rule.mode === "read" ? reading
    : rule.mode === "third" ? Math.min(maxZoom, view.w / 3 / Math.max(1, rect.w), view.h / 3 / Math.max(1, rect.h))
    : Math.min(rule.cap, fitZoom(rect, view, rule.pad));
  if (!pictures.has(kind)) zoom = Math.max(zoom, reading);
  return Math.max(minZoom(world, view), Math.min(maxZoom, zoom));
}
// A thing taller than the view at its zoom reads in pages down its length: world units past the first
// screen, and the step between pages (a little overlap so no line is lost between them).
function overflow(rect: Rect, kind: ExplodeKind | "section" | "whole", zoom: number, view: View) {
  if (pictures.has(kind)) return { over: 0, stride: 1, margin: explodeSizes.frame };
  const rule = ruleFor(kind);
  const margin = Math.min(explodeSizes.frame, rule.mode === "fit" ? view.h * rule.pad : rule.mode === "third" ? view.h / 3 : explodeSizes.frame);
  const screen = Math.max(1, view.h - margin * 2) / zoom;
  const over = rect.h - screen;
  return { over: over > 1e-6 ? over : 0, stride: screen * pageShare, margin };
}

// How many snap stops a thing takes: 1, or one per page of a tall thing.
export function pagesFor(rect: Rect, kind: ExplodeKind | "section" | "whole", view: View, world: Rect): number {
  const { over, stride } = overflow(rect, kind, zoomFor(rect, kind, view, world), view);
  return over > 0 ? 1 + Math.ceil(over / stride) : 1;
}

// The one resting viewport for a thing of `kind` at `rect`: its per-kind zoom, centred, clamped to the world.
// A tall thing frames its top, then each later page, the last flush with its bottom.
export function frameFor(rect: Rect, kind: ExplodeKind | "section" | "whole", view: View, world: Rect, page = 0): Viewport {
  const zoom = zoomFor(rect, kind, view, world), { over, stride, margin } = overflow(rect, kind, zoom, view);
  const x = view.w / 2 - (rect.x + rect.w / 2) * zoom;
  const y = over > 0 ? margin - (rect.y + Math.min(Math.max(0, page) * stride, over)) * zoom : view.h / 2 - (rect.y + rect.h / 2) * zoom;
  return clampViewport({ x, y, zoom }, world, view);
}

function elementOf(layout: ExplodeLayout, id: string): PlacedPart | PlacedArtefact | undefined {
  return layout.parts.find(part => part.id === id) ?? layout.artefacts.find(artefact => artefact.id === id);
}

export interface Focus { level: Level; id?: string; section?: number; page?: number }

// Where the camera rests for a focus, and what it frames.
export function frameFocus(layout: ExplodeLayout, focus: Focus, view: View): { viewport: Viewport; rect: Rect } {
  const element = focus.id ? elementOf(layout, focus.id) : undefined;
  if (focus.level === "element" && element) return { viewport: frameFor(element, element.kind, view, layout.world, focus.page), rect: element };
  const section = layout.sections[focus.section ?? element?.section ?? -1];
  if (focus.level === "section" && section) return { viewport: frameFor(section, "section", view, layout.world), rect: section };
  const world = layout.sections.length ? union(layout.sections) : layout.world;
  return { viewport: frameFor(world, "whole", view, layout.world), rect: world };
}

// From the map or a section, forward enters at its first element.
function enter(layout: ExplodeLayout, section: number, by: 1 | -1): Focus {
  const { order } = layout;
  if (!order.length) return { level: "note" };
  const first = order.findIndex(id => elementOf(layout, id)?.section === section);
  return { level: "element", id: order[by > 0 ? Math.max(0, first) : Math.max(0, first - 1)] };
}

// Next/previous snap stop in reading order (parts, each followed by its artefacts; a tall one page by page).
export function stepFocus(layout: ExplodeLayout, focus: Focus, by: 1 | -1, view: View): Focus {
  const { order } = layout;
  const at = focus.level === "element" && focus.id ? order.indexOf(focus.id) : -1;
  if (at < 0) return enter(layout, focus.level === "section" ? focus.section ?? 0 : 0, by);
  const element = elementOf(layout, order[at])!;
  const pages = pagesFor(element, element.kind, view, layout.world);
  const page = Math.max(0, Math.min(focus.page ?? 0, pages - 1));
  if (by > 0 && page + 1 < pages) return { level: "element", id: element.id, page: page + 1 };
  if (by < 0 && page > 0) return page > 1 ? { level: "element", id: element.id, page: page - 1 } : { level: "element", id: element.id };
  const next = Math.min(order.length - 1, Math.max(0, at + by));
  if (next === at) return page > 0 ? { level: "element", id: element.id, page } : { level: "element", id: element.id };
  const target = elementOf(layout, order[next])!, last = by < 0 ? pagesFor(target, target.kind, view, layout.world) - 1 : 0;
  return last > 0 ? { level: "element", id: target.id, page: last } : { level: "element", id: target.id };
}

// Out: element → its section → the whole note. In: back down the same path.
export function zoomFocus(layout: ExplodeLayout, focus: Focus, out: boolean): Focus {
  const element = focus.id ? elementOf(layout, focus.id) : undefined;
  const section = focus.section ?? element?.section ?? 0;
  if (out) return focus.level === "element" ? { level: "section", section, id: focus.id } : { level: "note", section, id: focus.id };
  if (focus.level === "note") return { level: "section", section, id: focus.id };
  if (focus.level === "section") {
    if (element?.section === section) return { level: "element", id: element.id };
    return enter(layout, section, 1);
  }
  return focus;
}

// OM-150: Whether a world rectangle intersects the current viewport.
export function rectVisible(rect: Rect, viewport: Viewport, view: View): boolean {
  const left = rect.x * viewport.zoom + viewport.x;
  const top = rect.y * viewport.zoom + viewport.y;
  const right = left + rect.w * viewport.zoom;
  const bottom = top + rect.h * viewport.zoom;
  return right > 0 && left < view.w && bottom > 0 && top < view.h;
}

// OM-150: Excerpt tether stays live whenever both the excerpt artefact and its source part are visible.
export function tetherLive(layout: ExplodeLayout, artefact: PlacedArtefact, viewport?: Viewport, view?: View, partsById?: ReadonlyMap<string, PlacedPart>): boolean {
  if (!viewport || !view) return false;
  const part = partsById ? partsById.get(artefact.part) : layout.parts.find(item => item.id === artefact.part);
  if (!part) return false;
  return rectVisible(part, viewport, view) && rectVisible(artefact, viewport, view);
}

// OM-150: Hold-to-peek target for an artefact focus (flies to its source part; never alters FSRS).
export function peekTarget(layout: ExplodeLayout, focus: Focus): { from: string; to: string } | undefined {
  if (focus.level !== "element" || !focus.id) return undefined;
  const artefact = layout.artefacts.find(item => item.id === focus.id);
  return artefact ? { from: artefact.id, to: artefact.part } : undefined;
}

// OM-153: Ink arrow live two-way link opacity fades smoothly with distance between the linked elements.
export function inkLinkOpacity(from: Rect, to: Rect): number {
  const dx = (to.x + to.w / 2) - (from.x + from.w / 2);
  const dy = (to.y + to.h / 2) - (from.y + from.h / 2);
  const distance = Math.hypot(dx, dy);
  if (distance <= 280) return 0.95;
  return Number(Math.max(0.22, 0.95 - ((distance - 280) / 1600) * 0.73).toFixed(2));
}

// OM-153: Tap either end of a two-way ink link -> fly to the opposite end.
export function otherLinkEnd(link: Pick<InkLinkInput, "from" | "to">, currentId?: string): string {
  return currentId === link.from ? link.to : link.from;
}

export interface CameraHistory { stack: Focus[]; index: number }
const sameFocus = (a: Focus, b: Focus) => a.level === b.level && a.id === b.id && a.section === b.section && a.page === b.page;
export function initHistory(focus: Focus): CameraHistory { return { stack: [focus], index: 0 }; }
export function pushHistory(history: CameraHistory, focus: Focus): CameraHistory {
  const current = history.stack[history.index];
  if (current && sameFocus(current, focus)) return history;
  const next = [...history.stack.slice(0, history.index + 1), focus].slice(-50);
  return { stack: next, index: next.length - 1 };
}
export interface PeekState { from: string; to: string }
export function reconcileExplode(
  layout: ExplodeLayout,
  history: CameraHistory,
  peeking: PeekState | null,
): { history: CameraHistory; peeking: PeekState | null } {
  const valid = new Set(layout.order);
  const nextPeeking = peeking && (!valid.has(peeking.from) || !valid.has(peeking.to)) ? null : peeking;
  const current = history.stack[history.index];
  if (current?.level === "element" && current.id && !valid.has(current.id)) {
    const fallback = layout.parts[0]?.id;
    const stack = history.stack.slice();
    stack[history.index] = fallback ? { level: "element", id: fallback } : { level: "note" };
    return { history: { ...history, stack }, peeking: nextPeeking };
  }
  return { history, peeking: nextPeeking };
}

export function stepHistory(history: CameraHistory, delta: -1 | 1): { history: CameraHistory; focus: Focus } {
  const index = Math.max(0, Math.min(history.stack.length - 1, history.index + delta));
  return { history: index === history.index ? history : { ...history, index }, focus: history.stack[index] };
}
