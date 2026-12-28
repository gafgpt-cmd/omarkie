// The rules of notes on a board, from the feature's own request: closing then opening a note gives back the same
// cards, places and links; no link ever points at a missing card; Play visits each linked part once and no scrap.
import assert from "node:assert/strict";
import { test } from "node:test";
import { addScrap, addSideBySide, allOpen, boardLedger, chainOrder, closedFrom, closedKey, closedNote, closeNote, fromScraps, heldKey, isOpenNote, isScrap, isScraps, madeRoomKey, noteMembers, noteOf, openNote, overlaps, readScraps, resizeCard, settleBoard, settleInNote, shortPlaces, toScraps, withoutScraps, wrapNote } from "../shared/board-notes.mjs";
import { bringBack, takeOff } from "../shared/board-off.mjs";
import { boardOutline } from "../shared/board-outline.mjs";
import { canvasEdges, canvasLimits, canvasNodes, inspectCanvas, moveNodes, parseCanvas, serializeCanvas } from "../shared/json-canvas.mjs";

const text = (id, words, x, y, width = 280, height = 80) => ({ id, type: "text", text: words, x, y, width, height });
const link = (id, fromNode, toNode) => ({ id, fromNode, fromSide: "right", toNode, toSide: "left" });
const noteParts = {
  heart: ["## Heart failure", "Give furosemide in the morning.", "Weigh the patient every day."],
  kidney: ["## Kidney", "Check potassium after two days."],
  drugs: ["## Drugs", "Stop ibuprofen."],
};
const partsOf = (name, x, y) => noteParts[name].map((words, index) => ({ ...text(`${name}-${index}`, words, x, y + index * 120), "x-omarkie-explode-id": `t:${name}${index}:1:0` }));
// Three notes side by side with a sticky, a group holding a card, a scrap, and links across all of them.
function studyBoard() {
  let board = { nodes: [text("sticky", "Ask the pharmacist", 0, 700), { id: "exam", type: "group", label: "Exam", x: 340, y: 700, width: 360, height: 200 }, text("question", "Which drug raises potassium?", 380, 760)], edges: [] };
  for (const [name, x] of [["heart", 0], ["kidney", 420], ["drugs", 840]]) {
    const parts = partsOf(name, x, 0);
    board = wrapNote({ ...board, nodes: [...board.nodes, ...parts] }, parts.map(part => part.id), { file: `${name}.md`, label: name, id: name });
  }
  board = { ...board, edges: [link("a", "heart-1", "kidney-1"), link("b", "kidney-1", "drugs-1"), link("c", "heart-0", "heart-2"), link("d", "sticky", "heart-1"), link("e", "drugs", "question"), link("f", "clue", "drugs-1")] };
  return addScrap(board, text("clue", "From the lecture", 0, 0));
}

// Another order of a card's keys is the same card.
const words = value => JSON.stringify(value, (_key, item) => item && typeof item === "object" && !Array.isArray(item) ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a < b ? -1 : 1)) : item);
const box = ({ x, y, width, height }) => [x, y, width, height].join();
// What the reader sees: every card outside Scraps with its place and words, and every link by the two cards it joins.
const view = board => ({
  cards: Object.fromEntries(canvasNodes(board).filter(node => !isScraps(node)).map(node => {
    const { x: _x, y: _y, [madeRoomKey]: _room, [closedKey]: kept, ...rest } = node;
    return [node.id, words([isScrap(node) ? "" : box(node), rest, kept && [kept.width, kept.height, kept.nodes.map(part => ({ ...part, x: part.x - kept.x, y: part.y - kept.y })), kept.edges]])];
  })),
  links: canvasEdges(board).map(edge => words([edge.id, edge.fromNode, edge.toNode, edge[heldKey] ?? null])).sort(),
});
const everyCard = board => canvasNodes(board).flatMap(node => [node.id, ...(closedNote(node)?.nodes.map(part => part.id) ?? [])]).filter(id => !canvasNodes(board).some(node => node.id === id && isScraps(node))).sort();
const realLinks = board => [...canvasEdges(board), ...canvasNodes(board).flatMap(node => closedNote(node)?.edges ?? [])]
  .map(edge => [edge.id, edge[heldKey]?.from ?? edge.fromNode, edge[heldKey]?.to ?? edge.toNode].join(" ")).sort();

