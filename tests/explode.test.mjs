import assert from "node:assert/strict";
import { test } from "node:test";
import { boardMarks, explodeToCanvas, withNewInk } from "../src/components/explode/explode-canvas.ts";
import { groupStrokes, inkCards, inkWords, placeName } from "../src/components/explode/explode-ink.ts";
import { artefactFrom, clampViewport, explodeSizes, frameFocus, frameFor, inkShape, keepInSight, layoutExplode, minZoom, nextSideMode, pagesFor, partKind, placeMoved, sideFor, stepFocus, zoomAt, zoomFocus } from "../src/components/explode/explode-model.ts";

const view = { w: 1200, h: 800 };
const parts = [
  { line: 1, kind: "heading", source: "# Block" },
  { line: 3, kind: "text", source: "Interscalene block spares the ulnar nerve." },
  { line: 5, kind: "image", source: "![plexus](plexus.png)" },
  { line: 7, kind: "heading", source: "## Risks" },
  { line: 9, kind: "callout", source: "> [!warning] Phrenic palsy" },
  { line: 11, kind: "table", source: "| a | b |\n|---|---|\n| 1 | 2 |" },
];
const artefacts = [
  { id: "h1", line: 3, kind: "highlight", text: "ulnar" },
  { id: "c1", line: 3, kind: "card", text: "Which nerve is spared?" },
  { id: "c2", line: 4, kind: "card", text: "Second card" },
  { id: "n1", line: 9, kind: "note", text: "Check SpO2" },
];
const layout = layoutExplode(parts, artefacts, "kind");
const onScreen = (viewport, rect) => ({ x: rect.x * viewport.zoom + viewport.x, y: rect.y * viewport.zoom + viewport.y, w: rect.w * viewport.zoom, h: rect.h * viewport.zoom });
const inside = (box, size) => box.x >= -0.5 && box.y >= -0.5 && box.x + box.w <= size.w + 0.5 && box.y + box.h <= size.h + 0.5;

test("block kinds come from the editor node", () => {
  assert.equal(partKind("heading_open", "# A"), "heading");
  assert.equal(partKind("paragraph_open", "![x](a.png)"), "image");
  assert.equal(partKind("paragraph_open", "![label](assets/a.png){width=240 float=right}"), "image");
  assert.equal(partKind("paragraph_open", "![a \\[b\\]](a.png){width=200}"), "image");
  assert.equal(partKind("paragraph_open", "![[diagram.png]]"), "image");
  assert.equal(partKind("paragraph_open", "![[diagram.webp#center|300]]{float=left}"), "image");
  assert.equal(partKind("paragraph_open", "![[Note]]"), "text");
  assert.equal(partKind("paragraph_open", "![[Note#Section.png]]"), "text");
  assert.equal(partKind("paragraph_open", "![[file.base]]"), "text");
  assert.equal(partKind("paragraph_open", "![[lecture.m4a]]"), "text");
  assert.equal(partKind("paragraph_open", "![[clip.mp4]]"), "text");
  assert.equal(partKind("paragraph_open", "![x](a.png){not-an-attr}"), "text");
  assert.equal(partKind("paragraph_open", "![x](a.png){width=200} extra"), "text");
  assert.equal(partKind("paragraph_open", "Text ![x](a.png) more"), "text");
  assert.equal(partKind("blockquote_open", "> [!warning] Red flag"), "callout");
  assert.equal(partKind("blockquote_open", "> quote"), "text");
  assert.equal(partKind("table_open", "|a|"), "table");
  assert.equal(partKind("frontmatter", "---\na: 1\n---"), undefined);
  assert.equal(partKind("paragraph_open", "   "), undefined);
});

