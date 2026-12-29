import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { CHUNK_LIMIT, assembleEstudio, assembleFold, chunkKey, chunkUnits, foldRecord, planChunks, queueOrder } from "../shared/fold-cache.mjs";
import { mergeEstudio } from "../shared/fold-estudio.mjs";
import { isFold } from "../shared/fold-format.mjs";
import { extractUnits } from "../shared/fold-units.mjs";

const FIXTURES = fileURLToPath(new URL("./fixtures/fold/", import.meta.url));
const fixtures = readdirSync(FIXTURES).filter(name => /^\d{2}-/.test(name)).sort()
  .map(id => ({ id, markdown: readFileSync(`${FIXTURES}${id}/input.md`, "utf8") }));
const SETTINGS = Object.freeze({ schemaVersion: 1, promptVersion: 1, slot: "ladder", route: "agent", agent: "opencode", model: "deepseek-v4.1-flash", outLang: "es" });
const keys = chunks => chunks.map(chunk => chunk.key);
const changed = (before, after) => keys(after).filter(key => !keys(before).includes(key)).length;

// One word inside a unit gets one letter more; offsets come from the unit itself.
function editWord(markdown, unit) {
  const match = /\p{L}{4,}/u.exec(unit.markdown);
  assert.ok(match, `${unit.elementId} needs a word to edit`);
  const at = unit.from + match.index + match[0].length;
  return markdown.slice(0, at) + "x" + markdown.slice(at);
}

const sectionOf = units => {
  const sections = [];
  for (const unit of units) if (unit.kind === "heading" || !sections.length) sections.push([unit.elementId]); else sections.at(-1).push(unit.elementId);
  return sections;
};

test("chunks hold at most 12 units, cover every unit once in order, and never split a section under the limit", () => {
  for (const { id, markdown } of fixtures) {
    const units = extractUnits(markdown);
    const chunks = chunkUnits(units);
    assert.deepEqual(chunks.flatMap(chunk => chunk.unitIds), units.map(unit => unit.elementId), id);
    assert.ok(chunks.every(chunk => chunk.unitIds.length >= 1 && chunk.unitIds.length <= CHUNK_LIMIT), id);
    const home = new Map(chunks.flatMap(chunk => chunk.unitIds.map(unitId => [unitId, chunk.index])));
    for (const section of sectionOf(units)) {
      if (section.length <= CHUNK_LIMIT) assert.equal(new Set(section.map(unitId => home.get(unitId))).size, 1, `${id}: section ${section[0]} split`);
    }
  }
});

test("a section over the limit becomes full slices that share no chunk with its neighbours", () => {
  const body = Array.from({ length: 30 }, (_, index) => `Paragraph ${index + 1} of the long section.`).join("\n\n");
  const markdown = `# Short\n\nIntro line.\n\n## Long\n\n${body}\n\n## After\n\nTail line.\n`;
  const units = extractUnits(markdown);
  const chunks = chunkUnits(units);
  const long = units.findIndex(unit => unit.kind === "heading" && unit.text.includes("Long"));
  const slices = chunks.filter(chunk => chunk.unitIds.some(unitId => units.findIndex(unit => unit.elementId === unitId) >= long
    && units.findIndex(unit => unit.elementId === unitId) <= long + 30));
  assert.deepEqual(slices.map(chunk => chunk.unitIds.length), [12, 12, 7]);
  assert.equal(slices[0].unitIds[0], units[long].elementId);
  assert.ok(!slices.some(chunk => chunk.unitIds.includes(units.at(-1).elementId) || chunk.unitIds.includes(units[0].elementId)));
});

// "Each fact has one home, look-alikes share one table" (the study-sheet bar in docs/fold-eval.md): one call must see both.
test("Estudio takes a note of up to 24 units or 1,000 words in one chunk and splits a longer one as the ladder does", () => {
  const note = (count, line) => extractUnits(["# Doses", ...Array.from({ length: count - 1 }, (_, index) => (index % 4 ? `Line ${index} ${line}.` : `## Section ${index}`))].join("\n\n"));
  const sizes = (units, slot) => planChunks(units, { ...SETTINGS, slot }).map(chunk => chunk.unitIds);
  const long = "of the note".concat(" and more".repeat(50));
  // Few units of any length, or many one-line units: a two-page note of short paragraphs is still a short note.
  for (const whole of [note(24, long), note(60, "of the note")]) {
    assert.deepEqual(sizes(whole, "estudio"), [whole.map(unit => unit.elementId)]);
    assert.ok(sizes(whole, "ladder").length > 1);
  }
  const longer = note(25, long);
  assert.deepEqual(sizes(longer, "estudio"), sizes(longer, "ladder"));
  assert.deepEqual(planChunks([], { ...SETTINGS, slot: "estudio" }), []);
});

