// Until a large note is judged safe the model leaves unread whatever a hostile note would hold the window with: long
// paragraphs, and the rest of a note whose reading has already taken too long. The blocks, their positions and the saved
// text must not differ from a full parse, and trusting the note must give exactly the full parse.
import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { inputs } from "./markdown-pathological-inputs.mjs";

const dom = new JSDOM("<!doctype html><body></body>", { url: "https://editor.test/" });
for (const key of ["window", "document", "Node", "HTMLElement", "Element", "DOMParser", "NodeFilter"]) globalThis[key] = dom.window[key];
const { MarkdownDocument } = await import("../src/editor/model.ts");
const { extractHeadings } = await import("../src/editor/markdown.ts");

const long = "Some *text* with [a link](x.md), a note[^b] and `code`. ".repeat(200).trim();
const note = `# Title *here*\n\n${long}\n\nA short *one*[^a].\n\n## ${long}\n\n- item\n\n  ${long}\n\n[^a]: first\n[^b]: second\n\n## Last\n`;
const embeds = `# Embeds\n\n${"![[](".repeat(50_000)}\n\n## After\n`;

const outline = model => ({ text: model.toMarkdown(), lines: model.lines, blocks: model.nodes.map(({ from, to, source, kind, line }) => ({ from, to, source, kind, line })) });
const whole = model => ({ ...outline(model), nodes: model.nodes.map(({ id, ...node }) => node), environment: model.environment });
const plain = value => JSON.parse(JSON.stringify(value));

test("an unjudged note has the blocks and positions of the full parse", () => {
  // Inputs whose full parse is quick enough to compare with.
  const names = ["nested strong emph", "nested block quotes", "deeply nested lists", "table with many rows", "unclosed links A", "backticks"];
  for (const text of [note, ...names.map(name => inputs[name])]) assert.deepEqual(outline(new MarkdownDocument(text, "\n", true)), outline(new MarkdownDocument(text)));
});

test("trusting a note gives the full parse", () => {
  const model = new MarkdownDocument(note, "\n", true), full = new MarkdownDocument(note);
  assert.notDeepEqual(plain(whole(model)), plain(whole(full)), "the long text is left unread at first");
  model.trust();
  assert.deepEqual(plain(whole(model)), plain(whole(full)));
});

test("typing, undo and redo in an unjudged note keep the text and the blocks", () => {
  const model = new MarkdownDocument(note, "\n", true);
  for (const at of [note.indexOf("Some"), note.indexOf("A short") + 3, note.lastIndexOf("Last"), note.length]) {
    model.selection = { anchor: at, head: at };
    model.replace(at, at, "\n\n# New\n\n", "command");
    model.replace(at, at, "Z", "typing");
  }
  const edited = model.toMarkdown();
  assert.deepEqual(outline(model), outline(new MarkdownDocument(edited)));
  while (model.undo());
  assert.deepEqual(outline(model), outline(new MarkdownDocument(note)));
  while (model.redo());
  assert.deepEqual(outline(model), outline(new MarkdownDocument(edited)));
  model.trust();
  assert.deepEqual(plain(whole(model)), plain(whole(new MarkdownDocument(edited))));
});

test("the outline of a note with hostile text lists its headings without reading that text", () => {
  // Ordinary text of the same length sets the pace, so the check holds on a busy computer too.
  const time = text => { const started = performance.now(); const headings = extractHeadings(text); return { ms: performance.now() - started, headings }; };
  time(embeds);
  const ordinary = time(`${"Some *text* here.\n\n".repeat(14_000)}`), { ms, headings } = time(embeds);
  assert.deepEqual(headings.map(heading => heading.text), ["Embeds", "After"]);
  assert.ok(ms < ordinary.ms, `${Math.round(ms)} ms against ${Math.round(ordinary.ms)} ms for ordinary text`);
  assert.deepEqual(extractHeadings(note).map(heading => heading.text).filter(text => text.length < 100), ["Title here", "Last"]);
});

test("a note that takes too long to read is left unread from there on, and trusting it reads all of it", t => {
  const short = `# First *one*\n\n${"A *short* paragraph[^a] with a #tag.\n\n> [!note] Title\n> body\n\n- [ ] task\n\n".repeat(3)}## Last *one*\n\n[^a]: first\n`;
  const full = new MarkdownDocument(short);
  // Every look at the clock finds a second gone, as if each paragraph had taken that long.
  let at = 0;
  const clock = t.mock.method(performance, "now", () => at += 1_000);
  const model = new MarkdownDocument(short, "\n", true);
  clock.mock.restore();
  assert.equal(model.environment.unread, true);
  assert.deepEqual(outline(model), outline(full));
  // The outline is read whatever the clock says.
  assert.deepEqual(plain(model.environment.headings), plain(full.environment.headings));
  model.trust();
  assert.deepEqual(plain(whole(model)), plain(whole(full)));
  assert.equal(new MarkdownDocument(short, "\n", true).environment.unread, undefined, "read in full when it is quick");
});

test("a note of many hostile paragraphs, or of thousands of tasks, does not hold the window", () => {
  const time = text => { const started = performance.now(), model = new MarkdownDocument(text, "\n", true); return { ms: performance.now() - started, model }; };
  // Each of these takes far longer than this ordinary note when it is read in full.
  const size = 1_000_000, ordinary = time("Some *text* here.\n\n".repeat(size / 19)).ms;
  for (const text of [`${"![> ".repeat(1_975)}\n\n`.repeat(size / 7_902), "- [ ] a\n".repeat(size / 8)]) {
    const { ms, model } = time(text);
    assert.equal(model.toMarkdown(), text);
    assert.ok(ms < 1_000 + 2 * ordinary, `${Math.round(ms)} ms against ${Math.round(ordinary)} ms for ordinary text`);
  }
});
