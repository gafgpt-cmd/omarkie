import test from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><body></body>", { url: "https://editor.test/" });
for (const key of ["window", "document", "Node", "HTMLElement", "Element", "DOMParser", "NodeFilter"]) globalThis[key] = dom.window[key];
const { MarkdownDocument } = await import("../src/editor/model.ts");
const { applyBlockCommand } = await import("../src/editor/blockCommands.ts");
const { htmlToMarkdown } = await import("../src/editor/clipboard.ts");

// PR lanes replay one fixed seed; the nightly schedule rotates it daily and runs 50x the cases.
// Replay a reported failure with OMARKIE_MODEL_SEED=<seed> OMARKIE_MODEL_PATH=<path> OMARKIE_MODEL_REPLAY=<replayPath>.
const nightly = process.env.GITHUB_EVENT_NAME === "schedule";
const seed = Number(process.env.OMARKIE_MODEL_SEED || (nightly ? Math.floor(Date.now() / 86_400_000) : 0x0ed17));
const numRuns = Number(process.env.OMARKIE_MODEL_RUNS || (nightly ? 50 : 1) * 150);
const path = process.env.OMARKIE_MODEL_PATH || undefined;
const replayPath = process.env.OMARKIE_MODEL_REPLAY || undefined;

const lf = text => text.replace(/\r\n?/g, "\n");
const caret = at => ({ anchor: at, head: at });
const range = selection => [Math.min(selection.anchor, selection.head), Math.max(selection.anchor, selection.head)];
const at = (position, text) => position % (text.length + 1);
const tree = model => model.nodes.filter(node => !node.kind.startsWith("empty")).map(({ from, to, source, kind, line }) => ({ from, to, source, kind, line }));
const headings = model => (model.environment.headings || []).map(({ line, level, text }) => ({ line, level, text }));
const state = m => ({ text: m.text, selection: { ...m.selection }, bytes: m.bytes });

// Typing groups by wall time; the run drives a fake clock so grouping is deterministic.
let clock = 0;

function verify(m, real, label) {
  assert.equal(real.text, m.text, `${label}: text`);
  assert.deepEqual(real.selection, m.selection, `${label}: selection`);
  assert.equal(real.toMarkdown(), m.bytes, `${label}: saved bytes`);
  assert.equal(lf(m.bytes), m.text, `${label}: saved bytes read back as the text`);
  if (!m.composing) assert.equal(real.canUndo, m.undo.length > 0, `${label}: canUndo`);
  if (!m.composing) assert.equal(real.canRedo, m.redo.length > 0, `${label}: canRedo`);
  const fresh = new MarkdownDocument(real.text);
  fresh.selection = { ...real.selection }; fresh.refreshCaret();
  assert.deepEqual(tree(real), tree(fresh), `${label}: block tree equals a fresh parse`);
  assert.equal(real.lines, fresh.lines, `${label}: line count`);
  assert.deepEqual(headings(real), headings(fresh), `${label}: headings`);
  assert.equal(real.root.children.map(node => node.source).join(""), real.text, `${label}: root covers the text`);
}

// The document stores a change without the text it shares with what it replaced; typing continues
// a group only where that stored change ends.
function storedEnd(from, removed, insert) {
  const shortest = Math.min(removed.length, insert.length);
  let head = 0, tail = 0;
  while (head < shortest && removed[head] === insert[head]) head++;
  while (tail < shortest - head && removed[removed.length - 1 - tail] === insert[insert.length - 1 - tail]) tail++;
  return from + insert.length - tail;
}

