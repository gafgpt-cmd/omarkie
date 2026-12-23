import type { FoldStop } from "./fold/stops";

// A saved workspace: the Custom mix of Fold, study sheets, Glass and its layers, kept under a name on digit 4 to 9.
// Digits 1 to 3 are the built-in presets (Reader, Study, Annotate).
export interface Workspace {
  name: string;
  fold: { open: boolean; stop: FoldStop | null };
  sheets: Record<string, boolean>;
  sheetSolo?: string;
  glass: boolean;
  layers: { visible: Record<string, boolean>; solo?: string };
}
export const workspaceSlots = [4, 5, 6, 7, 8, 9] as const;
const key = "omarkie:workspaces";

export function readWorkspaces(): Partial<Record<number, Workspace>> {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch { return {}; }
}
export function saveWorkspace(slot: number, workspace: Workspace) {
  const all = readWorkspaces();
  all[slot] = workspace;
  localStorage.setItem(key, JSON.stringify(all));
  window.dispatchEvent(new CustomEvent("omarkie:workspaces-changed"));
}

// The view each note had before a preset or mix was pressed on. Hidden sheets are saved with the note, so this outlives a restart too.
export interface ViewBefore { workspace: Workspace; stop: FoldStop; by: "study" | "annotate" | number }
const beforeKey = "omarkie:view-before", beforeLimit = 50;
function readViewsBefore(): [string, ViewBefore][] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(beforeKey) ?? "[]");
    return Array.isArray(value) ? value.filter(entry => Array.isArray(entry) && typeof entry[0] === "string" && entry[1]?.workspace?.fold && entry[1].workspace.sheets && entry[1].workspace.layers) : [];
  } catch { return []; }
}
export function readViewBefore(scope: string): ViewBefore | null {
  return readViewsBefore().find(([name]) => name === scope)?.[1] ?? null;
}
export function saveViewBefore(scope: string, view: ViewBefore | null) {
  const rest = readViewsBefore().filter(([name]) => name !== scope);
  localStorage.setItem(beforeKey, JSON.stringify(view ? [...rest, [scope, view]].slice(-beforeLimit) : rest));
}

// Glass layer visibility waits here until the Glass layers panel can write it (Glass may still be turning on).
let pendingLayers: Workspace["layers"] | undefined;
export function queueLayerRestore(layers: Workspace["layers"]) {
  pendingLayers = layers;
  window.dispatchEvent(new CustomEvent("omarkie:layers-restore"));
}
export function takeLayerRestore() {
  const next = pendingLayers;
  pendingLayers = undefined;
  return next;
}
