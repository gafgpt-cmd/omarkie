// Several notes on one board, from the feature's own request: each opens into its parts where it sits and closes again,
// a part dragged out stays out, links hold to a closed note, Play walks the chain, and Scraps keeps loose things.
// "No board action changes a byte of a note": the notes have trailing spaces and Windows line ends, which a save would lose.
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { expect } from "playwright/test";
import { closedNote, isOpenNote, isScrap, isScraps, overlaps, toScraps } from "../shared/board-notes.mjs";
import { canvasEdges, canvasNodes, parseCanvas, serializeCanvas } from "../shared/json-canvas.mjs";
import { closeElectron } from "./desktop-window.mjs";
import { launch, resize } from "./fold-desktop.mjs";
import { machinePace } from "./frame-cadence.mjs";
import { viewWord } from "./shell-views.mjs";

const windows = text => text.replaceAll("\n", "  \r\n");
const notes = {
  "start.md": "# Heart failure  \n\nIntravenous furosemide relieves congestion.  \n\n## Bedside\n\nAssess perfusion: warm or cold hands.\n",
  "drugs.md": windows("# Diuretics\n\nDouble the home dose of furosemide.\n"),
  "kidney.md": windows("# Kidney\n\nCreatinine may rise in the first days.\n\nMeasure urine output each hour.\n"),
  "rhythm.md": windows("# Rhythm\n\nAtrial fibrillation often comes first.\n"),
};
const FUROSEMIDE = "Intravenous furosemide", ASSESS = "Assess perfusion", CREATININE = "Creatinine may rise", URINE = "Measure urine", DOSE = "Double the home dose", KIDNEY = "# Kidney";
const pixel = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

// Six cards across 4,000 points: wider than any window at a readable size.
const wide = { nodes: Array.from({ length: 6 }, (_, index) => ({ id: `w${index}`, type: "text", text: `Ward round question ${index + 1}`, x: index * 750, y: (index % 2) * 300, width: 260, height: 100 })), edges: [] };
// Two cards at opposite corners, as far apart as the room between the tools at that window width: Fit then puts one in the corner where Scraps stands.
const corners = [[660, 1200], [1440, 2200]].map(([width, across]) => [width, toScraps({ nodes: [
  { id: "low", type: "text", text: "Weigh every morning", x: 0, y: 880, width: 300, height: 120 },
  { id: "high", type: "text", text: "Check potassium", x: across - 300, y: 0, width: 300, height: 120 },
  ...["Ask about sodium at home", "Old echo report: where?"].map((text, index) => ({ id: `scrap${index}`, type: "text", text, x: 0, y: 0, width: 240, height: 100 })),
], edges: [] }, ["scrap0", "scrap1"])]);
const large = { nodes: [
  { id: "kidney", type: "file", file: "kidney.md", x: 0, y: 0, width: 240, height: 100 },
  { id: "exam", type: "group", label: "Exam", x: 280, y: -40, width: 580, height: 300 },
  ...Array.from({ length: 1499 }, (_, index) => ({ id: `c${index}`, type: "text", text: `Question ${index + 1}`, x: ((index + 1) % 50) * 300, y: Math.floor((index + 1) / 50) * 140, width: 240, height: 100 })),
], edges: Array.from({ length: 700 }, (_, index) => ({ id: `e${index}`, fromNode: `c${index * 2}`, toNode: `c${index * 2 + 1}` })) };