// One recorded change: `next` is the predicted state, bytes default to what the document saves.
// `typing` is the { from, to, insert } of a keystroke, which may join the previous one.
function record(m, real, label, returned, next, typing = null) {
  const before = state(m), bytes = next.bytes ?? real.toMarkdown();
  const changed = next.text !== m.text || bytes !== m.bytes;
  assert.equal(Boolean(returned), changed, `${label}: reported change`);
  Object.assign(m, { text: next.text, selection: { ...next.selection }, bytes });
  if (changed && !m.composing) {
    const after = state(m);
    const grouped = typing && m.group && clock - m.group.time < 800 && m.group.head === before.selection.head && before.selection.anchor === before.selection.head
      && (typing.insert ? typing.from === m.group.end : typing.to === m.group.end);
    if (grouped) m.undo.at(-1).after = after; else m.undo.push({ before, after });
    m.redo = [];
    const end = !typing ? 0 : grouped ? typing.from + typing.insert.length : storedEnd(typing.from, before.text.slice(typing.from, typing.to), typing.insert);
    m.group = typing ? { time: clock, head: after.selection.head, end } : null;
  }
  verify(m, real, label);
}

const idle = m => !m.composing;
const command = (name, check, run) => ({ check, run, toString: () => name });

const pieces = ["a", "ș", " ", "\n", "\n\n", "# ", "- ", "```\n", "|", "[^1]", "**", "> ", "1. ", "$$\n", "---\n", "[x]: /u\n", "| a |\n| - |\n", "[^1]: n\n", "中", "🩺", "é", "\t"];
const insert = fc.oneof({ weight: 3, arbitrary: fc.constantFrom(...pieces) }, { weight: 1, arbitrary: fc.string({ maxLength: 3 }) }, { weight: 1, arbitrary: fc.constant("") });
const rawInsert = fc.oneof(insert, fc.constantFrom("\r\n", "\r", "x\r\ny", "\r\r\n", "\n\r"));
const position = fc.nat({ max: 4096 });

const edit = fc.tuple(position, fc.nat({ max: 5 }), insert).map(([from, length, text]) => command(`edit(${from},${length},${JSON.stringify(text)})`, idle, (m, real) => {
  const start = at(from, m.text), end = Math.min(m.text.length, start + length);
  const returned = real.replace(start, end, text, "command");
  record(m, real, String(edit), returned, { text: m.text.slice(0, start) + lf(text) + m.text.slice(end), selection: caret(start + lf(text).length) });
}));

const select = fc.tuple(position, position).map(([anchor, head]) => command(`select(${anchor},${head})`, () => true, (m, real) => {
  m.selection = { anchor: at(anchor, m.text), head: at(head, m.text) };
  real.selection = { ...m.selection }; real.refreshCaret();
  verify(m, real, `select(${anchor},${head})`);
}));

const type = fc.tuple(fc.option(fc.constantFrom("a", "ș", " ", "\n", "中", "🩺", "*"), { nil: null }), fc.constantFrom(0, 100, 1000)).map(([key, pause]) => command(`type(${JSON.stringify(key)},+${pause}ms)`, idle, (m, real) => {
  clock += pause;
  let [from, to] = range(m.selection);
  if (key === null && from === to && from > 0) from -= /[\uDC00-\uDFFF]/.test(m.text[from - 1]) && /[\uD800-\uDBFF]/.test(m.text[from - 2] || "") ? 2 : 1;
  const text = key ?? "", label = `type(${JSON.stringify(key)})`;
  const returned = real.replace(from, to, text, "typing", caret(from + text.length));
  record(m, real, label, returned, { text: m.text.slice(0, from) + text + m.text.slice(to), selection: caret(from + text.length) }, { from, to, insert: text });
}));

const clipboardHtml = ["<b>bold</b>", "<p>one</p><p>two</p>", "<ul><li>a</li><li>b</li></ul>", "<table><tr><th>a</th></tr><tr><td>b</td></tr></table>", "<h2>Head</h2>", "<mark>m</mark> <u>u</u>", "<script>x</script>ok"];
const paste = fc.oneof(rawInsert.map(text => ({ text, label: `paste(${JSON.stringify(text)})` })), fc.constantFrom(...clipboardHtml).map(html => ({ text: htmlToMarkdown(html), label: `paste-html(${JSON.stringify(html)})` })))
  .map(({ text, label }) => command(label, idle, (m, real) => {
    const [from, to] = range(m.selection);
    const returned = real.replace(from, to, text, "paste");
    record(m, real, label, returned, { text: m.text.slice(0, from) + lf(text) + m.text.slice(to), selection: caret(from + lf(text).length) });
  }));

