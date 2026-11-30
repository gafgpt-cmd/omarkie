import assert from "node:assert/strict";
import test from "node:test";
import { blockKindWord, insideSurface } from "../src/glass/glass-model.ts";

test("a mark saved past a narrow window is drawn inside it; the stored spot is not touched", () => {
  // A 320 px memo saved at x 1164 on a 1440 px window, now shown on a 712 px surface.
  assert.equal(insideSurface(1164, 320, 712), 392);
  assert.equal(insideSurface(1164, 320, 712) + 320 <= 712, true);
  // Marks that already fit, or sit in the start margin, stay where they are.
  assert.equal(insideSurface(40, 232, 712), 40);
  assert.equal(insideSurface(-30, 232, 712), -30);
  // Wider than the surface: the start edge stays on it.
  assert.equal(insideSurface(500, 900, 712), 0);
});

test("cutout titles name the block in words, never the parser token", () => {
  assert.equal(blockKindWord("paragraph_open"), "paragraph");
  assert.equal(blockKindWord("heading_open"), "heading");
  assert.equal(blockKindWord("fence"), "code block");
  assert.equal(blockKindWord("bullet_list_open"), "list");
  assert.equal(blockKindWord("table_open"), "table");
  assert.equal(blockKindWord(null), "source");
  assert.equal(blockKindWord("constructor"), "constructor");
  assert.equal(/_/u.test(blockKindWord("ordered_list_open")), false);
});
