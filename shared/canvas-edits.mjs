// One agent verb on a JSON Canvas board: add a card, a connection or a group. Pure: board in, board out.
import { CanvasError, addEdge, addNode, canvasIds, canvasNodes, groupNodes, newCanvasId, snapToGrid, validCanvasColor } from "./json-canvas.mjs";

const cardSize = { width: 260, height: 140 }, gap = 40;
const idPattern = /^[A-Za-z0-9_-]{1,64}$/;

function freshId(canvas, wanted) {
  if (wanted === undefined) return newCanvasId(canvasIds(canvas));
  if (typeof wanted !== "string" || !idPattern.test(wanted)) throw new CanvasError("Use a short id of letters, digits, _ or -.");
  return wanted;
}

// A card with no spot goes under everything already on the board, so agent cards never cover the user's.
function nextSpot(canvas) {
  const nodes = canvasNodes(canvas);
  if (!nodes.length) return { x: 0, y: 0 };
  return { x: snapToGrid(Math.min(...nodes.map(node => node.x))), y: snapToGrid(Math.max(...nodes.map(node => node.y + node.height)) + gap) };
}

export function canvasEdit(canvas, edit) {
  if (!edit || typeof edit !== "object") throw new CanvasError("Name a board edit.");
  if (edit.kind === "card") {
    const sources = ["text", "file", "url"].filter(key => typeof edit[key] === "string" && edit[key].trim());
    if (sources.length !== 1) throw new CanvasError("A card needs exactly one of text, file or url.");
    const spot = nextSpot(canvas);
    const node = {
      id: freshId(canvas, edit.id),
      type: sources[0] === "url" ? "link" : sources[0],
      x: Number.isFinite(edit.x) ? edit.x : spot.x, y: Number.isFinite(edit.y) ? edit.y : spot.y,
      width: Number.isFinite(edit.width) ? edit.width : cardSize.width, height: Number.isFinite(edit.height) ? edit.height : cardSize.height,
    };
    if (sources[0] === "text") node.text = edit.text;
    if (sources[0] === "url") node.url = edit.url.trim();
    if (sources[0] === "file") {
      const [file, heading] = edit.file.trim().split(/#(.*)/s);
      node.file = file;
      if (heading) node.subpath = `#${heading}`;
    }
    if (edit.color !== undefined) {
      if (!validCanvasColor(edit.color)) throw new CanvasError("A card colour is 1-6 or #rrggbb.");
      node.color = edit.color;
    }
    return { canvas: addNode(canvas, node), id: node.id };
  }
  if (edit.kind === "edge") {
    const edge = { id: freshId(canvas, edit.id), fromNode: String(edit.from ?? ""), toNode: String(edit.to ?? ""), toEnd: "arrow" };
    if (typeof edit.label === "string" && edit.label.trim()) edge.label = edit.label.trim();
    const next = addEdge(canvas, edge);
    return { canvas: next, id: next === canvas ? null : edge.id };
  }
  if (edit.kind === "group") {
    const ids = Array.isArray(edit.nodes) ? edit.nodes : [];
    const known = new Set(canvasNodes(canvas).map(node => node.id));
    const missing = ids.filter(id => !known.has(id));
    if (!ids.length || missing.length) throw new CanvasError(missing.length ? `No card ${missing[0]} on this board.` : "Name the cards to group.");
    const { canvas: next, group } = groupNodes(canvas, ids, { id: freshId(canvas, edit.id), label: typeof edit.label === "string" ? edit.label.trim() : undefined });
    return { canvas: next, id: group.id };
  }
  throw new CanvasError("A board edit is a card, an edge or a group.");
}

// A prepared board (cards with relative spots, then arrows) as edits on this board: cards it already holds stay where
// the user put them; new ones land under everything, or beside the key card when it is already there.
export function boardPlanEdits(canvas, plan) {
  const nodes = new Map(canvasNodes(canvas).map(node => [node.id, node]));
  const root = plan.cards[0] && nodes.get(plan.cards[0].id);
  const base = root ? { x: root.x - plan.cards[0].x, y: root.y - plan.cards[0].y } : nextSpot(canvas);
  const edits = plan.cards.filter(card => !nodes.has(card.id)).map(({ x, y, ...card }) => ({ kind: "card", ...card, x: base.x + x, y: base.y + y }));
  return [...edits, ...plan.edges.map(edge => ({ kind: "edge", ...edge }))];
}
