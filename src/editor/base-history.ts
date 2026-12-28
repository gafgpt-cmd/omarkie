// The changes made in Bases, each written on its own and undone in order. One list per vault, kept while the app runs:
// a Base that is closed and opened again still takes back its last change.
import { EditRefused, noteHead, swapHead } from "../../shared/base-edit.mjs";

export type BaseFiles = {
  folder: string;
  read(relative: string): Promise<string | null>;
  // Writes `after` only where the file still says `before`.
  write(relative: string, before: string, after: string): Promise<void>;
};
type Step = { relative: string; before: string; after: string };
const steps = new Map<string, { past: Step[]; future: Step[] }>(), limit = 200;
const isBase = (relative: string) => /\.base$/i.test(relative);

// One write at a time: two quick changes to one note each start from the text the other left.
let last: Promise<unknown> = Promise.resolve();
function inTurn<T>(work: () => Promise<T>) {
  const run = last.then(work);
  last = run.catch(() => {});
  return run;
}

export function baseEdits(files: BaseFiles) {
  if (!steps.has(files.folder)) steps.set(files.folder, { past: [], future: [] });
  const list = steps.get(files.folder)!;
  const read = async (relative: string) => {
    const text = await files.read(relative);
    if (text === null) throw new EditRefused("changed");
    return text;
  };
  // A note gives back its front matter alone, so words written under it since stay. False when nothing is left to do.
  async function swap({ relative }: Step, from: string, to: string) {
    const text = await read(relative), next = isBase(relative) ? text === from ? to : null : swapHead(text, from, to);
    if (next !== null) { await files.write(relative, text, next); return true; }
    if (isBase(relative) ? text === to : swapHead(text, to, to) !== null) return false;
    throw new EditRefused("changed");
  }
  const travel = (back: boolean) => inTurn(async () => {
    const source = back ? list.past : list.future, target = back ? list.future : list.past;
    while (source.length) {
      const step = source.at(-1)!;
      let moved: boolean;
      try { moved = await swap(step, back ? step.after : step.before, back ? step.before : step.after); }
      // A step the file has moved on from can never be taken: it goes, so the one before it can.
      catch (error) { if (error instanceof EditRefused) source.pop(); throw error; }
      source.pop(); target.push(step);
      if (moved) return;
    }
  });
  return {
    get canUndo() { return list.past.length > 0; },
    get canRedo() { return list.future.length > 0; },
    edit: (relative: string, change: (text: string) => string) => inTurn(async () => {
      const text = await read(relative), next = change(text);
      if (next === text) return;
      await files.write(relative, text, next);
      list.past.push(isBase(relative) ? { relative, before: text, after: next } : { relative, before: noteHead(text), after: noteHead(next) });
      list.past.splice(0, list.past.length - limit);
      list.future.length = 0;
    }),
    undo: () => travel(true),
    redo: () => travel(false),
  };
}
