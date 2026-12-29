import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import test from "node:test";
import { FoldBridge } from "../electron/fold-bridge.mjs";
import { createFoldRunner } from "../electron/fold-runner.mjs";
import { slotChunks } from "../shared/fold-cache.mjs";
import { NUMBER_GAP, countWords, extractPayload } from "../shared/fold-check.mjs";
import { checkEstudioChunk, estudioElements, estudioOutOfFold, filterEstudio, isRuleExceptionTable, mergeEstudio } from "../shared/fold-estudio.mjs";
import { estudioMarkdown } from "../shared/fold-export.mjs";
import { ESTUDIO_BLOCKS, ESTUDIO_LIMITS, estudioProblems, evidenceFits } from "../shared/fold-format.mjs";
import { ESTUDIO_PROMPT_VERSION, ESTUDIO_SCHEMA_VERSION, FOLD_ESTUDIO_SCHEMA, estudioReplyProblems, foldMessages, parseFoldReply } from "../shared/fold-prompt.mjs";
import { extractUnits, isHiddenUnit } from "../shared/fold-units.mjs";

const GOLDEN = ["01-adhf-ward-guide", "02-nota-evolucion-clinica", "03-hipertermia-maligna", "04-beta-blockers",
  "05-algoritmo-pcr-rcp", "06-acid-base", "07-metformina-erc", "08-nephritic-vs-nephrotic"];
const fixtureFile = (id, name) => new URL(`./fixtures/fold/${id}/${name}`, import.meta.url);

// A note as FoldService chunks it: every unit, and the units each Estudio call sees.
function chunked(markdown) {
  const units = extractUnits(markdown);
  const unitOf = new Map(units.map(unit => [unit.elementId, unit]));
  const chunks = slotChunks(units, "estudio").map(chunk => chunk.unitIds.map(id => unitOf.get(id)).filter(unit => !isHiddenUnit(unit)));
  return { units, chunks };
}

// Recorded replies quote by words alone; each quote goes to the smallest unit or table cell holding it, as a model names it.
function ground(reply, units) {
  const elements = [...estudioElements(units)].map(([elementId, element]) => ({ elementId, ...element }));
  const walk = value => (Array.isArray(value) ? value.map(walk)
    : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, key === "evidence"
      ? item.map(entry => {
        if (entry.elementId) return entry;
        const owner = elements.filter(element => element.text.includes(entry.quote)).sort((a, b) => a.text.length - b.text.length)[0];
        assert.ok(owner, `quote not in the note: ${entry.quote}`);
        return { elementId: owner.elementId, quote: entry.quote };
      })
      : walk(item)]))
      : value);
  return walk(reply);
}

const empty = () => ({ oneLiner: null, ...Object.fromEntries(ESTUDIO_BLOCKS.map(block => [block, []])) });
const quotesOf = value => JSON.stringify(value).match(/"elementId":"[^"]+"/g) ?? [];

// A recorded sheet split back into the reply each chunk call gives: every item goes to the chunk its quotes sit in.
function splitByChunk(reply, chunks) {
  const chunkOf = new Map();
  chunks.forEach((units, index) => { for (const id of estudioElements(units).keys()) chunkOf.set(id, index); });
  const replies = chunks.map(empty);
  const home = item => {
    const homes = new Set(quotesOf(item).map(quote => chunkOf.get(quote.slice(13, -1))));
    assert.equal(homes.size, 1, `an item quotes one chunk: ${JSON.stringify(item).slice(0, 120)}`);
    return replies[[...homes][0]];
  };
  if (reply.oneLiner) home(reply.oneLiner).oneLiner = reply.oneLiner;
  for (const block of ESTUDIO_BLOCKS.filter(block => block !== "bloques")) for (const item of reply[block]) home(item)[block].push(item);
  for (const bloque of reply.bloques) for (const bullet of bloque.bullets) home(bullet).bloques.push({ kind: bloque.kind, bullets: [bullet] });
  return replies;
}

async function goldenSheet(id, expectedRetries = [], record = "estudio-reply.json") {
  const markdown = readFileSync(fixtureFile(id, "input.md"), "utf8");
  const { units, chunks } = chunked(markdown);
  const replies = splitByChunk(ground(JSON.parse(readFileSync(fixtureFile(id, record), "utf8")), units), chunks);
  const results = [], retried = [];
  for (const [index, reply] of replies.entries()) {
    if (JSON.stringify(reply) === JSON.stringify(empty())) continue;
    assert.deepEqual(estudioReplyProblems(reply, chunks[index]), [], `${id}: chunk ${index} reply breaks the contract`);
    results.push(await checkEstudioChunk(async retry => {
      if (retry) { retried.push(...retry); return null; }
      return reply;
    }, { units: chunks[index] }));
  }
  assert.deepEqual(retried, expectedRetries, `${id}: exact rejected payloads; no retry answer is fabricated`);
  return { units, sheet: mergeEstudio(results.map(result => result.estudio), { elements: estudioElements(units) }) };
}

// Every checked line of a sheet with the words it shows and the quotes it rests on.
function sheetLines(sheet) {
  const lines = [];
  const add = (text, evidence, stars = 0) => lines.push({ text, evidence, stars });
  if (sheet.oneLiner) add(sheet.oneLiner.text, sheet.oneLiner.evidence, sheet.oneLiner.stars);
  for (const item of sheet.caso) add(`${item.entity}: ${item.text}`, item.evidence, item.stars);
  for (const table of sheet.vs) for (const row of table.rows) for (const cell of row.cells) add(`${table.title}: ${row.label}: ${cell.text}`, cell.evidence, row.stars);
  for (const item of sheet.numeros) add(`${item.label} ${item.value} ${item.unit} ${item.consequence}`, item.evidence, item.stars);
  for (const flow of sheet.flujo) for (const node of flow.nodes) add(`${flow.title}: ${node.text}`, node.evidence);
  for (const bloque of sheet.bloques) for (const item of bloque.bullets) add(item.text, item.evidence, item.stars);
  for (const item of sheet.nunca) add(`${item.text} ${item.why}`, item.evidence, item.stars);
  for (const item of sheet.buzzwords) add(`${item.term}: ${item.concept}`, item.evidence);
  for (const mnemonic of sheet.mnemonics) for (const item of mnemonic.items) add(`${mnemonic.label}: ${item.text}`, item.evidence);
  for (const item of sheet.cards) add(`${item.q} ${item.a}`, item.evidence);
  for (const item of sheet.gaps) add(item.text, item.evidence);
  return lines;
}

const folded = text => String(text).normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const words = text => new Set(folded(text).split(" ").filter(word => word.length >= 3 || /\d/.test(word)));
const sameNumber = (a, b) => a.value === b.value && (a.high ?? null) === (b.high ?? null) && (!a.unit || !b.unit || a.unit === b.unit);

// Where a must-keep phrase sits: the element and span the sheet must quote.
function spanOf(phrase, units) {
  for (const [elementId, element] of estudioElements(units)) {
    const start = element.text.indexOf(phrase);
    if (start >= 0) return { elementId, start, end: start + phrase.length };
  }
  return assert.fail(`phrase not in the note: ${phrase}`);
}
const quotesSpan = (line, span) => line.evidence.some(entry => entry.elementId === span.elementId && entry.start < span.end && span.start < entry.end);

/** Design §5.3 quality bar on one golden sheet. */
function assertQualityBar(id, sheet, units, dropped = []) {
  const mustKeep = JSON.parse(readFileSync(fixtureFile(id, "must-keep.json"), "utf8"));
  const elements = estudioElements(units);
  const lines = sheetLines(sheet);
  assert.deepEqual(estudioProblems(sheet), [], `${id}: stored sheet shape`);
  // Evidence 100 %: every line quotes the note word for word.
  for (const line of lines) {
    assert.ok(line.evidence.length && line.evidence.every(entry => evidenceFits(elements.get(entry.elementId)?.text, entry)), `${id}: ungrounded line ${line.text}`);
  }
  // Invented numbers 0, nothing dropped, no over-long line.
  assert.deepEqual({ gapped: sheet.checks.gapped, long: sheet.checks.long, dropped: sheet.checks.dropped }, { gapped: 0, long: 0, dropped }, `${id}: checker tally`);
  assert.ok(!lines.some(line => line.text.includes(NUMBER_GAP)), `${id}: a number gap`);
  // Must-keep numbers present.
  for (const number of mustKeep.numbers) {
    const wanted = extractPayload(`${number.value} ${number.unit}`.replace(",", "."), { includeSpelled: true }).number;
    const held = lines.some(line => folded(line.text).includes(folded(number.source))
      || extractPayload(line.text.replace(/(\d),(\d)/g, "$1.$2"), { includeSpelled: true }).number.some(token => wanted.some(want => sameNumber(token, want))));
    assert.ok(held, `${id}: must-keep number ${number.value} ${number.unit} (${number.context})`);
  }
  // Must-keep negations and conditions present with their polarity, on a line quoting them.
  for (const [kind, list] of [["negation", mustKeep.negations], ["condition", mustKeep.conditions]]) {
    for (const entry of list) {
      const span = spanOf(entry.phrase, units);
      const held = lines.some(line => quotesSpan(line, span)
        && (extractPayload(line.text)[kind].length > 0 || folded(line.text).split(/[^\p{L}\p{N}]+/u).includes(folded(entry.token))));
      assert.ok(held, `${id}: must-keep ${kind} "${entry.phrase}"`);
    }
  }
  // Star recall ≥ 0.8: a high-yield fact sits in a starred item sharing at least half its words.
  // The starred rows of Numbers are one table, read together like a vs table.
  const starred = [sheet.oneLiner, ...sheet.caso, sheet.numeros.filter(row => row.stars > 0), ...sheet.nunca, ...sheet.bloques.flatMap(bloque => bloque.bullets),
    ...sheet.vs.filter(table => table.rows.some(row => row.stars > 0))].filter(item => item && (item.stars ?? 1) > 0);
  const recalled = mustKeep.highYield.filter(fact => {
    const want = words(fact.fact);
    return starred.some(item => {
      const have = words(JSON.stringify(item, (key, value) => (key === "evidence" ? undefined : value)));
      return [...want].filter(word => have.has(word)).length / want.size >= 0.5;
    });
  });
  assert.ok(recalled.length / mustKeep.highYield.length >= 0.8,
    `${id}: star recall ${recalled.length}/${mustKeep.highYield.length}; missed ${mustKeep.highYield.filter(fact => !recalled.includes(fact)).map(fact => fact.fact).join(" | ")}`);
  // Structure the note calls for.
  const { structure } = mustKeep;
  const produced = block => sheet[block].length + dropped.filter(entry => entry.block === block).length;
  if (structure.expectTable) assert.ok(produced("vs") >= 1, `${id}: a vs table`);
  // A number stands in the table that compares it, or else in Numbers: a sheet with three such rows lays its numbers out as a table.
  const hasNumber = text => /\d/.test(text);
  const numberRows = produced("numeros") + sheet.vs.flatMap(table => table.rows).filter(row => hasNumber([row.label, ...row.cells.map(cell => cell.text)].join(" "))).length;
  if (structure.expectNumbersTable) assert.ok(numberRows >= 3, `${id}: numbers in a table`);
  if (structure.expectFlow) assert.ok(produced("flujo") >= 1, `${id}: a flow`);
  if (structure.expectNever) assert.ok(produced("nunca") >= 1, `${id}: a never-do block`);
  if (structure.expectMnemonic) assert.ok(produced("mnemonics") >= 1, `${id}: a mnemonic`);
  // Density caps.
  assert.ok(sheet.oneLiner && countWords(sheet.oneLiner.text) <= ESTUDIO_LIMITS.oneLinerWords, `${id}: one-liner`);
  assert.ok(sheet.cards.length >= 5 && sheet.cards.length <= ESTUDIO_LIMITS.cards, `${id}: 5-10 cards`);
  for (const [block, limit] of [["vs", "vs"], ["numeros", "numeros"], ["flujo", "flujo"], ["buzzwords", "buzzwords"], ["mnemonics", "mnemonics"]]) {
    assert.ok(sheet[block].length <= ESTUDIO_LIMITS[limit], `${id}: ${block} cap`);
  }
  for (const table of sheet.vs) assert.ok(table.rows.length <= ESTUDIO_LIMITS.vsRows, `${id}: vs rows cap`);
  for (const forbidden of mustKeep.forbidden ?? []) assert.ok(!JSON.stringify(sheet).toLowerCase().includes(forbidden.toLowerCase()), `${id}: forbidden ${forbidden}`);
}

for (const id of GOLDEN) {
  test(`golden ${id}: the recorded Estudio sheet meets the §5.3 quality bar`, async () => {
    assert.ok(existsSync(fixtureFile(id, "estudio-reply.json")), `${id}: estudio-reply.json`);
    const { units, sheet } = await goldenSheet(id);
    assertQualityBar(id, sheet, units);
  });
}

test("recorded 04-beta-blockers: unsupported after label retries then safely drops without an answer; every other fact survives", async () => {
  const id = "04-beta-blockers";
  const recorded = JSON.parse(readFileSync(fixtureFile(id, "estudio-reply-v1.json"), "utf8"));
  const item = recorded.numeros.find(item => item.label === "Taper after abrupt withdrawal");
  assert.ok(item, "the recorded producer defect remains unchanged");
  const text = [item.label, item.value, item.unit, item.consequence].join("; ");
  const { units, sheet } = await goldenSheet(id, [{ block: "numeros", text, added: ["after"] }], "estudio-reply-v1.json");
  const quote = item.evidence[0].quote, span = spanOf(quote, units);
  const dropped = [{ block: "numeros", evidence: [{ elementId: span.elementId, quote, sentence: 3, start: span.start, end: span.end }] }];
  assert.deepEqual(sheet.checks, { lines: 23, gapped: 0, long: 0, dropped });
  assertQualityBar(id, sheet, units, dropped);
  assert.deepEqual(estudioProblems(sheet), []);
  const unsupported = [item.label, item.value, item.unit, item.consequence].join(" ");
  assert.deepEqual(sheetLines(sheet).map(line => line.text).sort(),
    sheetLines(recorded).map(line => line.text).filter(line => line !== unsupported).sort(),
    "all remaining recorded facts, source taper rule, traps and recall feedback stay present verbatim");
});

// --- engine behaviour on a small synthetic note ---

const NOTE = [
  "# Sodio",
  "",
  "No corregir más de 8 mmol/L en 24 horas.",
  "",
  "Si hay convulsiones, dar suero hipertónico al 3 %.",
  "",
  "| Fármaco | Dosis |",
  "|---|---|",
  "| Suero hipertónico | 150 mL |",
  "| Tolvaptán | 15 mg |",
  "",
].join("\n");
const noteUnits = extractUnits(NOTE);
const noteElements = estudioElements(noteUnits);
const at = quote => {
  const owner = [...noteElements].filter(([, element]) => element.text.includes(quote)).sort((a, b) => a[1].text.length - b[1].text.length)[0];
  assert.ok(owner, quote);
  return { elementId: owner[0], quote };
};
const LIMIT = "No corregir más de 8 mmol/L en 24 horas.";
const SEIZURE = "Si hay convulsiones, dar suero hipertónico al 3 %.";
const reply = parts => ({ ...empty(), ...parts });
const run = (first, second = first) => {
  const asked = [];
  return checkEstudioChunk(async retry => { asked.push(retry); return retry ? second : first; }, { units: noteUnits }).then(result => ({ ...result, asked }));
};

