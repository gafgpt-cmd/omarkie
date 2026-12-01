import assert from "node:assert/strict";
import { test } from "node:test";
import { plainTile, tileAt, tileBand, tileBoxes, tileDefaults, tileFields, tileFromMagnet, tilesInBand } from "../src/glass/tile-model.ts";

const anchor = { landmarks: [{ kind: "block", block: "Alpha", headings: [], line: 3 }] };
const rects = [
  { line: 3, x: 40, y: 100, w: 600, h: 40 },
  { line: 1, x: 40, y: 20, w: 600, h: 60 },
  { line: 5, x: 40, y: 160, w: 600, h: 20 },
  { line: 9, x: 40, y: 600, w: 600, h: 20 },
];

test("a plain block gets one padded tile, in page order", () => {
  const boxes = tileBoxes(rects, new Map());
  assert.deepEqual(boxes.map(box => box.line), [1, 3, 5, 9]);
  assert.deepEqual(boxes[0], { key: "tile-1", line: 1, lines: [1], x: 40 - tileDefaults.padX, y: 20 - tileDefaults.padY,
    w: 600 + tileDefaults.padX * 2, h: 60 + tileDefaults.padY * 2, dx: 0, dy: 0, dw: 0, dh: 0, rotate: 0, fuse: false });
});

test("a moved, sized and turned tile keeps its shape and its magnet id", () => {
  const mark = { id: "t-1", anchor, dx: 24, dy: -8, dw: 30, dh: 12, rotate: 6, fuse: false };
  const [, box] = tileBoxes(rects, new Map([[3, mark]]));
  assert.equal(box.id, "t-1");
  assert.equal(box.x, 40 - tileDefaults.padX + 24);
  assert.equal(box.y, 100 - tileDefaults.padY - 8);
  assert.equal(box.w, 600 + tileDefaults.padX * 2 + 30);
  assert.equal(box.h, 40 + tileDefaults.padY * 2 + 12);
  assert.equal(box.rotate, 6);
});

test("fused tiles become one sheet, and a far block breaks the chain", () => {
  const marks = new Map([
    [3, { id: "a", anchor, dx: 0, dy: 0, dw: 0, dh: 0, rotate: 0, fuse: true }],
    [5, { id: "b", anchor, dx: 0, dy: 0, dw: 0, dh: 0, rotate: 0, fuse: true }],
  ]);
  const boxes = tileBoxes(rects, marks);
  assert.deepEqual(boxes.map(box => box.lines), [[1], [3, 5], [9]]);
  const sheet = boxes[1];
  assert.equal(sheet.y, 100 - tileDefaults.padY);
  assert.equal(sheet.h, 180 - 100 + tileDefaults.padY * 2);
});

test("the top tile wins a point; outside every tile is nothing", () => {
  const boxes = tileBoxes(rects, new Map());
  assert.equal(tileAt(boxes, { x: 100, y: 110 })?.line, 3);
  assert.equal(tileAt(boxes, { x: 100, y: 400 }), undefined);
});

test("stored tiles are clamped, round-trip, and a tile with no landmark is dropped", () => {
  const tile = tileFromMagnet({ id: "t-2", kind: "tile", fields: { kind: "tile", anchor, dx: 99_999, dy: "x", dw: 4.6, dh: 0, rotate: 400, fuse: true } });
  assert.deepEqual(tile, { id: "t-2", anchor, dx: tileDefaults.shift, dy: 0, dw: 5, dh: 0, rotate: tileDefaults.turn, fuse: true });
  assert.deepEqual(tileFromMagnet({ id: "t-2", kind: "tile", fields: tileFields(tile) }), tile);
  assert.equal(tileFromMagnet({ id: "t-3", kind: "tile", fields: { kind: "tile" } }), undefined);
  assert.equal(plainTile({ dx: 0, dy: 0, dw: 0, dh: 0, rotate: 0, fuse: false }), true);
  assert.equal(plainTile({ ...tile, dx: 0, dy: 0, dw: 0, rotate: 0, fuse: true }), false);
});

test("only tiles near the view are drawn, and the band moves in steps", () => {
  const { step, near } = tileDefaults;
  assert.equal(tileBand({ top: 10, height: 800 }), tileBand({ top: step - 1, height: 800 }));
  assert.notEqual(tileBand({ top: 0, height: 800 }), tileBand({ top: step, height: 800 }));
  const boxes = [0, 1_000, 2_100, 4_000].map(y => ({ key: `tile-${y}`, line: y, lines: [y], x: 0, y, w: 100, h: 50, dx: 0, dy: 0, dw: 0, dh: 0, rotate: 0, fuse: false }));
  assert.deepEqual(tilesInBand(boxes, tileBand({ top: 0, height: 800 })).map(box => box.y), [0, 1_000]);
  assert.deepEqual(tilesInBand(boxes, tileBand({ top: 3_000, height: 800 })).map(box => box.y), [2_100, 4_000]);
  assert.ok(near >= step);
});
