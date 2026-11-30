import test from "node:test";
import assert from "node:assert/strict";
import { createTranslator } from "../shared/i18n.mjs";

test("GS-27: a flashcard shows highlighted words without their == marks", async () => {
  const { plainHighlights } = await import("../src/flashcards.ts");
  assert.equal(typeof plainHighlights, "function");
  assert.equal(plainHighlights("Noble gas one: […]. Noble gas two: ==neon==."), "Noble gas one: […]. Noble gas two: neon.");
  assert.equal(plainHighlights("==helium== and ==argon gas=="), "helium and argon gas");
  // Not a highlight: comparisons and empty or spaced marks stay as written.
  assert.equal(plainHighlights("if a == b then c == d"), "if a == b then c == d");
  assert.equal(plainHighlights("==== rule"), "==== rule");
});

test("GS-25: the rail due count agrees with its number in every language", () => {
  const due = (language, count) => createTranslator(language)("due", { count });
  assert.equal(due("es", 1), "vence");
  assert.equal(due("es", 5), "vencen");
  assert.equal(due("ca", 1), "venç");
  assert.equal(due("ca", 5), "vencen");
  assert.equal(due("ro", 1), "scadent");
  assert.equal(due("ro", 5), "scadente");
  assert.equal(due("en", 1), "due");
  assert.equal(due("en", 5), "due");
  assert.equal(due("zh", 5), "到期");
});