const inlineFormat = fc.constantFrom(["**", "**"], ["*", "*"], ["~~", "~~"], ["==", "=="], ["`", "`"], ["<u>", "</u>"]).map(([open, close]) => command(`format(${open})`, idle, (m, real) => {
  const [from, to] = range(m.selection), shift = position => position + open.length;
  const selection = { anchor: shift(m.selection.anchor), head: shift(m.selection.head) };
  const returned = real.replace(from, to, open + m.text.slice(from, to) + close, "format", selection);
  record(m, real, `format(${open})`, returned, { text: m.text.slice(0, from) + open + m.text.slice(from, to) + close + m.text.slice(to), selection });
}));

// Block formats are checked against the same command on a freshly opened copy of the document.
const blockActions = ["heading-0", "heading-1", "heading-2", "heading-up", "heading-down", "quote", "ordered-list", "unordered-list", "task-list", "task-toggle", "indent", "outdent", "table", "math-block", "toc", "hr", "footnote", "reference-link", "paragraph-above", "paragraph-below"];
const blockFormat = fc.constantFrom(...blockActions).map(action => command(`block(${action})`, idle, (m, real) => {
  const fresh = new MarkdownDocument(m.bytes, m.lineEnding);
  fresh.selection = { ...m.selection }; fresh.refreshCaret();
  applyBlockCommand(fresh, action);
  const returned = applyBlockCommand(real, action);
  record(m, real, `block(${action})`, returned, { text: fresh.text, selection: fresh.selection, bytes: fresh.toMarkdown() });
}));

// Source mode saves exactly what was typed, line endings included.
const sourceEdit = fc.tuple(position, fc.nat({ max: 5 }), rawInsert).map(([from, length, text]) => command(`source(${from},${length},${JSON.stringify(text)})`, idle, (m, real) => {
  const start = at(from, m.bytes), end = Math.min(m.bytes.length, start + length), bytes = m.bytes.slice(0, start) + text + m.bytes.slice(end);
  const returned = real.replaceSource(bytes);
  record(m, real, `source(${from},${length})`, returned, { text: lf(bytes), selection: caret(lf(bytes).length), bytes });
}));

function restore(m, real, label, entry) {
  Object.assign(m, { text: entry.text, selection: { ...entry.selection }, bytes: entry.bytes });
  m.group = null;
  verify(m, real, label);
}
const undo = fc.constant(command("undo", idle, (m, real) => {
  const step = m.undo.pop();
  assert.equal(real.undo(), !!step, "undo: reported step");
  if (!step) return verify(m, real, "undo");
  m.redo.push(step); restore(m, real, "undo", step.before);
}));
const redo = fc.constant(command("redo", idle, (m, real) => {
  const step = m.redo.pop();
  assert.equal(real.redo(), !!step, "redo: reported step");
  if (!step) return verify(m, real, "redo");
  m.undo.push(step); restore(m, real, "redo", step.after);
}));
// Every step taken back and put on again lands on the exact state it left.
const roundTrip = fc.constant(command("undo-all-redo-all", idle, (m, real) => {
  const steps = m.undo.length;
  for (let i = 0; i < steps; i++) { const step = m.undo.pop(); assert.ok(real.undo(), `undo-all ${i}`); m.redo.push(step); restore(m, real, `undo-all ${i}`, step.before); }
  assert.equal(real.undo(), false, "undo-all: history exhausted");
  for (let i = 0; i < steps; i++) { const step = m.redo.pop(); assert.ok(real.redo(), `redo-all ${i}`); m.undo.push(step); restore(m, real, `redo-all ${i}`, step.after); }
}));

