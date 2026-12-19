import assert from "node:assert/strict";
import { expect } from "playwright/test";
import { mkdtemp, realpath } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { launchDesktop } from "./desktop-launch.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";

// Intent: a desktop suite must fail when the app logs an unhandled error (no-silent-error launch helper).
// Each case launches the real app, provokes one kind of error the way the app itself could hit it, and expects the
// app.close() every suite reaches in its cleanup to throw; the allow-listed case proves the exception path passes.
async function launch(silentErrors) {
  const directory = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-silent-error-")));
  const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: directory, OMARKIE_LANGUAGE: "en" });
  delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;
  const application = await launchDesktop({ args: [process.cwd(), ...headlessArguments], env, silentErrors });
  const page = await application.firstWindow();
  await page.locator(".app-shell").waitFor();
  return { application, page };
}
async function closeFailure(application) {
  try { await closeElectron(application); } catch (error) { return error.message; }
  return undefined;
}
// The helper records in the background, so a case waits for its error to appear instead of sleeping.
async function reported(application, pattern) {
  await expect.poll(async () => { await application.silentErrors.drain(); return application.silentErrors.failures.some(line => pattern.test(line)); }, { timeout: 15_000 }).toBe(true);
}
const cases = {
  async "a quiet run closes cleanly"() {
    const { application } = await launch();
    assert.equal(await closeFailure(application), undefined);
  },
  async "an uncaught page error fails the suite"() {
    const { application, page } = await launch();
    await page.evaluate(() => { setTimeout(() => { throw new Error("silent page boom"); }); });
    await reported(application, /silent page boom/);
    assert.match(await closeFailure(application) ?? "", /page error: .*silent page boom/);
  },
  async "console.error fails the suite"() {
    const { application, page } = await launch();
    await page.evaluate(() => console.error("silent console boom"));
    await reported(application, /silent console boom/);
    assert.match(await closeFailure(application) ?? "", /console\.error: silent console boom/);
  },
  async "an unhandled rejection in the main process fails the suite"() {
    const { application } = await launch();
    await application.evaluate(() => { Promise.reject(new Error("silent main rejection")); });
    await reported(application, /silent main rejection/);
    assert.match(await closeFailure(application) ?? "", /main log: Omarkie unhandled rejection: Error: silent main rejection/);
  },
  async "an uncaught exception in the main process fails the suite"() {
    const { application } = await launch();
    await application.evaluate(() => { setTimeout(() => { throw new Error("silent main exception"); }); });
    await reported(application, /silent main exception/);
    assert.match(await closeFailure(application) ?? "", /main log: Omarkie uncaught exception: Error: silent main exception/);
  },
  async "a renderer error the page reports to the main log fails the suite"() {
    const { application, page } = await launch();
    await page.evaluate(() => window.desktop.reportError("silent boundary stack"));
    await reported(application, /silent boundary stack/);
    assert.match(await closeFailure(application) ?? "", /main log: Omarkie renderer error: silent boundary stack/);
  },
  async "a crashed renderer fails the suite"() {
    const { application } = await launch();
    await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.forcefullyCrashRenderer());
    await reported(application, /render process gone \(crashed/);
    assert.match(await closeFailure(application) ?? "", /render process gone \(crashed/);
  },
  async "an allow-listed error with a reason passes and others still fail"() {
    const { application, page } = await launch({ allow: [{ pattern: /expected failure path/, reason: "this suite provokes the failure path on purpose" }] });
    // Console events keep their order, so once the second line is reported the first was already judged.
    await page.evaluate(() => { console.error("expected failure path"); console.error("something else"); });
    await reported(application, /something else/);
    const message = await closeFailure(application) ?? "";
    assert.match(message, /console\.error: something else/);
    assert.doesNotMatch(message, /expected failure path/);
  },
  async "an allow entry without a reason is refused before launch"() {
    await assert.rejects(() => launch({ allow: [{ pattern: /x/, reason: "" }] }), /needs a pattern \(RegExp\) and a reason/);
  },
};
for (const [name, run] of Object.entries(cases)) {
  await run();
  console.log(`PASS: ${name}`);
}
