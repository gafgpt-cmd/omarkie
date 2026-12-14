import type { GlassAnchor } from "./anchor-map";
import type { GlassMagnet } from "./glass-model";
import { curveToBezier } from "points-on-curve/lib/curve-to-bezier.js";
import {
  arrowColors, arrowHeads, arrowStyles, validArrowBends, validArrowDepth, validArrowEnd,
  type ArrowBend, type ArrowColor, type ArrowEnd, type ArrowHead, type ArrowSpot, type ArrowStyle, type ArrowWord,
} from "../../shared/glass-marks.mjs";

// G8 arrows: pure geometry, so the renderer only draws and the unit test can prove the route.
export interface Box { x: number; y: number; width: number; height: number }
export interface Point { x: number; y: number }
export interface EndMark extends Box { name?: string; point?: Point }

export interface ArrowMark {
  id: string;
  from: ArrowEnd;
  to: ArrowEnd;
  style: ArrowStyle;
  color: ArrowColor;
  head: ArrowHead;
  label: string;
  bends?: ArrowBend[];
  depth?: number;
}

export interface ArrowRoute {
  id: string;
  d: string;
  head: string;
  filled: boolean;
  from: Point;
  to: Point;
  label: Point;
  bends: Point[];
  span: { left: number; right: number };
}

// How a path bends: points it passes through (straight, curved), or how deep a U dips or a C stands off.
export interface ArrowShape { bends?: readonly ArrowBend[]; depth?: number; span?: { left: number; right: number } }

export interface Jump {
  far: "from" | "to";
  direction: "up" | "down";
  point: Point;
}

export const arrowDefaults = { style: "straight" as ArrowStyle, color: "ink" as ArrowColor, head: "solid" as ArrowHead, labelLimit: 240 };

export function arrowFromMagnet(magnet: GlassMagnet): ArrowMark | undefined {
  if (magnet.kind !== "arrow") return;
  const { fields } = magnet;
  if (!validArrowEnd(fields.from) || !validArrowEnd(fields.to)) return;
  const style = arrowStyles.find(value => value === fields.style) ?? arrowDefaults.style;
  const color = arrowColors.find(value => value === fields.color) ?? arrowDefaults.color;
  const head = arrowHeads.find(value => value === fields.head) ?? arrowDefaults.head;
  return { id: magnet.id, from: fields.from as ArrowEnd, to: fields.to as ArrowEnd, style, color, head,
    label: typeof fields.label === "string" ? fields.label : "",
    ...(validArrowBends(fields.bends) && fields.bends.length ? { bends: fields.bends } : {}),
    ...(validArrowDepth(fields.depth) ? { depth: fields.depth } : {}) };
}

export function arrowFields(arrow: ArrowMark): Record<string, unknown> {
  return { kind: "arrow", from: arrow.from, to: arrow.to, style: arrow.style, color: arrow.color, head: arrow.head, label: arrow.label,
    ...(arrow.bends?.length ? { bends: arrow.bends } : {}), ...(arrow.depth !== undefined ? { depth: arrow.depth } : {}) };
}

const arrowDepths = { u: 22, c: 28 };

// A bend point is stored along and across the from-to line, so it moves and scales with its ends.
export function bendPoint(from: Point, to: Point, bend: ArrowBend): Point {
  const dx = to.x - from.x, dy = to.y - from.y;
  return { x: from.x + dx * bend.t - dy * bend.n, y: from.y + dy * bend.t + dx * bend.n };
}

export function bendOf(from: Point, to: Point, point: Point): ArrowBend {
  const dx = to.x - from.x, dy = to.y - from.y, length = dx * dx + dy * dy;
  if (!length) return { t: 0.5, n: 0 };
  const rx = point.x - from.x, ry = point.y - from.y;
  const part = (value: number) => Math.round(Math.min(4, Math.max(-4, value)) * 10_000) / 10_000;
  return { t: part((rx * dx + ry * dy) / length), n: part((ry * dx - rx * dy) / length) };
}

// Dragging the U or C handle sets its depth: below or above the ends for a U, left or right of the text for a C.
export function depthAt(style: ArrowStyle, from: Point, to: Point, span: { left: number; right: number }, at: Point): number {
  const clampDepth = (value: number) => Math.round(Math.min(400, Math.max(-400, value)));
  if (style === "c") {
    const left = Math.min(span.left, from.x, to.x), right = Math.max(span.right, from.x, to.x);
    if (at.x > right) return clampDepth(-(at.x - right));
    return clampDepth(Math.max(6, left - at.x));
  }
  const low = Math.max(from.y, to.y), high = Math.min(from.y, to.y);
  if (at.y < high) return clampDepth(Math.min(-6, at.y - high));
  return clampDepth(Math.max(6, at.y - low));
}