function sound(board, said) {
  assert.deepEqual(inspectCanvas(board).issues, [], `${said}: a link points at a missing card, or a card is not valid`);
  const nodes = canvasNodes(board), scraps = new Set(nodes.filter(isScrap).map(node => node.id));
  for (const edge of canvasEdges(board)) for (const [end, part] of [[edge.fromNode, edge[heldKey]?.from], [edge.toNode, edge[heldKey]?.to]])
    if (part) assert.ok(closedNote(nodes.find(node => node.id === end))?.nodes.some(node => node.id === part), `${said}: link ${edge.id} remembers a part its note does not hold`);
  // Play's cards, worked out from the links alone: both ends of every link between two cards that are not scraps.
  const real = [...canvasEdges(board), ...nodes.flatMap(node => closedNote(node)?.edges ?? [])]
    .map(edge => [edge[heldKey]?.from ?? edge.fromNode, edge[heldKey]?.to ?? edge.toNode]).filter(ends => !ends.some(id => scraps.has(id)));
  const groups = new Set(nodes.filter(node => node.type === "group" && !isOpenNote(node)).map(node => node.id));
  const linked = new Set(real.filter(ends => !ends.some(id => groups.has(id))).flat());
  assert.deepEqual([...chainOrder(board)].sort(), [...linked].sort(), `${said}: Play misses a linked card, repeats one or takes a scrap`);
  const scrapBox = nodes.find(isScraps);
  if (scrapBox) for (const node of nodes) if (!isScrap(node)) assert.ok(!overlaps(node, scrapBox), `${said}: ${node.id} lies on Scraps`);
  for (const node of nodes) if (noteOf(node) !== undefined) {
    const other = settleBoard(isOpenNote(node) ? openNote(closeNote(board, node.id), node.id) : closeNote(openNote(board, node.id), node.id));
    assert.deepEqual(view(other), view(board), `${said}: ${node.id} did not come back as it was`);
  }
}

function moves(board) {
  const nodes = canvasNodes(board), has = id => nodes.some(node => node.id === id), list = [];
  for (const node of nodes) if (noteOf(node) !== undefined) list.push([`turn ${node.id}`, () => settleBoard(isOpenNote(node) ? closeNote(board, node.id) : openNote(board, node.id)), "same"]);
  if (has("kidney-1")) {
    list.push(["drag kidney-1 out", () => settleBoard(settleInNote(moveNodes(board, ["kidney-1"], 60, 900), ["kidney-1"])), "same"]);
    if (!isScrap(nodes.find(node => node.id === "kidney-1"))) list.push(["scrap kidney-1", () => toScraps(board, ["kidney-1"]), "same"]);
    else list.push(["put kidney-1 on the board", () => fromScraps(board, "kidney-1", { x: 900, y: 1500 }), "same"]);
  }
  if (has("kidney") && !isOpenNote(nodes.find(node => node.id === "kidney"))) list.push(["move kidney", () => settleBoard(moveNodes(board, ["kidney"], -100, 260)), "same"]);
  if (has("drugs")) list.push(["take off drugs", () => settleBoard(takeOff(board, ["drugs"]))]);
  else list.push(["bring back", () => settleBoard(bringBack(board))]);
  return list;
}

test("in every order of five steps on a board of three notes, no card or link is lost and each note comes back as it was", () => {
  const start = studyBoard(), seen = new Set();
  let steps = 0;
  const go = (board, trail, left) => {
    const key = left + serializeCanvas(board).replace(/"[0-9a-f]{16}"/g, '""');
    if (seen.has(key)) return;
    seen.add(key);
    sound(board, trail || "at the start");
    if (left) for (const [name, act, keeps] of moves(board)) {
      const next = act(), said = `${trail} > ${name}`;
      steps++;
      if (keeps) {
        assert.deepEqual(everyCard(next), everyCard(board), `${said}: a card was lost`);
        assert.deepEqual(realLinks(next), realLinks(board), `${said}: a link was lost or changed`);
      }
      if (name === "bring back") {
        assert.deepEqual(everyCard(next), everyCard(start), `${said}: a card was lost`);
        assert.deepEqual(realLinks(next), realLinks(start), `${said}: a link was lost or changed`);
      }
      go(next, said, left - 1);
    }
  };
  go(start, "", 5);
  assert.ok(steps > 2000, `only ${steps} steps ran`);
});

