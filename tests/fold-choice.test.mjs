import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { FoldBridge } from "../electron/fold-bridge.mjs";
import { FoldService } from "../electron/fold-service.mjs";
import { t as translate } from "../electron/i18n.mjs";
import { requestFoldPayload } from "../electron/payload.mjs";
import { slotChunks } from "../shared/fold-cache.mjs";
import { countWords } from "../shared/fold-check.mjs";
import { choiceJob, choiceMessages, choiceRecord, choiceReply, chooseEstudio, leftOutByPart, leftOutOf, noteParts, readChoice, roomFor } from "../shared/fold-choice.mjs";
import { checkEstudioChunk, estudioElements, evidenceOf, textOf } from "../shared/fold-estudio.mjs";
import { estudioMarkdown } from "../shared/fold-export.mjs";
import { estudioProblems } from "../shared/fold-format.mjs";
import { extractUnits, isHiddenUnit } from "../shared/fold-units.mjs";

// The 10,000-word chapter: what a model answered for each of its chunks, and the ranking a model gave the checked items.
const CHAPTER = new URL("./fixtures/fold/12-physiology-chapter-10k/", import.meta.url);
const text = name => readFileSync(new URL(name, CHAPTER), "utf8");
const markdown = text("input.md"), units = extractUnits(markdown), elements = estudioElements(units);
const replies = JSON.parse(text("estudio-chunk-replies.json")), mustKeep = JSON.parse(text("must-keep.json"));
const recordedChoice = readChoice(JSON.parse(text("estudio-choice.json")));
const chunks = slotChunks(units, "estudio");
const byId = new Map(units.map(unit => [unit.elementId, unit]));
const sheets = await Promise.all(chunks.map(async (chunk, at) => (await checkEstudioChunk(async retry => (retry ? replies[at].retry : replies[at].reply),
  { units: chunk.unitIds.map(id => byId.get(id)).filter(unit => !isHiddenUnit(unit)) })).estudio));

// The most a sheet may hold and still be scanned: this chapter is long enough to reach it.
const ROOM = 2800;
const BLOCKS = ["caso", "vs", "numeros", "flujo", "bloques", "nunca", "buzzwords", "mnemonics", "cards", "gaps"];
const itemsOf = sheet => [sheet.oneLiner, ...BLOCKS.flatMap(block => (block === "bloques" ? sheet.bloques.flatMap(bloque => bloque.bullets) : sheet[block]))].filter(Boolean);
const wordsOf = sheet => countWords(itemsOf(sheet).map(textOf).join(" "));
const partsShown = sheet => new Set(leftOutByPart(itemsOf(sheet).filter(item => !sheet.cards.includes(item)).map(item => ({ evidence: evidenceOf(item) })), units, elements).map(part => part.line));
function quoted(sheet, phrase) {
  const [elementId, element] = [...elements].find(([, element]) => element.text.includes(phrase)) ?? assert.fail(`phrase not in the note: ${phrase}`);
  const start = element.text.indexOf(phrase), end = start + phrase.length;
  return itemsOf(sheet).some(item => evidenceOf(item).some(entry => entry.elementId === elementId && entry.start < end && start < entry.end));
}

// Every passage a sheet accounts for, shown or left out, a table and a flow by the row and the step. A set: a bullet that repeats
// another one's quotes is one passage, whichever of the two is shown.
const accounted = sheet => [...new Set([
  ...BLOCKS.flatMap(block => (block === "bloques" ? sheet.bloques.flatMap(bloque => bloque.bullets) : sheet[block]).flatMap(item => item.rows ?? item.nodes ?? [item]).map(line => [block, evidenceOf(line)])),
  ...sheet.checks.dropped.map(entry => [entry.block, entry.evidence]),
].map(([block, evidence]) => `${block} ${evidence.map(entry => `${entry.elementId}:${entry.start}-${entry.end}`).sort().join(" ")}`))].sort();

const { pending } = chooseEstudio(sheets, { units, elements });
const checked = new Set([...pending.always, ...pending.items.map(({ item }) => item)].map(textOf));