test("Fold marks become artefacts; unplaced marks stay in their tray", () => {
  assert.deepEqual(artefactFrom({ id: "h", kind: "highlight", line: 3, quote: "ulnar", colour: "amber" }), { id: "h", line: 3, kind: "highlight", text: "ulnar", colour: "amber" });
  assert.equal(artefactFrom({ id: "i", kind: "ink", line: 2, ink: { color: "#f00" } }).colour, "#f00");
  assert.equal(artefactFrom({ id: "s", kind: "sticky", line: 2, text: "x" }).kind, "note");
  assert.equal(artefactFrom({ id: "m", kind: "magnet", type: "image", line: 2 }).kind, "drawing");
  assert.equal(artefactFrom({ id: "q", kind: "magnet", type: "question", line: 2 }).kind, "question");
  assert.equal(artefactFrom({ id: "o", kind: "magnet", line: null }), undefined);
});

test("artefacts dock by kind: practice right, reference left; the dial overrides", () => {
  assert.equal(sideFor("card", "kind"), "right");
  assert.equal(sideFor("note", "kind"), "right");
  assert.equal(sideFor("highlight", "kind"), "left");
  assert.equal(sideFor("clip", "kind"), "left");
  assert.equal(sideFor("highlight", "right"), "right");
  assert.equal(sideFor("card", "left"), "left");
  assert.deepEqual([nextSideMode("kind"), nextSideMode("right"), nextSideMode("left")], ["right", "left", "kind"]);
  const card = layout.artefacts.find(item => item.id === "a:c1"), mark = layout.artefacts.find(item => item.id === "a:h1");
  assert.ok(card.x >= explodeSizes.column, "card right of the page");
  assert.ok(mark.x + mark.w <= 0, "highlight left of the page");
});

test("the page explodes in reading order; artefacts sit at their part and never cross", () => {
  const ys = layout.parts.map(part => part.y);
  assert.deepEqual(ys, [...ys].sort((left, right) => left - right));
  const text = layout.parts.find(part => part.line === 3), [first, second] = layout.artefacts.filter(item => item.side === "right");
  assert.equal(first.y, text.y, "first card level with its block");
  assert.ok(second.y >= first.y + first.h, "the next card stacks below, not over");
  assert.deepEqual(layout.order.slice(0, 5), ["p:1", "p:3", "a:h1", "a:c1", "a:c2"]);
  assert.equal(layout.sections.length, 2);
  const risks = layout.parts.find(part => part.line === 7), image = layout.parts.find(part => part.line === 5);
  assert.ok(risks.y - (image.y + image.h) >= explodeSizes.sectionGap, "sections pull apart wider than blocks");
  // Measured sizes replace the estimate.
  const measured = layoutExplode(parts, artefacts, "kind", new Map([["p:3", { w: 680, h: 300 }]]));
  assert.equal(measured.parts.find(part => part.line === 3).h, 300);
});

test("per-kind zoom: text at reading size, a mark fills a third, a card fits, a picture fits whole", () => {
  const text = layout.parts.find(part => part.kind === "text");
  const read = frameFor(text, "text", view, layout.world);
  assert.equal(read.zoom, explodeSizes.read, "body text at 16 px");
  assert.ok(inside(onScreen(read, text), view));

  const mark = layout.artefacts.find(item => item.kind === "highlight");
  const third = frameFor(mark, "highlight", view, layout.world), box = onScreen(third, mark);
  assert.ok(Math.abs(Math.max(box.w / view.w, box.h / view.h) - 1 / 3) < 0.01, `mark fills ${box.w / view.w} x ${box.h / view.h}`);

  const card = layout.artefacts.find(item => item.kind === "card");
  const fit = frameFor(card, "card", view, layout.world), cardBox = onScreen(fit, card);
  assert.ok(inside(cardBox, view));
  assert.ok(cardBox.h >= view.h * 0.69 || cardBox.w >= view.w * 0.69 || fit.zoom === explodeSizes.cardZoom, "card fills the view with a margin");
  const sticky = layout.artefacts.find(item => item.kind === "note");
  assert.equal(frameFor(sticky, "note", view, layout.world).zoom, frameFor({ ...sticky }, "card", view, layout.world).zoom, "a note artefact zooms like a card, not like the whole note");

  const image = layout.parts.find(part => part.kind === "image");
  const whole = frameFor(image, "image", view, layout.world), imageBox = onScreen(whole, image);
  assert.ok(inside(imageBox, view));
  assert.ok(Math.abs(Math.max(imageBox.w / view.w, imageBox.h / view.h) - 0.88) < 0.01);
});

