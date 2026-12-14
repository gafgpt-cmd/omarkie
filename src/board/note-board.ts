// The note board as a layer: its eye and opacity per note, and sending cards to the paired board.
import { useMemo, useSyncExternalStore } from "react";
import { cardLink, sendCard, type CardLink } from "../../shared/board-links.mjs";
import { canvasNodes, parseCanvas, serializeCanvas, type CanvasNode } from "../../shared/json-canvas.mjs";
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
// the note's own card, not groups). A peek: looking never makes the board; first send or open does.
export async function noteBoardCards(note: string): Promise<{ cards: LinkedCard[]; free: number }> {
  const board = await host.canvas!({ action: "peek", note });
  const cards: LinkedCard[] = [];
  let free = 0;
  for (const node of canvasNodes(parseCanvas(board.text).canvas)) {
    const link = cardLink(node);
    if (link?.file === note) cards.push({ node, link });
    else if (node.type !== "group" && !("file" in node && node.file === note)) free++;
  }
  return { cards, free };
}

// Puts a card on the note's board beside the note card and shows the Board layer.
export async function sendToBoard(vault: string | null, note: string, node: CanvasNode): Promise<string> {
  const board = await host.canvas!({ action: "pair", note });
  const next = sendCard(parseCanvas(board.text).canvas, node);
  await host.canvas!({ action: "save", file: board.file, text: serializeCanvas(next.canvas), base: board.hash, ...(board.home ? { home: true } : {}) });
  setBoardLayer(vault, note, { visible: true });
  window.dispatchEvent(new CustomEvent(boardChangedEvent, { detail: { note } }));
  return next.id;
}
