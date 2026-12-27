import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import fc from "fast-check";
import { GlassService } from "../electron/glass-service.mjs";
import { agentStudyPieces, localStudyUp } from "../shared/study-up-local.mjs";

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
  assert.equal(takeaway.fields.folded, true, "a takeaway arrives folded, so the cards do not cover the page");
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
  await assert.rejects(service.request({ action: "study-up", note: "sepsis.md", tier: "cloud" }), /local or the agent tier/);
  await service.request({ action: "undo", note: "sepsis.md" });
  assert.equal((await live()).length, 0);
  assert.equal(createHash("sha256").update(await readFile(path.join(home, "sepsis.md"))).digest("hex"), before);
});

test("one sentence keeps or drops piece families and sets the level", async () => {
  const { readStudySentence, keepsFamily, studyFamily } = await import("../shared/study-up-sentence.mjs");
  const only = readStudySentence("Only cards, no videos");
  assert.deepEqual(only, { include: ["cards"], exclude: ["videos"], level: null, again: false });
  assert.ok(keepsFamily(only, studyFamily("question-mcq")) && keepsFamily(only, studyFamily("takeaway")) && keepsFamily(only, studyFamily("card")));
  assert.ok(!keepsFamily(only, studyFamily("highlight")) && !keepsFamily(only, studyFamily("video")));
  assert.deepEqual(readStudySentence("make it fun for a 10 year old, sin pegatinas").exclude, ["stickers"]);
  assert.equal(readStudySentence("make it fun for a 10 year old").level, "kid");
  assert.equal(readStudySentence("estúdialo para el examen").level, "exam");
  assert.equal(readStudySentence("like last time").again, true);
  assert.deepEqual(readStudySentence(""), { include: null, exclude: [], level: null, again: false });
  assert.ok(keepsFamily(readStudySentence("study it up"), "notes"));
});

test("agent pieces land only on words the note holds, in one paragraph", async () => {
  const { pieces, skipped } = agentStudyPieces(note, [
    { kind: "sticky", near: "qSOFA", text: "Three bedside signs." },
    { kind: "highlight", near: "30 mL/kg", color: "rose" },
    { kind: "cover", near: "norepinephrine is first line" },
    { kind: "card", near: "first 3 hours", question: "Fluids by when?", answer: "Within 3 hours." },
    { kind: "link", near: "MAP", url: "https://youtu.be/abc" },
    { kind: "sticker", near: "Screen with qSOFA" },
    { kind: "sticky", near: "invented words", text: "x" },
    { kind: "sticky", near: "fluid", text: "two paragraphs hold it" },
    { kind: "arrow", near: "qSOFA" },
    { kind: "card", near: "qSOFA", question: "no answer" },
  ]);
  assert.deepEqual(pieces.map(piece => piece.type), ["sticky", "highlight", "cover", "card", "video", "sticker"]);
  assert.equal(skipped.length, 4);
  assert.ok(pieces.every(piece => piece.fields.anchor.landmarks[0].block.includes(piece.fields.quote ?? "")));
});

test("study-up runs: the sentence filters both tiers, the vault keeps the recipe, local and agent share one Undo", async () => {
  const home = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-study-up-")));
  scratch.push(home);
  await writeFile(path.join(home, "sepsis.md"), note, "utf8");
  const service = await new GlassService({ root: home, appData: path.join(home, ".app") }).open();
  const live = async () => (await service.request({ action: "list", note: "sepsis.md" })).magnets.filter(magnet => !magnet.deleted);
  const kinds = marks => [...new Set(marks.map(magnet => magnet.fields.card ?? magnet.kind))].sort();
  const first = await service.request({ action: "study-up", note: "sepsis.md", sentence: "only cards, no videos", run: "run-cards1", historyGroup: "run-cards1" });
  assert.deepEqual(first.recipe.include, ["cards"]);
  assert.equal(first.board, undefined, "only cards: no board");
  const agent = await service.request({ action: "study-up", tier: "agent", by: "Test agent", sentence: "only cards, no videos", note: "sepsis.md", run: "run-cards1", historyGroup: "run-cards1",
    pieces: [{ kind: "sticky", near: "qSOFA", text: "x" }, { kind: "card", near: "first 3 hours", question: "Fluids by when?", answer: "Within 3 hours." }, { kind: "link", near: "MAP", url: "https://youtu.be/abc" }] });
  assert.deepEqual(agent.counts, { card: 1 });
  assert.deepEqual(kinds(await live()), ["fold", "prompt"]);
  assert.ok((await live()).some(magnet => magnet.fields.by === "Test agent"));
  await service.request({ action: "undo", note: "sepsis.md" });
  assert.equal((await live()).length, 0, "one Undo removes local and agent pieces of the run");
  const again = await service.request({ action: "study-up", note: "sepsis.md", sentence: "like last time" });
  assert.deepEqual(again.recipe.include, ["cards"]);
  assert.deepEqual(kinds(await live()), ["fold", "prompt"]);
  await assert.rejects(service.request({ action: "study-up", note: "sepsis.md", sentence: "x".repeat(501) }), /one sentence/);
});