test("narrow view: text fits the width instead of overflowing", () => {
  const narrow = { w: 500, h: 800 }, text = layout.parts.find(part => part.kind === "text");
  const read = frameFor(text, "text", narrow, layout.world);
  assert.ok(read.zoom < 1);
  assert.ok(inside(onScreen(read, text), narrow));
});

test("a tall block frames its top, not its middle", () => {
  const tall = layoutExplode([{ line: 1, kind: "text", source: "x" }], [], "kind", new Map([["p:1", { w: 680, h: 4000 }]]));
  const read = frameFor(tall.parts[0], "text", view, tall.world);
  assert.equal(read.zoom, 1);
  assert.equal(read.y, explodeSizes.frame - tall.parts[0].y);
});

test("a tall block reads page by page: every line reached at reading zoom, then on to the next stop", () => {
  const tall = layoutExplode([{ line: 1, kind: "list", source: "x" }, { line: 3, kind: "text", source: "y" }], [], "kind", new Map([["p:1", { w: 680, h: 4000 }]]));
  const block = tall.parts[0], pages = pagesFor(block, "list", view, tall.world);
  assert.ok(pages > 1);
  let focus = { level: "element", id: "p:1" }, covered = 0, seen = 0;
  for (; focus.id === "p:1"; focus = stepFocus(tall, focus, 1, view), seen++) {
    const frame = frameFor(block, "list", view, tall.world, focus.page ?? 0), box = onScreen(frame, block);
    assert.equal(frame.zoom, 1, "every page at reading size");
    assert.ok(box.y <= explodeSizes.frame + 0.5 && (-box.y + explodeSizes.frame) / frame.zoom <= covered + 0.5, "no gap between pages");
    covered = (view.h - explodeSizes.frame - box.y) / frame.zoom;
  }
  assert.equal(seen, pages);
  assert.ok(covered >= block.h - 0.5, "the last page shows the block's end");
  assert.equal(focus.id, "p:3");
  assert.deepEqual(stepFocus(tall, focus, -1, view), { level: "element", id: "p:1", page: pages - 1 }, "back lands on the last page");
});

test("a tall table keeps reading size instead of shrinking to fit", () => {
  const tall = layoutExplode([{ line: 1, kind: "table", source: "|a|" }], [], "kind", new Map([["p:1", { w: 680, h: 1200 }]]));
  assert.equal(frameFor(tall.parts[0], "table", view, tall.world).zoom, 1);
  assert.ok(pagesFor(tall.parts[0], "table", view, tall.world) > 1);
});

test("fitted kinds do not spuriously paginate on shorter panes, and resized page indices clamp", () => {
  const short = { w: 1200, h: 500 };
  const doc = layoutExplode(
    [{ line: 1, kind: "image", source: "![x](a.png)" }, { line: 3, kind: "table", source: "|a|" }, { line: 5, kind: "text", source: "next" }],
    [],
    "kind",
    new Map([["p:1", { w: 680, h: 500 }], ["p:3", { w: 680, h: 400 }], ["p:5", { w: 680, h: 1200 }]]),
  );
  const img = doc.parts[0], tbl = doc.parts[1], tail = doc.parts[2];
  assert.equal(pagesFor(img, "image", short, doc.world), 1);
  const imgBox = onScreen(frameFor(img, "image", short, doc.world), img);
  assert.ok(inside(imgBox, short));
  assert.ok(Math.abs(imgBox.y + imgBox.h / 2 - short.h / 2) < 1);
  assert.deepEqual(stepFocus(doc, { level: "element", id: "p:1" }, 1, short), { level: "element", id: "p:3" });

  assert.equal(pagesFor(tbl, "table", short, doc.world), 1);
  const tblBox = onScreen(frameFor(tbl, "table", short, doc.world), tbl);
  assert.ok(inside(tblBox, short));
  assert.ok(Math.abs(tblBox.y + tblBox.h / 2 - short.h / 2) < 1);

  const compact = { w: 1200, h: 350 };
  const section = frameFocus(layout, { level: "section", section: 0 }, compact);
  assert.ok(inside(onScreen(section.viewport, section.rect), compact));
  const whole = frameFocus(layout, { level: "note" }, compact);
  assert.ok(inside(onScreen(whole.viewport, whole.rect), compact));

  assert.equal(pagesFor(tail, "text", view, doc.world), 2);
  assert.deepEqual(stepFocus(doc, { level: "element", id: "p:5", page: 5 }, -1, view), { level: "element", id: "p:5" });
  const taller = { w: 1200, h: 1400 };
  assert.equal(pagesFor(tail, "text", taller, doc.world), 1);
  assert.deepEqual(stepFocus(doc, { level: "element", id: "p:5", page: 5 }, -1, taller), { level: "element", id: "p:3" });
});