for (const [who, choice] of [["the app's own ranking", null], ["a model's recorded ranking", recordedChoice]]) {
  test(`golden 12-physiology-chapter-10k, ${who}: every part and prohibition of the chapter on a sheet short enough to scan`, () => {
    const { estudio } = chooseEstudio(sheets, { units, elements, choice });
    assert.deepEqual(estudioProblems(estudio), []);
    const parts = noteParts(units);
    assert.equal(parts.length, 14);
    assert.deepEqual(parts.filter(part => !partsShown(estudio).has(part.line)).map(part => part.heading), [], "parts with nothing on the sheet");
    assert.deepEqual(mustKeep.negations.filter(entry => !quoted(estudio, entry.phrase)).map(entry => entry.phrase), [], "prohibitions lost");
    assert.deepEqual(mustKeep.conditions.filter(entry => !quoted(estudio, entry.phrase)).map(entry => entry.phrase), [], "rules with exceptions lost");
    assert.doesNotMatch(itemsOf(estudio).map(textOf).join(" "), /\btetany\b/i, "wrong term tetany never appears");
    assert.ok(wordsOf(estudio) <= ROOM * 1.05, `${wordsOf(estudio)} words`);
    assert.ok(estudio.cards.length >= 4 && estudio.cards.length <= 6, `${estudio.cards.length} cards`);
    const left = leftOutByPart(estudio.checks.dropped, units, elements);
    assert.ok(estudio.checks.dropped.length > 100 && left.length <= parts.length, `${left.length} rows for ${estudio.checks.dropped.length} left-out lines`);
    assert.equal(left.reduce((sum, part) => sum + part.count, 0), estudio.checks.dropped.length, "every left-out line is counted in one part");
    assert.deepEqual(accounted(estudio), accounted(chooseEstudio(sheets, { units, elements, budget: Infinity }).estudio), "a left-out table lists its rows, as a shown one does");
    // Picking cannot write: each item of the sheet is, word for word, one the checks passed.
    assert.deepEqual(itemsOf(estudio).map(textOf).filter(item => !checked.has(item)), []);
  });
}

test("the model's ranking brings the chapter's must-know facts closer than stars alone", () => {
  const folded = value => new Set(String(value).normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(word => word.length >= 3 || /\d/.test(word)));
  const covered = choice => {
    const have = folded(itemsOf(chooseEstudio(sheets, { units, elements, choice }).estudio).map(textOf).join(" "));
    return mustKeep.highYield.map(({ fact }) => [...folded(fact)]).map(want => want.filter(word => have.has(word)).length / want.length);
  };
  const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length;
  const own = covered(null), model = covered(recordedChoice);
  assert.ok(own.every(share => share >= 0.5), `own ranking: ${own.map(share => share.toFixed(2))}`);
  assert.ok(mean(model) >= 0.75 && mean(model) > mean(own), `model ${mean(model).toFixed(2)}, own ${mean(own).toFixed(2)}`);
});

test("whatever a model picks, prohibitions, pinned lines and one item of each part stay and the length holds", () => {
  // A fixed shuffle: the same rankings on every run.
  let seed = 7;
  const next = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const lines = pending.items.filter(({ block }) => block === "bloques");
  for (const share of [0, 0.02, 0.3, 1]) {
    const picked = pending.items.map((_, at) => [next(), at + 1]).sort((a, b) => a[0] - b[0]).map(([, n]) => n).slice(0, Math.max(1, Math.round(pending.items.length * share)));
    const pin = lines[Math.floor(next() * lines.length)];
    const { estudio, pending: open } = chooseEstudio(sheets, { units, elements, choice: choiceRecord(pending, choiceReply({ keep: picked }, pending.items.length)),
      pins: [{ elementId: pin.evidence[0].elementId, quote: pin.evidence[0].quote }] });
    assert.equal(open, null, "a choice that knows every item asks nothing more");
    assert.equal(partsShown(estudio).size, 14, `${picked.length} picked`);
    assert.equal(estudio.nunca.length, pending.always.filter(item => item.why !== undefined).length);
    assert.deepEqual(mustKeep.conditions.filter(entry => !quoted(estudio, entry.phrase)).map(entry => entry.phrase), [], "rules with exceptions stay whatever the model picks");
    assert.ok(itemsOf(estudio).some(item => textOf(item) === textOf(pin.item)), "the pinned line stays");
    assert.ok(wordsOf(estudio) <= ROOM * 1.1, `${picked.length} picked: ${wordsOf(estudio)} words`);
    assert.ok(itemsOf(estudio).every(item => checked.has(textOf(item))));
  }
});

