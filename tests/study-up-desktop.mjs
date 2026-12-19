import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect } from "playwright/test";
import { desktopElectron as launch } from "./desktop-launch.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";

// L3: no network, no agent. "Study it up" turns the note's own words into drafts; one Undo takes the run back.
const home = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-study-up-")));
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
const button = page.locator("[data-glass-study-up]");

try {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
  await expect(rich.getByRole("heading", { name: "Sepsis", exact: true })).toBeVisible({ timeout: 30_000 });
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
  if (process.platform === "linux") {
    await page.getByRole("button", { name: "Display", exact: true }).click();
    const item = page.getByRole("menuitemcheckbox", { name: "Learning mode", exact: true });
    if ((await item.getAttribute("aria-checked")) !== "true") await item.click();
    else await page.keyboard.press("Escape");
  } else {
    const toggle = page.getByRole("button", { name: "Learning mode", exact: true });
    if ((await toggle.getAttribute("aria-pressed")) !== "true") await toggle.click();
  }
  await expect(rich).toHaveAttribute("contenteditable", "false");
  await expect(button).toHaveAttribute("title", /works offline/);
  await expect(button).toHaveAttribute("aria-label", "Study it up");

  // Pointer: one click, every kind of piece lands as a local draft.
  await button.click();
  await expect(page.getByText(/Study it up added \d+ drafts/)).toBeVisible({ timeout: 15_000 });
  const marks = await drafts();
  const kinds = new Set(marks.map(magnet => magnet.kind === "card" ? magnet.fields.card : magnet.kind));
  for (const kind of ["prompt", "fold", "highlight", "sticky"]) assert.ok(kinds.has(kind), `${kind} draft present: ${[...kinds]}`);
  assert.ok(marks.every(magnet => magnet.fields.by === "local" && magnet.fields.run === marks[0].fields.run));
  assert.ok(marks.some(magnet => /Not defined in this note: qSOFA/.test(String(magnet.fields.text))), "gap sticky for qSOFA");
  await expect(page.locator("[data-glass-draft]").first()).toBeVisible({ timeout: 15_000 });

  // One Undo takes the whole run back; the note on disk never changed.
  await page.locator("[data-glass-undo]").click();
  await expect.poll(async () => (await drafts()).length, { timeout: 15_000 }).toBe(0);
  assert.equal(hash(await readFile(file, "utf8")), hash(source));

  // Keyboard: focus and Enter does the same.
  await button.focus();
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await drafts()).length, { timeout: 15_000 }).toBe(marks.length);
  assert.equal(hash(await readFile(file, "utf8")), hash(source));
  assert.deepEqual(errors, []);
} finally {
  await closeElectron(app);
}
console.log("study up desktop: ok");
