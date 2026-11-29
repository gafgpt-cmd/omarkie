import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { conceptDefinitions, conceptMatcher, conceptMentions } from "../shared/concepts.mjs";
import { GlassIndex } from "../electron/glass-index.mjs";
import { markdownElements } from "../shared/element-model.mjs";

const note = "---\ntype: concept\nterm: Kerma\naliases: [Energy transfer]\n---\n# Kerma\n\nEnergy transferred per unit mass.\n";

test("concept notes and definition elements retain their source location", () => {
  const definitions = conceptDefinitions(note, "physics/Kerma.md");
  assert.deepEqual(definitions.map(({ term, line, definition }) => ({ term, line, definition })), [
    { term: "Kerma", line: 8, definition: "Energy transferred per unit mass." },
    { term: "Energy transfer", line: 8, definition: "Energy transferred per unit mass." },
  ]);
  assert.equal(definitions[0].element, definitions[1].element);
  assert.equal(markdownElements(note).find(element => element.id === definitions[0].element)?.markdown, "Energy transferred per unit mass.");
  assert.equal(conceptDefinitions(note.replace("term: Kerma\n", ""), "wrong.md")[0].term, "Kerma");
  assert.deepEqual(conceptDefinitions("```md\n**False**: not a definition\n```\n\n**True**: A real definition.\n", "elements.md").map(row => [row.term, row.definition, row.line]), [["True", "A real definition.", 5]]);
  assert.deepEqual(conceptDefinitions("---\ntype: [broken\n---\nDefinition", "bad.md"), []);
});

test("hover matches whole terms, longest phrases, aliases and literal punctuation", () => {
  const match = conceptMatcher(["Kerma", "Kerma rate", "C++", "acción", "A (B)"]);
  assert.equal(match("KERMA rate", 2), "KERMA rate");
  assert.equal(match("prekerma", 4), null);
  assert.equal(match("kerma_total", 2), null);
  assert.equal(match("an acción today", 5), "acción");
  assert.equal(match("Use C++ today", 5), "C++");
  assert.equal(match("A (B) matters", 2), "A (B)");
  assert.equal(match("Kerma", 0), "Kerma");
  assert.equal(conceptMatcher([])("Kerma", 0), null);
});

test("unspaced scripts match inside running text while spaced terms keep word boundaries", () => {
  const match = conceptMatcher(["动能", "Kerma"]);
  assert.equal(match("动能是物体的能量", 1), "动能");
  assert.equal(match("物体的动能", 4), "动能");
  assert.equal(match("prekerma", 4), null);
  assert.deepEqual(conceptMentions("# N\n\n动能是物体的能量。\n", ["动能"]).map(row => row.line), [3]);
});

test("backlinks ignore metadata and fenced code, deduplicate nested elements", () => {
  const text = "---\ntitle: Kerma\n---\n# Notes\n\nKerma in prose.\n\n```\nKerma in code\n```\n\n- Kerma in a list.\n";
  assert.deepEqual(conceptMentions(text, ["Kerma"]).map(row => row.line), [6, 12]);
});

test("Glass index resolves aliases, all backlink notes, edits and deletion without altering files", async () => {
  const home = await mkdtemp(path.join(tmpdir(), "omarkie-concepts-index-"));
  const index = await new GlassIndex({ file: path.join(home, "index.db") }).open();
  try {
    await index.request("files", { files: [
      { path: "Kerma.md", kind: "note", text: note },
      { path: "review.md", kind: "note", text: "# Review\n\nKERMA matters.\n\nEnergy transfer matters too.\n" },
      { path: "wrong.md", kind: "note", text: "prekerma is not Kerma_total.\n\n```\nKerma\n```\n" },
    ] });
    assert.deepEqual((await index.request("concepts")).terms, ["Energy transfer", "Kerma"]);
    const card = await index.request("concepts", { term: "kerma" });
    assert.equal(card.definitions[0].definition, "Energy transferred per unit mass.");
    assert.deepEqual(card.backlinks.map(row => [row.path, row.line]), [["review.md", 3], ["review.md", 5]]);
    assert.deepEqual((await index.request("concepts", { term: "ENERGY TRANSFER" })).backlinks, card.backlinks);
    await index.request("files", { files: [{ path: "Kerma.md", kind: "note", text: note.replace("Energy transferred per unit mass.", "A revised definition.") }] });
    assert.equal((await index.request("concepts", { term: "Kerma" })).definitions[0].definition, "A revised definition.");
    await index.request("remove", { paths: ["Kerma.md"] });
    assert.deepEqual((await index.request("concepts")).terms, []);
    assert.deepEqual(await index.request("concepts", { term: "Kerma" }), { definitions: [], backlinks: [] });
  } finally { await index.close(); }
});

test("Glass index finds Chinese concept backlinks in running text", async () => {
  const home = await mkdtemp(path.join(tmpdir(), "omarkie-concepts-zh-"));
  const index = await new GlassIndex({ file: path.join(home, "index.db") }).open();
  try {
    await index.request("files", { files: [
      { path: "动能.md", kind: "note", text: "---\ntype: concept\nterm: 动能\n---\n# 动能\n\n物体由于运动而具有的能量。\n" },
      { path: "笔记.md", kind: "note", text: "# 笔记\n\n动能是物体的能量。\n" },
    ] });
    const card = await index.request("concepts", { term: "动能" });
    assert.deepEqual(card.backlinks.map(row => [row.path, row.line]), [["笔记.md", 3]]);
  } finally { await index.close(); }
});

test("ordinary notes avoid element parsing on the indexing fast path", () => {
  const text = "---\ntype: reference\n---\n# Course\n\n" + "An ordinary paragraph for the course.\n\n".repeat(100);
  const start = performance.now();
  for (let at = 0; at < 200; at++) assert.deepEqual(conceptDefinitions(text, `note-${at}.md`), []);
  const elapsed = performance.now() - start;
  assert.ok(elapsed < 1000, `200 ordinary notes took ${elapsed}ms`);
  console.log(`concept fast path: 200 notes ${elapsed.toFixed(1)}ms`);
});