test("gaps carry their term, list once, and count as fixed once a card names the same term", async () => {
  const { gapRows, splitDraftFields } = await import("../shared/glass-draft.mjs");
  const gaps = localStudyUp(note).filter(piece => piece.type === "gap");
  assert.ok(gaps.some(piece => piece.fields.gap === "qSOFA"));
  assert.throws(() => splitDraftFields({ gap: " " }), /missing term/);
  const magnets = [{ id: "a", fields: { kind: "sticky", gap: "qSOFA", run: "run-one1", anchor: 1 } }, { id: "b", fields: { kind: "sticky", gap: "qsofa" } },
    { id: "c", fields: { kind: "sticky", gap: "MAP" } }, { id: "d", deleted: true, fields: { kind: "card", gap: "MAP" } }, { id: "e", fields: { kind: "card", gap: "QSOFA" } }];
  assert.deepEqual(gapRows(magnets).map(row => [row.term, row.fixed, row.run]), [["qSOFA", true, "run-one1"], ["MAP", false, null]]);
});

test("a prepared board: the note's key card, a card per section, an arrow to each; a second run adds nothing", async () => {
  const { studyBoard } = await import("../shared/study-up-local.mjs");
  const { boardPlanEdits, canvasEdit } = await import("../shared/canvas-edits.mjs");
  const plan = studyBoard(note, "sepsis.md");
  assert.equal(plan.cards[0].file, "sepsis.md");
  assert.deepEqual(plan.cards.slice(1).map(card => card.text.split("\n")[0]), ["### Recognition", "### Treatment"]);
  assert.equal(plan.edges.length, 2);
  assert.deepEqual(studyBoard("# One\n\nOnly one section here.\n", "one.md"), { cards: [], edges: [] });
  const mine = { nodes: [{ id: "mine", type: "text", text: "x", x: 0, y: 0, width: 100, height: 100 }], edges: [] };
  let canvas = mine;
  for (const edit of boardPlanEdits(canvas, plan)) canvas = canvasEdit(canvas, edit).canvas;
  assert.equal(canvas.nodes.length, 4);
  assert.ok(canvas.nodes.slice(1).every(node => node.y >= 140), "new cards land under the user's card");
  let again = canvas;
  for (const edit of boardPlanEdits(again, plan)) again = canvasEdit(again, edit).canvas;
  assert.deepEqual(again, canvas);
});

test("a bold lead-in label and a class numeral are neither key terms nor gaps", () => {
  const text = "# HF\n\n## Uses\n\n**Chronic HFrEF:** bisoprolol reduces mortality once euvolaemic.\n\n**Rate control**: slows AV nodal conduction in NYHA class III.\n";
  const pieces = localStudyUp(text, { note: "hf.md" });
  const shown = pieces.filter(piece => piece.type === "gap" || piece.type === "highlight").map(piece => piece.fields.gap ?? piece.fields.quote);
  for (const term of ["Chronic HFrEF:", "Chronic HFrEF", "Rate control", "III"]) assert.ok(!shown.includes(term), `${term} in ${shown.join(",")}`);
  assert.ok(shown.includes("AV"), "a real undefined acronym is still a gap");
});

