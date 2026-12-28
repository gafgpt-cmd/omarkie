// Accepted pieces of an AI study plan on the board, from the feature's own request: an accepted link joins the chain, an
// accepted card reaches Study plan, one Undo takes back the last accept, and a rejected piece leaves nothing.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { addScrap, allOpen, chainOrder, closeNote, noteOf, openNote, settleBoard } from "../shared/board-notes.mjs";
import { takeOff } from "../shared/board-off.mjs";
import { canvasEdges, canvasNodes, emptyCanvas, moveNodes, parseCanvas, serializeCanvas } from "../shared/json-canvas.mjs";
import { clipSource } from "../shared/papercut.mjs";
import { buildPlan, readNoteReply, sentText } from "../shared/study-plan.mjs";
import { notesOnBoard, refreshNotes } from "../src/board/board-notes.ts";
import { labelSpots } from "../src/board/edge-labels.ts";
import { acceptsOn, lostQuote, notesOf, putOnBoard, queueCard } from "../src/board/study-plan-board.ts";
import { estudioSources } from "../src/components/fold/estudio-study.ts";

const fixture = name => readFile(new URL(`./fixtures/fold/${name}/input.md`, import.meta.url), "utf8");
const notes = [{ file: "beta.md", text: await fixture("04-beta-blockers") }, { file: "metformin.md", text: await fixture("07-metformina-erc") }, { file: "prompt.md", text: await fixture("14-prompt-injection") }];
const textOf = new Map(notes.map(({ file, text }) => [file, text]));
// Three sentences or list lines of a note, each read back the way an AI's reply is.
const read = notes.map(({ file, text }) => {
  const near = text.split("\n").filter(line => /^[A-ZÁÉÍÓÚ].*\w \w+ \w/.test(line)).slice(0, 3).map(line => line.split(" ").slice(0, 6).join(" "));
  const reply = { quotes: near, cards: [{ near: near[0], question: `What does ${file} open with?`, answer: "Its first line." }] };
  return { note: file, title: file, ...readNoteReply(text, sentText(text), JSON.stringify(reply)) };
});
const end = (at, quote) => ({ note: read[at].note, ...read[at].quotes[quote] });
const plan = buildPlan(read, { order: [1, 0, 2].map(at => ({ note: read[at].note })), links: [
  { from: end(1, 0), to: end(0, 1), why: "Both name a dose limit" },
  { from: end(0, 1), to: end(2, 0), why: "Read the source with care" },
  { from: end(1, 0), to: end(0, 1), why: "The same patients" },
] });
const pieces = [plan.order, ...plan.links], own = { nodes: [{ id: "mine", type: "text", text: "Ask the pharmacist", x: 0, y: 900, width: 280, height: 80 }], edges: [] };
const partHolding = (canvas, note, quote) => canvasNodes(allOpen(canvas)).find(node => clipSource(node)?.file === note && String(node.text).includes(quote));
const linkBetween = (canvas, link) => canvasEdges(allOpen(canvas)).find(edge => edge.fromNode === partHolding(canvas, link.from.note, link.from.quote)?.id && edge.toNode === partHolding(canvas, link.to.note, link.to.quote)?.id);

test("the reading order chains the notes, and Play visits them in it", () => {
  const board = putOnBoard(emptyCanvas(), "a", [plan.order], notes);
  const cards = new Map(canvasNodes(board).map(node => [node.id, noteOf(node)]));
  assert.deepEqual(chainOrder(board).map(id => cards.get(id)), ["metformin.md", "beta.md", "prompt.md"]);
  assert.ok(parseCanvas(serializeCanvas(board)).editable);
});

test("a link runs between the parts that hold its two quotes and carries its reason", () => {
  const board = putOnBoard(own, "a", [plan.links[0]], notes), edge = linkBetween(board, plan.links[0]);
  assert.equal(edge?.label, "Both name a dose limit");
  assert.deepEqual([...notesOnBoard(board)].sort(), ["beta.md", "metformin.md"]);
  assert.ok(chainOrder(board).includes(edge.fromNode) && chainOrder(board).includes(edge.toNode));
});

// A real AI reply's reason ran behind the cards beside it, and only fragments could be read.
test("nothing on the board covers the line a link's reason is written on, a note taken off and brought back included", () => {
  const first = putOnBoard(emptyCanvas(), "a", [plan.order], notes), beta = canvasNodes(first).find(node => noteOf(node) === "beta.md");
  for (const start of [emptyCanvas(), takeOff({ ...first, nodes: [beta], edges: [] }, [beta.id])]) {
    const board = putOnBoard(start, "b", [plan.order], notes), cards = new Map(canvasNodes(board).map(node => [node.id, node])), chain = canvasEdges(board);
    assert.equal(chain.length, 2);
    for (const { fromNode, toNode } of chain) {
      const from = cards.get(fromNode), middle = (from.y + from.height + cards.get(toNode).y) / 2;
      assert.deepEqual([...cards.values()].filter(card => card.y - 20 < middle && middle < card.y + card.height + 20).map(noteOf), []);
    }
  }
});

