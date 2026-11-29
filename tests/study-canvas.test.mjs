import assert from "node:assert/strict";
import { test } from "node:test";
import { canvasLimits, parseCanvas, serializeCanvas } from "../shared/json-canvas.mjs";
import { estudioMarkdown } from "../shared/fold-export.mjs";
import { ESTUDIO_BLOCKS } from "../shared/fold-format.mjs";
import { placeStudySheet, studySource } from "../src/components/study-canvas.ts";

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
