import assert from "node:assert/strict";
import { test } from "node:test";
import { classifyGesture, gestureAction, gestureDefaults } from "../shared/glass-gestures.mjs";

const ellipse = (steps, gap = 0, cx = 200, cy = 200, rx = 80, ry = 30) => {
  const points = Array.from({ length: steps }, (_, index) => {
    const angle = gap + (index / steps) * (Math.PI * 2 - gap);
    return [cx + Math.cos(angle) * rx, cy + Math.sin(angle) * ry];
  });
  return gap ? points : points.concat([[cx + rx, cy]]);
};

const arrow = [
  [100, 100], [150, 100], [200, 100], [240, 100],
  [228, 88], [240, 100], [228, 112], [240, 100],
  [226, 90], [240, 100], [226, 110], [240, 100],
];

test("a closed loop around words is a confident circle", () => {
  const result = classifyGesture(ellipse(64));
  assert.equal(result.kind, "circle");
  assert.equal(result.reason, "closed");
  assert.ok(result.confidence >= gestureDefaults.confident);
  assert.equal(gestureAction(result, { hasText: true }), "bubble");
});

test("a loose loop is still ink unless its chip is used", () => {
  const result = classifyGesture(ellipse(64, 0.6));
  assert.equal(result.kind, "circle");
  assert.equal(result.reason, "loose");
  assert.ok(result.confidence < gestureDefaults.confident);
});

test("a circle without enclosed text never makes a bubble", () => {
  const result = classifyGesture(ellipse(64));
  assert.equal(gestureAction(result, { hasText: false }), "none");
});

test("a half arc is not a circle", () => {
  const arc = ellipse(32).slice(0, 18);
  assert.equal(classifyGesture(arc).kind, "none");
});

test("a figure eight is a lasso, never a circle", () => {
  const lasso = [];
  for (let index = 0; index < 64; index++) {
    const angle = (index / 64) * Math.PI * 4;
    lasso.push([200 + Math.sin(angle) * 70, 200 + Math.cos(angle) * 30]);
  }
  const result = classifyGesture(lasso);
  assert.equal(result.kind, "none");
  assert.equal(result.reason, "lasso");
});

test("a tap shorter than the 24 px gate stays ink", () => {
  const result = classifyGesture([[10, 10], [16, 12], [20, 14], [22, 15]]);
  assert.equal(result.kind, "none");
  assert.equal(result.reason, "too-short");
});

test("a flat stroke under a text line is an underline", () => {
  const line = [[100, 108], [150, 109], [220, 108], [300, 110]];
  const result = classifyGesture(line, { lines: [{ top: 90, bottom: 112 }] });
  assert.equal(result.kind, "underline");
  assert.equal(result.confidence, 0.9);
  assert.equal(gestureAction(result), "highlight");
});

// Intent: "a line across words stays ink, with no offer" (the ask behind the ink row).
test("a flat stroke through the words of a line is a crossing-out, not an underline", () => {
  const lines = [{ top: 90, bottom: 112, left: 80, right: 420 }, { top: 118, bottom: 140, left: 80, right: 420 }];
  const across = y => classifyGesture([[100, y], [150, y + 1], [220, y], [300, y + 1]], { lines });
  for (const y of [98, 101, 104, 129]) assert.equal(across(y).kind, "none", `crossed out at ${y}`);
  for (const y of [110, 114, 138]) assert.equal(across(y).kind, "underline", `underlined at ${y}`);
});

test("the same flat stroke in blank margin is not an underline", () => {
  const line = [[100, 500], [150, 501], [220, 500], [300, 502]];
  assert.equal(classifyGesture(line).kind, "none");
});

test("a diagonal stroke with a head is an arrow", () => {
  const result = classifyGesture(arrow);
  assert.equal(result.kind, "arrow");
  assert.ok(result.confidence >= 0.8);
  assert.equal(gestureAction(result, { hasEnds: true }), "connector");
});

test("an arrow between nothing never becomes a connector", () => {
  assert.equal(gestureAction(classifyGesture(arrow), { hasEnds: false }), "none");
});

