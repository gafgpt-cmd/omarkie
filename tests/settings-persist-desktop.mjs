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

  // An installed theme asks before it is replaced, and leaves through the Trash. Stand-ins answer the native dialogs.
  const source = path.join(directory, "mine.css"), installed = path.join(directory, "themes", "mine.css");
  await writeFile(source, "body { outline-color: red }");
  await application.evaluate(({ dialog, shell }, { source, bin }) => {
    globalThis.asked = []; globalThis.answer = 0;
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [source] });
    dialog.showMessageBox = async (window, options) => { globalThis.asked.push(options.message); return { response: globalThis.answer }; };
    shell.trashItem = async item => process.mainModule.require("node:fs").renameSync(item, bin);
  }, { source, bin: path.join(directory, "trashed.css") });
  await page.keyboard.press("ControlOrMeta+,");
  const preferences = page.getByRole("dialog", { name: "Preferences", exact: true });
  const picker = preferences.getByRole("combobox", { name: "Theme", exact: true });
  const install = preferences.getByRole("button", { name: "Install CSS Theme…", exact: true });
  const remove = preferences.getByRole("button", { name: "Remove theme", exact: true });
  await expect(picker).toBeVisible();
  await expect(remove).toHaveCount(0);
  await install.click();
  await expect(picker).toHaveValue("custom:mine.css");
  await writeFile(source, "body { outline-color: blue }");
  await install.click();
  await expect.poll(() => application.evaluate(() => globalThis.asked)).toEqual(["A theme named mine is already installed."]);
  assert.equal(await readFile(installed, "utf8"), "body { outline-color: red }");
  await application.evaluate(() => { globalThis.answer = 1; });
  await install.click();
  await expect.poll(() => readFile(installed, "utf8")).toBe("body { outline-color: blue }");
  await remove.click();
  await expect(picker).toHaveValue("light");
  await expect(remove).toHaveCount(0);
  assert.equal(await readFile(path.join(directory, "trashed.css"), "utf8"), "body { outline-color: blue }");
  console.log(JSON.stringify({ passed: ["auto-save off survives an abrupt kill; a later edit is not written to disk", "an installed theme is replaced only on confirmation and removed to the Trash"] }));
} finally { if (application) await closeElectron(application).catch(() => {}); }
