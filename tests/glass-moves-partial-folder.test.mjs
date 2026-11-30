import assert from "node:assert/strict";
import { test } from "node:test";
import { planMoves } from "../shared/glass-moves.mjs";
import { replayNotesText } from "../shared/glass-core.mjs";

const known = paths => paths.map((path, index) => {
  const fileName = path.split("/").at(-1);
  return { id: `n${index}`, path, hash: `h-${fileName}`, size: 100 + index, shape: { headings: [fileName], firstLines: [fileName], fileName } };
});
const onDisk = (notes, path) => { const { id: _id, ...file } = notes.find(note => note.path.endsWith(`/${path.split("/").at(-1)}`)); return { ...file, path }; };

// notes.jsonl is where a plan lands: a folder line swaps the prefix of every tracked note, a move line renames one.
function pathsAfter(notes, plan) {
  let tick = 0;
  const stamp = () => ({ hlc: `${(++tick).toString(16)}-0`, device: "test-device" });
  const lines = [
    ...notes.map(note => ({ op: "note", id: note.id, path: note.path, ...stamp() })),
    ...plan.folders.map(folder => ({ op: "folder", from: folder.from, to: folder.to, ...stamp() })),
    ...plan.moves.map(move => ({ op: "move", id: move.id, to: move.to, ...stamp() })),
  ];
  const replay = replayNotesText(lines.map(line => `${JSON.stringify(line)}\n`).join(""));
  return [...replay.notes.values()].map(note => note.path).sort();
}

test("two notes moved out of a folder never drag the notes that stayed", () => {
  const notes = known(["Old/Unit 0.md", "Old/Unit 1.md", "Old/Unit 2.md", "Old/Unit 3.md", "Old/Unit 4.md"]);
  const moved = ["Archive/Unit 1.md", "Archive/Unit 2.md"];
  const plan = planMoves({
    missing: [notes[1], notes[2]], added: moved.map(path => onDisk(notes, path)), tracked: notes.map(note => note.path),
  });
  assert.deepEqual(pathsAfter(notes, plan), ["Archive/Unit 1.md", "Archive/Unit 2.md", "Old/Unit 0.md", "Old/Unit 3.md", "Old/Unit 4.md"]);
  assert.deepEqual(plan.moves.map(move => [move.id, move.to]).sort(), [["n1", "Archive/Unit 1.md"], ["n2", "Archive/Unit 2.md"]]);
  assert.deepEqual(plan.lost, []);
  assert.deepEqual(plan.unmatched, []);
});

test("a note that stayed in a subfolder also keeps its path", () => {
  const notes = known(["Old/a.md", "Old/b.md", "Old/deep/keep.md"]);
  const plan = planMoves({
    missing: [notes[0], notes[1]], added: ["New/a.md", "New/b.md"].map(path => onDisk(notes, path)), tracked: notes.map(note => note.path),
  });
  assert.deepEqual(pathsAfter(notes, plan), ["New/a.md", "New/b.md", "Old/deep/keep.md"]);
});

test("a folder that kept a note under another letter case is still not swapped on a case-insensitive drive", () => {
  const notes = known(["Old/a.md", "Old/b.md", "old/c.md"]);
  const plan = planMoves({
    missing: [notes[0], notes[1]], added: ["New/a.md", "New/b.md"].map(path => onDisk(notes, path)),
    tracked: notes.map(note => note.path), caseInsensitive: true,
  });
  assert.deepEqual(plan.folders, []);
  assert.equal(plan.moves.length, 2);
});

test("a whole folder rename stays one prefix swap when every tracked note is listed", () => {
  const notes = known(["Old/a.md", "Old/b.md", "Old/deep/c.md", "Other/d.md"]);
  const plan = planMoves({
    missing: notes.slice(0, 3), added: ["New/a.md", "New/b.md", "New/deep/c.md"].map(path => onDisk(notes, path)),
    tracked: notes.map(note => note.path),
  });
  assert.deepEqual(plan.folders.map(folder => [folder.from, folder.to]), [["Old", "New"]]);
  assert.deepEqual(pathsAfter(notes, plan), ["New/a.md", "New/b.md", "New/deep/c.md", "Other/d.md"]);
});