const { app, page, t, errors, folder } = await launch("en", { "start.md": notes["start.md"] }, { prepare: async (home, vault) => {
  for (const [name, text] of Object.entries(notes)) if (name !== "start.md") await writeFile(path.join(vault, name), text, "utf8");
  await writeFile(path.join(vault, "Wide.canvas"), serializeCanvas(wide), "utf8");
  for (const [width, board] of corners) await writeFile(path.join(vault, `Corners ${width}.canvas`), serializeCanvas(board), "utf8");
  await writeFile(path.join(vault, "Large.canvas"), serializeCanvas(large), "utf8");
  await writeFile(path.join(home, "ward round.png"), pixel);
} });
page.setDefaultTimeout(10_000);
const boardFile = path.join(folder, "start.canvas"), bytes = () => readFile(boardFile, "utf8");
const shell = page.locator(".canvas-shell");
const node = id => shell.locator(`.react-flow__node[data-id="${id}"]`);
const fit = async () => { await shell.locator(".react-flow__controls-fitview").click(); await camera(); };

// The board as saved. Every read checks what Obsidian needs of the file: valid cards, and links between cards that exist.
function parseBoard(text) {
  const { canvas, issues } = parseCanvas(text), ids = new Set(canvasNodes(canvas).map(item => item.id));
  assert.deepEqual(issues, []);
  for (const edge of canvasEdges(canvas)) assert.ok(ids.has(edge.fromNode) && ids.has(edge.toNode), `link ${edge.id} ends on a card that is not in the file`);
  return canvas;
}
const disk = async (file = boardFile) => parseBoard(await readFile(file, "utf8"));
// expect.poll's default [100, 250, 500, 1000] ms backoff overshoots the 600 ms autosave debounce by 250-1,000 ms per save.
async function saved(said, check, file = boardFile) {
  let lastText, found;
  await expect.poll(async () => {
    try {
      const text = await readFile(file, "utf8");
      if (text === lastText) return false;
      lastText = text;
      const board = parseBoard(text);
      if (!check(board)) return false;
      found = board;
      return true;
    } catch { return false; }
  }, { message: said, timeout: 15_000, intervals: [25] }).toBe(true);
  return found;
}
const everyCard = board => canvasNodes(board).flatMap(item => [item, ...(closedNote(item)?.nodes ?? [])]);
const card = (board, words) => {
  const found = everyCard(board).filter(item => item.text?.startsWith(words));
  assert.equal(found.length, 1, `one card for "${words}"`);
  return found[0];
};
const noteId = (board, file) => canvasNodes(board).find(item => (isOpenNote(item) ? item["x-omarkie-note"] : closedNote(item) && item.file) === file).id;
const isOpen = (board, id) => isOpenNote(canvasNodes(board).find(item => item.id === id));
const place = ({ id, type, x, y, width, height, text, file, label }) => [id, type, x, y, width, height, text ?? file ?? label ?? ""].join("|");
// Every card, place and link the file holds. A part folded into a closed note has its place in that note.
const view = board => ({
  cards: canvasNodes(board).flatMap(item => { const kept = closedNote(item); return [place(item), ...(kept?.nodes ?? []).map(part => place({ ...part, x: part.x - kept.x, y: part.y - kept.y }))]; }).sort(),
  links: [...canvasEdges(board), ...canvasNodes(board).flatMap(item => closedNote(item)?.edges ?? [])]
    .map(edge => [edge.id, edge.fromNode, edge.toNode, JSON.stringify(edge["x-omarkie-held"] ?? null)].join("|")).sort(),
});
const apart = (cards, others, said) => { for (const one of cards) for (const other of others) if (one.id !== other.id) assert.ok(!overlaps(one, other), `${said}: ${one.id} lies over ${other.id}`); };

