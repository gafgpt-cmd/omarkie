import { useEffectEvent, useLayoutEffect, useState, type RefObject } from "react";
import { flushSync } from "react-dom";

type Part = { block: number; start: number; end?: number; height: number; spans: boolean };

function wideMetrics(parts: Part[]) {
  const stack = parts.filter(part => !part.spans);
  const total = stack.reduce((sum, part) => sum + part.height, 0);
  let left = 0, height = total, rag = total;
  for (let at = 0; at < stack.length - 1; at++) {
    left += stack[at].height;
    const right = total - left;
    if (Math.max(left, right) >= height) continue;
    height = Math.max(left, right);
    rag = Math.abs(left - right);
  }
  return { height: height + parts.reduce((sum, part) => sum + (part.spans ? part.height : 0), 0), rag };
}

// Columns that end further apart than this read as a hole in the sheet.
const MAX_RAG = 180;

/** `screen` with one table continued in the next column, at the row that levels the columns best; unchanged when none does. */
function levelled(screen: Part[], tables: Map<number, { heights: number[]; frame: number }>) {
  let best = screen, { height, rag } = wideMetrics(screen);
  if (rag <= MAX_RAG) return screen;
  screen.forEach((part, at) => {
    const table = tables.get(part.block);
    if (!table || part.spans) return;
    const end = part.end ?? table.heights.length;
    for (let cut = part.start + 1; cut < end; cut++) {
      const piece = (from: number, to: number) => ({ ...part, start: from, end: to, height: table.frame + table.heights.slice(from, to).reduce((sum, value) => sum + value, 0) });
      const split = [...screen.slice(0, at), piece(part.start, cut), piece(cut, end), ...screen.slice(at + 1)], next = wideMetrics(split);
      if (next.rag < rag && next.height <= height) { best = split; ({ height, rag } = next); }
    }
  });
  return best;
}

function outerHeight(element: HTMLElement) {
  return element.getBoundingClientRect().height + (parseFloat(getComputedStyle(element).marginBottom) || 0);
}

export function useEstudioDensity(pane: RefObject<HTMLDivElement | null>, sheet: object | undefined, wide: boolean) {
  const [size, setSize] = useState("");
  const [plan, setPlan] = useState<{ sheet: object; size: string; wide: boolean; screens: Part[][] }>();
  const current = plan?.sheet === sheet && plan?.size === size && plan?.wide === wide ? plan : undefined;

  useLayoutEffect(() => {
    const element = pane.current;
    if (!element?.clientHeight) return;
    let live = true;
    const update = () => {
      if (live) setSize(`${element.clientWidth}:${element.clientHeight}:${document.fonts.status}`);
    };
    const observer = new ResizeObserver(update);
    observer.observe(element);
    document.fonts.addEventListener("loadingdone", update);
    update();
    return () => { live = false; observer.disconnect(); document.fonts.removeEventListener("loadingdone", update); };
  }, [pane]);

  const measure = useEffectEvent(() => {
    const element = pane.current, grid = element?.querySelector<HTMLElement>(".fold-estudio-grid");
    if (!sheet || current || !element || !grid || !size || !element.clientHeight) return;
    const height = element.clientHeight;
    const gridTop = grid.getBoundingClientRect().top - element.getBoundingClientRect().top + element.scrollTop;
    const badge = element.querySelector<HTMLElement>(".fold-estudio-badge");
    const covered = badge ? outerHeight(badge) + (parseFloat(getComputedStyle(badge).top) || 0) : 0;
    const twoColumns = getComputedStyle(grid).columnCount === "2";
    const screens: Part[][] = [[]];
    const tables = new Map<number, { heights: number[]; frame: number }>();
    let limit = height - gridTop - covered;
    let stack: number[] = [], footer = 0;
    const next = () => {
      screens.push([]);
      stack = []; footer = 0; limit = height - covered;
    };
    function fits(cost: number, spans: boolean) {
      const total = stack.reduce((sum, value) => sum + value, spans ? 0 : cost);
      const fullWidth = footer + (spans ? cost : 0);
      if (total + fullWidth <= limit) return true;
      if (!twoColumns) return false;
      let left = 0;
      for (const block of stack) {
        left += block;
        if (Math.max(left, total - left) + fullWidth <= limit) return true;
      }
      return false;
    }
    [...grid.children].forEach((child, block) => {
      if (!(child instanceof HTMLElement)) return;
      const heights = [...child.querySelectorAll<HTMLElement>("[data-estudio-row]")].map(outerHeight);
      const blockHeight = outerHeight(child);
      const spans = twoColumns && getComputedStyle(child).columnSpan === "all";
      const room = height - covered;
      const frame = Math.max(0, blockHeight - heights.reduce((sum, value) => sum + value, 0));
      if (child.querySelector(".fold-estudio-table")) tables.set(block, { heights, frame });
      function add(start: number, end: number | undefined, cost: number) {
        screens.at(-1)!.push({ block, start, end, height: cost, spans });
        if (spans) footer += cost; else stack.push(cost);
      }
      if (blockHeight <= room || !heights.length) {
        if (!fits(blockHeight, spans)) next();
        add(0, heights.length || undefined, blockHeight);
        return;
      }
      let start = 0;
      while (start < heights.length) {
        let end = start + 1, used = frame + heights[start];
        if (!fits(used, spans)) next();
        while (end < heights.length && fits(used + heights[end], spans)) used += heights[end++];
        add(start, end, used);
        start = end;
      }
    });
    if (twoColumns) {
      // A greedy break can strand a tall block in one column. Slide each break without adding another screen.
      for (let at = 0; at < screens.length - 1; at++) {
        const left = screens[at], right = screens[at + 1], joined = [...left, ...right];
        const firstLimit = at ? height - covered : height - gridTop - covered;
        let best = left.length, rag = Math.max(wideMetrics(left).rag, wideMetrics(right).rag);
        for (let cut = 1; cut < joined.length; cut++) {
          if (cut === left.length) continue;
          const first = wideMetrics(joined.slice(0, cut)), second = wideMetrics(joined.slice(cut));
          const worse = Math.max(first.rag, second.rag);
          if (first.height > firstLimit || second.height > height - covered || worse >= rag) continue;
          best = cut;
          rag = worse;
        }
        if (best !== left.length) {
          screens[at] = joined.slice(0, best);
          screens[at + 1] = joined.slice(best);
        }
      }
      screens.forEach((screen, at) => { screens[at] = levelled(screen, tables); });
    }
    setPlan({ sheet, size, wide, screens });
  });
  useLayoutEffect(() => {
    const element = pane.current;
    if (!element || !sheet || current || !size) return;
    const observer = new ResizeObserver(() => flushSync(() => measure()));
    observer.observe(element);
    return () => observer.disconnect();
  }, [pane, sheet, wide, size, current]);

  return current?.screens;
}
