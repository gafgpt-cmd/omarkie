// Hostile-Markdown probe, off the main thread: a single pathological paragraph can stall the
// rich renderer (thousands of nested elements) or the source highlighter (one atomic inline parse).
import { markdownLanguage } from "@codemirror/lang-markdown";
import type { Token } from "markdown-it";
import { createMarkdown } from "../../shared/markdown.mjs";

const md = createMarkdown();

// Deepest nesting, element count and longest unbroken run of rendered text: the three shapes that
// make Chromium layout of one block superlinear.
function measure(tokens: Token[]) {
  const shape = { depth: 0, elements: 0, run: 0 };
  const visit = (list: Token[], level: number) => {
    for (const token of list) {
      level += token.nesting;
      if (token.nesting === 1) shape.elements++;
      shape.depth = Math.max(shape.depth, level);
      if (token.type === "fence") shape.run = Math.max(shape.run, longestRun(token.info));
      if (token.type === "text" || token.type === "code_inline") shape.run = Math.max(shape.run, longestRun(token.content));
      if (token.children) visit(token.children, level);
    }
  };
  visit(tokens, 0);
  return shape;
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

// Per block, as an edit re-parses only the block it touches: the slowest block sets the cost of every keystroke in it.
function slowest<T>(blocks: string[], task: (block: string) => T) {
  let ms = 0;
  const values: T[] = [];
  for (const block of blocks) {
    const started = performance.now();
    try { values.push(task(block)); } catch { return { ms: Infinity, values: null }; }
    ms = Math.max(ms, performance.now() - started);
  }
  return { ms, values };
}

self.onmessage = ({ data: blocks }: MessageEvent<string[]>) => {
  const rich = slowest(blocks, block => measure(md.parse(block, {})));
  const shape = rich.values?.reduce((all, item) => ({ depth: Math.max(all.depth, item.depth), elements: Math.max(all.elements, item.elements), run: Math.max(all.run, item.run) })) ?? { depth: Infinity, elements: Infinity, run: Infinity };
  postMessage({ kind: "rich", ms: rich.ms, ...shape });
  postMessage({ kind: "source", ms: slowest(blocks, block => markdownLanguage.parser.parse(block)).ms });
};
