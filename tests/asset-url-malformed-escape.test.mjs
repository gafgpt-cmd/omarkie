import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
const dom = new JSDOM("<!doctype html><body></body>", { pretendToBeVisual: true, url: "https://editor.test/" });
for (const key of ["window", "document", "Node", "NodeFilter", "Text", "HTMLElement", "HTMLInputElement", "MutationObserver", "DOMParser", "getComputedStyle"])
  globalThis[key] = dom.window[key];
// The desktop renderer identifies itself as Electron; the JPEG preview path only runs there.
Object.defineProperty(globalThis, "navigator", { value: { userAgent: "Mozilla/5.0 (X11; Linux x86_64) Chrome/140.0.0.0 Electron/38.0.0 Safari/537.36" }, configurable: true });
const { renderMarkdown } = await import("../src/editor/markdown.ts");

const image = html => { const template = document.createElement("template"); template.innerHTML = html; return template.content.querySelector("img"); };

test("an asset image URL whose percent escapes cannot be decoded still renders", () => {
  const sources = [
    "![x](omarkie-asset://local/doc/%FF.jpg)",
    "![x](omarkie-asset://local/doc/%E0%A4%A.jpg)",
    '<img src="omarkie-asset://local/doc/%zz.jpg">',
    '<img src="omarkie-asset://local/doc/100%.jpeg">',
    "text before\n\n![x](omarkie-asset://local/doc/%C3.jpg)\n\ntext after",
  ];
  for (const source of sources) {
    let html = "";
    assert.doesNotThrow(() => { html = renderMarkdown(source, "doc"); }, source);
    const rendered = image(html);
    assert.ok(rendered, `the image is rendered: ${source}`);
    assert.match(rendered.getAttribute("src"), /^omarkie-asset:\/\/local\/doc\//);
  }
  assert.match(renderMarkdown(sources.at(-1), "doc"), /text before[\s\S]*text after/);
});

test("a well-formed JPEG asset keeps its preview candidates", () => {
  const rendered = image(renderMarkdown("![x](photo%20one.jpg)", "doc"));
  const src = rendered.getAttribute("src");
  assert.equal(src, `omarkie-asset://local/doc/${encodeURIComponent("photo%20one.jpg")}`);
  assert.equal(rendered.getAttribute("srcset"), [800, 1200, 1600, 2400].map(width => `${src}?preview=${width} ${width}w`).join(", "));
  assert.equal(image(renderMarkdown("![x](diagram.png)", "doc")).hasAttribute("srcset"), false);
});