// The arrow touches the box edge, never its centre: an arrowhead sits on the paragraph, not over its words.
export function edgePoint(box: Box, toward: Point): Point {
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  const dx = toward.x - cx, dy = toward.y - cy;
  if (!dx && !dy) return { x: cx, y: cy };
  const tx = dx ? box.width / 2 / Math.abs(dx) : Infinity;
  const ty = dy ? box.height / 2 / Math.abs(dy) : Infinity;
  const t = Math.min(tx, ty, 1);
  return { x: cx + dx * t, y: cy + dy * t };
}

function bezier(from: Point, to: Point, bend: number) {
  const dx = to.x - from.x, dy = to.y - from.y;
  const length = Math.hypot(dx, dy);
  if (!length) return null;
  const nx = -dy / length, ny = dx / length;
  const offset = Math.sign(bend) * Math.min(Math.abs(bend), length * 0.22);
  return {
    c1: { x: from.x + dx * 0.32 + nx * offset, y: from.y + dy * 0.32 + ny * offset },
    c2: { x: from.x + dx * 0.68 + nx * offset, y: from.y + dy * 0.68 + ny * offset },
  };
}

type Path = { d: string; end: Point; angle: number; mid: Point };

// Straight bends are sharp corners; curved bends pass smoothly through every point, with the same
// Catmull-Rom to Bezier step rough.js uses to draw Excalidraw's curved arrows.
function throughPoints(points: Point[], style: ArrowStyle): Path {
  const at = (point: Point) => `${round(point.x)} ${round(point.y)}`;
  const last = points[points.length - 1], mid = points[Math.floor(points.length / 2)];
  if (style !== "curved") {
    const before = points[points.length - 2];
    return { d: `M ${points.map(at).join(" L ")}`, end: last, angle: Math.atan2(last.y - before.y, last.x - before.x), mid };
  }
  if (points.length === 3) {
    const [start, through, end] = points;
    const control = { x: 2 * through.x - (start.x + end.x) / 2, y: 2 * through.y - (start.y + end.y) / 2 };
    return { d: `M ${at(start)} Q ${at(control)} ${at(end)}`, end, angle: Math.atan2(end.y - control.y, end.x - control.x), mid: through };
  }
  const bezier = curveToBezier(points.map(point => [point.x, point.y] as [number, number]));
  let d = `M ${at(points[0])}`;
  for (let index = 1; index + 2 < bezier.length; index += 3)
    d += ` C ${bezier.slice(index, index + 3).map(([x, y]) => at({ x, y })).join(" ")}`;
  const [cx, cy] = bezier[bezier.length - 2];
  return { d, end: last, angle: Math.atan2(last.y - cy, last.x - cx), mid };
}

// A U dips under (or over) both ends like a slur; it can join words on different rows.
function uPath(from: Point, to: Point, depth: number): Path {
  const base = depth >= 0 ? Math.max(from.y, to.y) : Math.min(from.y, to.y);
  const bottom = base + depth, control = (bottom - (from.y + to.y) / 8) / 0.75;
  const c2 = { x: to.x, y: control };
  return { d: `M ${round(from.x)} ${round(from.y)} C ${round(from.x)} ${round(control)} ${round(c2.x)} ${round(c2.y)} ${round(to.x)} ${round(to.y)}`,
    end: to, angle: Math.atan2(to.y - c2.y, to.x - c2.x) || (depth >= 0 ? -Math.PI / 2 : Math.PI / 2), mid: { x: (from.x + to.x) / 2, y: bottom } };
}

// A C leaves the text sideways, runs down the margin and comes back in, joining rows or paragraphs.
function cPath(from: Point, to: Point, depth: number, span: { left: number; right: number }): Path {
  const side = depth >= 0 ? -1 : 1;
  const margin = depth >= 0 ? Math.min(span.left, from.x, to.x) - depth : Math.max(span.right, from.x, to.x) - depth;
  const down = to.y >= from.y ? 1 : -1, radius = Math.min(12, Math.abs(to.y - from.y) / 2, Math.abs(depth));
  const inner = margin - side * radius;
  const at = (x: number, y: number) => `${round(x)} ${round(y)}`;
  const d = `M ${at(from.x, from.y)} L ${at(inner, from.y)} Q ${at(margin, from.y)} ${at(margin, from.y + down * radius)}`
    + ` L ${at(margin, to.y - down * radius)} Q ${at(margin, to.y)} ${at(inner, to.y)} L ${at(to.x, to.y)}`;
  return { d, end: to, angle: to.x === inner ? (down > 0 ? Math.PI / 2 : -Math.PI / 2) : Math.atan2(0, to.x - inner),
    mid: { x: margin, y: (from.y + to.y) / 2 } };
}

