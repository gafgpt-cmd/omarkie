import type { ReadingBlock, ReadingTarget } from "../../shared/reading-store.ts";
import type { EditorHandle, ReadingContext } from "../editor/MarkdownEditor";
import { payloadInputBytes } from "../../shared/payload-endpoint.mjs";

// The longest start of the note that fits one Tutor ask.
export function noteHead(content: string) {
  let head = content.slice(0, payloadInputBytes);
  while (new TextEncoder().encode(head).length > payloadInputBytes) head = head.slice(0, Math.floor(head.length * 0.9));
  return head;
}

function paths(context: ReadingContext) {
  const stack: typeof context.headings[number][] = [];
  let cursor = 0;
  return (line: number) => {
    while (context.headings[cursor]?.line <= line) {
      const next = context.headings[cursor++];
      while (stack.length && stack.at(-1)!.level >= next.level) stack.pop();
      stack.push(next);
    }
    return stack.map(heading => heading.text);
  };
}

export function readingBlocks(context: ReadingContext): ReadingBlock[] {
  const headingPath = paths(context);
  if (!context.nodes.length) return context.text.split("\n").flatMap((block, index) => block.trim() ? [{ block, line: index + 1, headings: [] }] : []);
  const blocks: ReadingBlock[] = [];
  for (const node of context.nodes) if (node.source.trim()) blocks.push({ block: node.source, line: node.line, headings: headingPath(node.line) });
  return blocks;
}

type Box = { left: number; right: number; top: number; bottom: number };
export interface StudySelection { target: ReadingTarget; x: number; y: number; box: Box; range?: { start: number; end: number } }
export function readingSelection(editor: EditorHandle, surface: HTMLElement, image?: HTMLImageElement): StudySelection | undefined {
  const rich = surface.matches(".rich-document"), native = window.getSelection(), context = editor.readingContext();
  if (!context) return;
  let quote: string, rect: Box | null;
  const { from, to, index, nodes, text } = context;
  if (image && rich && (native?.isCollapsed ?? true)) {
    const id = image.closest<HTMLElement>("[data-cid]")?.dataset.cid;
    const node = id && nodes.find(node => node.id === id);
    if (!node) return;
    const rect = image.getBoundingClientRect();
    return { target: { block: node.source, line: node.line, headings: paths(context)(node.line), quote: image.alt.trim() || node.source }, x: rect.left, y: rect.bottom, box: rect };
  }
  if (rich) {
    if (!native || native.isCollapsed || !surface.contains(native.anchorNode) || !surface.contains(native.focusNode)) return;
    rect = native.getRangeAt(0).getBoundingClientRect();
    quote = native.toString().trim() || text.slice(from, to).trim();
  } else {
    if (from === to) return;
    rect = native && !native.isCollapsed && surface.contains(native.anchorNode) && surface.contains(native.focusNode)
      ? native.getRangeAt(0).getBoundingClientRect() : editor.view()?.coordsAtPos(to, -1) ?? null;
    quote = text.slice(from, to).trim();
  }
  if (!rect || !quote) return;
  const anchorEl = rich && native?.anchorNode ? (native.anchorNode instanceof Element ? native.anchorNode : native.anchorNode.parentElement) : null;
  const domId = anchorEl?.closest<HTMLElement>("[data-cid]")?.dataset.cid;
  const domNode = domId ? nodes.find(candidate => candidate.id === domId) : undefined;
  const cursorNode = nodes[index + Number(!!nodes[index] && nodes[index].to < from)];
  const node = rich && domNode && (from === to || domNode !== cursorNode) ? domNode : cursorNode;
  const start = node ? 0 : text.lastIndexOf("\n", from - 1) + 1, end = node ? 0 : text.indexOf("\n", from);
  const line = node?.line ?? 1 + (text.slice(0, start).match(/\n/g)?.length ?? 0);
  const block = node?.source || text.slice(start, end < 0 ? undefined : end);
  if (!block.trim()) return;
  const blockStart = node?.from ?? start, blockEnd = node?.to ?? (end < 0 ? text.length : end);
  const offset = (position: number) => text.slice(blockStart, position).normalize("NFC").replace(/\s+/gu, " ").trimStart().length;
  let range = to > from && to <= blockEnd && from >= blockStart ? { start: offset(from), end: offset(to) } : undefined;
  if (rich && (!range || range.start >= range.end)) {
    const normBlock = block.normalize("NFC").replace(/\s+/gu, " ").trim();
    const normQuote = quote.normalize("NFC").replace(/\s+/gu, " ").trim();
    const at = normQuote ? normBlock.indexOf(normQuote) : -1;
    range = at >= 0 ? { start: at, end: at + normQuote.length } : undefined;
  }
  if (range && range.start >= range.end) range = undefined;
  return { target: { block, line, headings: paths(context)(line), quote }, x: rect.left, y: rect.bottom, box: rect, range };
}
