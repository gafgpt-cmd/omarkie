import assert from "node:assert/strict";
import test from "node:test";
import { parseInlineCards } from "../shared/inline-cards.mjs";
import { generateQuestions, mimicExam, parsePastExam } from "../shared/question-gen.mjs";
import { noteMasteryMap, retentionStats, selectMasteryNote } from "../shared/mastery-map.mjs";

const NOTE = `---
title: Regional anesthesia
---

# Brachial plexus

## Interscalene block

Q: Which nerve is blocked in almost 100% of interscalene blocks?
A: Ipsilateral phrenic nerve (C3-C5).

Ultrasound target :: Superior and middle trunks between anterior and middle scalene.
LAST antidote ::: Intralipid 20% 1.5 mL/kg bolus

\`\`\`cpp
std::vector<int> ignore_code;
// Q: not a card
// A: ignored
\`\`\`

## Local anesthetics

> [!warning] Never exceed ==3 mg/kg== of bupivacaine without epinephrine.

Ropivacaine: Lower cardiotoxicity than bupivacaine at equipotent doses.

| Drug | Max dose | Onset |
|---|---|---|
| Lidocaine | 4.5 mg/kg | Fast |
| Bupivacaine | 2.5 mg/kg | Slow |
| Ropivacaine | 3 mg/kg | Medium |
| Mepivacaine | 5 mg/kg | Fast |
`;

test("D2: parseInlineCards handles Q:/A:, ::, and bidirectional ::: while ignoring frontmatter and fenced code", () => {
  const cards = parseInlineCards(NOTE);
  assert.equal(cards.length, 4);
  assert.deepEqual(cards.map(c => [c.kind, c.front, c.back]), [
    ["qa", "Which nerve is blocked in almost 100% of interscalene blocks?", "Ipsilateral phrenic nerve (C3-C5)."],
    ["single", "Ultrasound target", "Superior and middle trunks between anterior and middle scalene."],
    ["single", "LAST antidote", "Intralipid 20% 1.5 mL/kg bolus"],
    ["reverse", "Intralipid 20% 1.5 mL/kg bolus", "LAST antidote"],
  ]);
  assert.deepEqual(cards[0].anchor.headings, ["Brachial plexus", "Interscalene block"]);
  assert.ok(cards[0].anchor.line > 5);

  const clinical = [
    "P: 72 bpm",
    "R: 16 rpm",
    "",
    "Q: Does Q pair with R?",
    "R: No",
    "",
    "P: Does P pair with A?",
    "A: No",
    "",
    "Q: Valid question?",
    "A: Valid answer.",
  ].join("\n");
  assert.deepEqual(parseInlineCards(clinical).map(c => [c.front, c.back]), [
    ["Valid question?", "Valid answer."],
  ]);
});

test("D3: generateQuestions produces deterministic MCQ, cloze, and short questions from note facts without inventing distractors", () => {
  const qs = generateQuestions(NOTE, { limit: 12 });
  const kinds = new Set(qs.map(q => q.kind));
  assert.ok(kinds.has("mcq"), "generates MCQ from comparison table");
  assert.ok(kinds.has("cloze"), "generates cloze from highlight/dose");
  assert.ok(kinds.has("short"), "generates short answer from definition");

  const expectedByPrompt = new Map([
    ["Lidocaine — Max dose?", { answer: "4.5 mg/kg", column: ["4.5 mg/kg", "2.5 mg/kg", "3 mg/kg", "5 mg/kg"] }],
    ["Bupivacaine — Max dose?", { answer: "2.5 mg/kg", column: ["4.5 mg/kg", "2.5 mg/kg", "3 mg/kg", "5 mg/kg"] }],
    ["Ropivacaine — Max dose?", { answer: "3 mg/kg", column: ["4.5 mg/kg", "2.5 mg/kg", "3 mg/kg", "5 mg/kg"] }],
    ["Mepivacaine — Max dose?", { answer: "5 mg/kg", column: ["4.5 mg/kg", "2.5 mg/kg", "3 mg/kg", "5 mg/kg"] }],
    ["Lidocaine — Onset?", { answer: "Fast", column: ["Fast", "Slow", "Medium"] }],
    ["Bupivacaine — Onset?", { answer: "Slow", column: ["Fast", "Slow", "Medium"] }],
    ["Ropivacaine — Onset?", { answer: "Medium", column: ["Fast", "Slow", "Medium"] }],
    ["Mepivacaine — Onset?", { answer: "Fast", column: ["Fast", "Slow", "Medium"] }],
  ]);
  const mcqs = qs.filter(q => q.kind === "mcq");
  assert.ok(mcqs.length >= 4);
  for (const mcq of mcqs) {
    const prompt = mcq.front.split("\n")[0];
    const oracle = expectedByPrompt.get(prompt);
    assert.ok(oracle, `unexpected MCQ prompt: ${prompt}`);
    assert.equal(mcq.choices[mcq.answerIndex], oracle.answer, `${prompt} must map to ${oracle.answer}`);
    assert.ok(mcq.choices.every(c => oracle.column.includes(c)), `${prompt} choices must come from its table column`);
    assert.equal(mcq.back, `${["A", "B", "C", "D"][mcq.answerIndex]}) ${oracle.answer}`);
  }
  assert.ok(mcqs.some(q => q.front.startsWith("Lidocaine — Max dose?")));
});

