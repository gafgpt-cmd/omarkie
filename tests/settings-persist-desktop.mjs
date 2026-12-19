// A person turns auto-save off, the app dies without a clean quit, and they keep editing after the relaunch:
// the file on disk must stay as they last saved it.
import { expect } from "playwright/test";
import { desktopElectron as electron } from "./desktop-launch.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { closeElectron, fullSize, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";

const directory = await mkdtemp(path.join(os.tmpdir(), "omarkie-settings-persist-")), file = path.join(directory, "note.md");
const original = "# Note\n\nKept as saved.\n";
await writeFile(file, original, "utf8");
await writeFile(path.join(directory, "session.json"), JSON.stringify({ version: 1, activeId: "note", documents: [{ id: "note", path: file, name: "note.md", content: original, savedContent: original, diskHash: createHash("sha256").update(original).digest("hex"), bom: false, lineEnding: "\n" }] }), "utf8");
const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: directory, OMARKIE_LANGUAGE: "en", OMARKIE_TEST_HIDDEN: "0" });
delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;
let application, page;
async function launch() {
  application = await electron.launch({ args: [process.cwd(), ...headlessArguments], env }); page = await application.firstWindow();
  await fullSize(application, page); await expect(page.locator(".document-editor:not([hidden]) .rich-document")).toBeVisible();
}
const fileMenu = () => page.locator(".menu-bar").getByRole("button", { name: "File", exact: true });
const autosave = () => page.getByRole("menuitemcheckbox", { name: "Auto-save existing files", exact: true });
try {
  await launch();
  await fileMenu().click(); await expect(autosave()).toHaveAttribute("aria-checked", "true");
  await autosave().click();
  await fileMenu().click(); await expect(autosave()).toHaveAttribute("aria-checked", "false"); await page.keyboard.press("Escape");
  // No clean quit: the process is killed the moment the choice is made.
  const exited = new Promise(resolve => application.process().once("exit", resolve));
  application.process().kill("SIGKILL"); await exited;
  await launch();
  await fileMenu().click(); await expect(autosave()).toHaveAttribute("aria-checked", "false"); await page.keyboard.press("Escape");
  const paragraph = page.locator(".document-editor:not([hidden]) .rich-document p").filter({ hasText: "Kept as saved." });
  await paragraph.click(); await page.keyboard.press("End"); await page.keyboard.type(" Unsaved edit.");
  // The draft reaches the session, so the edit is live; auto-save, were it on, writes within its 1.2 s debounce.
  await expect.poll(async () => JSON.parse(await readFile(path.join(directory, "session.json"), "utf8")).documents[0].content).toContain("Unsaved edit.");
  await page.waitForTimeout(3000);
  assert.equal(await readFile(file, "utf8"), original);
  console.log(JSON.stringify({ passed: ["auto-save off survives an abrupt kill; a later edit is not written to disk"] }));
} finally { if (application) await closeElectron(application).catch(() => {}); }