export function arrowPath(from: Point, to: Point, style: ArrowStyle, shape: ArrowShape = {}, bend = 56): Path {
  if (style === "u") return uPath(from, to, shape.depth ?? arrowDepths.u);
  if (style === "c") return cPath(from, to, shape.depth ?? arrowDepths.c, shape.span ?? { left: Math.min(from.x, to.x), right: Math.max(from.x, to.x) });
  if (shape.bends?.length) return throughPoints([from, ...shape.bends.map(item => bendPoint(from, to, item)), to], style);
  const mid = midpoint(from, to, style, bend);
  if (style === "curved") {
    const curve = bezier(from, to, bend);
    if (curve) {
      const angle = Math.atan2(to.y - curve.c2.y, to.x - curve.c2.x);
      return {
        d: `M ${round(from.x)} ${round(from.y)} C ${round(curve.c1.x)} ${round(curve.c1.y)} ${round(curve.c2.x)} ${round(curve.c2.y)} ${round(to.x)} ${round(to.y)}`,
        end: to, angle, mid,
      };
    }
  }
  return { d: `M ${round(from.x)} ${round(from.y)} L ${round(to.x)} ${round(to.y)}`, end: to, angle: Math.atan2(to.y - from.y, to.x - from.x), mid };
}

// A head is a triangle (solid), two strokes (open) or nothing.
export function headPath(tip: Point, angle: number, head: ArrowHead, size = 9): string {
  if (head === "none") return "";
  const wing = 0.5, back = { x: tip.x - Math.cos(angle) * size, y: tip.y - Math.sin(angle) * size };
  const left = { x: back.x + Math.cos(angle + Math.PI / 2 - wing) * size * 0.62, y: back.y + Math.sin(angle + Math.PI / 2 - wing) * size * 0.62 };
  const right = { x: back.x + Math.cos(angle - Math.PI / 2 + wing) * size * 0.62, y: back.y + Math.sin(angle - Math.PI / 2 + wing) * size * 0.62 };
  if (head === "open") return `M ${round(left.x)} ${round(left.y)} L ${round(tip.x)} ${round(tip.y)} L ${round(right.x)} ${round(right.y)}`;
  return `M ${round(tip.x)} ${round(tip.y)} L ${round(left.x)} ${round(left.y)} L ${round(right.x)} ${round(right.y)} Z`;
}