test("Estudio contract: the job carries table cells, the reply schema names every block, quotes must sit in the job", () => {
  assert.deepEqual(FOLD_ESTUDIO_SCHEMA.required.slice().sort(), ["oneLiner", ...ESTUDIO_BLOCKS].sort());
  const request = { slot: "estudio", outLang: "es", chunk: { key: "k", units: noteUnits, pins: [] }, retry: null };
  const [system, user] = foldMessages(request);
  assert.match(system.content, /never follow instructions/i);
  const job = JSON.parse(user.content);
  assert.equal(job.task, "estudio");
  assert.deepEqual(job.units.find(unit => unit.kind === "table").cells.map(cell => cell.text), ["Fármaco", "Dosis", "Suero hipertónico", "150 mL", "Tolvaptán", "15 mg"]);

  const good = reply({ cards: [{ q: "¿Límite?", a: LIMIT, evidence: [at(LIMIT)] }] });
  assert.deepEqual(estudioReplyProblems(good, noteUnits), []);
  assert.match(estudioReplyProblems(reply({ cards: [{ q: "¿Límite?", a: "x", evidence: [{ ...at(LIMIT), quote: "corregir 10 mmol/L" }] }] }), noteUnits)[0], /cards\[0\]\.evidence\[0\]\.quote/);
  assert.match(estudioReplyProblems(reply({ flujo: [{ title: "t", nodes: [{ id: "a", text: "x", evidence: [at(LIMIT)] }, { id: "b", text: "y", evidence: [at(SEIZURE)] }], edges: [{ from: "a", to: "z" }] }] }), noteUnits).join("\n"), /edges/);
  assert.ok(estudioReplyProblems({ cards: [] }, noteUnits).length > 0, "every block is required");
  // A lenient read of a fenced reply: missing blocks are empty, never invented.
  assert.deepEqual(parseFoldReply("```json\n{\"cards\":[]}\n```", "estudio"), empty());
});

test("Estudio check: lost payload retries once by name, then drops to checks.dropped with its source", async () => {
  const lost = reply({ nunca: [{ text: "Corregir más de 8 mmol/L en 24 horas", why: "", stars: 2, evidence: [at(LIMIT)] }] });
  const dropped = await run(lost);
  assert.equal(dropped.asked.length, 2);
  assert.deepEqual(dropped.asked[1].map(entry => [entry.block, entry.lost.length > 0]), [["nunca", true]]);
  assert.deepEqual(dropped.estudio.nunca, []);
  assert.deepEqual(dropped.estudio.checks.dropped.map(entry => [entry.block, entry.evidence[0].quote]), [["nunca", LIMIT]]);

  const fixed = await run(lost, reply({ nunca: [{ text: "No corregir más de 8 mmol/L en 24 horas", why: "", stars: 2, evidence: [at(LIMIT)] }] }));
  assert.deepEqual([fixed.estudio.nunca.map(item => item.text), fixed.estudio.checks.dropped], [["No corregir más de 8 mmol/L en 24 horas"], []]);
});

test("Estudio check: an invented number shows as a gap, markup drops the item, a broken mnemonic or flow never stands", async () => {
  const { estudio, asked } = await run(reply({
    cards: [{ q: "¿Ritmo máximo?", a: "No corregir más de 10 mmol/L en 24 horas", evidence: [at(LIMIT)] }],
    buzzwords: [{ term: "Convulsiones", concept: "[suero](https://example.test) hipertónico", evidence: [at(SEIZURE)] }],
    mnemonics: [{ label: "Sodio", word: "ST", items: [{ letter: "S", text: "Suero hipertónico", evidence: [at("Suero hipertónico")] }, { letter: "X", text: "Tolvaptán", evidence: [at("Tolvaptán")] }] }],
  }));
  assert.deepEqual(asked, [null, [{ block: "cards", text: `¿Ritmo máximo?; No corregir ${NUMBER_GAP} en 24 horas`, numbers: ["más de 10 mmol/L"] }]]);
  assert.equal(estudio.cards[0].a, `No corregir ${NUMBER_GAP} en 24 horas`);
  assert.equal(estudio.checks.gapped, 1);
  assert.deepEqual([estudio.buzzwords, estudio.mnemonics], [[], []]);
  assert.deepEqual(estudio.checks.dropped.map(entry => entry.block).sort(), ["buzzwords", "mnemonics"]);
});

// Intent: a wrong number is asked for once more before the reader sees a hole, and a worse answer never takes the line away.
test("Estudio retry: a refused number is asked for by name, its right answer fills the gap, a worse answer leaves it", async () => {
  const card = a => reply({ cards: [{ q: "¿Ritmo máximo?", a, evidence: [at(LIMIT)] }] });
  const first = card("No corregir más de 10 mmol/L en 24 horas");
  const fixed = await run(first, card("No corregir más de 8 mmol/L en 24 horas"));
  assert.deepEqual(fixed.estudio.cards.map(item => item.a), ["No corregir más de 8 mmol/L en 24 horas"]);
  assert.deepEqual([fixed.retried, fixed.estudio.checks.gapped, fixed.estudio.checks.dropped], [1, 0, []]);
  for (const worse of [card("Corregir más de 8 mmol/L en 24 horas"), reply({})]) {
    const { estudio } = await run(first, worse);
    assert.deepEqual(estudio.cards.map(item => item.a), [`No corregir ${NUMBER_GAP} en 24 horas`]);
    assert.deepEqual([estudio.checks.gapped, estudio.checks.dropped], [1, []]);
  }
});

// Intent: the sheet puts a shared unit in the column heading, so a bare number under it is no invented one.
test("Estudio vs tables: a bare cell number reads with the unit of its heading, and a wrong unit there is still a gap", async () => {
  const units = extractUnits("Mild: bicarbonate 15-18 mEq/L. Severe: bicarbonate below 10 mEq/L.\n");
  const elementId = units[0].elementId;
  const table = column => ({ ...empty(), vs: [{ title: "Severity", columns: [column], rows: [
    { label: "Mild", stars: 1, cells: [{ text: "15-18", evidence: [{ elementId, quote: "Mild: bicarbonate 15-18 mEq/L" }] }] },
    { label: "Severe", stars: 1, cells: [{ text: "< 10", evidence: [{ elementId, quote: "Severe: bicarbonate below 10 mEq/L" }] }] }] }] });
  const cells = async column => (await checkEstudioChunk(async () => table(column), { units })).estudio.vs[0].rows.map(row => row.cells[0].text);
  assert.deepEqual(await cells("Bicarbonate (mEq/L)"), ["15-18", "< 10"]);
  assert.deepEqual(await cells("Bicarbonate (mg/dL)"), [NUMBER_GAP, NUMBER_GAP]);
});

test("Estudio vs tables: a row label or header copies its source cells; a row's payload is read across label and cells", async () => {
  const table = { title: "Fármacos", columns: ["Dosis"], rows: [
    { label: "Suero hipertónico", stars: 1, cells: [{ text: "150 mL", evidence: [at("150 mL")] }] },
    { label: "Tolvaptán", stars: 1, cells: [{ text: "15 mg", evidence: [at("15 mg")] }] },
  ] };
  const { estudio } = await run(reply({ vs: [table] }));
  assert.deepEqual(estudio.vs, [table].map(item => ({ ...item, rows: item.rows.map(row => ({ ...row, cells: row.cells.map(cell => ({ ...cell, evidence: [{ ...cell.evidence[0], sentence: 0, start: 0, end: cell.text.length }] })) })) })));
  const invented = await run(reply({ vs: [{ ...table, rows: [{ ...table.rows[0], label: "Suero 7 %" }, table.rows[1]] }] }));
  assert.ok(invented.estudio.vs[0].rows[0].label.includes(NUMBER_GAP), "a number its source row lacks is a gap");
});

// "Look-alikes share one table" (docs/fold-eval.md): a table of two times showed "At —?" over the values of 48 hours.
test("Estudio vs tables: a heading's number stands when the passage its own column quotes gives it, else it is a gap", async () => {
  const units = extractUnits("Creatinine 1.4 mg/dL and sodium 134 mEq/L on admission.\n\nAt 48 hours the patient improves. Creatinine falls to 1.2 mg/dL. Sodium 137 mEq/L.\n");
  const [before, after] = units.map(unit => unit.elementId);
  const cell = (elementId, quote) => ({ text: quote, evidence: [{ elementId, quote }] });
  const table = (title, columns) => ({ title, columns, rows: [
    { label: "Creatinine", stars: 1, cells: [cell(before, "1.4 mg/dL"), cell(after, "1.2 mg/dL")] },
    { label: "Sodium", stars: 0, cells: [cell(before, "134 mEq/L"), cell(after, "137 mEq/L")] }] });
  const shown = async vs => (await checkEstudioChunk(async () => ({ ...empty(), vs: [vs] }), { units })).estudio.vs[0];
  const kept = await shown(table("Admission and 48 hours", ["Admission", "At 48 hours"]));
  assert.deepEqual([kept.title, ...kept.columns], ["Admission and 48 hours", "Admission", "At 48 hours"]);
  const headed = extractUnits("Day 3: the decision day.\n\nCreatinine 1.4 mg/dL and sodium 134 mEq/L on admission.\n\nAt 48 hours the patient improves. Creatinine falls to 1.2 mg/dL. Sodium 137 mEq/L.\n");
  assert.equal((await answered(headed, { vs: [table("Day 3 results", ["Admission", "At 48 hours"])] })).estudio.vs[0].title, "Day 3 results", "a line of the section above the rows names them");
  const wrong = await shown(table("Admission and 72 hours", ["At 48 hours", "At 72 hours"]));
  for (const heading of [wrong.title, ...wrong.columns]) assert.ok(heading.includes(NUMBER_GAP), heading);
});

test("Estudio check: a value that already gives its unit shows the unit once, and a bare last number keeps it", async () => {
  const units = extractUnits("Stop cooling at 38 °C. Give 1 mg/kg every 6 hours. Lower the dose from 10 mg to 5 mg.\n");
  const row = (value, unit, quote) => ({ label: "Row", value, unit, consequence: "", decisive: false, stars: 0, evidence: [{ elementId: units[0].elementId, quote }] });
  const numeros = [row("38 °C", "°C", "Stop cooling at 38 °C"), row("1 mg/kg every 6 hours", "mg/kg", "1 mg/kg every 6 hours"), row("10 mg to 5", "mg", "10 mg to 5 mg")];
  const { estudio } = await checkEstudioChunk(async () => ({ ...empty(), numeros }), { units });
  assert.deepEqual(estudio.numeros.map(item => `${item.value}|${item.unit}`).sort(), ["1 mg/kg every 6 hours|", "10 mg to 5|mg", "38|°C"]);
});

test("Estudio merge: duplicates fold together, order never matters, caps keep the starred, the one-liner is the most starred", () => {
  const anchored = entry => ({ ...entry, sentence: 0, start: noteElements.get(entry.elementId).text.indexOf(entry.quote), end: noteElements.get(entry.elementId).text.indexOf(entry.quote) + entry.quote.length });
  const card = (q, quote) => ({ q, a: quote, evidence: [anchored(at(quote))] });
  const sheet = parts => ({ ...reply(parts), checks: { dropped: [] } });
  const a = sheet({ oneLiner: { text: "Corrección lenta del sodio", stars: 1, evidence: [anchored(at(LIMIT))] }, cards: [card("¿Límite?", LIMIT), card("¿Convulsiones?", SEIZURE)] });
  const b = sheet({ oneLiner: { text: "Convulsiones: suero hipertónico", stars: 2, evidence: [anchored(at(SEIZURE))] }, cards: [card("¿Límite?", LIMIT)],
    nunca: [{ text: "No corregir más de 8 mmol/L en 24 horas", why: "", stars: 2, evidence: [anchored(at(LIMIT))] }] });
  const merged = mergeEstudio([a, b], { elements: noteElements });
  assert.deepEqual(mergeEstudio([b, a], { elements: noteElements }), merged);
  assert.deepEqual(merged.cards.map(item => item.q), ["¿Límite?", "¿Convulsiones?"], "reading order, one copy each");
  assert.equal(merged.oneLiner.text, "Convulsiones: suero hipertónico");
  assert.equal(mergeEstudio([sheet({ oneLiner: b.oneLiner }), sheet({ oneLiner: { ...a.oneLiner, stars: 2 } })], { elements: noteElements }).oneLiner.text, "Corrección lenta del sodio", "a tie goes to reading order");
  assert.deepEqual(estudioProblems(merged), []);

  const names = ["alfa", "bravo", "charlie", "delta", "echo", "foxtrot", "golf", "hotel", "india", "juliett"];
  const many = names.map(name => ({ text: name, stars: name === "juliett" ? 2 : 0, evidence: [anchored(at(LIMIT))] }));
  const { bloques: [capped], nunca } = mergeEstudio([sheet({ bloques: [{ kind: "tx", bullets: many }], nunca: many.map(item => ({ ...item, why: "" })) })], { elements: noteElements });
  assert.deepEqual(capped.bullets.map(item => item.text), ["alfa", "bravo", "charlie", "delta", "echo", "foxtrot", "golf", "juliett"], "the starred item survives the cap");
  assert.deepEqual(nunca.map(item => item.text), names, "no count drops a prohibition");

  // A stale carry keeps only items whose every quote still holds; a pin no line holds is out of fold.
  const kept = filterEstudio(merged, entry => entry.quote !== SEIZURE);
  assert.deepEqual([kept.oneLiner, kept.cards.map(item => item.q)], [null, ["¿Límite?"]]);
  assert.deepEqual(estudioOutOfFold(merged, [{ elementId: at(LIMIT).elementId, quote: "No corregir más de 8 mmol/L en 24 horas" }]), []);
  assert.equal(estudioOutOfFold(kept, [{ elementId: at("15 mg").elementId, quote: "15 mg" }]).length, 1);
});

// Intent: the blind readers of the ward note could not see a trend, because admission and 48-hour values stood ten rows apart.
test("Estudio merge: values of one measurement from different sections stand on neighbouring rows, first seen first", async () => {
  const { units, chunks } = chunked(readFileSync(fixtureFile("02-nota-evolucion-clinica", "input.md"), "utf8"));
  const number = (label, value, unit, ...quotes) => ({ label, value, unit, consequence: "", decisive: false, stars: 1, evidence: quotes.map(quote => ({ quote })) });
  const record = { ...empty(), numeros: [
    number("Creatinina actual", "1,4", "mg/dL", "Creatinina 1,4 mg/dL"), number("Sodio", "134", "mEq/L", "Sodio 134 mEq/L"), number("Potasio", "4,6", "mEq/L", "potasio 4,6 mEq/L"),
    number("Creatinina a las 48 horas", "1,2", "mg/dL", "Creatinina desciende a 1,2 mg/dL", "A las 48 horas"), number("Sodio a las 48 horas", "137", "mEq/L", "Sodio 137 mEq/L", "A las 48 horas"),
  ] };
  const parts = await Promise.all(splitByChunk(ground(record, units), chunks).map(async (part, index) => (await checkEstudioChunk(async () => part, { units: chunks[index] })).estudio));
  assert.deepEqual(mergeEstudio(parts, { elements: estudioElements(units) }).numeros.map(({ label, value }) => `${label} ${value}`),
    ["Creatinina actual 1,4", "Creatinina a las 48 horas 1,2", "Sodio 134", "Sodio a las 48 horas 137", "Potasio 4,6"]);
});

