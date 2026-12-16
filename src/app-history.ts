import { useEffect, useEffectEvent, useSyncExternalStore } from "react";

// One ordered history for the whole app. Every part that keeps its own undo (page text, Glass, side notes,
// cards, send pills, board moves) reports its steps here and keeps its own stack.
// Undo asks the owner of the newest step to take it back, whatever panel made it; Redo mirrors.
export interface HistoryOwner { undo(): unknown; redo?(): unknown }
export const kept = "kept";
// `name`: what the History panel calls the step ("Type text", "Highlight"); its owner's name when none was given.
// `text`: a page edit's change kind, named by the History panel only when it opens.
export interface TextChange { readonly kind: string; readonly inserted: boolean }
export interface HistoryStep { readonly owner: string; readonly name?: string; readonly text?: TextChange }
type Step = HistoryStep;

const limit = 300;
const past: Step[] = [], future: Step[] = [];
const owners = new Map<string, HistoryOwner>();
const listeners = new Set<() => void>();
// `cut`: a new step was the last thing recorded, so every owner's older redo branch is dead.
let state = { canUndo: false, canRedo: false, cut: false };
// The History panel's view: every step oldest first, the ones taken back after `at` (they stay listed until a new step cuts them).
export interface HistoryList { readonly steps: readonly HistoryStep[]; readonly at: number }
let list: HistoryList = { steps: [], at: 0 };
const listListeners = new Set<() => void>();
function publishList() {
  const steps = [...past, ...[...future].reverse()];
  if (list.at === past.length && list.steps.length === steps.length && steps.every((step, index) => step === list.steps[index])) return;
  list = { steps, at: past.length };
  for (const listener of listListeners) listener();
}
function publish(cut = false) {
  publishList();
  const canUndo = past.length > 0, canRedo = future.length > 0;
  if (canUndo === state.canUndo && canRedo === state.canRedo && cut === state.cut) return;
  state = { canUndo, canRedo, cut };
  for (const listener of listeners) listener();
}

export function ownHistory(owner: string, handlers: HistoryOwner) {
  owners.set(owner, handlers);
  return () => { if (owners.get(owner) === handlers) owners.delete(owner); };
}
// The owner made a new step.
export function didStep(owner: string, name?: string | TextChange) {
  past.push(typeof name === "string" ? { owner, name } : name ? { owner, text: name } : { owner });
  if (past.length > limit) past.shift();
  future.length = 0;
  publish(true);
}
let moves = 0;
function move(from: Step[], to: Step[], owner: string) {
  moves += 1;
  const at = from.map(step => step.owner).lastIndexOf(owner);
  to.push(at < 0 ? { owner } : from.splice(at, 1)[0]!);
  publish();
}
// The owner took its newest step back, or put it on again, by any route: its own button, its own keys, or a call from here.
export const undidStep = (owner: string) => move(past, future, owner);
export const redidStep = (owner: string) => move(future, past, owner);
// The owner's steps are gone (its pill closed); with no owner, every step is (another document opened).
export function forgetSteps(owner?: string) {
  for (const steps of [past, future]) {
    const kept = owner === undefined ? [] : steps.filter(step => step.owner !== owner);
    steps.length = 0;
    steps.push(...kept);
  }
  publish(owner !== undefined && state.cut);
}

// A step its owner no longer holds is dropped and the one under it is tried. An owner that is not on screen keeps its step,
// and so does one that answers "kept": it could not take the step back this time (a failure, a conflict to confirm).
// A write still on its way is recorded while the owner works, and the owner takes that newer step back: the walk ends there too.
async function walk(from: Step[], redo: boolean) {
  for (let step = from.at(-1); step; step = from.at(-1)) {
    const owner = owners.get(step.owner), act = redo ? owner?.redo : owner?.undo;
    if (!owner) return false;
    const seen = moves;
    let answer: unknown;
    try { answer = await act?.call(owner); } catch { answer = "kept"; }
    const at = from.indexOf(step);
    if (at < 0 || answer === "kept" || moves !== seen) return true;
    from.splice(at, 1);
    publish(state.cut);
  }
  return false;
}
let running: Promise<unknown> = Promise.resolve();
const queue = (redo: boolean) => {
  const result = running.then(() => walk(redo ? future : past, redo));
  running = result;
  return result;
};
// Resolve false when no step was taken back, so the caller can fall back to its own undo.
export const undoLast = () => queue(false);
export const redoLast = () => queue(true);

export const appHistory = () => state;
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const useAppHistory = () => useSyncExternalStore(subscribe, appHistory);
export const historyList = () => list;
const subscribeList = (listener: () => void) => { listListeners.add(listener); return () => { listListeners.delete(listener); }; };
export const useHistoryList = () => useSyncExternalStore(subscribeList, historyList);

// Jump to the state right after `target` (no target: before every step), one Undo or Redo at a time through the same walk as the keys.
// Stops when a press moves nothing (a step kept, an owner off screen), the target is gone (its pill closed) or a newer jump started.
let jumps = 0;
export async function goToStep(target?: HistoryStep) {
  const jump = ++jumps;
  for (; jump === jumps;) {
    const at = target ? past.lastIndexOf(target) : -1;
    if (target && at < 0 && !future.includes(target)) return false;
    if (target ? at >= 0 && at === past.length - 1 : past.length === 0) return true;
    const before = past.length, redo = at < 0 && !!target;
    if (!await (redo ? redoLast() : undoLast()) || past.length === before) return false;
  }
  return false;
}

// An owner with one timed Undo (a pill): `step` is the thing that can be taken back, nothing when the pill is gone.
export function useOneStep(owner: string, step: unknown, undo: () => unknown) {
  const run = useEffectEvent(undo);
  useEffect(() => {
    if (!step) return;
    didStep(owner);
    const release = ownHistory(owner, { undo: () => { forgetSteps(owner); return run(); } });
    return () => { release(); forgetSteps(owner); };
  }, [owner, step]);
}