// The same reason between notes the reader had already set side by side, 60 apart, or with a card of theirs in the way.
test("a link's reason moves to where no card covers it when its notes already stand on the board", () => {
  const start = putOnBoard(emptyCanvas(), "a", [plan.order], notes), why = "Decompensated heart failure: do not give the drug";
  const at = { "metformin.md": [0, 0], "beta.md": [300, 0], "prompt.md": [600, 0] }, apart = { "metformin.md": [0, 0], "beta.md": [900, 0], "prompt.md": [450, -20] };
  for (const [name, places] of Object.entries({ at, apart })) for (const corcho of [false, true]) {
    const placed = { nodes: canvasNodes(start).map(node => ({ ...node, x: places[noteOf(node)][0], y: places[noteOf(node)][1] })), edges: [] };
    const linked = putOnBoard(placed, "b", plan.links.map(link => ({ ...link, why })), notes), spots = [...labelSpots(linked, edge => edge.label, corcho).values()];
    assert.ok(spots.length >= 2, name);
    for (const [index, spot] of spots.entries()) {
      // 49 letters at 10 px are more than 200 px wide.
      assert.ok(spot.width > 200);
      const covers = box => box.x < spot.x + spot.width && spot.x < box.x + box.width && box.y < spot.y + spot.height && spot.y < box.y + box.height;
      assert.deepEqual([...canvasNodes(linked).filter(covers).map(noteOf), ...spots.slice(0, index).filter(covers)], [], name);
    }
  }
});

test("a second reason for two linked parts joins the first instead of being lost", () => {
  const board = putOnBoard(own, "a", [plan.links[0], plan.links[2]], notes);
  assert.equal(linkBetween(board, plan.links[0]).label, "Both name a dose limit; The same patients");
  assert.equal(canvasEdges(allOpen(board)).length, 1);
});

// Every order of accepting any of the four pieces one by one, 65 in all: only accepted pieces stand on the board, the
// reader's own card is never touched, and each Undo is the board as it was.
test("only accepted pieces reach the board, whatever is accepted and in which order", () => {
  let cases = 0;
  const words = canvas => canvasEdges(allOpen(canvas)).flatMap(edge => String(edge.label ?? "").split("; ")).filter(Boolean).sort();
  const walk = (canvas, taken) => {
    cases += 1;
    assert.deepEqual(words(canvas), taken.flatMap(item => item.why ?? []).sort());
    assert.deepEqual([...notesOnBoard(canvas)].sort(), [...new Set(taken.flatMap(item => item.notes ? item.notes.map(({ note }) => note) : [item.from.note, item.to.note]))].sort());
    assert.deepEqual(canvasNodes(canvas).find(node => node.id === "mine"), own.nodes[0]);
    assert.deepEqual(acceptsOn(canvas), taken.map(item => item.id));
    for (const item of pieces.filter(piece => !taken.includes(piece))) {
      const before = serializeCanvas(canvas), next = putOnBoard(canvas, item.id, [item], notes);
      assert.equal(serializeCanvas(canvas), before);
      walk(next, [...taken, item]);
    }
  };
  walk(own, []);
  assert.equal(cases, 65);
});

test("an accept is still known after the board is changed in any other way, and never reaches the file", () => {
  const board = putOnBoard(own, "a", [plan.order], notes), note = canvasNodes(board).find(node => noteOf(node) === "beta.md").id;
  const opened = openNote(board, note);
  for (const [name, next] of Object.entries({ opened, closed: closeNote(opened, note), settled: settleBoard(opened), refreshed: refreshNotes(board, notes),
    moved: moveNodes(board, [note], 40, 40), scrap: addScrap(board, { id: "s", type: "text", text: "loose", x: 0, y: 0, width: 200, height: 80 }),
    off: takeOff(board, [note]), again: putOnBoard(board, "b", [plan.links[0]], notes) })) assert.ok(acceptsOn(next).includes("a"), name);
  assert.deepEqual(acceptsOn(parseCanvas(serializeCanvas(board)).canvas), []);
});

test("a quote the note no longer holds is named before anything is kept", () => {
  assert.deepEqual(notesOf([plan.links[0], plan.cards[2]]).sort(), ["beta.md", "metformin.md", "prompt.md"]);
  assert.equal(lostQuote([plan.order, ...plan.links, ...plan.cards], textOf), undefined);
  const edited = new Map(textOf).set("beta.md", textOf.get("beta.md").replaceAll(plan.links[0].to.quote, "Rewritten"));
  assert.equal(lostQuote([plan.links[0]], edited)?.note, "beta.md");
  assert.equal(lostQuote([plan.cards[1]], edited), undefined);
});

test("an accepted card opens at the part of its note that holds its quote", () => {
  for (const card of plan.cards) {
    const text = textOf.get(card.note), queued = queueCard(card, text), source = estudioSources(text)(queued.source);
    assert.ok(source, card.note);
    assert.ok(source.text.includes(card.quote), `${card.note}: ${source.text}`);
    assert.equal(queued.front, card.fields.question);
  }
  assert.equal(queueCard(plan.cards[0], "Another note.\n"), null);
});