test("bounded world: zoom never below the whole note, view never past an edge", () => {
  const floor = minZoom(layout.world, view);
  const note = frameFocus(layout, { level: "note" }, view).viewport;
  assert.ok(note.zoom >= floor);
  const far = clampViewport({ x: 99_999, y: -99_999, zoom: 1 }, layout.world, view);
  assert.ok(far.x <= -layout.world.x, "not past the left edge");
  assert.ok(far.y >= view.h - (layout.world.y + layout.world.h), "not past the bottom edge");
});

test("snap stops: arrows walk reading order, zooming out climbs element → section → note and back", () => {
  let focus = stepFocus(layout, { level: "note" }, 1, view);
  assert.deepEqual(focus, { level: "element", id: "p:1" });
  focus = stepFocus(layout, focus, 1, view);
  assert.equal(focus.id, "p:3");
  focus = stepFocus(layout, focus, 1, view);
  assert.equal(focus.id, "a:h1");
  assert.equal(stepFocus(layout, { level: "element", id: "p:1" }, -1, view).id, "p:1", "stops at the first");
  const out = zoomFocus(layout, focus, true);
  assert.equal(out.level, "section");
  assert.equal(out.section, 0);
  const map = zoomFocus(layout, out, true);
  assert.equal(map.level, "note");
  assert.equal(zoomFocus(layout, map, true).level, "note", "no zoom past the map");
  assert.equal(zoomFocus(layout, zoomFocus(layout, map, false), false).id, "a:h1", "back in to the same element");
  const section = frameFocus(layout, { level: "section", section: 1 }, view);
  assert.ok(inside(onScreen(section.viewport, section.rect), view));
});

test("a card keeps both sides, ink keeps its strokes, a footnote is a part, and no card is named after its kind", () => {
  assert.equal(partKind("footnote_definition", "[^1]: Daily."), "text");
  const card = artefactFrom({ id: "c", kind: "magnet", type: "card", line: 3, text: "Dose?", question: "Dose?", answer: "40 mg" });
  assert.deepEqual([card.text, card.question, card.answer], [undefined, "Dose?", "40 mg"]);
  const layout = layoutExplode(parts, [card,
    { id: "i", line: 3, kind: "ink", points: [[0.1, 0.2, 0.5], [0.5, 0.6, 0.5]], size: 4 },
    { id: "d", line: 3, kind: "drawing" }], "kind");
  const nodes = explodeToCanvas(layout, "ward.md", undefined, new Map([["a:i", { file: "ward files/ink.svg", width: 120, height: 60 }]])).canvas.nodes;
  assert.equal(nodes.find(node => node.file)?.file, "ward files/ink.svg");
  const words = nodes.map(node => node.text);
  assert.ok(words.includes("Dose?\n\n40 mg"));
  assert.ok(!words.includes("drawing") && !words.includes("ink"));
});

test("a board made before marks showed their words keeps its old cards as they are", () => {
  const old = (id, key, text) => ({ id, type: "text", text, x: 40, y: 400, width: 200, height: 100, color: "3", "x-omarkie-explode-id": key });
  const existing = { nodes: [old("ink-card", "a:i", "ink"), old("dose-card", "a:c", "Dose")], edges: [] };
  const layout = layoutExplode(parts, [{ id: "c", line: 3, kind: "card", question: "Dose?", answer: "40 mg" },
    { id: "i", line: 3, kind: "ink", points: [[0.1, 0.2, 0.5], [0.5, 0.6, 0.5]], size: 4 }], "kind");
  const nodes = explodeToCanvas(layout, "ward.md", structuredClone(existing)).canvas.nodes;
  for (const card of existing.nodes) assert.deepEqual(nodes.find(node => node.id === card.id), card);
  assert.equal(nodes.filter(node => ["a:i", "a:c"].includes(node["x-omarkie-explode-id"])).length, 2, "no twin beside an old card");
});