const compositionStart = fc.constant(command("composition-start", idle, (m, real) => {
  real.beginComposition();
  const [from, to] = range(m.selection);
  m.composing = { entry: state(m), from, length: to - from };
  m.group = null;
  verify(m, real, "composition-start");
}));
const compositionUpdate = fc.constantFrom("", "n", "ni", "你", "你好", "候选", "ș").map(text => command(`composition-update(${JSON.stringify(text)})`, m => !!m.composing, (m, real) => {
  const { from, length } = m.composing;
  const returned = real.replace(from, from + length, text, "composition");
  m.composing.length = text.length;
  record(m, real, `composition-update(${JSON.stringify(text)})`, returned, { text: m.text.slice(0, from) + text + m.text.slice(from + length), selection: caret(from + text.length) });
}));
const compositionEnd = fc.constant(command("composition-end", m => !!m.composing, (m, real) => {
  const { entry } = m.composing, changed = m.text !== entry.text || m.bytes !== entry.bytes;
  m.composing = null;
  assert.equal(real.endComposition(), changed, "composition-end: reported change");
  if (changed) { m.undo.push({ before: entry, after: state(m) }); m.redo = []; }
  m.group = null;
  verify(m, real, "composition-end");
}));

const commands = fc.commands([edit, select, type, type, paste, inlineFormat, blockFormat, sourceEdit, undo, redo, roundTrip, compositionStart, compositionUpdate, compositionEnd], { maxCommands: 40, replayPath });

const lines = ["# Title", "", "Paragraph text ș ț.", "- item", "1. one", "> quote", "```", "code", "| a | b |", "| - | - |", "[^1]: note", "Footnote ref[^1].", "$$", "x^2", "---", "title: T", "    indented", "**bold** *em*", "[link]: /url", "\t- nested", "- [ ] task", "## Sub"];
const eol = fc.constantFrom("\n", "\n", "\r\n", "\r");
const document = fc.oneof(
  fc.constant({ source: "# Title\n\nFirst paragraph here.\n\n- item\n\nLast ț line.\n", lineEnding: "\n" }),
  fc.tuple(fc.array(fc.tuple(fc.constantFrom(...lines), eol), { maxLength: 14 }), fc.constantFrom("\n", "\r\n"), fc.boolean())
    .map(([parts, lineEnding, bom]) => ({ source: (bom ? "\uFEFF" : "") + parts.map(([line, ending]) => line + ending).join(""), lineEnding })),
);

test("editor model matches a plain-text model through edits, selection, paste, format, undo, redo and composition", t => {
  t.diagnostic(`fast-check seed=${seed} runs=${numRuns}${path ? ` path=${path}` : ""} (replay a failure: OMARKIE_MODEL_SEED=${seed} OMARKIE_MODEL_PATH=<path> OMARKIE_MODEL_REPLAY=<replayPath>)`);
  const now = Date.now;
  Date.now = () => clock;
  try {
    fc.assert(fc.property(document, commands, ({ source, lineEnding }, steps) => {
      clock = 0;
      const setup = () => {
        const real = new MarkdownDocument(source, lineEnding);
        const model = { text: lf(source), selection: { ...real.selection }, bytes: source, lineEnding, undo: [], redo: [], group: null, composing: null };
        verify(model, real, "open");
        return { model, real };
      };
      fc.modelRun(setup, steps);
    }), { seed, numRuns, path });
  } finally { Date.now = now; }
});

// Shrunk counterexamples of the model test above, kept as named regression cases.
const freshTree = model => tree(new MarkdownDocument(model.text));

