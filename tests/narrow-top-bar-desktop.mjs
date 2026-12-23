import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { expect } from "playwright/test";
import { appReady } from "./app-readiness.mjs";
import { desktopElectron as electron } from "./desktop-launch.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";

const scratch = mkdtempSync(path.join(os.tmpdir(), "omarkie-narrow-top-bar-desktop-"));
process.once("exit", () => rmSync(scratch, { recursive: true, force: true }));

const root = fileURLToPath(new URL("..", import.meta.url));
const windowWidth = 1440;

// The bar once ran past a narrow or zoomed window, and pressing Draw slid the whole page to its hidden end.
for (const language of ["en", "es"]) {
  test(`${language}: the top bar fits a narrow or zoomed window: every menu and view word stays inside, and Draw never slides the page`, { skip: process.platform !== "linux" }, async () => {
    const data = await mkdtemp(path.join(scratch, `${language}-`)), file = path.join(data, "note.md"), content = "# Note\n\nText.\n";
    await writeFile(file, content);
    await writeFile(path.join(data, "session.json"), JSON.stringify({ version: 1, activeId: "note", folder: null, documents: [{ id: "note", path: file, name: "note.md", content, savedContent: content, diskHash: null, lineEnding: "\n" }] }));
    const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: data, OMARKIE_LANGUAGE: language });
    delete env.OMARKIE_DEV_URL;
    delete env.ELECTRON_RUN_AS_NODE;
    const app = await electron.launch({ args: [root, ...headlessArguments], env });
    try {
      const page = await app.firstWindow(), errors = [];
      page.on("pageerror", error => errors.push(error.message));
      await appReady(app, page);
      await app.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0].setContentSize(width, 900), windowWidth);
      const outside = selector => page.locator(selector).evaluateAll(items => items.flatMap(item => {
        const box = item.getBoundingClientRect(), hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        return box.left >= 0 && box.right <= innerWidth && item.contains(hit) ? [] : [item.getAttribute("aria-label") ?? item.textContent];
      }));
      const files = page.locator('[data-view="files"]'), draw = page.locator('[data-view="draw"]');
      for (const width of [720, 719, 640, 480, 360]) {
        const at = `${width} CSS px`, intervals = [20];
        await app.evaluate(({ BrowserWindow }, zoom) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(zoom), windowWidth / width);
        await expect.poll(() => page.evaluate(() => innerWidth), { intervals }).toBe(width);
        await expect(page.locator(".menu-bar-item > button")).not.toHaveCount(0);
        await expect.poll(() => outside(".menu-bar-item > button, .view-word"), { message: `covered or off-window in the top bar, ${at}`, intervals }).toEqual([]);
        if (await files.getAttribute("aria-pressed") !== "true") await files.click();
        await expect.poll(() => page.evaluate(() => document.querySelector(".sidebar").getBoundingClientRect().top - document.querySelector(".toolbar").getBoundingClientRect().bottom), { message: `the Files drawer starts right under the top bar, ${at}`, intervals }).toBe(0);
        await files.click();
        assert.deepEqual(await page.evaluate(async () => {
          const off = [];
          for (const menu of document.querySelectorAll(".menu-bar-item > button")) {
            menu.click(); await Promise.resolve();
            const panel = document.querySelector(".menu-bar-panel").getBoundingClientRect();
            if (panel.left < 0 || panel.right > innerWidth) off.push(menu.textContent);
            menu.click(); await Promise.resolve();
          }
          return off;
        }), [], `menus that run off the window, ${at}`);
        for (const pressed of ["true", "false"]) {
          await draw.click();
          await expect(draw).toHaveAttribute("aria-pressed", pressed);
          assert.deepEqual(await page.evaluate(() => [document.documentElement.scrollLeft, document.documentElement.scrollWidth - innerWidth]), [0, 0], `Draw slides the page, ${at}`);
        }
      }
      // The Layers list once stood beside the page here and left a fold no room.
      const pageWidth = () => page.evaluate(() => Math.round(document.querySelector(".writing-area").getBoundingClientRect().width));
      await page.locator('[data-view="layers"]').click();
      await expect(page.locator(".sidebar")).toBeVisible();
      assert.equal(await pageWidth(), 360, "the Layers list lies over the page, 360 CSS px");
      await page.keyboard.press("Control+Shift+H");
      await expect(page.locator(".sidebar")).toBeHidden();
      await expect(page.locator(".fold-unit").first()).toBeVisible();
      assert.equal(await pageWidth(), 360, "the fold has the whole window, 360 CSS px");
      assert.deepEqual(errors, [], "renderer errors");
    } finally {
      await closeElectron(app);
    }
  });
}
