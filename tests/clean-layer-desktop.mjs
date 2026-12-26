import { expect } from "playwright/test";
import { desktopElectron as electron } from "./desktop-launch.mjs";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { closeElectron, headlessArguments, isolatedEnvironment, menuCommand } from "./desktop-window.mjs";
import { openView, studyBar } from "./shell-views.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const dir = await mkdtemp(path.join(os.tmpdir(), "omarkie-clean-ui-"));
const file = path.join(dir, "sample.md"), profile = path.join(dir, "profile");
const hookRuns = path.join(dir, "clean-runs");
const hook = fileURLToPath(new URL("./fixtures/clean-script.cjs", import.meta.url));
const source = "# Sample\n\npublisher artifact\n\nMethods\n\nA reconst-\nruction.\n";
await writeFile(file, source);
const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: profile, OMARKIE_LANGUAGE: "en", OMARKIE_TEST_CLEAN_RUN: hookRuns, OMARKIE_CLEAN_SCRIPT: JSON.stringify([process.execPath, hook, "complete"]) });
delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({ args: [root, ...headlessArguments, file], env });
try {
  const page = await app.firstWindow();
  const rich = page.locator(".document-editor:not([hidden]) .rich-document");
  const preview = page.getByRole("region", { name: "Clean layer preview" });
  const open = async () => {
    await menuCommand(page, "Clean converted text…");
    await expect(preview.getByRole("heading", { name: "Methods", exact: true })).toBeVisible();
  };
  const bake = preview.getByRole("button", { name: "Bake into source" });
  const disk = () => readFile(file, "utf8");
  await expect(rich.getByText("publisher artifact", { exact: true })).toBeVisible();
  await expect.poll(() => readFile(path.join(profile, "session.json"), "utf8").catch(() => "")).toContain("sample.md");
  await page.evaluate(() => localStorage.setItem("omarkie-autosave", "false"));
  const chunks = [];
  page.on("request", request => { if (/\/CleanLayer-[^/]+\.js$/.test(request.url())) chunks.push(request.url()); });
  await page.reload();
  await expect(rich.getByText("publisher artifact", { exact: true })).toBeVisible();
  assert.equal(chunks.length, 0);
  await assert.rejects(readFile(hookRuns), { code: "ENOENT" });

  await open();
  assert.ok(chunks.length > 0);
  assert.equal(await readFile(hookRuns, "utf8"), "run\n");
  await expect(preview.getByText("A reconstruction.", { exact: true })).toBeVisible();
  await expect(preview.getByText("publisher artifact", { exact: true })).toHaveCount(0);
  await preview.getByRole("button", { name: "Show changes" }).click();
  await expect(preview.locator("pre").first()).toContainText("publisher artifact");
  await expect(preview.locator("pre").last()).toContainText("## Methods");
  assert.equal(await disk(), source);
  await preview.getByRole("button", { name: "Back to source" }).click();
  await expect(rich.getByText("publisher artifact", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Layers", exact: true }).click();
  await expect(rich).toHaveAttribute("contenteditable", "false");
  await page.locator(".menu-bar").getByRole("button", { name: "File", exact: true }).click();
  const cleanLayer = page.getByRole("menuitem", { name: "Clean converted text…", exact: true });
  await cleanLayer.click();
  await expect(preview.getByRole("heading", { name: "Methods", exact: true })).toBeVisible();
  await bake.click();
  await expect(preview).toBeHidden();
  await expect(rich.getByRole("heading", { name: "Methods", exact: true })).toBeVisible();
  assert.equal(await disk(), source);
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(disk).toContain("## Methods");
  await rich.click();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(rich.getByText("publisher artifact", { exact: true })).toBeVisible();
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(disk).toBe(source);

  // One Escape closes one view: the preview goes and the Study bar behind it stays, from the preview's own button and from
  // its heading, where a click leaves the focus on no control.
  await openView(page, "study");
  await expect(studyBar(page)).toBeVisible();
  await open();
  await expect(preview.getByTestId("clean-back")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(preview).toBeHidden();
  await expect(studyBar(page)).toBeVisible();
  await open();
  await preview.getByRole("heading", { name: "Clean layer preview", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(preview).toBeHidden();
  await expect(studyBar(page)).toBeVisible();

  // A slow disk: the bake's file check is held, so Escape lands while the result is being applied. Neither view closes.
  await app.evaluate(({ ipcMain }) => {
    const channel = "document:check", original = ipcMain._invokeHandlers.get(channel);
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    globalThis.releaseCheck = () => { ipcMain.removeHandler(channel); ipcMain.handle(channel, original); release(); };
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, async (...args) => {
      const value = await original(...args);
      await gate;
      return value;
    });
  });
  await open();
  await bake.focus();
  await page.keyboard.press("Enter");
  await expect(bake).toBeDisabled();
  await page.keyboard.press("Escape");
  await preview.locator(".clean-layer-scroll").focus();
  await page.keyboard.press("Escape");
  await expect(studyBar(page)).toBeVisible();
  await expect(preview).toBeVisible();
  await expect(bake).toBeDisabled();
  await app.evaluate(() => globalThis.releaseCheck());
  await expect(preview).toBeHidden();
  await expect(rich.getByRole("heading", { name: "Methods", exact: true })).toBeVisible();
  await expect(studyBar(page)).toBeVisible();
  await rich.click();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(rich.getByText("publisher artifact", { exact: true })).toBeVisible();

  await open();
  const edited = source + "\nAn external edit.\n";
  await writeFile(file, edited);
  await bake.click();
  await expect(preview.getByRole("alert")).toHaveText("The source changed. Reopen the preview.");
  assert.equal(await disk(), edited);
  console.log("PASS: lazy clean layer, non-destructive preview, diff, bake, save, undo, Escape closing only the preview, and stale source rejection");
} finally { await closeElectron(app); }
