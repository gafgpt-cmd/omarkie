import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
const dom = new JSDOM("<!doctype html><html><head></head><body></body></html>", { pretendToBeVisual: true, url: "https://editor.test/" });
for (const key of ["window", "document", "Node", "NodeFilter", "Text", "HTMLElement", "HTMLInputElement", "MutationObserver", "DOMParser", "getComputedStyle"])
  globalThis[key] = dom.window[key];
const { portableHtml } = await import("../src/editor/print.ts");

// Oracle: an HTML parser reads the exported file back; its <title> is the document name, character for character.
test("a document name with dollar sequences is exported as the literal page title", async () => {
  const content = document.createElement("div");
  content.innerHTML = "<p>body text</p>";
  for (const title of ["Plain name", "R$&D budget", "Tom's $' notes", "Shell $` tricks", "Price $$5", "$1 & $<name> <b>", "$&$&$'$`$$"]) {
    const html = await portableHtml(content, title);
    const parsed = new dom.window.DOMParser().parseFromString(html, "text/html");
    assert.equal(parsed.title, title);
    assert.equal(html.split("<head>").length, 2, `one head element for ${title}`);
    assert.equal(html.split("<title>").length, 2, `one title element for ${title}`);
    assert.equal(parsed.body.textContent.trim(), "body text");
  }
});
