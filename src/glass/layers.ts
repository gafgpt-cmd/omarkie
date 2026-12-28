import { useSyncExternalStore } from "react";
import {
  glassLayerDefaults, glassLayerIds, layerStack, manualLayerId, validGlassLayer, type GlassLayerId, type GlassLayerState, type GlassLayerStates, type GlassStackEntry,
} from "../../shared/glass-layers.mjs";
import { finishInkInHand } from "./ink-in-hand.ts";

// One small store for the five shared layers. The panel writes, GlassLayer reads through CSS variables,
// so a toggle over 500 magnets repaints without re-rendering any magnet.
// Manual layers carry their own members: the magnets a person moved onto them.
export interface GlassLayerSnapshot {
  note: string | null; layers: GlassLayerStates; counts: Record<string, number>;
  stack: GlassStackEntry[]; members: Record<string, string>; active?: string; solo?: string;
}

// Solo (Alt-click an eye) shows one annotation layer for this session only; nothing is written.
const shownNow = (layers: GlassLayerStates, id: string) => !!layers[id]?.visible && (!snapshot.solo || snapshot.solo === id);

const empty = (): GlassLayerStates => Object.fromEntries(glassLayerIds.map(id => [id, { ...glassLayerDefaults }])) as GlassLayerStates;
const inertLayers: Partial<Record<GlassLayerId, boolean>> = {};
const noCounts = (): Record<string, number> => Object.fromEntries(glassLayerIds.map(id => [id, 0]));

const fresh = (note: string | null): GlassLayerSnapshot => ({ note, layers: empty(), counts: noCounts(), stack: layerStack(), members: {} });
let snapshot: GlassLayerSnapshot = fresh(null);
const listeners = new Set<() => void>();

// A mark that a write puts on the page or takes off it, and the layer that counts it.
export interface GlassMarkStep { mark: string; layer: string; act: "add" | "delete" | "restore" }
interface MarkOnItsWay { layer: string; saved: boolean; shown: boolean; lost: boolean; steps: GlassMarkStep[] }

const noteQueues = new Map<string, { tail: Promise<unknown>; revision: number; marks: Map<string, MarkOnItsWay> }>();

export const glassScope = (vault: string | null, note?: string) => vault && note ? JSON.stringify([vault, note]) : undefined;

function noteQueue(note: string) {
  let queue = noteQueues.get(note);
  if (!queue) {
    queue = { tail: Promise.resolve(), revision: 0, marks: new Map() };
    noteQueues.set(note, queue);
  }
  return queue;
}

// The page shows a mark before its save lands, so its layer counts it then too: a slow save, or a failed count read after it,
// never leaves the two apart. No read publishes while a write is queued, so a step is counted once.
export function queueGlassWrite<T>(note: string, write: () => Promise<T>, step?: GlassMarkStep) {
  const queue = noteQueue(note);
  queue.revision += 1;
  const run = queue.tail.then(write);
  if (step) {
    const settle = sendMark(note, step);
    // Registered first, so the count settles before the next write or read in the queue starts.
    run.then(() => settle(true), () => settle(false));
  }
  queue.tail = run.catch(() => undefined);
  return run;
}

function sendMark(note: string, step: GlassMarkStep) {
  const { marks } = noteQueue(note), before = step.act === "delete";
  const mark = marks.get(step.mark) ?? { layer: step.layer, saved: before, shown: before, lost: false, steps: [] };
  marks.set(step.mark, mark);
  // The newest step still on its way decides, then what was saved. The store refuses every later step of a mark it never got.
  const show = () => {
    const newest = mark.steps.at(-1), shown = !mark.lost && (newest ? newest.act !== "delete" : mark.saved);
    if (shown !== mark.shown && snapshot.note === note) {
      const count = (snapshot.counts[mark.layer] ?? 0) + (shown ? 1 : -1);
      // A count repaints no mark, so 500 deletes at once do not rewrite the layers' styles 500 times.
      snapshot = { ...snapshot, counts: { ...snapshot.counts, [mark.layer]: Math.max(0, count) } };
      tell();
    }
    mark.shown = shown;
  };
  mark.steps.push(step);
  show();
  return (landed: boolean) => {
    mark.steps = mark.steps.filter(item => item !== step);
    if (landed) mark.saved = step.act !== "delete";
    else if (step.act === "add") mark.lost = true;
    show();
    if (!mark.steps.length) marks.delete(step.mark);
  };
}

