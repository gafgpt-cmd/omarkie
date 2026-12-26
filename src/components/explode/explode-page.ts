// Reads the ink on the live page: each stroke in page pixels and the words around it.
import { htmlFragment } from "../../editor/htmlFragment";
import { renderMarkdown } from "../../editor/markdown";
import { boxPoints } from "../../../shared/ink-core.mjs";
import { resolveBox } from "../../glass/ink-model";
import type { PageInk, PageStroke, PageWord } from "./explode-ink";
import type { ArtefactInput, PartInput } from "./explode-model";

// Chinese and Japanese have no spaces: each character is a word of its own there.
const wordPattern = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|[^\s\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+/gu;

function wordsOf(block: HTMLElement): PageWord[] {
  const words: PageWord[] = [], range = document.createRange();
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  let gap = true, holder: Element | null = null;
  const add = (text: string, rect: DOMRect) => {
    if (rect.width >= 1 && rect.height >= 1) words.push({ text, gap, x: rect.x, y: rect.y, w: rect.width, h: rect.height });
  };
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node instanceof HTMLImageElement) { gap = true; if (node.alt.trim()) add(node.alt.trim(), node.getBoundingClientRect()); }
    if (!(node instanceof Text) || node.parentElement?.closest(".katex-mathml, button, script, style")) continue;
    const box = node.parentElement?.closest("li, td, th, p, div, pre") ?? null;
    if (box !== holder) { gap = true; holder = box; }
    let end = 0;
    for (const match of node.data.matchAll(wordPattern)) {
      if (match.index > end) gap = true;
      end = match.index + match[0].length;
      range.setStart(node, match.index); range.setEnd(node, end);
      add(match[0], range.getBoundingClientRect());
      gap = false;
    }
    if (end < node.data.length) gap = true;
  }
  return words;
}

export function readInk(page: HTMLElement, parts: readonly PartInput[], artefacts: readonly ArtefactInput[], documentId: string): PageInk {
  const strokes = new Map<string, PageStroke>(), words = new Map<number, PageWord[]>(), blocks = new Map<number, HTMLElement | undefined>();
  // A long note draws only the blocks near the view: the others are laid out for a moment in a hidden copy of the page.
  let hidden: HTMLElement | undefined;
  const blockAt = (line: number) => {
    if (blocks.has(line)) return blocks.get(line);
    const part = parts.find(item => item.line === line);
    let block = part?.cid ? page.querySelector<HTMLElement>(`:scope > [data-cid="${CSS.escape(part.cid)}"]`) ?? undefined : undefined;
    if (!block && part) {
      if (!hidden) {
        hidden = page.cloneNode(false) as HTMLElement;
        for (const name of ["id", "contenteditable", "tabindex", "role"]) hidden.removeAttribute(name);
        hidden.setAttribute("aria-hidden", "true");
        Object.assign(hidden.style, { position: "absolute", top: "0", left: "0", width: `${page.offsetWidth}px`, visibility: "hidden", pointerEvents: "none" });
        page.parentElement?.append(hidden);
      }
      const holder = document.createElement("div");
      holder.append(htmlFragment(renderMarkdown(part.source, documentId), holder));
      block = holder.firstElementChild instanceof HTMLElement ? holder.firstElementChild : undefined;
      if (block) hidden.append(block);
    }
    blocks.set(line, block);
    return block;
  };
  try {
    for (const item of artefacts) {
      if (item.kind !== "ink" || !item.points?.length || !item.box) continue;
      const block = blockAt(item.line), rect = block && resolveBox(block, item.box)?.getBoundingClientRect();
      if (!block || !rect?.width || !rect.height) continue;
      if (!words.has(item.line)) words.set(item.line, wordsOf(block));
      strokes.set(item.id, { id: item.id, stroke: item.id.replace(/:\d+$/u, ""), line: item.line, size: item.size, colour: item.colour, tool: item.tool,
        points: boxPoints({ points: item.points, drawn: item.drawn }, rect).map(([x, y, pressure]) => [rect.x + x, rect.y + y, pressure]) });
    }
  } finally { hidden?.remove(); }
  return { strokes, words };
}
