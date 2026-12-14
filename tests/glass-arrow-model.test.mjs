import assert from "node:assert/strict";
import { test } from "node:test";
import {
  arrowDistanceOpacity, arrowFields, arrowFromMagnet, arrowPath, bendOf, depthAt, edgePoint, fractionIn, jumpFor, midpoint,
  resolveArrowEnd, routeArrow, snapSpot,
} from "../src/glass/arrow-model.ts";

const box = (x, y, width, height) => ({ x, y, width, height });
const anchor = { landmarks: [{ kind: "block", block: "Mechanism", headings: ["Memory"], line: 3 }] };
const magnetEnd = { kind: "magnet", magnet: "m-a" };
const elementEnd = { kind: "element", element: "paragraph-1", anchor };

test("a saved arrow falls back to default looks and drops empty or invalid shape fields", () => {
  assert.equal(arrowFromMagnet({ id: "n", kind: "note", fields: {} }), undefined);
  assert.equal(arrowFromMagnet({ id: "a", kind: "arrow", fields: { from: magnetEnd, to: { kind: "magnet" } } }), undefined);
  const plain = arrowFromMagnet({ id: "a", kind: "arrow", fields: { from: magnetEnd, to: elementEnd, style: "zigzag", color: "plaid", head: "star", label: 7, bends: [], depth: "deep" } });
  assert.deepEqual(plain, { id: "a", from: magnetEnd, to: elementEnd, style: "straight", color: "ink", head: "solid", label: "" });
  assert.deepEqual(arrowFields(plain), { kind: "arrow", from: magnetEnd, to: elementEnd, style: "straight", color: "ink", head: "solid", label: "" });
  const shaped = arrowFromMagnet({ id: "b", kind: "arrow", fields: { from: magnetEnd, to: elementEnd, style: "u", bends: [{ t: 0.5, n: 0.2 }], depth: -30 } });
  assert.deepEqual(shaped.bends, [{ t: 0.5, n: 0.2 }]); assert.equal(shaped.depth, -30);
  assert.deepEqual(arrowFields(shaped).bends, [{ t: 0.5, n: 0.2 }]); assert.equal(arrowFields(shaped).depth, -30);
});

test("degenerate geometry stays finite: zero-length lines, centred targets, handles between the ends", () => {
  assert.deepEqual(bendOf({ x: 5, y: 5 }, { x: 5, y: 5 }, { x: 9, y: 9 }), { t: 0.5, n: 0 });
  assert.deepEqual(edgePoint(box(0, 0, 100, 40), { x: 50, y: 20 }), { x: 50, y: 20 });
  assert.deepEqual(edgePoint(box(0, 0, 100, 40), { x: 500, y: 20 }), { x: 100, y: 20 });
  assert.deepEqual(edgePoint(box(0, 0, 100, 40), { x: 50, y: 500 }), { x: 50, y: 40 });
  const from = { x: 0, y: 100 }, to = { x: 200, y: 140 }, span = { left: 0, right: 200 };
  assert.equal(depthAt("u", from, to, span, { x: 100, y: 98 }), -6, "a U handle just above the ends still flips up");
  assert.equal(depthAt("c", from, to, span, { x: 100, y: 0 }), 6, "a C handle inside the text keeps the minimum margin");
  assert.deepEqual(midpoint({ x: 3, y: 4 }, { x: 3, y: 4 }, "curved"), { x: 3, y: 4 });
  const flat = arrowPath({ x: 3, y: 4 }, { x: 3, y: 4 }, "curved");
  assert.match(flat.d, / L /, "a zero-length curve draws as a straight line");
});

test("curved bends pass through every point; U and C flip to the other side with negative depth", () => {
  const from = { x: 0, y: 0 }, to = { x: 100, y: 0 };
  const one = arrowPath(from, to, "curved", { bends: [{ t: 0.5, n: 0.2 }] });
  assert.match(one.d, /^M 0 0 Q /); assert.deepEqual(one.mid, { x: 50, y: 20 });
  const two = arrowPath(from, to, "curved", { bends: [{ t: 0.3, n: 0.2 }, { t: 0.7, n: -0.2 }] });
  assert.match(two.d, /^M 0 0 C .* C /); assert.ok(Number.isFinite(two.angle));
  const sharp = arrowPath(from, to, "straight", { bends: [{ t: 0.5, n: 0.2 }] });
  assert.equal(sharp.d, "M 0 0 L 50 20 L 100 0");
  const over = arrowPath(from, to, "u", { depth: -30 });
  assert.equal(over.mid.y, -30, "a negative U arches over the ends");
  const level = arrowPath(from, to, "u", { depth: 0 });
  assert.equal(level.angle, -Math.PI / 2, "a flat U still points its head");
  const right = arrowPath({ x: 0, y: 100 }, { x: 0, y: 0 }, "c", { depth: -20, span: { left: 0, right: 80 } });
  assert.equal(right.mid.x, 100, "a negative C runs down the right margin");
  const stacked = arrowPath({ x: 0, y: 0 }, { x: 0, y: 40 }, "c", { depth: 0 });
  assert.equal(stacked.angle, Math.PI / 2);
  const rising = arrowPath({ x: 0, y: 40 }, { x: 0, y: 0 }, "c", { depth: 0 });
  assert.equal(rising.angle, -Math.PI / 2);
});