// A quit, a rename and another folder wait here: a stroke still in hand has ended, and every write still queued for any note has reached the store.
export async function glassSettled() {
  await finishInkInHand();
  const tails = () => [...noteQueues.values()].map(queue => queue.tail);
  let seen: Promise<unknown>[] = [];
  for (let now = tails(); now.some((tail, index) => tail !== seen[index]); now = tails()) await Promise.all(seen = now);
}
if (typeof window === "object") window.desktop?.onGlassDrain?.(glassSettled);

export async function queueGlassRead(note: string, current: () => boolean, read: (fresh: () => boolean) => Promise<void>) {
  if (!current()) return;
  const queue = noteQueue(note);
  while (current()) {
    const revision = queue.revision;
    const fresh = () => current() && queue.revision === revision;
    const run = queue.tail.then(() => { if (fresh()) return read(fresh); });
    queue.tail = run.catch(() => undefined);
    await run;
    if (fresh()) return;
  }
}

function stateOf(value: Partial<GlassLayerState> | undefined): GlassLayerState {
  const visible = typeof value?.visible === "boolean" ? value.visible : glassLayerDefaults.visible;
  const locked = typeof value?.locked === "boolean" ? value.locked : glassLayerDefaults.locked;
  const opacity = typeof value?.opacity === "number" && Number.isFinite(value.opacity)
    ? Math.min(100, Math.max(0, Math.round(value.opacity))) : glassLayerDefaults.opacity;
  return { visible, locked, opacity };
}

function apply(layers: GlassLayerStates) {
  if (typeof document === "undefined") return;
  const style = document.documentElement.style;
  for (const id of glassLayerIds) {
    const layer = layers[id];
    style.setProperty(`--glass-layer-${id}-opacity`, String(layer.opacity / 100));
    style.setProperty(`--glass-layer-${id}-visibility`, shownNow(layers, id) ? "visible" : "hidden");
    // Hidden layers already drop pointer events through visibility; only locks need inert.
    // Touch the DOM per node only when a layer's lock changes, so an eye toggle over 500 magnets is one style write.
    if (inertLayers[id] !== layer.locked) {
      for (const node of document.querySelectorAll(`[data-glass-layer="${id}"]`)) node.toggleAttribute("inert", layer.locked);
      inertLayers[id] = layer.locked;
    }
  }
  applyManual();
  watchAdded();
}

const memberSelector = (id: string) => `[data-magnet="${id}"],[data-card="${id}"],[data-glass-magnet="${id}"]`;
const memberOf = (node: Element) => node.getAttribute("data-magnet") ?? node.getAttribute("data-card") ?? node.getAttribute("data-glass-magnet");
let manualInert = new Set<string>();

// A moved magnet keeps its kind's element; one generated rule per manual layer shows, hides and dims it.
function applyManual() {
  const { layers, members } = snapshot;
  const byLayer = new Map<string, string[]>();
  for (const [magnet, layer] of Object.entries(members)) if (layers[layer]) byLayer.set(layer, [...byLayer.get(layer) ?? [], magnet]);
  let style = document.getElementById("omarkie-manual-layers");
  if (!byLayer.size && !style) return;
  if (!style) {
    style = document.createElement("style");
    style.id = "omarkie-manual-layers";
    document.head.append(style);
  }
  style.textContent = [...byLayer].map(([layer, ids]) => `${ids.map(memberSelector).join(",")}{opacity:${layers[layer].opacity / 100} !important;visibility:${shownNow(layers, layer) ? "visible" : "hidden"} !important}`).join("\n");
  const locked = new Set(Object.entries(members).filter(([, layer]) => layers[layer]?.locked).map(([magnet]) => magnet));
  for (const magnet of new Set([...manualInert, ...locked])) {
    for (const node of document.querySelectorAll(memberSelector(magnet))) node.toggleAttribute("inert", locked.has(magnet) || lockedShelf(node));
  }
  manualInert = locked;
}

