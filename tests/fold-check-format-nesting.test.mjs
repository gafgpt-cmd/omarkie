import assert from "node:assert/strict";
import { test } from "node:test";
import { checkFormat, checkLine } from "../shared/fold-check.mjs";

const nested = depth => `${"<b".repeat(depth)}${">".repeat(depth)}`;

test("markup nested to any depth never survives sanitizing", () => {
  for (const depth of [1, 5, 9, 10, 11, 12, 25, 400]) {
    for (const input of [
      `ok ${nested(depth)} end`,
      `see <img src=x onerror=alert(1) ${nested(depth)}>`,
      `${nested(depth)}<img src=x onerror=alert(1)`,
      `${"[".repeat(depth)}x${"](http://a.test)".repeat(depth)}`,
    ]) {
      const result = checkFormat(input);
      assert.equal(result.ok, false, input.slice(0, 60));
      assert.equal(checkFormat(result.sanitized).ok, true, `depth ${depth}: ${JSON.stringify(result.sanitized.slice(0, 80))}`);
      assert.doesNotMatch(result.sanitized, /<[a-z]|onerror|:\/\//i, `depth ${depth}`);
    }
  }
});

test("shallow nesting still keeps the words around the markup", () => {
  for (const depth of [1, 5, 10]) assert.equal(checkFormat(`ok ${nested(depth)} end`).sanitized, "ok end", `depth ${depth}`);
});

test("a model line whose markup cannot be stripped falls back to the author's words", () => {
  const unit = "Give furosemide 40 mg IV.";
  const result = checkLine({ by: "model", text: `Give ${nested(30)} furosemide`, evidence: [{ elementId: "p", quote: unit, sentence: 0, start: 0, end: unit.length }] }, unit, { brief: unit });
  assert.equal(result.fallback, "brief");
  assert.deepEqual(result.resolved, { by: "author", text: unit });
});
