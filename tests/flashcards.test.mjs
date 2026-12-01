import test from "node:test";
import assert from "node:assert/strict";
import { sourceDraft, suggestCards } from "../src/flashcards.ts";

const start = "2026-02-20T10:30:00.000Z";
const anchor = (quote, block = `The answer is ${quote}.`) => ({ quote, block, headings: ["Facts"], line: 3, hash: `hash-${quote}` });
const card = (id, quote = id) => ({ id, type: "card", front: "Question", back: quote, anchor: anchor(quote), document: "facts.md", at: start });

const fallback = () => "What was highlighted?";

test("card prompts mask all answer occurrences and fall back for an isolated quote", () => {
  const target = anchor("helium", "helium is lighter than air. helium is inert.");
  assert.deepEqual(sourceDraft(target, "[…]", fallback()), { anchor: target, front: "[…] is lighter than air. […] is inert.", back: "helium" });
  assert.equal(sourceDraft(anchor("helium", "==helium=="), "[…]", fallback()).front, "What was highlighted?");
});

test("suggestions keep source order, skip duplicate anchors, include notes and stop at ten cards", () => {
  const existing = Array.from({ length: 7 }, (_, i) => card(`existing-${i}`));
  const note = { type: "note", body: "Additional detail", anchor: anchor("other") };
  const highlights = [anchor("existing-0"), anchor("first"), anchor("first"), anchor("second")];
  const suggestions = suggestCards(existing, highlights, [note, { ...note, anchor: anchor("extra") }], "[…]", fallback);
  assert.deepEqual(suggestions.map(({ back }) => back), ["first", "second", "Additional detail"]);
  assert.equal(suggestions[2].front, "other");
});