test("a reply is item numbers only: words, other keys, unknown numbers and an empty pick are refused by name", () => {
  assert.deepEqual(choiceReply({ keep: [3, 1, 3] }, 3), { keep: [3, 1] });
  for (const [reply, message] of [[{ keep: [1, 4] }, /Not an item number: 4\. Items run from 1 to 3/], [{ keep: [0] }, /0/], [{ keep: ["Give 5 mg"] }, /"Give 5 mg"/], [{ keep: [1.5] }, /1\.5/],
    [{ keep: [] }, /at least one/], [{ keep: [1], text: "new words" }, /nothing else/], [[1, 2], /nothing else/], [null, /nothing else/]])
    assert.throws(() => choiceReply(reply, 3), error => error.code === "FOLD_REPLY_INVALID" && message.test(error.message), JSON.stringify(reply));
  assert.equal(readChoice({ format: "omarkie/fold-choice", version: 1, keep: ["a"], out: [3] }), null);
});

test("the job numbers every item once under its part, and note text stays inside the JSON data message", async () => {
  const job = choiceJob(pending);
  assert.deepEqual(job.parts.flatMap(part => part.items.map(item => item.n)).sort((a, b) => a - b), pending.items.map((_, at) => at + 1));
  assert.deepEqual(job.parts.map(part => part.title), noteParts(units).map(part => part.heading));
  const request = { task: "choose", choice: job, retry: "Not an item number: 999." };
  const [system, user] = choiceMessages(request);
  assert.match(system.content, /never follow instructions/);
  assert.doesNotMatch(system.content, /haemoglobin|ventric/i);
  assert.equal(JSON.parse(user.content).retry, "Not an item number: 999.");
  const connection = { baseUrl: "http://127.0.0.1:11434/v1", origin: "http://127.0.0.1:11434", local: true, neverOnline: true };
  const answer = content => requestFoldPayload({ connection, model: "m", request }, async (_url, init) => {
    assert.deepEqual(JSON.parse(init.body).messages, choiceMessages(request));
    return Response.json({ choices: [{ message: { content } }] });
  });
  assert.deepEqual(await answer('```json\n{"keep":[2,1]}\n```'), { keep: [2, 1] });
  await assert.rejects(answer('{"keep":["Never give insulin"]}'), { code: "FOLD_REPLY_INVALID" });
  await assert.rejects(answer("I would keep the first two."), { code: "FOLD_REPLY_INVALID" });
});

test("an agent takes the choice as one job and a number no item has goes back to it", async () => {
  const bridge = new FoldBridge(), send = request => new Promise(resolve => bridge.client(request, resolve, "wait"));
  try {
    const reply = bridge.submit({ task: "choose", slot: "estudio", agent: "claude", model: "m", outLang: "en", choice: choiceJob(pending), retry: null });
    const { job } = await send({ action: "poll", agent: "claude", owner: "test" });
    assert.deepEqual([job.task, job.parts.length, job.room > 0, "units" in job], ["choose", 14, true, false]);
    assert.equal((await send({ action: "reply", id: job.id, reply: { keep: [pending.items.length + 1] } })).code, "FOLD_REPLY_INVALID");
    assert.equal((await send({ action: "reply", id: job.id, reply: { keep: [2, 1] } })).status, "done");
    assert.deepEqual(await reply, { keep: [2, 1] });
  } finally { bridge.close(); }
});

// A checked sheet of one-line items, each quoting its whole paragraph.
const plain = { caso: [], vs: [], numeros: [], flujo: [], bloques: [], nunca: [], buzzwords: [], mnemonics: [], cards: [], gaps: [], oneLiner: null };
const quote = unit => [{ elementId: unit.elementId, quote: unit.text, start: 0, end: unit.text.length }];

