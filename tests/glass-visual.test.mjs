import assert from "node:assert/strict";
import test from "node:test";
import {
  angleDegrees, compareDirection, compareValue, formatAngle, formatMeasure, lineLength, measureLabel, normalizeSheet, pointInFrame,
  scaleFromLine, snapAnglePoint, snapLinePoint, unitsPerPixel, validCompareFields, validImageId, validMeasureFields, validSheetId,
  validSheetLabelFields, validSheets, validTraceFields,
} from "../shared/glass-visual.mjs";

const frame = [400, 300];
const line = [[0.1, 0.1], [0.6, 0.1]];
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`);

test("scale math keeps the unit the clinician typed", () => {
  const scale = scaleFromLine(line, 100, "mm", 1, frame);
  close(unitsPerPixel(scale), 0.5);
  close(lineLength([[0.2, 0.4], [0.7, 0.4]], scale, frame), 100);
  assert.equal(formatMeasure(lineLength([[0.2, 0.4], [0.7, 0.4]], scale, frame), scale.unit, scale.precision), "100.0 mm");
});

test("a measured line keeps its value when the picture is resized", () => {
  const scale = scaleFromLine(line, 100, "mm", 1, frame);
  const measure = { type: "line", points: [[0.2, 0.4], [0.7, 0.4]] };
  assert.equal(measureLabel(measure, scale, [800, 600]), "100.0 mm");
  assert.equal(measureLabel(measure, scale, [200, 150]), "100.0 mm");
});

test("a different unit is never converted silently", () => {
  const scale = scaleFromLine(line, 100, "cm", 2, frame);
  assert.equal(scale.unit, "cm");
  assert.equal(scale.length, 100);
  close(lineLength([[0.2, 0.4], [0.7, 0.4]], scale, frame), 100);
  assert.equal(formatMeasure(100, scale.unit, scale.precision), "100.00 cm");
  assert.throws(() => scaleFromLine(line, 100, "um", 1, frame));
});

test("angle math uses the frame aspect: three points, vertex first", () => {
  assert.equal(angleDegrees([[0, 0], [1, 0], [0, 1]], [100, 100]), 90);
  assert.equal(angleDegrees([[0.5, 0.5], [1, 0.5], [0.5, 1]], [200, 100]), 90);
  assert.equal(angleDegrees([[0.5, 0.5], [1, 0.5], [1, 1]], [100, 100]), 45);
  assert.equal(angleDegrees([[0.5, 0.5], [1, 0.5], [0.5, 0.5 + 0.5 * (100 / 200)]], [200, 100]), 90);
});

test("a zero arm has no angle", () => {
  assert.equal(angleDegrees([[0.5, 0.5], [0.5, 0.5], [1, 1]], frame), null);
});

test("ids, sheets and labels accept only the stored shape", () => {
  assert.equal(validSheetId("sheet_1"), true);
  assert.equal(validSheetId("x".repeat(41)), false);
  assert.equal(validImageId("img-1"), true);
  assert.equal(validImageId(7), false);
  const sheet = { id: "s1", name: " Tracing ", opacity: 49.6, visible: true, locked: false };
  assert.deepEqual(normalizeSheet(sheet), { id: "s1", name: "Tracing", opacity: 50, visible: true, locked: false });
  for (const bad of [null, [], { ...sheet, extra: 1 }, { ...sheet, id: "a b" }, { ...sheet, name: " " }, { ...sheet, name: "a\u0007" }, { ...sheet, opacity: 101 }, { ...sheet, locked: "no" }])
    assert.equal(normalizeSheet(bad), null);
  assert.deepEqual(validSheets([]), []);
  assert.equal(validSheets([sheet, sheet]), null);
  assert.equal(validSheets([{ ...sheet, id: "bad id" }]), null);
  assert.equal(validSheets(Array.from({ length: 9 }, (_, i) => ({ ...sheet, id: `s${i}` }))), null);
  const label = { kind: "sheet-label", layer: "trace", image: "img", sheet: "s1", x: 0.5, y: 0.5, text: " Left ", size: 14 };
  assert.deepEqual(validSheetLabelFields(label), { ...label, text: "Left" });
  for (const bad of [null, { ...label, kind: "x" }, { ...label, image: "" }, { ...label, x: 2 }, { ...label, text: "" }, { ...label, size: 13 }, { ...label, other: 1 }])
    assert.equal(validSheetLabelFields(bad), null);
});

test("trace and measure strokes validate tool, colour, size and points", () => {
  const trace = { kind: "trace", layer: "trace", image: "img", sheet: "s1", tool: "pen", color: "#24292f", size: 2, refWidth: 800, points: [[0, 0, 0.5], [1, 1, 1]] };
  assert.deepEqual(validTraceFields(trace), trace);
  for (const bad of [null, { ...trace, extra: 1 }, { ...trace, layer: "ink" }, { ...trace, sheet: "a b" }, { ...trace, color: "#f5d547" }, { ...trace, size: 16 }, { ...trace, refWidth: 0 }, { ...trace, points: [[0, 0, 0.5]] }, { ...trace, points: [[0, 0, 2], [1, 1, 1]] }])
    assert.equal(validTraceFields(bad), null);
  const measure = { kind: "measure", layer: "measure", image: "img", type: "angle", points: [[0, 0], [1, 0], [0, 1]] };
  assert.deepEqual(validMeasureFields(measure), measure);
  assert.equal(validMeasureFields({ ...measure, type: "line" }), null);
  assert.equal(validMeasureFields({ ...measure, type: "circle" }), null);
  assert.equal(validMeasureFields({ ...measure, extra: 1 }), null);
  assert.equal(validMeasureFields([]), null);
});

test("compare fields validate whole and partial updates", () => {
  const compare = { kind: "compare", layer: "compare", left: "a", right: "b", value: 50, direction: "horizontal", before: "Before", after: "After", anchor: {}, x: 0, y: 0, w: 400, h: 300 };
  assert.deepEqual(validCompareFields(compare), compare);
  for (const bad of [null, { ...compare, extra: 1 }, { ...compare, right: "a" }, { ...compare, value: 101 }, { ...compare, direction: "diagonal" }, { ...compare, before: "x".repeat(41) }, { ...compare, anchor: null }, { ...compare, x: 300_000 }, { ...compare, w: 10 }, { ...compare, h: 10 }])
    assert.equal(validCompareFields(bad), null);
  const partial = { kind: "compare", layer: "compare", left: "a", value: 10, direction: "vertical", after: "After", anchor: {}, y: 5, w: 200, h: 200 };
  assert.equal(validCompareFields(partial, { partial: true }), partial);
  for (const bad of [{ kind: "x" }, { layer: "x" }, { right: "" }, { value: -1 }, { direction: "x" }, { before: 1 }, { anchor: [] }, { x: Infinity }, { w: 5000 }, { h: 50 }])
    assert.equal(validCompareFields(bad, { partial: true }), null);
  assert.equal(compareValue(42.6), 43);
  assert.equal(compareValue(150), 100);
  assert.equal(compareValue(Number.NaN), 50);
  assert.equal(compareDirection(0.5, 2), "vertical");
  assert.equal(compareDirection(0, 1.5), "horizontal");
  assert.equal(compareDirection(undefined, undefined), "horizontal");
});

test("snapping keeps length and turns to the step", () => {
  const near = (actual, expected) => actual.forEach((value, i) => close(value, expected[i]));
  near(snapLinePoint([0.5, 0.5], [0.9, 0.52], [100, 100]), [0.5 + Math.hypot(0.4, 0.02), 0.5]);
  near(snapLinePoint([0.5, 0.5], [0.5, 0.5], [100, 100]), [0.5, 0.5]);
  assert.equal(snapLinePoint([0.5, 0.5], "bad", [100, 100]), "bad");
  near(snapAnglePoint([0.5, 0.5], [0.9, 0.5], [0.5, 0.9], [100, 100]), [0.5, 0.9]);
  near(snapAnglePoint([0.5, 0.5], [0.9, 0.5], [0.5, 0.5], [100, 100]), [0.5, 0.5]);
  assert.deepEqual(snapAnglePoint([0.5, 0.5], [0.9, 0.5], [0.6, 0.6], null), [0.6, 0.6]);
  assert.deepEqual(pointInFrame([0.25, 0.5], [400, 200]), [100, 100]);
  assert.equal(formatAngle(45.04), "45.0°");
  assert.equal(formatAngle(Number.NaN), "");
});
