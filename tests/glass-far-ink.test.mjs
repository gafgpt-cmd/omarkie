import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import react from "@vitejs/plugin-react";
import fc from "fast-check";
import { JSDOM } from "jsdom";
import { createServer } from "vite";
import { GlassService } from "../electron/glass-service.mjs";
import { inkSvg } from "../shared/glass-merge.mjs";
import { inkLimits, validInkPart, validInkParts } from "../shared/ink-core.mjs";

let server, model, explode;
const scratch = [];
before(async () => {
  server = await createServer({
    configFile: false, plugins: [react()], appType: "custom",
    server: { middlewareMode: true, watch: null }, optimizeDeps: { noDiscovery: true },
  });
  model = await server.ssrLoadModule("/src/glass/ink-model.ts");
  explode = await server.ssrLoadModule("/src/components/explode/explode-model.ts");
});
after(async () => {
  await server?.close();
  for (const root of scratch) await rm(root, { recursive: true, force: true });
});

const text = "The heart has four chambers.";
// A short note on a 1440 × 900 page: a heading and one line of text, nothing below.
const oneLine = { left: 565, top: 130, width: 580, height: 28 };
const sized = (element, box) => { element.getBoundingClientRect = () => ({ ...box, right: box.left + box.width, bottom: box.top + box.height, toJSON: () => box }); };
function shortNote(box = oneLine) {
  const { document } = new JSDOM(`<!doctype html><body><h1>Lecture notes</h1><p>${text}</p></body>`).window;
  const [title, paragraph] = [document.querySelector("h1"), document.querySelector("p")];
  sized(title, { left: 565, top: 70, width: 580, height: 46 });
  sized(paragraph, box);
  return { paragraph, blocks: [
    { block: "# Lecture notes", headings: [], line: 1, kind: "heading", element: title },
    { block: text, headings: ["Lecture notes"], line: 3, kind: "paragraph", element: paragraph },
  ] };
}
const split = (note, points) => model.splitStroke(points.map(([x, y]) => ({ x, y, pressure: 0.5 })), model.liveBoxes(note.blocks), note.blocks);
const place = (note, parts) => {
  const { placed, orphans } = model.placeInk([{ id: "m-ink", tool: "pen", color: "#24292f", size: 4, parts }], note.blocks, { left: 0, top: 0 });
  assert.equal(orphans, 0);
  return placed.flatMap(item => item.points.map(([x, y]) => [item.x + x, item.y + y]));
};
const near = (seen, wanted, within, message) => {
  assert.equal(seen.length, wanted.length);
  seen.forEach((point, index) => assert.ok(Math.hypot(point[0] - wanted[index][0], point[1] - wanted[index][1]) <= within, `${message}: ${point} is not ${wanted[index]}`));
};
const far = [[300, 500], [420, 640], [900, 880], [1400, 700]];

test("ink drawn anywhere on a short note's page is accepted and comes back where it was drawn", () => {
  const note = shortNote();
  fc.assert(fc.property(
    fc.array(fc.tuple(fc.double({ min: 0, max: 7680, noNaN: true }), fc.double({ min: 0, max: 4320, noNaN: true })), { minLength: 1, maxLength: 12 }),
    points => {
      const parts = split(note, points);
      assert.ok(validInkParts(parts), "the journal takes every stroke the page can hold");
      // A crossing sample is stored in both parts it joins.
      const seen = place(note, parts);
      for (const point of points) assert.ok(seen.some(([x, y]) => Math.hypot(x - point[0], y - point[1]) < 0.5), `${point} came back elsewhere`);
    },
  ), { seed: 0x5eed2026, numRuns: 300 });
});

test("far ink keeps its shape when the text wraps, and its distance from the sides when the text narrows", () => {
  const parts = split(shortNote(), far);
  assert.equal(parts.length, 1);
  assert.deepEqual(parts[0].drawn, [580, 28]);
  const wrapped = { left: 565, top: 130, width: 580, height: 112 };
  near(place(shortNote(wrapped), parts), far.map(([x, y]) => [x, y + 84]), 0.5, "three more lines push the ink down by three lines");
  // Left of the text the ink holds on to the left edge, right of it to the right edge.
  const narrow = place(shortNote({ ...oneLine, width: 380 }), parts);
  near([narrow[0], narrow[3]], [far[0], [far[3][0] - 200, far[3][1]]], 0.5, "a narrower text");
});

test("ink inside its box is stored as before and still stretches with the text", () => {
  const drawn = [[600, 140], [900, 150]];
  const [part] = split(shortNote(), drawn);
  assert.equal("drawn" in part, false);
  near(place(shortNote({ left: 565, top: 130, width: 290, height: 56 }), [part]), [[582.5, 150], [732.5, 170]], 0.5, "half as wide, twice as tall");
  // A stroke saved by an earlier version a little outside its box has no size to go by.
  const old = { box: { kind: "block" }, anchor: part.anchor, points: [[0.5, 3, 0.5]] };
  near(place(shortNote(), [old]), [[855, 214]], 0.01, "an older stroke");
});

