import { mkdtempSync, rmSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { expect } from "playwright/test";
import { appReady } from "./app-readiness.mjs";
import { desktopElectron as electron } from "./desktop-launch.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";
import { menuCommand } from "./menu-command.mjs";

const scratch = mkdtempSync(path.join(os.tmpdir(), "omarkie-calm-start-desktop-"));
process.once("exit", () => rmSync(scratch, { recursive: true, force: true }));
const root = fileURLToPath(new URL("..", import.meta.url));

test("a first start shows the page alone, and the left column comes back as it was left", async () => {
  const data = path.join(scratch, "data"), folder = path.join(scratch, "vault"), second = path.join(scratch, "second-vault"), file = path.join(folder, "note.md"), content = "# Note\n\nText.\n";
  await mkdir(folder); await mkdir(second); await mkdir(data);
  await writeFile(file, content);
  await writeFile(path.join(data, "session.json"), JSON.stringify({ version: 1, activeId: "note", folder, documents: [{ id: "note", path: file, name: "note.md", content, savedContent: content, diskHash: null, lineEnding: "\n" }] }));
  const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: data, OMARKIE_LANGUAGE: "en" }, { filesClosed: true });
  delete env.OMARKIE_DEV_URL;
  delete env.ELECTRON_RUN_AS_NODE;
  const start = async run => {
    const app = await electron.launch({ args: [root, ...headlessArguments], env });
    try {
      const page = await app.firstWindow();
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
      await appReady(app, page);
      const view = name => page.locator(`[data-view="${name}"]`), pressed = (name, value) => expect(view(name)).toHaveAttribute("aria-pressed", String(value));
      const column = open => expect(page.locator(".sidebar")).toBeVisible({ visible: open });
      await expect.poll(() => page.evaluate(() => innerWidth)).toBe(1440);
      await run({ app, page, view, pressed, column });
    } finally { await closeElectron(app); }
  };
  await start(async ({ view, pressed, column }) => {
    await pressed("files", false); await column(false);
    // Layers brings its own list; leaving it gives the page back alone.
    await view("layers").click(); await pressed("layers", true); await column(true);
    await view("layers").click(); await pressed("layers", false); await column(false);
    await view("layers").click(); await pressed("layers", true);
  });
  await start(async ({ view, pressed, column }) => {
    // Closed from Layers, reopened in Layers: the list never becomes a files column of its own.
    await pressed("layers", true); await column(true);
    await view("layers").click(); await pressed("layers", false); await pressed("files", false); await column(false);
    await view("files").click(); await pressed("files", true); await column(true);
  });
  await start(async ({ view, pressed, column }) => {
    await pressed("files", true); await column(true);
    await view("files").click(); await pressed("files", false); await column(false);
  });
  await start(async ({ app, page, view, pressed, column }) => {
    await pressed("files", false); await column(false);
    await app.evaluate(({ dialog }, folder) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] }); }, folder);
    await menuCommand(page, /^Open folder/, app);
    await pressed("files", true); await column(true);
    // With Layers showing, a folder leaves the list in place, so the next press still closes it.
    await view("layers").click(); await pressed("layers", true);
    await app.evaluate(({ dialog }, folder) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] }); }, second);
    await menuCommand(page, /^Open folder/, app);
    await expect.poll(() => page.evaluate(async () => JSON.stringify(await window.desktop.recent()))).toContain("second-vault");
    await pressed("layers", true);
    await view("layers").click(); await pressed("layers", false);
  });
});
