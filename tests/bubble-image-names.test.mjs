import assert from "node:assert/strict";
import { test } from "node:test";
import { bubbleBundle, bubblePayload } from "../shared/bubble-context.mjs";
import { markdownElements } from "../shared/element-model.mjs";

// The X-ray promises "names only": the name shown and sent is the picture's file name, as it is on disk.
function names(markdown) {
  const elements = markdownElements(markdown);
  const bundle = bubbleBundle(elements, elements.find(element => element.kind === "paragraph") ?? elements[0], { note: "x.md" });
  assert.deepEqual(bubblePayload(bundle, "q").images ?? [], bundle.images, "the payload carries the same names the X-ray lists");
  return bundle.images;
}

test("a picture is named by its whole file name when the path holds parentheses or spaces", () => {
  assert.deepEqual(names("See ![scan](assets/image(1).png) here.\n"), ["image(1).png"]);
  assert.deepEqual(names("See ![scan](<assets/pic (1).png>) here.\n"), ["pic (1).png"]);
  assert.deepEqual(names("See ![scan](assets/my scan.png) here.\n"), ["my scan.png"]);
  assert.deepEqual(names("See ![scan](assets/Figure_(left)_(final).png \"axial (T2)\") here.\n"), ["Figure_(left)_(final).png"]);
});

test("an embed is named by its file, never by its size or alias", () => {
  assert.deepEqual(names("See ![[figures/atlas.png|200]] here.\n"), ["atlas.png"]);
  assert.deepEqual(names("See ![[atlas.png|Plate 3]] and ![[atlas.png]] here.\n"), ["atlas.png"]);
});

test("plain pictures and titles are named as before", () => {
  assert.deepEqual(names("See ![a](img/badge.png) and ![b](img/other.png \"A title\") and ![c](img/badge.png) here.\n"), ["badge.png", "other.png"]);
  assert.deepEqual(names("See ![a](https://example.test/p/remote.jpg 'far') here.\n"), ["remote.jpg"]);
  assert.deepEqual(names("No picture (only words) here.\n"), []);
});
