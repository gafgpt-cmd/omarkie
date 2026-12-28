// A parser silent for this many ticks (3 s) is stuck. Ticks, not one timer: a window that was itself held up
// for seconds gets one late tick, so the answer already waiting for it still counts.
const tick = 250, stuck = 12;

// Whether both views can show these blocks without freezing.
// Inline (a blob worker): the desktop page loads from file://, where a module worker URL cannot start.
export async function probeMarkdown(blocks: string[]): Promise<boolean> {
  const { promise, resolve } = Promise.withResolvers<boolean>();
  let worker: Worker, silent = 0;
  try { worker = new (await import("./markdownGuard.worker?worker&inline")).default(); } catch { return false; }
  const finish = (safe: boolean) => { clearInterval(watch); worker.terminate(); resolve(safe); };
  const watch = setInterval(() => { if (++silent >= stuck) finish(false); }, tick);
  worker.onmessage = ({ data }: MessageEvent<"reading" | boolean>) => { silent = 0; if (typeof data === "boolean") finish(data); };
  worker.onerror = worker.onmessageerror = () => finish(false);
  worker.postMessage(blocks);
  return promise;
}
