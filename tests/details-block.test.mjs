import test from "node:test";
import assert from "node:assert/strict";
import MarkdownIt from "markdown-it";
import { parseDetailsBlock } from "../shared/details-block.mjs";

test("parseDetailsBlock extracts summary, open state, and inline vs block Markdown body", () => {
  const inline = parseDetailsBlock("<details><summary>Answer</summary>**a) Retina.** *Note* `x`</details>");
  assert.deepEqual(inline, {
    open: false,
    summary: "Answer",
    body: "**a) Retina.** *Note* `x`",
    blockBody: false,
  });

  const block = parseDetailsBlock("<details open>\n<summary>**Topic**</summary>\n\n- First\n- Second\n</details>");
  assert.deepEqual(block, {
    open: true,
    summary: "**Topic**",
    body: "- First\n- Second",
    blockBody: true,
  });

  const noSummary = parseDetailsBlock("<details>**Only body**</details>");
  assert.deepEqual(noSummary, {
    open: false,
    summary: null,
    body: "**Only body**",
    blockBody: false,
  });

  assert.equal(parseDetailsBlock("<div>not details</div>"), null);
  assert.equal(parseDetailsBlock("<details><summary>A</summary><details>nested</details></details>"), null);
});

test("parseDetailsBlock renders Markdown cleanly inside details blocks", () => {
  const md = new MarkdownIt({ html: true });
  const parsed = parseDetailsBlock("<details><summary>**Q:** What?</summary>**A:** *Answer* with `code`</details>");
  assert.ok(parsed);
  const html = `<details><summary>${md.renderInline(parsed.summary)}</summary><p>${md.renderInline(parsed.body)}</p></details>`;
  assert.match(html, /<summary><strong>Q:<\/strong> What\?<\/summary>/);
  assert.match(html, /<p><strong>A:<\/strong> <em>Answer<\/em> with <code>code<\/code><\/p>/);
});
