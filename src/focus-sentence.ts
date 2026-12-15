import { useEffect } from "react";

// Focus mode, Sentence: the caret's sentence stays bright and the rest of its paragraph dims.
// Painted with a CSS highlight, so the page DOM is never touched; nothing runs unless Sentence is on.
const focusDimHighlight = "omarkie-focus-dim";

const block = (node: Node | null) => {
  for (let element = node instanceof Element ? node : node?.parentElement; element; element = element.parentElement)
    if (element.parentElement?.classList.contains("rich-document") && element.hasAttribute("data-cid")) return element;
  return null;
};

function texts(root: Element) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT), nodes: Text[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) nodes.push(node as Text);
  return nodes;
}

// Offsets into the paragraph's text, back to a DOM point.
function point(nodes: readonly Text[], offset: number): [Text, number] {
  let at = 0;
  for (const node of nodes) {
    if (offset <= at + node.length) return [node, offset - at];
    at += node.length;
  }
  const last = nodes.at(-1)!;
  return [last, last.length];
}

/** The [start, end) text offsets of the sentence holding `caret` in `text`. */
function sentenceAt(text: string, caret: number, segmenter: Intl.Segmenter): [number, number] {
  let found: [number, number] = [0, text.length];
  for (const { index, segment } of segmenter.segment(text)) {
    found = [index, index + segment.length];
    if (caret < index + segment.length) break;
  }
  return found;
}

function paintSentence(segmenter: Intl.Segmenter) {
  const selection = window.getSelection(), anchor = selection?.rangeCount ? selection.anchorNode : null;
  const paragraph = block(anchor);
  const nodes = paragraph ? texts(paragraph) : [];
  if (!anchor || !paragraph || !nodes.length) { CSS.highlights.delete(focusDimHighlight); return; }
  let caret = 0;
  if (anchor instanceof Text) {
    for (const node of nodes) { if (node === anchor) { caret += selection!.anchorOffset; break; } caret += node.length; }
  } else {
    const before = document.createRange();
    before.setStart(paragraph, 0); before.setEnd(anchor, selection!.anchorOffset);
    for (const node of nodes) if (before.comparePoint(node, node.length) === 0) caret += node.length;
  }
  const text = nodes.map(node => node.data).join(""), [start, end] = sentenceAt(text, caret, segmenter);
  const ranges: Range[] = [];
  for (const [from, to] of [[0, start], [end, text.length]]) {
    if (from >= to) continue;
    const range = document.createRange();
    range.setStart(...point(nodes, from)); range.setEnd(...point(nodes, to));
    ranges.push(range);
  }
  CSS.highlights.set(focusDimHighlight, new Highlight(...ranges));
}

export function useSentenceFocus(on: boolean) {
  useEffect(() => {
    if (!on || typeof CSS === "undefined" || !CSS.highlights || typeof Intl.Segmenter !== "function") return;
    const segmenter = new Intl.Segmenter(document.documentElement.lang || undefined, { granularity: "sentence" });
    let frame = 0;
    const paint = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => paintSentence(segmenter)); };
    paint();
    document.addEventListener("selectionchange", paint);
    document.addEventListener("input", paint, true);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("selectionchange", paint);
      document.removeEventListener("input", paint, true);
      CSS.highlights.delete(focusDimHighlight);
    };
  }, [on]);
}
