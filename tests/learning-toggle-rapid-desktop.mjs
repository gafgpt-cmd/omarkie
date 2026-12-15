// Rapid Learning mode toggles (2-5 presses by mouse, same-frame and shortcut, with and without Shared Glass) keep the window rendered and the mode matching the press parity;
// a stored retired level migrates away; a forced render error shows the recovery view, reaches the main log, and Try again or Reload bring the app back.
// OMARKIE_EXECUTABLE = installed launcher or Electron binary (default: repository Electron); OMARKIE_APP = app path for a bare Electron.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { _electron as electron, expect } from "playwright/test";
import { headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";

const executablePath = process.env.OMARKIE_EXECUTABLE || (await import("electron")).default;
const appPath = process.env.OMARKIE_APP || (process.env.OMARKIE_EXECUTABLE ? undefined : process.cwd());
const home = await mkdtemp(path.join(os.tmpdir(), "omarkie-learning-toggle-"));
const vault = path.join(home, "vault"), file = path.join(vault, "note.md");
const source = "# Toggle\n\nBeta blockers reduce heart rate.\n\n- one\n- two\n";
await mkdir(vault);
await writeFile(file, source, "utf8");
const record = { id: "fixture", path: file, name: "note.md", content: source, savedContent: source, diskHash: createHash("sha256").update(source).digest("hex"), lineEnding: "\n" };
await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, activeId: record.id, folder: vault, documents: [record] }), "utf8");
// A profile saved before the Simple / Student / Research dial was retired.
await writeFile(path.join(home, "preferences.json"), JSON.stringify({ level: "simple", fontSize: 19 }), "utf8");
const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: "en" });
delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({ executablePath, args: [...(appPath ? [appPath] : []), ...headlessArguments], env, timeout: 60000 });
try {
  const page = await app.firstWindow(), errors = [];
  page.on("pageerror", error => errors.push(error.stack || error.message));
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
  await page.reload();
  const rich = page.locator(".document-editor:not([hidden]) .rich-document");
  await expect(rich.getByRole("heading", { name: "Toggle" })).toBeVisible();
  const toggle = page.getByTestId("learning-mode-toggle");
  for (const name of ["Simple", "Student", "Research"]) await expect(page.getByRole("radio", { name, exact: true }).or(page.getByRole("button", { name, exact: true }))).toHaveCount(0);
  await expect.poll(async () => { const stored = JSON.parse(await readFile(path.join(home, "preferences.json"), "utf8")); return [Object.hasOwn(stored, "level"), stored.fontSize]; },
    { message: "the retired level leaves the stored preferences, the rest stays" }).toEqual([false, 19]);
  await expect(toggle).toBeVisible();
  const rendered = () => page.evaluate(() => (document.getElementById("root")?.childElementCount ?? 0) > 0 && !!document.querySelector(".app-shell"));
  let on = false, shared = false;
  async function settle(label) {
    if (shared) await expect(page.locator(".shared-glass-layer"), `${label}: the shared panel follows the mode`).toHaveCount(on ? 1 : 0);
    await expect(toggle, `${label}: Learning mode matches press parity`).toHaveAttribute("aria-pressed", String(on));
    await expect(page.locator(".study-rail"), `${label}: rail follows the mode`).toHaveCount(on ? 1 : 0);
    if (on) await expect(page.locator(".study-rail")).toBeVisible();
    await expect(rich.getByRole("heading", { name: "Toggle" }), `${label}: the note is still on screen`).toBeVisible();
    assert.equal(await rendered(), true, `${label}: the window still renders the app`);
    assert.deepEqual(errors, [], `${label}: no renderer error`);
  }
  async function bursts(phase) {
    for (const presses of [2, 3, 4, 5]) {
      for (let press = 0; press < presses; press++) await toggle.click({ delay: 0 });
      on = presses % 2 === 1 ? !on : on;
      await settle(`${phase}: ${presses} mouse presses`);
    }
    // The same burst before the first press has even painted, as a double or triple click lands.
    for (const presses of [2, 3, 4, 5]) {
      await toggle.evaluate((button, count) => { for (let press = 0; press < count; press++) button.click(); }, presses);
      on = presses % 2 === 1 ? !on : on;
      await settle(`${phase}: ${presses} same-frame presses`);
    }
    for (const presses of [2, 3, 4, 5]) {
      await rich.focus();
      for (let press = 0; press < presses; press++) await page.keyboard.press("Control+Shift+Y");
      on = presses % 2 === 1 ? !on : on;
      await settle(`${phase}: ${presses} shortcut presses`);
    }
  }
  await bursts("plain");
  // Shared Glass shows its panel inside Learning mode, next to the note the editor redraws on every toggle.
  if (on) { await toggle.click(); on = false; await settle("Learning off before Shared Glass"); }
  await page.getByRole("button", { name: "Display", exact: true }).click();
  const sharedItem = page.getByRole("menuitemcheckbox", { name: "Show shared glass", exact: true });
  if ((await sharedItem.getAttribute("aria-checked")) !== "true") await sharedItem.click(); else await page.keyboard.press("Escape");
  await toggle.click(); on = true;
  shared = true;
  await settle("Shared Glass on");
  await bursts("Shared Glass");
  console.log("PASS: rapid Learning mode toggles keep the window rendered and the mode consistent");

  // Any render error that still gets through shows the recovery view, reaches the main-process log, and both ways back restore the app.
  const logged = new Promise(resolve => app.process().stderr.on("data", chunk => { if (String(chunk).includes("Omarkie renderer error")) resolve(true); }));
  async function breakNextRemoval() {
    await page.evaluate(() => {
      const remove = Node.prototype.removeChild;
      Node.prototype.removeChild = function () { Node.prototype.removeChild = remove; throw new Error("forced removal failure"); };
    });
  }
  if (!on) { await toggle.click(); on = true; await settle("Learning on before the forced error"); }
  await breakNextRemoval();
  await toggle.click();
  const recovery = page.locator("[data-renderer-error]");
  await expect(recovery).toBeVisible();
  await expect(recovery).toContainText("forced removal failure");
  assert.equal(await Promise.race([logged, new Promise(resolve => setTimeout(() => resolve(false), 5000))]), true, "the stack reaches the main-process log");
  errors.length = 0;
  await recovery.getByRole("button", { name: "Try again" }).click();
  await expect(rich.getByRole("heading", { name: "Toggle" })).toBeVisible();
  assert.equal(await rendered(), true, "Try again brings the app back");
  await breakNextRemoval();
  await toggle.click();
  await expect(recovery).toBeVisible();
  errors.length = 0;
  await recovery.getByRole("button", { name: "Reload" }).click();
  await expect(rich.getByRole("heading", { name: "Toggle" })).toBeVisible();
  assert.equal(await rendered(), true, "Reload brings the app back");
  await expect(recovery).toHaveCount(0);
  console.log("PASS: a render error shows the recovery view, is logged, and Try again or Reload restore the app");
} finally {
  await app.close();
}