const lockedShelf = (node: Element) => {
  const id = node.getAttribute("data-glass-layer");
  return validGlassLayer(id) && snapshot.layers[id].locked;
};

// Agent writes and undo can mount a magnet after a layer was locked; tag it on arrival.
let observer: MutationObserver | undefined;
function watchAdded() {
  if (observer || typeof MutationObserver === "undefined") return;
  observer = new MutationObserver(records => {
    for (const record of records) for (const node of record.addedNodes) {
      if (!(node instanceof Element)) continue;
      const marks = node.matches("[data-glass-layer]") ? [node, ...node.querySelectorAll("[data-glass-layer]")] : [...node.querySelectorAll("[data-glass-layer]")];
      for (const mark of marks) {
        const magnet = memberOf(mark);
        const moved = magnet ? snapshot.members[magnet] : undefined;
        const id = moved && snapshot.layers[moved] ? moved : mark.getAttribute("data-glass-layer");
        const layer = id && (validGlassLayer(id) || manualLayerId(id)) ? snapshot.layers[id] : undefined;
        mark.toggleAttribute("inert", !!layer?.locked);
      }
    }
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });
}

function commit(next: GlassLayerSnapshot) {
  snapshot = next;
  apply(next.layers);
  tell();
}
const tell = () => { for (const listener of listeners) listener(); };

// A reply without a stack or members (the magnet list) keeps the ones already known for this note.
export function publishGlassLayers(note: string | null, layers: Partial<Record<string, Partial<GlassLayerState>>> | undefined,
  counts?: Record<string, number>, extra: { stack?: GlassStackEntry[]; members?: Record<string, string> } = {}) {
  const same = snapshot.note === note;
  const stack = extra.stack ?? (same ? snapshot.stack : layerStack());
  const merged = empty();
  for (const id of glassLayerIds) merged[id] = stateOf(layers?.[id]);
  for (const entry of stack) if (entry.manual) merged[entry.id] = stateOf(layers?.[entry.id]);
  const totals = noCounts();
  if (counts) for (const [id, count] of Object.entries(counts)) if (validGlassLayer(id) || manualLayerId(id)) totals[id] = Math.max(0, Math.round(Number(count) || 0));
  commit({ note, layers: merged, counts: totals, stack, members: extra.members ?? (same ? snapshot.members : {}), active: same ? snapshot.active : undefined, solo: same ? snapshot.solo : undefined });
}

export function patchGlassLayer(note: string, layer: string, patch: Partial<GlassLayerState>) {
  const current = snapshot.note === note ? snapshot : fresh(note);
  commit({ ...current, layers: { ...current.layers, [layer]: stateOf({ ...current.layers[layer], ...patch }) } });
}

// The pencil: new marks that can move land on this manual layer.
export function setActiveGlassLayer(note: string, layer: string | undefined) {
  const current = snapshot.note === note ? snapshot : fresh(note);
  commit({ ...current, active: layer });
}

export function soloGlassLayer(note: string, layer: string | undefined) {
  const current = snapshot.note === note ? snapshot : fresh(note);
  commit({ ...current, solo: layer });
}

export const activeGlassLayer = (note: string | null | undefined) => snapshot.note === (note ?? null) && snapshot.active && snapshot.layers[snapshot.active] ? snapshot.active : undefined;

export function forgetGlassLayers() {
  commit(fresh(null));
}

export const subscribeGlassLayers = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const readGlassLayers = () => snapshot;

export function useGlassLayers(note: string | null | undefined): GlassLayerStates {
  const current = useSyncExternalStore(subscribeGlassLayers, readGlassLayers, readGlassLayers);
  return current.note === (note ?? null) ? current.layers : empty();
}

export function useGlassLayerCounts(note: string | null | undefined): Record<string, number> {
  const current = useSyncExternalStore(subscribeGlassLayers, readGlassLayers, readGlassLayers);
  return current.note === (note ?? null) ? current.counts : noCounts();
}

export function useGlassLayerSnapshot(note: string | null | undefined): GlassLayerSnapshot {
  const current = useSyncExternalStore(subscribeGlassLayers, readGlassLayers, readGlassLayers);
  return current.note === (note ?? null) ? current : fresh(note ?? null);
}
