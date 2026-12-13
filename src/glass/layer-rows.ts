import { useSyncExternalStore, type ReactNode } from "react";

// Rows another feature mounts into the Layers panel, above the manual layers. "board" is reserved for the Canvas board.
export const reservedLayerRows = ["board"] as const;
export type LayerRowId = typeof reservedLayerRows[number];
export interface LayerRowContext { note?: string; vault: string | null; saved: boolean }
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