test("backspace inside an empty <u></u> leaves a stray close tag that stays text", async () => {
  const model = new MarkdownDocument("Last line.\n");
  model.replace(10, 10, "<u></u>", "format", caret(13));
  assert.doesNotThrow(() => model.replace(12, 13, "", "typing", caret(12)));
  assert.equal(model.text, "Last line.<u</u>\n");
  assert.deepEqual(tree(model), freshTree(model));
  const { renderMarkdown } = await import("../src/editor/markdown.ts");
  assert.match(renderMarkdown("word</u>"), /word&lt;\/u&gt;/);
  assert.match(renderMarkdown("a <u>b</u></u> c"), /<u>b<\/u>&lt;\/u&gt; c/);
});

test("a later --- or ... line turns an opening --- into front matter while editing", () => {
  const model = new MarkdownDocument("---\n# Title\n");
  applyBlockCommand(model, "heading-1");
  applyBlockCommand(model, "hr");
  assert.equal(model.text, "---\n# Title\n# \n\n---");
  assert.deepEqual(tree(model), freshTree(model));
  assert.equal(tree(model)[0].kind, "frontmatter");
  const typed = new MarkdownDocument("---\nkey: v\n..");
  typed.replace(13, 13, ".", "typing", caret(14));
  assert.deepEqual(tree(typed), freshTree(typed));
  assert.equal(tree(typed)[0].kind, "frontmatter");
});

test("undo that restores a display-math closer rebuilds the math block", () => {
  const model = new MarkdownDocument("$$\n\n$$");
  model.selection = caret(6); model.refreshCaret();
  model.replace(6, 6, "a", "typing", caret(7));
  assert.deepEqual(tree(model), freshTree(model));
  assert.ok(model.undo());
  assert.equal(model.text, "$$\n\n$$");
  assert.deepEqual(tree(model), freshTree(model));
  assert.equal(tree(model)[0].kind, "math_block");
});

test("typing on a no-break-space line right under a table turns it into a table row", () => {
  const model = new MarkdownDocument("| a |\n| - |\n\u00A0");
  model.selection = caret(13); model.refreshCaret();
  model.replace(13, 13, "a", "typing", caret(14));
  assert.deepEqual(tree(model), freshTree(model));
  assert.deepEqual(tree(model).map(node => node.kind), ["table_open"]);
  for (const blank of ["\u00A0", "\uFEFF"]) {
    const lines = new MarkdownDocument(`| a |\n| - |\n${blank}\nfoo`);
    lines.selection = caret(13); lines.refreshCaret();
    lines.replace(13, 13, "x", "typing", caret(14));
    assert.deepEqual(tree(lines), freshTree(lines));
    assert.deepEqual(tree(lines).map(node => node.kind), ["table_open"]);
  }
});

test("typing in an unclosed opening --- document keeps the fast path correct", () => {
  const model = new MarkdownDocument("---\n\nword\n\nmore");
  model.replace(9, 9, "s", "typing", caret(10));
  assert.deepEqual(tree(model), freshTree(model));
  model.replace(16, 16, "\n...", "typing");
  assert.deepEqual(tree(model), freshTree(model));
  assert.equal(tree(model)[0].kind, "frontmatter");
});

test("an edit that changes nothing still moves the caret block a block command acts on", () => {
  const model = new MarkdownDocument("");
  applyBlockCommand(model, "paragraph-below");
  assert.equal(model.replace(0, 0, "", "command"), false);
  const twin = new MarkdownDocument(model.text);
  twin.selection = { ...model.selection }; twin.refreshCaret();
  applyBlockCommand(model, "paragraph-above");
  applyBlockCommand(twin, "paragraph-above");
  assert.equal(model.text, twin.text);
  assert.deepEqual(model.selection, twin.selection);
});

test("a pasted empty line over a lone CR and an LF never saves one CRLF break", () => {
  const source = "# Title\r# Title\n# Title\n", model = new MarkdownDocument(source, "\n");
  model.replace(0, 17, "\n\n", "paste");
  assert.equal(model.text, "\n\n Title\n");
  assert.equal(lf(model.toMarkdown()), model.text);
  assert.ok(model.undo());
  assert.equal(model.toMarkdown(), source);
});