test("chunk keys are deterministic and move with every key field, unit hash and pin", () => {
  // Long enough to have the same chunks in both slots, so only the slot itself can move the key.
  const units = extractUnits(fixtures.find(fixture => fixture.id.startsWith("12-")).markdown);
  const base = planChunks(units, SETTINGS);
  assert.deepEqual(keys(planChunks(units, { ...SETTINGS })), keys(base));
  assert.ok(keys(base).every(key => /^[0-9a-f]{64}$/.test(key)));
  for (const [field, value] of [["schemaVersion", 2], ["promptVersion", 2], ["route", "payload"], ["agent", "claude"], ["model", "other"], ["outLang", "en"], ["slot", "estudio"]]) {
    const moved = planChunks(units, { ...SETTINGS, [field]: value });
    assert.equal(changed(base, moved), base.length, field);
  }
  const hashes = base.find(chunk => chunk.hashes.length > 1).hashes;
  assert.notEqual(chunkKey(SETTINGS, hashes), chunkKey(SETTINGS, [...hashes].reverse()));
  assert.throws(() => chunkKey({ ...SETTINGS, model: "" }, hashes), /model/);
  assert.equal(chunkKey({ ...SETTINGS, created: "2026-11-28T00:00:00Z" }, hashes), chunkKey(SETTINGS, hashes));
});

test("a one-word edit changes exactly one chunk key on every golden fixture", () => {
  for (const { id, markdown } of fixtures) {
    const units = extractUnits(markdown);
    const prose = units.filter(unit => unit.kind === "paragraph" && /\p{L}{4,}/u.test(unit.markdown));
    const picks = [...new Set([prose[0], prose[Math.floor(prose.length / 2)], prose.at(-1)])].filter(Boolean);
    assert.ok(picks.length, id);
    const before = planChunks(units, SETTINGS);
    for (const unit of picks) {
      const after = planChunks(extractUnits(editWord(markdown, unit)), SETTINGS);
      assert.deepEqual(after.map(chunk => chunk.unitIds.length), before.map(chunk => chunk.unitIds.length), `${id}: boundaries moved`);
      assert.equal(changed(before, after), 1, `${id}: ${unit.elementId}`);
    }
  }
});

test("a must-keep pin re-keys only the chunk that holds it, whatever the pin order", () => {
  const units = extractUnits(fixtures.find(fixture => fixture.id.startsWith("12-")).markdown);
  const base = planChunks(units, SETTINGS);
  assert.ok(base.length > 3);
  const target = units.find(unit => unit.elementId === base[2].unitIds.at(-1));
  const other = units.find(unit => unit.elementId === base[2].unitIds[0]);
  const pins = [{ elementId: target.elementId, quote: target.text.slice(0, 20) }, { elementId: other.elementId, quote: other.text.slice(0, 12) }];
  const pinned = planChunks(units, SETTINGS, pins);
  assert.equal(changed(base, pinned), 1);
  assert.notEqual(pinned[2].key, base[2].key);
  assert.deepEqual(keys(planChunks(units, SETTINGS, [...pins].reverse())), keys(pinned));
  assert.deepEqual(keys(planChunks(units, SETTINGS, [{ elementId: "paragraph-missing", quote: "x" }])), keys(base));
});

test("the visible chunk queues first, the rest keep document order", () => {
  const chunks = chunkUnits(extractUnits(fixtures.find(fixture => fixture.id.startsWith("12-")).markdown));
  const order = queueOrder(chunks, chunks[3].unitIds[1]).map(chunk => chunk.index);
  assert.deepEqual(order, [3, ...chunks.map(chunk => chunk.index).filter(index => index !== 3)]);
  assert.deepEqual(queueOrder(chunks, "paragraph-none").map(chunk => chunk.index), chunks.map(chunk => chunk.index));
});

test("assembly maps cached lines onto shifted duplicate ids and carries only lines whose quotes still fit", () => {
  const section = (title, count) => [`## ${title}`, ...Array.from({ length: count }, (_, index) => `${title} line ${index + 1} stays here.`)].join("\n\n");
  const original = `${section("Alpha", 8)}\n\nSame closing sentence.\n\n${section("Beta", 8)}\n\nSame closing sentence.\n`;
  const units = extractUnits(original);
  const chunks = planChunks(units, SETTINGS);
  assert.equal(chunks.length, 2);
  const duplicate = units.filter(unit => unit.text === "Same closing sentence.");
  assert.match(duplicate[1].elementId, /-2$/);
  const meta = { ...SETTINGS, created: "2026-11-28T00:00:00Z" };
  const model = unit => ({ by: "model", text: unit.text, evidence: [{ elementId: unit.elementId, quote: unit.text, sentence: 0, start: 0, end: unit.text.length }] });
  const entry = unit => ({ elementId: unit.elementId, role: "context", key: model(unit), takeaway: model(unit), topic: model(unit), checks: {} });
  const record = foldRecord(meta, chunks[1].unitIds.map(unitId => units.find(unit => unit.elementId === unitId)), [entry(duplicate[1])], []);
  const previous = foldRecord(meta, units, [entry(duplicate[0]), entry(duplicate[1])], []);

  const edited = original.replace("Same closing sentence.", "Changed closing sentence.");
  const now = extractUnits(edited);
  const nowChunks = planChunks(now, SETTINGS);
  assert.equal(nowChunks[1].key, chunks[1].key);
  const fold = assembleFold(meta, now, nowChunks, new Map([[chunks[1].key, record]]), previous);
  assert.ok(isFold(fold));
  const moved = now.find(unit => unit.text === "Same closing sentence.");
  assert.equal(moved.elementId, duplicate[0].elementId);
  assert.deepEqual(fold.written.map(item => item.elementId), [moved.elementId]);
  assert.equal(fold.written[0].key.evidence[0].elementId, moved.elementId);

  const otherWriter = assembleFold({ ...meta, model: "other" }, now, planChunks(now, { ...SETTINGS, model: "other" }), new Map(), previous);
  assert.deepEqual(otherWriter.written, []);
});

