// Note board cards sent from the note keep where they came from under one extra key: the note, the
// layer, the Glass or study element and its line. The board jumps back and filters by layer with it;
// Obsidian ignores it. Deleting on either side never deletes the other.
import { noteOf, overlaps } from "./board-notes.mjs";
import { glassLayerIds, glassLayerOf } from "./glass-layers.mjs";
import { addNode, canvasIds, canvasLimits, canvasNodes, newCanvasId, nodeBounds, snapToGrid, updateNode } from "./json-canvas.mjs";
import { clipSource, snapshotNode } from "./papercut.mjs";

export const linkKey = "x-omarkie-link";
// "text" is the note's own words; the rest are the Glass layers.
export const boardLayerIds = ["text", ...glassLayerIds];
const noteFile = /\.(md|markdown|mdown)$/i;
const goodLine = line => Number.isInteger(line) && line >= 1 ? line : 1;
const noteName = file => file.split("/").pop().replace(noteFile, "");

export function cardLink(node) {
  const link = node?.[linkKey];
  if (!link || typeof link !== "object" || typeof link.file !== "string" || !noteFile.test(link.file)) return null;
  return {
    file: link.file, line: goodLine(link.line),
    layer: boardLayerIds.includes(link.layer) ? link.layer : "notes",
    kind: typeof link.kind === "string" ? link.kind : "text",
    ...(typeof link.id === "string" && link.id ? { id: link.id } : {}),
    ...media(link),
  };
}

// A timestamp card keeps the second and the Timeline it plays from, so its chip plays in the note.
function media(link) {
  return Number.isFinite(link.time) && link.time >= 0 && typeof link.timeline === "string" && link.timeline
    ? { time: link.time, timeline: link.timeline } : {};
}

// The layer a card belongs to on the board; null for cards made on the board itself.
export function cardLayer(node) {
  const link = cardLink(node);
  if (link) return link.layer;
  if (clipSource(node) || node?.type === "file" && typeof node.file === "string" && noteFile.test(node.file)) return "text";
  return null;
}

// A selection from the note: the snapshot card, marked as note text.
export function selectionCard({ file, quote, line, headings = [] }, label = "Snapshot") {
  const node = snapshotNode({ file, quote, line, headings }, label);
  return { ...node, [linkKey]: { file, layer: "text", kind: "text", line: goodLine(line) } };
}

// A Glass or study element: its words (or its name), what it is, and a link back to the note.
export function elementCard({ file, id, kind, text, line, layer, time, timeline }, label) {
  const words = String(text ?? "").trim().slice(0, 4000) || label;
  const body = `${words}\n\n${label} · [[${file.replace(noteFile, "")}|${noteName(file).replace(/[|\]]/g, " ")}]]`;
  const rows = Math.ceil(words.length / 34) + words.split("\n").length + 2;
  return {
    id: "", type: "text", text: body, x: 0, y: 0, width: 280, height: Math.min(480, Math.max(canvasLimits.grid * 6, snapToGrid(rows * 22 + 40))),
    [linkKey]: { file, layer: boardLayerIds.includes(layer) ? layer : glassLayerOf(kind) ?? "notes", kind, line: goodLine(line), ...(id ? { id } : {}), ...media({ time, timeline }) },
  };
}

/** A sent card's words, without the line naming its note that elementCard ends it with. */
export const sentWords = node => String(node.text ?? "").replace(/\n\n[^\n]*\[\[[^\n]*\]\]\s*$/, "");

// The note as a card, so the spread board reads around it. Left of anything already on the board.
function noteCard(canvas, file) {
  const bounds = nodeBounds(canvasNodes(canvas));
  const id = newCanvasId(canvasIds(canvas));
  return { id, type: "file", file, x: bounds ? snapToGrid(bounds.x - 480 - canvasLimits.grid * 4) : -240, y: bounds ? snapToGrid(bounds.y) : -180, width: 480, height: 360 };
}

// Adds a sent card beside the note card (added first if missing), below the last card sent from that note.
export function sendCard(canvas, node) {
  const file = node[linkKey]?.file;
  const stands = item => item.type === "file" && item.file === file || noteOf(item) === file;
  if (file && !canvasNodes(canvas).some(stands)) canvas = addNode(canvas, noteCard(canvas, file));
  const nodes = canvasNodes(canvas);
  const center = nodes.find(stands) ?? nodeBounds(nodes) ?? { x: 0, y: 0, width: 0, height: 0 };
  const column = nodes.filter(item => cardLink(item) && item.x >= center.x + center.width);
  const bottom = column.reduce((low, item) => Math.max(low, item.y + item.height), center.y - canvasLimits.grid * 2);
  const id = newCanvasId(canvasIds(canvas));
  const placed = { ...node, id, x: snapToGrid(center.x + center.width + canvasLimits.grid * 4), y: snapToGrid(bottom + canvasLimits.grid * 2) };
  // Beside a note that opens there can be another note: the card goes below what is there.
  if (noteOf(center) !== undefined) for (let hit; (hit = nodes.find(item => overlaps(item, placed)));) placed.y = snapToGrid(hit.y + hit.height + canvasLimits.grid * 2);
  return { canvas: addNode(canvas, placed), id };
}

// Re-anchor: a linked card points at another line of its note; the rest of its link stays. Unlinked or missing cards are left alone.
export function relinkCard(canvas, id, line) {
  const node = canvasNodes(canvas).find(item => item.id === id);
  if (!node || !cardLink(node)) return canvas;
  return updateNode(canvas, id, { [linkKey]: { ...node[linkKey], line: goodLine(line) } });
}