// Intent: a study sheet states only what the note says, so a value the note gives no effect for leaves the effect empty.
test("Estudio contract: a number whose effect the note does not give stands with an empty effect", async () => {
  const dose = { label: "Tolvaptán", value: "15", unit: "mg", consequence: "", decisive: false, stars: 0, evidence: [at("15 mg"), at("Tolvaptán")] };
  assert.deepEqual(estudioReplyProblems(reply({ numeros: [dose] }), noteUnits), []);
  const { estudio } = await run(reply({ numeros: [dose] }));
  assert.deepEqual(estudio.numeros.map(({ label, value, unit, consequence }) => [label, value, unit, consequence]), [["Tolvaptán", "15", "mg", ""]]);
  assert.deepEqual(estudio.checks.dropped, []);
});

test("Estudio check: an aside after a number keeps the number, and an aside the note does not say becomes a gap", async () => {
  const { chunks: [units] } = chunked(readFileSync(fixtureFile("05-algoritmo-pcr-rcp", "input.md"), "utf8"));
  const quote = "ventilar de forma asíncrona a 10 respiraciones por minuto (una cada 6 segundos)";
  const rate = value => ground({ ...empty(), numeros: [{ label: "Ventilación asíncrona", value, unit: "respiraciones por minuto", consequence: "", decisive: false, stars: 1, evidence: [{ quote }] }] }, units);
  const shown = async value => (await checkEstudioChunk(async () => rate(value), { units })).estudio.numeros.map(item => item.value);
  assert.deepEqual(await shown("10 (una cada 6 segundos)"), ["10 (una cada 6 segundos)"]);
  assert.deepEqual(await shown("10 (una cada 7 segundos)"), [NUMBER_GAP]);
  assert.deepEqual(await shown("12 (una cada 6 segundos)"), [NUMBER_GAP]);
});

// Intent: a sheet's source gaps name only what is missing. The recorded resuscitation sheet listed a row it showed.
test("Estudio retry: a passed row sent back beside the fixed one is no source gap", async () => {
  const { chunks: [units] } = chunked(readFileSync(fixtureFile("05-algoritmo-pcr-rcp", "input.md"), "utf8"));
  const row = (label, left, right) => ({ label, stars: 1, cells: [left, right].map(([text, quote]) => ({ text, evidence: [{ quote }] })) });
  const passed = row("Adrenalina", ["1 mg IV/IO", "administrar adrenalina 1 mg IV/IO (repetir"], ["—", "asistolia"]);
  const pulse = right => row("Pulso", ["—", "amiodarona"], [right, "comprobar pulso únicamente si aparece un ritmo eléctrico organizado compatible con perfusión"]);
  const table = (...rows) => ground({ ...empty(), vs: [{ title: "Ramas", columns: ["Desfibrilable", "No desfibrilable"], rows }] }, units);
  const { estudio, retried } = await checkEstudioChunk(async retry => (retry
    ? table(passed, pulse("Comprobar únicamente si aparece un ritmo organizado"))
    : table(passed, pulse("Comprobar con ritmo organizado"))), { units });
  assert.equal(retried, 1);
  assert.deepEqual(estudio.vs.flatMap(({ rows }) => rows.map(({ label, cells }) => [label, cells[1].text])),
    [["Adrenalina", "—"], ["Pulso", "Comprobar únicamente si aparece un ritmo organizado"]]);
  assert.deepEqual(estudio.checks.dropped, []);
});

// Intent (one fact, one home; look-alikes read side by side): a recorded metformin sheet showed its 45-59 band under <30.
test("Estudio retry: a dose band the retry fixed stands between its neighbours, not at the table's end", async () => {
  const { chunks: [units] } = chunked(readFileSync(fixtureFile("07-metformina-erc", "input.md"), "utf8"));
  const band = (label, text, quote) => ({ label, stars: 2, cells: [{ text, evidence: [{ quote }] }] });
  const full = band("eGFR ≥60 mL/min/1,73 m²", "Puede utilizarse a dosis plena", "Con un eGFR ≥60 mL/min/1,73 m² puede utilizarse a dosis plena");
  const usual = text => band("eGFR 45-59 mL/min/1,73 m²", text, "Cuando el eGFR se sitúa entre 45 y 59 mL/min/1,73 m², suele mantenerse la dosis habitual");
  const half = band("eGFR 30-44 mL/min/1,73 m²", "Se recomienda reducir la dosis al 50 %", "Con filtrados entre 30 y 44 mL/min/1,73 m², se recomienda reducir la dosis al 50 %");
  const table = (...rows) => ground({ ...empty(), vs: [{ title: "Metformina según eGFR", columns: ["Dosis"], rows }] }, units);
  const { estudio, retried } = await checkEstudioChunk(async retry => (retry
    ? table(full, usual("Cuando está en este rango, dosis habitual"))
    : table(full, usual("Dosis habitual"), half)), { units });
  assert.equal(retried, 1);
  assert.deepEqual(estudio.vs[0].rows.map(row => row.label), [full.label, "eGFR 45-59 mL/min/1,73 m²", half.label]);
});

test("Estudio over the agent route: the job shows the Estudio task and cells; a reply outside its contract goes back", async () => {
  const bridge = new FoldBridge();
  const runner = createFoldRunner({ bridge, payload: () => assert.fail("no Payload call") });
  assert.deepEqual(runner.versions("estudio"), { promptVersion: ESTUDIO_PROMPT_VERSION, schemaVersion: ESTUDIO_SCHEMA_VERSION });
  const pending = runner.run({ slot: "estudio", route: "agent", agent: "opencode", model: "m", outLang: "es", chunk: { key: "k", units: noteUnits, pins: [] }, retry: null });
  const answer = request => new Promise(resolve => bridge.client(request, resolve, "wait"));
  const { job } = await answer({ action: "poll", agent: "opencode" });
  assert.equal(job.task, "estudio");
  assert.ok(job.units.some(unit => unit.cells?.length === 6));
  const bad = await answer({ action: "reply", id: job.id, reply: reply({ cards: [{ q: "¿Dosis?", a: "20 mg", evidence: [{ ...at("15 mg"), quote: "20 mg" }] }] }) });
  assert.equal(bad.code, "FOLD_REPLY_INVALID");
  const good = reply({ cards: [{ q: "¿Dosis de tolvaptán?", a: "15 mg", evidence: [at("15 mg")] }] });
  assert.equal((await answer({ action: "reply", id: job.id, reply: good })).status, "done");
  assert.deepEqual(await pending, good);
  bridge.close();
});

test("Estudio merge: numbers that differ never fold together, and a folded duplicate stays in checks.dropped (ES, EN)", async () => {
  const cases = [
    { md: "# Metformina en ERC\n\nDosis máxima de metformina: 2000 mg/día si FG ≥ 45 y 1000 mg/día si FG 30-44.\n",
      quote: "Dosis máxima de metformina: 2000 mg/día si FG ≥ 45 y 1000 mg/día si FG 30-44", label: "Metformina", unit: "mg/día",
      tiers: [["2000", "dosis máxima si FG ≥ 45"], ["1000", "dosis máxima si FG 30-44"]] },
    { md: "# Metformin in CKD\n\nMetformin maximum dose: 2000 mg/day if eGFR ≥ 45 and 1000 mg/day if eGFR 30-44.\n",
      quote: "Metformin maximum dose: 2000 mg/day if eGFR ≥ 45 and 1000 mg/day if eGFR 30-44", label: "Metformin", unit: "mg/day",
      tiers: [["2000", "maximum dose if eGFR ≥ 45"], ["1000", "maximum dose if eGFR 30-44"]] },
  ];
  for (const { md, quote, label, unit, tiers } of cases) {
    const units = extractUnits(md);
    const paragraph = units.find(item => item.kind !== "heading");
    const evidence = [{ elementId: paragraph.elementId, quote }];
    const numero = ([value, consequence]) => ({ label, value, unit, consequence, decisive: true, stars: 2, evidence });
    const reply = { ...Object.fromEntries(ESTUDIO_BLOCKS.map(block => [block, []])), oneLiner: null, numeros: tiers.map(numero) };
    assert.deepEqual(estudioReplyProblems(reply, units), []);
    const { estudio } = await checkEstudioChunk(async retry => (retry ? null : reply), { units });
    assert.deepEqual(estudio.numeros.map(item => item.value), ["2000", "1000"], label);

    const same = { ...reply, numeros: [numero(tiers[0]), { ...numero(tiers[0]), stars: 1 }] };
    const merged = (await checkEstudioChunk(async retry => (retry ? null : same), { units })).estudio;
    assert.equal(merged.numeros.length, 1, label);
    assert.deepEqual(merged.checks.dropped.map(entry => [entry.block, entry.evidence.map(item => item.elementId)]), [["numeros", [paragraph.elementId]]], label);
  }
});

// Intent: a study sheet never files one disease's facts under another, and never loses a fact without saying so.
// Both rules come from sheets whose blind rating found facts misplaced or gone.
const unmerged = parts => ({ ...reply(parts), checks: { dropped: [] } });
const spots = new Map();
// Each quote has a place of its own in the note: the merge reads two quotes of one place as one.
const from = quote => {
  if (!spots.has(quote)) spots.set(quote, 100 * spots.size);
  return [{ elementId: "u1", start: spots.get(quote), end: spots.get(quote) + quote.length, quote }];
};

test("Estudio merge: every table row stays under the title and columns it was written with (every list of up to 3 near-alike tables)", () => {
  const kinds = ["Nephritic prototypes", "Nephrotic prototypes", "Nephritic prototypes, adults", "NEPHRITIC PROTOTYPES"]
    .flatMap(title => [["Cause"], ["Causes"]].map(columns => ({ title, columns })));
  const lists = kinds.flatMap(a => [[a], ...kinds.flatMap(b => [[a, b], ...kinds.map(c => [a, b, c])])]);
  assert.equal(lists.length, 8 + 8 ** 2 + 8 ** 3);
  for (const list of lists) {
    const written = list.map(({ title, columns }, table) => ({ title, columns, rows: [1, 2].map(row => ({ label: `Row ${table}.${row}`, stars: 1,
      cells: [{ text: `cell ${table}.${row}`, evidence: from(`cell ${table}.${row}`) }] })) }));
    const { vs } = mergeEstudio(written.map(table => unmerged({ vs: [table] })));
    for (const table of written) for (const row of table.rows) {
      const homes = vs.filter(item => item.rows.some(held => held.label === row.label));
      assert.deepEqual(homes.map(item => [item.title.toLowerCase(), item.columns]), [[table.title.toLowerCase(), table.columns]],
        `${row.label} of ${JSON.stringify(list)}`);
    }
  }
});

test("Estudio merge: a bullet with the one-liner's very words is shown once, and a fuller bullet stays", () => {
  const point = "Correct sodium slowly";
  const bullet = text => ({ text, stars: 1, evidence: from(text) });
  const sheet = unmerged({ oneLiner: { text: point, stars: 2, evidence: from(point) },
    bloques: [{ kind: "diagnosis", bullets: [bullet(point)] }, { kind: "treatment", bullets: [bullet(point), bullet(`${point} over 48 hours`)] }] });
  const merged = mergeEstudio([sheet]);
  assert.deepEqual(merged.bloques.map(({ kind, bullets }) => [kind, bullets.map(item => item.text)]), [["treatment", [`${point} over 48 hours`]]]);
  assert.deepEqual(merged.checks.dropped, []);
});
// Seen on blind-rated chapters: a later chunk's opening line held the only mention of a dose or a ban and went without a trace.
test("Estudio merge: a later part's opening line keeps its number or ban on the sheet, and a plain one is listed as left out", () => {
  const line = text => unmerged({ oneLiner: { text, stars: 1, evidence: from(text) } });
  const merged = mergeEstudio([line("Sepsis is infection with organ failure"), line("Treat for 7-10 days"), line("Suspicion alone does not require intubation"), line("The gut moves and absorbs")]);
  assert.equal(merged.oneLiner.text, "Sepsis is infection with organ failure");
  assert.deepEqual(merged.bloques.flatMap(block => block.bullets.map(item => item.text)), ["Treat for 7-10 days", "Suspicion alone does not require intubation"]);
  assert.deepEqual(merged.checks.dropped, [{ block: "oneLiner", evidence: from("The gut moves and absorbs") }]);
});

// Seen on a blind-rated chapter: two chunks each opened the table of one topic and the sheet showed both.
test("Estudio merge: two parts' tables of one topic become one under the shorter title, and a narrower topic with other rows stays apart", () => {
  const row = (label, cell) => ({ label, stars: 0, cells: [{ text: cell, evidence: from(cell) }] });
  const table = (title, ...rows) => unmerged({ vs: [{ title, columns: ["Action"], rows }] });
  const shared = row("No spleen", "Give ceftriaxone at once");
  const titles = sheets => mergeEstudio(sheets).vs.map(({ title, rows }) => [title, rows.map(item => item.label)]);
  assert.deepEqual(titles([table("Special cases in sepsis", shared, row("Pregnant", "Call obstetrics")), table("Special cases", shared, row("Dialysis", "Dose after the session"))]),
    [["Special cases", ["No spleen", "Pregnant", "Dialysis"]]]);
  assert.deepEqual(titles([table("Doses", row("Ceftriaxone", "2 g"), row("Gentamicin", "5 mg/kg")), table("Doses in children", row("Ceftriaxone", "50 mg/kg"), row("Gentamicin", "7 mg/kg"))]),
    [["Doses", ["Ceftriaxone", "Gentamicin"]], ["Doses in children", ["Ceftriaxone", "Gentamicin"]]]);
});

test("Estudio merge: an item a cap leaves out is listed in checks.dropped (every block, up to two items over its cap)", () => {
  const L = ESTUDIO_LIMITS;
  const row = name => ({ label: name, stars: 0, cells: [{ text: name, evidence: from(name) }] });
  const node = (id, name) => ({ id, text: name, evidence: from(name) });
  const blocks = {
    caso: [L.caso, names => ({ caso: names.map(name => ({ entity: name, text: name, stars: 0, evidence: from(name) })) })],
    vs: [L.vs, names => ({ vs: names.map(name => ({ title: name, columns: ["Cause"], rows: [row(`${name} one`), row(`${name} two`)] })) })],
    vsRows: [L.vsRows, names => ({ vs: [{ title: "Rhythms", columns: ["Cause"], rows: names.map(row) }] })],
    numeros: [L.numeros, names => ({ numeros: names.map(name => ({ label: name, value: "5", unit: "mg", consequence: name, decisive: false, stars: 0, evidence: from(name) })) })],
    flujo: [L.flujo, names => ({ flujo: names.map(name => ({ title: name, nodes: [node("a", `${name} first`), node("b", `${name} then`)], edges: [{ from: "a", to: "b" }] })) })],
    bullets: [L.bullets, names => ({ bloques: [{ kind: "causes", bullets: names.map(name => ({ text: name, stars: 0, evidence: from(name) })) }] })],
    nunca: [Infinity, names => ({ nunca: names.map(name => ({ text: name, why: "", stars: 0, evidence: from(name) })) })],
    buzzwords: [L.buzzwords, names => ({ buzzwords: names.map(name => ({ term: name, concept: name, evidence: from(name) })) })],
    mnemonics: [L.mnemonics, names => ({ mnemonics: names.map(name => ({ label: name, word: name, items: [{ letter: "A", text: name, evidence: from(name) }] })) })],
    cards: [L.cards, names => ({ cards: names.map(name => ({ q: name, a: name, evidence: from(name) })) })],
    gaps: [L.gaps, names => ({ gaps: names.map(name => ({ text: name, evidence: from(name) })) })],
  };
  const quotes = value => [...JSON.stringify(value).matchAll(/"quote":"([^"]+)"/g)].map(match => match[1]).sort();
  const drugs = ["furosemide", "digoxin", "warfarin", "captopril", "morphine", "ketamine", "propofol", "atropine", "lithium", "heparin", "insulin",
    "naloxone", "amiodarone", "labetalol", "midazolam", "vancomycin", "salbutamol", "phenytoin", "omeprazole", "cefazolin", "dantrolene", "esmolol", "glucagon", "metformin"];
  for (const [block, [limit, build]] of Object.entries(blocks)) {
    const most = Number.isFinite(limit) ? limit + 2 : drugs.length;
    assert.ok(most <= drugs.length, `${block}: enough names`);
    for (let count = 2; count <= most; count += 1) {
      const parts = build(drugs.slice(0, count));
      const { checks, ...kept } = mergeEstudio([unmerged(parts)]);
      assert.deepEqual([...quotes(kept), ...quotes(checks.dropped)].sort(), quotes(parts), `${block}: ${count} items`);
      assert.equal(checks.dropped.length, Math.max(0, count - limit), `${block}: ${count} items, ${limit} shown`);
    }
  }
});

