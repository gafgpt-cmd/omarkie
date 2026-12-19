import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, realpath, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect } from "playwright/test";
import { desktopElectron as launch } from "./desktop-launch.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";

// L1: AI marks arrive as dashed drafts. Accept or reject one, per layer or all; a run is one undo step.
const home = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-drafts-")));
const vault = path.join(home, "vault"), doc = "practice.md", file = path.join(vault, doc);
const first = "Recall the answer before looking it up.";
const source = `# Retrieval practice\n\n${first}\n\nLeave a day before your next review.\n`;
const anchor = { version: 1, landmarks: [{ kind: "block", block: first, headings: ["Retrieval practice"], line: 3 }] };
await mkdir(path.join(vault, ".omarkie", "glass"), { recursive: true });
await writeFile(path.join(vault, ".omarkie", "glass", "vault.json"), `${JSON.stringify({ version: 1, visible: true })}\n`);
await writeFile(file, source, "utf8");
const record = { id: "fixture", path: file, name: doc, content: source, savedContent: source, diskHash: createHash("sha256").update(source).digest("hex"), lineEnding: "\n" };
await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, activeId: record.id, folder: vault, documents: [record] }), "utf8");
const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: "en" });
delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;

const app = await launch.launch({ args: [process.cwd(), ...headlessArguments], env });
const page = await app.firstWindow(), errors = [];
page.on("pageerror", error => errors.push(error.message));
const rich = page.locator(".document-editor:not([hidden]) .rich-document");
const glass = (request) => page.evaluate(request => window.desktop.glass({ note: "practice.md", ...request }), request);
const stored = async () => (await glass({ action: "list" })).value.magnets.filter(magnet => !magnet.deleted);
async function ready() {
  await expect(rich.getByRole("heading", { name: "Retrieval practice", exact: true })).toBeVisible({ timeout: 30_000 });
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
  if (process.platform === "linux") {
    await page.getByRole("button", { name: "Display", exact: true }).click();
    const item = page.getByRole("menuitemcheckbox", { name: "Learning mode", exact: true });
    if ((await item.getAttribute("aria-checked")) !== "true") await item.click();
    else await page.keyboard.press("Escape");
  } else {
    const button = page.getByRole("button", { name: "Learning mode", exact: true });
    if ((await button.getAttribute("aria-pressed")) !== "true") await button.click();
  }
  await expect(rich).toHaveAttribute("contenteditable", "false");
}
const draftNote = (id, text, x, y, extra = {}) => ({ action: "add", magnet: id, historyGroup: "run-desk1",
  fields: { kind: "sticky", text, color: "yellow", anchor, x, y, w: 180, h: 90, proposed: true, by: "ai", run: "run-desk1", ...extra } });

try {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
  await ready();
  for (const add of [
    draftNote("d-one", "Spacing beats cramming", 380, 0, { credit: { url: "https://example.org/spacing", title: "Spacing study", date: "2024" } }),
    draftNote("d-two", "Test yourself first", 380, 120),
    draftNote("d-three", "Sleep consolidates", 380, 240),
  ]) assert.equal((await glass(add)).ok, true);
  await page.reload();
  await ready();

  const frame = id => page.locator(`[data-glass-draft="${id}"]`);
  for (const id of ["d-one", "d-two", "d-three"]) await expect(frame(id)).toBeVisible();
  await expect(frame("d-one")).toHaveCSS("border-top-style", "dashed");
  await expect(frame("d-one").locator(".glass-draft-tag")).toHaveText("AI");
  const chip = frame("d-one").locator("[data-draft-credit]");
  await expect(chip).toHaveText("Spacing study");
  await expect(chip).toHaveAttribute("href", "https://example.org/spacing");
  for (const button of await page.locator("[data-draft-accept], [data-draft-reject]").all()) assert.ok(await button.getAttribute("title"), "every draft button has a tooltip");

  // Drafts stay out of review until accepted.
  const refused = await glass({ action: "srs-card", magnet: "d-two", front: "Q", back: "A" });
  assert.equal(refused.ok, false);
  assert.match(refused.error, /Accept this draft/);

  // Accept one with the pointer: the frame goes, the mark stays, the flag clears.
  await page.locator('[data-draft-accept="d-one"]').click();
  await expect(frame("d-one")).toHaveCount(0);
  await expect(page.locator('[data-magnet="d-one"]')).toBeVisible();
  await expect.poll(async () => (await stored()).find(magnet => magnet.id === "d-one")?.fields.proposed).toBe(false);

  // Reject one by keyboard: focus the button, press Enter.
  await page.locator('[data-draft-reject="d-two"]').focus();
  await page.keyboard.press("Enter");
  await expect(page.locator('[data-magnet="d-two"]')).toHaveCount(0);
  await expect.poll(async () => (await stored()).map(magnet => magnet.id).sort()).toEqual(["d-one", "d-three"]);

  // Undo brings the rejected draft back as a draft.
  await page.locator("[data-glass-undo]").click();
  await expect(frame("d-two")).toBeVisible();

  // The Layers panel row: count, open the groups, accept the notes layer in one go.
  const tray = page.locator('[data-layer-row="drafts"]');
  await expect(tray.locator("small").first()).toHaveText("2");
  await tray.locator("[data-draft-tray-toggle]").click();
  await expect(tray.locator('[data-draft-layer="notes"]')).toContainText("Notes");
  await tray.locator('[data-draft-accept-group="layer:notes"]').click();
  await expect(tray).toHaveCount(0);
  await expect(page.locator("[data-glass-draft]")).toHaveCount(0);
  await expect.poll(async () => (await stored()).filter(magnet => magnet.fields.proposed === true).length).toBe(0);

  // One undo reverts the whole batch accept.
  await page.locator("[data-glass-undo]").click();
  await expect(page.locator("[data-glass-draft]")).toHaveCount(2);

  // Accept all from the row button.
  await page.locator("[data-draft-accept-all]").click();
  await expect(page.locator("[data-glass-draft]")).toHaveCount(0);
  // The tray hides drafts at once; wait for every accept to be saved, or a late one splits the next run's Undo group.
  await expect.poll(async () => (await stored()).filter(magnet => magnet.fields.proposed === true).length).toBe(0);

  // A new run of three: one undo takes the whole run away.
  for (const id of ["r-a", "r-b", "r-c"]) assert.equal((await glass({ ...draftNote(id, id, 600, 0), historyGroup: "run-desk2",
    fields: { ...draftNote(id, id, 600, 0).fields, run: "run-desk2" } })).ok, true);
  await expect.poll(async () => (await stored()).filter(magnet => magnet.id.startsWith("r-")).length).toBe(3);
  assert.equal((await glass({ action: "undo" })).ok, true);
  await expect.poll(async () => (await stored()).filter(magnet => magnet.id.startsWith("r-")).length).toBe(0);
  assert.deepEqual(errors, []);
} finally {
  await closeElectron(app);
}
console.log("glass drafts desktop: ok");
