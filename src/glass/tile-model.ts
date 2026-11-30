// Glass tiles: one clear square of "ice" per block. A tile only becomes a magnet once the reader moves,
// sizes, turns or fuses it; a plain tile is drawn from the block it covers and costs no storage.
import type { GlassAnchor } from "./anchor-map";
import { anchorFrom } from "./glass-state.ts";
import type { GlassMagnet } from "./glass-model";

export const tileDefaults = { padX: 10, padY: 4, min: 24, shift: 4_000, turn: 45, gap: 48, nudge: 8, step: 400, near: 800 } as const;
export const glassTilesKey = "omarkie-glass-tiles";
export const glassTilesEvent = "omarkie:glass-tiles";

export interface TileMark {
  id: string;
  anchor: GlassAnchor;
  dx: number;
  dy: number;
  dw: number;
  dh: number;
  rotate: number;
  fuse: boolean;
}

export interface TileRect { line: number; x: number; y: number; w: number; h: number }

export interface TileBox {
  key: string;
  line: number;
  lines: number[];
  x: number;
  y: number;
  w: number;
  h: number;
  dx: number;
  dy: number;
  dw: number;
  dh: number;
  rotate: number;
  fuse: boolean;
  id?: string;
}

const number = (value: unknown, min: number, max: number) =>
  typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : 0;

export function tileFromMagnet(magnet: GlassMagnet): TileMark | undefined {
  const { fields } = magnet, anchor = anchorFrom(fields.anchor);
  if (!anchor?.landmarks.length) return;
  return { id: magnet.id, anchor, dx: number(fields.dx, -tileDefaults.shift, tileDefaults.shift), dy: number(fields.dy, -tileDefaults.shift, tileDefaults.shift),
    dw: number(fields.dw, -tileDefaults.shift, tileDefaults.shift), dh: number(fields.dh, -tileDefaults.shift, tileDefaults.shift),
    rotate: number(fields.rotate, -tileDefaults.turn, tileDefaults.turn), fuse: fields.fuse === true };
}

export function tileFields(tile: TileMark): Record<string, unknown> {
  return { kind: "tile", anchor: tile.anchor, dx: tile.dx, dy: tile.dy, dw: tile.dw, dh: tile.dh, rotate: tile.rotate, fuse: tile.fuse };
}

export function newTileId() {
  return `t-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

// A tile that says nothing the block does not already say is a plain tile again.
export function plainTile(tile: Pick<TileMark, "dx" | "dy" | "dw" | "dh" | "rotate" | "fuse">) {
  return !tile.dx && !tile.dy && !tile.dw && !tile.dh && !tile.rotate && !tile.fuse;
}

// Blocks in page order become tiles; a fused tile swallows the next block into one sheet, as long as
// the two sit close enough to read as one piece of ice. The first tile of a sheet carries its shape.
export function tileBoxes(rects: readonly TileRect[], marks: ReadonlyMap<number, TileMark>): TileBox[] {
  const sorted = [...rects].sort((left, right) => left.line - right.line);
  const boxes: TileBox[] = [];
  for (let at = 0; at < sorted.length; at++) {
    const first = sorted[at], mark = marks.get(first.line);
    let left = first.x, top = first.y, right = first.x + first.w, bottom = first.y + first.h;
    const lines = [first.line];
    let joining = mark?.fuse === true;
    while (joining && at + 1 < sorted.length) {
      const next = sorted[at + 1];
      if (next.y - bottom > tileDefaults.gap) break;
      at += 1;
      lines.push(next.line);
      left = Math.min(left, next.x); top = Math.min(top, next.y);
      right = Math.max(right, next.x + next.w); bottom = Math.max(bottom, next.y + next.h);
      joining = marks.get(next.line)?.fuse === true;
    }
    const w = Math.max(tileDefaults.min, right - left + tileDefaults.padX * 2 + (mark?.dw ?? 0));
    const h = Math.max(tileDefaults.min, bottom - top + tileDefaults.padY * 2 + (mark?.dh ?? 0));
    boxes.push({ key: `tile-${first.line}`, line: first.line, lines, x: Math.round(left - tileDefaults.padX + (mark?.dx ?? 0)),
      y: Math.round(top - tileDefaults.padY + (mark?.dy ?? 0)), w: Math.round(w), h: Math.round(h), dx: mark?.dx ?? 0, dy: mark?.dy ?? 0, dw: mark?.dw ?? 0, dh: mark?.dh ?? 0,
      rotate: mark?.rotate ?? 0, fuse: mark?.fuse === true, ...(mark ? { id: mark.id } : {}) });
  }
  return boxes;
}

// Which sheet a point lands on; the top-most (last painted) tile wins where two overlap.
export function tileAt(boxes: readonly TileBox[], point: { x: number; y: number }) {
  for (let at = boxes.length - 1; at >= 0; at--) {
    const box = boxes[at];
    if (point.x >= box.x && point.x <= box.x + box.w && point.y >= box.y && point.y <= box.y + box.h) return box;
  }
  return undefined;
}

// The band of page drawn as ice: the view plus a margin, snapped to steps so scrolling within a step
// changes nothing and React re-renders the tiles only when a step is crossed.
export function tileBand(view: { top: number; height: number }) {
  const { step, near } = tileDefaults, top = Math.floor(view.top / step) * step;
  return `${top - near}:${top + view.height + step + near}`;
}

export function tilesInBand(boxes: readonly TileBox[], band: string) {
  const [from, to] = band.split(":").map(Number);
  return boxes.filter(box => box.y + box.h >= from && box.y <= to);
}

export function readGlassTiles(): boolean {
  try { return localStorage.getItem(glassTilesKey) === "on"; } catch { return false; }
}

export function writeGlassTiles(on: boolean) {
  try { localStorage.setItem(glassTilesKey, on ? "on" : "off"); } catch { /* the toggle still holds for this window */ }
  window.dispatchEvent(new CustomEvent(glassTilesEvent, { detail: on }));
}
