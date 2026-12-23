import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, realpath, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect } from "playwright/test";
import { desktopElectron as electron } from "./desktop-launch.mjs";
import { spellcheckDictionaries } from "../scripts/spellcheck-dictionaries.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment, menuCommand } from "./desktop-window.mjs";

// A person opens a plain note with typos, sees them underlined, right-clicks one, picks the fix, then turns spelling off.
const root = fileURLToPath(new URL("..", import.meta.url));
const directory = await mkdtemp(path.join(os.tmpdir(), "omarkie-spelling-"));
// Chromium reads <profile>/Dictionaries before it downloads; the packaged app ships them there.
await spellcheckDictionaries(path.join(directory, "Dictionaries"), null, path.join(root, "build/cache"));
const file = path.join(directory, "note.md"), note = "# Plain note\n\nA mispeled wurd and `codez` here.\n";
await writeFile(file, note);
await writeFile(path.join(directory, "session.json"), JSON.stringify({ version: 1, activeId: "note", documents: [{
  id: "note", path: await realpath(file), name: "note.md", content: note, savedContent: note,
  diskHash: createHash("sha256").update(note).digest("hex"), bom: false, encoding: "utf-8", lineEnding: "\n",
}] }));
let application;
try {
  const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: directory, OMARKIE_LANGUAGE: "en" });
  delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;
  application = await electron.launch({ args: [root, ...headlessArguments], env });
  const page = await application.firstWindow(), errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const rich = page.locator(".document-editor:not([hidden]) .rich-document");
  const marks = () => page.evaluate(() => Array.from(CSS.highlights.get("omarkie-spelling") ?? [], range => range.toString()).sort());
  await expect(rich.getByRole("heading", { name: "Plain note" })).toBeVisible();

  // Clean chrome: no spelling or grammar button in plain Markdown.
  await expect(page.getByRole("button", { name: /spell|grammar/i })).toHaveCount(0);
  await expect.poll(marks, { timeout: 15_000 }).toEqual(["mispeled", "wurd"]);

  const { x, y } = await page.evaluate(() => {
    const rect = [...CSS.highlights.get("omarkie-spelling")].find(range => range.toString() === "mispeled").getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  });
  await page.mouse.click(x, y, { button: "right" });
  const menu = page.getByRole("menu", { name: "Spelling suggestions" });
  await expect(menu.getByRole("menuitem", { name: "Add to dictionary" })).toBeVisible();
  if (process.env.OMARKIE_QA_DIR) await page.screenshot({ path: path.join(process.env.OMARKIE_QA_DIR, "spelling-suggestions.png") });
  for (const name of ["Cut", "Copy", "Paste", "Select All"]) await expect(menu.getByRole("menuitem", { name: new RegExp(`^${name}$`, "i") })).toBeVisible();
  await menu.getByRole("menuitem", { name: "misspelled", exact: true }).click();
  await expect(rich.locator("p").first()).toContainText("A misspelled wurd and");
  await expect.poll(marks).toEqual(["wurd"]);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(rich.locator("p").first()).toContainText("A mispeled wurd");

  // Plain text answers a right click too, and Select All from it selects the note.
  await rich.locator("p").first().click({ button: "right", position: { x: 4, y: 4 } });
  await page.getByRole("menu", { name: "Edit" }).getByRole("menuitem", { name: /^select all$/i }).click();
  await expect.poll(() => page.evaluate(() => String(window.getSelection()))).toContain("Plain note");

  // Edit > Spell Check (F7) turns the underlines off and on; the menu shows its state.
  await page.keyboard.press("F7");
  await expect.poll(marks).toEqual([]);
  await menuCommand(page, "Spell Check");
  await expect.poll(marks).toEqual(["mispeled", "wurd"]);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(page.getByRole("menuitemcheckbox", { name: "Spell Check", exact: true })).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  assert.deepEqual(errors, []);
  console.log("PASS: typos underlined in rich view; right-click suggests and replaces with undo; F7 and Edit menu toggle; no toolbar button");
} finally {
  if (application) await closeElectron(application);
}
