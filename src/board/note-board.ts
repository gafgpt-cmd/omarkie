// The note board as a layer: its eye and opacity per note, and sending cards to the paired board.
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { cardLink, relinkCard, sendCard, type CardLink } from "../../shared/board-links.mjs";
import { canvasNodes, parseCanvas, removeItems, serializeCanvas, type CanvasNode } from "../../shared/json-canvas.mjs";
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
// Cards on this note's board that came from this note, and how many other cards the board holds (not
// the note's own card, not groups). Pairing makes the board on first use; a peek never does.
async function boardCards(note: string, peek: boolean): Promise<{ cards: LinkedCard[]; free: number }> {
  const board = await host.canvas!({ action: peek ? "peek" : "pair", note });
  const cards: LinkedCard[] = [];
  let free = 0;
  for (const node of canvasNodes(parseCanvas(board.text).canvas)) {
    const link = cardLink(node);
    if (link?.file === note) cards.push({ node, link });
    else if (node.type !== "group" && !("file" in node && node.file === note)) free++;
  }
  return { cards, free };
}
export const noteBoardCards = (note: string) => boardCards(note, true);
export const linkedCards = async (note: string, peek = false) => (await boardCards(note, peek)).cards;

// The note's linked cards, read without making a board, again on every board change; [] while `note` is unset.
export function useLinkedCards(note: string | undefined): LinkedCard[] {
  const [cards, setCards] = useState<{ note?: string; list: LinkedCard[] }>({ list: [] });
  useEffect(() => {
    if (!note || !host.canvas) return;
    let current = true;
    const load = () => void linkedCards(note, true).then(list => { if (current) setCards({ note, list }); }).catch(() => undefined);
    load();
    const changed = (event: Event) => { if ((event as CustomEvent<{ note?: string }>).detail?.note === note) load(); };
    window.addEventListener(boardChangedEvent, changed);
    window.addEventListener("focus", load);
    return () => { current = false; window.removeEventListener(boardChangedEvent, changed); window.removeEventListener("focus", load); };
  }, [note]);
  return note && cards.note === note ? cards.list : none;
}
const none: LinkedCard[] = [];

// Puts a card on the note's board beside the note card and shows the Board layer. Returns every node it added (the card, and the note card when it was missing), for Undo.
export async function sendToBoard(vault: string | null, note: string, node: CanvasNode): Promise<string[]> {
  const board = await host.canvas!({ action: "pair", note });
  const canvas = parseCanvas(board.text).canvas;
  const before = new Set(canvasNodes(canvas).map(item => item.id));
  const next = sendCard(canvas, node);
  await host.canvas!({ action: "save", file: board.file, text: serializeCanvas(next.canvas), base: board.hash, ...(board.home ? { home: true } : {}) });
  setBoardLayer(vault, note, { visible: true });
  window.dispatchEvent(new CustomEvent(boardChangedEvent, { detail: { note } }));
  return canvasNodes(next.canvas).flatMap(item => before.has(item.id) ? [] : [item.id]);
}

// Undo of a send: the card leaves the note's board with its connections; nothing else on the board moves.
export async function unsendFromBoard(note: string, ids: string[]): Promise<void> {
  const board = await host.canvas!({ action: "pair", note });
  const canvas = parseCanvas(board.text).canvas;
  const next = removeItems(canvas, ids);
  if (next === canvas) return;
  await host.canvas!({ action: "save", file: board.file, text: serializeCanvas(next), base: board.hash, ...(board.home ? { home: true } : {}) });
  window.dispatchEvent(new CustomEvent(boardChangedEvent, { detail: { note } }));
}

// A timestamp card plays in its note: the request waits here until that note's Timeline is on the page.
export interface PlayRequest { note: string; timeline: string; time: number }
export const timelinePlayEvent = "omarkie:timeline-play";
const requestLife = 10_000;
let pendingPlay: PlayRequest | undefined, playAt = 0;
export function playInNote(request: PlayRequest) {
  pendingPlay = request;
  playAt = Date.now();
  window.dispatchEvent(new CustomEvent(timelinePlayEvent));
}
export function playWaiting(note: string | undefined) {
  if (Date.now() - playAt > requestLife) pendingPlay = undefined;
  return note && pendingPlay?.note === note ? pendingPlay : undefined;
}
export function takePlay(note: string | undefined, timeline: string): PlayRequest | undefined {
  const request = playWaiting(note);
  if (request?.timeline !== timeline) return;
  pendingPlay = undefined;
  return request;
}

// Re-anchor by drag: the card's link moves to another line of the note. Returns the line it had, for Undo; undefined when nothing moved.
export async function reanchorCard(note: string, id: string, line: number): Promise<number | undefined> {
  const board = await host.canvas!({ action: "pair", note });
  const canvas = parseCanvas(board.text).canvas;
  const before = cardLink(canvasNodes(canvas).find(node => node.id === id));
  const next = relinkCard(canvas, id, line);
  if (!before || next === canvas) return;
  await host.canvas!({ action: "save", file: board.file, text: serializeCanvas(next), base: board.hash, ...(board.home ? { home: true } : {}) });
  window.dispatchEvent(new CustomEvent(boardChangedEvent, { detail: { note } }));
  return before.line;
}

// "Pin to note": a board card comes back to its line as a Glass sticky that links to the card. The request waits here until the note's Glass is on the page.
export interface PinRequest { note: string; line: number; text: string; board: string; card: string }
export const glassPinEvent = "omarkie:glass-pin";
export const openBoardCardEvent = "omarkie:open-board-card";
let pendingPin: PinRequest | undefined, pinAt = 0;
export function pinInNote(request: PinRequest) {
  pendingPin = request;
  pinAt = Date.now();
  window.dispatchEvent(new CustomEvent(glassPinEvent));
}
export function pinWaiting(note: string | undefined) {
  if (Date.now() - pinAt > requestLife) pendingPin = undefined;
  return !!note && pendingPin?.note === note;
}
export function takePin(note: string | undefined): PinRequest | undefined {
  if (!pinWaiting(note)) return;
  const request = pendingPin;
  pendingPin = undefined;
  return request;
}

// A sent card's words without the "Label · [[note]]" line its body ends with.
export const cardWords = (card: LinkedCard) => String(card.node.text ?? card.link.file).replace(/\n\n[^\n]*\[\[[^\]]*\]\]\s*$/, "").replace(/^>\s?/gm, "").trim();
