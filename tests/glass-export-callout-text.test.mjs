import assert from "node:assert/strict";
import { test } from "node:test";
import { cardFields } from "../shared/glass-cards.mjs";
import { buildMarkdownExport, escapeText } from "../shared/glass-export.mjs";
import { createMarkdown } from "../shared/markdown.mjs";

// The oracle is a reader's eyes: the export is rendered and its visible text compared with what the person wrote.
const md = createMarkdown();
const visible = html => html.replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&amp;/g, "&");
const anchor = { landmarks: [{ kind: "block", block: "First paragraph here.", headings: ["Title"], line: 3 }] };
const noteText = "# Title\n\nFirst paragraph here.\n\n## Saddles\n\nA saddle is the low point between two peaks.\n\nLast.\n";
const exported = (fields, mode = "handout") => buildMarkdownExport({ noteName: "Field notes.md", noteText, magnets: [{ id: "m-1", fields: { anchor, ...fields } }], mode }).markdown;
const callouts = html => [...html.matchAll(/<blockquote[\s\S]*?<\/blockquote>/g)].map(match => visible(match[0]));
const outside = html => visible(html.replace(/<blockquote[\s\S]*?<\/blockquote>/g, ""));

test("a thread reads exactly as it was typed: brackets, pipes, angle brackets and backticks", () => {
  const question = "What is a[i] | b when i < 3?", answer = "See `x` and <b> in C:\\temp.";
  for (const mode of ["handout", "flat"]) {
    const html = md.render(exported({ kind: "comment", thread: [{ role: "user", text: question }, { role: "agent", text: answer }] }, mode));
    const text = callouts(html).join("\n");
    assert.ok(text.includes(`Q: ${question}`), `${mode}: ${JSON.stringify(text)}`);
    assert.ok(text.includes(`A: ${answer}`), `${mode}: ${JSON.stringify(text)}`);
  }
});

test("every paragraph of a long answer stays inside its callout", () => {
  const answer = "Para one.\n\nPara two.\n\n# Not a heading\n- not a list";
  for (const mode of ["handout", "flat"]) {
    const html = md.render(exported({ kind: "comment", thread: [{ role: "user", text: "Why?" }, { role: "agent", text: answer }] }, mode));
    const inside = callouts(html).join("\n");
    for (const words of ["Para one.", "Para two.", "# Not a heading", "- not a list"]) {
      assert.ok(inside.includes(words), `${mode}: ${JSON.stringify(words)} is in the callout`);
      assert.ok(!outside(html).includes(words), `${mode}: ${JSON.stringify(words)} never spills into the page`);
    }
    assert.equal((html.match(/<h1/g) ?? []).length, 1, `${mode}: the note keeps its one title`);
  }
});

test("a card question and its choices read as typed", () => {
  const asked = callouts(md.render(exported({ kind: "card", card: "plain", question: "Is x[0] < 3 | y?", answer: "Yes" }))).join("\n");
  assert.ok(asked.includes("Is x[0] < 3 | y?"), JSON.stringify(asked));
  assert.ok(asked.includes("Yes"));
  const picked = callouts(md.render(exported({ kind: "card", card: "plain", title: "Pick", choices: [{ label: "Alpha" }, { label: "Beta", body: "b[1] <ok>" }] }))).join("\n");
  assert.ok(picked.includes("Beta — b[1] <ok>"), JSON.stringify(picked));
});

test("text that opens like a numbered list stays text, with no stray backslash", () => {
  assert.equal(md.render(escapeText("1. first")).trim(), "<p>1. first</p>");
  assert.equal(md.render(escapeText("  12. twelfth")).trim(), "<p>12. twelfth</p>");
  const sticky = callouts(md.render(exported({ kind: "sticky", text: "1. one\n2. two" }))).join("\n");
  assert.ok(sticky.includes("1. one") && sticky.includes("2. two"), JSON.stringify(sticky));
  assert.ok(!sticky.includes("\\"), JSON.stringify(sticky));
});

test("a section card links to the note it names, whichever way the link was written", () => {
  const href = link => {
    const fields = cardFields({ kind: "card", card: "static", link, x: 0, y: 0, anchor });
    return /<a href="([^"]*)"[^>]*>Read the section<\/a>/.exec(md.render(exported(fields)))?.[1];
  };
  assert.equal(href("Topography.md#Saddles"), "Topography.md#saddles");
  assert.equal(href("[[Topography#Saddles]]"), "Topography.md#saddles");
  assert.equal(href("[[Topography#Saddles|the low points]]"), "Topography.md#saddles");
  assert.equal(href("[[Atlas/Topography#Saddles]]"), "Atlas/Topography.md#saddles");
  assert.equal(href("#Saddles"), "Field%20notes.md#saddles");
  assert.equal(href("[[#Saddles]]"), "Field%20notes.md#saddles");
});