test("a stroke over more parts than a mark can hold keeps its end", () => {
  const { document } = new JSDOM(`<!doctype html><body>${"<p>Line</p>".repeat(40)}</body>`).window;
  const blocks = [...document.querySelectorAll("p")].map((element, index) => {
    sized(element, { left: 100, top: 40 * index, width: 400, height: 40 });
    return { block: "Line", headings: [], line: index + 1, kind: "paragraph", element };
  });
  const points = Array.from({ length: 40 }, (_, index) => [200, 40 * index + 20]);
  const parts = split({ blocks }, points);
  assert.equal(parts.length, inkLimits.parts);
  assert.ok(validInkParts(parts));
  const [, y] = parts.at(-1).points.at(-1);
  const top = 40 * (inkLimits.parts - 1);
  assert.ok(Math.abs(top + y * 40 - 1580) < 0.5, "the last sample is still on the page");
});

test("ink is not tied to a block that is not shown", () => {
  const note = shortNote();
  sized(note.blocks[0].element, { left: 0, top: 0, width: 0, height: 0 });
  const parts = split(note, [[4, 4], [8, 8]]);
  const { placed } = model.placeInk([{ id: "m-ink", tool: "pen", color: "#24292f", size: 4, parts }], note.blocks, { left: 0, top: 0 });
  assert.deepEqual(placed.map(item => item.rect), [oneLine], "the corner of the page belongs to the text, not to the hidden heading");
});

test("far ink is out of sight while the block it hangs from is hidden, and back in place with it", () => {
  const parts = split(shortNote(), far);
  assert.ok(place(shortNote({ left: 0, top: 0, width: 0, height: 0 }), parts).every(([x, y]) => x === 0 && y === 0), "no stroke turns up in the page's corner");
  near(place(shortNote(), parts), far, 0.5, "shown again");
});

test("far ink needs a real box size, and a point beyond any page is still refused", () => {
  const [part] = split(shortNote(), far);
  assert.equal(validInkPart(part), true);
  assert.equal(validInkPart({ box: part.box, points: part.points }), false, "without the box's size a far point has no measure");
  for (const drawn of [null, [580], [0, 28], [580, -28], [580, Infinity], ["580", 28], [580, 2_000_000], [580, 28, 1]])
    assert.equal(validInkPart({ ...part, drawn }), false, JSON.stringify(drawn));
  assert.equal(validInkPart({ ...part, points: [[0.5, 1 + (inkLimits.distance + 1) / 28, 0.5]] }), false);
  assert.equal(validInkPart({ ...part, points: [[0.5, NaN, 0.5]] }), false);
});

test("the journal keeps far ink through closing, reopening, deleting and restoring", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "omarkie-far-ink-"));
  scratch.push(root);
  const folder = path.join(root, "vault"), appData = path.join(root, "app-data");
  await mkdir(folder); await mkdir(appData);
  await writeFile(path.join(folder, "short.md"), `# Lecture notes\n\n${text}\n`);
  const open = () => new GlassService({ root: folder, appData, device: "test-device" }).open();
  const parts = split(shortNote(), far);
  const fields = { kind: "ink", layer: "ink", tool: "pen", color: "#24292f", size: 4, parts };
  let service = await open();
  try {
    await service.request({ action: "add", note: "short.md", magnet: "m-far", fields });
    await service.close();
    service = await open();
    await service.request({ action: "delete", note: "short.md", magnet: "m-far" });
    await service.request({ action: "restore", note: "short.md", magnet: "m-far" });
    const [magnet] = (await service.request({ action: "list", note: "short.md" })).magnets;
    const stroke = model.inkStrokeFromMagnet(magnet);
    assert.deepEqual(stroke.parts[0].drawn, [580, 28]);
    near(place(shortNote(), stroke.parts), far, 0.5, "read back from the journal");
  } finally { await service.close(); }
});

test("pictures of far ink keep its proportions", () => {
  const square = [[700, 400], [900, 400], [900, 600], [700, 600], [700, 400]];
  const [part] = split(shortNote(), square);
  const [, width, height] = /viewBox="[-\d.]+ [-\d.]+ ([\d.]+) ([\d.]+)"/u.exec(inkSvg({ parts: [part], tool: "pen", color: "#24292f", size: 4 })).map(Number);
  assert.ok(Math.abs(width / height - 1) < 0.05, `a square came out ${width} × ${height}`);

  const artefact = explode.artefactFrom({ id: "i", kind: "ink", line: 3, ink: { color: "#24292f", size: 4, tool: "pen", part } });
  assert.deepEqual(artefact.drawn, part.drawn);
  const shape = explode.inkShape(artefact, { w: 580, h: 112 });
  assert.ok(Math.abs(shape.width / shape.height - 1) < 0.05, `a square card came out ${shape.width} × ${shape.height}`);
});
