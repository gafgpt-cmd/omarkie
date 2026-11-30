import assert from "node:assert/strict";
import { test } from "node:test";
import { parse } from "yaml";
import { makeReady, setProperties, validateOKF } from "../shared/frontmatter.mjs";

// The YAML between the two fences, read by the YAML library itself.
function block(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(text);
  assert.ok(match, `frontmatter fences survive in ${JSON.stringify(text)}`);
  return { values: parse(match[1]), body: match[2] };
}

test("a property left empty takes a value and the frontmatter stays a YAML map", () => {
  const filled = setProperties("---\ntags:\n---\nbody", { tags: ["one", "two"] });
  assert.deepEqual(block(filled), { values: { tags: ["one", "two"] }, body: "body" });
  const between = setProperties("---\ntype:\ntitle: Kept\n---\nbody", { type: "Reference" });
  assert.deepEqual(block(between), { values: { type: "Reference", title: "Kept" }, body: "body" });
  const last = setProperties("---\ntitle: Kept\ntags:\n---\nbody", { tags: [] });
  assert.deepEqual(block(last), { values: { title: "Kept", tags: [] }, body: "body" });
});

test("line endings, trailing spaces and a comment after the empty property survive", () => {
  const windows = setProperties("---\r\ntype:\r\ntitle: Kept\r\n---\r\nbody", { type: "Reference" });
  assert.deepEqual(block(windows), { values: { type: "Reference", title: "Kept" }, body: "body" });
  assert.equal(windows.includes("\n") && !/[^\r]\n/.test(windows), true, "every line still ends in CRLF");
  const spaced = setProperties("---\ntags: \n---\nbody", { tags: ["one"] });
  assert.deepEqual(block(spaced).values, { tags: ["one"] });
  const commented = setProperties("---\ntags: # fill me\ntitle: Kept\n---\nbody", { tags: ["one"] });
  assert.deepEqual(block(commented).values, { tags: ["one"], title: "Kept" });
  assert.match(commented, /# fill me/, "the comment is kept");
});

test("an empty value in a flow map or behind a tag is filled the same way", () => {
  assert.deepEqual(block(setProperties("---\n{type:, title: Kept}\n---\nbody", { type: "Reference" })).values, { type: "Reference", title: "Kept" });
  assert.deepEqual(block(setProperties("---\ntype: !!str\ntitle: Kept\n---\nbody", { type: "Reference" })).values, { type: "Reference", title: "Kept" });
});

test("a note whose type was left empty is made ready, not broken", () => {
  const ready = makeReady("---\ntype:\n---\nBody", "note.md");
  assert.deepEqual(validateOKF(ready), []);
  assert.deepEqual(block(ready), { values: { type: "Reference", title: "note", tags: [] }, body: "Body" });
  assert.equal(makeReady(ready, "note.md"), ready);
});
