// Regression: a monkey click on Glass Image aborted Electron. A file input's chooser is Chromium's own, so the monkey's
// dialog stub never saw it and Chromium opened GTK's; GTK loads its icons through glycin, which spawns bwrap, and the
// monkey PATH had lost /usr/bin for holding an agent CLI, so GTK's assertion ended the app with SIGABRT.
// On the monkey's own harness, real pointer clicks open the Glass Image picker twice and the custom sticker picker once:
// each chooser must end in the harness's cancel event, not a native chooser's, and the app must stay up.
import assert from "node:assert/strict";
import { desktopElectron as electron } from "./desktop-launch.mjs";
import { closeElectron, headlessArguments } from "./desktop-window.mjs";
import { freshHome, stubMain, watch } from "./monkey-harness.mjs";

if (process.platform === "win32") process.exit(0);

const { env } = await freshHome();
const app = await electron.launch({ args: [process.cwd(), ...headlessArguments], env, timeout: 60_000 });
const problems = [];
let exited = null, closing = false;
app.process().on("exit", (code, signal) => { exited = { code, signal }; });
try {
  const page = await app.firstWindow();
  watch(page, problems);
  page.on("close", () => { if (!closing) problems.push("main window closed"); });
  await stubMain(app);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0, null, { timeout: 30_000 });
  await page.evaluate(() => {
    window.fileCancels = [];
    // Chromium marks a native chooser's cancel trusted; the harness's comes from script.
    document.addEventListener("cancel", event => { if (event.target instanceof HTMLInputElement && event.target.type === "file") window.fileCancels.push({ input: event.target, trusted: event.isTrusted }); }, true);
  });
  const click = async selector => {
    const control = page.locator(selector).first();
    await control.waitFor({ state: "visible", timeout: 10_000 });
    const box = await control.boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  };
  // A chooser left open sends no cancel event: the wait times out, or the app dies first.
  const cancelled = (input, count) => page.waitForFunction(([selector, count]) => window.fileCancels.filter(cancel => cancel.input.matches(selector)).length >= count,
    [input, count], { timeout: 10_000 }).catch(error => { throw new Error(`${input}: chooser ${count} was not answered cancel${exited ? `; Electron exited ${JSON.stringify(exited)}` : ""} (${error.message.split("\n")[0]})`); });

  await click("[data-testid=learning-mode-toggle]");
  await click('[data-glass-toggle][aria-pressed="false"]:visible');
  await click('[data-glass-tray] [data-glass-tool="image"]');
  await cancelled("[data-glass-file]", 1);
  console.log("PASS: Glass Image: the harness answers the chooser cancel");
  await click('[data-glass-tray] [data-glass-tool="image"]');
  await cancelled("[data-glass-file]", 2);
  console.log("PASS: Glass Image again: an answered chooser does not hold back the next");
  await click('[data-glass-tray] [data-glass-tool="sticker"]');
  await click("[data-sticker-custom]");
  await cancelled("[data-sticker-file]", 1);
  console.log("PASS: custom sticker: the harness answers the chooser cancel");

  assert.equal(await page.evaluate(() => window.fileCancels.filter(cancel => cancel.trusted).length), 0, "a native chooser answered");
  problems.push(...await app.evaluate(() => globalThis.monkeyMainErrors.splice(0)));
  assert.equal(exited, null, "Electron exited");
  assert.deepEqual(problems, []);
  console.log("PASS: no native chooser opened, and the app stays up with no error after three file choosers");
} finally {
  closing = true;
  if (!exited) await closeElectron(app);
}
