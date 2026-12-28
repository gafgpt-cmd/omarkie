// Note parts and marks the reader took off a note's board. The list lives in the board file, so filling the board
// again skips them, and each entry keeps its card and connections, so Bring back returns the card itself.
import { cardLink, sentWords } from "./board-links.mjs";
import { closedNote, closeNote, isOpenNote, noteOf, release, withNotesOpen } from "./board-notes.mjs";
import { addEdge, addNode, canvasEdges, canvasIds, canvasNodes, inspectCanvas, newCanvasId, removeItems } from "./json-canvas.mjs";
import { clipKey } from "./papercut.mjs";

export const takenOffKey = "x-omarkie-taken-off";
// The part or mark of the note a card stands for.
export const partIdKey = "x-omarkie-explode-id";
// The ink strokes a drawing on the board holds.
export const partStrokesKey = "x-omarkie-explode-strokes";

// Set while the paragraph a card stands for is not in the note.
export const goneKey = "x-omarkie-gone";

/** Every key a card stands for: its own, each stroke of a drawing, the mark it was sent from, and the note a closed note opens into. Empty for a card made on the board.
    Sent ink is only the words beside it, so its drawing still belongs on the board. */
export function partKeys(node) {
  const own = node?.[partIdKey], strokes = node?.[partStrokesKey], link = cardLink(node);
  return [...(typeof own === "string" && own ? [own] : []), ...(Array.isArray(strokes) ? strokes.filter(key => typeof key === "string") : []), ...(link?.id && link.kind !== "ink" ? [`a:${link.id}`] : []), ...(closedNote(node) ? [`n:${node.file}`] : [])];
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

/** Removes cards and connections. A card that stands for a part of the note joins the list, unless a copy of it stays.
    An open note leaves with its parts, as the one card that opens into them. */
export function takeOff(board, nodeIds = [], edgeIds = []) {
  const notes = canvasNodes(board).filter(node => isOpenNote(node) && nodeIds.includes(node.id));
  const canvas = notes.length ? notes.reduce((next, note) => closeNote(next, note.id), removeItems(board, [], edgeIds)) : board;
  const next = removeItems(canvas, nodeIds, edgeIds);
  if (next === canvas) return canvas;
  const gone = new Set(nodeIds), left = new Set(canvasNodes(next).flatMap(partKeys)), dropped = new Set(edgeIds);
  const entries = canvasNodes(canvas).filter(node => gone.has(node.id) && partKeys(node).some(key => !left.has(key))).map(node => ({
    node, edges: canvasEdges(canvas).filter(edge => !dropped.has(edge.id) && (edge.fromNode === node.id || edge.toNode === node.id)),
  }));
  return entries.length ? withTakenOff(next, [...takenOff(canvas), ...entries]) : next;
}

/** Returns the taken-off cards, or the `wanted` ones, to their places, with the connections whose two cards are on the board or in a closed note.
    A note that already stands on the board keeps its one card, which takes the connections. */
export function bringBack(board, wanted = () => true) {
  const entries = takenOff(board).filter(wanted), rest = takenOff(board).filter(entry => !wanted(entry));
  if (!entries.length) return board;
  const renamed = new Map();
  const cards = withNotesOpen(board, canvas => {
    let next = withTakenOff(canvas, rest);
    const ids = canvasIds(canvas), held = new Set(canvasNodes(canvas).flatMap(partKeys));
    for (const { node } of entries) {
      const standing = closedNote(node) && canvasNodes(next).find(item => noteOf(item) === node.file);
      if (standing) { renamed.set(node.id, standing.id); continue; }
      if (partKeys(node).every(key => held.has(key))) continue;
      const id = ids.has(node.id) ? newCanvasId(ids) : node.id;
      ids.add(id);
      renamed.set(node.id, id);
      next = addNode(next, { ...node, id });
      for (const key of partKeys(node)) held.add(key);
    }
    return next;
  });
  return withNotesOpen(cards, canvas => {
    let next = canvas;
    const ids = canvasIds(canvas), byId = new Map(canvasNodes(canvas).map(node => [node.id, node]));
    for (const edge of entries.flatMap(entry => Array.isArray(entry.edges) ? entry.edges : [])) {
      const fromNode = renamed.get(edge?.fromNode) ?? edge?.fromNode, toNode = renamed.get(edge?.toNode) ?? edge?.toNode;
      if (!byId.has(fromNode) || !byId.has(toNode) || fromNode === toNode || ids.has(edge.id)) continue;
      const back = { ...edge, fromNode, toNode };
      if (!inspectCanvas({ nodes: [byId.get(fromNode), byId.get(toNode)], edges: [back] }).editable) continue;
      ids.add(edge.id);
      next = addEdge(next, back);
    }
    return release(next);
  });
}
