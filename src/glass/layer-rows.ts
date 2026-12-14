import { useSyncExternalStore, type ReactNode } from "react";

// Rows another feature mounts into the Layers panel. "board" (Canvas board) sits above the manual layers;
// "drafts" (AI proposals waiting for review), "gaps" (what the note is missing), "exam" and "landmarks" (Glass overlays) sit below them,
// then "edits" (tracked changes waiting for Accept).
export const reservedLayerRows = ["board", "drafts", "gaps", "exam", "landmarks", "edits"] as const;
export type LayerRowId = typeof reservedLayerRows[number];
// `shortcut` is the row's Alt+digit: it toggles the eye; Alt+Shift+digit shows only that row.
interface LayerRowContext { note?: string; vault: string | null; saved: boolean; shortcut?: number }
export type LayerRowRender = (context: LayerRowContext) => ReactNode;

let rows: Partial<Record<LayerRowId, LayerRowRender>> = {};
const listeners = new Set<() => void>();

// Returns the unregister call; a second registration for the same row replaces the first.
export function registerLayerRow(id: LayerRowId, render: LayerRowRender) {
  rows = { ...rows, [id]: render };
  for (const listener of listeners) listener();
  return () => {
    if (rows[id] !== render) return;
    rows = { ...rows };
    delete rows[id];
    for (const listener of listeners) listener();
  };
}

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const useLayerRows = () => useSyncExternalStore(subscribe, () => rows, () => rows);
