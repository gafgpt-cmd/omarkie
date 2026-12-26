import { useLayoutEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { ReadingAnchor, StudyItem } from "../../shared/reading-store.ts";
import type { ReadingContext } from "../editor/MarkdownEditor";
import { paintHighlights } from "../highlight-style";

export type StudyMark = Extract<StudyItem<ReadingAnchor>, { type: "mark" }>;
export interface StudyOverlay { line: number; tabs: ReactNode; tucks: ReactNode; marks: StudyMark[] }

// Whitespace runs compare as one space: a soft break renders as "\n" but selects as " ".
const spaced = (text: string) => text.replace(/\s+/gu, " ");

export function quoteRange(block: HTMLElement, { anchor, start }: StudyMark) {
  const quote = spaced(anchor.quote), source = spaced(anchor.block).trimStart();
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT, { acceptNode: node =>
    node.parentElement?.closest('[aria-hidden="true"],.md-meta,.md-object-source,.study-floats') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT });
  const segments: { node: Text; start: number }[] = [];
  // rendered keeps one space per whitespace run; raw[i] / rawEnd[i] bound that character in the DOM text.
  let rendered = "", length = 0;
  const raw: number[] = [], rawEnd: number[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    segments.push({ node: node as Text, start: length });
    for (const char of (node.textContent ?? "").split("")) {
      const space = /\s/u.test(char);
      if (!space || !rendered.endsWith(" ")) { rendered += space ? " " : char; raw.push(length); rawEnd.push(length + char.length); }
      length += char.length;
    }
  }
  let match = rendered.indexOf(quote);
  if (match < 0 || !quote) return;
  if (rendered.indexOf(quote, match + quote.length) >= 0) {
    if (source.slice(start, start + quote.length) !== quote) return;
    for (let at = source.indexOf(quote); at < start; at = source.indexOf(quote, at + quote.length)) {
      match = rendered.indexOf(quote, match + quote.length);
      if (match < 0) return;
    }
  }
  const from = raw[match], to = rawEnd[match + quote.length - 1];
  const begin = segments.findLast(segment => segment.start <= from);
  const end = segments.findLast(segment => segment.start < to);
  if (!begin || !end) return;
  const range = document.createRange();
  range.setStart(begin.node, from - begin.start);
  range.setEnd(end.node, to - end.start);
  return range;
}

export function LearningOverlays({ root, nodes, groups }: { root: HTMLElement; nodes: ReadingContext["nodes"]; groups: StudyOverlay[] }) {
  const mount = useRef<HTMLDivElement>(null);
  // Each block given room under it, with the padding it had. The room stays between two runs of the effect below:
  // taking it away and back shortens the page for one layout, and the browser then pulls the scroll position up.
  const roomy = useRef(new Map<HTMLElement, string>());
  useLayoutEffect(() => {
    const blocks = roomy.current;
    return () => { for (const [block, old] of blocks) block.style.paddingBottom = old; blocks.clear(); };
  }, [root]);
  useLayoutEffect(() => {
    const layer = mount.current;
    if (!layer) return;
    const blocksByLine = new Map<number, string>();
    for (const node of nodes) if (!blocksByLine.has(node.line)) blocksByLine.set(node.line, node.id);
    const slots = Array.from(layer.children, (slot, index) => ({
      id: blocksByLine.get(groups[index].line),
      slot: slot as HTMLElement,
      tuck: slot.querySelector<HTMLElement>(".study-tucks")!,
      marks: groups[index].marks,
    }));
    const spaced = roomy.current;
    const painted = new Set<string>();
    let frame = 0;
    function update() {
      const origin = layer!.getBoundingClientRect();
      const children = new Map(Array.from(root.children, child => [(child as HTMLElement).dataset.cid, child as HTMLElement]));
      const placed = slots.map(group => ({ ...group, block: children.get(group.id) }));
      const added = new Set<HTMLElement>();
      for (const { block, tuck } of placed) if (block) {
        const space = tuck.childElementCount ? `${tuck.offsetHeight + 12}px` : "";
        if (!spaced.has(block)) spaced.set(block, block.style.paddingBottom);
        block.style.paddingBottom = space || spaced.get(block)!;
        added.add(block);
      }
      for (const [block, old] of spaced) if (!added.has(block)) { block.style.paddingBottom = old; spaced.delete(block); }
      const marks = new Map<string, Range[]>();
      for (const { block, slot, tuck, marks: groupMarks } of placed) {
        slot.hidden = !block;
        if (!block) continue;
        const box = block.getBoundingClientRect();
        slot.style.left = `${box.left - origin.left}px`;
        slot.style.top = `${box.top - origin.top}px`;
        slot.style.width = `${box.width}px`;
        tuck.style.top = `${box.height - (tuck.childElementCount ? tuck.offsetHeight : 0)}px`;
        for (const mark of groupMarks) {
          const range = quoteRange(block, mark);
          if (range) marks.set(mark.colour, [...marks.get(mark.colour) ?? [], range]);
        }
      }
      paintHighlights("study", marks, painted);
    }
    const schedule = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(update); };
    const resize = new ResizeObserver(schedule);
    resize.observe(root);
    for (const { tuck } of slots) resize.observe(tuck);
    const mutation = new MutationObserver(schedule);
    mutation.observe(root, { subtree: true, childList: true, characterData: true });
    root.addEventListener("load", schedule, true);
    update();
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect(); mutation.disconnect();
      root.removeEventListener("load", schedule, true);
      paintHighlights("study", new Map(), painted);
    };
  }, [root, nodes, groups]);
  return createPortal(<div className="study-overlay" ref={mount}>{groups.map(({ line, tabs, tucks }) =>
    <div className="study-placement" key={line}>
      <div className="study-tabs">{tabs}</div><div className="study-tucks">{tucks}</div>
    </div>)}</div>, root.parentElement!);
}
