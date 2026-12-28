// Filling and adding notes on a board that holds several, from the feature's own request: Add notes puts several on at
// once over nothing, an unchanged part follows its note, links join parts of closed notes, and one Undo takes a step back.
import assert from "node:assert/strict";
import { test } from "node:test";
import { addNotes, noteElsewhere, notesOnBoard, readyToOpen, refreshNotes } from "../src/board/board-notes.ts";
import { allOpen, chainOrder, closedNote, closeNote, heldKey, isOpenNote, linkParts, moveCards, noteMembers, noteOf, openNote, overlaps, settleInNote } from "../shared/board-notes.mjs";
import { bringBack, takeOff, takenOff } from "../shared/board-off.mjs";
import { canvasEdges, canvasHistory, canvasNodes, commitCanvas, emptyCanvas, moveNodes, parseCanvas, serializeCanvas, undoCanvas } from "../shared/json-canvas.mjs";
import { fillBoard } from "../src/components/explode/explode-canvas.ts";
import { layoutExplode } from "../src/components/explode/explode-model.ts";

const heart = { file: "ward/heart.md", text: "## Plan\n\nGive furosemide in the morning.\n\nWeigh the patient every day.\n" };
const kidney = { file: "ward/kidney.md", text: "## Plan\n\nCheck potassium after two days.\n" };
const drugs = { file: "drugs.md", text: "Stop ibuprofen.\n" };
const layout = lines => layoutExplode(lines.map((source, index) => ({ line: 2 * index + 1, kind: source.startsWith("#") ? "heading" : "text", source })), [], "kind");
const card = (board, file) => canvasNodes(board).find(node => noteOf(node) === file);
const part = (board, words) => canvasNodes(allOpen(board)).find(node => node.text === words)?.id;
const wordsIn = (board, file) => { const open = allOpen(board); return noteMembers(open, card(open, file).id).map(id => canvasNodes(open).find(node => node.id === id).text); };
const three = () => addNotes({ ...emptyCanvas(), nodes: [{ id: "mine", type: "text", text: "Ask the pharmacist", x: 0, y: 0, width: 260, height: 140 }] }, [heart, kidney, drugs]);

test("Add notes puts several closed notes on the board side by side, over nothing, and never twice", () => {
  const board = three(), nodes = canvasNodes(board);
  assert.deepEqual(nodes.map(noteOf), [undefined, "ward/heart.md", "ward/kidney.md", "drugs.md"]);
  for (const a of nodes) for (const b of nodes) assert.ok(a === b || !overlaps(a, b), `${a.id} lies on ${b.id}`);
  assert.equal(new Set(nodes.slice(1).map(node => node.y)).size, 1, "side by side");
  assert.deepEqual(wordsIn(board, "ward/heart.md"), ["## Plan", "Give furosemide in the morning.", "Weigh the patient every day."]);
  assert.equal(addNotes(board, [heart, drugs]), board);
});

test("a note taken off the board comes back through Add notes with its parts and links, clear of the other cards", () => {
  let board = three();
  board = linkParts(board, { from: part(board, "Weigh the patient every day."), to: part(board, "Stop ibuprofen.") });
  const id = card(board, "drugs.md").id, link = canvasEdges(board)[0].id;
  board = takeOff(board, ["mine", id]);
  assert.equal(notesOnBoard(board).has("drugs.md"), false);
  board = addNotes(board, [drugs]);
  assert.equal(card(board, "drugs.md").id, id);
  assert.deepEqual(canvasEdges(board).map(edge => edge.id), [link]);
  assert.ok(canvasNodes(board).every(node => node.id === id || !overlaps(node, card(board, "drugs.md"))));
});