test("typing groups undo in one step, including backspace past the group start", () => {
  const model = new MarkdownDocument("Hello world\n");
  const type = (from, to, insert) => { const caret = insert ? from : to; model.selection = { anchor: caret, head: caret }; model.replace(from, to, insert, "typing", { anchor: from + insert.length, head: from + insert.length }); };
  type(5, 5, ","); type(6, 6, " "); type(7, 7, "d"); type(8, 8, "e"); type(8, 9, ""); type(7, 8, ""); type(6, 7, ""); type(5, 6, ""); type(4, 5, "");
  assert.equal(model.text, "Hell world\n");
  assert.ok(model.undo());
  assert.equal(model.text, "Hello world\n");
  assert.equal(model.canUndo, false);
  assert.ok(model.redo());
  assert.equal(model.text, "Hell world\n");
});

test("a 3 MB document keeps a full undo history", () => {
  const model = new MarkdownDocument("Paragraph text ș ț.\n\n".repeat(150_000));
  for (let i = 0; i < 120; i++) model.replace(i * 3, i * 3, "x", "command");
  let steps = 0;
  while (model.undo()) steps++;
  assert.equal(steps, 100);
});

test("property and rich edits preserve mixed line endings through undo and redo", () => {
  const source = "\uFEFF---\r\ntype: Note\ncustom: keep\r\n---\n\n# Heading\r\nBody\nTail\r";
  const model = new MarkdownDocument(source, "\r\n");
  const at = model.text.indexOf("Body");
  model.replace(at, at + 4, "Edited", "command");
  assert.equal(model.toMarkdown(), source.replace("Body", "Edited"));
  model.undo(); assert.equal(model.toMarkdown(), source);
  const updated = source.replace("type: Note", "type: Reference");
  model.replaceSource(updated, "document-command");
  assert.equal(model.toMarkdown(), updated);
  model.undo(); assert.equal(model.toMarkdown(), source);
  model.redo(); assert.equal(model.toMarkdown(), updated);
});

test("mixed-ending typing and backspace retain one undo group and exact source", () => {
  const source = "# Title\r\n\nHello world\r\nTail\r";
  const model = new MarkdownDocument(source, "\r\n"), base = model.text.indexOf("Hello") + 5;
  const type = (from, to, insert) => {
    const caret = insert ? from : to;
    model.selection = { anchor: caret, head: caret };
    model.replace(from, to, insert, "typing", { anchor: from + insert.length, head: from + insert.length });
  };
  type(base, base, ","); type(base + 1, base + 1, " "); type(base + 2, base + 2, "d"); type(base + 3, base + 3, "e");
  type(base + 3, base + 4, ""); type(base + 2, base + 3, ""); type(base + 1, base + 2, ""); type(base, base + 1, ""); type(base - 1, base, "");
  const edited = source.replace("Hello", "Hell");
  assert.equal(model.toMarkdown(), edited);
  model.undo(); assert.equal(model.toMarkdown(), source); assert.equal(model.canUndo, false);
  model.redo(); assert.equal(model.toMarkdown(), edited);
});

test("mixed-ending composition commits once and cancellation preserves redo", () => {
  const source = "A\r\nB\nC\r", model = new MarkdownDocument(source, "\r\n"), at = model.text.indexOf("B");
  model.beginComposition(); model.replace(at, at + 1, "你好", "composition");
  assert.equal(model.endComposition(), true);
  const edited = source.replace("B", "你好");
  assert.equal(model.toMarkdown(), edited);
  model.undo(); assert.equal(model.toMarkdown(), source);
  model.beginComposition(); model.replace(at, at + 1, "候选", "composition"); model.replaceSource(source, "composition");
  assert.equal(model.endComposition(), false); assert.equal(model.canRedo, true);
  model.redo(); assert.equal(model.toMarkdown(), edited);
});
