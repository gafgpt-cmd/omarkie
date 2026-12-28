// Intent (a reader's request): landscape photos alone on their line fill the text column; square and tall ones do not.
// Which picture counts as which is decided here; tests/photo-width-desktop.mjs measures the result on screen and on paper.
import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
const dom = new JSDOM("<!doctype html><body></body>", { url: "https://editor.test/" });
Object.assign(globalThis, { window: dom.window, document: dom.window.document });
for (const name of ["Element", "HTMLElement", "HTMLImageElement", "Node", "DOMParser"]) globalThis[name] = dom.window[name];
const { pictureShape } = await import("../src/editor/pictureShape.ts");
const { rememberImageSizes, renderMarkdown } = await import("../src/editor/markdown.ts");

test("the photo's shape decides, and icons, badges and long strips stand aside", () => {
  for (const [what, width, height, shape] of [
    ["phone photo", 4032, 3024, "wide"], ["4:3 cropped by a few pixels", 1024, 780, "wide"], ["video still", 320, 180, "wide"], ["panorama", 9000, 2000, "wide"],
    ["5:4 print", 1280, 1024, "upright"], ["square", 1080, 1080, "upright"], ["phone portrait", 3024, 4032, "upright"], ["phone screenshot", 1080, 2400, "upright"],
    ["full-page screenshot", 1280, 9000, undefined], ["icon", 64, 48, undefined], ["thumbnail", 240, 160, undefined], ["badge", 400, 40, undefined],
  ]) assert.equal(pictureShape(width, height), shape, what);
});

test("only a picture alone on its line with no size or place of its own is shaped", () => {
  rememberImageSizes("walk", { "harbour.png": [2000, 1500], "tower.png": [1500, 2000] });
  const shaped = source => [...JSDOM.fragment(renderMarkdown(source, "walk")).querySelectorAll("img")].map(image => [...image.classList].filter(name => /^md-(?:wide|upright)-image$/.test(name)).join());
  for (const [source, shape] of [
    ["![Harbour](harbour.png)", "md-wide-image"], ["![Tower](tower.png)", "md-upright-image"],
    ['<img src="harbour.png" alt="Harbour">', "md-wide-image"], ['Words above.\n\n<img src="tower.png" alt="Tower">\n\nWords below.', "md-upright-image"],
    ["![Harbour](harbour.png){width=300}", ""], ["![Harbour](harbour.png){float=right}", ""],
    ['<img src="tower.png" width="300">', ""], ['<img src="tower.png" style="width: 300px">', ""], ['<img src="tower.png" align="right">', ""],
    ["Out past ![Harbour](harbour.png) the wind turned.", ""], ['Out past <img src="tower.png"> the wind turned.', ""],
  ]) assert.deepEqual(shaped(source), [shape], source);
});