test("links between parts of closed notes hold to the notes' cards, join the chain in order, and one Undo takes one back", () => {
  const board = three(), [plan, dose, salt, stop] = ["## Plan", "Give furosemide in the morning.", "Check potassium after two days.", "Stop ibuprofen."].map(words => part(board, words));
  let history = commitCanvas(canvasHistory(board), linkParts(board, { from: dose, to: salt, label: "then" }));
  history = commitCanvas(history, linkParts(history.canvas, { from: salt, to: stop }));
  const [first, second] = canvasEdges(history.canvas);
  assert.deepEqual([first.fromNode, first.toNode, first[heldKey], first.label], [card(board, "ward/heart.md").id, card(board, "ward/kidney.md").id, { from: dose, to: salt }, "then"]);
  assert.deepEqual([second.fromSide, second.toSide], ["right", "left"]);
  assert.deepEqual(chainOrder(history.canvas), [dose, salt, stop]);
  assert.equal(linkParts(history.canvas, { from: dose, to: salt, toSide: "top" }), history.canvas, "the same link from another side is still one link");
  assert.equal(linkParts(history.canvas, { from: plan, to: "not-there" }), history.canvas);
  const saved = parseCanvas(serializeCanvas(history.canvas));
  assert.deepEqual([saved.issues, chainOrder(saved.canvas)], [[], [dose, salt, stop]]);
  history = undoCanvas(history);
  assert.deepEqual(chainOrder(history.canvas), [dose, salt]);
  assert.equal(undoCanvas(history).canvas, board);
});

test("the first fill puts a note's parts in one open note, and a later one adds a new part inside it, open or closed", () => {
  const before = ["## Plan", "Give furosemide in the morning."], after = [...before, "Weigh the patient every day."];
  const first = fillBoard(layout(before), heart.file, emptyCanvas()).canvas, holder = card(first, heart.file);
  assert.ok(isOpenNote(holder));
  assert.equal(fillBoard(layout(before), heart.file, first).canvas, first, "nothing new changes nothing");
  for (const board of [first, closeNote(first, holder.id)]) {
    const { canvas, focusMap } = fillBoard(layout(after), heart.file, board);
    assert.deepEqual(wordsIn(canvas, heart.file), after);
    assert.equal(isOpenNote(card(canvas, heart.file)), board === first);
    assert.equal(focusMap["p:5"], part(canvas, after[2]));
  }
});

test("a new part goes inside its own note and pushes aside the note right under it", () => {
  let board = fillBoard(layout(["## Plan"]), heart.file, emptyCanvas()).canvas;
  board = addNotes(board, [kidney]);
  board = openNote(board, card(board, kidney.file).id);
  const above = card(board, heart.file), below = card(board, kidney.file);
  board = moveCards(board, [below.id], above.x - below.x, above.y + above.height + 20 - below.y);
  const canvas = fillBoard(layout(["## Plan", "Give furosemide in the morning."]), heart.file, board).canvas;
  assert.deepEqual(wordsIn(canvas, heart.file), ["## Plan", "Give furosemide in the morning."]);
  assert.deepEqual(wordsIn(canvas, kidney.file), ["## Plan", "Check potassium after two days."]);
  assert.ok(!overlaps(card(canvas, heart.file), card(canvas, kidney.file)));
});

test("two notes with the same words keep their own parts, and an edited one follows its note", () => {
  const board = [heart, kidney].reduce((next, { file }) => openNote(next, card(next, file).id), three()), edited = { ...kidney, text: "## Plan\n\nCheck potassium after three days.\n\nCall the lab.\n" };
  assert.equal(refreshNotes(board, [heart, kidney, drugs]), board);
  const next = refreshNotes(board, [heart, edited]);
  assert.deepEqual(wordsIn(next, kidney.file), ["## Plan", "Check potassium after three days.", "Call the lab."]);
  assert.deepEqual(wordsIn(next, heart.file), wordsIn(board, heart.file));
});

test("a part moved out of its note stays out when the note is filled again, and no second one comes", () => {
  let board = three();
  board = openNote(board, card(board, heart.file).id);
  const out = part(board, "Weigh the patient every day.");
  board = settleInNote(moveNodes(board, [out], 0, 3000), [out]);
  assert.equal(refreshNotes(board, [heart]), board);
  assert.deepEqual(wordsIn(board, heart.file), ["## Plan", "Give furosemide in the morning."]);
});

test("a note taken off the board stays off when it is filled, and comes back with today's words", () => {
  const board = three(), id = card(board, kidney.file).id, off = takeOff(board, [id]);
  assert.equal(refreshNotes(off, [kidney]), off);
  const next = refreshNotes(off, [{ ...kidney, text: `${kidney.text}\nCall the lab.\n` }]);
  assert.deepEqual([card(next, kidney.file), takenOff(next).length], [undefined, 1]);
  const back = bringBack(next);
  assert.deepEqual(wordsIn(back, kidney.file), ["## Plan", "Check potassium after two days.", "Call the lab."]);
  assert.deepEqual([card(back, kidney.file).x, card(back, kidney.file).y], [card(board, kidney.file).x, card(board, kidney.file).y]);
});

