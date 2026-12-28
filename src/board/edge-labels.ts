// Where the words on a line between two cards can be read.
import { getBezierPath, Position } from "@xyflow/react";
import { isScrap, nearestSides } from "../../shared/board-notes.mjs";
import { canvasEdges, canvasNodes, type CanvasEdge, type CanvasNode, type JsonCanvas } from "../../shared/json-canvas.mjs";

type Box = Pick<CanvasNode, "x" | "y" | "width" | "height">;
export type LabelSpot = Box & { lift: number };
const positions = { top: Position.Top, right: Position.Right, bottom: Position.Bottom, left: Position.Left };
const handle = (box: Box, side: keyof typeof positions) => ({
  x: side === "left" ? box.x : side === "right" ? box.x + box.width : box.x + box.width / 2,
  y: side === "top" ? box.y : side === "bottom" ? box.y + box.height : box.y + box.height / 2,
});
// The label's font is 10 px. A full-width character takes all of it, any other at most about 6.
const widthOf = (label: string) => [...label].reduce((sum, letter) => sum + (letter > "\u2e7f" ? 10 : 6), 8);
const height = 20, step = 10, furthest = 400;
const lifts = Array.from({ length: furthest / step + 1 }, (_, at) => [-at * step, at * step]).flat();
const apart = (a: Box, b: Box) => a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;

/** Yarn's path and its middle: a string pinned at both ends sags under its own weight. */
export function yarnPath(from: { x: number; y: number }, to: { x: number; y: number }): [path: string, x: number, y: number] {
  const sag = Math.min(90, Math.hypot(to.x - from.x, to.y - from.y) * 0.2), x = (from.x + to.x) / 2, y = (from.y + to.y) / 2;
  return [`M ${from.x} ${from.y} Q ${x} ${y + sag} ${to.x} ${to.y}`, x, y + sag / 2];
}

/** The box each label stands in and how far it moves up or down from the middle of its line. Cards are drawn over the
    lines, so a label moves only when a card or an earlier label would cover it there. */
export function labelSpots(canvas: JsonCanvas, labelOf: (edge: CanvasEdge) => string | undefined, corcho = false): ReadonlyMap<string, LabelSpot> {
  const cards = new Map(canvasNodes(canvas).filter(node => !isScrap(node) && [node.x, node.y, node.width, node.height].every(Number.isFinite)).map(node => [node.id, node]));
  // A group is drawn under the lines. The number Play gives a card stands over its top edge.
  const taken: Box[] = [...cards.values()].filter(node => node.type !== "group").map(({ x, y, width, height }) => ({ x, y: y - 12, width, height: height + 16 }));
  const spots = new Map<string, LabelSpot>();
  for (const edge of canvasEdges(canvas)) {
    const label = labelOf(edge), from = cards.get(edge.fromNode), to = cards.get(edge.toNode);
    if (!label || !from || !to) continue;
    const [near, far] = nearestSides(from, to), fromSide = edge.fromSide ?? near, toSide = edge.toSide ?? far, start = handle(from, fromSide), end = handle(to, toSide);
    const curve = () => getBezierPath({ sourceX: start.x, sourceY: start.y, sourcePosition: positions[fromSide], targetX: end.x, targetY: end.y, targetPosition: positions[toSide] });
    const [, x, y] = corcho ? yarnPath(start, end) : curve(), width = widthOf(label), box = { x: x - width / 2, y: y - height / 2, width, height };
    const lift = lifts.find(by => taken.every(other => apart({ ...box, y: box.y + by }, other))) ?? 0, spot = { ...box, y: box.y + lift, lift };
    taken.push(spot);
    spots.set(edge.id, spot);
  }
  return spots;
}