test("D2/D3: dense heading stacks with skipped levels and nested code fences", () => {
  const md = [
    "## Induction",
    "",
    "Propofol :: GABA-A agonist",
    "",
    "#### Deep detail",
    "",
    "==**Propofol** 2 mg/kg== is standard for adult induction.",
    "",
    "Concentration of ==ion== rises during infusion.",
    "",
    "````markdown",
    "```",
    "Fake :: card inside nested fence",
    "````js",
    "Q: Still inside fence?",
    "A: Should be ignored.",
    "==Still fenced== must not become a cloze.",
    "````",
    "",
    "Ketamine :: NMDA antagonist",
  ].join("\n");

  const inline = parseInlineCards(md);
  assert.deepEqual(inline.map(c => [c.front, c.back, c.anchor.headings]), [
    ["Propofol", "GABA-A agonist", ["Induction"]],
    ["Ketamine", "NMDA antagonist", ["Induction", "Deep detail"]],
  ]);
  for (const card of inline) {
    const roundTripped = JSON.parse(JSON.stringify(card.anchor.headings));
    assert.ok(roundTripped.every(h => typeof h === "string" && h.length > 0));
  }

  const generated = generateQuestions(md, { limit: 10 });
  const clozes = generated.filter(q => q.kind === "cloze");
  assert.deepEqual(clozes.map(c => [c.front, c.back, c.anchor.headings]), [
    ["[…] is standard for adult induction.", "Propofol 2 mg/kg", ["Induction", "Deep detail"]],
    ["Concentration of […] rises during infusion.", "ion", ["Induction", "Deep detail"]],
  ]);
  for (const q of generated) {
    const roundTripped = JSON.parse(JSON.stringify(q.anchor.headings));
    assert.ok(roundTripped.every(h => typeof h === "string" && h.length > 0));
  }

  const pctNote = [
    "Intralipid 20% bolus reverses LAST.",
    "",
    "Sevoflurane MAC is 2%.",
    "",
    "Target SpO2 is 95%",
    "",
    "Malformed token 20%abc gives the generator nothing to blank.",
  ].join("\n");
  const pctClozes = generateQuestions(pctNote, { limit: 10 }).filter(q => q.kind === "cloze");
  assert.deepEqual(pctClozes.map(c => [c.front, c.back]), [
    ["Intralipid […] bolus reverses LAST.", "20%"],
    ["Sevoflurane MAC is […].", "2%"],
    ["Target SpO2 is […]", "95%"],
  ]);
});

