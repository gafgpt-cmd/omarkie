import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect } from "playwright/test";
import { desktopElectron as electron } from "./desktop-launch.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";
import { deckMagnet } from "../shared/deck-magnet.mjs";
import { parseStudyText } from "../shared/srs-core.mjs";

const home = await mkdtemp(path.join(os.tmpdir(), "omarkie-one-capture-"));
const vault = path.join(home, "vault");
const file = path.join(vault, "anesthesia.md");
const source = "# Anesthesia\n\nSugammadex encapsulates rocuronium selectively.\n";
await mkdir(vault);
await writeFile(file, source);
const record = {
  id: "anes",
  path: file,
  name: "anesthesia.md",
  content: source,
  savedContent: source,
  diskHash: createHash("sha256").update(source).digest("hex"),
  lineEnding: "\n",
};
await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, activeId: record.id, folder: vault, documents: [record] }));
const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: "en" });
delete env.OMARKIE_DEV_URL;
delete env.ELECTRON_RUN_AS_NODE;

const app = await electron.launch({ args: [process.cwd(), ...headlessArguments], env });
try {
  const page = await app.firstWindow();
  const requests = [], errors = [];
  page.on("request", request => { if (/^https?:/.test(request.url())) requests.push(request.url()); });
  page.on("pageerror", error => errors.push(error.message));

  const rich = page.locator(".document-editor:not([hidden]) .rich-document");
  const rail = page.getByRole("region", { name: "Layers", exact: true })
    .or(page.getByRole("group", { name: "Layers", exact: true }));
  const cards = page.getByRole("complementary", { name: "Study cards", exact: true });
  const study = page.getByRole("complementary", { name: "Test me", exact: true });

  await page.reload();
  await expect(rich.getByRole("heading", { name: "Anesthesia" })).toBeVisible();
  await page.getByRole("button", { name: "Learning mode", exact: true }).click();
  await expect(rail).toBeVisible();

  // Select text and trigger 1-click Capture (OM-151: highlight + card + FSRS item, same object, no copy).
  const actions = page.getByRole("group", { name: "Selection actions", exact: true });
  await expect(async () => {
    await rich.getByText("Sugammadex encapsulates rocuronium selectively.", { exact: true }).selectText();
    await page.keyboard.press("Alt+Enter");
    await expect(actions).toBeVisible({ timeout: 500 });
  }).toPass();
  await actions.locator("[data-one-capture]").click();

  // 1) Highlight paints on the page.
  await expect.poll(() => page.evaluate(() => CSS.highlights.has("study-yellow"))).toBe(true);

  // 2) Store has ONLY one mark entry and ZERO duplicate card entries.
  const storePath = path.join(vault, ".omarkie", "store.jsonl");
  const rows = (await readFile(storePath, "utf8")).trim().split("\n").map(line => JSON.parse(line).entry);
  const marks = rows.filter(entry => entry.type === "mark");
  const cardCopies = rows.filter(entry => entry.type === "card");
  assert.equal(marks.length, 1, "one capture writes exactly one mark object");
  assert.equal(cardCopies.length, 0, "one capture must not create a duplicate card copy");
  assert.ok(marks[0].front, "capture mark carries its question front");

  // 3) Study cards shows the same object (flippable Q front / source back).
  const compact = rail.getByRole("button", { name: "Layers", exact: true }).and(page.locator('[aria-expanded="false"]'));
  if (await compact.isVisible()) await compact.click();
  await rail.getByRole("button", { name: "Study cards", exact: true }).click();
  await expect(cards).toContainText("Cards in this note: 0 / 10");
  const captureItem = cards.locator('li[data-one-capture="true"]');
  await expect(captureItem).toHaveCount(1);
  await captureItem.locator("summary").click();
  await expect(captureItem.locator("p")).toContainText("Sugammadex encapsulates rocuronium selectively.");

  // 4) Test me reviews the same object in the unified FSRS queue and writes to study.jsonl.
  await cards.getByRole("button", { name: "Test me", exact: true }).click();
  await study.getByRole("button", { name: "Show answer", exact: true }).click();
  await expect(study).toContainText("Sugammadex encapsulates rocuronium selectively.");
  await study.getByRole("button", { name: "3 · Good", exact: true }).click();
  await expect(study).toContainText("Review complete.");

  const queue = parseStudyText(await readFile(path.join(vault, ".omarkie", "study.jsonl"), "utf8"));
  assert.equal(queue.cards.size, 1);
  const queued = [...queue.cards.values()][0];
  assert.equal(queued.magnet, deckMagnet(marks[0].id), "FSRS card links directly to the single capture mark id");
  assert.equal(queue.reviews.length, 1);
  assert.equal(queue.reviews[0].rating, "good");

  assert.equal(await readFile(file, "utf8"), source);
  assert.deepEqual(requests, []);
  assert.deepEqual(errors, []);
} finally {
  await closeElectron(app);
}
console.log("PASS: OM-151 one capture = highlight + flippable card + FSRS review item (same object, no copy).");
