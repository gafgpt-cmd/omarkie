import assert from "node:assert/strict";
import { test } from "node:test";
import { factsOf, foldEdition } from "../shared/fold-edition.mjs";

const never = (before, after) => factsOf(before, after).filter(fact => fact.class === "negation");

test("a new never-do written with a typographic apostrophe names its own clause", () => {
  const before = "Give fluids early; give diuretics later.";
  for (const apostrophe of ["'", "’"]) {
    const after = `Give fluids early; don${apostrophe}t give diuretics later.`;
    assert.deepEqual(never(before, after), [{ class: "negation", change: "added", old: null, new: `don${apostrophe}t give diuretics later.` }], apostrophe);
    assert.deepEqual(never(after, before), [{ class: "negation", change: "removed", old: `don${apostrophe}t give diuretics later.`, new: null }], apostrophe);
  }
});

test("a never-do that repeats an earlier trigger word names the clause that changed", () => {
  for (const [before, after, clause] of [
    ["Never give A; do not give B; give C.", "Never give A; do not give B; do not give C.", "do not give C."],
    ["No dar A; no dar B; dar C.", "No dar A; no dar B; no dar C.", "no dar C."],
  ]) {
    assert.deepEqual(never(before, after), [{ class: "negation", change: "added", old: null, new: clause }], after);
    assert.deepEqual(never(after, before), [{ class: "negation", change: "removed", old: clause, new: null }], after);
  }
  assert.deepEqual(never("Never give A; do not give B; do not give C.", "Never give A; give B; do not give C."),
    [{ class: "negation", change: "removed", old: "do not give B;", new: null }]);
});

test("an edition shows the new never-do of an edited line, not the clause before it", () => {
  const old = "# Fluids\n\nGive fluids early; give diuretics later. Check the weight every morning before breakfast.\n";
  const next = old.replace("give diuretics later", "don’t give diuretics later");
  const [change] = foldEdition(old, next).changes;
  assert.deepEqual(change.facts.filter(fact => fact.class === "negation").map(fact => fact.new), ["don’t give diuretics later."]);
});