// A paragraph of two lines, each word 40 px wide and 20 px tall, lines 30 px apart.
const wordsOn = (lines, top = 0) => lines.flatMap((line, row) => line.split(" ").map((text, at) => ({ text, gap: true, x: at * 50, y: top + row * 30, w: 40, h: 20 })));
const stroke = (id, points, line = 3) => ({ id, stroke: id.replace(/:\d+$/u, ""), line, size: 4, colour: "#b42318", points: points.map(([x, y]) => [x, y, 0.5]) });
const across = (id, from, to, y, line) => stroke(id, [[from, y], [(from + to) / 2, y], [to, y]], line);
const inkOf = (strokes, words) => ({ strokes: new Map(strokes.map(item => [item.id, item])), words: new Map(words) });

test("ink is named by the words it marks: under, on, around, beside, or none", () => {
  const words = wordsOn(["Wait five minutes before", "the second dose now"]);
  assert.deepEqual(inkWords([across("u", 0, 140, 23)], words), { how: "under", words: "Wait five minutes" });
  assert.deepEqual(inkWords([across("s", 50, 140, 40)], words), { how: "on", words: "second dose" });
  const ring = Array.from({ length: 25 }, (_, at) => [120 + 32 * Math.cos(at * Math.PI / 12), 10 + 14 * Math.sin(at * Math.PI / 12)]);
  assert.deepEqual(inkWords([stroke("r", ring)], words), { how: "on", words: "minutes" });
  assert.deepEqual(inkWords([stroke("m", [[215, 32], [215, 48]])], words), { how: "beside", words: "the second dose now" });
  assert.equal(inkWords([across("f", 0, 140, 300)], words), undefined);
});

test("strokes that belong together make one card, and each keeps a card of its own on request", () => {
  const a = across("a:0", 0, 60, 23), b = across("b:0", 70, 140, 23), far = across("c:0", 0, 60, 200), next = across("d:0", 0, 60, 24, 9), piece = across("c:1", 0, 60, 24, 9);
  assert.deepEqual(groupStrokes([a, b, far, next]).map(group => group.map(item => item.id)), [["a:0", "b:0"], ["c:0"], ["d:0"]]);
  assert.deepEqual(groupStrokes([far, piece]).map(group => group.map(item => item.id)), [["c:0", "c:1"]], "a stroke across paragraphs stays whole");

  const marks = [a, b, far].map(({ id, line }) => ({ id, line, kind: "ink", points: [[0, 0, 0.5], [1, 1, 0.5]] }));
  const note = { id: "n", line: 3, kind: "note", text: "Check" }, lost = { id: "z:0", line: 3, kind: "ink" };
  const page = inkOf([a, b, far], [[3, wordsOn(["Wait five minutes before"])]]);
  const cards = inkCards([marks[0], note, marks[1], marks[2], lost], page, new Set());
  assert.deepEqual(cards.map(card => card.id), ["a:0", "n", "c:0", "z:0"]);
  assert.deepEqual(cards[0].strokes.map(item => item.id), ["a:0", "b:0"]);
  assert.deepEqual(cards[0].marked, { how: "under", words: "Wait five minutes" });
  assert.equal(cards[2].marked, undefined);
  const alone = inkCards(marks, page, new Set(["a:0"]));
  assert.deepEqual(alone.map(card => [card.id, card.group, card.strokes.length]), [["a:0", "a:0", 1], ["b:0", "a:0", 1], ["c:0", undefined, 1]]);

  const shape = inkShape(cards[0], { w: 1, h: 1 });
  assert.equal(shape.svg.match(/<path /g).length, 2, "every stroke is drawn");
  assert.equal(placeName(parts, 11), "Risks");
  assert.equal(placeName([{ line: 2, kind: "text", source: "- **Hold** the [dose](x.md)" }], 2), "Hold the dose");
});

