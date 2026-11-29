import assert from "node:assert/strict";
import test from "node:test";
import { studyMemory, studySections } from "../shared/study-sections.mjs";

test("cockpit links opening text and repeated formatted headings using reader keys", () => {
  const note = "---\ntitle: Meta\n---\n\nPrelude\n\n**Maps**\n======\n\n```md\n# Not a heading\n```\n\n## Maps\n";
  assert.deepEqual(studySections(note), [
    { key: "opening", text: null, line: 5 },
    { key: "maps#0", text: "Maps", line: 7 },
    { key: "maps#1", text: "Maps", line: 14 },
  ]);
  assert.deepEqual(studySections("---\ntitle: Only metadata\n---\n"), []);
  assert.deepEqual(studySections("\n\nNo headings here.\n"), [{ key: "opening", text: null, line: 3 }]);
});

test("same relative note has independent reading memory in each vault", () => {
  assert.notEqual(studyMemory("A", "same.md"), studyMemory("B", "same.md"));
  assert.notEqual(studyMemory("A/B", "same.md"), studyMemory("A", "B/same.md"));
});