// Numbers from a fixed seed, so a failure names a board that can be made again.
function numbers(seed) {
  let state = seed >>> 0;
  return below => { state = Math.imul(state ^ state >>> 15, 0x2c1b3c6d) + 0x9e3779b9 >>> 0; const mixed = Math.imul(state ^ state >>> 12, 0x297a2d39); return ((mixed ^ mixed >>> 15) >>> 0) % below; };
}
// Boards as readers leave them: notes with none to four parts, some apart and some close, cards and groups among them.
function anyBoard(pick) {
  let board = { nodes: [], edges: [] };
  const names = ["heart", "kidney", "drugs", "ward"].slice(0, 1 + pick(4));
  for (const name of names) {
    const x = pick(5) * 300, y = pick(5) * 260, parts = Array.from({ length: pick(5) }, (_, index) => text(`${name}-${index}`, `Part ${index} of ${name}`, x + pick(3) * 20, y + index * 100, 100 + pick(4) * 60, 40 + pick(3) * 20));
    board = parts.length ? wrapNote({ ...board, nodes: [...board.nodes, ...parts] }, parts.map(part => part.id), { file: `${name}.md`, label: name, id: name })
      : addSideBySide(board, [{ ...closedFrom({ nodes: [] }, { file: `${name}.md`, label: name }), id: name }]);
  }
  for (let index = pick(5); index--;) board.nodes.push(text(`card-${index}`, "Loose card", pick(8) * 200, pick(8) * 170, 120, 60));
  if (pick(2)) board.nodes.unshift({ id: "group", type: "group", label: "Exam", x: pick(4) * 200, y: pick(4) * 200, width: 400 + pick(3) * 400, height: 300 + pick(3) * 300 });
  const ids = board.nodes.map(node => node.id);
  for (let index = pick(8); index--;) { const from = ids[pick(ids.length)], to = ids[pick(ids.length)]; if (from !== to) board.edges.push(link(`link-${index}`, from, to)); }
  return board;
}
const boards = Number(process.env.OMARKIE_BOARD_CASES) || 400, seed = Number(process.env.OMARKIE_BOARD_SEED) || 93;
test(`on ${boards} boards of any shape (seed ${seed}), eight steps in any order lose no card or link`, () => {
  for (let index = 0; index < boards; index++) {
    const pick = numbers(seed * 100_003 + index);
    let board = anyBoard(pick), trail = `board ${index}`;
    sound(board, trail);
    for (let step = 0; step < 8; step++) {
      const nodes = canvasNodes(board).filter(node => !isScraps(node));
      if (!nodes.length) break;
      const node = nodes[pick(nodes.length)], turn = pick(6), before = board;
      const shift = [(pick(9) - 4) * 90, (pick(9) - 4) * 90];
      trail += ` > ${["turn", "turn", "move", "scrap", "unscrap", "save"][turn]} ${node.id}`;
      if (turn < 2) board = settleBoard(isOpenNote(node) ? closeNote(board, node.id) : openNote(board, node.id));
      else if (turn === 2 && !isScrap(node)) board = settleBoard(settleInNote(moveNodes(board, [node.id, ...noteMembers(board, node.id)], ...shift), [node.id]));
      else if (turn === 3) board = toScraps(board, [node.id]);
      else if (turn === 4) board = fromScraps(board, node.id, { x: shift[0], y: shift[1] });
      else board = parseCanvas(serializeCanvas(board)).canvas;
      assert.deepEqual(everyCard(board), everyCard(before), `${trail}: a card was lost`);
      assert.deepEqual(realLinks(board), realLinks(before), `${trail}: a link was lost or changed`);
      sound(board, trail);
    }
  }
});

test("a note opens where its card is, pushes aside what is in the way, and gives the room back", () => {
  const start = studyBoard(), shut = closeNote(closeNote(closeNote(start, "heart"), "kidney"), "drugs");
  const placed = { ...shut, nodes: canvasNodes(shut).map(node => ({ heart: { ...node, x: 0, y: 0 }, kidney: { ...node, x: 300, y: 0 }, drugs: { ...node, x: 0, y: 160 } })[node.id] ?? node) };
  const open = openNote(placed, "heart"), at = id => { const { x, y } = canvasNodes(open).find(node => node.id === id); return [x, y]; };
  assert.deepEqual(at("heart"), [0, 0]);
  const list = canvasNodes(open).filter(node => !isScrap(node) && !noteMembers(open, "heart").includes(node.id) && node.id !== "question");
  for (const one of list) for (const two of list) if (one !== two) assert.ok(!overlaps(one, two), `${one.id} lies on ${two.id}`);
  assert.equal(at("kidney")[1], 0, "the note to the right stays level");
  assert.equal(at("drugs")[0], 0, "the note below stays in its column");
  assert.deepEqual(view(closeNote(open, "heart")), view(placed));
});

test("a part dragged out stays on the board when its note closes, and its link stays on it", () => {
  const out = settleInNote(moveNodes(studyBoard(), ["kidney-1"], 0, 2000), ["kidney-1"]), shut = closeNote(out, "kidney");
  assert.ok(canvasNodes(shut).some(node => node.id === "kidney-1"));
  assert.deepEqual(canvasEdges(shut).find(edge => edge.id === "a"), link("a", "heart-1", "kidney-1"));
  assert.deepEqual(closedNote(canvasNodes(shut).find(node => node.id === "kidney")).nodes.map(node => node.id), ["kidney-0"]);
});