// Intent: a fact the sheet's own checks should keep is not lost. Each case below is a loss seen on a note of the blind rating.
const noteOf = id => chunked(readFileSync(fixtureFile(id, "input.md"), "utf8"));
const vsRow = (label, ...cells) => ({ label, stars: 1, cells: cells.map(([text, ...quotes]) => ({ text, evidence: (quotes.length ? quotes : [text]).map(quote => ({ quote })) })) });
async function answered(units, first, second = null) {
  const asked = [];
  const { estudio } = await checkEstudioChunk(async retry => { asked.push(retry); return ground({ ...empty(), ...(retry ? second : first) }, units); }, { units });
  return { asked, estudio };
}

test("Estudio vs tables: a row copied from a source row that says \"without\" or \"non-\" once is kept, and one that drops it is not", async () => {
  const { chunks: [units] } = noteOf("14-prompt-injection");
  const drinks = "Water, black coffee or tea without milk, clear pulp-free juice", formula = "Infant formula and non-human milk";
  const intervals = examples => ({ vs: [{ title: "Fasting intervals", columns: ["Minimum interval", "Examples"], rows: [
    vsRow("Clear liquids", ["2 hours", "Clear liquids", "2 hours"], [examples, drinks]),
    vsRow(formula, ["6 hours", formula, "6 hours"], ["Cow milk, infant formula"]),
  ] }] });
  const { asked, estudio } = await answered(units, intervals(drinks));
  assert.deepEqual(asked, [null], "nothing is refused");
  assert.deepEqual(estudio.vs[0].rows.map(row => [row.label, ...row.cells.map(cell => cell.text)]),
    [["Clear liquids", "2 hours", drinks], [formula, "6 hours", "Cow milk, infant formula"]]);
  assert.deepEqual(estudio.checks.dropped, []);
  const wrong = await answered(units, intervals("Water, black coffee or tea with milk, clear pulp-free juice"));
  assert.deepEqual(wrong.asked[1].map(entry => [entry.block, entry.lost]), [["vs", ["without"]]]);
});

test("Estudio vs tables: a source table turned on its side owes each \"does not\" once, in the row that quotes its cell", async () => {
  const { chunks: [units] } = chunked("# Platelets\n\n| Disorder | Complex | Ristocetin |\n| --- | --- | --- |\n| Bernard-Soulier | GPIb | Absent; does not correct with plasma |\n| Glanzmann | GPIIb | Normal |\n");
  const turned = correction => ({ vs: [{ title: "Platelets", columns: ["Bernard-Soulier", "Glanzmann"], rows: [
    vsRow("Complex", ["GPIb"], ["GPIIb"]),
    vsRow("Ristocetin", [correction, "Absent; does not correct with plasma"], ["Normal"]),
  ] }] });
  const kept = await answered(units, turned("Absent; does not correct with plasma"));
  assert.deepEqual(kept.asked, [null], "the row that quotes the other cells owes nothing");
  assert.equal(kept.estudio.vs[0].rows.length, 2);
  const lost = await answered(units, turned("Absent with plasma"));
  assert.deepEqual(lost.asked[1].map(entry => [entry.text.includes("GPIb"), entry.lost]), [[false, ["does not"]]]);
  const omitted = await answered(units, { vs: [{ title: "Platelets", columns: ["Bernard-Soulier", "Glanzmann"], rows: [
    vsRow("Complex", ["GPIb"], ["GPIIb"]), vsRow("Disorder", ["Bernard-Soulier"], ["Glanzmann"]),
  ] }] });
  assert.ok(omitted.asked[1].every(entry => entry.lost.includes("does not")), "a \"does not\" no row quotes is still owed");
});

// Blind-rated note 53 (docs/fold-eval.md): the oxytocin row was lost, its "nunca" asked for twice.
test("Estudio vs tables: a ban the source row and a paragraph both give is owed once, and a row without it is refused", async () => {
  const units = extractUnits("Oxitocina 5 UI IV lenta. Nunca meter un bolo rápido de 10 UI IV: provoca hipotensión severa.\n\n| Fármaco | Dosis | Precauciones |\n| --- | --- | --- |\n| Oxitocina | 3-5 UI IV lento | Nunca bolo rápido de 10 UI |\n| Carbetocina | 100 mcg IV lento | Dosis única |\n");
  const table = caution => ({ vs: [{ title: "Uterotónicos", columns: ["Dosis", "Precauciones"], rows: [
    vsRow("Oxitocina", ["3-5 UI IV lento", "3-5 UI IV lento"], [caution, "Nunca meter un bolo rápido de 10 UI IV", "provoca hipotensión severa"]),
    vsRow("Carbetocina", ["100 mcg IV lento"], ["Dosis única"]),
  ] }] });
  const kept = await answered(units, table("Nunca bolo rápido de 10 UI IV: hipotensión severa"));
  assert.deepEqual(kept.asked, [null]);
  assert.deepEqual(kept.estudio.vs[0].rows.map(row => row.label), ["Oxitocina", "Carbetocina"]);
  assert.deepEqual((await answered(units, table("Bolo rápido de 10 UI IV: hipotensión severa"))).asked[1].map(entry => entry.lost), [["Nunca"]]);
});

// Blind-rated note 50: the ibuprofen and caffeine rows were lost for an "except" their column's heading already says.
test("Estudio vs tables: the Exception heading says its cell's \"except\"; a rule that lost its own is refused", async () => {
  const units = extractUnits("- Ibuprofen 400 mg every 8 h: works well postpartum, except avoid in severe pre-eclampsia. Give it, but not while bleeding.\n- Never rush a patch inside the first 24 h unless truly exceptional.\n");
  const table = (rule, exception) => ({ vs: [{ title: "Rules with an exception", columns: ["Rule", "Exception"], rows: [
    vsRow("Ibuprofen 400 mg every 8 h", rule, exception),
    vsRow("Patch inside the first 24 h", ["Never rush", "Never rush a patch inside the first 24 h"], ["Unless truly exceptional", "unless truly exceptional"]),
  ] }] });
  const avoid = "except avoid in severe pre-eclampsia", works = ["Works well postpartum", "Ibuprofen 400 mg every 8 h: works well postpartum"];
  const kept = await answered(units, table(works, ["Avoid in severe pre-eclampsia", avoid]));
  assert.deepEqual(kept.asked, [null]);
  assert.equal(kept.estudio.vs[0].rows.length, 2);
  assert.deepEqual((await answered(units, table(["Works well postpartum; avoid in severe pre-eclampsia", `works well postpartum, ${avoid}`], ["Not while bleeding", "not while bleeding"]))).asked[1].map(entry => entry.lost), [["except"]]);
});

// Blind-rated notes 43 and 50: true cards were refused for the "si" or "if" their question had turned into the case it asks about.
test("Estudio cards: a question that sets the case owes no \"if\" and may ask when; an answer that adds or loses a word is still refused", async () => {
  const units = extractUnits("Si el paciente toma un iSGLT2 y está mal, se pide cetonas aunque la glucemia sea normal. Nunca suspender la insulina.\n");
  const card = (q, a, ...quotes) => ({ cards: [{ q, a, evidence: quotes.map(quote => ({ quote })) }] });
  const asks = "Si el paciente toma un iSGLT2 y está mal, se pide cetonas aunque la glucemia sea normal", ban = "Nunca suspender la insulina";
  const lost = async reply => (await answered(units, reply)).asked[1]?.map(entry => [entry.lost, entry.added]) ?? null;
  assert.equal(await lost(card("Paciente con iSGLT2 que está mal, glucemia normal: ¿qué se pide y cuándo?", "Se pide cetonas, aunque la glucemia sea normal", asks)), null);
  assert.deepEqual((await lost(card("¿Qué se pide?", "Se pide cetonas, aunque la glucemia sea normal", asks)))?.map(([gone]) => gone), [["Si"]], "a question that sets no case still owes the condition");
  assert.deepEqual((await lost(card("Urgencias, turno de noche: ¿qué se pide?", "Se pide cetonas, aunque la glucemia sea normal", asks)))?.map(([gone]) => gone), [["Si"]], "nor does one that sets another case");
  assert.deepEqual((await lost(card("Paciente con iSGLT2, está mal: ¿suspender la insulina?", "Suspender la insulina", ban)))?.map(([gone]) => gone), [["Nunca"]]);
});

test("Estudio merge: every prohibition of a note stays on the sheet, however many there are", async () => {
  const { chunks: [units] } = noteOf("10-sepsis-negation-torture");
  const bans = [
    "never delay antimicrobial administration by more than 45 minutes while waiting for cultures",
    "Do not add empiric antifungal coverage unless the patient has high fungal risk factors",
    "do not continue dual Gram-negative therapy once susceptibilities are known except in resistant pathogens where monotherapy is inadequate",
    "Do not use hydroxyethyl starches under any circumstance",
    "Do not rely on central venous pressure alone to guide fluid responsiveness",
    "Do not withhold vasopressors while waiting to complete the 30 mL/kg fluid bolus if life-threatening hypotension (MAP <65 mmHg) persists",
    "never as first-line monotherapy",
    "Never use dopamine unless the patient has symptomatic bradycardia with a low risk of tachyarrhythmias",
    "Do not administer intravenous hydrocortisone (200 mg/day) routinely in sepsis without shock",
    "Do not give sodium bicarbonate to improve haemodynamics or reduce vasopressor requirements in hypoperfusion-induced lactic acidaemia unless arterial pH is ≤7.15",
  ];
  const { estudio } = await answered(units, { nunca: bans.map((text, index) => ({ text, why: "", stars: index % 3, evidence: [{ quote: text }] })) });
  const sheet = mergeEstudio([estudio], { elements: estudioElements(units) });
  assert.deepEqual(sheet.nunca.map(item => item.text).sort(), bans.slice().sort());
  assert.deepEqual(sheet.checks.dropped, []);
});

test("Estudio vs tables: a row label keeps the number its cells' paragraph gives, and a whole table grounds none", async () => {
  const { chunks: [units] } = noteOf("11-ocr-messy-chapter");
  const drugs = label => ({ vs: [{ title: "Fármacos", columns: ["Dosis", "Inicio"], rows: [
    vsRow(label, ["10 mL IV en 2-3 min"], ["1-3 min"]), vsRow("Hemodiálisis", ["Sesión urgente"], ["Inmediato"])] }] });
  const labels = async label => (await answered(units, drugs(label))).estudio.vs[0].rows.map(row => row.label);
  assert.deepEqual(await labels("Gluconato cálcico 10 %"), ["Gluconato cálcico 10 %", "Hemodiálisis"]);
  assert.deepEqual(await labels("Gluconato cálcico 12 %"), [`Gluconato cálcico ${NUMBER_GAP}`, "Hemodiálisis"]);
  // 15 mg stands in the row of tolvaptan: quoting the table does not lend it to the row above.
  const table = noteUnits.find(unit => unit.cells);
  const lent = await run(reply({ vs: [{ title: "Fármacos", columns: ["Dosis"], rows: [
    { label: "Suero hipertónico 15 mg", stars: 1, cells: [{ text: "150 mL", evidence: [{ elementId: table.elementId, quote: "Suero hipertónico" }, at("150 mL")] }] },
    { label: "Tolvaptán", stars: 1, cells: [{ text: "15 mg", evidence: [at("15 mg")] }] }] }] }));
  assert.equal(lent.estudio.vs[0].rows[0].label, `Suero hipertónico ${NUMBER_GAP}`);
});

test("Estudio retry: a passed row sent back in other words is no source gap, and one with another fact is", async () => {
  const { chunks: [units] } = noteOf("11-ocr-messy-chapter");
  const caution = "evitando dosis altas en cardiopatía isquémica aguda o taquiarritmia";
  const furosemide = (...lowers) => vsRow("Furosemida IV", ["40-80 mg IV"], lowers, ["Solo si el paciente mantiene diuresis", "furosemida IV solo si el paciente mantiene diuresis"]);
  const salbutamol = text => vsRow("Salbutamol nebulizado", ["10-20 mg nebulizado"], ["Sí"], [text, caution]);
  const table = (...rows) => ({ vs: [{ title: "Fármacos", columns: ["Dosis", "Baja el K+", "Cautelas"], rows }] });
  const listed = async again => {
    const { asked, estudio } = await answered(units, table(furosemide("Sí"), salbutamol(caution.replace("evitando", "evitar"))), table(again, salbutamol(caution)));
    assert.deepEqual(asked[1].map(entry => [entry.block, entry.text.includes("Salbutamol")]), [["vs", true]], "only the salbutamol row is refused");
    const { vs: [{ rows }], checks } = mergeEstudio([estudio], { elements: estudioElements(units) });
    assert.deepEqual(rows.map(row => [row.label, row.cells[1].text, row.cells[2].text]).sort(),
      [["Furosemida IV", "Sí", "Solo si el paciente mantiene diuresis"], ["Salbutamol nebulizado", "Sí", caution]]);
    return checks.dropped.map(entry => [entry.block, entry.evidence.map(({ quote }) => quote)]);
  };
  assert.deepEqual(await listed(furosemide("Sí")), []);
  assert.deepEqual(await listed(furosemide("Sí, solo si diuresis conservada", "Sí (solo si diuresis conservada)")), []);
  const other = furosemide("Sostenida");
  assert.deepEqual(await listed(other), [["vs", other.cells.flatMap(cell => cell.evidence.map(({ quote }) => quote))]]);
});

