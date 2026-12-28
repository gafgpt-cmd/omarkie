import test from "node:test";
import assert from "node:assert/strict";
import { createMarkdown } from "../shared/markdown.mjs";
import { extractSourceMap, parseCitationTag, resolveSourceCitation } from "../shared/source-citations.mjs";

test("extractSourceMap parses frontmatter sources/fuentes with optional base and rejects unsafe paths", () => {
  const note = [
    "---",
    "base: Subjects/Unit01/",
    "fuentes:",
    "  D: Slides/Lecture01.pdf",
    "  M: ./Appendix.pptx",
    "  BAD: https://example.com/a.pdf",
    "  ABS: /etc/passwd",
    "---",
    "Body [D8] and [M2-4].",
  ].join("\n");

  const map = extractSourceMap(note);
  assert.deepEqual(map, {
    D: "Subjects/Unit01/Slides/Lecture01.pdf",
    M: "./Appendix.pptx",
  });

  const tag = parseCitationTag("[D8] trailing");
  assert.deepEqual(resolveSourceCitation(tag, map), {
    code: "D",
    page: 8,
    label: "D8",
    target: "Subjects/Unit01/Slides/Lecture01.pdf#page=8",
  });

  const rangeTag = parseCitationTag("[M2-4]");
  assert.deepEqual(resolveSourceCitation(rangeTag, map), {
    code: "M",
    page: 2,
    label: "M2-4",
    target: "./Appendix.pptx#page=2",
  });

  // Never hijack normal links, reference links, or Pandoc spans.
  assert.equal(parseCitationTag("[D8](other.md)"), null);
  assert.equal(parseCitationTag("[D8][ref]"), null);
  assert.equal(parseCitationTag("[D8]{.tag}"), null);
});

test("source_citation rule activates only when frontmatter declares matching sources", () => {
  const md = createMarkdown();
  const withSources = [
    "---",
    "sources:",
    "  D: docs/deck.pdf",
    "---",
    "",
    "Key point [D5] and unknown [Z9].",
  ].join("\n");

  const env = {};
  const tokens = md.parse(withSources, env);
  const inline = tokens.find(token => token.type === "inline");
  const citations = (inline?.children ?? []).filter(child => child.type === "source_citation");
  assert.equal(citations.length, 1);
  assert.equal(citations[0].content, "D5");
  assert.equal(citations[0].meta.target, "docs/deck.pdf#page=5");

  const plainTokens = md.parse("Ordinary text [D5] without frontmatter.", {});
  const plainInline = plainTokens.find(token => token.type === "inline");
  assert.equal((plainInline?.children ?? []).filter(child => child.type === "source_citation").length, 0);
});