test("Plain writing gets one recall question per section, answered in the note's own words", () => {
  const ask = heading => `Key point of ${heading}?`;
  const md = [
    "# Cells", "", "Cells are the smallest living units.", "They divide to make new cells.", "",
    "## Parts", "", "- Membrane keeps things in", "- Nucleus stores instructions", "",
    "## Marked", "", "The ==ribosome== builds proteins from amino acids.", "",
    "## Written", "", "Q: What divides?", "A: Cells.", "", "Membrane :: the outer skin", "",
    "## Table", "", "| Part | Job |", "|---|---|", "| Wall | Support |", "| Pore | Exchange |", "",
    "## Picture", "", "![cell](cell.png)", "",
  ].join("\n");
  const asked = generateQuestions(md, { limit: 20, ask });
  assert.deepEqual(asked.map(q => [q.kind, q.front, q.back]), [
    ["cloze", "The […] builds proteins from amino acids.", "ribosome"],
    ["short", "Wall — Job?", "Support"],
    ["short", "Pore — Job?", "Exchange"],
    ["short", "Key point of Cells?", "Cells are the smallest living units. They divide to make new cells."],
    ["short", "Key point of Parts?", "Membrane keeps things in\nNucleus stores instructions"],
  ]);
  assert.equal(asked[3].anchor.line, 3);
  assert.equal(generateQuestions(md, { limit: 20 }).length, 1, "recall questions are opt-in");
  assert.deepEqual(generateQuestions("Las células son las unidades vivas más pequeñas.", { ask }).map(q => [q.front, q.back]),
    [["Las células son las […]", "unidades vivas más pequeñas."]]);
  assert.deepEqual(generateQuestions("细胞是最小的生命单位它们会分裂。", { ask }).map(q => [q.front, q.back]), [["细胞是最小的生命[…]", "单位它们会分裂。"]]);
  assert.deepEqual(generateQuestions("# Blank\n", { ask }), []);
  const exam = mimicExam("# Cells\n\nCells are the smallest living units.\n", "1. Explain cells.\n\n2. Explain division.", { ask });
  assert.deepEqual(exam.questions.map(q => q.front), ["Key point of Cells?"]);
});

test("D3: parsePastExam ranks keywords by frequency and mimicExam honors mcqRatio", () => {
  const filler = [
    "alpha", "bravo", "charlie", "delta", "echo", "foxtrot", "golf", "hotel",
    "india", "juliet", "kilo", "lima", "mike", "november", "oscar", "papa",
    "quebec", "romeo", "sierra", "tango", "uniform", "victor",
  ].join(" ");
  const pastMcq = [
    `1. ${filler} ropivacaine sugammadex`,
    "A) Option one",
    "B) Option two",
    "",
    "2. Which reversal agent is sugammadex and which anesthetic is ropivacaine?",
    "A) Ropivacaine",
    "B) Sugammadex",
    "",
    "3. Repeat sugammadex and ropivacaine dosing.",
    "A) 2 mg/kg",
    "B) 4 mg/kg",
  ].join("\n");
  const profile = parsePastExam(pastMcq);
  assert.equal(profile.mcqRatio, 1);
  assert.deepEqual(profile.keywords.slice(0, 2), ["ropivacaine", "sugammadex"]);

  const noteWithHighScoringCloze = `${NOTE}\n==Sugammadex== reverses ropivacaine and sugammadex toxicity rapidly.\n`;
  const allMcq = mimicExam(noteWithHighScoringCloze, pastMcq, { limit: 4 });
  assert.equal(allMcq.questions.length, 4);
  assert.ok(allMcq.questions.every(q => q.kind === "mcq"), "100% MCQ exam must not let cloze displace MCQs");

  const pastShort = [
    "1. Explain lidocaine max dose and onset.",
    "2. Explain ropivacaine cardiotoxicity versus bupivacaine.",
  ].join("\n\n");
  const noMcq = mimicExam(NOTE, pastShort, { limit: 2 });
  assert.equal(noMcq.profile.mcqRatio, 0);
  assert.ok(noMcq.questions.every(q => q.kind !== "mcq"), "0% MCQ exam must prefer non-MCQ questions");

  const pastMixed = [
    "1. Which drug has 3 mg/kg max dose?\nA) Lidocaine\nB) Ropivacaine",
    "2. Explain ropivacaine cardiotoxicity.",
  ].join("\n\n");
  const mixed = mimicExam(NOTE, pastMixed, { limit: 4 });
  assert.equal(mixed.profile.mcqRatio, 0.5);
  assert.equal(mixed.questions.filter(q => q.kind === "mcq").length, 2);
  assert.equal(mixed.questions.filter(q => q.kind !== "mcq").length, 2);

  const defaultCount = mimicExam(NOTE, pastMixed);
  assert.equal(defaultCount.questions.length, 2);

  const clinicalShort = [
    "1. Describe treatment of Hepatitis B. Include first-line antivirals.",
    "2. Outline management of Grade A. esophagitis.",
  ].join("\n\n");
  const clinicalProfile = parsePastExam(clinicalShort);
  assert.equal(clinicalProfile.count, 2);
  assert.equal(clinicalProfile.mcqRatio, 0);
});

