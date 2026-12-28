import assert from "node:assert/strict";
import { test } from "node:test";
import { canvasLimits, parseCanvas, serializeCanvas } from "../shared/json-canvas.mjs";
import { estudioMarkdown } from "../shared/fold-export.mjs";
import { ESTUDIO_BLOCKS } from "../shared/fold-format.mjs";
import { openSpot, placeStudySheet, studySource } from "../src/components/study-canvas.ts";

const card = { file: "Lecture/Lock.md", text: "# Lock · Estudio\n\n> AI · fixture\n\nCheck the gate." };

test("study cards round-trip as portable Markdown; re-adding does not replace a moved or edited snapshot", () => {
  const first = placeStudySheet({ nodes: [], edges: [] }, card);
  const saved = parseCanvas(serializeCanvas(first.canvas));
  assert.deepEqual(saved.issues, []);
  const [node] = saved.canvas.nodes;
  assert.equal(node.type, "text");
  assert.equal(node.text, card.text);
  assert.equal(studySource(node), card.file);
  node.x = -400;
  node.text += "\n\nMy cue.";
  const repeat = placeStudySheet(saved.canvas, { ...card, text: "New sheet" });
  assert.equal(repeat.canvas, saved.canvas);
  assert.equal(repeat.id, first.id);
  assert.equal(repeat.canvas.nodes[0].x, -400);
  assert.match(repeat.canvas.nodes[0].text, /My cue/);
});

test("a short study sheet does not take up the same space as a full sheet", () => {
  const first = placeStudySheet({}, card);
  const second = placeStudySheet(first.canvas, { file: "Full.md", text: card.text.repeat(20) });
  const [short, full] = second.canvas.nodes;
  assert.ok(short.height < full.height && full.height <= 540);
  assert.ok(full.x >= short.x + short.width);
  assert.equal(full.y, short.y);
});

test("study cards settle in free lanes without overlapping groups or altering existing board data", () => {
  const group = { id: "group", type: "group", x: -40, y: -20, width: 480, height: 400 };
  const original = { nodes: [group], edges: [], custom: { kept: true } };
  const one = placeStudySheet(original, card);
  const two = placeStudySheet(one.canvas, { ...card, file: "Other/Lock.md" });
  const three = placeStudySheet(two.canvas, { ...card, file: "Third.md" });
  const [unchanged, a, b, c] = three.canvas.nodes;
  assert.equal(unchanged, group);
  assert.equal(three.canvas.custom, original.custom);
  assert.ok(a.x >= group.x + group.width && b.x >= a.x + a.width);
  assert.equal(c.x, a.x);
  assert.ok(c.y >= a.y + a.height && c.y < group.y + group.height);
  assert.equal(new Set(three.canvas.nodes.map(node => node.id)).size, 4);
  assert.throws(() => placeStudySheet({ nodes: [{ ...group, x: 0, width: 2000, y: canvasLimits.coordinate }] }, card), /no room/);
});

