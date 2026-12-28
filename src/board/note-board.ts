// The note board as a layer: its eye and opacity per note, and sending cards to the paired board.
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { allOpen, isScrap, withNotesOpen } from "../../shared/board-notes.mjs";
import { heldCard, partKeys } from "../../shared/board-off.mjs";
import { cardLink, relinkCard, sendCard, sentWords, type CardLink } from "../../shared/board-links.mjs";
import { canvasNodes, parseCanvas, removeItems, serializeCanvas, type CanvasNode, type JsonCanvas } from "../../shared/json-canvas.mjs";
import { host } from "../host";

export interface BoardLayerState { visible: boolean; opacity: number }
const changedEvent = "omarkie:board-layer";
export const boardChangedEvent = "omarkie:board-changed";
// The Board row solos through the shared layer solo, under the reserved row id.
export const boardSolo = "board";
const storageKey = (vault: string | null, note: string) => `omarkie:board-layer:${vault ?? ""}\0${note}`;

function readRaw(vault: string | null, note: string | undefined) {
  if (!note) return null;
  try { return localStorage.getItem(storageKey(vault, note)); } catch { return null; }
}
function parse(raw: string | null): BoardLayerState {
  try {
    const value = raw ? JSON.parse(raw) as Partial<BoardLayerState> : {};
    const opacity = Number(value.opacity);
    return { visible: value.visible === true, opacity: Number.isFinite(opacity) ? Math.min(100, Math.max(10, opacity)) : 100 };
  } catch { return { visible: false, opacity: 100 }; }
}

export function setBoardLayer(vault: string | null, note: string, patch: Partial<BoardLayerState>) {
  const next = { ...parse(readRaw(vault, note)), ...patch };
  try { localStorage.setItem(storageKey(vault, note), JSON.stringify(next)); } catch { /* private mode keeps it for this window only */ }
  window.dispatchEvent(new CustomEvent(changedEvent, { detail: { vault, note } }));
}

const subscribe = (listener: () => void) => {
  window.addEventListener(changedEvent, listener);
  window.addEventListener("storage", listener);
  return () => { window.removeEventListener(changedEvent, listener); window.removeEventListener("storage", listener); };
};
export function useBoardLayer(vault: string | null, note: string | undefined): BoardLayerState {
  const raw = useSyncExternalStore(subscribe, () => readRaw(vault, note));
  return useMemo(() => parse(raw), [raw]);
}

export interface LinkedCard { node: CanvasNode & { text?: string }; link: CardLink }
export interface BoardLook { cards: LinkedCard[]; free: number; parts: number }
// Cards on this note's board that came from this note, and how many other cards the board holds (not
// the note's own card, not groups); `parts` of those stand for a part or mark of the note. Reading never makes the board.
async function noteBoardCards(note: string): Promise<BoardLook> {
  const board = await host.canvas!({ action: "peek", note });
  const cards: LinkedCard[] = [];
  let free = 0, parts = 0;
  // Scraps are kept aside, so they are not counted as cards of the board.
  for (const node of canvasNodes(allOpen(parseCanvas(board.text).canvas))) {
    if (isScrap(node)) continue;
    const link = cardLink(node);
    if (link?.file === note) cards.push({ node, link });
    else if (node.type !== "group" && !("file" in node && node.file === note)) {
      free++;
      if (!link && partKeys(node).length) parts++;
    }
  }
  return { cards, free, parts };
}

// Shows the note's board now, on every change to it and on window focus, until the returned stop is called.
// Reads can answer out of order: one older than the answer on screen is dropped, so a read that began before a save never undoes it.
export function followBoard(note: string, show: (board: BoardLook) => void, failed?: (failure: unknown) => void): () => void {
  let current = true, asked = 0, shown = 0;
  const load = () => {
    const turn = ++asked, wanted = () => current && turn > shown;
    void noteBoardCards(note).then(board => { if (wanted()) { shown = turn; show(board); } }, failure => { if (wanted()) failed?.(failure); });
  };
  const changed = (event: Event) => { if ((event as CustomEvent<{ note?: string }>).detail?.note === note) load(); };
  load();
  window.addEventListener(boardChangedEvent, changed);
  window.addEventListener("focus", load);
  return () => { current = false; window.removeEventListener(boardChangedEvent, changed); window.removeEventListener("focus", load); };
}

// The note's linked cards, read without making a board, again on every board change; [] while `note` is unset.
export function useLinkedCards(note: string | undefined): LinkedCard[] {
  const [cards, setCards] = useState<{ note?: string; list: LinkedCard[] }>({ list: [] });
  useEffect(() => {
    if (note && host.canvas) return followBoard(note, board => setCards({ note, list: board.cards }));
  }, [note]);
  return note && cards.note === note ? cards.list : none;
}
const none: LinkedCard[] = [];

/** One saved change to a note's board from outside the board view. The canvas it was given and the one it saved come back; a
    change that returns the same canvas writes nothing. A board changed on disk meanwhile is refused, never overwritten. */
export async function changeNoteBoard(note: string, change: (canvas: JsonCanvas) => JsonCanvas): Promise<{ before: JsonCanvas; after: JsonCanvas }> {
  const board = await host.canvas!({ action: "pair", note });
  const before = parseCanvas(board.text).canvas, after = change(before);
  if (after === before) return { before, after };
  await host.canvas!({ action: "save", file: board.file, text: serializeCanvas(after), base: board.hash, ...(board.home ? { home: true } : {}) });
  window.dispatchEvent(new CustomEvent(boardChangedEvent, { detail: { note } }));
  return { before, after };
}

// Puts a card on the note's board beside the note card and shows the Board layer. Returns every node it added (the card, and the note card when it was missing), for Undo; none when the board already holds that card.
export async function sendToBoard(vault: string | null, note: string, node: CanvasNode): Promise<string[]> {
  const { before, after } = await changeNoteBoard(note, canvas => heldCard(allOpen(canvas), node) ? canvas : sendCard(canvas, node).canvas), had = new Set(canvasNodes(before).map(item => item.id));
  setBoardLayer(vault, note, { visible: true });
  return canvasNodes(after).flatMap(item => had.has(item.id) ? [] : [item.id]);
}

// Undo of a send: the card leaves the note's board with its connections; nothing else on the board moves.
export async function unsendFromBoard(note: string, ids: string[]): Promise<void> {
  await changeNoteBoard(note, canvas => withNotesOpen(canvas, open => removeItems(open, ids)));
}

// Re-anchor by drag: the card's link moves to another line of the note. Returns the line it had, for Undo; undefined when nothing moved.
export async function reanchorCard(note: string, id: string, line: number): Promise<number | undefined> {
  const { before, after } = await changeNoteBoard(note, canvas => withNotesOpen(canvas, open => relinkCard(open, id, line)));
  return after === before ? undefined : cardLink(canvasNodes(allOpen(before)).find(node => node.id === id))?.line;
}

// A sent card's words without the "Label · [[note]]" line its body ends with.
export const cardWords = (card: LinkedCard) => (card.node.text === undefined ? card.link.file : sentWords(card.node)).replace(/^>\s?/gm, "").trim();