test("unpinned U and C ends sit on the box side the shape leaves from", () => {
  const base = { id: "r", from: magnetEnd, to: magnetEnd, color: "ink", head: "open", label: "" };
  const a = box(0, 0, 100, 20), b = box(200, 100, 100, 20);
  const over = routeArrow({ ...base, style: "u", depth: -20 }, a, b);
  assert.deepEqual(over.from, { x: 50, y: 0 }); assert.deepEqual(over.to, { x: 250, y: 100 }); assert.deepEqual(over.bends, []);
  const right = routeArrow({ ...base, style: "c", depth: -20 }, a, b);
  assert.deepEqual(right.from, { x: 100, y: 10 }); assert.deepEqual(right.to, { x: 300, y: 110 });
  const left = routeArrow({ ...base, style: "c" }, a, b);
  assert.deepEqual(left.from, { x: 0, y: 10 });
  const bent = routeArrow({ ...base, style: "straight", bends: [{ t: 0.5, n: 0 }] }, { ...a, point: { x: 0, y: 0 } }, { ...b, point: { x: 100, y: 0 } });
  assert.deepEqual(bent.bends, [{ x: 50, y: 0 }]); assert.deepEqual(bent.label, { x: 50, y: 0 });
});

test("a jump chip points back up when the hidden end is above the view", () => {
  const jump = jumpFor({ top: 1_000, height: 600 }, { from: { x: 10, y: 100 }, to: { x: 20, y: 1_300 } });
  assert.deepEqual(jump, { far: "from", direction: "up", point: { x: 20, y: 1_300 } });
});

test("ends snap to corners, edges and the centre, or stay free; flat boxes keep the middle", () => {
  const frame = box(0, 0, 100, 50);
  assert.deepEqual(snapSpot(frame, { x: 3, y: 2 }), { at: { x: 0, y: 0 }, point: { x: 0, y: 0 }, snap: "corner" });
  assert.deepEqual(snapSpot(frame, { x: 51, y: 26 }).snap, "center");
  assert.deepEqual(snapSpot(frame, { x: 51, y: 26 }, 8, false), { at: { x: 0.51, y: 0.52 }, point: { x: 51, y: 26 }, snap: "free" });
  assert.deepEqual(fractionIn(box(0, 0, 0, 0), { x: 9, y: 9 }), { x: 0.5, y: 0.5 });
  assert.deepEqual(fractionIn(frame, { x: -20, y: 80 }), { x: 0, y: 1 });
});

test("ends resolve to their magnet, paragraph, word or spot, and vanish with their target", () => {
  const paragraph = box(0, 0, 200, 40), word = box(20, 10, 40, 20), note = box(300, 0, 80, 40);
  const context = { line: () => 3, elementAt: () => paragraph, magnet: id => id === "m-a" ? note : undefined, word: () => word };
  assert.deepEqual(resolveArrowEnd({ ...magnetEnd, at: { x: 1, y: 0 } }, context).point, { x: 380, y: 0 });
  assert.equal(resolveArrowEnd({ kind: "magnet", magnet: "gone" }, context), undefined);
  assert.equal(resolveArrowEnd(elementEnd, { ...context, line: () => null }), undefined);
  assert.equal(resolveArrowEnd(elementEnd, { ...context, elementAt: () => undefined }), undefined);
  assert.deepEqual(resolveArrowEnd({ ...elementEnd, word: { text: "dose", occurrence: 0 } }, context).point, { x: 40, y: 20 });
  assert.deepEqual(resolveArrowEnd({ ...elementEnd, word: { text: "dose", occurrence: 0 }, at: { x: 0, y: 1 } }, context).point, { x: 20, y: 30 });
  assert.equal(resolveArrowEnd({ ...elementEnd, word: { text: "dose", occurrence: 0 } }, { ...context, word: undefined }).point, undefined);
  assert.deepEqual(resolveArrowEnd({ ...elementEnd, at: { x: 0.5, y: 1 } }, context).point, { x: 100, y: 40 });
  assert.equal(resolveArrowEnd(elementEnd, context).point, undefined);
});

test("long arrows fade with distance down to a floor", () => {
  assert.equal(arrowDistanceOpacity({ x: 0, y: 0 }, { x: 0, y: 240 }), 1);
  assert.equal(arrowDistanceOpacity({ x: 0, y: 0 }, { x: 0, y: 1_020 }), 0.61);
  assert.equal(arrowDistanceOpacity({ x: 0, y: 0 }, { x: 0, y: 9_000 }), 0.22);
});
