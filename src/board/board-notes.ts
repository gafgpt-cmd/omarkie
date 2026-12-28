// Notes put on a board from their Markdown text. The text is only read: nothing here can write to a note.
import { addSideBySide, closedFrom, closedNote, noteOf } from "../../shared/board-notes.mjs";
import { bringBack, partIdKey, takenOff, takenOffKey } from "../../shared/board-off.mjs";
import { CanvasError, canvasNodes, emptyCanvas, type CanvasNode, type JsonCanvas } from "../../shared/json-canvas.mjs";
import { clipKey } from "../../shared/papercut.mjs";
import { explodeToCanvas, fillBoard, noteTitle } from "../components/explode/explode-canvas.ts";
import { layoutExplode, partKind } from "../components/explode/explode-model.ts";
import { MarkdownDocument } from "../editor/model.ts";

export interface NoteText { file: string; text: string }

const pagesOf = (text: string) => layoutExplode(new MarkdownDocument(text).nodes.flatMap(node => {
  const kind = partKind(node.kind, node.source);
  return kind ? [{ line: node.line, kind, source: node.source }] : [];
}), [], "kind");
const cardFor = ({ file, text }: NoteText) => closedFrom(explodeToCanvas(pagesOf(text), file, emptyCanvas()).canvas, { file, label: noteTitle(file) });

/** The notes a board has a card or loose parts of. One taken off it is not on it. */
export function notesOnBoard(canvas: JsonCanvas): ReadonlySet<string> {
  return new Set(canvasNodes(canvas).flatMap(node => {
    const file = noteOf(node) ?? (node.type === "file" && node.subpath === undefined ? node.file : typeof node[partIdKey] === "string" ? (node[clipKey] as { file?: unknown } | undefined)?.file : undefined);
    return typeof file === "string" ? [file] : [];
  }));
}

/** Puts notes on the board as closed cards, side by side and over nothing. One already there is not doubled, and one that
    was taken off comes back with the parts and links it had. */
export function addNotes(canvas: JsonCanvas, notes: readonly NoteText[]): JsonCanvas {
  const there = new Set(notesOnBoard(canvas)), old = new Map(takenOff(canvas).flatMap(entry => closedNote(entry.node) ? [[String(entry.node.file), entry.node] as const] : []));
  const cards = notes.flatMap((note): CanvasNode[] => { if (there.has(note.file)) return []; there.add(note.file); return [old.get(note.file) ?? cardFor(note)]; });
  if (!cards.length) return canvas;
  const placed = canvasNodes(addSideBySide(canvas, cards)).slice(-cards.length), back = new Map(placed.filter(node => old.has(String(node.file))).map(node => [node.id, node]));
  const added = { ...canvas, nodes: [...canvasNodes(canvas), ...placed.filter(node => !back.has(node.id))] };
  if (!back.size) return added;
  const list = takenOff(canvas).map(entry => back.has(entry.node.id) ? { ...entry, node: back.get(entry.node.id)! } : entry);
  return bringBack({ ...added, [takenOffKey]: list }, entry => back.has(entry.node.id));
}

/** The other card a note already has on the board as an open or closed note. */
export const noteElsewhere = (canvas: JsonCanvas, id: string): CanvasNode | undefined => {
  const card = canvasNodes(canvas).find(node => node.id === id);
  return card?.type === "file" && noteOf(card) === undefined ? canvasNodes(canvas).find(node => node !== card && noteOf(node) === card.file) : undefined;
};
/** Makes the plain card of a note one that opens into its parts, where it stands. A note taken off the board comes back
    in it, with the parts and links it had. A note opens in one place only: with two, its next edit would reach one of
    them and leave the other behind. */
export function readyToOpen(canvas: JsonCanvas, id: string, text: string): JsonCanvas {
  const nodes = canvasNodes(canvas), card = nodes.find(node => node.id === id);
  if (card?.type !== "file" || card.subpath !== undefined || noteOf(card) !== undefined || typeof card.file !== "string" || noteElsewhere(canvas, id)) return canvas;
  const { file } = card, old = takenOff(canvas).find(entry => closedNote(entry.node) && entry.node.file === file);
  const ready = { ...canvas, nodes: nodes.map(node => node === card ? { ...(old?.node ?? cardFor({ file, text })), ...card } : node) };
  return old ? bringBack(ready, entry => entry === old) : ready;
}

/** Brings the parts of notes already on the board up to date with their text. A note whose new parts do not fit on the
    board keeps the ones it has: this runs by itself, so there is nobody to refuse. */
export const refreshNotes = (canvas: JsonCanvas, notes: readonly NoteText[]): JsonCanvas => {
  const held = new Set([...canvasNodes(canvas), ...takenOff(canvas).map(entry => entry.node)].map(noteOf));
  return notes.reduce((next, { file, text }) => {
    if (!held.has(file)) return next;
    try { return fillBoard(pagesOf(text), file, next).canvas; }
    catch (failure) { if (failure instanceof CanvasError && failure.code === "CANVAS_TOO_LARGE") return next; throw failure; }
  }, canvas);
};