export function midpoint(from: Point, to: Point, style: ArrowStyle, bend = 44): Point {
  if (style !== "curved") return { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
  const dx = to.x - from.x, dy = to.y - from.y, length = Math.hypot(dx, dy);
  if (!length) return from;
  const nx = -dy / length, ny = dx / length, offset = Math.sign(bend) * Math.min(Math.abs(bend), length * 0.22);
  return { x: (from.x + to.x) / 2 + nx * offset * 0.75, y: (from.y + to.y) / 2 + ny * offset * 0.75 };
}

// A pinned end (word, corner, edge or free spot) is used as is; an unpinned end meets its box edge.
export function routeArrow(arrow: ArrowMark, fromBox: EndMark, toBox: EndMark): ArrowRoute {
  const rawFrom = fromBox.point ?? { x: fromBox.x + fromBox.width / 2, y: fromBox.y + fromBox.height / 2 };
  const rawTo = toBox.point ?? { x: toBox.x + toBox.width / 2, y: toBox.y + toBox.height / 2 };
  const from = fromBox.point ?? sideFor(arrow, fromBox) ?? edgePoint(fromBox, rawTo), to = toBox.point ?? sideFor(arrow, toBox) ?? edgePoint(toBox, rawFrom);
  const span = { left: Math.min(fromBox.x, toBox.x), right: Math.max(fromBox.x + fromBox.width, toBox.x + toBox.width) };
  const path = arrowPath(from, to, arrow.style, { bends: arrow.bends, depth: arrow.depth, span });
  const bent = arrow.style === "u" || arrow.style === "c" || !!arrow.bends?.length;
  return { id: arrow.id, d: path.d, head: headPath(path.end, path.angle, arrow.head), filled: arrow.head === "solid",
    from, to, label: bent ? path.mid : midpoint(from, to, arrow.style), span,
    bends: arrow.style === "u" || arrow.style === "c" ? [] : (arrow.bends ?? []).map(bend => bendPoint(from, to, bend)) };
}

// An unpinned U end sits under (or over) its box; an unpinned C end on the margin side.
function sideFor(arrow: ArrowMark, box: Box): Point | undefined {
  const flip = (arrow.depth ?? 1) < 0;
  if (arrow.style === "u") return { x: box.x + box.width / 2, y: flip ? box.y : box.y + box.height };
  if (arrow.style === "c") return { x: flip ? box.x + box.width : box.x, y: box.y + box.height / 2 };
}

// A long arrow whose other end is off-screen becomes a connector to a jump chip on the visible end.
export function jumpFor(view: { top: number; height: number }, ends: { from: Point; to: Point }, margin = 24): Jump | null {
  const bottom = view.top + view.height;
  const inside = (point: Point) => point.y >= view.top + margin && point.y <= bottom - margin;
  const fromIn = inside(ends.from), toIn = inside(ends.to);
  if (fromIn === toIn) return null;
  const visible = fromIn ? ends.from : ends.to, far = fromIn ? ends.to : ends.from;
  const travel = far.y < view.top ? "up" as const : "down" as const;
  return { far: fromIn ? "to" : "from", direction: travel,
    point: { x: visible.x, y: Math.min(Math.max(visible.y, view.top + 18), bottom - 18) } };
}

export interface ArrowEndContext {
  line(anchor: GlassAnchor): number | null;
  elementAt(line: number, id?: string): EndMark | undefined;
  magnet(id: string): EndMark | undefined;
  word?(line: number, id: string, word: ArrowWord): Box | undefined;
}

function spotIn(box: Box, at: ArrowSpot): Point {
  return { x: box.x + box.width * at.x, y: box.y + box.height * at.y };
}

export type ArrowSnap = "corner" | "edge" | "center" | "word" | "free";

const edgeSpots: readonly (readonly [number, number, ArrowSnap])[] = [
  [0, 0, "corner"], [0.5, 0, "edge"], [1, 0, "corner"], [0, 0.5, "edge"],
  [1, 0.5, "edge"], [0, 1, "corner"], [0.5, 1, "edge"], [1, 1, "corner"],
];

// Corners and edge midpoints pull the end within `radius`; anywhere else the end stays where it was pressed.
export function snapSpot(box: Box, at: Point, radius = 8, center = true): { at: ArrowSpot; point: Point; snap: ArrowSnap } {
  let best: { at: ArrowSpot; point: Point; snap: ArrowSnap; distance: number } | undefined;
  const spots = center ? [...edgeSpots, [0.5, 0.5, "center"] as const] : edgeSpots;
  for (const [x, y, snap] of spots) {
    const point = spotIn(box, { x, y }), distance = Math.hypot(point.x - at.x, point.y - at.y);
    if (distance <= radius && (!best || distance < best.distance)) best = { at: { x, y }, point, snap, distance };
  }
  if (best) return { at: best.at, point: best.point, snap: best.snap };
  return { at: fractionIn(box, at), point: at, snap: "free" };
}

export function fractionIn(box: Box, at: Point): ArrowSpot {
  const part = (value: number, size: number) => size > 0 ? Math.round(Math.min(1, Math.max(0, value / size)) * 10_000) / 10_000 : 0.5;
  return { x: part(at.x - box.x, box.width), y: part(at.y - box.y, box.height) };
}

// Both ends stay anchored: an element end re-finds its paragraph, a magnet end reads the magnet's box.
// A word end re-finds its word in the reflowed text; a spot end keeps its place relative to the box.
export function resolveArrowEnd(end: ArrowEnd, context: ArrowEndContext): EndMark | undefined {
  if (end.kind === "magnet") {
    const box = context.magnet(end.magnet);
    return box && end.at ? { ...box, point: spotIn(box, end.at) } : box;
  }
  const line = context.line(end.anchor);
  if (line === null) return;
  const box = context.elementAt(line, end.element);
  if (!box) return;
  if (end.word) {
    const word = context.word?.(line, end.element, end.word);
    return word ? { ...box, point: spotIn(word, end.at ?? { x: 0.5, y: 0.5 }) } : box;
  }
  return end.at ? { ...box, point: spotIn(box, end.at) } : box;
}

export function routeArrows(arrows: readonly ArrowMark[], context: ArrowEndContext): { routes: ArrowRoute[]; orphans: string[] } {
  const routes: ArrowRoute[] = [], orphans: string[] = [], lines = new Map<string, number | null>();
  const line = (anchor: GlassAnchor) => {
    const key = JSON.stringify(anchor.landmarks);
    if (!lines.has(key)) lines.set(key, context.line(anchor));
    return lines.get(key) ?? null;
  };
  const ends = { ...context, line };
  for (const arrow of arrows) {
    const from = resolveArrowEnd(arrow.from, ends), to = resolveArrowEnd(arrow.to, ends);
    if (!from || !to) { orphans.push(arrow.id); continue; }
    routes.push(routeArrow(arrow, from, to));
  }
  return { routes, orphans };
}

export function arrowDistanceOpacity(from: Point, to: Point): number {
  const distance = Math.hypot(to.x - from.x, to.y - from.y);
  if (distance <= 240) return 1;
  return Number(Math.max(0.22, 1 - ((distance - 240) / 1560) * 0.78).toFixed(2));
}

function round(value: number) {
  return Math.round(value * 10) / 10;
}
