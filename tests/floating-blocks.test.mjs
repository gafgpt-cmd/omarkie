import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { createServer } from "vite";
import { floating, flingSpeed, marginSpot, tileBoxes, tileFields, tileFromMagnet } from "../src/glass/tile-model.ts";
import { layoutExplode } from "../src/components/explode/explode-model.ts";

let server, glassToolTopic, helpTopics;
before(async () => {
  server = await createServer({ configFile: false, appType: "custom", server: { middlewareMode: true, watch: null, ws: false }, optimizeDeps: { noDiscovery: true } });
  ({ glassToolTopic, helpTopics } = await server.ssrLoadModule("/src/help/help-topics.ts"));
});
after(async () => { await server?.close(); });

const column = { left: 200, right: 800 }, page = { width: 1200 };
const piece = { x: 200, y: 300, w: 300, h: 60 };

test("a flung block parks in the margin with room, never over the text column", () => {
  const right = marginSpot(piece, piece, column, page, [], 1);
  assert.equal(piece.x + right.dx, 816);
  assert.equal(right.dy, 0);
  const left = marginSpot({ ...piece, w: 150 }, piece, column, page, [], -1);
  assert.equal(piece.x + left.dx + 150, 184);
  // No room on the asked side: the other side wins.
  const narrow = marginSpot({ ...piece, w: 300 }, piece, { left: 100, right: 800 }, page, [], -1);
  assert.equal(piece.x + narrow.dx, 816);
});

test("a block wider than the margin is narrowed to fit it, never under 160 px", () => {
  const wide = marginSpot({ ...piece, w: 600 }, { ...piece, w: 600 }, column, page, [], 1);
  assert.equal(piece.x + wide.dx, 816);
  assert.equal(600 + wide.dw, 1200 - 800 - 16);
  const tiny = marginSpot({ ...piece, w: 600 }, { ...piece, w: 600 }, { left: 40, right: 1150 }, page, [], 1);
  assert.equal(600 + tiny.dw, 160);
});

test("a fast release flings; a pointer that rested first places exactly", () => {
  const throwing = [{ x: 0, y: 0, t: 1000 }, { x: 120, y: 0, t: 1040 }, { x: 260, y: 10, t: 1080 }];
  assert.ok(flingSpeed(throwing, 1090) > 1.1);
  assert.equal(flingSpeed(throwing, 1400), 0);
  const slow = [{ x: 0, y: 0, t: 1000 }, { x: 40, y: 0, t: 1100 }, { x: 80, y: 0, t: 1200 }];
  assert.ok(flingSpeed(slow, 1210) < 1.1);
});

test("parked blocks stack down the margin instead of covering each other", () => {
  const first = { x: 816, y: 300, w: 300, h: 60 };
  const spot = marginSpot(piece, piece, column, page, [first], 1);
  assert.equal(piece.y + spot.dy, 368);
});

test("a copy tile keeps its copy flag through the journal and stays floating", () => {
  const anchor = { landmarks: [{ kind: "block", block: "Alpha", headings: [], line: 3 }] };
  const tile = { id: "t-1", anchor, dx: 40, dy: 10, dw: 0, dh: 0, rotate: 0, fuse: false, copy: true };
  const back = tileFromMagnet({ id: "t-1", fields: tileFields(tile) });
  assert.equal(back?.copy, true);
  const boxes = tileBoxes([{ line: 3, x: 40, y: 100, w: 600, h: 40 }], new Map([[3, back]]));
  assert.equal(boxes[0].copy, true);
  assert.equal(floating(boxes[0]), true);
  assert.equal(floating({ ...boxes[0], dx: 0, dy: 0 }), false);
});

test("Explode starts a floated block where the reader put it, others keep the flow", () => {
  const parts = [
    { line: 1, kind: "text", source: "Alpha." },
    { line: 3, kind: "text", source: "Beta.", float: { dx: 420, dy: -30 } },
    { line: 5, kind: "text", source: "Gamma." },
  ];
  const plain = layoutExplode(parts.map(({ float, ...part }) => part), [], "kind");
  const kept = layoutExplode(parts, [], "kind");
  const at = (layout, line) => layout.parts.find(part => part.line === line);
  assert.equal(at(kept, 3).x, at(plain, 3).x + 420);
  assert.equal(at(kept, 3).y, at(plain, 3).y - 30);
  assert.equal(at(kept, 5).y, at(plain, 5).y);
  assert.equal(at(kept, 1).x, at(plain, 1).x);
});

const sources = dir => readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
  entry.isDirectory() ? sources(join(dir, entry.name)) : /\.tsx?$/.test(entry.name) ? [join(dir, entry.name)] : []);
const code = sources("src").filter(file => !file.endsWith("help-topics.ts")).map(file => readFileSync(file, "utf8")).join("\n");

test("every help topic has a ? in the app and every jump target exists in the code", () => {
  const tools = new Set(["select", "sticky", "ink", "pen", "tile", "card", "image", "text"].map(glassToolTopic));
  const orphan = helpTopics().map(topic => topic.id).filter(id => !tools.has(id) && !new RegExp(`["'\`]${id}["'\`]`).test(code));
  assert.deepEqual(orphan, []);
  // The Study bar's More panel draws one ? per topic of its list.
  const listed = JSON.parse(code.match(/className="study-more-help"[^>]*>\{(\[[^\]]+\])\.map/)[1]);
  assert.deepEqual(listed, ["learning", "incremental", "test-me", "live-render"]);
  assert.ok((code.match(/<HelpButton topic=(?!\{topic\})/g) ?? []).length + listed.length >= 27);
  for (const topic of helpTopics()) for (const selector of topic.goto?.path ?? []) {
    const hook = selector.match(/\[(data-[\w-]+)|\.([\w-]+)/);
    assert.ok(hook, `${topic.id}: ${selector}`);
    const name = hook[1] ?? hook[2], value = selector.match(/='([^']+)'/)?.[1];
    assert.ok(code.includes(value ?? name), `${topic.id}: ${selector} not in src`);
  }
});

test("question makers say who does the work, what they need and where to go", () => {
  for (const id of ["generate", "mimic", "tutor", "test-me"]) {
    const topic = helpTopics().find(each => each.id === id);
    assert.ok(topic?.who, id);
    assert.ok(topic.needs && topic.goto?.path.length, `${id} needs + goto`);
  }
  assert.deepEqual(helpTopics().find(topic => topic.id === "floating")?.keys, ["shift", "alt", "ctrl", "esc", "arrows"]);
});
