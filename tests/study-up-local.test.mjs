import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { GlassService } from "../electron/glass-service.mjs";
import { localStudyUp } from "../shared/study-up-local.mjs";

const scratch = [];
after(async () => { for (const root of scratch) await rm(root, { recursive: true, force: true }); });
const note = `# Sepsis

## Recognition

**Sepsis** is organ dysfunction caused by a dysregulated host response to infection. Screen with qSOFA at the bedside.

Lactate: a marker of tissue hypoperfusion that guides fluid resuscitation.

## Treatment

Give 30 mL/kg of crystalloid within the first 3 hours for hypotension or high lactate.

Start a vasopressor when **MAP** stays below 65 mmHg after fluids; norepinephrine is first line.

| Drug | Receptor | Dose |
|---|---|---|
| Norepinephrine | alpha-1 | 0.05 mcg/kg/min |
| Vasopressin | V1 | 0.03 U/min |
| Epinephrine | beta-1 | 0.1 mcg/kg/min |
`;

test("local study-up turns the note's own words into questions, highlights, takeaways, an outline and gaps", () => {
  const pieces = localStudyUp(note, { note: "sepsis.md" });
  const types = new Set(pieces.map(piece => piece.type.replace(/^question-.*/, "question")));
  for (const type of ["question", "highlight", "takeaway", "outline", "gap"]) assert.ok(types.has(type), `${type} present`);
  const highlights = pieces.filter(piece => piece.type === "highlight").map(piece => piece.fields.quote);
  assert.ok(highlights.includes("Sepsis") && highlights.includes("30 mL/kg"), highlights.join(","));
  const gaps = pieces.filter(piece => piece.type === "gap").map(piece => piece.fields.text);
  assert.ok(gaps.some(text => text.includes("qSOFA")), "an undefined acronym is a gap");
  assert.ok(gaps.some(text => text.includes("MAP")), "an undefined bold term is a gap");
  assert.ok(!gaps.some(text => text.includes("Sepsis:") || text.includes(": Sepsis.")), "a defined term is not a gap");
  assert.ok(!gaps.some(text => /: Lactate\./.test(text)), "a Term: definition line defines the term");
  const takeaway = pieces.find(piece => piece.type === "takeaway");
  assert.equal(takeaway.fields.link, "[[sepsis#Recognition]]");
  assert.match(pieces.find(piece => piece.type === "outline").fields.text, /- Recognition\n {2}- Treatment|- Sepsis\n {2}- Recognition/);
  // Every quoted word is really in the note: nothing invented.
  for (const quote of highlights) assert.ok(note.includes(quote), quote);
  assert.deepEqual(localStudyUp(note, { note: "sepsis.md" }), pieces, "deterministic");
  assert.deepEqual(localStudyUp(""), []);
});

test("study-up lands every piece as a draft in one run, base note untouched, one Undo removes the run", async () => {
  const home = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-study-up-")));
  scratch.push(home);
  await writeFile(path.join(home, "sepsis.md"), note, "utf8");
  const service = await new GlassService({ root: home, appData: path.join(home, ".app") }).open();
  const before = createHash("sha256").update(await readFile(path.join(home, "sepsis.md"))).digest("hex");
  const result = await service.request({ action: "study-up", note: "sepsis.md", run: "run-local1", historyGroup: "run-local1", labels: { gap: "Sin definir: {{term}}" } });
  assert.ok(result.added >= 8, JSON.stringify(result.counts));
  const live = async () => (await service.request({ action: "list", note: "sepsis.md" })).magnets.filter(magnet => !magnet.deleted);
  const marks = await live();
  assert.equal(marks.length, result.added);
  assert.ok(marks.every(magnet => magnet.fields.proposed === true && magnet.fields.run === "run-local1" && magnet.fields.by === "local"));
  assert.ok(marks.some(magnet => String(magnet.fields.text).startsWith("Sin definir: ")));
  await assert.rejects(service.request({ action: "study-up", note: "sepsis.md", tier: "cloud" }), /local tier/);
  await service.request({ action: "undo", note: "sepsis.md" });
  assert.equal((await live()).length, 0);
  assert.equal(createHash("sha256").update(await readFile(path.join(home, "sepsis.md"))).digest("hex"), before);
});
