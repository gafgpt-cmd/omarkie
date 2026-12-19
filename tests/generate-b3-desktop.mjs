import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect } from "playwright/test";
import { desktopElectron as electron } from "./desktop-launch.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";

const home = await mkdtemp(path.join(os.tmpdir(), "omarkie-generate-b3-"));
const vault = path.join(home, "vault");
const file = path.join(vault, "pharmacology.md");
const source = [
  "# Pharmacology",
  "",
  "## Induction",
  "",
  "| Agent | Receptor | Dose |",
  "| --- | --- | --- |",
  "| Propofol | GABA-A | 2 mg/kg |",
  "| Ketamine | NMDA | 1.5 mg/kg |",
  "| Etomidate | GABA-A | 0.3 mg/kg |",
  "",
  "==Sugammadex== encapsulates rocuronium rapidly.",
  "",
  "## Reversal",
  "",
  "Q: Which drug reverses opioid respiratory depression?",
  "A: Naloxone",
  "",
  "Flumazenil :: benzodiazepine antagonist",
  "Atropine ::: muscarinic antagonist",
  "",
].join("\n");

await mkdir(vault);
await writeFile(file, source);
const record = {
  id: "pharm",
  path: file,
  name: "pharmacology.md",
  content: source,
  savedContent: source,
  diskHash: createHash("sha256").update(source).digest("hex"),
  lineEnding: "\n",
};
await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, activeId: record.id, folder: vault, documents: [record] }));
const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: "en" });
delete env.OMARKIE_DEV_URL;
delete env.ELECTRON_RUN_AS_NODE;

async function glass(page, request) {
  const reply = await page.evaluate(req => window.desktop.glass(req), request);
  assert.ok(reply?.ok, reply?.error);
  return reply.value;
}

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

  await page.reload();
  await expect(rich.getByRole("heading", { name: "Pharmacology" })).toBeVisible();

  await page.getByRole("button", { name: "Learning mode", exact: true }).click();
  await expect(rail).toBeVisible();
  const compact = rail.getByRole("button", { name: "Layers", exact: true }).and(page.locator('[aria-expanded="false"]'));
  if (await compact.isVisible()) await compact.click();
  await rail.getByRole("button", { name: "Study cards", exact: true }).click();
  await expect(cards.getByText(/Cards in this note: 0 \/ 10/)).toBeVisible();

  // D2: inline cards (Q:/A:, ::, :::) merge into highlight card suggestions.
  await cards.getByRole("button", { name: "Make cards from highlights and notes", exact: true }).click();
  await expect(cards.getByRole("status")).toContainText("4 inline cards found");
  const inlineAnswers = await cards.getByRole("textbox", { name: "Answer", exact: true }).evaluateAll(els => els.map(el => el.value));
  assert.ok(inlineAnswers.includes("Naloxone"), "Q:/A: inline card should appear");
  assert.ok(inlineAnswers.includes("benzodiazepine antagonist"), ":: inline card should appear");
  assert.ok(inlineAnswers.includes("Atropine"), "::: bidirectional reverse card should appear");
  await cards.getByRole("button", { name: "Cancel", exact: true }).click();

  // D3: deterministic offline question generator (table MCQ + cloze) creates reviewable drafts.
  await cards.locator("[data-generate-questions]").click();
  await expect(cards.getByRole("status")).toContainText(/Offline generator: \d+ questions ready to review/);
  const genCount = await cards.getByRole("textbox", { name: "Question", exact: true }).count();
  assert.ok(genCount >= 2, `expected >= 2 generated questions, got ${genCount}`);
  await cards.getByRole("button", { name: "Cancel", exact: true }).click();

  // D3: mimic past exam parses sample MCQs and builds matched drafts.
  await cards.locator("[data-mimic-exam]").click();
  const pastExam = "1. Which agent acts on NMDA receptors?\nA) Propofol\nB) Ketamine\nC) Etomidate\n\n2. Which agent reverses rocuronium?\nA) Naloxone\nB) Sugammadex\nC) Atropine";
  await cards.getByRole("textbox", { name: "Paste past exam questions", exact: true }).fill(pastExam);
  await cards.getByRole("button", { name: "Build mimic exam", exact: true }).click();
  await expect(cards.getByRole("status")).toContainText("Mimic exam: 2 questions matched (100% MCQ).");
  // Save only the first mimic card so note stays below limit.
  const boxes = cards.getByRole("checkbox");
  const totalBoxes = await boxes.count();
  assert.equal(totalBoxes, 2, "2-question past exam should draft 2 mimic cards");
  for (let i = 1; i < totalBoxes; i++) await boxes.nth(i).uncheck();
  await cards.getByRole("button", { name: "Save selected cards", exact: true }).click();
  await expect(cards).toContainText("Cards in this note: 1 / 10");
  await cards.getByRole("button", { name: "Close Study cards", exact: true }).click();

  // D4: retention stats (7/30/90d + streak) and per-section mastery map in Study cockpit.
  await glass(page, {
    action: "srs-answer",
    note: "pharmacology.md",
    magnet: "ind-1",
    front: "Induction: Propofol receptor?",
    back: "GABA-A",
    grade: "easy",
    create: true,
  });
  await glass(page, {
    action: "srs-answer",
    note: "pharmacology.md",
    magnet: "rev-1",
    front: "Reversal: opioid antagonist?",
    back: "Naloxone",
    grade: "again",
  });

  await page.getByRole("button", { name: "Study plan", exact: true }).click();
  const cockpit = page.getByRole("complementary", { name: "Study plan", exact: true });
  await expect(cockpit).toBeVisible();
  const retention = cockpit.locator("[data-retention-stats]");
  await expect(retention).toBeVisible();
  await expect(retention.locator('[data-retention-days="7"]')).toContainText("50%");
  await expect(retention.locator('[data-retention-days="7"]')).toContainText("1/2");
  await expect(retention.locator("[data-retention-streak]")).toContainText("1d");

  const mastery = cockpit.locator('[data-mastery-map="pharmacology.md"]');
  await expect(mastery).toBeVisible();
  const sections = mastery.locator("[data-mastery-section]");
  assert.ok(await sections.count() >= 2, "mastery map should list sections");
  await expect(mastery.locator('[data-mastery-section][data-mastery-state="weak"]')).toHaveCount(1);
  await expect(mastery.locator('[data-mastery-section][data-mastery-state="shaky"]')).toHaveCount(1);
  // A section jumps the page to its heading; the plan stays docked and marks it.
  const reversal = mastery.locator('[data-mastery-section]', { hasText: "Reversal" });
  await reversal.click();
  await expect(cockpit).toBeVisible();
  await expect(reversal).toHaveAttribute("aria-current", "location");
  await expect.poll(() => page.evaluate(() => getSelection()?.anchorNode?.parentElement?.closest("[data-cid]")?.textContent)).toBe("Reversal");

  assert.equal(await readFile(file, "utf8"), source);
  assert.deepEqual(requests, []);
  assert.deepEqual(errors, []);
} finally {
  await closeElectron(app);
}
console.log("PASS: B3 inline cards, offline question generator, mimic exam, retention stats & mastery map.");
