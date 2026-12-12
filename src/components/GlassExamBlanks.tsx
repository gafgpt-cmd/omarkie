import { memo, useLayoutEffect, useRef, useState } from "react";
import type { GlassBlock } from "../glass/anchor-map";
import type { ExamBlank, ExamUnit } from "../glass/exam-blanks";
import { t } from "../i18n";
import "./glass-exam.css";

type Piece = { node: Text; from: number };
type Read = { text: string; pieces: Piece[]; emphasis: ExamUnit["emphasis"] };

// Nested lists are their own units; markdown markers and editor chrome are not read text.
const skipped = "ul, ol, pre, script, style, [aria-hidden='true'], .md-meta, .md-object-source, .md-newline, .md-ui";

/** The unit's own text in reading order, with its bold and highlighted spans; nested lists are their own units. */
function read(element: HTMLElement): Read {
  const pieces: Piece[] = [], emphasis: { start: number; end: number; mark?: boolean }[] = [];
  let text = "";
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT, {
    acceptNode: node => {
      const skip = node.parentElement?.closest(skipped);
      return skip && skip !== element && element.contains(skip) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
    },
  });
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    const from = text.length, value = node.data;
    pieces.push({ node, from });
    text += value;
    const strong = node.parentElement?.closest("strong, b, mark");
    if (strong && element.contains(strong) && value.trim()) {
      const last = emphasis.at(-1), mark = strong.tagName === "MARK";
      if (last && last.end === from && last.mark === mark) last.end = text.length;
      else emphasis.push({ start: from, end: text.length, mark });
    }
  }
  return { text, pieces, emphasis };
}

function units(element: HTMLElement): HTMLElement[] {
  if (element.matches("p")) return [element];
  if (element.matches("ul, ol")) return [...element.querySelectorAll<HTMLElement>("li")];
  if (element.matches("blockquote, aside, div, details, dl")) return [...element.querySelectorAll<HTMLElement>("p, li, dd")]
    .filter(unit => !unit.parentElement?.closest("p, li, dd") || !element.contains(unit.parentElement.closest("p, li, dd")));
  return [];
}

/** Readable units of the page in order: paragraphs, quotes, callouts and single list items. */
export function examUnits(blocks: readonly GlassBlock[]): { units: ExamUnit[]; places: Map<string, HTMLElement> } {
  const out: ExamUnit[] = [], places = new Map<string, HTMLElement>(), texts = new Map<HTMLElement, string>();
  const own = (element: HTMLElement) => { let text = texts.get(element); if (text === undefined) { text = read(element).text; texts.set(element, text); } return text; };
  for (const block of blocks) {
    const element = block.element;
    if (!element?.isConnected) continue;
    for (const [at, item] of units(element).entries()) {
      const { text, emphasis } = read(item), key = `${block.line}:${at}`;
      if (!text.trim()) continue;
      places.set(key, item);
      if (item.tagName !== "LI" || !item.parentElement) { out.push({ key, text, emphasis }); continue; }
      const list = item.parentElement, before = list.previousElementSibling;
      const siblings = [...list.children].filter((child): child is HTMLElement => child instanceof HTMLElement && child.tagName === "LI");
      const lead = before instanceof HTMLElement && before.matches("p") ? own(before) : block.headings.at(-1);
      out.push({ key, text, emphasis, list: { index: siblings.indexOf(item), items: siblings.map(own), ...(lead ? { lead: lead.slice(0, 120) } : {}) } });
    }
  }
  return { units: out, places };
}

function rangeOf(element: HTMLElement, start: number, end: number) {
  const { pieces } = read(element);
  const at = (offset: number, closing: boolean) => {
    for (const piece of pieces) {
      const length = piece.node.data.length;
      if (offset < piece.from + length || (closing && offset === piece.from + length)) return { node: piece.node, offset: Math.max(0, offset - piece.from) };
    }
    return undefined;
  };
  const from = at(start, false), to = at(end, true);
  if (!from || !to) return undefined;
  const range = document.createRange();
  range.setStart(from.node, from.offset);
  range.setEnd(to.node, to.offset);
  return range;
}

type Chip = { id: string; kind: ExamBlank["kind"]; boxes: { x: number; y: number; w: number; h: number }[] };

// Exam mode's ice is a chip over each hidden fact, not a sheet over each block: the sentence around it stays
// readable, so the question is the page itself. A click thaws one chip.
export default memo(function GlassExamBlanks({ blanks, places, layer, tick, revealed, current, onReveal }: {
  blanks: readonly ExamBlank[]; places: ReadonlyMap<string, HTMLElement>; layer: HTMLElement | null; tick: unknown;
  revealed: ReadonlySet<string>; current?: string; onReveal(id: string): void;
}) {
  const [chips, setChips] = useState<Chip[]>([]);
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!layer) return;
    const frame = layer.getBoundingClientRect(), next: Chip[] = [];
    for (const blank of blanks) {
      const element = places.get(blank.key), range = element?.isConnected ? rangeOf(element, blank.start, blank.end) : undefined;
      if (!range) continue;
      const boxes = [...range.getClientRects()].filter(rect => rect.width > 1 && rect.height > 1)
        .map(rect => ({ x: Math.round(rect.left - frame.left) - 2, y: Math.round(rect.top - frame.top) - 1, w: Math.round(rect.width) + 4, h: Math.round(rect.height) + 2 }));
      if (boxes.length) next.push({ id: blank.id, kind: blank.kind, boxes });
    }
    setChips(next);
  }, [blanks, places, layer, tick]);
  useLayoutEffect(() => {
    if (!current) return;
    host.current?.querySelector<HTMLElement>(`[data-exam-blank="${CSS.escape(current)}"]`)?.scrollIntoView?.({ block: "center", behavior: "instant" as ScrollBehavior });
  }, [current, chips]);
  return <div className="glass-exam-blanks" ref={host} data-exam-blanks={chips.length}>
    {chips.map((chip, order) => chip.boxes.map((box, part) => {
      const thawed = revealed.has(chip.id);
      const style = { left: box.x, top: box.y, width: box.w, height: box.h };
      const shared = { "data-exam-blank": chip.id, "data-kind": chip.kind, "data-revealed": thawed || undefined, "data-current": current === chip.id || undefined };
      return part === 0 && !thawed
        ? <button type="button" key={`${chip.id}:${part}`} className="glass-exam-blank" style={style} {...shared}
            aria-label={t("Hidden fact {{n}}: reveal", { n: order + 1 })} onClick={() => onReveal(chip.id)} />
        : <span key={`${chip.id}:${part}`} className="glass-exam-blank" style={style} aria-hidden="true" {...shared}
            onClick={thawed ? undefined : () => onReveal(chip.id)} />;
    }))}
  </div>;
});
