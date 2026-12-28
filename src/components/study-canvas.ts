import {
  addNode, canvasIds, canvasLimits, canvasNodes, newCanvasId,
  type CanvasNode, type JsonCanvas,
} from "../../shared/json-canvas.mjs";
import { isOpenNote, isScrap, isScraps } from "../../shared/board-notes.mjs";

const sourceKey = "x-omarkie-estudio";
const width = 480, gap = 60, laneStep = width + gap;

export interface StudySnapshot { file: string; text: string }

export interface Rect { x: number; y: number; width: number; height: number }

// A new card lands on the free spot nearest the wanted one, so cards added in a row never pile up.
// With a view, the card stays inside it and clear of the board's own tools; a view too small or too full falls back to anywhere.
export function openSpot(canvas: JsonCanvas, wanted: Rect, view?: { within: Rect; avoid: Rect[] }) {
  const { width, height } = wanted;
  const nodes = canvasNodes(canvas), cards: Rect[] = nodes.filter(node => node.type !== "group" && !isScrap(node)), open = nodes.filter(isOpenNote);
  const holds = (node: Rect, x: number, y: number) => x >= node.x && x <= node.x + node.width && y >= node.y && y <= node.y + node.height;
  const gap = canvasLimits.grid, step = canvasLimits.grid * 2;
  const clear = (left: number, top: number, rects: Rect[]) => !rects.some(node => left < node.x + node.width + gap && node.x < left + width + gap && top < node.y + node.height + gap && node.y < top + height + gap);
  // A card asked for inside an open note lands wholly inside it; any other stays off it, so no card straddles a note's edge.
  const offNotes = (left: number, top: number) => open.every(note => clear(left, top, [note])
    || holds(note, wanted.x + width / 2, wanted.y + height / 2) && holds(note, left, top) && holds(note, left + width, top + height));
  const free = (left: number, top: number) => clear(left, top, cards) && offNotes(left, top);
  const search = (x: number, y: number, fits: (left: number, top: number) => boolean) => {
    for (let ring = 0; ring <= 40; ring++) {
      const spots: [number, number][] = [];
      for (let dx = -ring; dx <= ring; dx++) for (let dy = -ring; dy <= ring; dy++) if (Math.max(Math.abs(dx), Math.abs(dy)) === ring) spots.push([dx, dy]);
      spots.sort((a, b) => Math.hypot(...a) - Math.hypot(...b));
      for (const [dx, dy] of spots) if (fits(x + dx * step, y + dy * step)) return { x: x + dx * step, y: y + dy * step };
    }
    return null;
  };
  if (view) {
    const { within } = view, snap = (value: number) => Math.round(value / canvasLimits.grid) * canvasLimits.grid;
    const left = Math.ceil(within.x / canvasLimits.grid) * canvasLimits.grid, top = Math.ceil(within.y / canvasLimits.grid) * canvasLimits.grid;
    const right = Math.floor((within.x + within.width - width) / canvasLimits.grid) * canvasLimits.grid, bottom = Math.floor((within.y + within.height - height) / canvasLimits.grid) * canvasLimits.grid;
    if (left <= right && top <= bottom) {
      const inside = (x: number, y: number) => x >= left && x <= right && y >= top && y <= bottom;
      const spot = search(Math.min(right, Math.max(left, snap(wanted.x))), Math.min(bottom, Math.max(top, snap(wanted.y))),
        (x, y) => inside(x, y) && free(x, y) && clear(x, y, view.avoid));
      if (spot) return spot;
    }
  }
  return search(wanted.x, wanted.y, free) ?? { x: wanted.x, y: wanted.y };
}

export function studySource(node: CanvasNode) {
  const file = node[sourceKey];
  return node.type === "text" && typeof file === "string" && file ? file : undefined;
}

export function placeStudySheet(canvas: JsonCanvas, { file, text }: StudySnapshot) {
  const lanes = [0, 0, 0];
  for (const node of canvasNodes(canvas)) {
    if (studySource(node) === file) return { canvas, id: node.id };
    if (isScrap(node) || isScraps(node)) continue;
    for (let lane = 0; lane < lanes.length; lane++) {
      const left = lane * laneStep;
      if (node.x < left + width + gap && left < node.x + node.width + gap)
        lanes[lane] = Math.max(lanes[lane], node.y + node.height + gap);
    }
  }
  const bottom = Math.min(...lanes);
  const y = Math.ceil(bottom / canvasLimits.grid) * canvasLimits.grid;
  if (y > canvasLimits.coordinate) throw new Error("There is no room to place this study sheet.");
  const x = lanes.indexOf(bottom) * laneStep;
  let rows = 1, column = 0;
  for (let index = 0; index < text.length && rows < 24; index++) {
    if (text.charCodeAt(index) === 10 || ++column === 64) { rows++; column = 0; }
  }
  const height = Math.min(540, Math.max(200, Math.ceil((rows * 18 + 64) / canvasLimits.grid) * canvasLimits.grid));
  const id = newCanvasId(canvasIds(canvas));
  return { canvas: addNode(canvas, { id, type: "text", text, x, y, width, height, color: "6", [sourceKey]: file }), id };
}
