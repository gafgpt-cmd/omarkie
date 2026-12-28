import { expect } from "playwright/test";

// A slow disk for boards: the next `times` board calls of one action wait in the main process until released.
// "answer" holds what the disk already gave; "start" holds the call before it reaches the disk.
export async function holdBoard(app, page, action, { at = "answer", times = 1 } = {}) {
  const gate = await app.evaluateHandle(({ app, ipcMain }, { action, at, times }) => {
    const channel = "document:canvas", original = ipcMain._invokeHandlers.get(channel);
    const { promise, resolve } = Promise.withResolvers();
    const gate = { taken: 0, held: 0, answered: 0, open: resolve };
    // The app waits for a running save before it quits: a case that fails while one is held must still be able to close it.
    app.once("before-quit", resolve);
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, async (event, request) => {
      if (request?.action !== action || gate.taken === times) return original(event, request);
      gate.taken++;
      const early = at === "answer" ? await original(event, request) : undefined;
      gate.held++;
      await promise;
      const reply = early ?? await original(event, request);
      gate.answered++;
      return reply;
    });
    return gate;
  }, { action, at, times });
  return {
    held: () => expect.poll(() => gate.evaluate(gate => gate.held), { message: `${action} is held` }).toBe(times),
    async release() {
      await gate.evaluate(gate => gate.open());
      await expect.poll(() => gate.evaluate(gate => gate.answered), { message: `${action} is answered` }).toBe(times);
      // Replies reach the page in order, so once this later call is back and two frames are painted, the held answer has had its effect.
      await page.evaluate(async () => {
        await window.desktop.canvas({ action: "list" });
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      });
    },
  };
}