test("canvas Markdown retains localized headings, flow branches, and quoted author evidence", () => {
  const part = { ...Object.fromEntries(ESTUDIO_BLOCKS.map(key => [key, []])), checks: { dropped: [] } };
  const evidence = (text, start = 0) => [{ elementId: "source", start, end: start + text.length, quote: text }];
  const point = (id, text) => ({ id, text, evidence: evidence(text) });
  const lock = point("lock", "Close the gate.");
  part.oneLiner = { ...lock, stars: 2 };
  part.flujo = [{ title: "Lock", nodes: [lock, point("ready", "Let the boat pass."), point("wait", "Signal the boat to wait."), point("log", "Log the crossing.")],
    edges: [{ from: "lock", to: "ready", label: "Clear" }, { from: "lock", to: "wait", label: "Blocked" }] }];
  const markdown = estudioMarkdown("Lock [east]", { estudio: part, meta: { model: "fixture" } }, false,
    { canvasLabel: key => ({ AI: "IA", Flow: "Flujo" })[key] ?? key });
  assert.match(markdown, /# Lock \\\[east\\\] · Estudio\n\n> IA · Payload · fixture/);
  assert.match(markdown, /## Flujo · Lock/);
  assert.match(markdown, /Close the gate\.\[\^e1\] → Let the boat pass\.\[\^e2\] · Clear/);
  assert.match(markdown, /Close the gate\.\[\^e1\] → Signal the boat to wait\.\[\^e3\] · Blocked/);
  assert.match(markdown, /- Log the crossing\.\[\^e4\]/);
  assert.match(markdown, /\[\^e1\]: Close the gate\./);
  assert.doesNotMatch(markdown, /```mermaid/);
});

test("new cards open on the nearest free spot: never on a card, never inside its margin", () => {
  const size = { width: 260, height: 140 };
  assert.deepEqual(openSpot({ nodes: [], edges: [] }, { x: 0, y: 0, ...size }), { x: 0, y: 0 });
  let canvas = { nodes: [], edges: [] };
  for (let index = 0; index < 6; index++) {
    const spot = openSpot(canvas, { x: 0, y: 0, ...size });
    canvas = { ...canvas, nodes: [...canvas.nodes, { id: `n${index}`, type: "text", text: "", ...spot, ...size }] };
  }
  const gap = canvasLimits.grid;
  for (const [i, a] of canvas.nodes.entries()) for (const b of canvas.nodes.slice(i + 1))
    assert.ok(a.x + a.width + gap <= b.x || b.x + b.width + gap <= a.x || a.y + a.height + gap <= b.y || b.y + b.height + gap <= a.y, `${a.id} and ${b.id} keep apart`);
  const group = { nodes: [{ id: "g", type: "group", x: -400, y: -400, width: 800, height: 800 }], edges: [] };
  assert.deepEqual(openSpot(group, { x: 0, y: 0, ...size }), { x: 0, y: 0 }, "a group frame is not in the way");
});

test("a card added at the edge of the view lands fully inside it, clear of the board tools", () => {
  const size = { width: 260, height: 140 }, within = { x: 0, y: 0, width: 1000, height: 700 };
  const toolbar = { x: 0, y: 0, width: 480, height: 50 }, minimap = { x: 780, y: 540, width: 220, height: 160 };
  const view = { within, avoid: [toolbar, minimap] };
  const inside = spot => spot.x >= within.x && spot.y >= within.y && spot.x + size.width <= within.x + within.width && spot.y + size.height <= within.y + within.height;
  const clearOf = (spot, rect) => spot.x >= rect.x + rect.width || rect.x >= spot.x + size.width || spot.y >= rect.y + rect.height || rect.y >= spot.y + size.height;
  for (const wanted of [{ x: -110, y: -50 }, { x: 860, y: 620 }, { x: 100, y: 0 }, { x: -200, y: 640 }]) {
    const spot = openSpot({ nodes: [], edges: [] }, { ...wanted, ...size }, view);
    assert.ok(inside(spot), `${JSON.stringify(wanted)} -> ${JSON.stringify(spot)} stays in view`);
    assert.ok(clearOf(spot, toolbar) && clearOf(spot, minimap), `${JSON.stringify(spot)} clears the tools`);
  }
  assert.deepEqual(openSpot({ nodes: [], edges: [] }, { x: 400, y: 300, ...size }, view), { x: 400, y: 300 }, "a free spot in view stays where it was asked");
  const tiny = { within: { x: 0, y: 0, width: 100, height: 100 }, avoid: [] };
  assert.deepEqual(openSpot({ nodes: [], edges: [] }, { x: 400, y: 300, ...size }, tiny), { x: 400, y: 300 }, "a view smaller than the card keeps the asked spot");
  const full = { nodes: [{ id: "big", type: "text", text: "", x: -100, y: -100, width: 1200, height: 900 }], edges: [] };
  const outside = openSpot(full, { x: 400, y: 300, ...size }, view);
  assert.ok(!inside(outside) && clearOf(outside, full.nodes[0]), "a full view sends the card to the nearest free spot outside it");
});

// The board's own rule: what sits in an open note's box is a part of that note.
test("a card added while a note is open lands wholly inside it or wholly off it", () => {
  const size = { width: 280, height: 160 };
  const canvas = { nodes: [
    { id: "note", type: "group", label: "Kidney", x: 0, y: 0, width: 800, height: 900, "x-omarkie-note": "kidney.md" },
    { id: "part", type: "text", text: "Creatinine may rise early.", x: 40, y: 60, width: 280, height: 80 },
    { id: "clue", type: "text", text: "From the lecture", x: 40, y: 400, width: 280, height: 160, "x-omarkie-scrap": true },
  ], edges: [] };
  const inside = ({ x, y }) => x >= 0 && y >= 0 && x + size.width <= 800 && y + size.height <= 900;
  const off = ({ x, y }) => x >= 800 || y >= 900 || x + size.width <= 0 || y + size.height <= 0;
  for (const wanted of [{ x: 40, y: 60 }, { x: 640, y: 300 }]) {
    const spot = openSpot(canvas, { ...wanted, ...size });
    assert.ok(inside(spot), `${JSON.stringify(wanted)}, centred in the note, lands across its edge at ${JSON.stringify(spot)}`);
  }
  for (const wanted of [{ x: 680, y: 300 }, { x: -200, y: 300 }]) {
    const spot = openSpot(canvas, { ...wanted, ...size });
    assert.ok(off(spot), `${JSON.stringify(wanted)}, centred beside the note, lands across its edge at ${JSON.stringify(spot)}`);
  }
  assert.deepEqual(openSpot(canvas, { x: 40, y: 400, ...size }), { x: 40, y: 400 }, "a scrap is not in the way");
});