test("a plain diagonal is not an arrow", () => {
  const diagonal = Array.from({ length: 16 }, (_, index) => [100 + index * 12, 100 + index * 8]);
  assert.equal(classifyGesture(diagonal).kind, "none");
});

test("a scribble is neither underline nor circle", () => {
  const scribble = [];
  for (let index = 0; index < 48; index++) scribble.push([100 + (index % 6) * 14, 200 + (index % 3) * 10]);
  const result = classifyGesture(scribble, { lines: [{ top: 190, bottom: 210 }] });
  assert.equal(result.kind, "none");
});

test("an underline drawn just below the text baseline or slightly slanted becomes a highlight", () => {
  const line = { top: 100, bottom: 122, left: 80, right: 420 };
  const below = Array.from({ length: 16 }, (_, i) => [90 + i * 16, 126 + Math.sin(i * 0.4) * 2]);
  const belowResult = classifyGesture(below, { lines: [line] });
  assert.equal(belowResult.kind, "underline");
  assert.ok(belowResult.confidence >= gestureDefaults.confident);

  const slanted = Array.from({ length: 16 }, (_, i) => [90 + i * 16, 114 + (i / 15) * 10]);
  const slantedResult = classifyGesture(slanted, { lines: [line] });
  assert.equal(slantedResult.kind, "underline");
  assert.ok(slantedResult.confidence >= gestureDefaults.confident);

  const sideMargin = Array.from({ length: 12 }, (_, i) => [500 + i * 14, 114]);
  assert.equal(classifyGesture(sideMargin, { lines: [line] }).kind, "none");
});

test("a circle with natural start-end overshoot is still a confident circle", () => {
  const overshot = Array.from({ length: 37 }, (_, i) => {
    const angle = (i / 32) * Math.PI * 2;
    return [200 + Math.cos(angle) * 75, 200 + Math.sin(angle) * 22];
  });
  const result = classifyGesture(overshot);
  assert.equal(result.kind, "circle");
  assert.equal(result.reason, "closed");
  assert.ok(result.confidence >= gestureDefaults.confident);
});

test("a natural single-stroke arrow ending on the second barb is recognized with its apex tip", () => {
  const shaft = Array.from({ length: 12 }, (_, i) => [100 + i * 12, 200 - i * 8]);
  const tip = shaft.at(-1);
  const barbLeft = [tip[0] - 18, tip[1] - 4];
  const barbRight = [tip[0] - 6, tip[1] + 18];
  const natural = [
    ...shaft,
    [tip[0] - 9, tip[1] - 2], barbLeft,
    [tip[0] - 9, tip[1] - 2], tip,
    [tip[0] - 3, tip[1] + 9], barbRight,
  ];
  const result = classifyGesture(natural);
  assert.equal(result.kind, "arrow");
  assert.ok(result.confidence >= gestureDefaults.confident);
  assert.deepEqual(result.head?.tip, tip);
});

test("small closed ovals around a short word classify as circle, not arrow", () => {
  const smallOval = ellipse(36, 0, 200, 200, 22, 14);
  const ovalResult = classifyGesture(smallOval);
  assert.equal(ovalResult.kind, "circle");
  assert.equal(ovalResult.reason, "closed");
  assert.ok(ovalResult.confidence >= gestureDefaults.confident);
  assert.equal(gestureAction(ovalResult, { hasText: true }), "bubble");

  const smallCircle = ellipse(36, 0, 200, 200, 24, 24);
  const circleResult = classifyGesture(smallCircle);
  assert.equal(circleResult.kind, "circle");
  assert.equal(circleResult.reason, "closed");
  assert.ok(circleResult.confidence >= gestureDefaults.confident);
});

test("a wavy pen stroke over a text line stays ink instead of becoming an underline", () => {
  const line = { top: 100, bottom: 122, left: 80, right: 420 };
  const wave = Array.from({ length: 12 }, (_, index) => [100 + index * 18, 112 + Math.sin(index / 2) * 5]);
  assert.equal(classifyGesture(wave, { lines: [line] }).kind, "none");
});