test("a plain note card opens where it stands", () => {
  const plain = { id: "plain", type: "file", file: heart.file, x: 500, y: 300, width: 320, height: 240 };
  const ready = readyToOpen({ ...emptyCanvas(), nodes: [plain] }, "plain", heart.text), open = openNote(ready, "plain");
  assert.equal(closedNote(canvasNodes(ready)[0]).nodes.length, 3);
  assert.deepEqual([card(open, heart.file).x, card(open, heart.file).y, wordsIn(open, heart.file).length], [500, 300, 3]);
  // Bug: it closed to the size of an added note, smaller than the reader's card.
  const shut = canvasNodes(closeNote(open, "plain"))[0];
  assert.deepEqual([shut.x, shut.y, shut.width, shut.height], [500, 300, 320, 240]);
  assert.deepEqual(openNote(closeNote(open, "plain"), "plain"), open);
});

// Bug: a plain card of a note already on the board opened a second copy, and the note's next edit reached only one.
test("a plain card of a note that is already on the board does not open a second copy", () => {
  const board = three(), plain = { id: "plain", type: "file", file: heart.file, x: 0, y: 900, width: 320, height: 240 };
  const both = { ...board, nodes: [...canvasNodes(board), plain] };
  assert.equal(readyToOpen(both, "plain", heart.text), both);
  assert.equal(noteElsewhere(both, "plain").id, card(board, heart.file).id);
  assert.equal(noteElsewhere(both, card(board, heart.file).id), undefined);
});

// Bug: with a note taken off, its plain card opened a fresh copy, and Bring back then put the first one beside it.
test("a note taken off stands on the board once, whether its plain card is opened or Bring back is pressed first", () => {
  let board = three();
  const dose = part(board, "Stop ibuprofen."), weigh = part(board, "Weigh the patient every day.");
  board = linkParts(board, { from: weigh, to: dose });
  const off = takeOff(board, [card(board, drugs.file).id]);
  const withPlain = { ...off, nodes: [...canvasNodes(off), { id: "plain", type: "file", file: drugs.file, x: 0, y: 900, width: 320, height: 240 }] };
  const standing = next => canvasNodes(next).filter(node => noteOf(node) === drugs.file).map(node => node.id);

  const opened = openNote(readyToOpen(withPlain, "plain", drugs.text), "plain");
  assert.deepEqual([standing(opened), wordsIn(opened, drugs.file), chainOrder(opened), takenOff(opened).length], [["plain"], ["Stop ibuprofen."], [weigh, dose], 0]);
  assert.deepEqual([card(opened, drugs.file).x, card(opened, drugs.file).y], [0, 900]);
  assert.equal(bringBack(opened), opened);

  const back = bringBack(withPlain);
  assert.deepEqual([standing(back), chainOrder(back)], [[card(board, drugs.file).id], [weigh, dose]]);
  assert.equal(readyToOpen(back, "plain", drugs.text), back);

  // A board saved while the bug was there holds both: the open or closed note keeps its one card and takes the link.
  const fresh = addNotes({ ...off, "x-omarkie-taken-off": [] }, [drugs]), id = card(fresh, drugs.file).id;
  for (const both of [fresh, openNote(fresh, id)]) {
    const next = bringBack({ ...both, "x-omarkie-taken-off": takenOff(off) });
    assert.deepEqual([standing(next), wordsIn(next, drugs.file), takenOff(next).length, canvasEdges(next).length], [[id], ["Stop ibuprofen."], 0, 1]);
  }
});

// Bug: a note that grew past the board's limit threw while the board was drawn, and the window stopped.
test("a note that grows past what the board can hold keeps the parts it has", () => {
  const board = three(), loose = Array.from({ length: 3980 }, (_, index) => ({ id: `q${index}`, type: "text", text: "Question", x: (index % 60) * 300, y: 900 + Math.floor(index / 60) * 140, width: 240, height: 100 }));
  const full = { ...board, nodes: [...canvasNodes(board), ...loose] };
  const grown = { ...kidney, text: `${kidney.text}${Array.from({ length: 40 }, (_, index) => `\nMeasure urine output at hour ${index + 1}.\n`).join("")}` };
  assert.equal(refreshNotes(full, [grown]), full);
});
