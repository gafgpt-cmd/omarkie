import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect } from "playwright/test";
import { desktopElectron as electron } from "./desktop-launch.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";

// Glass refuses notes in hidden folders; Make cards must still draft the Markdown highlights.
const home = await mkdtemp(path.join(os.tmpdir(), "omarkie-flashcards-refused-"));
const vault = path.join(home, "vault"), folder = path.join(vault, ".study"), file = path.join(folder, "a.md");
const source = "# Gases\n\nFirst: ==helium==.\n\nSecond: ==neon==.\n\nThird: ==argon==.\n";
await mkdir(folder, { recursive: true });
await writeFile(file, source);
const record = { id: "hidden", path: file, name: "a.md", content: source, savedContent: source, diskHash: createHash("sha256").update(source).digest("hex"), lineEnding: "\n" };
await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, activeId: record.id, folder: vault, documents: [record] }));
const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: "en" });
delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({ args: [process.cwd(), ...headlessArguments], env });
try {
  const page = await app.firstWindow(), errors = [];
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
  page.on("pageerror", error => errors.push(error.message));
  const rich = page.locator(".document-editor:not([hidden]) .rich-document");
  await expect(rich.getByRole("heading", { name: "Gases" })).toBeVisible();
  const refused = await page.evaluate(() => window.desktop.glass({ note: ".study/a.md", action: "show" }));
  assert.equal(refused?.ok, false, "Glass must refuse a hidden-folder note for this regression to mean anything");
  await page.getByRole("button", { name: "Learning mode", exact: true }).click();
  const rail = page.getByRole("region", { name: "Layers", exact: true }).or(page.getByRole("group", { name: "Layers", exact: true }));
  await expect(rail).toBeVisible();
  const compact = rail.getByRole("button", { name: "Layers", exact: true }).and(page.locator('[aria-expanded="false"]'));
  if (await compact.isVisible()) await compact.click();
  await rail.getByRole("button", { name: "Study cards", exact: true }).click();
  const cards = page.getByRole("complementary", { name: "Study cards", exact: true });
  await expect(cards.getByText(/Cards in this note:/)).toBeVisible();
  await cards.getByRole("button", { name: "Make cards from highlights and notes", exact: true }).click();
  const answers = cards.getByRole("textbox", { name: "Answer", exact: true });
  await expect(answers).toHaveCount(3);
  assert.deepEqual(await answers.evaluateAll(boxes => boxes.map(box => box.value)), ["helium", "neon", "argon"]);
  assert.deepEqual(errors, []);
  console.log("PASS: Make cards keeps Markdown drafts when Glass refuses the note");
} finally { await closeElectron(app); }
