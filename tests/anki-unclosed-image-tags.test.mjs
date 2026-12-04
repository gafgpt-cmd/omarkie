import assert from "node:assert/strict";
import test from "node:test";
import { Worker } from "node:worker_threads";
import { ankiText } from "../electron/anki-format.mjs";

const moduleUrl = new URL("../electron/anki-format.mjs", import.meta.url).href;

// The conversion runs on its own thread, so a runaway one is stopped instead of stalling the suite.
const convert = html => new Promise((resolve, reject) => {
  const worker = new Worker(
    `const { parentPort, workerData } = require("node:worker_threads");
     import(workerData.module).then(({ ankiText }) => parentPort.postMessage(ankiText(workerData.html)));`,
    { eval: true, workerData: { module: moduleUrl, html } });
  const limit = setTimeout(() => {
    void worker.terminate();
    reject(new assert.AssertionError({ message: "the field was still being converted after two minutes", actual: "timeout", expected: "converted" }));
  }, 120_000);
  worker.once("message", text => { clearTimeout(limit); void worker.terminate(); resolve(text); });
  worker.once("error", error => { clearTimeout(limit); reject(error); });
});

test("a field of unclosed image tags converts instead of freezing the import", async () => {
  // 27 KB of text that never closes a tag: it holds no markup, so it reads back as it was written.
  const field = "<img src=".repeat(3000);
  assert.equal(await convert(field), field);
  const quoted = "<img src=\"".repeat(3000);
  assert.equal(await convert(quoted), quoted);
});

test("pictures of a card still become Markdown links", () => {
  const media = name => `media/${name}`;
  assert.equal(ankiText("<div>Heart</div><img class=\"wide\" src=\"heart.png\">", media), "Heart\n![](media/heart.png)");
  assert.equal(ankiText("<img src='a b.png' alt=x><img src=plain.jpg>", media), "![](media/a b.png)\n![](media/plain.jpg)");
  assert.equal(ankiText("<img src=\"a>b.png\">", media), "![](media/a>b.png)");
  assert.equal(ankiText("<img alt=\"no source\">text", media), "text");
});
