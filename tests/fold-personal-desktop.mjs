import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect } from "playwright/test";
import { MISS_STORE, READ_STORE, missKey } from "../shared/fold-personal.mjs";
import { studyMemory } from "../shared/study-sections.mjs";
import { extractUnits, sha256 } from "../shared/fold-units.mjs";
import { fold, launch, learning, openFold, settle, shooter, stop, theme } from "./fold-desktop.mjs";
import { readWork, stableHost, watchWork } from "./frame-cadence.mjs";
import { closeElectron } from "./desktop-window.mjs";

// OM-121 Tu pliegue: ⚡ weak spots beside ★, the strip line, Estudio Weak spots + Dudas, ◌ unread Topic cards.
// Synthetic note and signals; no model, never online.
const background = Array.from({ length: 40 }, (_, index) => `Ward log entry ${index + 1} records each bolus and each pressor change for the audit.`).join("\n\n");
const NOTE = `# Sepsis bundle

Opening line before the sections. Read it first.

## Fluids

Give 30 mL/kg crystalloid in the first 3 h. Reassess after every bolus. Never give fluids if the lungs are wet.

## Pressors

Start norepinephrine at 0.05 mcg/kg/min. Target a MAP of 65 mmHg.

## Background

${background}

## Monitoring

Check lactate again at 6 h. Repeat the scan if it stays high.
`;
const FILE = "sepsis.md";
const lines = NOTE.split("\n"), lineOf = start => lines.findIndex(line => line.startsWith(start)) + 1;
const FLUIDS = lineOf("Give 30"), PRESSORS = lineOf("Start norepinephrine");
const units = extractUnits(NOTE), idAt = line => units.find(unit => unit.line === line).elementId;
// A card accepted from Estudio names its paragraph by base id and context hash (estudio-study.ts foldStudyCard).
const sourceAt = line => {
  const unit = units.find(entry => entry.line === line), base = /^([a-z-]+-[0-9a-f]{8})(?:-\d+)?$/u.exec(unit.elementId)[1];
  return `estudio:${base}:${sha256(JSON.stringify([unit.text, unit.headings, undefined, undefined])).slice(0, 16)}`;
};
const NEGATION = "Never give fluids if the lungs are wet.";
const CARD = { front: "Initial crystalloid dose?", back: "30 mL/kg" };
const MISS = { cue: "MAP target?", answer: "65 mmHg", quote: "Target a MAP of 65 mmHg." };
const evidence = process.env.OMARKIE_QA_DIR ?? await mkdtemp(path.join(os.tmpdir(), "omarkie-fold-personal-shots-"));
await mkdir(evidence, { recursive: true });
const capture = shooter(evidence, evidence);

const unit = (page, line) => page.locator(`.fold-unit[data-line="${line}"]`);
const strip = (page, t) => page.getByRole("group", { name: t("What the fold keeps"), exact: true });
const anchor = line => ({ version: 2, landmarks: [{ kind: "block", block: lines[line - 1], headings: ["Sepsis bundle", lines[lineOf("## Pressors") - 1].slice(3)], line }] });

async function glass(page, request) {
  const reply = await page.evaluate(request => window.desktop.glass(request), request);
  assert.ok(reply?.ok, reply?.error ?? `${request.action} failed`);
  return reply.value;
}

// Local signals only: a card forgotten twice in review, a ? sticker, a quiz miss, the vault set to never go online.
async function seed(page, t, memory) {
  await page.evaluate(() => window.desktop.glassState({ action: "write", visible: true }));
  await page.reload();
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
  await learning(page, t);
  await expect(page.locator(".glass-layer")).toHaveAttribute("data-glass", "on");
  assert.equal((await glass(page, { action: "swap-settings", note: FILE, neverOnline: true })).neverOnline, true);
  // The first Glass write opens the vault's store; the study journal lives there.
  await glass(page, { action: "add", note: FILE, magnet: "sticker-doubt", fields: { kind: "sticker", sticker: "question", anchor: anchor(PRESSORS), x: 12, y: -8, w: 48, h: 48 } });
  for (let time = 0; time < 2; time++)
    await glass(page, { action: "srs-answer", note: FILE, magnet: "estudio-dose", ...CARD, source: sourceAt(FLUIDS), grade: "again" });
  await page.evaluate(({ key, miss }) => localStorage.setItem(key, JSON.stringify([miss])), {
    key: MISS_STORE + memory,
    miss: { id: missKey(MISS.cue, MISS.answer), cue: MISS.cue, answer: MISS.answer, count: 2, evidence: [{ elementId: idAt(PRESSORS), quote: MISS.quote }] },
  });
}