test("Obsidian reads a closed note as a file card, and its links hold to that card and remember the part", () => {
  const file = JSON.parse(serializeCanvas(closeNote(studyBoard(), "kidney"))), card = file.nodes.find(node => node.id === "kidney");
  assert.deepEqual([card.type, card.file], ["file", "kidney.md"]);
  assert.deepEqual(file.edges.filter(edge => edge.id === "a" || edge.id === "b").map(edge => [edge.fromNode, edge.toNode, edge["x-omarkie-held"]]), [["heart-1", "kidney", { to: "kidney-1" }], ["kidney", "drugs-1", { from: "kidney-1" }]]);
});

test("cards another app put in Scraps or took out of it are read as they were left", () => {
  const board = studyBoard(), corner = canvasNodes(board).find(isScraps);
  const edited = { ...board, nodes: canvasNodes(board).map(node => node.id === "clue" ? { ...node, x: 3000, y: 3000 } : node.id === "sticky" ? { ...node, x: corner.x + 10, y: corner.y + 10, height: 40, width: 60 } : node) };
  assert.deepEqual(canvasNodes(readScraps(edited)).filter(node => isScrap(node) && !isScraps(node)).map(node => node.id), ["sticky"]);
});

// Bug: the limit was held while reading, so a board whose closed notes keep more than it can show stopped the window.
test("a board whose closed notes keep more than it can show is still read, and refuses to open or add another", () => {
  const long = file => {
    const parts = Array.from({ length: 1500 }, (_, index) => text(`${file}-${index}`, `Paragraph ${index + 1}`, 0, index * 120));
    return { ...closedFrom({ nodes: parts, edges: [link(`${file}-link`, `${file}-0`, `${file}-1`)] }, { file, label: file }), id: file };
  };
  const loose = Array.from({ length: 2000 }, (_, index) => text(`q${index}`, "Question", (index % 50) * 300, 400 + Math.floor(index / 50) * 140));
  const one = addSideBySide({ nodes: loose, edges: [] }, [long("heart.md")]);
  assert.throws(() => addSideBySide(one, [long("kidney.md")]), { code: "CANVAS_TOO_LARGE" });
  const both = { ...one, nodes: [...canvasNodes(one), { ...long("kidney.md"), x: -400, y: 0 }] };
  assert.equal(canvasNodes(allOpen(both)).length, 2000 + 2 * 1501);
  assert.deepEqual(chainOrder(both), ["kidney.md-0", "kidney.md-1", "heart.md-0", "heart.md-1"]);
  assert.deepEqual(boardLedger(both).contradictions, []);
  const opened = openNote(both, "heart.md");
  assert.throws(() => openNote(opened, "kidney.md"), { code: "CANVAS_TOO_LARGE" });
  assert.equal(canvasNodes(openNote(opened, "kidney.md", { reading: true })).length, 2000 + 2 * 1501);
  assert.ok(canvasLimits.nodes < 2000 + 2 * 1501, "the board is past the limit");
});

// Bug: a link held by a closed note made every settling a change, so a click that changed nothing became a step to undo.
test("a board with a link held by a closed note is not changed by settling it", () => {
  const board = settleBoard(closeNote(studyBoard(), "kidney"));
  assert.ok(canvasEdges(board).some(edge => edge[heldKey]));
  assert.equal(settleBoard(board), board);
});

// Bug: sizing a note taller than 20,000 cut it to that, and the parts below fell out of the note.
test("a long note keeps every part when it is made wider", () => {
  const parts = Array.from({ length: 200 }, (_, index) => text(`p${index}`, `Paragraph ${index + 1}`, 0, index * 120));
  const board = wrapNote({ nodes: parts, edges: [] }, parts.map(part => part.id), { file: "long.md", label: "long", id: "long" }), was = canvasNodes(board).find(isOpenNote);
  const next = resizeCard(board, "long", { x: was.x, y: was.y, width: was.width + 200, height: was.height });
  assert.equal(noteMembers(next, "long").length, 200);
  assert.equal(canvasNodes(next).find(isOpenNote).width, was.width + 200);
});

// Bug: the outline listed Scraps, which the feature leaves out of it.
test("the outline leaves out scraps and their links", () => {
  const outline = boardOutline(withoutScraps(allOpen(studyBoard())), "Study");
  assert.match(outline, /Ask the pharmacist/);
  assert.doesNotMatch(outline, /From the lecture|Scraps/);
});

// Bug: a closed note's number listed every part inside it, and covered the note's title.
test("a closed note's places in the chain are short", () => {
  assert.equal(shortPlaces("4"), "4");
  assert.equal(shortPlaces("2, 3"), "2, 3");
  assert.equal(shortPlaces("1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 15"), "1–12, 15");
});