test("whole doses, no formula or colon lead-in as a takeaway, choices listed once", () => {
  const text = `# Acid-base

## Gap

Calculate the anion gap in every acidosis:

$$
\\text{AG} = \\text{Na}^+ - \\text{Cl}^-
$$

The normal anion gap is 8 to 12 mEq/L and creatinine 1,4 mg/dL stays put.

| Drug | Dose | Route |
|---|---|---|
| A1 | 10 mg | IV |
| B2 | 20 mg | PO |
| C3 | 30 mg | IM |
`;
  const pieces = localStudyUp(text, { note: "ab.md" });
  assert.equal(pieces.find(piece => piece.type === "takeaway").fields.question, "The normal anion gap is 8 to 12 mEq/L and creatinine 1,4 mg/dL stays put.");
  const quotes = pieces.filter(piece => piece.type === "highlight").map(piece => piece.fields.quote);
  assert.ok(quotes.includes("1,4 mg/dL") && !quotes.includes("1,4 mg"), quotes.join(","));
  assert.ok(!pieces.some(piece => /\\text|\$\$/.test(JSON.stringify(piece.fields.question ?? piece.fields.quote ?? ""))), "no display math");
  for (const card of pieces.filter(piece => piece.type === "question-mcq")) assert.equal(card.fields.question.split("\n").length, 4, card.fields.question);
});

test("a cloze blanks the whole per-area unit, comma decimal included", () => {
  const text = "# Metformina\n\nCon un eGFR ≥60 mL/min/1,73 m² puede utilizarse a dosis plena, con control anual de función renal.\n";
  const pieces = localStudyUp(text, { note: "m.md", labels: { placeholder: "[…]" } });
  const cloze = pieces.find(piece => piece.type === "question-cloze" || /\[…\]/.test(piece.fields?.question ?? ""));
  assert.ok(cloze, JSON.stringify(pieces.map(piece => piece.type)));
  assert.equal(cloze.fields.answer, "60 mL/min/1,73 m²");
  assert.ok(cloze.fields.question.includes("≥[…] puede"), cloze.fields.question);
  assert.ok(pieces.some(piece => piece.type === "highlight" && piece.fields.quote === "60 mL/min/1,73 m²"));
});

test("self-test: one sentence per cloze, whole ranges and never-do words asked, every paragraph before a second pick, no answer twice", () => {
  const text = [
    "# Metformina",
    "",
    "Con un eGFR ≥60 mL/min puede utilizarse a dosis plena. Entre 30 y 44 mL/min se reduce al 50 %.",
    "",
    "Nunca iniciar metformina con filtrado bajo. Reanudar tras 48 h con función renal estable.",
    "",
    "Revisar a los 60 mL/min de nuevo cada año.",
  ].join("\n");
  const cards = localStudyUp(text, { note: "m.md" }).filter(piece => piece.type === "question-cloze").map(piece => [piece.fields.question, piece.fields.answer]);
  assert.deepEqual(cards, [
    ["Con un eGFR ≥[…] puede utilizarse a dosis plena.", "60 mL/min"],
    ["[…] iniciar metformina con filtrado bajo.", "Nunca"],
    ["Entre […] se reduce al 50 %.", "30 y 44 mL/min"],
    ["Reanudar tras […] con función renal estable.", "48 h"],
  ]);
});

test("self-test: a short label asks for its first sentence, an instruction is no label, a fact inside an asked answer is not asked again", () => {
  const text = [
    "# Beta-blockers",
    "",
    "- Chronic HFrEF: bisoprolol reduces mortality once euvolaemic; never start in shock. Titrate slowly.",
    "- Use the mnemonic PHARAOH for nephritic features: proteinuria, haematuria and oliguria.",
    "- Rate control: esmolol acts within minutes. It wears off fast.",
  ].join("\n");
  const cards = localStudyUp(text, { note: "b.md" }).filter(piece => piece.type.startsWith("question-")).map(piece => [piece.fields.question, piece.fields.answer]);
  assert.deepEqual(cards, [
    ["Chronic HFrEF: bisoprolol reduces mortality once euvolaemic; […] start in shock.", "never"],
    ["Rate control?", "esmolol acts within minutes."],
  ]);
});

test("never-do sticky: the note's prohibitions word for word; a symptom list, a fact with never, a not-routinely is no rule", () => {
  const text = [
    "# Hipertermia",
    "",
    "No dolor torácico, no palpitaciones. Administrar dantroleno de inmediato.",
    "",
    "Nunca esperar a la fiebre para tratar. No suspenderla antes del contraste. El succinilcolina está contraindicado.",
    "La fiebre es tardía: nunca esperes a la fiebre. La compensación nunca normaliza el pH. No suspenderla de forma rutinaria con eGFR alto.",
  ].join("\n");
  const traps = localStudyUp(text, { note: "h.md", labels: { traps: "Nunca hacer" } }).filter(piece => piece.type === "traps");
  assert.equal(traps.length, 1);
  assert.equal(traps[0].fields.text, "Nunca hacer\n- Nunca esperar a la fiebre para tratar.\n- No suspenderla antes del contraste.\n- El succinilcolina está contraindicado.\n- La fiebre es tardía: nunca esperes a la fiebre.");
  assert.equal(traps[0].fields.anchor.landmarks[0].line, 5);
});

