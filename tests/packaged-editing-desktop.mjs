// Packaged-app editing smoke: what a user does on the installed app, on the Electron it really runs on.
// OMARKIE_EXECUTABLE = installed launcher or Electron binary (default: repository Electron); OMARKIE_APP = app path for a bare Electron.
import { _electron as electron, expect } from "playwright/test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, stat, truncate, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";

// Packaged runs skip the Electron download, so the repository binary loads only when it is the target.
const executablePath = process.env.OMARKIE_EXECUTABLE || (await import("electron")).default;
const app = process.env.OMARKIE_APP || (process.env.OMARKIE_EXECUTABLE ? undefined : ".");
const home = await mkdtemp(path.join(os.tmpdir(), "omarkie-packaged-editing-")), vault = path.join(home, "vault"), file = path.join(vault, "note.md");
await mkdir(vault);
const source = "# Editing\n\nBeta blockers reduce heart rate.\n\nSecond paragraph keeps the highlight.\n";
await writeFile(file, source);
await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, activeId: "n", folder: vault, documents: [{ id: "n", path: file, name: "note.md", content: source, savedContent: source, diskHash: createHash("sha256").update(source).digest("hex"), lineEnding: "\n" }] }));
const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: "en", OMARKIE_TEST_HIDDEN: "0" });
delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;
const args = [...(app ? [app] : []), ...headlessArguments, "--enable-features=CDPScreenshotNewSurface", ...(process.env.OMARKIE_NO_SANDBOX === "1" ? ["--no-sandbox"] : [])];
let application, page;
const pass = (name, detail) => console.log(`ok ${name}: ${detail}`);
const rich = () => page.locator(".rich-document:visible").first();
const learning = () => page.getByTestId("learning-mode-toggle");
const paragraph = index => rich().locator("p").nth(index);
async function launch() {
  application = await electron.launch({ executablePath, args, env, timeout: 60000 });
  page = await application.firstWindow();
  page.setDefaultTimeout(15000);
  await rich().waitFor({ timeout: 60000 });
}
async function more(label) {
  await page.locator(".quick-actions").getByRole("button", { name: "More actions", exact: true }).click();
  await page.locator(".more-menu").getByRole("menuitem", { name: new RegExp(`^${label}`) }).first().click();
}

try {
  // Tiling window managers map the window small, then grow it: the sidebar must show once it fits.
  await launch();
  assert.ok(await page.evaluate(() => innerWidth <= 760), "the window starts narrow, like a tiling compositor's first map");
  await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setBounds({ x: 0, y: 0, width: 1400, height: 900 }));
  await expect(page.locator(".app-shell")).not.toHaveClass(/sidebar-hidden/);
  await expect(page.locator("aside.sidebar")).toBeVisible();
  pass("sidebar", "visible after the window grows past the drawer width");

  // Every bottom-bar button reacts.
  await expect(learning()).toHaveAttribute("aria-pressed", "false");
  await page.locator(".quick-actions").getByRole("button", { name: "Toggle Sidebar", exact: true }).click();
  await expect(page.locator(".app-shell")).toHaveClass(/sidebar-hidden/);
  await page.locator(".quick-actions").getByRole("button", { name: "Toggle Sidebar", exact: true }).click();
  await expect(page.locator(".app-shell")).not.toHaveClass(/sidebar-hidden/);
  for (const name of ["Study cockpit", "Sync", "More actions"]) {
    const button = page.locator(".quick-actions").getByRole("button", { name, exact: true });
    if (!await button.count()) continue;
    await button.click();
    await expect(button).toHaveAttribute("aria-expanded", "true");
    await expect(name === "More actions" ? page.locator(".more-menu") : page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(button).toHaveAttribute("aria-expanded", "false");
  }
  pass("bottom bar", "sidebar toggles, every panel button opens and closes");

  // Learning mode on, as a returning user has it: an edit command must act, not do nothing.
  await learning().click();
  await expect(learning()).toHaveAttribute("aria-pressed", "true");
  await paragraph(0).getByText("heart", { exact: false }).dblclick();
  await more("Bold");
  await expect(learning()).toHaveAttribute("aria-pressed", "false");
  await expect(rich().locator("strong")).toHaveCount(1);
  await page.keyboard.press("Control+s");
  await expect.poll(() => readFile(file, "utf8")).toMatch(/\*\*[^*]+\*\*/u);
  pass("learning edit", "More > Bold leaves Learning mode, bolds the selection and saves");

  // Glass from its own rail button; the highlighter inks and the selection menu clears the tray.
  await learning().click();
  await expect(learning()).toHaveAttribute("aria-pressed", "true");
  const glass = page.locator("[data-glass-toggle]:visible").first();
  await glass.click();
  await expect(glass).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("[data-glass-tray]")).toBeVisible();
  await page.locator('[data-glass-tool="highlighter"]').click();
  const box = await paragraph(1).boundingBox();
  await page.mouse.move(box.x + 5, box.y + box.height / 2); await page.mouse.down();
  for (let step = 1; step <= 10; step++) await page.mouse.move(box.x + 5 + step * 25, box.y + box.height / 2);
  await page.mouse.up();
  await expect(page.locator(".glass-ink path")).toHaveCount(1);
  pass("glass", "rail Glass button opens the tray and the highlighter inks");
  await page.locator('[data-glass-tool="select"]').click().catch(() => {});
  await paragraph(1).getByText("keeps", { exact: false }).dblclick();
  const menu = page.locator(".layers-selection");
  await expect(menu).toBeVisible();
  const [menuBox, trayBox] = [await menu.boundingBox(), await page.locator("[data-glass-tray]").boundingBox()];
  assert.ok(menuBox.y + menuBox.height <= trayBox.y + 1, `selection menu ${JSON.stringify(menuBox)} overlaps the Glass tray ${JSON.stringify(trayBox)}`);
  pass("highlight menu", "the selection menu sits above the Glass tray");
  await page.keyboard.press("Escape");
  await expect.poll(() => page.evaluate(async () => (await window.desktop.glass({ action: "status" })).value?.pending)).toBe(0);
  await application.close();

  // Glass survives a restart, even when the rebuildable index is torn.
  const cache = path.join(env.XDG_CACHE_HOME, "omarkie");
  const [vaultCache] = await readdir(cache);
  const index = path.join(cache, vaultCache, "index.db");
  await truncate(index, Math.floor((await stat(index)).size / 2));
  await writeFile(`${index}-wal`, "torn write-ahead log");
  await launch();
  await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setBounds({ x: 0, y: 0, width: 1400, height: 900 }));
  await expect(learning()).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("[data-glass-toggle]:visible").first()).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".glass-ink path")).toHaveCount(1, { timeout: 30000 });
  await expect.poll(() => page.evaluate(async () => (await window.desktop.glass({ action: "status" })).value?.index?.scanComplete), { timeout: 30000 }).toBe(true);
  pass("restart", "Learning mode, Glass and the highlight persist; a torn index rebuilds");
} finally {
  await application?.close().catch(() => {});
}
