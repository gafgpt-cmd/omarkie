// The rules of filling a note's board, from the feature's own request: a fill only adds what is missing, no card moves,
// and a part taken off never returns by itself. Every case up to the bound below runs on the real code.
import assert from "node:assert/strict";
import { test } from "node:test";
import { layoutExplode } from "../src/components/explode/explode-model.ts";
import { explodeToCanvas } from "../src/components/explode/explode-canvas.ts";
import { cardLink, elementCard, relinkCard, selectionCard, sendCard, sentWords } from "../shared/board-links.mjs";
import { bringBack, heldCard, takeOff } from "../shared/board-off.mjs";
import { canvasEdges, canvasLimits, canvasNodes, emptyCanvas, parseCanvas, serializeCanvas } from "../shared/json-canvas.mjs";

const NOTE = "ward.md", PARTS = 3, STEPS = 2;
const texts = ["## Fluids", "Give furosemide in the morning.", "Weigh the patient every day."];
const MARK = "Check potassium";
const inserted = "Ask about the inhaler.";
const byPlace = parts => new Map(parts.map((part, index) => [2 * index + 1, part]));
const layoutOf = parts => layoutExplode(parts.map((part, index) => ({ line: 2 * index + 1, kind: part.source.startsWith("#") ? "heading" : "text", source: part.source })),
  parts.flatMap((part, index) => part.mark ? [{ id: "sticky-1", line: 2 * index + 1, kind: "note", text: MARK }] : []), "kind");
const box = ({ x, y, width, height }) => ({ x, y, width, height });
const cross = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const change = (board, id, patch) => ({ ...board, nodes: canvasNodes(board).map(node => node.id === id ? { ...node, ...patch } : node) });

const sentMark = line => elementCard({ file: NOTE, id: "sticky-1", kind: "sticky", text: MARK, line }, "Sticky");
const sentBlock = (text, line) => elementCard({ file: NOTE, id: "", kind: "tile", text, line, layer: "text" }, "Tile");

function notes() {
  const all = [];
  const grow = list => {
    if (list.length) all.push(list.map((source, index) => ({ source, mark: index === list.length - 1 })));
    if (list.length < PARTS) for (const source of texts) grow([...list, source]);
  };
  grow([]);
  return all;
}

// What a writer can do between two fills. `added` is how many cards the next fill owes them; `gone` holds the parts that
// left the note, whose card waits on the board, or off it, for the same words to return.
function actions({ parts, board, cards, off, gone }) {
  const list = [], twins = part => parts.filter(other => other.source === part.source);
  for (const part of parts) {
    const card = cards.get(part), index = parts.indexOf(part), rest = parts.filter(other => other !== part);
    // Which of two neighbours with the same words was removed cannot be told once one of them is off the board.
    const clear = twins(part).length === 1 || !twins(part).some(twin => off.has(twin));
    if (card && off.has(part) === false) {
      list.push([`take off part ${index}`, () => ({ parts, board: takeOff(board, [card]), off: new Set([...off, part]), added: 0 })]);
      list.push([`move part ${index}`, () => ({ parts, board: change(board, card, { x: 2000, y: -400 }), off, added: 0 })]);
      list.push([`rewrite the card of part ${index}`, () => ({ parts, board: change(board, card, { text: "My own words." }), off, added: 0 })]);
    }
    const edited = { ...part, source: `${part.source} Twice.` };
    const own = card && canvasNodes(board).find(node => node.id === card)?.text === "My own words.";
    list.push([`edit part ${index}`, () => ({ parts: parts.map(other => other === part ? edited : other), board, off: new Set([...off].map(other => other === part ? edited : other)), added: own ? 1 : 0, gone: own ? [...gone, part] : gone })]);
    if (clear && !part.mark) list.push([`remove part ${index}`, () => ({ parts: rest, board, off, added: 0, gone: [...gone, part] })]);
  }
  for (let index = 0; index <= parts.length; index++) for (const source of [inserted, texts[1]]) {
    if (parts.some(part => part.source === source && off.has(part))) continue;
    const back = gone.find(part => part.source === source), part = back ?? { source, mark: false };
    list.push([`insert "${source}" at ${index}`, () => ({ parts: [...parts.slice(0, index), part, ...parts.slice(index)], board, off, added: back ? 0 : 1, gone: gone.filter(other => other !== back) })]);
  }
  const mark = cards.get("mark");
  if (mark && !off.has("mark")) list.push(["take off the mark", () => ({ parts, board: takeOff(board, [mark]), off: new Set([...off, "mark"]), added: 0 })]);
  if (off.size) list.push(["bring back", () => ({ parts, board: bringBack(board), off: new Set(), added: 0 })]);
  return list;
}

