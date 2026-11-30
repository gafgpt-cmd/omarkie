import assert from "node:assert/strict";
import { test } from "node:test";
import { formatTime, parseTime } from "../src/glass/timeline-model.ts";

const label = tenths => {
  const minutes = Math.floor(tenths / 600), seconds = Math.floor(tenths / 10) % 60, rest = tenths % 10;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}${rest ? `.${rest}` : ""}`;
};

test("the timeline clock prints the tenth it was given", () => {
  assert.equal(formatTime(8.2), "00:08.2");
  assert.equal(formatTime(64.1), "01:04.1");
  assert.equal(formatTime(0.3), "00:00.3");
  assert.equal(formatTime(3723.5), "1:02:03.5");
  assert.equal(formatTime(12), "00:12");
  assert.equal(formatTime(12.99), "00:12.9");
});

test("a typed cue time reads back unchanged for every tenth of the first hour", () => {
  const wrong = [];
  for (let tenths = 0; tenths < 36_000; tenths += 1) {
    const typed = label(tenths), seconds = parseTime(typed);
    assert.equal(seconds, tenths / 10);
    const shown = formatTime(seconds);
    if (shown !== typed) wrong.push(`${typed} -> ${shown}`);
  }
  assert.deepEqual(wrong.slice(0, 5), []);
});
