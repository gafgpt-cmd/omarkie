import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { createServer } from "vite";

// Intent: the ask behind the ink row, "no ink tool changes another": the Pen, the Highlighter and the Eraser do on a page
// laid over the note what they do on the note, and the ink a page saves keeps its colour, width and place.
let server, sheet;
before(async () => {
  server = await createServer({
    configFile: false, appType: "custom",
    server: { middlewareMode: true, watch: null }, optimizeDeps: { noDiscovery: true },
  });
  sheet = await server.ssrLoadModule("/src/glass/sheet-ink.ts");
});
after(() => server?.close());

// A page 800 by 200 pixels: one unit is 0.8 px across and 0.2 px down, and a saved size of 2.5 is a line 2 px wide.
const box = { left: 100, top: 50, width: 800, height: 200 };
const line = { color: "#24292f", size: 2.5, points: [[100, 500], [660, 500], [900, 500]] };
const other = { color: "#f5d547", size: 20, points: [[100, 100], [900, 100]] };
const eraser = 14;

test("a stroke drawn over a page is saved in page units with its own colour and width", () => {
  const spots = [{ x: 180, y: 150 }, { x: 180.4, y: 150 }, { x: 500, y: 150 }, { x: 2000, y: 100 }];
  assert.deepEqual(sheet.sheetStrokeOf(box, { color: "#1d4ed8", size: 2 }, spots), { color: "#1d4ed8", size: 2.5, points: [[100, 500], [500, 500], [1000, 250]] });
  assert.deepEqual(sheet.sheetStrokeOf(box, { color: "#f39bb8", size: 16 }, spots.slice(0, 3)), { color: "#f39bb8", size: 20, points: [[100, 500], [500, 500]] });
  assert.equal(sheet.sheetStrokeOf(box, { color: "#1d4ed8", size: 2 }, spots.slice(0, 2)), undefined);
});

// The eraser stands on x 404, y 150. It reaches 15 px, its own 14 and half the line, and the first part is cut every 7 px:
// the last step left of it is 383 px and the first right of it 425 px.
test("a bite in the middle of a line leaves its two ends and every other line", () => {
  assert.deepEqual(sheet.eraseSheetInk([other, line], box, { x: 404, y: 150 }, eraser, "bite"), [
    other,
    { color: "#24292f", size: 2.5, points: [[100, 500], [353.75, 500]] },
    { color: "#24292f", size: 2.5, points: [[406.25, 500], [660, 500], [900, 500]] },
  ]);
});

test("Whole stroke takes the touched line away and leaves the other", () => {
  assert.deepEqual(sheet.eraseSheetInk([other, line], box, { x: 404, y: 150 }, eraser, "stroke"), [other]);
});

test("an eraser that touches no line changes nothing", () => {
  for (const mode of ["bite", "stroke"]) assert.equal(sheet.eraseSheetInk([line], box, { x: 404, y: 166 }, eraser, mode), undefined);
});