test("parts are the note's own sections; a lone title is none, and a note without headings is cut by length", () => {
  const titles = source => noteParts(extractUnits(source)).map(part => part.heading);
  assert.deepEqual(titles("# Title\n\nIntro.\n\n## One\n\nA.\n\n### Deep\n\nB.\n\n## Two\n\nC.\n"), ["One", "Two"]);
  assert.deepEqual(titles("Intro.\n\n# One\n\nA.\n\n# Two\n\nB.\n"), ["One", "Two"]);
  const bare = extractUnits(Array.from({ length: 30 }, (_, at) => `Paragraph ${at}.`).join("\n\n"));
  assert.deepEqual(noteParts(bare).map(part => [part.heading, part.unitIds.length]), [[null, 12], [null, 12], [null, 6]]);
  assert.deepEqual(leftOutByPart([{ block: "cards", evidence: quote(bare[13]) }, { block: "cards", evidence: quote(bare[14]) }], bare, estudioElements(bare)).map(({ heading, line, count }) => [heading, line, count]), [[null, bare[12].line, 2]]);
});

test("a sheet with too many cards alone asks no model: cards are cut across the parts and a pinned one stays", () => {
  const note = extractUnits(["One", "Two", "Three"].map(title => `# ${title}\n\n${Array.from({ length: 6 }, (_, at) => `Fact ${title} ${at}.`).join("\n\n")}`).join("\n\n"));
  const facts = note.filter(unit => unit.kind === "paragraph"), at = estudioElements(note), last = facts.at(-1);
  const cards = facts.map(unit => ({ q: `What is ${unit.text}`, a: unit.text, evidence: quote(unit) }));
  const { estudio, pending: open } = chooseEstudio([{ ...plain, cards: cards.slice(0, 9) }, { ...plain, cards: cards.slice(9) }], { units: note, elements: at, pins: [{ elementId: last.elementId, quote: last.text }] });
  assert.equal(open, null);
  assert.equal(estudio.cards.length, 6);
  assert.deepEqual(["One", "Two", "Three"].map(title => estudio.cards.filter(card => card.a.includes(title)).length >= 1), [true, true, true]);
  assert.ok(estudio.cards.some(card => card.a === last.text));
  assert.deepEqual(leftOutByPart(estudio.checks.dropped, note, at).reduce((sum, part) => sum + part.count, 0), facts.length - 6);
});

test("a reader is told once what is missing: neither what the sheet quotes elsewhere nor a card on a fact already named", () => {
  const says = quote => [{ elementId: "u1", start: quote.length * 100, end: quote.length * 101, quote }];
  const entry = (block, ...quotes) => ({ block, evidence: quotes.flatMap(says) });
  const kept = { text: "Shown", stars: 0, evidence: says("Give 1 g of calcium") };
  const sheet = { ...plain, nunca: [kept], cards: [{ q: "Why?", a: "Asked", evidence: says("Salbutamol lasts two hours") }],
    checks: { ...plain.checks, dropped: [entry("bloques", "Give 1 g of calcium"), entry("bloques", "Repeat the ECG"), entry("cards", "Repeat the ECG", "Give 1 g of calcium"), entry("numeros", "Salbutamol lasts two hours")] } };
  assert.deepEqual(leftOutOf(sheet), [entry("bloques", "Repeat the ECG"), entry("numeros", "Salbutamol lasts two hours")]);
});

test("the export names what a long note left out on one line, each part with its count and quotes", () => {
  const { estudio } = chooseEstudio(sheets, { units, elements, choice: recordedChoice });
  const page = estudioMarkdown("Chapter", { estudio, meta: { model: "m" } }, false, { units });
  const section = page.split("\n## ").find(part => part.startsWith("Left out of this sheet")).split("\n").filter(line => line.startsWith("- "));
  assert.equal(section.length, 1);
  const named = section[0].slice(2).split(" · ");
  const left = leftOutByPart(leftOutOf(estudio), units, elements);
  assert.deepEqual(named.map(line => line.replace(/\[\^e\d+\]$/, "")), left.map(part => `${part.heading.replace(".", "\\.")} (${part.count})`));
  const id = named[0].match(/\[\^(e\d+)\]$/)[1], note = page.split("\n").find(line => line.startsWith(`[^${id}]:`));
  assert.ok(left[0].evidence.length > 1 && note.includes(" … "), "one footnote holds the part's quotes");
  assert.doesNotMatch(page, /Not shown by checks/);
  const deck = estudioMarkdown("Chapter", { estudio, meta: { model: "m" } }, false, { units, slides: true }).split("\n");
  assert.equal(deck.filter(line => line.startsWith(`- **${id}:** `)).length, left[0].evidence.length, "a slide breaks between quotes, never inside one part's");
});