test("an earlier table that shifts a repeated cell's ordinal re-keys the chunk quoting that cell", () => {
  // Over the units and the words Estudio takes whole, so the table has a chunk of its own.
  const paras = Array.from({ length: 23 }, (_, i) => `Párrafo número ${i + 1} sin datos${", ni otros".repeat(25)}.`).join("\n\n");
  const later = "## Betabloqueantes\n\n| Fármaco | Dosis |\n|---|---|\n| Propranolol | 40 mg |\n| Bisoprolol | 5 mg |\n";
  const earlier = "| Fármaco | Dosis inicial |\n|---|---|\n| Enalapril | 5 mg |\n| Ramipril | 2,5 mg |\n\n";
  const before = extractUnits(`# A\n\n${paras}\n\n${later}`), after = extractUnits(`# A\n\n${earlier}${paras}\n\n${later}`);
  const settings = { ...SETTINGS, slot: "estudio" };
  const tableChunk = (units, chunks) => chunks.find(chunk => chunk.unitIds.includes(units.filter(unit => unit.raw === "table").at(-1).elementId));
  const cellOf = units => units.filter(unit => unit.raw === "table").at(-1).cells.find(cell => cell.text === "5 mg").elementId;
  const old = tableChunk(before, planChunks(before, settings)), now = tableChunk(after, planChunks(after, settings));
  assert.deepEqual(now.hashes, old.hashes);
  assert.notEqual(cellOf(after), cellOf(before));
  assert.notEqual(now.key, old.key);
  assert.deepEqual(keys(planChunks(before, settings)), keys(planChunks(extractUnits(`# A\n\n${paras}\n\n${later}`), settings)));
});

// Code review of the study sheets: after an edit the ban stood alone, its exception gone with the part it came from.
test("while one part of the note waits for its new sheet, a ban keeps the exception the other part gave it", () => {
  const days = what => Array.from({ length: 14 }, (_, day) => `${what} on day ${day}: ${"look at it, write down what it looks like and cover it again ".repeat(4).trim()}.`).join("\n\n");
  const note = lead => `# Burns\n\n${lead}\n\nNever give prophylactic antibiotics.\n\n${days("The dressing")}\n\n# Surgery\n\nProphylactic antibiotics: one dose at excision.\n\n${days("The graft")}\n`;
  const settings = { ...SETTINGS, slot: "estudio" }, meta = { ...settings, created: "2026-11-28T00:00:00Z" };
  const before = extractUnits(note("Cool the skin.")), after = extractUnits(note("Cool the skin with water."));
  const chunks = planChunks(before, settings), now = planChunks(after, settings);
  const quote = text => { const unit = before.find(item => item.text === text); return { elementId: unit.elementId, quote: text, sentence: 0, start: 0, end: text.length }; };
  const ban = "Never give prophylactic antibiotics.", exception = "Prophylactic antibiotics: one dose at excision.";
  const sheet = (...nunca) => mergeEstudio([{ nunca }]);
  const alone = { text: "Never give prophylactic antibiotics", why: "", stars: 2, evidence: [quote(ban)] };
  const joined = { ...alone, why: "One dose at excision", evidence: [quote(ban), quote(exception)] };
  const changed = now.filter(chunk => !chunks.some(old => old.key === chunk.key));
  assert.ok(changed.length && changed.length < now.length, "one part changes and one stays");
  const kept = chunks.filter(chunk => now.some(item => item.key === chunk.key));
  const unitsOf = chunk => chunk.unitIds.map(id => before.find(unit => unit.elementId === id));
  const previous = foldRecord(meta, before, [], [], sheet(joined));
  const { fold } = assembleEstudio(meta, after, now, new Map(kept.map(chunk => [chunk.key, foldRecord(meta, unitsOf(chunk), [], [], sheet())])), previous);
  assert.deepEqual(fold.estudio.nunca.map(item => item.why), ["One dose at excision"]);
});
