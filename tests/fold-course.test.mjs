import assert from "node:assert/strict";
import { test } from "node:test";
import { compareCourseCards, courseFsrsCards, courseNotes, courseReadingCards, foldCourseNote } from "../shared/fold-course.mjs";

const note = relative => ({ relative, name: relative.split(/[\\/]/).at(-1) });

test("course membership includes descendants, not look-alike folder prefixes or Bases", () => {
  const a = note("Module/Intro.md"), b = note("Module\\Chapter\\Index.MARKDOWN"), c = note("Module Plus/Intro.md");
  const files = [a, b, c, note("Module/Outline.base"), { ...note("Module/folder.md"), isDirectory: "true" }];
  assert.deepEqual(courseNotes(files, "Module"), [a, b]);
  assert.deepEqual(courseNotes(files, ""), [a, b, c]);
});

test("course fold prioritizes whole warnings and conditions and gives their source lines", () => {
  const text = ["# Lock operations", "", "A canal lock belongs to a series of waterways.", "", "## Interlocks", "",
    "Do not move both gates together. This rule applies even with no vessel in the chamber.", "",
    "Wait 5 min if the sight glass is cloudy.", "", "<!-- not for display -->", "",
    "| Side | Action |", "| --- | --- |", "| North | Close |", ""].join("\n");
  assert.deepEqual(foldCourseNote(text), { title: "Lock operations", line: 1, cells: [
    { line: 7, text: "Do not move both gates together. This rule applies even with no vessel in the chamber.", section: "Interlocks", kind: "excerpt" },
    { line: 9, text: "Wait 5 min if the sight glass is cloudy.", section: "Interlocks", kind: "excerpt" },
    { line: 13, text: "", section: "Interlocks", kind: "table" },
  ] });
});

test("long passages link without losing a condition; blank notes add no facts", () => {
  assert.deepEqual(foldCourseNote(`## Notes\n\n${"The gate closes slowly. ".repeat(24)}Never proceed if the red light stays on.`).cells,
    [{ line: 3, text: "", section: "Notes", kind: "passage" }]);
  assert.deepEqual(foldCourseNote("<!-- background -->\n\n# Title\n").cells, []);
});

test("weak spots include real misses from both stores, even after later good reviews; previews and unrelated notes do not count", () => {
  const names = new Set(["Course/A.md", "Course/B.md"]);
  const cards = new Map([
    ["a", { id: "a", noteId: "renamed", note: "Old.md", front: "Gate?", back: "Closed", source: "label" }],
    ["b", { id: "b", noteId: "outside", front: "Outside", back: "Outside" }],
    ["c", { id: "c", noteId: "renamed", front: "Never missed", back: "Remembered" }],
  ]);
  const reviews = [{ id: "a", rating: "again" }, { id: "a", rating: "good" }, { id: "a", rating: "again" },
    { id: "b", rating: "again" }, { id: "c", rating: "again", preview: true }];
  const fsrs = courseFsrsCards({ cards, reviews }, names, id => ({ renamed: "Course/B.md", outside: "Course Plus/B.md" })[id]);
  const legacy = courseReadingCards([
    { type: "card", document: "Course/A.md", id: "a", front: "Wait?", back: "5 min", anchor: { line: 7 } },
    { type: "card", document: "Course/B.md", id: "a", front: "Different card", back: "5 min" },
    { type: "answer", document: "Course/A.md", cardId: "a", rating: 2 },
    { type: "answer", document: "Course/A.md", cardId: "a", rating: 4 },
  ], names);
  assert.deepEqual([...legacy, ...fsrs].sort(compareCourseCards).map(({ note, front, misses, line }) => [note, front, misses, line]), [
    ["Course/B.md", "Gate?", 2, undefined], ["Course/A.md", "Wait?", 1, 7],
  ]);
});
