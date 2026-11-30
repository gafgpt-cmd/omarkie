import assert from "node:assert/strict";
import { test } from "node:test";
import { displaySize, imageDefaults } from "../shared/glass-images.mjs";

test("a tall picture's light copy keeps its proportions", () => {
  assert.deepEqual(displaySize({ width: 4000, height: 6000 }), { width: 1067, height: 1600 });
  assert.deepEqual(displaySize({ width: 3000, height: 4000 }), { width: 1200, height: 1600 });
  assert.deepEqual(displaySize({ width: 1080, height: 2400 }), { width: 720, height: 1600 });
});

test("a wide or square picture still scales to the longest edge", () => {
  assert.deepEqual(displaySize({ width: 6000, height: 4000 }), { width: 1600, height: 1067 });
  assert.deepEqual(displaySize({ width: 5000, height: 5000 }), { width: 1600, height: 1600 });
});

test("the light copy never enlarges and never bends the picture, whichever way it is turned", () => {
  for (const [width, height] of [[600, 800], [800, 600], [1600, 3200], [3200, 1600], [1700, 9000], [9000, 1700], [2400, 2401]]) {
    const size = displaySize({ width, height });
    assert.ok(size.width <= width && size.height <= height, `${width}x${height} is never enlarged`);
    assert.ok(Math.max(size.width, size.height) <= imageDefaults.displayMax, `${width}x${height} fits the longest edge`);
    // Rounding to whole pixels moves either edge by at most half a pixel.
    const scale = Math.min(1, imageDefaults.displayMax / Math.max(width, height));
    assert.ok(Math.abs(size.width - width * scale) <= 0.5, `${width}x${height} width ${size.width}`);
    assert.ok(Math.abs(size.height - height * scale) <= 0.5, `${width}x${height} height ${size.height}`);
  }
});