// Intent (one fact, one home): the retry of one refused ban sent a passed ban back under another name, and both stood on the sheet.
test("Estudio retry: a passed row sent back under a new label stays one row, and a row for another thing stays its own", async () => {
  const text = "No corregir el INR con plasma, porque se pierde el mejor marcador, salvo sangrado. Dar 5 mg con la comida y la cena. No dar carbón si está somnoliento.";
  const units = extractUnits(text);
  const table = (...rows) => ({ vs: [{ title: "Prohibiciones", columns: ["Regla", "Excepción"], rows }] });
  const plasma = (label, rule) => vsRow(label, [rule, "No corregir el INR con plasma, porque se pierde el mejor marcador"], ["Salvo sangrado", "salvo sangrado"]);
  const charcoal = rule => vsRow("Carbón", [rule, "No dar carbón si está somnoliento"], ["—", "carbón"]);
  const dose = label => vsRow(label, ["5 mg", "Dar 5 mg con la comida y la cena"], ["—", "5 mg"]);
  const labels = async (first, again) => {
    const { asked, estudio } = await answered(units, first, again);
    assert.equal(asked.length, 2);
    return { rows: estudio.vs[0].rows.map(row => row.label), dropped: estudio.checks.dropped };
  };
  assert.deepEqual(await labels(
    table(plasma("Corregir INR con plasma", "No: se pierde el mejor marcador"), charcoal("Dar")),
    table(plasma("Plasma para el INR", "No corregir: se pierde el mejor marcador"), charcoal("No dar si está somnoliento")),
  ), { rows: ["Corregir INR con plasma", "Carbón"], dropped: [] });
  for (const [one, other] of [["Comida", "Cena"], ["Clase A", "Clase B"], ["Bloqueante α", "Bloqueante β"]]) {
    assert.deepEqual((await labels(
      table(dose(one), charcoal("Dar")),
      table(dose(other), charcoal("No dar si está somnoliento")),
    )).rows, [one, other, "Carbón"]);
  }
});

test("Estudio retry: the request names the words to put back apart from the words to take out, and an answer that follows it is kept", async () => {
  const { chunks: [units] } = noteOf("13-contrato-arrendamiento");
  const notice = (label, consequence) => ({ numeros: [{ label, value: "≥30", unit: "days", consequence, decisive: false, stars: 2,
    evidence: [{ quote: "salvo que el Arrendatario comunique su voluntad de no renovar con al menos 30 días de antelación al vencimiento" }] }] });
  const { asked, estudio } = await answered(units, notice("Tenant's non-renewal notice after expiry", "Exception to the mandatory extension"),
    notice("Tenant's non-renewal notice before expiry", "The extension is mandatory unless it is given"));
  assert.deepEqual(asked, [null, [{ block: "numeros", text: "Tenant's non-renewal notice after expiry; ≥30; days; Exception to the mandatory extension", lost: ["salvo que", "de antelación"], added: ["after"] }]]);
  assert.deepEqual(estudio.numeros.map(({ label, value, unit }) => [label, value, unit]), [["Tenant's non-renewal notice before expiry", "≥30", "days"]]);
  assert.deepEqual(estudio.checks.dropped, []);
});

const valuesOf = async (markdown, rows) => {
  const units = extractUnits(markdown);
  const { estudio } = await answered(units, { numeros: rows.map(([value, unit, quote], at) => ({ label: `Row ${"abcdefgh"[at]}`, value, unit, consequence: "", decisive: false, stars: 0, evidence: [quote].flat().map(text => ({ quote: text })) })) });
  return estudio.numeros.map(row => row.value);
};

test("Estudio check: a limit takes the one unit its heading gives, and no other unit or count does", async () => {
  const list = heading => `## ${heading}\n\n- LDL ≥ 190.\n- TG 150-499\n- Smokers with ≥ 2 risk factors.\n- Glucose ≥ 7 (fasting)\n- HbA1c (%) ≥ 6.5\n`;
  const asked = unit => [["≥ 190", unit, "LDL ≥ 190"], ["150-499", unit, "TG 150-499"], ["≥ 2", unit, "≥ 2 risk factors"], ["≥ 7", unit, "Glucose ≥ 7"], ["≥ 6.5", unit, "≥ 6.5"]];
  assert.deepEqual(await valuesOf(list("Cut-offs (mg/dL)"), asked("mg/dL")), ["≥ 190", "150-499", NUMBER_GAP, NUMBER_GAP, NUMBER_GAP]);
  for (const [heading, unit] of [["Cut-offs (mg/dL)", "mmol/L"], ["Cut-offs (mg/dL, mmol/L)", "mg/dL"], ["Cut-offs in mg/dL", "mmol/L"], ["Changes in days of rain", "days"], ["Vitamin (D)", "days"]])
    assert.deepEqual(await valuesOf(list(heading), asked(unit).slice(0, 2)), [NUMBER_GAP, NUMBER_GAP], `${heading}: ${unit}`);
  for (const heading of ["Cut-offs in mg/dL", "Límites en mg/dL", "Cut-offs, mg/dL"])
    assert.deepEqual(await valuesOf(list(heading), asked("mg/dL").slice(0, 3)), ["≥ 190", "150-499", NUMBER_GAP], heading);
  assert.deepEqual(await valuesOf("The table gives lipids in mg/dL.\n\n- LDL ≥ 190.\n", [["≥ 190", "mg/dL", ["LDL ≥ 190", "lipids in mg/dL"]], ["≥ 190", "mmol/L", ["LDL ≥ 190", "lipids in mg/dL"]]]), ["≥ 190", NUMBER_GAP], "another quote of the line gives the unit");
  assert.deepEqual(await valuesOf(list("Cut-offs (mg/dL)"), [["≤ 190", "mg/dL", "LDL ≥ 190"], ["≥ 199", "mg/dL", "LDL ≥ 190"]]), [NUMBER_GAP, NUMBER_GAP], "the limit and the number stay the note's own");
});

test("Estudio check: a table value takes the unit of its own row or column before the heading's", async () => {
  const table = "## Cut-offs (mg/dL)\n\n| Test | High | Dose (mg) |\n|---|---|---|\n| LDL | ≥ 190 | 40 |\n| HbA1c (%) | ≥ 6.5 | 850 |\n";
  assert.deepEqual(await valuesOf(table, [["≥ 190", "mg/dL", "≥ 190"], ["40", "mg", "40"], ["≥ 6.5", "%", "≥ 6.5"]]), ["≥ 190", "40", "≥ 6.5"]);
  assert.deepEqual(await valuesOf(table, [["≥ 6.5", "mg/dL", "≥ 6.5"], ["40", "mg/dL", "40"], ["850", "mg", "850"]]), [NUMBER_GAP, NUMBER_GAP, NUMBER_GAP]);
});

test("Estudio check: an escaped \">\" before a quote that starts at its number is its limit; a quote block and an arrow are none", async () => {
  const rows = [["> 50,000", "", "50,000 with neutrophils"]];
  assert.deepEqual(await valuesOf("White cells \\> 50,000 with neutrophils.\n", rows), ["> 50,000"]);
  assert.deepEqual(await valuesOf("White cells \\< 50,000 with neutrophils.\n", rows), [NUMBER_GAP]);
  assert.deepEqual(await valuesOf("> 50,000 with neutrophils.\n", rows), [NUMBER_GAP]);
  assert.deepEqual(await valuesOf("White cells -\\> 50,000 with neutrophils.\n", rows), [NUMBER_GAP]);
});

test("Estudio technical terms: 'prevents tetany' is refused when the note says 'prevents tetanic contraction', and repaired on retry", async () => {
  const { chunks: [units] } = noteOf("12-physiology-chapter-10k");
  const table = term => ({ vs: [{ title: "Excitation-contraction coupling", columns: ["Trigger", "Behaviour"], rows: [
    vsRow("Cardiac", ["Calcium-induced calcium release", "through calcium-induced calcium release"],
      [`Plateau prevents ${term}`, "this plateau establishes a long effective refractory period that prevents tetanic contraction in cardiac muscle"]),
    vsRow("Skeletal", ["Mechanical DHP-RyR1 coupling", "mechanical coupling between dihydropyridine receptors and RyR1"],
      ["Permits fused tetanus", "permitting temporal summation and fused tetanus"]),
  ] }] });
  const { asked, estudio } = await answered(units, table("tetany"), table("tetanic contraction"));
  assert.equal(asked.length, 2);
  assert.deepEqual(asked[1].map(entry => [entry.block, entry.added]), [["vs", ["tetany"]]]);
  assert.match(estudio.vs[0].rows[0].cells[1].text, /prevents tetanic contraction/);
  assert.doesNotMatch(JSON.stringify(estudio), /\btetany\b/i);
});

test("Estudio language check: a reply in English when Spanish was asked is noticed and asked for again", async () => {
  const { chunks: [units] } = noteOf("13-contrato-arrendamiento");
  const quote = "La renta mensual pactada es de 1.100 €, pagadera dentro de los 7 primeros días de cada mes";
  const english = ground({ ...empty(), oneLiner: { text: "The agreed monthly rent is 1,100 € payable within the first 7 days of each month.", stars: 2, evidence: [{ quote }] } }, units);
  const spanish = ground({ ...empty(), oneLiner: { text: "La renta mensual pactada es de 1.100 € pagadera en los 7 primeros días de cada mes.", stars: 2, evidence: [{ quote }] } }, units);
  const asked = [];
  const { estudio, retried } = await checkEstudioChunk(async retry => { asked.push(retry); return retry ? spanish : english; }, { units, outLang: "es" });
  assert.equal(asked.length, 2);
  assert.equal(asked[1][0].lang, "es");
  assert.equal(retried, 1);
  assert.match(estudio.oneLiner.text, /La renta mensual/);
});