const centre = async locator => { const box = await locator.boundingBox(); return { x: box.x + box.width / 2, y: box.y + box.height / 2 }; };
// Near a card's top left, clear of its buttons.
const grip = async id => { const box = await node(id).boundingBox(); return { x: box.x + box.width / 3, y: box.y + Math.min(8, box.height / 2) }; };
// A drag begins at the first move after the press, so that move is small, as a hand's is: the card trails the pointer by its length.
async function drag(from, to) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 2, from.y + 2);
  await page.mouse.move(to.x, to.y, { steps: 12 });
  await page.mouse.up();
}
// Zoom and Fit glide: a point read before the view is still would be the wrong one by the time it is pressed.
const camera = () => shell.locator(".react-flow").evaluate(async pane => {
  const moved = () => getComputedStyle(pane.querySelector(".react-flow__viewport")).transform;
  for (let last = moved(), still = 0; still < 3;) {
    await new Promise(requestAnimationFrame);
    const next = moved();
    still = next === last ? still + 1 : 0;
    last = next;
  }
  const { left, top } = pane.getBoundingClientRect(), at = new DOMMatrixReadOnly(moved());
  return { x: left + at.e, y: top + at.f, zoom: at.a };
});
// The board scrolls by itself while a card is held near its edge, so a drop there lands elsewhere.
const clearOfEdge = (pane, { x, y }) => x > pane.x + 60 && x < pane.x + pane.width - 60 && y > pane.y + 60 && y < pane.y + pane.height - 60;
// A point of the screen where a card of this size, dropped by its middle, covers nothing.
async function freeSpot(board, { width, height }) {
  const { x, y, zoom } = await camera(), pane = await shell.locator(".react-flow").boundingBox();
  for (let top = pane.y + 20; top < pane.y + pane.height; top += 20) for (let left = pane.x + 20; left < pane.x + pane.width; left += 20) {
    if (!clearOfEdge(pane, { x: left, y: top })) continue;
    const spot = { x: (left - x) / zoom - width / 2, y: (top - y) / zoom - height / 2, width, height };
    if (canvasNodes(board).some(item => overlaps({ x: item.x - 40, y: item.y - 40, width: item.width + 80, height: item.height + 80 }, spot))) continue;
    if (await page.evaluate(([left, top]) => document.elementFromPoint(left, top)?.classList.contains("react-flow__pane"), [left, top])) return { x: left, y: top, middle: { x: spot.x + width / 2, y: spot.y + height / 2 } };
  }
  throw new Error("no free spot on the board");
}
const near = (item, middle, zoom) => Math.abs(item.x + item.width / 2 - middle.x) <= 20 + 2 / zoom && Math.abs(item.y + item.height / 2 - middle.y) <= 20 + 2 / zoom;

const cdp = await page.context().newCDPSession(page);
const toggles = {
  mouse: async button => { const at = await centre(button); await page.mouse.click(at.x, at.y); },
  pen: async button => {
    const at = await centre(button), pen = { ...at, button: "left", clickCount: 1, pointerType: "pen" };
    await cdp.send("Input.dispatchMouseEvent", { ...pen, type: "mouseMoved", button: "none" });
    await cdp.send("Input.dispatchMouseEvent", { ...pen, type: "mousePressed", buttons: 1 });
    await cdp.send("Input.dispatchMouseEvent", { ...pen, type: "mouseReleased" });
  },
  Enter: async button => { await button.focus(); await page.keyboard.press("Enter"); },
  Space: async button => { await button.focus(); await page.keyboard.press("Space"); },
};
async function turn(id, way = "mouse") {
  const open = isOpen(await disk(), id);
  await fit();
  await toggles[way](node(id).locator("[data-note-toggle]"));
  return saved(`${way} ${open ? "closes" : "opens"} the note`, board => isOpen(board, id) === !open);
}
const undo = async () => { await shell.focus(); await page.keyboard.press("Control+z"); };
async function link(from, to) {
  const before = canvasEdges(await disk()).length;
  const start = await grip(from);
  await page.mouse.click(start.x, start.y);
  await shell.locator("[data-board-link]").click();
  await expect(shell.locator("[data-board-linking]")).toBeVisible();
  const end = await grip(to);
  await page.mouse.click(end.x, end.y);
  return saved("Link, then a card, links the two", board => canvasEdges(board).length === before + 1);
}
const ends = (board, from, to) => canvasEdges(board).find(edge => (edge["x-omarkie-held"]?.from ?? edge.fromNode) === from && (edge["x-omarkie-held"]?.to ?? edge.toNode) === to);
async function arrange() {
  await viewWord(page, "board").click();
  await page.locator("[data-board-mode=arrange]").click();
  await expect(shell.locator(".react-flow__node").first()).toBeVisible({ timeout: 30_000 });
}
async function openBoard(name) {
  await shell.locator(".board-all").click();
  await page.locator(".canvas-picker li button", { hasText: name }).click();
  await expect(shell.locator(".board-title-row strong")).toHaveText(name);
  await expect(shell.locator(".react-flow__node").first()).toBeVisible({ timeout: 30_000 });
}
const allInView = async said => {
  const { out, covered } = await shell.evaluate(root => {
    const rect = element => { const { left, top, right, bottom } = element.getBoundingClientRect(); return { left, top, right, bottom }; };
    const pane = rect(root.querySelector(".react-flow"));
    const tools = [...root.querySelectorAll(".canvas-toolbar,.react-flow__controls,.board-scraps")].map(rect);
    let out = 0, covered = 0;
    for (const item of root.querySelectorAll(".react-flow__node")) {
      const box = rect(item);
      if (box.left < pane.left - 1 || box.top < pane.top - 1 || box.right > pane.right + 1 || box.bottom > pane.bottom + 1) out++;
      if (tools.some(tool => tool.left < box.right && box.left < tool.right && tool.top < box.bottom && box.top < tool.bottom)) covered++;
    }
    return { out, covered };
  });
  assert.equal(out, 0, `${said}: cards left out of view`);
  assert.equal(covered, 0, `${said}: cards under the tools or Scraps`);
};

