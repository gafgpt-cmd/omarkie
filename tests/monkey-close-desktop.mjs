// Regression: a monkey trial failed as "Cannot read properties of undefined (reading '_object')" with an empty step list.
// The launcher's close throws when the app reported an error during the run; the trial's cleanup then called Playwright's
// app.process() on an app that had already exited, and that TypeError replaced the trial's problems and steps.
// On the monkey's own harness, each case ends the app through closeTrial, the monkey's cleanup: it must not throw,
// and the problems must say what the app reported.
import assert from "node:assert/strict";
import { once } from "node:events";
import { desktopElectron as electron } from "./desktop-launch.mjs";
import { headlessArguments } from "./desktop-window.mjs";
import { blockedRequests, closeTrial, freshHome, stubMain, watch, within } from "./monkey-harness.mjs";

if (process.platform === "win32") process.exit(0);

async function launch() {
  const { env } = await freshHome();
  const app = await electron.launch({ args: [process.cwd(), ...headlessArguments], env, timeout: 60_000, silentErrors: { allow: [blockedRequests] } });
  const main = app.process(), exited = once(main, "exit");
  const problems = [], consoleErrors = [];
  const page = await app.firstWindow();
  watch(page, problems);
  page.on("console", message => { if (message.type() === "error") consoleErrors.push(message.text()); });
  await stubMain(app);
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0, null, { timeout: 30_000 });
  const ended = async () => (await within(exited, 20_000, "Electron's exit"))[1];
  return { app, page, problems, consoleErrors, main, ended };
}

const closes = async (app, problems, wait) => {
  try { await closeTrial(app, problems, wait); }
  catch (error) { assert.fail(`closeTrial threw ${error.constructor.name}: ${error.message}`); }
};

{
  const { app, page, problems, ended } = await launch();
  const logged = new Promise(resolve => page.on("console", message => { if (message.text().startsWith("monkey-close:")) resolve(); }));
  await page.evaluate(() => console.error("monkey-close: an error the app logged"));
  await within(logged, 10_000, "the logged error");
  await closes(app, problems);
  await ended();
  assert.equal(problems[0], "console.error: monkey-close: an error the app logged");
  assert.match(problems.slice(1).join("\n"), /^app reported: console\.error: monkey-close: an error the app logged \(/);
  assert.equal(problems.length, 2, problems.join("\n"));
  console.log("PASS: an error the app logged reaches the trial's problems through the close, which does not throw");
}

{
  const { app, page, problems, consoleErrors, ended } = await launch();
  const blocked = new Promise(resolve => page.on("console", message => { if (blockedRequests.pattern.test(message.text())) resolve(); }));
  await page.evaluate(() => { const image = new Image(); image.src = "https://example.com/monkey-close.png"; document.body.append(image); });
  await within(blocked, 10_000, "the blocked request's console line");
  await closes(app, problems);
  await ended();
  assert.ok(consoleErrors.some(text => blockedRequests.pattern.test(text)), consoleErrors.join("\n"));
  assert.deepEqual(problems, []);
  console.log("PASS: a remote picture the network block cancels is no problem for the watch or the close");
}

{
  const { app, problems, ended } = await launch();
  await app.evaluate(({ app }) => app.on("before-quit", event => event.preventDefault()));
  const started = Date.now();
  await closes(app, problems, 2_000);
  const signal = await ended();
  assert.equal(signal, "SIGKILL", "the refused quit was expected to hold the close until closeTrial killed the app");
  assert.ok(Date.now() - started < 10_000, `closeTrial took ${Date.now() - started} ms`);
  assert.deepEqual(problems, []);
  console.log("PASS: an app that will not quit is killed after the close's wait, with no problem and no throw");
}

{
  const { app, main, problems, ended } = await launch();
  const gone = once(app, "close");
  main.kill("SIGKILL");
  await within(gone, 20_000, "Playwright's close event");
  await ended();
  await closes(app, problems);
  assert.deepEqual(problems, []);
  console.log("PASS: closing an app Playwright already saw exit neither throws nor adds a problem");
}