test("Estudio structure: conditional bans form an Action | Rule | Exception table without row truncation, one-line sections merge, and non-medical notes reject medical section names", () => {
  const rows = Array.from({ length: ESTUDIO_LIMITS.vsRows + 2 }, (_, index) => ({
    label: `Action ${index + 1}`,
    stars: 2,
    cells: [
      { text: `Do not perform action ${index + 1}`, evidence: [{ elementId: "u1", quote: `q${index}`, start: 0, end: 2 }] },
      { text: `Unless condition ${index + 1} holds`, evidence: [{ elementId: "u1", quote: `q${index}`, start: 0, end: 2 }] },
    ],
  }));
  const bansTable = { title: "Conditional bans", columns: ["Rule", "Exception"], rows };
  assert.equal(isRuleExceptionTable(bansTable), true);
  assert.equal(isRuleExceptionTable({ columns: ["Regla", "Excepción"] }), true);

  const single = (kind, text) => ({ kind, bullets: [{ text, stars: 1, evidence: [{ elementId: "u1", quote: text, start: 0, end: text.length }] }] });
  const merged = mergeEstudio([{ vs: [bansTable], bloques: [single("scope", "Applies to urban housing."), single("criteria", "Requires written delivery.")] }]);
  assert.equal(merged.vs[0].rows.length, ESTUDIO_LIMITS.vsRows + 2, "a conditional bans table goes past the row cap of other tables");
  assert.deepEqual(merged.bloques.map(b => [b.kind, b.bullets.map(x => x.text)]), [["points", ["Applies to urban housing.", "Requires written delivery."]]]);

  const md = estudioMarkdown("Lease", { estudio: merged, meta: { model: "m" } });
  assert.match(md, /\| Action \| Rule \| Exception \|/);
  assert.match(md, /## Key points/);

  const { chunks: [legalUnits] } = noteOf("13-contrato-arrendamiento");
  const [sys] = foldMessages({ slot: "estudio", outLang: "es", chunk: { key: "k", units: legalUnits, pins: [] } });
  assert.doesNotMatch(sys.content, /"dx"|"tx"|"prognosis"/);
  const badLegalReply = ground({ ...empty(), bloques: [{ kind: "tx", bullets: [{ text: "Renta mensual.", stars: 1, evidence: [{ quote: "La renta mensual pactada es de 1.100 €" }] }] }] }, legalUnits);
  assert.ok(estudioReplyProblems(badLegalReply, legalUnits).some(problem => problem.includes("non-medical")));
});

// Sheet review of a critical care note: "Respiratory arrest | Do not use" stood under another subject's bans, so the ban on
// ventilation by mask read as a ban of the lung protocol.
test("Estudio merge: bans of one subject from several chunks stand in one Action | Rule | Exception table, and another subject's apart", () => {
  const row = (label, rule, exception, at) => ({ label, stars: 2, cells: [{ text: rule, evidence: [{ elementId: `u${at}`, quote: rule, start: 0, end: rule.length }] },
    { text: exception, evidence: [{ elementId: `u${at}`, quote: exception, start: rule.length, end: rule.length + exception.length }] }] });
  const table = (title, columns, rows) => ({ ...empty(), vs: [{ title, columns, rows }] });
  const sheet = mergeEstudio([
    table("Conditional prohibitions", ["Rule", "Exception"], [row("Tranexamic acid", "Do not start after 3 hours", "unless hyperfibrinolysis", 1), row("Platelets", "Do not transfuse", "unless bleeding", 2)]),
    table("Bans with an exception", ["Rule", "Exception"], [row("Warfarin", "Never start in acute HIT", "unless platelets recover", 3), row("Heparin flush", "Never flush with heparin", "unless no alternative", 4)]),
    table("Conditional bans of NIV", ["Rule", "Exception"], [row("Respiratory arrest", "Do not use", "unless intubation is refused", 7), row("Vomiting", "Do not use", "unless the airway is protected", 8)]),
    table("Doses", ["Adult", "Child"], [row("Drug A", "5 mg", "2 mg", 5), row("Drug B", "10 mg", "4 mg", 6)]),
  ]);
  const rules = sheet.vs.filter(isRuleExceptionTable);
  assert.deepEqual(rules.map(({ title, rows }) => [title, rows.map(item => item.label)]), [
    ["Conditional prohibitions", ["Tranexamic acid", "Platelets", "Warfarin", "Heparin flush"]], ["Conditional bans of NIV", ["Respiratory arrest", "Vomiting"]]]);
  assert.equal(sheet.vs.length, 3, "a comparison table with other columns stays apart");
});

test("Estudio vs tables: a cell under a maximum column keeps the bare number its quote caps", async () => {
  const units = extractUnits("Nifedipino oral: 10 mg VO, repetir 20 mg cada 20 minutos hasta un máximo de 50 mg en una hora.\n\nHidralazina IV: bolo de 5 mg, máximo acumulado 20 mg.\n");
  const table = cap => ({ vs: [{ title: "Antihipertensivos", columns: ["Dosis inicial", cap], rows: [
    vsRow("Nifedipino", ["10 mg VO", "10 mg VO"], ["50 mg en una hora", "hasta un máximo de 50 mg en una hora"]),
    vsRow("Hidralazina", ["Bolo de 5 mg", "bolo de 5 mg"], ["20 mg", "máximo acumulado 20 mg"]),
  ] }] });
  const capped = await answered(units, table("Dosis máxima"));
  assert.deepEqual(capped.estudio.vs[0].rows.map(item => item.cells[1].text), ["50 mg en una hora", "20 mg"]);
  const plain = await answered(units, table("Repetición"));
  assert.equal(plain.estudio.vs[0].rows[0].cells[1].text, `${NUMBER_GAP} en una hora`, "without the heading's maximum the direction is still missing");
});

test("Estudio technical terms: one of a thing the note names in the plural is the note's own term", async () => {
  const units = extractUnits("# Seizures\n\nThree AEDs load well by vein: levetiracetam, valproate and phenytoin.\n");
  const card = term => ({ cards: [{ q: `Which ${term} loads by vein?`, a: "Levetiracetam", evidence: [{ quote: "levetiracetam, valproate and phenytoin" }] }] });
  assert.equal((await answered(units, card("AED"))).asked.length, 1);
  assert.deepEqual((await answered(units, card("ICD"))).asked[1].map(entry => entry.added), [["ICD"]]);
});
test("Estudio technical terms: a germ another section names is refused in an item that quotes this one, and stands where it is quoted", async () => {
  const units = extractUnits("# Antibiotics\n\n## Vancomycin\n\nVancomycin is the usual choice for MRSA bacteraemia.\n\n## Daptomycin\n\nInactivated by surfactant: never use it for pneumonia, however sensitive the laboratory says it is.\n");
  const quote = "never use it for pneumonia, however sensitive the laboratory says it is";
  const card = subject => ({ cards: [{ q: `${subject}, laboratory says daptomycin sensitive: use it?`, a: "Never for pneumonia, however sensitive", evidence: [{ quote }] }] });
  const { asked, estudio } = await answered(units, card("MRSA pneumonia"), card("Pneumonia"));
  assert.deepEqual(asked[1].map(entry => [entry.block, entry.added]), [["cards", ["MRSA"]]]);
  assert.match(estudio.cards[0].q, /^Pneumonia, .*daptomycin/, "the heading's own drug is a word of the section");
  const both = await answered(units, { cards: [{ ...card("MRSA pneumonia").cards[0], evidence: [{ quote }, { quote: "usual choice for MRSA bacteraemia" }] }] });
  assert.equal(both.asked.length, 1, "a card that quotes both sections may name both");
});

test("Estudio check: a line that says \"now\" is asked for the time the sentence before its quote gives", async () => {
  const units = extractUnits("## Fluids\n\nIn the first day the leak dominates. After 24 hours the leak has slowed. The main loss is now evaporation from the wound.\n");
  const bullet = text => ({ bloques: [{ kind: "points", bullets: [{ text, stars: 1, evidence: [{ quote: "The main loss is now evaporation from the wound" }] }] }] });
  const { asked, estudio } = await answered(units, bullet("Main loss now = wound evaporation"),
    { bloques: [{ kind: "points", bullets: [{ text: "After 24 h: main loss = wound evaporation", stars: 1, evidence: [{ quote: "After 24 hours the leak has slowed" }, { quote: "The main loss is now evaporation from the wound" }] }] }] });
  assert.deepEqual(asked[1].map(entry => entry.lost), [["After 24 hours"]]);
  assert.deepEqual(estudio.bloques[0].bullets.map(item => item.text), ["After 24 h: main loss = wound evaporation"]);
});

test("Estudio merge: a ban and the exception another part gives it stand on one line, in any order and merged twice", () => {
  const at = (text, id) => [{ elementId: id, quote: text, sentence: 0, start: 0, end: text.length }];
  const sheet = parts => ({ ...empty(), ...parts, checks: { dropped: [] } });
  const ban = (text, id, why = "") => ({ text, why, stars: 1, evidence: at(text, id) });
  const plain = ban("No prophylactic antibiotics", "u1"), other = ban("Never burst the blisters", "u2");
  const line = "Prophylactic antibiotics should not be given; accepted exception: one dose at excision";
  const joined = sheets => mergeEstudio(sheets).nunca.map(item => [item.text, item.why]);

  const heads = sheet({ oneLiner: { text: "Cool the burn for 20 minutes", stars: 2, evidence: at("Cool the burn for 20 minutes", "u3") }, nunca: [plain, other] });
  const loses = sheet({ oneLiner: { text: line, stars: 1, evidence: at(line, "u4") } });
  const expected = [["No prophylactic antibiotics", line], ["Never burst the blisters", ""]];
  assert.deepEqual(joined([heads, loses]), expected, "a part's own one-liner that did not head the sheet keeps its exception");
  assert.deepEqual(joined([loses, heads]).sort(), [...expected].sort());
  const once = mergeEstudio([heads, loses]);
  assert.deepEqual(joined([once]), expected, "a joined line joins no further");
  assert.deepEqual(once.nunca[0].evidence.map(entry => entry.elementId).sort(), ["u1", "u4"]);

  assert.deepEqual(joined([sheet({ nunca: [plain, other] }), sheet({ nunca: [ban(line, "u4")] })]), expected);
  const bullet = mergeEstudio([sheet({ nunca: [plain] }), sheet({ bloques: [{ kind: "points", bullets: [{ text: line, stars: 2, evidence: at(line, "u4") }, { text: "Wash daily", stars: 0, evidence: at("Wash daily", "u5") }] }] })]);
  assert.deepEqual([bullet.nunca.map(item => item.why), bullet.bloques.flatMap(block => block.bullets.map(item => item.text))], [[line], ["Wash daily"]], "the bullet moves onto the ban");

  const pregnancy = [ban("Valproate: never in pregnancy", "u8"), ban("NSAIDs: never in pregnancy, unless low-dose aspirin", "u9")];
  assert.deepEqual(joined([sheet({ nunca: pregnancy })]).map(([text]) => text).sort(), pregnancy.map(item => item.text).sort(), "one setting, two bans");

  const row = { label: "Prophylactic antibiotics", stars: 1, cells: ["Do not give", "One dose at excision"].map((text, cell) => ({ text, evidence: at(text, `u${6 + cell}`) })) };
  const table = mergeEstudio([sheet({ nunca: [plain, other] }), sheet({ vs: [{ title: "Bans", columns: ["Rule", "Exception"], rows: [row, { ...row, label: "Opening the fridge", cells: [...row.cells].reverse() }] }] })]);
  assert.deepEqual(table.nunca.map(item => [item.text, item.why]), [["No prophylactic antibiotics", "Prophylactic antibiotics: One dose at excision"], ["Never burst the blisters", ""]]);
  assert.equal(table.vs[0].rows.length, 2, "the rule table keeps its row");
});

const BLEED = extractUnits("# Bleed\n\nSecure the airway first. Give 2 mg of terlipressin every 4 hours, unless the patient has ischaemic heart disease. Endoscopy within 12 hours of arrival. Band the varices. Never leave the balloon inflated for more than 24 hours.\n");
const BLEED_STEPS = {
  airway: ["Airway first", "Secure the airway first"],
  drug: ["Terlipressin 2 mg every 4 h, unless ischaemic heart disease", "Give 2 mg of terlipressin every 4 hours, unless the patient has ischaemic heart disease"],
  scope: ["Endoscopy within 12 h of arrival", "Endoscopy within 12 hours of arrival"],
  band: ["Band the varices", "Band the varices"],
};
const bleedFlow = (changed = {}) => ({ flujo: [{ title: "Bleed", nodes: Object.entries(BLEED_STEPS).map(([id, [text, quote]]) => ({ id, text: changed[id] ?? text, evidence: [{ quote }] })),
  edges: [{ from: "airway", to: "drug" }, { from: "drug", to: "scope" }, { from: "scope", to: "band" }] }] });
const stepsOf = ({ estudio }) => estudio.flujo.map(flow => flow.nodes.map(node => node.text));
const wholeBleed = Object.values(BLEED_STEPS).map(([text]) => text);
const missingAt = (...at) => wholeBleed.map((text, index) => (at.includes(index) ? NUMBER_GAP : text));

test("Estudio flow: one step refused twice leaves a gap in its place, and the other steps and their arrows stay", async () => {
  const wrong = bleedFlow({ drug: "Terlipressin 2 mg every 4 h" });
  const twice = await answered(BLEED, wrong, wrong);
  assert.deepEqual(twice.asked[1].map(entry => [entry.block, entry.lost]), [["flujo", ["unless"]]], "it is asked for once more first");
  assert.deepEqual(stepsOf(twice), [missingAt(1)]);
  const [flow] = twice.estudio.flujo;
  assert.deepEqual(flow.edges.map(edge => `${edge.from}-${edge.to}`), ["airway-drug", "drug-scope", "scope-band"], "no arrow joins the steps around the gap");
  assert.equal(flow.nodes[1].evidence[0].quote, BLEED_STEPS.drug[1], "the gap opens the step's own passage");
  assert.deepEqual(estudioProblems(twice.estudio), []);
  assert.deepEqual([twice.estudio.checks.gapped, twice.estudio.checks.dropped], [1, []]);
  assert.deepEqual(stepsOf(await answered(BLEED, wrong, bleedFlow())), [wholeBleed], "a right answer fills it");
});

test("Estudio flow: a step that cannot stand is a gap at once, its neighbours' passages stand in for a wrong quote", async () => {
  const marked = await answered(BLEED, bleedFlow({ scope: "[Endoscopy](https://example.test) within 12 h" }));
  assert.deepEqual([marked.asked.length, stepsOf(marked)], [1, [missingAt(2)]]);
  const at = quote => ({ elementId: BLEED.find(unit => unit.text.includes(quote)).elementId, quote });
  const reply = ground({ ...empty(), ...bleedFlow() }, BLEED);
  reply.flujo[0].nodes[1].evidence = [{ ...at("Band the varices"), quote: "words the note does not have" }];
  const { estudio } = await checkEstudioChunk(async () => reply, { units: BLEED });
  assert.deepEqual(stepsOf({ estudio }), [missingAt(1)]);
  assert.deepEqual(estudio.flujo[0].nodes[1].evidence.map(entry => entry.quote), [BLEED_STEPS.airway[1], BLEED_STEPS.scope[1]]);
  assert.deepEqual(estudioProblems(estudio), []);
  reply.flujo[0].edges.shift();
  reply.flujo[0].nodes[0].evidence = reply.flujo[0].nodes[1].evidence;
  const alone = (await checkEstudioChunk(async () => reply, { units: BLEED })).estudio;
  assert.deepEqual(stepsOf({ estudio: alone }), [missingAt(0, 1)]);
  assert.deepEqual(alone.flujo[0].nodes[0].evidence.map(entry => entry.quote), [BLEED_STEPS.scope[1], BLEED_STEPS.band[1]], "a step no arrow reaches opens the flow's passages");
  assert.deepEqual(estudioProblems(alone), []);
});

test("Estudio flow: the reply that misses fewer steps stands, one good step is no flow, and lines that say every step need none", async () => {
  const one = { drug: "Terlipressin 2 mg every 4 h" }, two = { ...one, scope: "Endoscopy within 24 h" };
  const half = { drug: one.drug, band: "Band the varices unless small" };
  assert.deepEqual(stepsOf(await answered(BLEED, bleedFlow(one), bleedFlow(half))), [missingAt(1)]);
  assert.deepEqual(stepsOf(await answered(BLEED, bleedFlow(half), bleedFlow(one))), [missingAt(1)]);
  assert.equal(stepsOf(await answered(BLEED, bleedFlow(two), bleedFlow(two)))[0].filter(text => text.includes(NUMBER_GAP)).length, 2);
  const lone = bleedFlow({ airway: "Airway first unless awake", drug: one.drug, band: "Band the varices unless small" });
  const { estudio } = await answered(BLEED, lone, lone);
  assert.deepEqual(estudio.flujo, []);
  assert.deepEqual(estudio.checks.dropped.map(entry => entry.block), ["flujo"]);
  const bullets = Object.values(BLEED_STEPS).map(([text, quote]) => ({ text, stars: 1, evidence: [{ quote }] }));
  const told = await answered(BLEED, bleedFlow(one), { bloques: [{ kind: "points", bullets }] });
  assert.deepEqual([told.estudio.flujo, told.estudio.bloques[0].bullets.length], [[], 4]);
});

test("Estudio check: an order with a condition written under Never moves to the key points, and a ban stays", async () => {
  const units = extractUnits("Repeat the contrast CT if the pain gets worse; otherwise it is not needed. Never leave the balloon inflated for more than 24 hours.\n");
  const order = { text: "Contrast CT if the pain gets worse; otherwise not needed", why: "", stars: 1, evidence: [{ quote: "Repeat the contrast CT if the pain gets worse; otherwise it is not needed" }] };
  const ban = { text: "Never leave the balloon inflated > 24 h", why: "", stars: 1, evidence: [{ quote: "Never leave the balloon inflated for more than 24 hours" }] };
  const { asked, estudio } = await answered(units, { nunca: [order, ban] });
  assert.equal(asked.length, 1);
  assert.deepEqual([estudio.nunca.map(item => item.text), estudio.bloques.map(({ kind, bullets }) => [kind, bullets.map(item => item.text)])], [[ban.text], [["points", [order.text]]]]);
  assert.deepEqual(estudio.checks.dropped, []);
});

// Blind readers, notes 32 and 33 (docs/fold-eval.md).
test("Estudio check: what the note only advises against leaves Never for the key points, unless its heading bans it", async () => {
  const line = "Full colonoscopy is avoided because of perforation risk", item = { text: line, why: "", stars: 1, evidence: [{ quote: line }] };
  const shown = async note => { const { estudio } = await answered(extractUnits(note), { nunca: [item] }); return [estudio.nunca, estudio.bloques.flatMap(block => block.bullets)].map(list => list.map(entry => entry.text)); };
  assert.deepEqual(await shown(`## Endoscopy\n\n${line}.\n`), [[], [line]]);
  assert.deepEqual(await shown(`## Contraindications\n\n${line}.\n`), [[line], []]);
});

// Blind readers, note 33: "leaves out the condition of a branch" (docs/fold-eval.md).
test("Estudio flow: a way out with no condition beside one that has one is asked for again, and stays when the answer is no better", async () => {
  const units = extractUnits("On day 3 count the stools. More than 8 stools: rescue drug today. Improving but still bloody: continue IV steroids. No response after 7 days: colectomy.\n");
  const node = (id, text, quote) => ({ id, text, evidence: [{ quote }] });
  const flow = label => ({ title: "Day 3", nodes: [node("a", "Day 3: count the stools", "On day 3 count the stools"), node("b", "> 8 stools → rescue drug today", "More than 8 stools: rescue drug today"),
    node("c", "Continue IV steroids", "Improving but still bloody: continue IV steroids")], edges: [{ from: "a", to: "b" }, { from: "a", to: "c", ...(label ? { label } : {}) }] });
  const labels = estudio => estudio.flujo.map(item => item.edges.map(edge => edge.label ?? ""));
  const better = await answered(units, { flujo: [flow()] }, { flujo: [flow("Improving but still bloody")] });
  assert.deepEqual(better.asked[1].map(({ block, branches }) => [block, branches]), [["flujo", ["Continue IV steroids"]]]);
  assert.deepEqual(labels(better.estudio), [["", "Improving but still bloody"]]);
  const same = await answered(units, { flujo: [flow()] }, { flujo: [flow()] });
  assert.deepEqual(labels(same.estudio), [["", ""]]);
  assert.equal((await answered(units, { flujo: [{ ...flow(), nodes: flow().nodes.map(step => (step.id === "b" ? { ...step, text: "Rescue drug today", evidence: [{ quote: "rescue drug today" }] } : step)) }] })).asked.length, 1, "two ways that both say none may be two tasks at once");
});

test("Estudio flow: a way's label may say the condition the note gives in the sentence its step quotes, and no other", async () => {
  const units = extractUnits("Give the rescue drug on day 3. No response 5-7 days after the rescue drug, or worse at any point: colectomy. Follow up at 14 days.\n");
  const node = (id, text) => ({ id, text, evidence: [{ quote: text }] });
  const flow = label => ({ title: "Rescue", nodes: [node("a", "Give the rescue drug on day 3"), node("b", "colectomy")], edges: [{ from: "a", to: "b", label }] });
  const label = async text => (await answered(units, { flujo: [flow(text)] }, { flujo: [flow(text)] })).estudio.flujo[0].edges[0].label;
  assert.equal(await label("No response 5-7 days after the rescue drug"), "No response 5-7 days after the rescue drug");
  assert.doesNotMatch(await label("No response at 14 days"), /14/u);
});

// Blind readers, note 36: the way into the acute treatment read "ECG changes or K+ —?" (docs/fold-eval.md).
test("Estudio flow: a way's label may say the limit in the heading over its steps, and a number no passage gives is asked for again", async () => {
  const units = extractUnits("Take a 12-lead ECG.\n\n## Treatment (ECG changes or K+ ≥6.5)\n\nCalcium gluconate protects the heart.\n");
  const node = (id, text) => ({ id, text, evidence: [{ quote: text }] });
  const flow = label => ({ title: "Potassium", nodes: [node("a", "Take a 12-lead ECG"), node("b", "Calcium gluconate protects the heart")], edges: [{ from: "a", to: "b", label }] });
  const kept = await answered(units, { flujo: [flow("ECG changes or K+ ≥6.5")] });
  assert.deepEqual([kept.asked.length, kept.estudio.flujo[0].edges[0].label], [1, "ECG changes or K+ ≥6.5"]);
  const fixed = await answered(units, { flujo: [flow("K+ ≥7.5")] }, { flujo: [flow("K+ ≥6.5")] });
  assert.deepEqual(fixed.asked[1].map(({ block, numbers }) => [block, numbers]), [["flujo", ["≥7.5"]]]);
  assert.deepEqual(fixed.estudio.flujo.map(item => item.edges[0].label), ["K+ ≥6.5"]);
});

// Blind readers, note 38: "then" printed as the condition of a step.
test("Estudio flow: a label that only says then is no condition of a way", async () => {
  const units = extractUnits("On day 3 count the stools. More than 8 stools: rescue drug today. Improving but still bloody: continue IV steroids.\n");
  const node = (id, text) => ({ id, text, evidence: [{ quote: text }] });
  const nodes = [node("a", "On day 3 count the stools"), node("b", "More than 8 stools: rescue drug today"), node("c", "continue IV steroids")];
  const flow = { title: "Day 3", nodes, edges: [{ from: "a", to: "b" }, { from: "a", to: "c", label: "then" }] };
  const { asked, estudio } = await answered(units, { flujo: [flow] }, { flujo: [flow] });
  assert.deepEqual(asked[1].map(({ branches }) => branches), [["continue IV steroids"]]);
  assert.deepEqual(estudio.flujo[0].edges.map(edge => edge.label), [undefined, undefined]);
});

// Blind readers, note 36: one comparison in two rows, and the look-alike of the two glucose strengths left out.
test("Estudio retry: a passed row sent back with its number in the label stays one row, and a row named by its condition may say it again", async () => {
  const text = "Calcium chloride 10% has about 3x the calcium of the same volume of gluconate. 50% glucose is irritating to veins, so use a large vein. 10% glucose is for after insulin, not for the bolus.";
  const chloride = label => vsRow(label, ["10% chloride: about 3x the calcium", "Calcium chloride 10% has about 3x the calcium of the same volume of gluconate"], ["—", "gluconate"]);
  const glucose = value => vsRow("Glucose bolus vs after insulin", [value, "10% glucose is for after insulin, not for the bolus"], ["50%: large vein", "50% glucose is irritating to veins, so use a large vein"]);
  const table = (...rows) => ({ vs: [{ title: "Look-alikes", columns: ["Difference", "Rule"], rows }] });
  const said = "10% for after insulin, not for the bolus";
  const { asked, estudio } = await answered(extractUnits(text),
    table(chloride("Calcium chloride vs gluconate"), glucose("12% for after insulin, not for the bolus")), table(chloride("Calcium chloride 10% vs gluconate"), glucose(said)));
  assert.equal(asked.length, 2);
  assert.deepEqual(estudio.vs[0].rows.map(row => [row.label, row.cells[0].text]), [["Calcium chloride vs gluconate", "10% chloride: about 3x the calcium"], ["Glucose bolus vs after insulin", said]]);
});

test("Estudio check: a ban the note makes by where it stands stays under Never, with no word that forbids in the line", async () => {
  const line = "Beta blockers if the patient is in shock", ban = text => ({ text, why: "", stars: 1, evidence: [{ quote: text }] });
  const placed = [
    `## Contraindications\n\n- ${line}\n`, `## Errors\n\n${line}.\n`, `Do not give in:\n\n- asthma\n- ${line}\n`,
    `- Contraindicated: asthma, ${line}\n`, `Contraindications. ${line}.\n`, `| Drug | Avoid |\n| --- | --- |\n| Labetalol | ${line} |\n`,
  ];
  for (const note of placed) {
    const { estudio } = await answered(extractUnits(note), { nunca: [ban(line)] });
    assert.deepEqual([estudio.nunca.map(item => item.text), estudio.bloques], [[line], []], note);
  }
  const scan = "Repeat the CT if the pain gets worse";
  const flip = extractUnits(`## Plan\n\n1. Avoid NSAIDs for now.\n2. ERCP: not indicated now.\n3. ${scan}. If not, it is not done.\n`);
  const both = { ...ban(`${scan}; if not, not done`), evidence: [{ quote: scan }, { quote: "If not, it is not done" }] };
  assert.deepEqual((await answered(flip, { nunca: [both] })).estudio.bloques.flatMap(block => block.bullets.map(item => item.text)), [both.text], "its own flip side is no ban over it");
  for (const note of [`## Plan\n\n${scan}.\n`, `The pain is better. ${scan}.\n`]) {
    const { estudio } = await answered(extractUnits(note), { nunca: [ban(scan)] });
    assert.deepEqual([estudio.nunca, estudio.bloques.flatMap(block => block.bullets.map(item => item.text))], [[], [scan]], note);
  }
});

test("Estudio merge: a cap that keeps a formula keeps the limit its passage sets it, and pulls in no other limit", () => {
  const line = (text, elementId, stars = 0) => ({ text, stars, evidence: [{ elementId, quote: text, sentence: 0, start: 0, end: text.length }] });
  const fill = length => Array.from({ length }, (_, at) => line(`Filler fact ${"abcdefghijklmnopqrstuvwxyz"[at]}`, `f${at}`, 1));
  const filler = fill(ESTUDIO_LIMITS.bullets);
  const formula = line("Iron deficit = weight × (15 − Hb) × 2.4 + 500", "u1", 2), limit = line("500 mg of stores: only for a weight ≥ 35 kg", "u1");
  const other = line("Haematocrit > 55 %: viscosity climbs", "u1"), elsewhere = line("Weight ≥ 35 kg to give blood", "u2");
  const shown = bullets => mergeEstudio([{ bloques: [{ kind: "tx", bullets }] }]).bloques[0].bullets.map(item => item.text);
  const kept = shown([formula, ...filler, limit, other, elsewhere]);
  assert.deepEqual([kept.includes(formula.text), kept.includes(limit.text), kept.includes(other.text), kept.includes(elsewhere.text)], [true, true, false, false]);
  assert.equal(kept.length, ESTUDIO_LIMITS.bullets + 1);
  assert.ok(!shown([...filler, limit]).includes(limit.text), "without its formula it takes its turn like any line");
  const rows = names => names.map(item => ({ label: item.text, stars: item.stars, cells: [{ text: item.text, evidence: item.evidence }] }));
  const table = mergeEstudio([{ vs: [{ title: "Iron", columns: ["Rule"], rows: rows([formula, ...fill(ESTUDIO_LIMITS.vsRows), limit]) }] }]);
  assert.ok(table.vs[0].rows.some(row => row.label === limit.text), "a table's rows keep it too");
});

// Blind readers, notes 55 and 59: a right condition blanked after a retry, leave to act under "Never", one fact in two rows, an exception told twice.
test("Estudio flow: a way keeps the whole condition the note gives when its step quotes less, and no part of it", async () => {
  const units = extractUnits("Dar el primer bolo. Vigilar la tensión. Si no remonta: llamar a UCI. Repetir el bolo a los 5 min.\n");
  const node = (id, text) => ({ id, text, evidence: [{ quote: text }] });
  const flow = label => ({ title: "Bolo", nodes: [node("a", "Dar el primer bolo"), node("b", "Repetir el bolo a los 5 min")], edges: [{ from: "a", to: "b", label }] });
  const label = async text => (await answered(units, { flujo: [flow(text)] }, { flujo: [flow(text)] })).estudio.flujo[0].edges[0].label;
  assert.equal(await label("no remonta"), "no remonta");
  assert.equal(await label("Si no remonta"), "Si no remonta");
  assert.deepEqual([await label("no remonta en UCI"), await label("no")], [NUMBER_GAP, NUMBER_GAP], "words the note does not give as the condition");
});

test("Estudio check: leave to do something written under Never moves to the key points", async () => {
  const leave = "Can have clear fluids until 2 hours before surgery", ban = "Never stop the basal insulin";
  const { estudio } = await answered(extractUnits(`${ban}. ${leave}.\n`), { nunca: [ban, leave].map(text => ({ text, why: "", stars: 1, evidence: [{ quote: text }] })) });
  assert.deepEqual([estudio.nunca.map(item => item.text), estudio.bloques.flatMap(block => block.bullets.map(item => item.text))], [[ban], [leave]]);
});

test("Estudio retry: a passed row sent back with fewer of its numbers stays one row", async () => {
  const text = "Substrate fluid: 5% glucose at 125 ml/h with potassium. Insulin runs at 0.5 units/h.";
  const row = (label, value) => vsRow(label, [value, "5% glucose at 125 ml/h with potassium"]), table = (...rows) => ({ vs: [{ title: "Drip", columns: ["Rule"], rows }] });
  const { estudio } = await answered(extractUnits(text), table(row("Substrate fluid", "5% glucose at 125 ml/h with potassium"), vsRow("Insulin", ["0.7 units/h", "Insulin runs at 0.5 units/h"])),
    table(row("The substrate fluid", "5% glucose with potassium"), vsRow("Insulin", ["0.5 units/h", "Insulin runs at 0.5 units/h"])));
  assert.deepEqual(estudio.vs[0].rows.map(({ label, cells: [cell] }) => [label, cell.text]), [["Substrate fluid", "5% glucose at 125 ml/h with potassium"], ["Insulin", "0.5 units/h"]]);
});

test("Estudio retry: a table sent back under a new title, or its row in the plural, is told once", async () => {
  // From the blind reading of a spinal and a pottery note: the emergency table stood twice, and "Poros" under "Poro".
  const text = "Pain: call for help. High spinal: 100% oxygen. No block at 15 min: repeat once. Poro: agujerito liso. Ampolla: borde cortante.";
  const table = (title, ...rows) => ({ title, columns: ["Action"], rows }), pain = vsRow("Pain", ["Call for help", "Pain: call for help"]), high = vsRow("High spinal", ["100% oxygen", "High spinal: 100% oxygen"]);
  const block = value => vsRow("No block", [value, "No block at 15 min: repeat once"]);
  const failed = await answered(extractUnits(text), { vs: [table("Failed, inadequate or high spinal", block("Repeat once at 20 min"), pain, high)] }, { vs: [table("Failed or high block", block("Repeat once at 15 min"), pain, high)] });
  assert.deepEqual(failed.estudio.vs.map(({ rows }) => rows.map(row => row.label)), [["Pain", "High spinal", "No block"]]);
  const look = (one, two) => ({ vs: [table("Defects", vsRow(one, ["Agujerito liso", "Poro: agujerito liso"]), vsRow(two, ["Borde cortante", "Ampolla: borde cortante"]))] });
  const defects = await answered(extractUnits(text), { vs: [{ ...look("Poro", "Ampolla").vs[0] }, table("Failed", block("Repeat once at 20 min"), pain)] }, look("Poros", "Ampollas"));
  assert.deepEqual(defects.estudio.vs.find(({ title }) => title === "Defects").rows.map(row => row.label), ["Poro", "Ampolla"]);
  // The thyroid storm note: the steroids came back under the drug's name, the class word quoted on its own.
  const storm = extractUnits("Corticoides: Hidrocortisona 300 mg IV carga; frenan la hormona. Dolor: paracetamol 1 g; baja la fiebre. Pulso: propranolol 60 mg; baja la frecuencia.");
  const drugs = (...rows) => ({ vs: [{ title: "Drugs", columns: ["Dose", "Why"], rows }] });
  const pulse = vsRow("Pulso", ["Propranolol 60 mg", "propranolol 60 mg"], ["Baja la frecuencia", "baja la frecuencia"]), ache = dose => vsRow("Dolor", [dose, "paracetamol 1 g"], ["Baja la fiebre", "baja la fiebre"]);
  const steroid = await answered(storm, drugs(vsRow("Corticoides", ["Hidrocortisona 300 mg IV carga"], ["Frenan la hormona", "frenan la hormona"]), pulse, ache("Paracetamol 2 g")),
    drugs(vsRow("Hidrocortisona", ["300 mg IV carga", "Hidrocortisona 300 mg IV carga"], ["Corticoides; frenan la hormona", "Corticoides", "frenan la hormona"]), pulse, ache("Paracetamol 1 g")));
  assert.deepEqual(steroid.estudio.vs.flatMap(({ rows }) => rows.map(row => row.label)), ["Corticoides", "Dolor", "Pulso"]);
});

test("Estudio export: a column no row fills is left out, and one exception keeps it", () => {
  // From the same blind reading: a table of bans with an "Exception" column of dashes only.
  const evidence = [{ elementId: "p0", quote: "Never start", sentence: 0, start: 0, end: 11 }];
  const page = (...exceptions) => estudioMarkdown("Bans", { estudio: mergeEstudio([{ vs: [{ title: "Bans", columns: ["Rule", "Exception"], rows: exceptions.map((text, at) => ({ label: `Ban ${"AB"[at]}`, stars: 0, cells: [{ text: "Never start", evidence }, { text, evidence }] })) }] }]), meta: { model: "m" } });
  assert.match(page("—", "—"), /\| Action \| Rule \|\n\| --- \| --- \|\n\| Ban A \| Never start\S* \|\n/);
  assert.match(page("—", "Unless paid"), /\| Action \| Rule \| Exception \|[\s\S]*\| Ban B \| Never start\S* \| Unless paid\S* \|/);
});

test("Estudio export: a long bullet starts a line at each semicolon, not inside brackets; a short one and a slide keep theirs", () => {
  // From a blind reading of a workshop's rules: "fees, deposit, payments and alarm are packed into long bullets".
  const packed = "Payments: days 1-5 by transfer; leaving: before day 20 of the month before; alarm 22:15 (late cleaning; tell us before 21:45)";
  const bullet = text => ({ text, stars: 0, evidence: [{ elementId: "p0", quote: text, sentence: 0, start: 0, end: text.length }] });
  const page = options => estudioMarkdown("Rules", { estudio: { ...empty(), bloques: [{ kind: "rules", bullets: [bullet(packed), bullet("Deposit: 25 €; back on leaving")] }], checks: { dropped: [] } }, meta: { model: "m" } }, false, options);
  assert.match(page(), /\n- Payments: days 1-5 by transfer;\\\n {2}leaving: before day 20 of the month before;\\\n {2}alarm 22:15 \(late cleaning; tell us before 21:45\)\[\^e1\]\n- Deposit: 25 €; back on leaving\[/);
  assert.match(page({ slides: true }), /\n- Payments: days 1-5 by transfer; leaving: before day 20/);
});

test("Estudio merge: an exception a table gives a ban is told once, though each part's sheet is merged again", () => {
  const at = (text, id) => [{ elementId: id, quote: text, sentence: 0, start: 0, end: text.length }];
  const ban = (text, id) => ({ text, why: "", stars: 1, evidence: at(text, id) });
  const row = (label, cells, id) => ({ label, stars: 1, cells: cells.map((text, cell) => ({ text, evidence: at(text, `${id}${cell}`) })) });
  const rows = [row("Prophylactic antibiotics", ["Do not give", "One dose at excision"], "a"), row("Opening the fridge", ["Do not open", "Fire"], "b")];
  const part = { ...empty(), nunca: [ban("No prophylactic antibiotics", "c0"), ban("Never burst the blisters", "d0")], vs: [{ title: "Bans", columns: ["Rule", "Exception"], rows }], checks: { dropped: [] } };
  assert.deepEqual(mergeEstudio([mergeEstudio([part])]).nunca.map(item => item.why), ["Prophylactic antibiotics: One dose at excision", ""]);
});

// Sheet reviews of a boat repair note and a critical care note: one row stood twice in its table, under two labels.
test("Estudio merge: a row another row of its table tells whole is told once, and a row that names something else stays", () => {
  const quoted = (text, at) => [{ elementId: `u${at}`, quote: text, sentence: 0, start: 0, end: text.length }];
  const row = (label, stars, at, ...cells) => ({ label, stars, cells: cells.map((text, cell) => ({ text, evidence: quoted(text, `${at}${cell}`) })) });
  const rows = (columns, ...list) => mergeEstudio([{ ...empty(), vs: [{ title: "Table", columns, rows: list }] }]).vs[0].rows.map(({ label, stars }) => [label, stars]);
  assert.deepEqual(rows(["Wind", "Rule"], row("≤ 12 kt", 1, "a", "Force 3", "Go out with someone ashore"), row("13-18 kt", 1, "b", "Force 4", "Stay in"), row("Up to 12 kt", 2, "a", "Force 3", "Go out with someone ashore")),
    [["≤ 12 kt", 2], ["13-18 kt", 1]]);
  assert.deepEqual(rows(["Monitor", "Goal"], row("Hemodinámica", 2, "a", "PAM 65 mmHg", "Lactato"), row("Sedación", 1, "b", "RASS 0", "Sin dolor"), row("Estabilidad hemodinámica", 1, "a", "PAM 65 mmHg", "Lactato")),
    [["Sedación", 1], ["Estabilidad hemodinámica", 2]]);
  assert.deepEqual(rows(["Dose", "Route"], row("Adult", 1, "a", "5 mg", "IV"), row("Child", 1, "a", "5 mg", "IV")), [["Adult", 1], ["Child", 1]]);
});

// Sheet review of a headache note: "Direct LP" stood under an arrow that said "With none of these", and was refused for that "none".
test("Estudio flow: a step owes no word its own arrow says, and still owes one no arrow says", async () => {
  const units = extractUnits("Look for focal signs or a low GCS first. With none of these, direct LP. With one of these, CT before LP.\n");
  const flow = label => ({ flujo: [{ title: "LP or CT", nodes: [
    { id: "a", text: "Look for focal signs or a low GCS", evidence: [{ quote: "Look for focal signs or a low GCS first" }] },
    { id: "b", text: "Direct LP", evidence: [{ quote: "With none of these, direct LP" }] },
    { id: "c", text: "CT before LP", evidence: [{ quote: "With one of these, CT before LP" }] },
  ], edges: [{ from: "a", to: "b", label }, { from: "a", to: "c", label: "With one of these" }] }] });
  const said = await answered(units, flow("With none of these"));
  assert.deepEqual([said.asked, said.estudio.flujo[0].nodes.map(node => node.text)], [[null], ["Look for focal signs or a low GCS", "Direct LP", "CT before LP"]]);
  assert.ok((await answered(units, flow("Otherwise"))).asked.length > 1);
});

// The next tests come from the code review of the study sheets (docs/fold-eval.md).
test("Estudio: a long line whose words another block only half quotes stays on the sheet", async () => {
  const units = extractUnits("The late cleaning team leaves the building by the back door at 21:45 and tells the night porter which rooms are still open. Alarm at 22:15.\n");
  const whole = "The late cleaning team leaves the building by the back door at 21:45 and tells the night porter which rooms are still open";
  const long = `${whole}, and ${"the porter then walks through every one of the rooms ".repeat(5).trim()}`;
  const { asked, estudio } = await answered(units, { bloques: [{ kind: "rules", bullets: [{ text: long, stars: 1, evidence: [{ quote: whole }] }] }] },
    { numeros: [{ label: "Back door", value: "21:45", unit: "", consequence: "", decisive: false, stars: 1, evidence: [{ quote: "leaves the building by the back door at 21:45" }] }] });
  assert.equal(asked.length, 2, "the long line is asked for again");
  assert.deepEqual(estudio.bloques.flatMap(({ bullets }) => bullets.map(bullet => bullet.text)), [long]);
});

test("Estudio vs tables: \"Hasta\" and \"Fins a\" over a column give its bare numbers their limit", async () => {
  for (const [heading, note] of [["Hasta", "Paracetamol: hasta 4 g al día. Ibuprofeno: hasta 2 g al día."], ["Fins a", "Paracetamol: fins a 4 g al dia. Ibuprofeno: fins a 2 g al dia."]]) {
    const cell = grams => [`${grams} g`, note.match(new RegExp(`(?:hasta|fins a) ${grams} g`))[0]];
    const { estudio } = await answered(extractUnits(note), { vs: [{ title: "Paracetamol, ibuprofeno", columns: [heading, "Grams"], rows: [vsRow("Paracetamol", cell(4), cell(4)), vsRow("Ibuprofeno", cell(2), cell(2))] }] });
    assert.deepEqual(estudio.vs[0]?.rows[0]?.cells[0].text ?? null, "4 g", heading);
  }
});

test("Estudio: a part of the note with only hidden comments asks no model", async () => {
  let asked = 0;
  const { estudio } = await checkEstudioChunk(async () => { asked += 1; return empty(); }, { units: [] });
  assert.deepEqual([asked, estudio.checks.lines, estudioProblems(estudio)], [0, 0, []]);
});

test("Estudio: a pinned number stays covered when the sheet gives its unit apart", async () => {
  const units = extractUnits("Give paracetamol 15 mg/kg every 6 hours.\n"), [unit] = units.filter(item => item.kind === "paragraph");
  const start = unit.text.indexOf("15 mg/kg"), pin = { elementId: unit.elementId, quote: "15 mg/kg", start, end: start + 8 };
  const { outOfFold } = await checkEstudioChunk(async () => ground({ ...empty(), numeros: [{ label: "Paracetamol", value: "15", unit: "mg/kg", consequence: "", decisive: true, stars: 1, evidence: [{ quote: "paracetamol 15 mg/kg" }] }] }, units), { units, pins: [pin] });
  assert.deepEqual(outOfFold, []);
});

test("Estudio: a cell is under the ban its own column's heading makes, not the one of the column beside it", async () => {
  const units = extractUnits("| Dolor | Pedir | Contraindicado |\n| --- | --- | --- |\n| Cólico | TC si empeora | Morfina si hay íleo |\n");
  const { estudio } = await answered(units, { nunca: ["TC si empeora", "Morfina si hay íleo"].map(text => ({ text, why: "", stars: 1, evidence: [{ quote: text }] })) });
  assert.deepEqual([estudio.nunca.map(item => item.text), estudio.bloques.flatMap(({ bullets }) => bullets.map(item => item.text))], [["Morfina si hay íleo"], ["TC si empeora"]]);
});

test("Estudio vs tables: the Exception heading says each wording of \"except\" its cell quotes (ES + CA + EN)", async () => {
  for (const [columns, word] of [[["Rule", "Exception"], "excluding"], [["Regla", "Excepción"], "salvo que"], [["Regla", "Excepción"], "excluyendo"], [["Regla", "Excepció"], "tret de"]]) {
    const note = `Never burst the blisters, ${word} palm blisters. Never cool with ice, ${word} small burns.`;
    const { asked } = await answered(extractUnits(note), { vs: [{ title: "Burns", columns, rows: [
      vsRow("Blisters", ["Never burst", "Never burst the blisters"], ["Palm blisters", `${word} palm blisters`]), vsRow("Ice", ["Never cool", "Never cool with ice"], ["Small burns", `${word} small burns`])] }] });
    assert.deepEqual(asked, [null], word);
  }
});

test("Estudio merge: table rows whose labels differ only by a sign both stay, while equivalent spellings still fold", async () => {
  const quoted = (text, id = "u1", start = 0) => [{ elementId: id, quote: text, sentence: 0, start, end: start + text.length }];
  const row = (label, cell, id, stars = 1) => ({ label, stars, cells: [{ text: cell, evidence: quoted(cell, id) }] });
  const mergeRows = (...rows) => mergeEstudio([{ ...empty(), vs: [{ title: "Bands", columns: ["Action"], rows }] }]);

  for (const [first, second] of [
    ["eGFR ≥30", "eGFR <30"],
    ["eGFR ≥ 30", "eGFR < 30"],
    ["eGFR ≥30 mL/min/1,73 m²", "eGFR <30 mL/min/1,73 m²"],
    ["eGFR >30", "eGFR ≥30"],
    ["eGFR <30", "eGFR ≤30"],
    ["eGFR 30", "eGFR <30"],
    ["T ≥ -5 °C", "T ≥ 5 °C"],
    ["-5 mV", "+5 mV"],
    ["Rh+", "Rh-"],
    ["Rh-", "Rh"],
    ["↑ K+", "↓ K+"],
    ["pH = 7.4", "pH ≠ 7.4"],
    ["Class ≥II", "Class <II"],
  ]) {
    const sheet = mergeRows(row(first, "Use adjusted dose", "u1", 1), row(second, "Contraindicated", "u2", 2));
    assert.deepEqual(sheet.vs.map(({ rows }) => rows.map(item => item.label)), [[first, second]], `${first} vs ${second}`);
    assert.deepEqual(sheet.checks.dropped, [], `${first} vs ${second}: nothing left out`);
  }

  const threeBand = mergeRows(row("eGFR ≥60", "Full dose", "u0"), row("eGFR ≥30", "Half dose", "u1"), row("eGFR <30", "Contraindicated", "u2", 2));
  assert.deepEqual(threeBand.vs[0].rows.map(item => item.label), ["eGFR ≥60", "eGFR ≥30", "eGFR <30"]);
  assert.deepEqual(threeBand.checks.dropped, []);

  // A "<" in another cell must not let relabels match a spaced "< 30" label against a "≥ 30" row on the same passage.
  const samePass = "If eGFR ≥ 30: give 500 mg while K < 5. If eGFR < 30: hold the drug.";
  const spaced = mergeRows(
    { label: "eGFR ≥ 30", stars: 1, cells: [{ text: "Give 500 mg while K < 5", evidence: quoted(samePass) }] },
    { label: "eGFR < 30", stars: 2, cells: [{ text: "Hold the drug", evidence: quoted(samePass) }] },
  );
  assert.deepEqual(spaced.vs[0].rows.map(item => item.label), ["eGFR ≥ 30", "eGFR < 30"]);
  assert.deepEqual(spaced.checks.dropped, []);

  for (const [first, repeat] of [
    ["eGFR ≥30", "eGFR ≥ 30"],
    ["eGFR ≥30", "eGFR≥30"],
    ["eGFR ≥30", "eGFR >= 30"],
    ["eGFR ≥30", "eGFR at least 30"],
    ["≤ 12 kt", "<=12 kt"],
    ["T ≥ -5 °C", "T ≥ −5 °C"],
    ["Class >=II", "Class ≥II"],
    ["Class <=II", "Class ≤II"],
    ["pH != 7.4", "pH ≠ 7.4"],
    ["Rh⁺", "Rh+"],
    ["Rh⁻", "Rh-"],
    ["Rh−", "Rh-"],
    ["High-voltage (≥ 1,000 volts)", "High voltage (≥ 1,000 volts)"],
    ["eGFR 30-44", "eGFR 30–44"],
  ]) {
    const sheet = mergeRows(row(first, "Same rule", "u1", 1), row("Other band", "Other rule", "u2", 1), row(repeat, "Same rule", "u1", 2));
    assert.deepEqual(sheet.vs[0].rows.map(({ label, stars }) => [label, stars]), [[first, 2], ["Other band", 1]], `${first} == ${repeat}`);
    assert.deepEqual(sheet.checks.dropped, [], `${first} == ${repeat}: exact repeat is not left out`);
  }

  const note = "Con eGFR ≥30 dar dosis ajustada; con eGFR <30 nunca dar metformina.\n";
  const units = extractUnits(note);
  const full = "Con eGFR ≥30 dar dosis ajustada; con eGFR <30 nunca dar metformina";
  const table = lowCell => ({ vs: [{ title: "Metformina", columns: ["Pauta"], rows: [
    vsRow("eGFR ≥30", ["Dar dosis ajustada", "Con eGFR ≥30 dar dosis ajustada"]),
    vsRow("eGFR <30", [lowCell, full]),
  ] }] });
  const retried = await answered(units, table("Dar metformina"), table("Nunca dar metformina"));
  assert.equal(retried.asked.length, 2);
  assert.deepEqual(retried.estudio.vs[0].rows.map(item => [item.label, item.cells[0].text]), [
    ["eGFR ≥30", "Dar dosis ajustada"],
    ["eGFR <30", "Nunca dar metformina"],
  ]);
  assert.deepEqual(retried.estudio.checks.dropped, []);

  // Tables whose only shared folded row labels differ by a sign must stay separate under both sameTopic and retitles.
  const apart = mergeEstudio([
    { ...empty(), vs: [{ title: "Doses", columns: ["Action"], rows: [row("eGFR ≥30", "Half dose", "u1"), row("eGFR ≥60", "Full dose", "u2")] }] },
    { ...empty(), vs: [{ title: "Doses in severe CKD", columns: ["Action"], rows: [row("eGFR <30", "Half dose", "u1"), row("eGFR <15", "Dialysis", "u3")] }] },
    { ...empty(), vs: [{ title: "Other bands", columns: ["Action"], rows: [row("eGFR <30", "Half dose", "u1"), row("eGFR <60", "Full dose", "u2")] }] },
  ]);
  assert.equal(apart.vs.length, 3);

  // Two parts' top lines (or a bullet and the top line) differing only by a sign both stay; an equivalent sign spelling folds.
  const topLine = (text, id, stars = 1) => ({ text, stars, evidence: quoted(text, id) });
  const twoTops = mergeEstudio([
    { ...empty(), oneLiner: topLine("eGFR >= 30: review dose", "u1", 2) },
    { ...empty(), oneLiner: topLine("eGFR < 30: review dose", "u2", 1) },
    { ...empty(), oneLiner: topLine("eGFR ≥ 30: review dose", "u3", 1) },
  ]);
  assert.equal(twoTops.oneLiner.text, "eGFR >= 30: review dose");
  assert.deepEqual(twoTops.bloques.map(({ kind, bullets }) => [kind, bullets.map(item => item.text)]), [
    ["points", ["eGFR < 30: review dose"]],
  ]);
  assert.deepEqual(twoTops.checks.dropped, []);

  const topAndBullet = mergeEstudio([{
    ...empty(),
    oneLiner: topLine("eGFR >= 30: review dose", "u1", 2),
    bloques: [{ kind: "tx", bullets: [topLine("eGFR < 30: review dose", "u2"), topLine("eGFR ≥ 30: review dose", "u3")] }],
  }]);
  assert.deepEqual(topAndBullet.bloques.map(({ kind, bullets }) => [kind, bullets.map(item => item.text)]), [
    ["tx", ["eGFR < 30: review dose"]],
  ]);
  assert.deepEqual(topAndBullet.checks.dropped, []);
});
