import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect } from "playwright/test";
import { desktopElectron as launch } from "./desktop-launch.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";

// Regression: a language switch, and the error screen's Reload button, reloaded the window at once: a Glass mark still
// queued in the page behind a slow save was lost with it.
const home = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-language-glass-")));
const vault = path.join(home, "vault"), doc = "language.md", file = path.join(vault, doc);
const heading = "Language switch";
const source = `# ${heading}\n\nRecall the answer before looking it up.\n`;
await mkdir(path.join(vault, ".omarkie", "glass"), { recursive: true });
await writeFile(path.join(vault, ".omarkie", "glass", "vault.json"), `${JSON.stringify({ version: 1, visible: true })}\n`);
await writeFile(file, source, "utf8");
const record = { id: "fixture", path: file, name: doc, content: source, savedContent: source, diskHash: createHash("sha256").update(source).digest("hex"), lineEnding: "\n" };
await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, activeId: record.id, folder: vault, documents: [record] }), "utf8");
const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: "en", OMARKIE_TEST_GLASS_HOLD: "1" });
delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;

const rich = page => page.locator(".document-editor:not([hidden]) .rich-document");
const stickies = async page => (await page.evaluate(async note => {
  const reply = await window.desktop.glass({ action: "list", note });
  if (!reply?.ok) throw new Error(reply?.error ?? "list failed");
  return reply.value.magnets ?? [];
}, doc)).filter(magnet => (magnet.fields?.kind ?? magnet.kind) === "sticky").length;

const glassReady = async page => {
  await expect(page.locator(".glass-layer")).toHaveAttribute("data-glass", "on");
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:glass-ready").length > 0);
};

const app = await launch.launch({ args: [process.cwd(), ...headlessArguments], env });
// Two stickies made by key: the first one's save is held in the main process, so the second waits in the page behind it.
const queueTwo = async (page, shown) => {
  await app.evaluate(() => {
    const held = new Promise(resolve => { globalThis.omarkieTestRelease = resolve; });
    globalThis.omarkieTestHeldAdds = 0;
    globalThis.omarkieTestGlassHold = request => {
      if (request?.action !== "add" || request.fields?.kind !== "sticky") return undefined;
      globalThis.omarkieTestHeldAdds += 1;
      return globalThis.omarkieTestHeldAdds === 1 ? held : undefined;
    };
  });
  await page.evaluate(() => { window.omarkieTestPage = true; });
  for (const count of [1, 2]) {
    await page.keyboard.press("n");
    await expect(page.locator(".glass-note")).toHaveCount(shown + count);
    // A new sticky takes the caret, and a second N would be typed into it.
    await expect(page.locator(".glass-note-text:focus")).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(page.locator(".glass-note-text:focus")).toHaveCount(0);
  }
  await expect.poll(() => app.evaluate(() => globalThis.omarkieTestHeldAdds)).toBe(1);
};
const release = () => app.evaluate(() => { globalThis.omarkieTestRelease(); });
// Nothing announces a reload that stays away, so this gives a hasty one half a second to show.
const stillHere = async (page, message) => {
  await page.waitForTimeout(500);
  assert.equal(await page.evaluate(() => window.omarkieTestPage), true, message);
};
try {
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
  await expect(rich(page).getByRole("heading", { name: heading, exact: true })).toBeVisible();
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
  await page.getByRole("button", { name: "Display", exact: true }).click();
  const layers = page.getByRole("menuitemcheckbox", { name: "Layers", exact: true });
  if ((await layers.getAttribute("aria-checked")) !== "true") await layers.click();
  else await page.keyboard.press("Escape");
  await glassReady(page);
  const before = await stickies(page);

  await queueTwo(page, before);
  await page.keyboard.press("ControlOrMeta+,");
  await page.getByRole("dialog", { name: "Preferences", exact: true }).getByLabel("Interface Language", { exact: true }).selectOption("es");
  await expect.poll(() => readFile(path.join(home, "language"), "utf8").catch(() => "")).toBe("es");
  await stillHere(page, "the language switch waits for the queued Glass writes");
  await release();
  await page.waitForFunction(() => document.documentElement.lang === "es", null, { timeout: 30_000 });
  await expect.poll(() => stickies(page)).toBe(before + 2);

  // The error screen's Reload button makes this same call; a drawing error leaves the queue of the page behind it intact.
  await glassReady(page);
  await expect(page.locator(".glass-note")).toHaveCount(before + 2);
  await queueTwo(page, before + 2);
  await page.evaluate(() => window.desktop.reloadWindow());
  await stillHere(page, "the error screen's reload waits for the queued Glass writes");
  await release();
  await page.waitForFunction(() => window.omarkieTestPage === undefined, null, { timeout: 30_000 });
  await expect.poll(() => stickies(page)).toBe(before + 4);
  console.log("PASS: a language switch and the error screen's reload each keep two stickies made just before, the second still queued behind a slow save");
} finally {
  await closeElectron(app);
  await rm(home, { recursive: true, force: true });
}