function fill(state, trail) {
  const { parts, off } = state, held = canvasNodes(state.board), layout = layoutOf(parts);
  const { canvas, focusMap } = explodeToCanvas(layout, NOTE, state.board), now = new Map(canvasNodes(canvas).map(node => [node.id, node]));
  const where = `${JSON.stringify(parts.map(part => part.source))} after ${trail.join(", ") || "opening"}`, say = rule => `${rule}: ${where}`;
  // Saving and reading the file in between is part of filling it again.
  const text = serializeCanvas(canvas), saved = parseCanvas(text).canvas;
  assert.equal(serializeCanvas(explodeToCanvas(layout, NOTE, saved).canvas), text, say("filling twice equals filling once"));
  for (const node of held) {
    assert.ok(now.has(node.id), say("no card is lost"));
    assert.deepEqual(box(now.get(node.id)), box(node), say("no card moves"));
    if (node.id === "mine" || node.text === "My own words.") assert.equal(now.get(node.id).text, node.text, say("a card's own words stay"));
  }
  for (const edge of canvasEdges(state.board)) assert.ok(canvasEdges(canvas).some(other => other.id === edge.id), say("no connection is lost"));
  const fresh = canvasNodes(canvas).filter(node => !held.some(old => old.id === node.id));
  assert.equal(fresh.length, state.added, say("a part taken off stays off, and only what is missing is added"));
  if (held.length) for (const node of fresh) assert.ok(!held.some(old => cross(node, old)), say("a new card covers no card"));
  const cards = new Map(), places = byPlace(parts);
  for (const [line, part] of places) {
    const card = focusMap[`p:${line}`];
    assert.equal(card !== undefined && now.has(card), !off.has(part), say(`part ${line} has a card unless it is off`));
    if (card) cards.set(part, card);
    if (card) assert.ok(["My own words.", part.source].includes(sentWords(now.get(card))), say(`the card of part ${line} says its words, or the writer's own`));
  }
  const mark = focusMap["a:sticky-1"];
  assert.equal(mark !== undefined, !off.has("mark"), say("the mark has a card unless it is off"));
  assert.equal(canvasNodes(canvas).filter(node => node.text?.startsWith(MARK)).length, off.has("mark") ? 0 : 1, say("the mark has one card, unless it is off"));
  if (mark) cards.set("mark", mark);
  return { parts, board: saved, off, cards, gone: state.gone };
}

test("every fill of a note's board: filling twice equals once, no card moves or goes, a part taken off stays off", () => {
  let cases = 0;
  const walk = (state, trail) => {
    if (trail.length === STEPS) return;
    for (const [name, act] of actions(state)) { cases += 1; const next = [...trail, name]; walk(fill({ gone: state.gone, ...act() }, next), next); }
  };
  for (const parts of notes()) for (const start of ["empty", "a card made by hand", "the mark already sent", "a block already sent"]) {
    // A card made by hand sits exactly where the first new card would go.
    const spot = canvasNodes(explodeToCanvas(layoutOf(parts), NOTE).canvas)[0];
    const board = start === "a card made by hand" ? { ...emptyCanvas(), nodes: [{ id: "mine", type: "text", text: "Mine", ...box(spot) }] }
      : start === "the mark already sent" ? sendCard(emptyCanvas(), sentMark(2 * parts.length - 1)).canvas
      : start === "a block already sent" ? sendCard(emptyCanvas(), sentBlock(parts.at(-1).source, 2 * parts.length - 1)).canvas : emptyCanvas();
    // The parts and the mark, less the one the board already holds.
    walk(fill({ parts, board, off: new Set(), added: parts.length + (start.endsWith("already sent") ? 0 : 1), gone: [] }, []), []);
  }
  assert.ok(cases > 30_000, `only ${cases} cases ran`);
});

test("sent ink is only the words beside it, so its drawing still comes to the board", () => {
  // From the feature's request that the board holds the note's ink: a sent stroke's card holds no drawing.
  const layout = layoutExplode([{ line: 1, kind: "text", source: texts[1] }], [{ id: "ink-1", line: 1, kind: "ink", text: "", strokes: [{ id: "ink-1", points: [[0, 0], [40, 12]] }] }], "kind");
  const { canvas } = sendCard(emptyCanvas(), elementCard({ file: NOTE, id: "ink-1", kind: "ink", text: "Ink beside: Fluids", line: 1 }, "Ink"));
  const filled = explodeToCanvas(layout, NOTE, canvas, new Map([["a:ink-1", { file: "ward files/ink.svg", width: 80, height: 40 }]])).canvas;
  assert.equal(canvasNodes(filled).filter(node => node.file === "ward files/ink.svg").length, 1);
});

