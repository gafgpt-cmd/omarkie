import type { ArrowWord } from "../../shared/glass-marks.mjs";

// An arrow end pinned to one word: found under the pointer, then re-found after the text reflows.
const wordPattern = /[\p{L}\p{N}][\p{L}\p{N}'’_-]*/gu;
const prefixWidth = 24;
const slack = 1;

function texts(node: HTMLElement) {
  const walker = node.ownerDocument.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  const list: { node: Text; start: number }[] = [];
  let start = 0;
  for (let current = walker.nextNode(); current; current = walker.nextNode()) {
    const text = current as Text;
    list.push({ node: text, start });
    start += text.data.length;
  }
  return list;
}

function hits(rects: DOMRectList, x: number, y: number) {
  for (const rect of Array.from(rects))
    if (x >= rect.left - slack && x <= rect.right + slack && y >= rect.top - slack && y <= rect.bottom + slack) return rect;
  return undefined;
}

const squash = (text: string) => text.replace(/\s+/g, " ");

export function wordAt(node: HTMLElement, clientX: number, clientY: number): { word: ArrowWord; rect: DOMRect } | undefined {
  const range = node.ownerDocument.createRange();
  const all = texts(node);
  let full: string | undefined;
  for (const { node: text, start } of all) {
    range.selectNodeContents(text);
    if (!hits(range.getClientRects(), clientX, clientY)) continue;
    for (const match of text.data.matchAll(wordPattern)) {
      range.setStart(text, match.index);
      range.setEnd(text, match.index + match[0].length);
      const rect = hits(range.getClientRects(), clientX, clientY);
      if (!rect) continue;
      full ??= all.map(item => item.node.data).join("");
      const index = start + match.index;
      return { word: { exact: match[0].slice(0, 80), prefix: squash(full.slice(Math.max(0, index - prefixWidth), index)).slice(-40), index }, rect };
    }
  }
  return undefined;
}

// The same word again: the occurrence whose preceding text still matches wins, then the nearest one.
export function wordRect(node: HTMLElement, word: ArrowWord): DOMRect | undefined {
  const all = texts(node);
  const full = all.map(item => item.node.data).join("");
  let best: { index: number; score: number } | undefined;
  for (let at = full.indexOf(word.exact); at >= 0; at = full.indexOf(word.exact, at + 1)) {
    const before = full.charAt(at - 1), after = full.charAt(at + word.exact.length);
    if (/[\p{L}\p{N}]/u.test(before) || /[\p{L}\p{N}]/u.test(after)) continue;
    const prefix = squash(full.slice(Math.max(0, at - prefixWidth), at)).slice(-40);
    const score = (prefix === word.prefix ? 0 : 1_000_000) + Math.abs(at - word.index);
    if (!best || score < best.score) best = { index: at, score };
  }
  if (!best) return undefined;
  const range = node.ownerDocument.createRange();
  const end = best.index + word.exact.length;
  const first = all.findLast(item => item.start <= best.index);
  const last = all.findLast(item => item.start < end);
  if (!first || !last) return undefined;
  range.setStart(first.node, best.index - first.start);
  range.setEnd(last.node, end - last.start);
  return range.getClientRects()[0] ?? undefined;
}
