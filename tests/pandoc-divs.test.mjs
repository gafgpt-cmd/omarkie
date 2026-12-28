import test from "node:test";
import assert from "node:assert/strict";
import { createMarkdown } from "../shared/markdown.mjs";
import { pandocDivTone, parsePandocClasses, parsePandocDivClose, parsePandocDivOpen } from "../shared/pandoc-divs.mjs";

test("parsePandocDivOpen, parsePandocDivClose, and pandocDivTone handle Pandoc/Quarto divs safely", () => {
  assert.deepEqual(parsePandocDivOpen("::: caso"), { colons: 3, classes: ["caso"] });
  assert.deepEqual(parsePandocDivOpen(":::: {.callout-warning .extra}"), { colons: 4, classes: ["callout-warning", "extra"] });
  assert.equal(parsePandocDivOpen("front ::: back"), null);
  assert.equal(parsePandocDivOpen("::: {onclick=alert(1)}"), null);
  assert.equal(parsePandocDivClose(":::"), true);
  assert.equal(parsePandocDivClose("::::", 3), true);
  assert.equal(parsePandocDivClose("::: note"), false);

  assert.equal(pandocDivTone(["caso"]), "example");
  assert.equal(pandocDivTone(["ojo"]), "warning");
  assert.equal(pandocDivTone(["mio"]), "tip");
  assert.equal(pandocDivTone(["tag-exa"]), "warning");
  assert.equal(pandocDivTone(["custom-box"]), "neutral");
  assert.deepEqual(parsePandocClasses(".tag-mio .extra #ignored bad=1"), ["tag-mio", "extra"]);
});

test("configureDocumentSyntax tokenizes fenced divs and bracketed spans without breaking inline cards", () => {
  const md = createMarkdown();
  const sample = [
    "::: caso",
    "**Patient case.** A brief example with [Author note]{.tag-mio}.",
    ":::",
    "",
    "Question ::: Answer",
  ].join("\n");

  const tokens = md.parse(sample, {});
  const divToken = tokens.find(token => token.type === "pandoc_div");
  assert.ok(divToken);
  assert.deepEqual(divToken.meta.classes, ["caso"]);
  assert.match(divToken.content, /\*\*Patient case\.\*\*/);

  const inlineTokens = md.parseInline("Note [Key point]{.tag-exa} here", {})[0].children ?? [];
  const span = inlineTokens.find(token => token.type === "pandoc_span");
  assert.ok(span);
  assert.equal(span.content, "Key point");
  assert.deepEqual(span.meta.classes, ["tag-exa"]);

  // Single-line bidirectional inline card must remain a plain paragraph, not a pandoc_div.
  const cardParagraph = tokens.find(token => token.type === "inline" && token.content.includes("Question ::: Answer"));
  assert.ok(cardParagraph);
});
