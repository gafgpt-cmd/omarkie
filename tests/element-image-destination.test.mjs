import assert from "node:assert/strict";
import { test } from "node:test";
import { markdownElements } from "../shared/element-model.mjs";
import { swapDiff } from "../shared/element-swap.mjs";

const media = text => markdownElements(text).filter(element => ["image", "embed"].includes(element.kind));

// CommonMark 6.3 and 6.4: an image destination may hold balanced parentheses, an angle-bracketed destination may hold
// spaces and parentheses, and a title may hold anything but its own closing quote.
const whole = [
  "![scan](image%20(1).png)",
  "![scan](Figure_(left)_(final).png)",
  "![scan](<assets/pic (1).png>)",
  "![scan](a.png \"axial (T2)\")",
  "![scan](a.png 'sagittal (T1)')",
  "![scan](a\\).png)",
];

test("an image element covers its whole source when the path or title holds a parenthesis", () => {
  for (const source of whole) {
    const [image, ...rest] = media(`${source}\n`);
    assert.equal(image?.markdown, source);
    assert.deepEqual([image.kind, image.from, image.to, rest.length], ["image", 0, source.length, 0]);
  }
});

test("swapping such an image leaves nothing of the old one behind", () => {
  for (const source of whole) {
    const text = `Before.\n\n${source}\n\nAfter.\n`;
    const [image] = media(text);
    assert.ok(image, `${source} is an element`);
    assert.equal(swapDiff(text, image, ["![scan](better.png)"]).next, "Before.\n\n![scan](better.png)\n\nAfter.\n");
  }
});

test("images inside a sentence keep exact ranges, parentheses or not", () => {
  const text = "See ![one](one_(1).png) then ![[Atlas (2nd ed).png|200]] and ![two](two.png \"plain\") (as noted).\n";
  const found = media(text);
  assert.deepEqual(found.map(element => [element.kind, text.slice(element.from, element.to)]), [
    ["image", "![one](one_(1).png)"], ["embed", "![[Atlas (2nd ed).png|200]]"], ["image", "![two](two.png \"plain\")"],
  ]);
  assert.deepEqual(found.map(element => element.markdown), found.map(element => text.slice(element.from, element.to)));
});

test("a plain image and a spaced file name are read as before", () => {
  assert.deepEqual(media("![a](plain.png)\n").map(element => element.markdown), ["![a](plain.png)"]);
  assert.deepEqual(media("![a](my scan.png)\n").map(element => element.markdown), ["![a](my scan.png)"]);
  assert.deepEqual(media("![a](plain.png)![b](other.png)\n").map(element => element.markdown), ["![a](plain.png)", "![b](other.png)"]);
});