try {
  await arrange();
  const first = await saved("the note's own board is filled", board => canvasNodes(board).some(isOpenNote));

  // Add notes: three at once, closed, side by side, over nothing. The note already on the board is not offered.
  await shell.locator("[data-board-tool=notes]").click();
  const picker = shell.locator("[data-add-notes]");
  await expect(picker.locator("li")).toHaveText(["drugs", "kidney", "rhythm"]);
  for (const box of await picker.locator("input[type=checkbox]").all()) await box.check();
  await picker.locator("button[type=submit]").click();
  const added = await saved("Add notes puts three on", board => canvasNodes(board).filter(closedNote).length === 3);
  const three = canvasNodes(added).filter(closedNote);
  assert.deepEqual(three.map(item => item.file), ["drugs.md", "kidney.md", "rhythm.md"]);
  assert.equal(new Set(three.map(item => item.y)).size, 1, "side by side");
  apart(three, canvasNodes(added), "Add notes");
  await undo();
  assert.deepEqual(view(await saved("one Undo takes all three off", board => !canvasNodes(board).some(closedNote))), view(first));
  await page.keyboard.press("Control+Shift+z");
  await saved("Redo puts them back", board => canvasNodes(board).filter(closedNote).length === 3);

  // Links across three notes: one by its dot, the others with Link.
  const drugs = noteId(added, "drugs.md"), kidney = noteId(added, "kidney.md"), rhythm = noteId(added, "rhythm.md");
  await turn(drugs);
  let board = await turn(kidney);
  const [furosemide, assess, creatinine, urine, dose] = [FUROSEMIDE, ASSESS, CREATININE, URINE, DOSE].map(words => card(board, words).id);
  await fit();
  await drag(await centre(node(furosemide).locator(".react-flow__handle-right")), await centre(node(creatinine)));
  await saved("a dragged dot links two parts", next => ends(next, furosemide, creatinine));
  await link(creatinine, urine);
  await link(urine, dose);
  const openedAll = await link(urine, assess);
  assert.equal(canvasEdges(openedAll).length, 4);

  // Closed, a link ends on the note's card and remembers its part, also with both ends in closed notes; open, it is back on the part.
  board = await turn(kidney);
  let edge = ends(board, furosemide, creatinine);
  assert.deepEqual([edge.fromNode, edge.toNode, edge["x-omarkie-held"]], [furosemide, kidney, { to: creatinine }]);
  board = await turn(drugs);
  edge = ends(board, urine, dose);
  assert.deepEqual([edge.fromNode, edge.toNode, edge["x-omarkie-held"]], [kidney, drugs, { from: urine, to: dose }]);
  await turn(drugs);
  board = await turn(kidney);
  assert.deepEqual(view(board).links, view(openedAll).links, "every link is back on its part");

  // A link can wait while a closed note is opened to reach the part inside it. Bug: pressing the note's arrow took the note as the link's end.
  for (const [way, press] of [["mouse", async id => { const at = await grip(id); await page.mouse.click(at.x, at.y); }], ["Enter", async id => { await node(id).focus(); await page.keyboard.press("Enter"); }]]) {
    await turn(drugs);
    await fit();
    await press(furosemide);
    await shell.locator("[data-board-link]").click();
    await toggles[way](node(drugs).locator("[data-note-toggle]"));
    await saved(`${way} opens a note while a link waits`, next => isOpen(next, drugs));
    await expect(shell.locator("[data-board-linking]")).toBeVisible();
    await camera();
    await press(dose);
    await saved(`the link then ends on the part pressed by ${way}`, next => ends(next, furosemide, dose));
    await expect(shell.locator("[data-board-linking]")).toHaveCount(0);
    await undo();
    await saved("one Undo takes the link off", next => !ends(next, furosemide, dose) && isOpen(next, drugs));
  }

  // An open note is taken off, never deleted. Bug: its button said Delete.
  await fit();
  const head = await grip(drugs);
  await page.mouse.click(head.x, head.y);
  await expect(shell.locator("[data-board-take-off]")).toBeVisible();

  // Ten rounds of open and close. The closed note's neighbour stands where it opens; halfway the note moves while closed.
  board = await turn(drugs);
  let open = view(board), shut = view(await turn(kidney));
  assert.ok(canvasNodes(await disk()).some(item => item.id === rhythm && !open.cards.includes(place(item))), "opening pushes the neighbour aside");
  const ways = Object.keys(toggles);
  for (let round = 0; round < 10; round++) {
    const way = ways[round % ways.length], back = ways[(round + 1) % ways.length];
    if (round === 5) {
      const was = canvasNodes(await disk()).find(item => item.id === kidney);
      await fit();
      const from = await grip(kidney), { zoom } = await camera();
      await drag(from, { x: from.x, y: from.y + 400 * zoom });
      const moved = await saved("a closed note moves", next => canvasNodes(next).find(item => item.id === kidney).y > was.y + 300);
      const now = canvasNodes(moved).find(item => item.id === kidney), parts = closedNote(was);
      shut = view(moved);
      board = await turn(kidney, way);
      for (const part of parts.nodes) {
        const here = canvasNodes(board).find(item => item.id === part.id);
        assert.deepEqual([here.x - now.x, here.y - now.y], [part.x - parts.x, part.y - parts.y], "a part opens where its note was moved to");
      }
      open = view(board);
    } else assert.deepEqual(view(await turn(kidney, way)), open, `round ${round + 1}: opened by ${way}`);
    if (round === 2) {
      await undo();
      assert.deepEqual(view(await saved("one Undo closes it", next => !isOpen(next, kidney))), shut);
      await turn(kidney, way);
    }
    assert.deepEqual(view(await turn(kidney, back)), shut, `round ${round + 1}: closed by ${back}`);
    if (round === 3) {
      await undo();
      assert.deepEqual(view(await saved("one Undo opens it", next => isOpen(next, kidney))), open);
      await turn(kidney, back);
    }
  }

  // A part dragged out stays where it was dropped when the note closes, opens, and the board is filled again.
  board = await turn(kidney);
  await fit();
  const title = card(board, KIDNEY), outside = await freeSpot(board, title);
  await drag(await centre(node(title.id)), outside);
  board = await saved("a part is dragged out", next => near(card(next, KIDNEY), outside.middle, 0.2));
  const out = place(card(board, KIDNEY));
  const stayed = (next, said) => { assert.equal(place(card(next, KIDNEY)), out, said); assert.ok(canvasNodes(next).some(item => item.id === title.id), `${said}: it is on the board itself`); };
  stayed(await turn(kidney), "after closing");
  stayed(await turn(kidney), "after opening");
  await turn(kidney);
  await shell.locator(".board-close").click();
  await expect(shell).toHaveCount(0);
  await arrange();
  await expect(page.locator("[data-board-unfilled]")).toHaveCount(0);
  stayed(await disk(), "after the board is filled again");
  await expect(node(title.id)).toHaveCount(1);

  // Scraps: typed text, a picture and a loose part, in a group of that name that lies over no other card.
  const corner = shell.locator("[data-scraps]"), scraps = corner.locator("[data-scrap]");
  await corner.locator("input").fill("Ask about sodium at home");
  await page.keyboard.press("Enter");
  await expect(scraps).toHaveCount(1);
  await app.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); }, path.join(path.dirname(folder), "ward round.png"));
  await corner.locator("[data-scrap-picture]").click();
  await expect(scraps).toHaveCount(2);
  await fit();
  await drag(await grip(assess), await centre(corner.locator("[data-scraps-toggle]")));
  await expect(scraps).toHaveCount(3);
  const group = next => canvasNodes(next).find(isScraps);
  const keepsScraps = (next, count) => {
    const box = group(next), kept = canvasNodes(next).filter(item => isScrap(item) && item !== box), rest = canvasNodes(next).filter(item => !isScrap(item));
    assert.equal(box.label, "Scraps");
    assert.equal(kept.length, count);
    for (const item of kept) assert.ok(item.x >= box.x && item.y >= box.y && item.x + item.width <= box.x + box.width && item.y + item.height <= box.y + box.height, `${item.id} is inside the Scraps group`);
    apart([box], rest, "Scraps");
  };
  board = await saved("three scraps are saved", next => canvasNodes(next).filter(isScrap).length === 4);
  keepsScraps(board, 3);
  assert.ok(ends(board, urine, assess), "a part keeps its link in Scraps");

  // One dragged back lands where it was dropped.
  const typed = card(board, "Ask about sodium"), spot = await freeSpot(board, typed);
  await drag(await centre(scraps.filter({ hasText: "Ask about sodium" }).locator("span").first()), spot);
  board = await saved("a scrap is dragged onto the board", next => !isScrap(card(next, "Ask about sodium")));
  assert.ok(near(card(board, "Ask about sodium"), spot.middle, (await camera()).zoom), "it lands where it was dropped");
  keepsScraps(board, 2);

  // A card dropped where the Scraps group sits in the file: the group gives way.
  const under = group(board), target = { x: under.x + under.width / 2, y: under.y + under.height / 2 };
  const reach = async () => {
    const { x, y, zoom } = await camera(), at = { x: x + target.x * zoom, y: y + target.y * zoom };
    return clearOfEdge(await shell.locator(".react-flow").boundingBox(), at) && await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.classList.contains("react-flow__pane"), at) ? at : null;
  };
  for (let tries = 0; tries < 8 && !await reach(); tries++) {
    const { zoom } = await camera();
    await shell.locator(".react-flow__controls-zoomout").click();
    await expect.poll(async () => (await camera()).zoom).toBeLessThan(zoom);
  }
  const over = await reach();
  assert.ok(over, "the place of the Scraps group is in view");
  await drag(await centre(node(typed.id)), over);
  board = await saved("a card is dropped there", next => near(card(next, "Ask about sodium"), target, 0.1));
  keepsScraps(board, 2);

  // "Works by mouse, pen and keyboard": a selected card goes to Scraps with no drag, and one Undo brings it back.
  const loose = place(card(board, "Ask about sodium"));
  await node(typed.id).focus();
  await page.keyboard.press("Enter");
  await corner.locator("[data-scraps-take]").focus();
  await page.keyboard.press("Enter");
  await expect(scraps).toHaveCount(3);
  await expect(corner.locator("[data-scraps-take]")).toHaveCount(0);
  keepsScraps(await saved("the selected card is in Scraps", next => isScrap(card(next, "Ask about sodium"))), 3);
  await page.keyboard.press("Control+z");
  board = await saved("one Undo brings it back", next => !isScrap(card(next, "Ask about sodium")));
  assert.equal(place(card(board, "Ask about sodium")), loose);

  // The outline is the board without its scraps.
  await shell.locator("[data-canvas-fold]").click();
  const outline = shell.locator("[data-canvas-outline]");
  await expect(outline).toContainText("Ask about sodium");
  await expect(outline).not.toContainText("Assess perfusion");
  await outline.locator("[data-canvas-outline-close]").click();

  // Play: the chain over three notes, two of them closed, forward and back. The linked scrap is no step, and nothing is written.
  assert.equal(isOpen(board, kidney) || isOpen(board, drugs), false);
  const before = await bytes(), chain = [furosemide, creatinine, urine, dose];
  // The board draws only the cards in view; its overview draws them all.
  const everyShape = shell.locator(".react-flow__minimap-node"), shapes = await everyShape.count();
  const from = await grip(furosemide);
  await page.mouse.click(from.x, from.y);
  await shell.getByRole("button", { name: "Play", exact: true }).click();
  const stage = shell.getByRole("region", { name: t("Story play") });
  const step = async index => {
    await expect(stage).toContainText(`Card ${index + 1} of 4`);
    await expect(shell.locator(".react-flow__node.canvas-on-stage")).toHaveAttribute("data-id", chain[index]);
    await expect(node(chain[index]).locator("[data-chain-place]")).toHaveText(String(index + 1));
    // Two parts are left in each closed note: one open note adds two cards, and a note left open behind its step would add two more.
    await expect(everyShape, "a closed note is open for its own steps only").toHaveCount(shapes + (index ? 2 : 0));
  };
  for (const index of [0, 1, 2, 3]) { await step(index); if (index < 3) await page.keyboard.press("Space"); }
  for (const index of [2, 1]) { await page.keyboard.press("ArrowLeft"); await step(index); }
  await stage.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(stage).toHaveCount(0);
  await expect(everyShape, "every note is closed again").toHaveCount(shapes);
  // Closing the board saves whatever is still waiting to be saved.
  await shell.locator(".board-close").click();
  await expect(shell).toHaveCount(0);
  assert.equal(await bytes(), before, "Play writes nothing");

  await arrange();
  // Bug: Fit left cards under the open Scraps list.
  for (const [width] of corners) {
    await openBoard(`Corners ${width}`);
    await resize(app, page, width);
    await expect(corner.locator("[data-scrap]")).toHaveCount(2);
    await fit();
    await allInView(`Fit beside two scraps at ${width}`);
  }
  // A board wider than the window opens at a readable size, and Fit then brings all of it into view, in a narrow window too.
  await openBoard("Wide");
  assert.ok((await camera()).zoom >= 0.75, "a wide board opens readable");
  for (const width of [1440, 660]) {
    await resize(app, page, width);
    await fit();
    await expect.poll(async () => (await camera()).zoom).toBeLessThan(0.75);
    await allInView(`Fit at ${width}`);
  }
  // Bug: at this width the tools take two rows, and Add notes covered the second.
  const tools = await shell.locator(".canvas-toolbar").first().boundingBox();
  for (const [button, panel] of [["[data-board-tool=notes]", "[data-add-notes]"], ["[data-canvas-fold]", "[data-canvas-outline]"]]) {
    await shell.locator(button).click();
    assert.ok((await shell.locator(panel).boundingBox()).y >= tools.y + tools.height, `${panel} starts below the tools`);
    await shell.locator(button).click();
    await expect(shell.locator(panel)).toHaveCount(0);
  }
  // Bug: a phone left Scraps 87 points. The window itself stops at 660.
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 412, height: 860, deviceScaleFactor: 1, mobile: false });
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(412);
  await fit();
  await allInView("Fit on a phone");
  const phone = await corner.boundingBox(), powers = await shell.locator(".canvas-powers").boundingBox();
  assert.ok(phone.width >= 180 && !overlaps(phone, powers), "Scraps is wide enough to use and clear of the tools");
  await cdp.send("Emulation.clearDeviceMetricsOverride");
  await resize(app, page, 1440);

  // 1,500 cards: a plain note card opens into its parts beside an ordinary group, which keeps its cards.
  // Bug: opening it laid out the page once per card, 1,502 times, which took many seconds.
  await cdp.send("Performance.enable");
  const layouts = async () => (await cdp.send("Performance.getMetrics")).metrics.find(item => item.name === "LayoutCount").value;
  const settled = await layouts();
  await openBoard("Large");
  const laidOut = await layouts() - settled;
  console.log(`a board of 1,500 cards opened with ${laidOut} page layouts`);
  assert.ok(laidOut < 150, `opening 1,500 cards laid out the page ${laidOut} times`);
  assert.ok((await camera()).zoom >= 0.75, "a large board opens readable");
  const opens = [], paces = [];
  for (let run = 0; run < 3; run += 1) {
    if (run) {
      await undo();
      await expect(shell.locator(".board-open-note")).toHaveCount(0);
      await camera();
    }
    paces.push(await machinePace(page));
    opens.push(await node("kidney").locator("[data-note-toggle]").evaluate(button => new Promise(resolve => {
      const from = performance.now(), look = () => document.querySelector(".board-open-note") ? resolve(performance.now() - from) : requestAnimationFrame(look);
      button.click();
      look();
    })));
  }
  // 1,000 ms, and on a slower machine six times the fixed work timed beside each open. The open takes about three
  // times that work, idle or loaded, so one that got several times slower fails on every machine.
  const took = Math.min(...opens), pace = [...paces].sort((a, b) => a - b)[1], limit = Math.max(1000, 6 * pace);
  console.log(`a note on a board of 1,500 cards opened in ${Math.round(took)} ms (limit ${Math.round(limit)} ms)`);
  assert.ok(took < limit, `opening a note took ${Math.round(took)} ms, over ${Math.round(limit)} ms`);
  const big = await saved("the large board is saved", next => isOpen(next, "kidney"), path.join(folder, "Large.canvas"));
  const exam = canvasNodes(big).find(item => item.id === "exam"), was = large.nodes.find(item => item.id === "exam");
  for (const id of ["c0", "c1", "c50"]) {
    const now = canvasNodes(big).find(item => item.id === id), old = large.nodes.find(item => item.id === id);
    assert.deepEqual([now.x - exam.x, now.y - exam.y], [old.x - was.x, old.y - was.y], "a group moves with its cards");
  }
  await fit();
  await expect.poll(async () => (await camera()).zoom).toBeLessThan(0.2);
  await allInView("Fit on a large board");

  await shell.locator(".board-close").click();
  await expect(shell).toHaveCount(0);
  for (const [name, text] of Object.entries(notes)) assert.equal(await readFile(path.join(folder, name), "utf8"), text, `${name} is byte for byte as it was`);
  assert.deepEqual(errors, []);
  console.log("PASS: notes open in place and close back, parts stay out, links hold, Play walks the chain, Scraps keeps apart, notes untouched");
} catch (failure) {
  if (process.env.OMARKIE_QA_DIR) await page.screenshot({ path: path.join(process.env.OMARKIE_QA_DIR, "board-chain-failure.png") });
  throw failure;
} finally { await closeElectron(app); }
