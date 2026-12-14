import { useDeferredValue, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { Highlighter, Search } from "lucide-react";
import { unitAtLine } from "../../../shared/fold-project.mjs";
import type { FoldDocumentLadder } from "../../../shared/fold-units.mjs";
import { speechText } from "../../editor/markdown";
import { t } from "../../i18n";
import type { FoldMark } from "./fold-marks";
import { showing, type FoldEngine, type FoldUnitView } from "./morph";
import { between, collapse, hiddenRuns, hiddenUnits, hitUnits, openNeighbours, openSqueeze, searchHits, seamSummary, setMode, unfold, type Run, type Squeeze, type SqueezeMode } from "./squeeze";
import { stopLabel } from "./stops";
import "./fold-squeeze.css";

// Two fingers closing to this share of their first span fold what lies between them; opening past PINCH_OUT unfolds.
const PINCH_IN = 0.7;
const PINCH_OUT = 1.4;
interface Pinch { a: Element | null; b: Element | null; span: number; ratio: number }
interface Held { ladder: FoldDocumentLadder; squeeze: Squeeze; pending: number | null }

const runOf = (seam: HTMLElement): Run => [Number(seam.dataset.from), Number(seam.dataset.to)];

// The query's ranges over a unit's shown text; words the stop drops and margin riders are not text here.
function hitRanges(root: HTMLElement, query: string) {
  const nodes: Text[] = [], starts: number[] = [];
  let text = "";
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: node => node.parentElement?.closest(".fold-off, .fold-rail, .fold-rider, .fold-peek, [hidden]") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  });
  for (let node = walker.nextNode(); node; node = walker.nextNode()) { starts.push(text.length); nodes.push(node as Text); text += node.nodeValue ?? ""; }
  let at = 0;
  const locate = (offset: number) => { while (at + 1 < starts.length && starts[at + 1] <= offset) at++; return [nodes[at], offset - starts[at]] as const; };
  return searchHits(text, query).map(([from, to]) => {
    const range = new Range();
    range.setStart(...locate(from));
    const [node, offset] = locate(to - 1);
    range.setEnd(node, offset + 1);
    return range;
  });
}

