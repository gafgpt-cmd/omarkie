// Would a view freeze on this note? A single pathological paragraph can stall the rich renderer (thousands of nested
// elements) or the source highlighter (one atomic inline parse), and thousands of smaller ones the parse of the whole note.
import { markdownLanguage } from "@codemirror/lang-markdown";
import type { Token } from "markdown-it";
import { guardBlockSize } from "../../shared/document-syntax.mjs";
import { createMarkdown } from "../../shared/markdown.mjs";

// Chromium parses N nested inline elements in roughly quadratic time: 20 000 froze the window for
// minutes, a few hundred render instantly.
const depthLimit = 128;
// Rows and cells of one table, or links of one paragraph, all render at once: 60 000 elements took 45 s, 5 000 about 1 s.
const elementLimit = 5_000;
// One unbroken run of monospace text with ligatures wraps quadratically: 10 000 characters took 0.6 s.
const runLimit = 4_000;
// An edit re-parses the block it touches, so a read over this (ms) makes every keystroke in the block lag.
const budget = 250;
// Opening a note reads all of it at once: this many readings of the ordinary text below take half a second on a quiet
// computer. A longer note may take six times what ordinary text of its length does: tables and lists take up to five.
const notePieces = 24, noteRatio = 6;

const md = createMarkdown();
const sentence = "The rest of the page is *ordinary* text that [anyone](note.md) could have written. ";
const ordinary = sentence.repeat(Math.ceil(250_000 / sentence.length));
// pieces: how many times each parser reads the ordinary text within the budget on a quiet computer.
const readers = [
  { pieces: 12, read: (text: string) => renders(md.parse(text, {})) },
  { pieces: 4, read: (text: string) => { markdownLanguage.parser.parse(text); return true; } },
];

// Deepest nesting, element count and longest unbroken run of rendered text: the three shapes that
// make Chromium layout of one block superlinear.
function renders(tokens: Token[]) {
  let depth = 0, elements = 0, run = 0;
  const visit = (list: Token[], level: number) => {
    for (const token of list) {
      level += token.nesting;
      if (token.nesting === 1) elements++;
      depth = Math.max(depth, level);
      if (token.type === "fence") run = Math.max(run, longestRun(token.info));
      if (token.type === "text" || token.type === "code_inline") run = Math.max(run, longestRun(token.content));
      if (token.children) visit(token.children, level);
    }
  };
  visit(tokens, 0);
  return depth <= depthLimit && elements <= elementLimit && run <= runLimit;
}

function longestRun(text: string) {
  let longest = 0, current = 0;
  for (let at = 0; at < text.length; at++) {
    const code = text.charCodeAt(at);
    current = code === 32 || code === 9 || code === 10 ? 0 : current + 1;
    if (current > longest) longest = current;
  }
  return longest;
}

// blocks: the whole note. step runs after every read, so a caller waiting on a slow computer can tell it from a stuck parser.
export function judgeMarkdown(blocks: string[], step: () => void, now = () => performance.now()) {
  const timed = (read: () => unknown) => {
    const started = now(), good = read() !== false, ms = now() - started;
    step();
    return { good, ms };
  };
  // The clock alone would condemn ordinary text on a busy computer. Whatever slows this computer slows ordinary text read
  // right after the note's own as much, so only text that also takes longer than a fixed amount of that is too slow.
  const quick = (block: string) => readers.every(({ read, pieces }) => {
    const excess = () => {
      const { good, ms } = timed(() => read(block));
      if (!good) return Infinity;
      if (ms <= budget) return 0;
      let spent = 0;
      for (let piece = 0; piece < pieces; piece++) if ((spent += timed(() => read(ordinary)).ms) >= ms) return 0;
      return ms / spent;
    };
    const first = excess();
    // One pause of the whole computer can fall on the block alone, so a near miss gets a second read.
    return first === 0 || first < 4 && excess() === 0;
  });
  let size = 0, total = 0, spent = 0, compared = 0;
  const quickSoFar = (block: string) => {
    size += block.length;
    total += timed(() => md.parse(block, {})).ms;
    while (total > budget && spent < total) {
      if (compared++ >= Math.max(notePieces, noteRatio * size / ordinary.length)) return false;
      spent += timed(() => md.parse(ordinary, {})).ms;
    }
    return true;
  };
  try {
    return blocks.every(block => (blocks.length === 1 || quickSoFar(block)) && (block.length <= guardBlockSize || quick(block)));
  } catch {
    // A parser that runs out of stack here would do so in the view as well.
    return false;
  }
}
