import assert from "node:assert/strict";
import test from "node:test";
import { parseInlineCards } from "../shared/inline-cards.mjs";
import { generateQuestions, mimicExam, parsePastExam } from "../shared/question-gen.mjs";
import { noteMasteryMap, retentionStats } from "../shared/mastery-map.mjs";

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
});

test("D3: generateQuestions produces deterministic MCQ, cloze, and short questions from note facts without inventing distractors", () => {
  const qs = generateQuestions(NOTE, { limit: 8 });
  const kinds = new Set(qs.map(q => q.kind));
  assert.ok(kinds.has("mcq"), "generates MCQ from comparison table");
  assert.ok(kinds.has("cloze"), "generates cloze from highlight/dose");
  assert.ok(kinds.has("short"), "generates short answer from definition");
  const mcq = qs.find(q => q.kind === "mcq");
  assert.equal(mcq.choices.length, 4);
  assert.ok(mcq.choices.every(c => ["4.5 mg/kg", "2.5 mg/kg", "3 mg/kg", "5 mg/kg", "Fast", "Slow", "Medium"].includes(c)));
  assert.ok(mcq.back.includes(mcq.choices[mcq.answerIndex]));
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
});
