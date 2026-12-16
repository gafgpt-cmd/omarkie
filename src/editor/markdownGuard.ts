// Inline (a blob worker): the desktop page loads from file://, where a module worker URL cannot start.
import GuardWorker from "./markdownGuard.worker?worker&inline";

// Blocks below this size parse and paint in well under a frame budget; only larger ones are probed.
export const guardBlockSize = 8_000;
// Parsing one block over this makes every keystroke in it lag; the probe never holds the note past guardWait.
const guardBudget = 250, guardWait = 3_000;
// Chromium parses N nested inline elements in roughly quadratic time: 20 000 froze the window for
// minutes, a few hundred render instantly.
const guardDepth = 128;
// Rows and cells of one table, or links of one paragraph, all render at once: 60 000 elements took 45 s, 5 000 about 1 s.
const guardElements = 5_000;
// One unbroken run of monospace text with ligatures wraps quadratically: 10 000 characters took 0.6 s.
const guardRun = 4_000;

export interface MarkdownVerdict { rich: boolean; source: boolean }
type Reply = { kind: "rich"; ms: number; depth: number; elements: number; run: number } | { kind: "source"; ms: number };

export function probeMarkdown(blocks: string[]): Promise<MarkdownVerdict> {
  const verdict: MarkdownVerdict = { rich: false, source: false }, { promise, resolve } = Promise.withResolvers<MarkdownVerdict>();
  let worker: Worker;
  try { worker = new GuardWorker(); } catch { return Promise.resolve(verdict); }
  const finish = () => { clearTimeout(deadline); worker.terminate(); resolve(verdict); };
  const deadline = setTimeout(finish, guardWait);
  worker.onmessage = ({ data }: MessageEvent<Reply>) => {
    if (data.kind === "rich") verdict.rich = data.ms <= guardBudget && data.depth <= guardDepth && data.elements <= guardElements && data.run <= guardRun;
    else { verdict.source = data.ms <= guardBudget; finish(); }
  };
  worker.onerror = worker.onmessageerror = finish;
  worker.postMessage(blocks);
  return promise;
}