test("a dragged card stays where it is dropped; its section, side and the world follow", () => {
  assert.equal(placeMoved(layout, new Map()), layout);
  const moved = placeMoved(layout, new Map([["a:h1", { x: 3000, y: -500 }]])), card = moved.artefacts.find(item => item.id === "a:h1");
  assert.deepEqual([card.x, card.y, card.side, card.moved], [3000, -500, "right", true]);
  assert.ok(moved.sections[0].x + moved.sections[0].w >= card.x + card.w && moved.sections[0].y <= card.y);
  assert.ok(moved.world.x + moved.world.w > card.x + card.w && moved.world.y < card.y);
  assert.deepEqual(moved.artefacts.filter(item => item.id !== "a:h1"), layout.artefacts.filter(item => item.id !== "a:h1"));
  assert.deepEqual(moved.order, layout.order);
});

test("the mouse pans freely but never loses the note; the wheel zooms at the pointer within limits", () => {
  const free = { zoom: 1, x: 200, y: -300 };
  assert.deepEqual(keepInSight(free, layout, view), free);
  for (const [x, y] of [[1e6, 1e6], [-1e6, -1e6]]) {
    const held = keepInSight({ zoom: 1, x, y }, layout, view), shown = layout.sections.map(section => onScreen(held, section));
    assert.ok(shown.some(box => box.x < view.w && box.x + box.w > 0), "some of the note stays in view");
    assert.ok(shown.some(box => box.y < view.h && box.y + box.h > 0));
  }
  const pointer = { x: 400, y: 250 }, at = viewport => [(pointer.x - viewport.x) / viewport.zoom, (pointer.y - viewport.y) / viewport.zoom];
  const closer = zoomAt(free, pointer, 1.5, 0.2);
  assert.equal(closer.zoom, 1.5);
  at(closer).forEach((value, axis) => assert.ok(Math.abs(value - at(free)[axis]) < 1e-6));
  assert.equal(zoomAt(free, pointer, 1000, 0.2).zoom, explodeSizes.maxZoom);
  assert.equal(zoomAt(free, pointer, 0.0001, 0.2).zoom, 0.2);
});

test("the board gets a dragged card at its place once, and every stroke once", () => {
  const strokes = ["a:0", "b:0"].map(id => across(id, 0, 60, 23));
  const drawn = files => new Map(files.map(id => [id, { file: `ward files/${id.replaceAll(":", "-")}.svg`, width: 120, height: 60 }]));
  const group = strokes => layoutExplode(parts, [{ id: strokes[0].id, line: 3, kind: "ink", strokes }], "kind");
  const first = explodeToCanvas(group(strokes), "ward.md", undefined, drawn(["a:a:0"])).canvas;
  assert.ok(boardMarks(first).has("a:b:0"), "the drawing holds both strokes");
  const again = withNewInk(group([...strokes, across("e:0", 0, 60, 23)]), boardMarks(first));
  assert.deepEqual(again.artefacts.map(item => [item.id, item.strokes.length]), [["a:a:0", 3], ["a:e:0", 1]]);
  const second = explodeToCanvas(again, "ward.md", first, drawn(["a:e:0"])).canvas;
  assert.equal(second.nodes.filter(node => node.file).length, 2);

  // One Board plan: a card dragged in Read starts there on a new board, and a card already on the board never moves.
  const place = canvas => canvas.nodes.find(node => node["x-omarkie-explode-id"] === "a:h1");
  const board = explodeToCanvas(layout, "ward.md").canvas, dragged = placeMoved(layout, new Map([["a:h1", { x: 2000, y: 400 }]]));
  const fresh = place(explodeToCanvas(dragged, "ward.md").canvas);
  assert.deepEqual([fresh.x, fresh.y], [2000, 400]);
  assert.deepEqual(place(explodeToCanvas(dragged, "ward.md", structuredClone(board)).canvas), place(board));
});
