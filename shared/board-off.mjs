// Note parts and marks the reader took off a note's board. The list lives in the board file, so filling the board
// again skips them, and each entry keeps its card and connections, so Bring back returns the card itself.
import { cardLink, sentWords } from "./board-links.mjs";
import { addEdge, addNode, canvasEdges, canvasIds, canvasNodes, inspectCanvas, newCanvasId, removeItems } from "./json-canvas.mjs";
import { clipKey } from "./papercut.mjs";

export const takenOffKey = "x-omarkie-taken-off";
// The part or mark of the note a card stands for.
export const partIdKey = "x-omarkie-explode-id";
// The ink strokes a drawing on the board holds.
export const partStrokesKey = "x-omarkie-explode-strokes";

// Set while the paragraph a card stands for is not in the note.
export const goneKey = "x-omarkie-gone";

/** Every key a card stands for: its own, each stroke of a drawing, and the mark it was sent from. Empty for a card made on the board.
    Sent ink is only the words beside it, so its drawing still belongs on the board. */
export function partKeys(node) {
  const own = node?.[partIdKey], strokes = node?.[partStrokesKey], link = cardLink(node);
  return [...(typeof own === "string" && own ? [own] : []), ...(Array.isArray(strokes) ? strokes.filter(key => typeof key === "string") : []), ...(link?.id && link.kind !== "ink" ? [`a:${link.id}`] : [])];
}

/** The card already on the board for the block or mark being sent, in the same words. A quote and sent ink are always cards of their own. */
export function heldCard(canvas, node) {
  const link = cardLink(node), keys = partKeys(node), words = sentWords(node).trim();
  const block = item => cardLink(item)?.kind === "tile" ? cardLink(item).file === link.file : String(item[partIdKey]).startsWith("t:") && item[clipKey]?.file === link.file;
  const stands = link?.kind === "tile" ? block : item => partKeys(item).some(key => keys.includes(key));
  return canvasNodes(canvas).find(item => item.type === "text" && stands(item) && sentWords(item).trim() === words);
}

/** The cards taken off this board, oldest first. Another app may have changed the list: what is not an entry is skipped. */
export const takenOff = canvas => (Array.isArray(canvas[takenOffKey]) ? canvas[takenOffKey] : [])
  .filter(entry => partKeys(entry?.node).length > 0 && inspectCanvas({ nodes: [entry.node] }).editable);

function withTakenOff(canvas, entries) {
  const next = { ...canvas };
  if (entries.length) next[takenOffKey] = entries; else delete next[takenOffKey];
  return next;
}

/** Removes cards and connections. A card that stands for a part of the note joins the list, unless a copy of it stays. */
export function takeOff(canvas, nodeIds = [], edgeIds = []) {
  const next = removeItems(canvas, nodeIds, edgeIds);
  if (next === canvas) return canvas;
  const gone = new Set(nodeIds), left = new Set(canvasNodes(next).flatMap(partKeys)), dropped = new Set(edgeIds);
  const entries = canvasNodes(canvas).filter(node => gone.has(node.id) && partKeys(node).some(key => !left.has(key))).map(node => ({
    node, edges: canvasEdges(canvas).filter(edge => !dropped.has(edge.id) && (edge.fromNode === node.id || edge.toNode === node.id)),
  }));
  return entries.length ? withTakenOff(next, [...takenOff(canvas), ...entries]) : next;
}

/** Returns every taken-off card to its place, with the connections whose two cards are on the board. */
export function bringBack(canvas) {
  const entries = takenOff(canvas);
  if (!entries.length) return canvas;
  let next = withTakenOff(canvas, []);
  const ids = canvasIds(canvas), held = new Set(canvasNodes(canvas).flatMap(partKeys)), renamed = new Map();
  for (const { node } of entries) {
    if (partKeys(node).every(key => held.has(key))) continue;
    const id = ids.has(node.id) ? newCanvasId(ids) : node.id;
    ids.add(id);
    renamed.set(node.id, id);
    next = addNode(next, { ...node, id });
    for (const key of partKeys(node)) held.add(key);
  }
  const cards = new Map(canvasNodes(next).map(node => [node.id, node]));
  for (const edge of entries.flatMap(entry => Array.isArray(entry.edges) ? entry.edges : [])) {
    const fromNode = renamed.get(edge?.fromNode) ?? edge?.fromNode, toNode = renamed.get(edge?.toNode) ?? edge?.toNode;
    if (!cards.has(fromNode) || !cards.has(toNode) || fromNode === toNode || ids.has(edge.id)) continue;
    const back = { ...edge, fromNode, toNode };
    if (!inspectCanvas({ nodes: [cards.get(fromNode), cards.get(toNode)], edges: [back] }).editable) continue;
    ids.add(edge.id);
    next = addEdge(next, back);
  }
  return next;
}