test("self-test: a blood pressure blanks whole, a findings list is no trap, a three-word finding is no takeaway", () => {
  const text = [
    "# Exploración",
    "",
    "Consciente y orientada.",
    "",
    "No dolor torácico, no palpitaciones, no fiebre.",
    "",
    "Tensión arterial 152/88 mmHg con frecuencia cardiaca irregular.",
  ].join("\n");
  const pieces = localStudyUp(text, { note: "e.md" });
  const cards = pieces.filter(piece => piece.type.startsWith("question")).map(piece => [piece.fields.question, piece.fields.answer]);
  assert.deepEqual(cards, [["Tensión arterial […] con frecuencia cardiaca irregular.", "152/88 mmHg"]]);
  assert.deepEqual(pieces.filter(piece => piece.type === "takeaway").map(piece => piece.fields.question), ["No dolor torácico, no palpitaciones, no fiebre."]);
});

// Study board plan, better draft cards: "allow no claim that is not in the note".
test("an agent piece that draws on more places quotes each one, and a number the note lacks drops the piece", () => {
  const card = (answer, extra) => ({ kind: "card", near: "first 3 hours", question: "What next?", answer, ...extra });
  const landed = pieces => agentStudyPieces(note, pieces).pieces.map(piece => piece.fields.answer ?? piece.fields.text);
  assert.deepEqual(landed([
    card("Norepinephrine below 65 mmHg.", { from: ["below 65 mmHg after fluids", "| Norepinephrine | alpha-1 |"] }),
    card("Quoted from nowhere.", { from: ["below 65 mmHg after fluids", "dobutamine is second line"] }),
    card("Norepinephrine below 60 mmHg."),
    { kind: "sticky", near: "qSOFA", text: "1. Screen\n2. Give 30 mL/kg" },
    { kind: "sticky", near: "qSOFA", text: "Repeat after 6 hours" },
  ]), ["Norepinephrine below 65 mmHg.", "1. Screen\n2. Give 30 mL/kg"]);
});

test("property: an agent piece lands exactly when every number it shows is in the note", () => {
  const number = fc.tuple(fc.integer({ min: 0, max: 999 }), fc.option(fc.integer({ min: 0, max: 99 }), { nil: null }))
    .map(([whole, part]) => ({ whole, part, value: part === null ? `${whole}` : `${whole}.${part}` }));
  const written = ({ whole, part }, comma) => part === null ? `${whole}` : `${whole}${comma ? "," : "."}${part}`;
  const unit = fc.constantFrom("mg/kg", " mmol/L", " %", " horas", "");
  const place = fc.constantFrom("text", "question", "answer", "gap");
  fc.assert(fc.property(fc.uniqueArray(number, { minLength: 2, maxLength: 6, selector: item => item.value }), fc.integer({ min: 1, max: 5 }), fc.array(fc.nat(5), { minLength: 1, maxLength: 4 }), unit, fc.boolean(), fc.boolean(), place,
    (pool, split, picks, suffix, noteComma, pieceComma, where) => {
      const cut = Math.min(split, pool.length - 1), inNote = pool.slice(0, cut);
      const markdown = `# Pauta\n\nThe anchor sits here. ${inNote.map(item => `Dar ${written(item, noteComma)}${suffix} y revisar.`).join(" ")}\n`;
      const shown = picks.map(index => pool[index % pool.length]);
      const claim = `Dar ${shown.map(item => `${written(item, pieceComma)}${suffix}`).join(" o ")}`;
      const near = "The anchor sits here";
      const piece = where === "text" ? { kind: "sticky", near, text: claim } : where === "gap" ? { kind: "sticky", near, text: "¿Qué es?", gap: claim }
        : { kind: "card", near, question: "¿Cuánto?", answer: "Lo de la nota.", [where]: claim };
      const honest = shown.every(item => pool.indexOf(item) < cut);
      assert.equal(agentStudyPieces(markdown, [piece]).pieces.length, honest ? 1 : 0, `${markdown}\n${claim}`);
    }), { seed: 0x5eed2026, numRuns: 1000, endOnFailure: false });
});