// Shrinking the page is Fold: a range collapse between two picked passages, and the Marks and Hits modes that keep
// only marked passages or search hits. Each hidden run stands as one seam that says what it holds and opens on tap.
export function useFoldSqueeze({ engine, scroller, article, ladder, id, marks, off, locked, searchQuery, notify, onSqueeze, onEnterMode }: {
  engine: RefObject<FoldEngine | null>;
  scroller: RefObject<HTMLDivElement | null>;
  article: RefObject<HTMLElement | null>;
  ladder: FoldDocumentLadder;
  id: string;
  marks: readonly FoldMark[];
  // Too short to fold: nothing squeezes.
  off: boolean;
  locked: boolean;
  // The editor's current search, the Hits mode's first query.
  searchQuery?(): string;
  notify(message: string): void;
  onSqueeze?(): void;
  onEnterMode?(): void;
}) {
  const [held, setHeld] = useState<Held>(() => ({ ladder, squeeze: openSqueeze, pending: null }));
  // A new page keeps the mode and query; picked passages and folded ranges were its units.
  const fresh = (state: Held): Held => state.ladder === ladder ? state : { ladder, squeeze: { ...state.squeeze, collapsed: [], opened: new Set() }, pending: null };
  if (held.ladder !== ladder) setHeld(fresh(held));
  const { squeeze, pending } = fresh(held);
  const update = (change: (state: Held) => Partial<Held>) => setHeld(state => { const base = fresh(state); return { ...base, ...change(base) }; });
  const query = useDeferredValue(squeeze.query), hitsMode = squeeze.mode === "hits";
  const texts = useMemo(() => hitsMode ? ladder.byUnit.map(entry => speechText(entry.stops.full ?? "")) : null, [ladder, hitsMode]);
  const marked = useMemo(() => new Set(marks.flatMap(mark => mark.line === null ? [] : [unitAtLine(ladder.units, mark.line)]).filter(at => at >= 0)), [marks, ladder]);
  const boardUnits = useMemo(() => marks.flatMap(mark => mark.type === "board" && mark.line !== null ? [unitAtLine(ladder.units, mark.line)] : []).filter(at => at >= 0), [marks, ladder]);
  const keep = useMemo(() => {
    const found = squeeze.mode === "marks" ? marked : squeeze.mode === "hits" && texts ? hitUnits(texts, query) : null;
    return found?.size ? found : null;
  }, [squeeze.mode, marked, texts, query]);
  const hidden = useMemo(() => off ? new Set<number>() : hiddenUnits(ladder.byUnit.length, squeeze, keep), [off, ladder, squeeze, keep]);
  const reveal = useMemo(() => {
    const shown = new Set<number>();
    if (off || squeeze.mode === "all") return shown;
    if (keep) for (const at of keep) if (!hidden.has(at)) shown.add(at);
    for (const at of squeeze.opened) if (!hidden.has(at)) shown.add(at);
    return shown;
  }, [off, squeeze.mode, keep, squeeze.opened, hidden]);
  const plainRef = useRef<{ ladder: FoldDocumentLadder; map: Map<string, string> }>({ ladder, map: new Map() });
  const textAt = (at: number, level: "takeaway" | "key") => {
    if (plainRef.current.ladder !== ladder) plainRef.current = { ladder, map: new Map() };
    const markdown = ladder.byUnit[at]?.stops[level] ?? "", key = `${level}:${at}`;
    let text = plainRef.current.map.get(key);
    if (text === undefined) plainRef.current.map.set(key, text = markdown ? speechText(markdown) : "");
    return text;
  };
  const focusAfter = useRef<number | null>(null), pinOpen = useRef<number[]>([]), applied = useRef<{ view: FoldEngine | null; key: string }>({ view: null, key: "" });
  const input = useRef<HTMLInputElement>(null);

  function unfoldRun(run: Run) {
    focusAfter.current = run[0];
    if (squeeze.mode === "all") for (let at = run[0]; at <= run[1]; at++) pinOpen.current.push(at);
    update(state => ({ squeeze: unfold(state.squeeze, run) }));
  }
  const onUnfoldRun = useEffectEvent((run: Run) => unfoldRun(run));
  const paintHits = () => {
    if (!globalThis.Highlight || !CSS.highlights) return;
    const view = engine.current, needle = query.trim();
    if (!view || !hitsMode || !keep || !needle) { CSS.highlights.delete("fold-hit"); return; }
    const ranges = [...keep].flatMap(at => { const unit = view.units[at]; return unit && showing(unit) ? hitRanges(unit.root, needle) : []; });
    CSS.highlights.set("fold-hit", new Highlight(...ranges));
  };
  const onPaintHits = useEffectEvent(() => paintHits());
  const runsKey = hiddenRuns(hidden, ladder.byUnit.length).map(run => run.join("-")).join();
  const applyKey = `${runsKey}|${[...reveal].sort((a, b) => a - b).join(",")}|${boardUnits.join(",")}`;
  useLayoutEffect(() => {
    const view = engine.current;
    if (!view) return;
    const first = applied.current.view !== view;
    if (first) pinOpen.current = [];
    if (!first && applied.current.key === applyKey && !pinOpen.current.length) return;
    applied.current = { view, key: applyKey };
    if (first && !runsKey && !reveal.size) return;
    const pinned = new Set(pinOpen.current.splice(0));
    const wasInside = !!article.current?.contains(document.activeElement);
    const seam = (run: Run) => {
      const button = document.createElement("button"), count = run[1] - run[0] + 1, { level, text } = seamSummary(run, textAt);
      button.type = "button"; button.className = "fold-seam";
      button.dataset.from = String(run[0]); button.dataset.to = String(run[1]);
      button.title = t("Unfold these passages · Enter");
      const head = document.createElement("span");
      head.className = "fold-seam-count"; head.textContent = t("~{{n}} ¶ folded", { n: count });
      button.append(head);
      const cards = boardUnits.filter(at => at >= run[0] && at <= run[1]).length;
      if (cards) {
        const chip = document.createElement("span");
        chip.className = "fold-seam-board"; chip.dataset.foldSeamBoard = String(cards);
        chip.textContent = `▦ ${cards}`; chip.title = t("{{count}} board cards folded in here", { count: cards });
        button.append(chip);
      }
      if (text) {
        const lead = document.createElement("span"), body = document.createElement("span");
        lead.className = "fold-seam-level"; lead.textContent = stopLabel(level);
        body.className = "fold-seam-text"; body.textContent = text;
        button.append(lead, body);
      }
      // Seams outlive the render that drew them: click through to the live mode.
      button.addEventListener("click", () => onUnfoldRun(run));
      return button;
    };
    view.squeeze(hidden, seam, reveal, pinned);
    onSqueeze?.();
    if (pending !== null && (!view.units[pending] || !showing(view.units[pending]))) queueMicrotask(() => update(() => ({ pending: null })));
    const target = focusAfter.current === null ? undefined : view.units.slice(focusAfter.current).find(showing);
    focusAfter.current = null;
    if (target) { target.root.focus({ preventScroll: true }); target.root.scrollIntoView({ block: "nearest" }); }
    else if (wasInside) {
      const active = document.activeElement, activeUnit = view.unitOf(active);
      if (!article.current?.contains(active) || (activeUnit && !showing(activeUnit))) article.current?.focus({ preventScroll: true });
    }
  });
  // The first picked passage stands out until the second one is picked.
  useLayoutEffect(() => {
    const root = pending === null ? undefined : engine.current?.units[pending]?.root;
    root?.setAttribute("data-fold-picked", "");
    return () => root?.removeAttribute("data-fold-picked");
  }, [pending, ladder, id, engine]);
  // Hits mode marks the query where it reads on the page, at the current stop.
  useEffect(() => {
    onPaintHits();
    return () => { CSS.highlights?.delete("fold-hit"); };
  }, [hitsMode, keep, query, ladder]);

  function close(a: number, b: number) {
    if (!between(a, b)) notify(t("Nothing lies between these passages"));
    update(state => ({ pending: null, squeeze: collapse(state.squeeze, a, b) }));
  }
  // R or Shift+click: the first passage waits; the second folds everything between them.
  function pick(unit: FoldUnitView) {
    const at = engine.current?.units.indexOf(unit) ?? -1;
    if (at < 0 || off || locked) return;
    if (pending === null) update(() => ({ pending: at }));
    else if (pending === at) update(() => ({ pending: null }));
    else close(pending, at);
  }
  // Pinch apart on a shown passage: only the hidden passages right beside it come back. False when none is hidden.
  function spread(unit: FoldUnitView) {
    const at = engine.current?.units.indexOf(unit) ?? -1;
    if (at < 0 || off || locked || openNeighbours(squeeze, at, hidden) === squeeze) return false;
    focusAfter.current = at;
    if (squeeze.mode === "all") for (const near of [at - 1, at + 1]) if (hidden.has(near)) pinOpen.current.push(near);
    update(state => ({ squeeze: openNeighbours(state.squeeze, at, hidden) }));
    return true;
  }
  function clear(exitMode: boolean) {
    if (pending === null && (!exitMode || squeeze.mode === "all")) return;
    const inside = exitMode && !!input.current?.contains(document.activeElement);
    update(state => ({ pending: null, squeeze: exitMode && state.squeeze.mode !== "all" ? setMode(state.squeeze, "all") : state.squeeze }));
    if (inside) article.current?.focus({ preventScroll: true });
  }
  function toggle(mode: Exclude<SqueezeMode, "all">) {
    if (off) return;
    const next = squeeze.mode === mode ? "all" : mode;
    if (next !== "all") onEnterMode?.();
    const initial = next === "hits" && !squeeze.query ? searchQuery?.().trim() ?? "" : squeeze.query;
    update(state => ({ pending: null, squeeze: { ...setMode(state.squeeze, next), query: initial } }));
    if (next === "hits") requestAnimationFrame(() => input.current?.select());
    else if (input.current?.contains(document.activeElement)) article.current?.focus({ preventScroll: true });
  }
  // Esc lets go of a picked passage, then of the mode. False when there was neither.
  function escape() {
    if (pending !== null) { update(() => ({ pending: null })); return true; }
    if (squeeze.mode === "all") return false;
    const inside = !!input.current?.contains(document.activeElement);
    update(state => ({ squeeze: setMode(state.squeeze, "all") }));
    if (inside) article.current?.focus({ preventScroll: true });
    return true;
  }
  function pinched({ a, b, ratio }: Pinch) {
    const view = engine.current;
    if (!view || view.cutting || locked) return;
    if (ratio <= PINCH_IN) {
      const one = view.unitOf(a), two = view.unitOf(b);
      if (one && two && one !== two) close(view.units.indexOf(one), view.units.indexOf(two));
    } else if (ratio >= PINCH_OUT) {
      const fold = a?.closest<HTMLElement>(".fold-seam") ?? b?.closest<HTMLElement>(".fold-seam");
      if (fold) { unfoldRun(runOf(fold)); return; }
      const unit = view.unitOf(a) ?? view.unitOf(b);
      if (unit) spread(unit);
    }
  }
  const onTouchStart = useEffectEvent((event: TouchEvent, setPinch: (next: Pinch | null) => void) => {
    if (locked || event.touches.length !== 2) { setPinch(null); return; }
    const [one, two] = [event.touches[0], event.touches[1]];
    const span = Math.hypot(one.clientX - two.clientX, one.clientY - two.clientY);
    setPinch({ a: document.elementFromPoint(one.clientX, one.clientY), b: document.elementFromPoint(two.clientX, two.clientY), span, ratio: 1 });
  });
  const onPinched = useEffectEvent((done: Pinch) => pinched(done));
  const onShiftPress = useEffectEvent((event: PointerEvent) => {
    if (locked || !event.shiftKey || event.button !== 0 || event.pointerType === "touch" || (event.target as Element).closest(".fold-peek, button, a")) return;
    const unit = engine.current?.unitOf(event.target as Element);
    if (!unit) return;
    event.preventDefault();
    unit.root.focus({ preventScroll: true });
    pick(unit);
  });
  // Touch: two fingers on two passages pinching in fold what lies between; spreading on a seam or a passage opens.
  useEffect(() => {
    const element = scroller.current;
    if (!element || off) return;
    let pinch: Pinch | null = null;
    const span = (touches: TouchList) => Math.hypot(touches[0].clientX - touches[1].clientX, touches[0].clientY - touches[1].clientY);
    const start = (event: TouchEvent) => onTouchStart(event, next => { pinch = next; });
    const move = (event: TouchEvent) => {
      if (!pinch || event.touches.length !== 2) return;
      event.preventDefault();
      pinch.ratio = span(event.touches) / Math.max(1, pinch.span);
    };
    const end = (event: TouchEvent) => {
      if (!pinch || event.touches.length >= 2) return;
      const done = pinch;
      pinch = null;
      if (event.type === "touchend") onPinched(done);
    };
    // Shift+click picks a passage, as R does; the press would otherwise extend the text selection.
    const press = (event: PointerEvent) => onShiftPress(event);
    element.addEventListener("touchstart", start, { passive: true });
    element.addEventListener("touchmove", move, { passive: false });
    element.addEventListener("touchend", end);
    element.addEventListener("touchcancel", end);
    element.addEventListener("pointerdown", press, true);
    return () => {
      element.removeEventListener("touchstart", start);
      element.removeEventListener("touchmove", move);
      element.removeEventListener("touchend", end);
      element.removeEventListener("touchcancel", end);
      element.removeEventListener("pointerdown", press, true);
    };
  }, [scroller, engine, off]);

  const firstHit = () => {
    const view = engine.current;
    if (!view || !keep) return;
    const target = [...keep].sort((a, b) => a - b).map(at => view.units[at]).find(showing)?.root
      ?? article.current?.querySelector<HTMLElement>(":scope > .fold-seam");
    if (target) { target.focus({ preventScroll: true }); target.scrollIntoView({ block: "nearest" }); }
  };
  const count = keep?.size ?? 0;
  const row: ReactNode = pending !== null ? <p className="fold-bar-note" role="status">{t("Passage picked · pick another with R or Shift+click to fold what lies between · Esc cancels")}</p>
    : squeeze.mode === "hits" ? <div className="fold-squeeze-row">
      <input ref={input} type="search" className="fold-squeeze-query" value={squeeze.query} aria-label={t("Keep passages with")} placeholder={t("Search this note")}
        onChange={event => { const value = event.target.value; update(state => ({ squeeze: { ...state.squeeze, query: value, opened: new Set() } })); }}
        onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); firstHit(); } if (event.key !== "Escape") event.stopPropagation(); }} />
      <span className="fold-bar-note" role="status">{count ? t("{{n}} passages with hits", { n: count }) : query.trim() ? t("No hits") : t("Type to keep only the passages with hits")}</span>
    </div>
    : squeeze.mode === "marks" ? <p className="fold-bar-note" role="status">{count ? t("{{n}} marked passages", { n: count }) : t("No marked passages")}</p>
    : null;
  // `row` renders the same two toggles for the Fold row in the Layers panel.
  const buttons = (disabled: boolean, row?: boolean) => <>
    <button type="button" className={row ? "rail-fold-extra" : "fold-stop fold-mode"} data-mode="marks" aria-pressed={squeeze.mode === "marks"} disabled={disabled || off || (!marked.size && squeeze.mode !== "marks")}
      aria-label={row ? `${t("Fold view")}: ${t("Marks")}` : t("Marks")} title={t("Keep only marked passages · M")} onClick={() => toggle("marks")}>
      <Highlighter className="fold-mode-icon" size={14} aria-hidden="true" /><span>{t("Marks")}</span><small aria-hidden="true">M</small>
    </button>
    <button type="button" className={row ? "rail-fold-extra" : "fold-stop fold-mode"} data-mode="hits" aria-pressed={squeeze.mode === "hits"} disabled={disabled || off}
      aria-label={row ? `${t("Fold view")}: ${t("Hits")}` : t("Hits")} title={t("Keep only search hits · /")} onClick={() => toggle("hits")}>
      <Search className="fold-mode-icon" size={14} aria-hidden="true" /><span>{t("Hits")}</span><small aria-hidden="true">/</small>
    </button>
  </>;
  return { mode: squeeze.mode, marked: marked.size > 0, row, buttons, pick, spread, toggle, escape, clear, paintHits };
}
