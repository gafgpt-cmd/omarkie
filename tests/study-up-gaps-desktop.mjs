import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect } from "playwright/test";
import { desktopElectron as launch } from "./desktop-launch.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";
import { findTool } from "./glass-tray.mjs";

// L5: a run on a note with an undefined term lists it under What is missing; one click adds a draft definition card;
// the note board gets key cards with arrows, in the same Undo step as the drafts.
const home = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-study-gaps-")));
const vault = path.join(home, "vault"), doc = "sepsis.md", file = path.join(vault, doc);
const source = `# Sepsis

## Recognition

**Sepsis** is organ dysfunction caused by a dysregulated host response to infection. Screen with qSOFA at the bedside.

## Treatment

Give 30 mL/kg of crystalloid within the first 3 hours for hypotension or high lactate.

Start a vasopressor when **MAP** stays below 65 mmHg after fluids; norepinephrine is first line.
`;
await mkdir(path.join(vault, ".omarkie", "glass"), { recursive: true });
await writeFile(path.join(vault, ".omarkie", "glass", "vault.json"), `${JSON.stringify({ version: 1, visible: true })}\n`);
await writeFile(file, source, "utf8");
const hash = text => createHash("sha256").update(text).digest("hex");
const record = { id: "fixture", path: file, name: doc, content: source, savedContent: source, diskHash: hash(source), lineEnding: "\n" };
await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, activeId: record.id, folder: vault, documents: [record] }), "utf8");
const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: "en" });
delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;

const app = await launch.launch({ args: [process.cwd(), ...headlessArguments], env });
const page = await app.firstWindow(), errors = [];
page.on("pageerror", error => errors.push(error.message));
const rich = page.locator(".document-editor:not([hidden]) .rich-document");
const glass = (request) => page.evaluate(request => window.desktop.glass({ note: "sepsis.md", ...request }), request);
const drafts = async () => (await glass({ action: "list" })).value.magnets.filter(magnet => !magnet.deleted && magnet.fields?.proposed);

try {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
  await expect(rich.getByRole("heading", { name: "Sepsis", exact: true })).toBeVisible({ timeout: 30_000 });
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
  if (process.platform === "linux") {
    await page.getByRole("button", { name: "Display", exact: true }).click();
    const item = page.getByRole("menuitemcheckbox", { name: "Layers", exact: true });
    if ((await item.getAttribute("aria-checked")) !== "true") await item.click();
    else await page.keyboard.press("Escape");
  } else {
    const toggle = page.getByRole("button", { name: "Layers", exact: true });
    if ((await toggle.getAttribute("aria-pressed")) !== "true") await toggle.click();
  }
  await expect(rich).toHaveAttribute("contenteditable", "false");
  const row = await findTool(page, "[data-glass-study-up]");
  await expect(row).toHaveAttribute("title", /works offline/);
  await expect(row).toHaveAccessibleName("Study it up");

  const board = async () => JSON.parse((await page.evaluate(() => window.desktop.canvas({ action: "pair", note: "sepsis.md" }))).value?.text ?? "{}");
  const ours = async () => { const canvas = await board(); return { cards: (canvas.nodes ?? []).filter(node => node.id.startsWith("su-")), edges: canvas.edges ?? [] }; };
  const gapRow = page.locator('[data-layer-row="gaps"] [data-gap="qSOFA"]'), fix = page.locator('[data-gap-fix="qSOFA"]');

  await row.click();
  await expect(page.getByText(/Study it up added \d+ drafts/)).toBeVisible({ timeout: 15_000 });
  await expect(gapRow).toBeVisible();
  await expect(fix).toHaveAttribute("title", /Undo removes it/);
  const run = (await drafts())[0].fields.run;

  // The prepared board: the note as the key card, one card per section, an arrow to each.
  const placed = await ours();
  assert.ok(placed.cards.length >= 3, `board cards: ${placed.cards.length}`);
  assert.ok(placed.cards.some(card => card.file === "sepsis.md") && placed.cards.some(card => /### Treatment/.test(card.text ?? "")));
  const root = placed.cards.find(card => card.file === "sepsis.md").id;
  assert.equal(placed.edges.filter(edge => edge.fromNode === root).length, placed.cards.length - 1);

  // Pointer: one click adds a draft AI card asking the term, in the same run, with no answer made up.
  await fix.click();
  await expect(fix).toBeDisabled({ timeout: 15_000 });
  const card = (await drafts()).find(magnet => magnet.fields.kind === "card" && magnet.fields.gap === "qSOFA");
  assert.equal(card.fields.card, "ai");
  assert.equal(card.fields.question, "What is qSOFA?");
  assert.equal(card.fields.answer, "");
  assert.equal(card.fields.run, run);

  // Undo takes the card back; the fix is offered again. Keyboard: Enter on the button adds it again.
  await page.locator("[data-glass-undo]").click();
  await expect(fix).toBeEnabled({ timeout: 15_000 });
  await fix.focus();
  await page.keyboard.press("Enter");
  await expect(fix).toBeDisabled({ timeout: 15_000 });

  // Undo the card, then the run: drafts and board cards go together; the note never changed.
  await page.locator("[data-glass-undo]").click();
  await expect(fix).toBeEnabled({ timeout: 15_000 });
  await page.locator("[data-glass-undo]").click();
  await expect.poll(async () => (await drafts()).length, { timeout: 15_000 }).toBe(0);
  await expect.poll(async () => (await ours()).cards.length, { timeout: 15_000 }).toBe(0);
  await expect(gapRow).toHaveCount(0);
  assert.equal(hash(await readFile(file, "utf8")), hash(source));
  assert.deepEqual(errors, []);
} finally {
  await closeElectron(app);
}
console.log("study up gaps desktop: ok");