// The reader's own ★: highlight the negation in the fold at Full.
async function highlight(page, t) {
  await stop(page, "1", "full");
  await page.evaluate(({ line, text }) => {
    const root = document.querySelector(`.fold-unit[data-line="${line}"]`);
    const tokens = [...root.querySelectorAll(".fold-w:not(.fold-added)")], squash = value => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
    let joined = "";
    const starts = tokens.map(token => { const at = joined.length; joined += squash(token.textContent ?? ""); return at; });
    const needle = squash(text), at = joined.indexOf(needle), end = at + needle.length;
    const hit = tokens.filter((_, k) => starts[k] < end && (k + 1 < tokens.length ? starts[k + 1] : joined.length) > at);
    const range = document.createRange();
    range.setStartBefore(hit[0]); range.setEndAfter(hit.at(-1));
    getSelection().removeAllRanges(); getSelection().addRange(range);
  }, { line: FLUIDS, text: NEGATION });
  await page.locator(".fold-scroller").dispatchEvent("pointerup");
  const pick = page.getByRole("group", { name: t("选区操作"), exact: true });
  await pick.getByRole("button", { name: t("Highlight: {{colour}}", { colour: t("rose") }), exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: t("Highlight added") })).toBeVisible();
}

// Per-task renderer CPU (trace thread time), as the other fold budgets: wall time on a loaded host counts other processes.
async function budget(page, what) {
  const longest = Math.max(0, ...(await readWork(page)).longTasks.map(task => task.cpu));
  console.log(`${what}: slowest task ${longest.toFixed(0)} ms CPU`);
  assert.ok(longest <= (stableHost() ? 250 : 500), `a ${longest.toFixed(0)} ms CPU task blocks the page: ${what}`);
}

async function files(root) {
  const found = [];
  for (const entry of await readdir(root, { withFileTypes: true, recursive: true })) if (entry.isFile()) found.push(path.join(entry.parentPath, entry.name));
  return found;
}

