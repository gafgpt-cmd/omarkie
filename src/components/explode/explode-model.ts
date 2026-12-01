// Exploded note: the page pulled apart into its parts (one column, reading order), Glass artefacts docked
// beside the part they ride, by kind. The camera only ever rests framed on one thing (a part, an artefact,
// a section or the whole note) at the zoom that thing reads best at; the world is bounded to the note.

export type PartKind = "heading" | "text" | "list" | "callout" | "code" | "table" | "image";
export type ArtefactKind = "highlight" | "ink" | "card" | "note" | "question" | "clip" | "drawing" | "label";
export type ExplodeKind = PartKind | ArtefactKind;
export type Side = "left" | "right";
export type SideMode = "kind" | "right" | "left";
export type Level = "element" | "section" | "note";

export interface Rect { x: number; y: number; w: number; h: number }
export interface View { w: number; h: number }
export interface Viewport { x: number; y: number; zoom: number }
export interface Size { w: number; h: number }

export interface PartInput { line: number; kind: PartKind; source: string; level?: number }
export interface ArtefactInput { id: string; line: number; kind: ArtefactKind; text?: string; colour?: string }

export interface Placed extends Rect { id: string; kind: ExplodeKind; line: number; section: number }
export interface PlacedPart extends Placed { kind: PartKind; source: string }
export interface PlacedArtefact extends Placed { kind: ArtefactKind; side: Side; part: string; text?: string; colour?: string }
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
export const explodeRules: Readonly<Record<ExplodeKind, Rule>> = {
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
export const sideModes: readonly SideMode[] = ["kind", "right", "left"];
export const nextSideMode = (mode: SideMode) => sideModes[(sideModes.indexOf(mode) + 1) % sideModes.length];

const imageOnly = /^\s*(!\[[^\]]*\]\([^)]*\)|!\[\[[^\]]*\]\])\s*$/u;
// A rendered block's kind from the editor node that holds it; undefined: not a part (blank, frontmatter, rule).
export function partKind(kind: string, source: string): PartKind | undefined {
  if (!source.trim()) return undefined;
  switch (kind) {
    case "heading_open": return "heading";
    case "bullet_list_open": case "ordered_list_open": return "list";
    case "blockquote_open": return /^\s*>\s*\[!/u.test(source) ? "callout" : "text";
    case "fence": case "code_block": case "math_block": return "code";
    case "table_open": return "table";
    case "paragraph_open": return imageOnly.test(source) ? "image" : "text";
    case "html_block": case "html_preview": return "text";
    default: return undefined;
  }
}

// A Fold mark (study highlight, Glass magnet, ink part) as an artefact; a mark no paragraph holds stays in its tray.
export interface MarkInput { id: string; kind: string; line: number | null; type?: string; text?: string; quote?: string; colour?: string; ink?: { color?: string } }
const magnetKinds: Readonly<Record<string, ArtefactKind>> = {
  clip: "clip", card: "card", image: "drawing", question: "question", label: "label", arrow: "label", comment: "note", voice: "note", other: "label",
};
export function artefactFrom(mark: MarkInput): ArtefactInput | undefined {
  if (mark.line == null) return undefined;
  const kind: ArtefactKind | undefined = mark.kind === "highlight" ? "highlight" : mark.kind === "ink" ? "ink" : mark.kind === "sticky" ? "note"
    : mark.kind === "card" ? "card" : mark.kind === "magnet" ? magnetKinds[mark.type ?? "other"] ?? "label" : undefined;
  if (!kind) return undefined;
  const text = (mark.text || mark.quote || "").trim(), colour = mark.ink?.color || mark.colour;
  return { id: mark.id, line: mark.line, kind, ...(text ? { text } : {}), ...(colour ? { colour } : {}) };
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
export function layoutExplode(parts: readonly PartInput[], artefacts: readonly ArtefactInput[], mode: SideMode, sizes: ReadonlyMap<string, Size> = new Map()): ExplodeLayout {
  const { column, dock, dockGap, partGap, sectionGap, stackGap, margin } = explodeSizes;
  const sorted = [...parts].sort((left, right) => left.line - right.line);
  const placedParts: PlacedPart[] = [], placedArtefacts: PlacedArtefact[] = [], order: string[] = [];
  const sectionsAt: { title: string; line: number; members: Rect[] }[] = [];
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
      sectionsAt.push({ title: part.kind === "heading" ? title(part.source) : "", line: part.line, members: [] });
    }
    const section = sectionsAt.length - 1, id = `p:${part.line}`, size = sizes.get(id) ?? estimate(part);
    const placed: PlacedPart = { id, kind: part.kind, line: part.line, source: part.source, section, x: 0, y, w: column, h: size.h };
    placedParts.push(placed);
    sectionsAt[section].members.push(placed);
    order.push(id);
    for (const artefact of byPart.get(part.line) ?? []) {
      const side = sideFor(artefact.kind, mode), artefactId = `a:${artefact.id}`, box = sizes.get(artefactId) ?? { w: dock, h: 96 };
      const top = Math.max(y, bottom[side] + stackGap);
      const item: PlacedArtefact = { id: artefactId, kind: artefact.kind, line: artefact.line, section, side, part: id,
        x: side === "right" ? column + dockGap : -dockGap - dock, y: top, w: dock, h: box.h,
        ...(artefact.text ? { text: artefact.text } : {}), ...(artefact.colour ? { colour: artefact.colour } : {}) };
      bottom[side] = top + box.h;
      placedArtefacts.push(item);
      sectionsAt[section].members.push(item);
      order.push(artefactId);
    }
    y += size.h + partGap;
  }
  const sections = sectionsAt.map((section, index) => ({ index, title: section.title, line: section.line, ...union(section.members) }));
  const content = sections.length ? union(sections) : { x: 0, y: 0, w: column, h: 0 };
  // The world always holds both dock lanes, so a side switch never moves the page itself.
  const left = Math.min(content.x, -dockGap - dock), right = Math.max(content.x + content.w, column + dockGap + dock);
  const world = { x: left - margin, y: content.y - margin, w: right - left + margin * 2, h: content.h + margin * 2 };
  return { parts: placedParts, artefacts: placedArtefacts, sections, world, order };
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

// The one resting viewport for a thing of `kind` at `rect`: its per-kind zoom, centred, clamped to the world.
export function frameFor(rect: Rect, kind: ExplodeKind | "section" | "whole", view: View, world: Rect): Viewport {
  const floor = minZoom(world, view), { frame, read, maxZoom } = explodeSizes;
  let zoom: number, top = false;
  const rule = kind === "section" || kind === "whole" ? { mode: "fit", pad: 0.04, cap: read } as const : explodeRules[kind];
  if (rule.mode === "read") {
    zoom = Math.min(read, (view.w - frame * 2) / rect.w);
    top = rect.h * zoom > view.h - frame * 2;
  } else if (rule.mode === "third") zoom = Math.min(maxZoom, view.w / 3 / Math.max(1, rect.w), view.h / 3 / Math.max(1, rect.h));
  else zoom = Math.min(rule.cap, fitZoom(rect, view, rule.pad));
  zoom = Math.max(floor, Math.min(maxZoom, zoom));
  const x = view.w / 2 - (rect.x + rect.w / 2) * zoom;
  const y = top ? frame - rect.y * zoom : view.h / 2 - (rect.y + rect.h / 2) * zoom;
  return clampViewport({ x, y, zoom }, world, view);
}

export function elementOf(layout: ExplodeLayout, id: string): PlacedPart | PlacedArtefact | undefined {
  return layout.parts.find(part => part.id === id) ?? layout.artefacts.find(artefact => artefact.id === id);
}

export interface Focus { level: Level; id?: string; section?: number }

// Where the camera rests for a focus, and what it frames.
export function frameFocus(layout: ExplodeLayout, focus: Focus, view: View): { viewport: Viewport; rect: Rect } {
  const element = focus.id ? elementOf(layout, focus.id) : undefined;
  if (focus.level === "element" && element) return { viewport: frameFor(element, element.kind, view, layout.world), rect: element };
  const section = layout.sections[focus.section ?? element?.section ?? -1];
  if (focus.level === "section" && section) return { viewport: frameFor(section, "section", view, layout.world), rect: section };
  const world = layout.sections.length ? union(layout.sections) : layout.world;
  return { viewport: frameFor(world, "whole", view, layout.world), rect: world };
}

// Next/previous snap stop in reading order (parts, each followed by its artefacts). From the map or a
// section, forward enters at its first element.
export function stepFocus(layout: ExplodeLayout, focus: Focus, by: 1 | -1): Focus {
  const { order } = layout;
  if (!order.length) return { level: "note" };
  let at = focus.level === "element" && focus.id ? order.indexOf(focus.id) : -1;
  if (at < 0) {
    const section = focus.level === "section" ? focus.section ?? 0 : 0;
    const first = order.findIndex(id => elementOf(layout, id)?.section === section);
    return { level: "element", id: order[by > 0 ? Math.max(0, first) : Math.max(0, first - 1)] };
  }
  at = Math.min(order.length - 1, Math.max(0, at + by));
  return { level: "element", id: order[at] };
}

// Wheel out: element → its section → the whole note. Wheel in: back down the same path.
export function zoomFocus(layout: ExplodeLayout, focus: Focus, out: boolean): Focus {
  const element = focus.id ? elementOf(layout, focus.id) : undefined;
  const section = focus.section ?? element?.section ?? 0;
  if (out) return focus.level === "element" ? { level: "section", section, id: focus.id } : { level: "note", section, id: focus.id };
  if (focus.level === "note") return { level: "section", section, id: focus.id };
  if (focus.level === "section") {
    if (element?.section === section) return { level: "element", id: element.id };
    return stepFocus(layout, { level: "section", section }, 1);
  }
  return focus;
}
