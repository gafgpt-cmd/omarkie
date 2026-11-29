import type { AskLoss } from "../../../shared/fold-ask.mjs";

// One worker for the session; it stays warm after the first check.
let worker: Worker | null = null, next = 0;
const waiting = new Map<number, { resolve(lost: AskLoss): void; reject(error: Error): void }>();

function start() {
  const created = new Worker(new URL("./foldLoss.worker.ts", import.meta.url), { type: "module" });
  created.onmessage = ({ data }: MessageEvent<{ id: number; lost: AskLoss }>) => { waiting.get(data.id)?.resolve(data.lost); waiting.delete(data.id); };
  created.onerror = event => {
    for (const job of waiting.values()) job.reject(new Error(event.message || "Fold loss worker failed."));
    waiting.clear();
    created.terminate();
    if (worker === created) worker = null;
  };
  return created;
}

/** OM-109 payload the dropped text carries that the shown text lacks (see lostPayload). */
export function foldLoss(shown: string, text: string): Promise<AskLoss> {
  if (!text) return Promise.resolve([]);
  worker ??= start();
  const id = ++next, job = Promise.withResolvers<AskLoss>();
  waiting.set(id, job);
  worker.postMessage({ id, shown, text });
  return job.promise;
}