// Same plan: "when AI covers a section, drop the simple local cards for it in the same run"; one Undo clears a run.
test("property: an agent's answer replaces only the run's untouched local drafts in sections it covers, and one Undo clears the run", async () => {
  const drugs = ["Dantrolene", "Esmolol", "Bisoprolol", "Metformin"];
  const answers = { none: [], card: ["card"], sticky: ["sticky"], gap: ["gap"], highlight: ["highlight"], both: ["card", "highlight"] };
  const scenario = fc.record({
    sections: fc.array(fc.constantFrom(...Object.keys(answers)), { minLength: 2, maxLength: 4 }),
    touches: fc.option(fc.array(fc.constantFrom("leave", "leave", "open", "edit", "accept", "remove"), { minLength: 1, maxLength: 12 }), { nil: null }),
  });
  let kept = 0, dropped = 0;
  await fc.assert(fc.asyncProperty(scenario, async ({ sections, touches }) => {
    const home = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-study-up-")));
    scratch.push(home);
    const body = sections.map((_, index) => `## ${drugs[index]}\n\nGive **${drugs[index]}** at ${index + 2} mg/kg within ${index + 11} minutes of the first sign.\n`).join("\n");
    await writeFile(path.join(home, "n.md"), `# Doses\n\n${body}`, "utf8");
    const service = await new GlassService({ root: home, appData: path.join(home, ".app") }).open();
    try {
      const all = async () => (await service.request({ action: "list", note: "n.md" })).magnets;
      const run = { action: "study-up", note: "n.md", run: "run-prop01", historyGroup: "run-prop01" };
      await service.request(run);
      const local = await all(), did = new Map();
      for (const [index, magnet] of local.entries()) {
        const card = magnet.fields.kind === "card";
        let touch = touches?.[index % touches.length] ?? "leave";
        if (!card && (touch === "open" || touch === "edit")) touch = "accept";
        did.set(magnet.id, touch);
        if (touch === "remove") await service.request({ action: "delete", note: "n.md", magnet: magnet.id });
        else if (touch !== "leave") await service.request({ action: "set", note: "n.md", magnet: magnet.id, fields: touch === "open" ? { folded: false } : touch === "edit" ? { question: "Mine now" } : { proposed: false } });
      }
      const pieces = sections.flatMap((answer, index) => answers[answer].map(kind => {
        const near = `${index + 2} mg/kg within`;
        return kind === "card" ? { kind, near, question: "How much?", answer: `${index + 2} mg/kg` } : kind === "highlight" ? { kind, near }
          : { kind: "sticky", near, text: "See the dose.", ...(kind === "gap" ? { gap: "first sign" } : {}) };
      }));
      await service.request({ ...run, tier: "agent", by: "Test agent", pieces });
      const now = new Map((await all()).map(magnet => [magnet.id, magnet]));
      const taught = name => ["card", "sticky", "both"].includes(sections[drugs.indexOf(name)]);
      const marked = name => ["highlight", "both"].includes(sections[drugs.indexOf(name)]);
      const anyMark = drugs.some(marked), everySection = sections.every((_, index) => taught(drugs[index]));
      for (const magnet of local) {
        const touch = did.get(magnet.id), name = magnet.fields.anchor.landmarks[0].headings.at(-1), { kind } = magnet.fields;
        const covered = magnet.fields.text?.startsWith("Outline") ? everySection : kind === "highlight" ? anyMark && (taught(name) || marked(name)) : taught(name);
        const stays = touch === "edit" || touch === "accept" || touch !== "remove" && !covered;
        const there = now.has(magnet.id) && !now.get(magnet.id).deleted;
        assert.equal(there, stays, `${kind} "${magnet.fields.question ?? magnet.fields.quote ?? magnet.fields.text}" in ${name}: ${touch}, ${sections}`);
        if (stays) kept++; else dropped++;
      }
      if (!touches) {
        await service.request({ action: "undo", note: "n.md" });
        assert.equal((await all()).filter(magnet => !magnet.deleted).length, 0, "one Undo clears both tiers and brings no replaced draft back");
      }
    } finally {
      await service.close();
    }
  }), { seed: 0x5eed2026, numRuns: 24, endOnFailure: true });
  assert.ok(kept > 50 && dropped > 50, `both outcomes met: ${kept} kept, ${dropped} dropped`);
});