test("D3: mimicExam matches past-exam MCQ ratio and prioritizes topic keywords", () => {
  const past = `1. Which local anesthetic has a 3 mg/kg max dose?
A) Lidocaine
B) Bupivacaine
C) Ropivacaine
D) Mepivacaine

2. What is the onset of bupivacaine?
A) Fast
B) Slow
C) Medium
D) Immediate`;
  const profile = parsePastExam(past);
  assert.equal(profile.count, 2);
  assert.equal(profile.mcqRatio, 1);
  const { questions } = mimicExam(NOTE, past, { limit: 4 });
  assert.ok(questions.length >= 2);
  assert.equal(questions[0].kind, "mcq");
});

test("D4: retentionStats computes 7/30/90d retention and streak while ignoring previews", () => {
  const now = Date.parse("2026-12-01T12:00:00Z");
  const day = 86_400_000;
  const reviews = [
    { rating: "good", at: new Date(now - 1000).toISOString() },
    { rating: "again", at: new Date(now - 2 * day).toISOString() },
    { rating: "easy", at: new Date(now - 1 * day).toISOString() },
    { rating: "good", at: new Date(now - 20 * day).toISOString() },
    { rating: "again", at: new Date(now - 60 * day).toISOString() },
    { rating: "again", at: new Date(now - 1000).toISOString(), preview: true },
  ];
  const stats = retentionStats(reviews, now);
  assert.deepEqual(stats.windows.map(w => [w.days, w.passed, w.total, w.rate]), [
    [7, 2, 3, 67],
    [30, 3, 4, 75],
    [90, 3, 5, 60],
  ]);
  assert.equal(stats.streakDays, 3);
});