const requests = [];
for (const language of ["en", "es"]) {
  const { app, page, errors, t, folder } = await launch(language, { [FILE]: NOTE });
  const memory = studyMemory(folder, FILE);
  page.on("request", request => { if (/^https?:/.test(request.url())) requests.push(request.url()); });
  const home = await app.evaluate(() => process.env.OMARKIE_DATA_DIR);
  try {
    await learning(page, t);
    await seed(page, t, memory);
    await openFold(page, t);
    const view = fold(page, t);
    await highlight(page, t);
    await stop(page, "3", "key");

    // ⚡ rides beside ★ on the same line: the reader's pin stays, the weak spot is its own mark, drawn as the card rider's path.
    const weakName = t("Weak spot: you forgot this {{count}} times", { count: 2 });
    await expect(unit(page, FLUIDS).getByRole("img", { name: weakName, exact: true }).locator("svg path")).toHaveCount(1);
    await expect(unit(page, FLUIDS).locator(".fold-pin:not(.fold-flag)")).toHaveText("★");
    assert.deepEqual(await unit(page, FLUIDS).locator(".fold-pin:not(.fold-flag), .fold-weak").evaluateAll(marks => marks.map(mark => mark.classList.contains("fold-weak"))), [false, true]);
    await expect(unit(page, PRESSORS).getByRole("img", { name: weakName, exact: true }).locator("svg path")).toHaveCount(1);

    // Strip line: weak spots and doubts, each opening Estudio from the keyboard.
    const weakButton = strip(page, t).getByRole("button", { name: t("{{count}} weak spots", { count: 2 }), exact: true });
    await expect(weakButton).toBeVisible();
    await expect(strip(page, t).getByRole("button", { name: t("{{count}} doubts", { count: 1 }), exact: true })).toBeVisible();
    await capture(page, `om121-strip-${language}-light`, { baseline: false });

    // Read: the top of the fold rests a second; the Monitoring section far below never shows.
    await expect.poll(() => page.evaluate(key => JSON.parse(localStorage.getItem(key) ?? "[]"), READ_STORE + memory), { timeout: 5000 })
      .toEqual(expect.arrayContaining(["sepsisbundle#0", "fluids#0", "pressors#0"]));
    assert.ok(!(await page.evaluate(key => localStorage.getItem(key), READ_STORE + memory)).includes("monitoring#0"));

    await watchWork(page);
    await weakButton.focus();
    await page.keyboard.press("Enter");
    const study = view.getByRole("region", { name: t("Estudio"), exact: true });
    await expect(study).toBeFocused();
    await budget(page, "opening Estudio with personal weights");

    // Weak spots, heaviest first then document order, each saying why; a quiz miss is offered as a card.
    const weak = study.locator(".fold-estudio-weak-list > li");
    await expect(weak).toHaveCount(2);
    await expect(weak.nth(0)).toContainText(CARD.front);
    await expect(weak.nth(0)).toContainText(t("Forgot {{count}} times in review", { count: 2 }));
    await expect(weak.nth(1)).toContainText(MISS.cue);
    await expect(weak.nth(1)).toContainText(t("Missed {{count}} times in the quiz", { count: 2 }));
    await expect(weak.nth(0).getByRole("img", { name: t("Weak spot"), exact: true }).locator("svg path")).toHaveCount(1);
    await expect(study.getByRole("heading", { name: t("Weak spots"), exact: true }).locator("svg path")).toHaveCount(1);
    // Dudas: the ? sticker keeps the author's exact sentence.
    const dudas = study.locator(".fold-estudio-dudas > li");
    await expect(dudas).toHaveCount(1);
    await expect(dudas.first()).toContainText(lines[PRESSORS - 1]);
    await expect(study.getByRole("heading", { name: `? ${t("Doubts")}`, exact: true })).toBeVisible();
    for (const scheme of ["light", "dark"]) {
      await theme(page, t, `omarchy-${scheme}`);
      await study.focus();
      await capture(page, `om121-estudio-${language}-${scheme}`, { reset: false, baseline: false });
    }
    await theme(page, t, "omarchy-light");

    const accept = study.getByRole("button", { name: t("Accept card: {{question}}", { question: MISS.cue }), exact: true });
    await accept.focus();
    await page.keyboard.press("Enter");
    await expect(accept).toHaveCount(0);
    assert.deepEqual((await glass(page, { action: "srs-note", note: FILE })).cards.map(card => card.front).sort(), [CARD.front, MISS.cue].sort());

    // Topic: ◌ on the section never opened, none on the ones read. Estudio hands back to the page by keyboard; Topic opens
    // from there, the same gesture fold-topic budgets, so the gate weighs the ◌ markers, not Estudio's exit.
    await study.focus();
    await stop(page, "3", "key");
    await settle(page);
    await watchWork(page);
    await page.keyboard.press("5");
    await expect(view).toHaveAttribute("data-stop", "topic");
    await budget(page, "Topic with unread markers");
    const card = name => page.locator(".fold-card").filter({ has: page.locator(".fold-card-title", { hasText: name }) });
    await expect(card("Monitoring")).toHaveAttribute("data-unread", "true");
    await expect(card("Monitoring").getByRole("img", { name: t("Not opened yet"), exact: true })).toHaveText("◌");
    await expect(card("Fluids")).not.toHaveAttribute("data-unread", /.*/);
    for (const scheme of ["light", "dark"]) {
      await theme(page, t, `omarchy-${scheme}`);
      await capture(page, `om121-topic-${language}-${scheme}`, { baseline: false });
    }
    await theme(page, t, "omarchy-dark");
    await page.locator(".fold-document").focus();
    await stop(page, "3", "key");
    await unit(page, FLUIDS).scrollIntoViewIfNeeded();
    await capture(page, `om121-strip-${language}-dark`, { reset: false, baseline: false });
    await theme(page, t, "omarchy-light");
    assert.deepEqual(errors, []);
  } finally { await closeElectron(app); }

  // Signals never reach the note, fold.json, the chunk files or the vault: only the FSRS journal and this machine's storage.
  assert.equal(await readFile(path.join(home, "vault", FILE), "utf8"), NOTE, "the note's Markdown is never written");
  for (const file of await files(home)) {
    if (!/fold\.json$|[\\/]chunks[\\/]|[\\/]vault[\\/]/.test(file) || file.endsWith("store.jsonl") || file.includes("study")) continue;
    const text = await readFile(file, "utf8").catch(() => "");
    assert.ok(!text.includes(MISS.cue) && !text.includes(CARD.front), `a signal leaked into ${file}`);
  }
}
assert.deepEqual(requests, [], "never online: no http request");
console.log(`PASS: Tu pliegue: ⚡ beside ★, strip line, Estudio Weak spots + Dudas, Accept from a quiz miss, ◌ unread Topic, keyboard, no long task, offline, note untouched, EN/ES light/dark (${evidence}).`);