test("words that left the note and come back take their own card again, not a second one", () => {
  // Found by the check above at three changes: one of two equal paragraphs removed, the other edited, the words written again.
  const [, dose] = texts, edited = `${dose} Twice.`;
  let board;
  for (const parts of [[dose, dose], [dose], [edited], [dose, edited]]) board = explodeToCanvas(layoutOf(parts.map(source => ({ source }))), NOTE, board).canvas;
  assert.deepEqual(canvasNodes(board).map(node => node.text).sort(), [dose, edited]);
});

test("a board with no room left refuses the fill and keeps every card it had", () => {
  const nodes = Array.from({ length: canvasLimits.nodes }, (_, index) => ({ id: `n${index}`, type: "text", text: "Mine", x: (index % 60) * 300, y: Math.floor(index / 60) * 200, width: 240, height: 120 }));
  const board = { ...emptyCanvas(), nodes }, before = serializeCanvas(board);
  assert.throws(() => explodeToCanvas(layoutOf([{ source: texts[1], mark: false }]), NOTE, board), { code: "CANVAS_TOO_LARGE" });
  assert.equal(serializeCanvas(board), before);
});

test("a sent block's card follows its block, and keeps its note line and where the reader put its link", () => {
  const [heading, dose] = texts, open = (parts, board) => explodeToCanvas(layoutOf(parts.map(source => ({ source }))), NOTE, board).canvas;
  const { canvas, id } = sendCard(emptyCanvas(), sentBlock(dose, 3)), card = board => canvasNodes(board).find(node => node.id === id);
  const filled = open([heading, dose], canvas), later = open([heading, inserted, `${dose} Twice.`], open([heading, inserted, dose], filled));
  assert.equal(card(later).text, card(canvas).text.replace(dose, `${dose} Twice.`));
  assert.equal(cardLink(card(later)).line, 5, "the link goes where the block went");
  const aside = open([heading, inserted, texts[2], dose], relinkCard(filled, id, 1));
  assert.equal(cardLink(card(aside)).line, 1, "a link the reader moved stays");
  // Two blocks in one tile are no single part of the note.
  const both = sendCard(emptyCanvas(), sentBlock(`${heading}\n\n${dose}`, 1)).canvas;
  assert.equal(canvasNodes(open([heading, dose], both)).length, canvasNodes(both).length + 2);
});

test("sending what the board already holds in the same words finds its card", () => {
  const [, dose] = texts, filled = explodeToCanvas(layoutOf([{ source: dose, mark: true }]), NOTE).canvas;
  assert.equal(heldCard(filled, sentBlock(dose, 1))?.text, dose);
  assert.equal(heldCard(filled, sentMark(1))?.text, MARK);
  assert.equal(heldCard(filled, sentBlock(inserted, 1)), undefined);
  assert.equal(heldCard(filled, elementCard({ file: NOTE, id: "sticky-1", kind: "sticky", text: "Check sodium", line: 1 }, "Sticky")), undefined, "a mark with new words is sent");
  assert.equal(heldCard(filled, elementCard({ file: "other.md", kind: "tile", text: dose, line: 1, layer: "text" }, "Tile")), undefined, "another note's block is its own");
  assert.equal(heldCard(filled, selectionCard({ file: NOTE, quote: dose, line: 1 })), undefined, "a quote is a card of its own");
  const sent = sendCard(emptyCanvas(), sentBlock(dose, 1));
  assert.equal(heldCard(sent.canvas, sentBlock(dose, 1))?.id, sent.id, "before the board is filled too");
});

test("a block taken off the board and sent again stays one card, after Bring back too", () => {
  const layout = layoutOf([{ source: texts[1] }]), first = explodeToCanvas(layout, NOTE).canvas;
  const again = sendCard(takeOff(first, canvasNodes(first).map(node => node.id)), sentBlock(texts[1], 1)).canvas;
  const back = bringBack(explodeToCanvas(layout, NOTE, again).canvas);
  assert.equal(canvasNodes(explodeToCanvas(layout, NOTE, back).canvas).filter(node => sentWords(node) === texts[1]).length, 1);
});