test("D4: noteMasteryMap classifies sections by FSRS stability and lapses", () => {
  const now = Date.now();
  const sections = [
    { key: "h1", text: "Interscalene block", level: 2 },
    { key: "h2", text: "Local anesthetics", level: 2 },
    { key: "h3", text: "Complications", level: 2 },
    { key: "h4", text: "Anatomy", level: 2 },
  ];
  const cards = [
    { id: "c1", note: "block.md", front: "Interscalene block phrenic risk", due: now + 1e7, reps: 4, lapses: 0, stability: 22 },
    { id: "c2", note: "block.md", front: "Local anesthetics dose", due: now + 1e6, reps: 2, lapses: 0, stability: 7 },
    { id: "c3", note: "block.md", front: "Complications of LAST", due: now - 1000, reps: 3, lapses: 2, stability: 1.5 },
  ];
  const map = noteMasteryMap(sections, cards, now);
  assert.deepEqual(map.sections.map(s => [s.key, s.state]), [
    ["h1", "solid"],
    ["h2", "shaky"],
    ["h3", "weak"],
    ["h4", "unseen"],
  ]);
  assert.deepEqual(map.summary, { solid: 1, shaky: 1, weak: 1, unseen: 1 });

  const evenMap = noteMasteryMap(
    [{ key: "h2", text: "Local anesthetics", level: 2 }],
    [
      { id: "e1", note: "block.md", front: "Local anesthetics low", due: now + 1e6, reps: 1, lapses: 0, stability: 1 },
      { id: "e2", note: "block.md", front: "Local anesthetics high", due: now + 1e7, reps: 4, lapses: 0, stability: 20 },
    ],
    now,
  );
  assert.equal(evenMap.sections[0].stability, 10.5);
  assert.equal(evenMap.sections[0].state, "shaky");

  const recoveredMap = noteMasteryMap(
    [
      { key: "rec-solid", text: "Airway", level: 2 },
      { key: "rec-shaky", text: "Hemodynamics", level: 2 },
      { key: "recent-again", text: "Ventilation", level: 2 },
    ],
    [
      { id: "r1", note: "n.md", front: "Airway rescue", due: now + 1e8, reps: 6, lapses: 2, stability: 30, lastRating: "good" },
      { id: "r2", note: "n.md", front: "Hemodynamics target", due: now + 1e7, reps: 4, lapses: 1, stability: 8, lastRating: "good" },
      { id: "r3", note: "n.md", front: "Ventilation PEEP", due: now + 1e7, reps: 5, lapses: 1, stability: 18, lastRating: "again" },
    ],
    now,
  );
  assert.deepEqual(recoveredMap.sections.map(s => [s.key, s.state]), [
    ["rec-solid", "solid"],
    ["rec-shaky", "shaky"],
    ["recent-again", "weak"],
  ]);

  const matchingMap = noteMasteryMap(
    [
      { key: "opening", text: "Overview", level: 1 },
      { key: "zh1", text: "诱导", level: 2 },
      { key: "zh2", text: "拮抗", level: 2 },
      { key: "iv", text: "IV", level: 2 },
      { key: "ph", text: "pH", level: 2 },
      { key: "o2", text: "O2", level: 2 },
      { key: "age", text: "Age", level: 2 },
      { key: "last", text: "Management of LAST", level: 2 },
      { key: "es", text: "Manejo de vía aérea", level: 2 },
      { key: "ca", text: "Tractament en urgències", level: 2 },
      { key: "ro", text: "Doze în pediatrie", level: 2 },
    ],
    [
      { id: "m1", note: "n.md", front: "丙泊酚诱导剂量", due: now + 1e7, reps: 4, lapses: 0, stability: 20, lastRating: "good" },
      { id: "m2", note: "n.md", front: "纳洛酮拮抗阿片", due: now + 1e6, reps: 2, lapses: 0, stability: 6, lastRating: "good" },
      { id: "m3", note: "n.md", front: "IV propofol bolus", due: now + 1e7, reps: 3, lapses: 0, stability: 16, lastRating: "good" },
      { id: "m4", note: "n.md", front: "Arterial pH normal", due: now + 1e6, reps: 2, lapses: 0, stability: 5, lastRating: "good" },
      { id: "m4b", note: "n.md", front: "Supplemental O2 flow", due: now + 1e7, reps: 3, lapses: 0, stability: 15, lastRating: "good" },
      { id: "m5", note: "n.md", front: "Dosage of lidocaine in pharmacology", back: "Give liver support de en", due: now - 1000, reps: 2, lapses: 1, stability: 1, lastRating: "again" },
    ],
    now,
  );
  assert.deepEqual(matchingMap.sections.map(s => [s.key, s.cards, s.state]), [
    ["opening", 0, "unseen"],
    ["zh1", 1, "solid"],
    ["zh2", 1, "shaky"],
    ["iv", 1, "solid"],
    ["ph", 1, "shaky"],
    ["o2", 1, "solid"],
    ["age", 0, "unseen"],
    ["last", 0, "unseen"],
    ["es", 0, "unseen"],
    ["ca", 0, "unseen"],
    ["ro", 0, "unseen"],
  ]);

  const byNote = new Map([
    ["a-empty.md", []],
    ["b-real.md", [{ key: "h1", text: "Induction", level: 2 }]],
    ["c-other.md", [{ key: "h2", text: "Reversal", level: 2 }]],
  ]);
  assert.equal(selectMasteryNote(byNote, "c-other.md"), "c-other.md");
  assert.equal(selectMasteryNote(byNote, "a-empty.md"), "b-real.md");
  assert.equal(selectMasteryNote(byNote, null), "b-real.md");
  assert.equal(selectMasteryNote(new Map([["a-empty.md", []]]), "a-empty.md"), null);
});
