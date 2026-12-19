// A busy overlay never outlives its operation. In Learning mode the one wheel path to a dim, centred wait is the note board:
// with the Board layer shown, a zoom-out stroke over the note (Ctrl+wheel down, also how a touchpad pinch arrives) spreads to
// the full board, and the window stays covered until the host answers. A host that never answers used to leave that wait up
// with no way out. Shift+wheel alone must not open it; once open, the wait closes on Esc, on a click outside, or by itself.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect } from "playwright/test";
import { desktopElectron as electron } from "./desktop-launch.mjs";
import { headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";

const executablePath = process.env.OMARKIE_EXECUTABLE || (await import("electron")).default;
const appPath = process.env.OMARKIE_APP || (process.env.OMARKIE_EXECUTABLE ? undefined : process.cwd());
const home = await mkdtemp(path.join(os.tmpdir(), "omarkie-board-busy-"));
const vault = path.join(home, "vault"), file = path.join(vault, "note.md");
const source = `# Busy\n\n${Array.from({ length: 80 }, (_, line) => `Line ${line + 1} of a long note that scrolls in both directions when the reader holds Shift.`).join("\n\n")}\n`;
await mkdir(vault);
await writeFile(file, source, "utf8");
const record = { id: "fixture", path: file, name: "note.md", content: source, savedContent: source, diskHash: createHash("sha256").update(source).digest("hex"), lineEnding: "\n" };
await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, activeId: record.id, folder: vault, documents: [record] }), "utf8");
const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: "en" });
delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({ executablePath, args: [...(appPath ? [appPath] : []), ...headlessArguments], env, timeout: 60000 });
try {
  const page = await app.firstWindow(), errors = [];
  page.on("pageerror", error => errors.push(error.stack || error.message));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
  await page.reload();
  const rich = page.locator(".document-editor:not([hidden]) .rich-document");
  await expect(rich.getByRole("heading", { name: "Busy" })).toBeVisible();
  const toggle = page.getByTestId("learning-mode-toggle");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".study-rail")).toBeVisible();
  const busy = page.locator('.board-picker-backdrop[role="status"]'), cover = page.locator(".board-picker-backdrop");
  async function usable(label) {
    await expect(cover, `${label}: nothing covers the window`).toHaveCount(0);
    // Learning mode keeps the note read-only, so input is proven on the controls: a menu opens and the mode toggles both ways.
    await page.getByRole("button", { name: "Display", exact: true }).click({ timeout: 5000 });
    await expect(page.getByRole("menuitemcheckbox", { name: "Show shared glass", exact: true }), `${label}: menus open`).toBeVisible();
    await page.keyboard.press("Escape");
    await toggle.click({ timeout: 5000 });
    await expect(toggle, `${label}: Learning mode turns off`).toHaveAttribute("aria-pressed", "false");
    await toggle.click({ timeout: 5000 });
    await expect(toggle, `${label}: Learning mode turns back on`).toHaveAttribute("aria-pressed", "true");
  }

  // Shift+wheel over the note, both as the wheel sends it and as a horizontal stroke.
  const box = await rich.getByText("Line 2 of a long note", { exact: false }).boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.keyboard.down("Shift");
  for (let tick = 0; tick < 20; tick++) await page.mouse.wheel(0, tick % 2 ? -120 : 120);
  for (let tick = 0; tick < 20; tick++) await page.mouse.wheel(tick % 2 ? -120 : 120, 0);
  await page.keyboard.up("Shift");
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await usable("Shift+wheel in Learning mode");
  await page.evaluate(() => window.desktop.glassState({ action: "write", visible: true }));
  await page.locator("[data-board-layer-row] .glass-layer-eye").click();
  await expect(page.locator("[data-board-layer]")).toHaveCount(1);
  const line = rich.getByText("Line 2 of a long note", { exact: false });
  await line.scrollIntoViewIfNeeded();
  const over = await line.boundingBox();
  await page.mouse.move(over.x + over.width / 2, over.y + over.height / 2);
  await page.keyboard.down("Shift");
  for (let tick = 0; tick < 6; tick++) await page.mouse.wheel(0, 120);
  await page.keyboard.up("Shift");
  await expect(cover, "Shift+wheel with the Board layer shown opens no wait").toHaveCount(0);

  // A board host that never answers: the wait shows, from the wheel or the Board row, then Esc, a click outside, or the deadline each clear it.
  await app.evaluate(({ ipcMain }) => { ipcMain.removeHandler("document:canvas"); ipcMain.handle("document:canvas", () => new Promise(() => {})); });
  const spread = page.locator("[data-board-layer-row] [data-board-spread]");
  const openBoard = async () => {
    await spread.click();
    await expect(busy).toBeVisible();
  };
  await line.scrollIntoViewIfNeeded();
  const zoom = await line.boundingBox();
  await page.mouse.move(zoom.x + zoom.width / 2, zoom.y + zoom.height / 2);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, 120);
  await page.keyboard.up("Control");
  await expect(busy, "a zoom-out stroke over the note opens the board wait").toBeVisible();
  await page.keyboard.press("Escape");
  await usable("Esc on the wheel-opened board wait");
  await openBoard();
  await busy.click({ position: { x: 10, y: 10 } });
  await usable("click outside the board wait");
  await openBoard();
  await expect(busy, "the wait ends by itself").toHaveCount(0, { timeout: 15_000 });
  await expect(page.getByText("Opening the board took too long. Try again.")).toBeVisible();
  await page.keyboard.press("Escape");
  await usable("after the board deadline");
  assert.deepEqual(errors, [], "no renderer error");
  console.log("PASS: Shift+wheel opens no wait; the wheel-opened or row-opened board wait clears on Esc, click outside, or its deadline with a message");
} finally {
  await app.close();
}