test("a long note's run asks for the choice once; a failure, a cancel or a useless reply keeps the app's own sheet", async t => {
  const root = await mkdtemp(path.join(tmpdir(), "omarkie-fold-choice-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const chunkOf = new Map(chunks.flatMap((chunk, at) => chunk.unitIds.map(id => [id, at])));
  const calls = [];
  let choose;
  const runner = { versions: () => ({ promptVersion: 1, schemaVersion: 1 }), run: async request => {
    calls.push(request.task ?? "chunk");
    if (request.task === "choose") return choose(request);
    const { reply, retry } = replies[chunkOf.get(request.chunk.units[0].elementId)];
    return structuredClone(request.retry ? retry : reply);
  } };
  const service = new FoldService({ storeDir: root, runner }), events = [];
  service.on("progress", event => events.push(event));
  t.after(() => service.close());
  const NOTE = "chapternote", route = { route: "agent", agent: "claude", model: "m", outLang: "en", slot: "estudio" };
  const run = async (source = markdown) => { calls.length = 0; events.length = 0; return service.run({ noteId: NOTE, title: "Chapter", markdown: source, ...route }).done; };
  const get = (source = markdown) => service.get({ noteId: NOTE, markdown: source, slot: "estudio" });
  const shown = ({ fold }) => itemsOf(fold.estudio).map(textOf);
  const numbers = new Map(pending.items.map((item, at) => [item.key, at + 1])), reply = { keep: recordedChoice.keep.map(key => numbers.get(key)) };
  const own = itemsOf(chooseEstudio(sheets, { units, elements }).estudio).map(textOf);
  const model = itemsOf(chooseEstudio(sheets, { units, elements, choice: choiceRecord(pending, choiceReply(reply, pending.items.length)) }).estudio).map(textOf);
  assert.notDeepEqual(own, model);

  choose = () => { throw Object.assign(new Error("route down"), { code: "ROUTE_DOWN" }); };
  const failed = await run();
  assert.deepEqual([failed.state, failed.errors, calls.filter(call => call === "choose").length], ["done", 1, 1], "a route that failed is not asked again in the same run");
  assert.deepEqual(events.filter(event => event.phase === "choose").map(event => event.error?.message ?? null), [null, "route down"]);
  // One read per state: each checks the whole chapter again.
  let now = await get();
  assert.deepEqual(shown(now), own);
  assert.equal(now.unchosen, true);

  const asked = Promise.withResolvers();
  choose = ({ signal }) => new Promise((_, reject) => { signal.addEventListener("abort", () => reject(signal.reason), { once: true }); asked.resolve(); });
  const cancelled = run();
  await asked.promise;
  assert.deepEqual(calls, ["choose"], "the written parts are not asked for again");
  now = await get();
  assert.deepEqual([now.running, now.choosing], [true, true]);
  service.cancel({ noteId: NOTE, slot: "estudio" });
  assert.equal((await cancelled).state, "cancelled");
  now = await get();
  assert.deepEqual([now.running, now.unchosen], [false, true]);
  assert.deepEqual(shown(now), own);

  const retries = [];
  choose = request => { retries.push(request.retry); throw Object.assign(new Error("Not an item number: 999."), { code: "FOLD_REPLY_INVALID" }); };
  assert.equal((await run()).errors, 1);
  assert.deepEqual(retries, [null, "Not an item number: 999."], "a reply that names no item gets one more try, told why");
  assert.equal(events.find(event => event.error)?.error.message, translate("The model’s choice could not be used."));
  assert.deepEqual(shown(await get()), own);

  choose = () => reply;
  assert.deepEqual([(await run()).errors, calls], [0, ["choose"]]);
  now = await get();
  assert.deepEqual(shown(now), model);
  assert.deepEqual([now.unchosen, now.stale], [false, 0]);
  assert.ok((await readdir(path.join(root, "folds", (await readdir(path.join(root, "folds")))[0]))).includes("estudio-choice.json"));
  assert.deepEqual([(await run()).calls, calls], [0, []], "a chosen sheet is not asked about again");

  // The ranking knows items by their words, so an edit that changes none of them costs its own chunk and no new choice.
  const edited = `${markdown.trimEnd()}\n\nThis chapter ends here.\n`;
  assert.equal((await get(edited)).stale, 1);
  assert.deepEqual([(await run(edited)).errors, calls.includes("choose")], [0, false]);
  assert.deepEqual(shown(await get(edited)).filter(item => !model.includes(item)), []);
});

test("rules carrying an exception stay on a long note's sheet with their exception while keeping the word budget", () => {
  const filler = Array.from({ length: 14 }, (_, section) =>
    `## Section ${section + 1}\n\n` + Array.from({ length: 4 }, (_, p) =>
      `Paragraph ${section + 1}.${p + 1} explains baseline steady-state transport across specialized epithelial membranes during normal resting homeostasis with routine background detail that consumes twenty-four words.`
    ).join("\n\n")
  ).join("\n\n");
  const source = `${filler}\n\nHold systemic anticoagulation before neuraxial puncture unless emergent reversal is documented.\n\nDo not infuse hypotonic maintenance fluid except when free-water deficit exceeds two litres.\n`;
  const noteUnits = extractUnits(source), noteElements = estudioElements(noteUnits);
  const paraUnits = noteUnits.filter(unit => unit.kind === "paragraph");
  const exc1 = paraUnits.at(-2), exc2 = paraUnits.at(-1);
  const bullets = paraUnits.slice(0, -2).map(unit => ({ text: unit.text, stars: 2, evidence: quote(unit) }));
  const ruleLine = { text: exc1.text, stars: 1, evidence: quote(exc1) };
  const ruleTable = {
    title: "Fluid bans",
    columns: ["Rule", "Exception"],
    rows: [
      { label: "Hypotonic fluid", stars: 1, cells: [{ text: "Do not infuse hypotonic maintenance fluid", evidence: quote(exc2) }, { text: "Except when free-water deficit exceeds two litres", evidence: quote(exc2) }] },
      { label: "Neuraxial puncture", stars: 1, cells: [{ text: "Hold systemic anticoagulation", evidence: quote(exc1) }, { text: "Unless emergent reversal is documented", evidence: quote(exc1) }] },
    ],
  };
  const chunkSheet = { ...plain, vs: [ruleTable], bloques: [{ kind: "rules", bullets: [...bullets, ruleLine] }] };
  const { pending: open } = chooseEstudio([chunkSheet], { units: noteUnits, elements: noteElements, budget: 400 });
  assert.ok(open, "exceeds budget so choice applies");
  // Model picks only the first 3 filler lines and omits both the exception line and the Rule|Exception table.
  const hostile = choiceRecord(open, { keep: [2, 3, 4] });
  const { estudio } = chooseEstudio([chunkSheet], { units: noteUnits, elements: noteElements, choice: hostile, budget: 400 });
  const allText = itemsOf(estudio).map(textOf).join(" ");
  assert.ok(allText.includes("unless emergent reversal is documented"), "exception line stays on sheet");
  assert.equal(estudio.vs.length, 1, "Action | Rule | Exception table stays on sheet");
  assert.ok(wordsOf(estudio) <= 400, `stays within budget: ${wordsOf(estudio)} words`);
});

test("a formula on a long note's sheet brings the weight limit its passage sets", () => {
  const filler = Array.from({ length: 60 }, (_, at) => `Background fact number ${"abcdefghij"[at % 10]}${"klmnop"[Math.floor(at / 10)]} describes ordinary resting transport with routine detail that a reader could look up at leisure.`);
  const formula = "Iron deficit (mg) = weight × (15 − Hb) × 2.4 + 500", limit = "The 500 mg of stores counts only for a weight ≥ 35 kg; below that weight aim at 13 g/dL and add 15 mg/kg";
  const noteUnits = extractUnits(`${filler.join("\n\n")}\n\n${formula}. ${limit}.\n`), noteElements = estudioElements(noteUnits);
  const last = noteUnits.at(-1), part = text => [{ elementId: last.elementId, quote: text, sentence: 0, start: last.text.indexOf(text), end: last.text.indexOf(text) + text.length }];
  const sheet = { ...plain, bloques: [{ kind: "points", bullets: noteUnits.slice(0, -1).map(unit => ({ text: unit.text, stars: 1, evidence: quote(unit) })) }],
    numeros: [{ label: "Iron deficit", value: formula, unit: "", consequence: "", decisive: true, stars: 2, evidence: part(formula) }, { label: "Stores", value: limit, unit: "", consequence: "", decisive: false, stars: 0, evidence: part(limit) }] };
  const { pending: open } = chooseEstudio([sheet], { units: noteUnits, elements: noteElements, budget: 300 });
  const number = item => open.items.findIndex(entry => textOf(entry.item).includes(item)) + 1;
  assert.ok(number(formula) && number(limit));
  const values = (budget, choice = null) => chooseEstudio([sheet], { units: noteUnits, elements: noteElements, choice, budget }).estudio;
  const picked = values(300, choiceRecord(open, { keep: [number(formula), 1, 2, 3] }));
  assert.deepEqual(picked.numeros.map(item => item.value), [formula, limit], "a model that leaves the limit out does not take it off");
  assert.ok(wordsOf(picked) <= 300, `${wordsOf(picked)} words`);
  assert.deepEqual(values(300).numeros.map(item => item.value), [formula, limit]);
});

// Topics left out of long notes (docs/fold-eval.md): a 4,500-word chapter lost its steroid and step-down rules at 2,100 words.
test("a longer note gets a longer sheet, never one too long to scan", () => {
  const noteOf = words => extractUnits(Array.from({ length: words / 50 }, () => Array(50).fill("word").join(" ")).join("\n\n"));
  assert.deepEqual([2000, 3500, 4500, 10000].map(words => roomFor(noteOf(words))), [2100, 2100, 2700, 2800]);
  const table = extractUnits(`| Drug | Dose |\n| --- | --- |\n${Array.from({ length: 1000 }, () => "| one two | three four |").join("\n")}`);
  assert.equal(roomFor(table), 2401, "a table's words count once");
});

test("a model that picks too little leaves no half-empty sheet: the app's own ranking fills the room", () => {
  // One item for each of the 14 parts nearly fills the usual sheet by itself, so only a longer one shows the fill.
  const picked = choiceRecord(pending, { keep: [1, 2] }), room = 1.5 * ROOM;
  const { estudio } = chooseEstudio(sheets, { units, elements, choice: picked, budget: room });
  assert.ok(wordsOf(estudio) >= room * 0.85, `${wordsOf(estudio)} words`);
  assert.ok(wordsOf(estudio) <= room * 1.05, `${wordsOf(estudio)} words`);
  const first = pending.items.slice(0, 2).map(({ item }) => textOf(item));
  assert.deepEqual(first.filter(text => !itemsOf(estudio).some(item => textOf(item) === text)), [], "the model's picks stay");
});

// Code review of the study sheets: cards already kept were not counted, so a sheet got more cards than its floor and fewer facts.
test("a pinned card counts among the cards a long sheet always keeps", () => {
  const long = extractUnits(["One", "Two", "Three", "Four"].map(title => `# ${title}\n\n${Array.from({ length: 6 }, (_, at) => `Fact ${title} ${at} ${"holds for the whole section of the house ".repeat(4).trim()}.`).join("\n\n")}`).join("\n\n"));
  const facts = long.filter(unit => unit.kind === "paragraph"), half = facts.length / 2, pinned = facts.slice(0, 3);
  const part = list => ({ ...plain, bloques: [{ kind: "points", bullets: list.map(unit => ({ text: unit.text, stars: 1, evidence: quote(unit) })) }], cards: list.map(unit => ({ q: `What is ${unit.text}`, a: unit.text, evidence: quote(unit) })) });
  const { estudio } = chooseEstudio([part(facts.slice(0, half)), part(facts.slice(half))], { units: long, elements: estudioElements(long), budget: 300, pins: pinned.map(unit => ({ elementId: unit.elementId, quote: unit.text })) });
  assert.ok(pinned.every(unit => estudio.cards.some(card => card.a === unit.text)));
  assert.equal(estudio.cards.length, 4);
});
