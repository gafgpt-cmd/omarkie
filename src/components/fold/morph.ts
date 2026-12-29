import { morphPlan, scrubSegment, nearestStop, WORD_MORPH_LIMIT } from "../../../shared/fold-morph.mjs";
import type { DocumentUnit, FoldDocumentLadder } from "../../../shared/fold-units.mjs";
import { renderMarkdown } from "../../editor/markdown";
import { hiddenRuns, type Run } from "./squeeze";
import { STOPS } from "./stops";

export const GLIDE_MS = 180;
const FADE_MS = 120;
// One screen either side is near: it lays out fully, so motion there is never clipped. Farther units that resize late are re-held (`settle`).
const NEAR_SCREENS = 1;
// Bound each off-screen batch before layout; reading geometry per arrival forces a reflow for every unit.
const ARRIVE_WORDS = WORD_MORPH_LIMIT;
// A window that never renders (hidden) runs no frames: deferred work then waits this long at most.
const FRAME_FALLBACK_MS = 50;
// An explicit hold (stop change or peek) lasts across slow or 1 Hz hidden-window frames until an external scroll; after a
// scroll, an observer-picked anchor holds late heights for this window.
const SETTLE_MS = 500;
// One catch-up task flips off-screen words for at most this long.
const CATCH_UP_MS = 8;
// The browser lays out content-visibility:auto units near the viewport, not only on it: words within two screens stay current.
const RENDER_SCREENS = 2;
// Opening a long note builds its units a slice at a time: each slice stays well under a 50 ms long task.
const BUILD_SLICE_MS = 12;
// Elements that are one token: their text is not the author's running prose, or not text at all.
const ATOM = "img,video,iframe,code,.mathjax-node";
const BLOCK = "p,li,h1,h2,h3,h4,h5,h6,blockquote,tr,dt,dd,figure,pre,aside,details";
const ALL = (1 << STOPS.length) - 1;
const SQUEEZED = "fold-squeezed";

export interface WordUnit { kind: "words"; unit: DocumentUnit; root: HTMLElement; present: number; stop: number; shown: number; tokens: HTMLElement[]; bits: Uint8Array; blocks: HTMLElement[]; blockBits: Uint8Array }
interface RawUnit { kind: "raw"; unit: DocumentUnit; root: HTMLElement; present: number; stop: number; variants: HTMLElement[] }
export type FoldUnitView = WordUnit | RawUnit;
interface Move { element: HTMLElement; dx: number; dy: number }
type Point = readonly [number, number];
// Mark riders: chips and ink that sit on a unit's margins. `capture` reads where marks are before a commit,
// `paint` lays the riders out for the committed stops and says which new rider glides out of which point.
export interface Riders { capture(): void; paint(): Map<HTMLElement, Point> }
interface Segment { from: number; to: number; moves: Move[]; fades: HTMLElement[]; offset: number; live: boolean }
// Corte geometry for one near unit: dropped tokens by centre x, dropped raw blocks by left edge (scroller-relative).
interface CutGeometry { tokens: HTMLElement[]; centres: Float64Array; gone: Uint8Array; blocks: HTMLElement[]; lefts: Float64Array }

// Runs once at the next frame, before it paints, or after FRAME_FALLBACK_MS if none comes. Returns a cancel.
function nextFrame(run: () => void) {
  const frame = requestAnimationFrame(() => { clearTimeout(timer); run(); });
  const timer = setTimeout(() => { cancelAnimationFrame(frame); run(); }, FRAME_FALLBACK_MS);
  return () => { cancelAnimationFrame(frame); clearTimeout(timer); };
}

const atomKey = (element: Element) => element.matches(".mathjax-node") ? `math:${(element as HTMLElement).dataset.tex ?? ""}`
  : element instanceof HTMLImageElement ? `img:${element.getAttribute("src") ?? ""}` : `${element.localName}:${element.textContent ?? ""}`;

// Author words in document order. With wrap, each word becomes its own span so it can move and hide.
export function scan(root: Node, wrap: boolean) {
  const keys: string[] = [], nodes: HTMLElement[] = [], atoms = new Map<number, Element>();
  const visit = (node: Node) => {
    for (const child of [...node.childNodes]) {
      if (child.nodeType === Node.TEXT_NODE) {
        const text = child.nodeValue ?? "";
        if (!/\S/.test(text)) continue;
        const fragment = wrap ? document.createDocumentFragment() : null;
        for (const part of text.split(/(\s+)/)) {
          if (!part) continue;
          if (/^\s+$/.test(part)) { fragment?.append(part); continue; }
          keys.push(part);
          if (!fragment) continue;
          const span = document.createElement("span");
          span.className = "fold-w"; span.textContent = part;
          fragment.append(span); nodes.push(span);
        }
        if (fragment) child.replaceWith(fragment);
      } else if (child instanceof Element) {
        if (!child.matches(ATOM)) { visit(child); continue; }
        if (!wrap) atoms.set(keys.length, child);
        keys.push(atomKey(child));
        if (wrap) { child.classList.add("fold-w", "fold-atom"); nodes.push(child as HTMLElement); }
      }
    }
  };
  visit(root);
  return { keys, nodes, atoms };
}

function fragment(html: string) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const frag = document.createDocumentFragment();
  frag.append(...doc.body.childNodes);
  return frag;
}

// `rendered` collects this build's Markdown → HTML; `reuse` is the last build's, so a pin change re-renders only what it changed.
function renderer(documentId: string, rendered: Map<string, string>, reuse?: ReadonlyMap<string, string>) {
  return (markdown: string) => {
    let value = rendered.get(markdown);
    if (value === undefined) rendered.set(markdown, value = reuse?.get(markdown) ?? (markdown ? renderMarkdown(markdown, documentId) : ""));
    return value;
  };
}

export function buildUnits(container: HTMLElement, ladder: FoldDocumentLadder, documentId: string, rendered: Map<string, string>, reuse?: ReadonlyMap<string, string>): FoldUnitView[] {
  const html = renderer(documentId, rendered, reuse);
  return ladder.byUnit.map(entry => {
    const built = buildUnit(entry, html);
    container.append(built.root);
    return built;
  });
}

export interface BuiltUnits { units: FoldUnitView[]; rendered: Map<string, string> }

// Runs as its own task, after pending input and paint, without waiting for an idle frame. Returns a cancel.
function nextTask(run: () => void) {
  const tasks = (globalThis as { scheduler?: { postTask(run: () => void, options: { signal: AbortSignal }): Promise<void> } }).scheduler;
  if (!tasks) { const timer = setTimeout(run, 0); return () => clearTimeout(timer); }
  const abort = new AbortController();
  tasks.postTask(run, { signal: abort.signal }).catch(() => {});
  return () => abort.abort();
}

/** Builds the ladder's units off the page, one slice now and the rest in later tasks, so a long note never holds the
 * main thread for its whole build. `done` gets every unit in order, unplaced. Returns a cancel. */
export function buildInSlices(ladder: FoldDocumentLadder, documentId: string, reuse: ReadonlyMap<string, string> | undefined, done: (built: BuiltUnits) => void) {
  const rendered = new Map<string, string>(), html = renderer(documentId, rendered, reuse), units: FoldUnitView[] = [], total = ladder.byUnit.length;
  let cancel: (() => void) | null = null;
  const slice = () => {
    cancel = null;
    const start = performance.now();
    while (units.length < total) {
      units.push(buildUnit(ladder.byUnit[units.length], html));
      if (performance.now() - start >= BUILD_SLICE_MS) break;
    }
    performance.measure("omarkie:fold-build-slice", { start, end: performance.now() });
    if (units.length < total) cancel = nextTask(slice);
    else done({ units, rendered });
  };
  slice();
  return () => { cancel?.(); cancel = null; };
}

function buildUnit({ unit, stops }: FoldDocumentLadder["byUnit"][number], html: (markdown: string) => string): FoldUnitView {
  const texts = STOPS.map(stop => stops[stop] ?? "");
  const root = document.createElement("div");
  root.className = "fold-unit"; root.tabIndex = -1;
  Object.assign(root.dataset, { unit: unit.elementId, line: String(unit.line), kind: unit.kind });
  const present = texts.reduce((mask, text, index) => text ? mask | 1 << index : mask, 0);
  if (unit.raw) {
    const byText = new Map<string, HTMLElement>();
    const variants = texts.map(text => {
      let variant = byText.get(text);
      if (!variant) {
        variant = document.createElement("div");
        variant.className = "fold-variant"; variant.replaceChildren(fragment(html(text))); variant.hidden = byText.size > 0;
        byText.set(text, variant); root.append(variant);
      }
      return variant;
    });
    return { kind: "raw", unit, root, present, stop: 0, variants };
  } else {
    root.replaceChildren(fragment(html(texts[0])));
    if (unit.kind === "list") for (const list of root.querySelectorAll("ol")) {
      let value = list.start;
      for (const item of list.querySelectorAll<HTMLLIElement>(":scope > li")) item.value = value++;
      const digits = String(value - 1).length;
      if (digits > 1) list.style.paddingInlineStart = `max(1.25rem, ${digits + 2}ch)`;
    }
    const { keys, nodes } = scan(root, true);
    const tokens = [...nodes], bits = nodes.map(() => 1), index = new Map<HTMLElement, number>(nodes.map((node, i) => [node, i]));
    const added = new Map<string, HTMLElement>();
    for (let stop = 1; stop < STOPS.length; stop++) {
      if (texts[stop] === texts[0]) { for (let i = 0; i < nodes.length; i++) bits[i] |= 1 << stop; continue; }
      const target = texts[stop] ? scan(fragment(html(texts[stop])), false) : { keys: [] as string[], atoms: new Map<number, Element>() };
      const plan = morphPlan(keys, target.keys);
      plan.kept.forEach((kept, i) => { if (kept) bits[i] |= 1 << stop; });
      let position = 0;
      const tails = new Map<number, Element>();
      for (const { after, token } of plan.added) {
        const id = `${after}\u0000${token}`;
        let span = added.get(id);
        if (!span) {
          const atom = target.atoms.get(target.keys.indexOf(token, position));
          span = (atom ? atom.cloneNode(true) : document.createElement("span")) as HTMLElement;
          if (!atom) span.textContent = token;
          span.classList.add("fold-w", "fold-added", "fold-off");
          if (after >= 0) (tails.get(after) ?? nodes[after]).after(" ", span);
          else if (nodes[0]) nodes[0].before(span, " ");
          else (root.querySelector(BLOCK) ?? root).append(span);
          added.set(id, span); index.set(span, tokens.length); tokens.push(span); bits.push(0);
        }
        bits[index.get(span)!] |= 1 << stop;
        if (after >= 0) tails.set(after, span);
        position = Math.max(position, target.keys.indexOf(token, position) + 1);
      }
    }
    const blocks = [...root.querySelectorAll<HTMLElement>(BLOCK)];
    const blockBits = blocks.map(block => {
      let mask = 0;
      for (const token of block.querySelectorAll<HTMLElement>(".fold-w")) mask |= bits[index.get(token) ?? -1] ?? 0;
      return mask || ALL;
    });
    return { kind: "words", unit, root, present: tokens.length ? present : present || ALL, stop: 0, shown: 0, tokens, bits: Uint8Array.from(bits), blocks, blockBits: Uint8Array.from(blockBits) };
  }
}

const shows = (mask: number, stop: number) => (mask >> stop & 1) === 1;
// On the page: its stop keeps it and no range collapse or squeeze mode folds it away.
export const showing = (unit: FoldUnitView) => !unit.root.classList.contains("fold-off") && !unit.root.classList.contains(SQUEEZED);

// `later`: only the unit itself switches; its words follow in showWords (a unit the browser skips lays out at its remembered size).
export function applyStop(unit: FoldUnitView, stop: number, later = false) {
  const from = unit.stop;
  if (from !== stop) {
    unit.stop = stop;
    unit.root.classList.toggle("fold-off", !shows(unit.present, stop));
    if (unit.kind === "raw" && unit.variants[from] !== unit.variants[stop]) { unit.variants[from].hidden = true; unit.variants[stop].hidden = false; }
  }
  if (!later) showWords(unit);
}

// Words still behind their unit's stop.
const lagging = (unit: FoldUnitView): unit is WordUnit => unit.kind === "words" && unit.shown !== unit.stop && shows(unit.present, unit.stop);

// A hidden unit's words wait for it to show: a whole-page jump then flips only the words a reader can see.
function showWords(unit: FoldUnitView) {
  if (!lagging(unit)) return;
  const { tokens, bits, blocks, blockBits, shown, stop } = unit;
  unit.shown = stop;
  for (let i = 0; i < tokens.length; i++) if (shows(bits[i], shown) !== shows(bits[i], stop)) tokens[i].classList.toggle("fold-off", !shows(bits[i], stop));
  for (let i = 0; i < blocks.length; i++) if (shows(blockBits[i], shown) !== shows(blockBits[i], stop)) blocks[i].classList.toggle("fold-off", !shows(blockBits[i], stop));
}

// Same units on the same source lines with the same pins and lines at every stop: the built page still fits.
export function sameLadder(last: FoldDocumentLadder, next: FoldDocumentLadder) {
  return last.byUnit.length === next.byUnit.length && last.byUnit.every((entry, at) => {
    const other = next.byUnit[at];
    return entry.unit.line === other.unit.line && entry.unit.endLine === other.unit.endLine && entry.pinned.join() === other.pinned.join()
      && STOPS.every(level => entry.stops[level] === other.stops[level]);
  });
}

const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

// Fold motion: discrete stop switches glide survivors (FLIP), a scrub interpolates between two stops.
export class FoldEngine {
  readonly units: FoldUnitView[];
  // Markdown → HTML of this build; the next build of the same note reuses it.
  readonly rendered: Map<string, string>;
  readonly wordMorph: boolean;
  stop = 0;
  value = 0;
  cutting = false;
  // The open evidence peek; it glides with its unit.
  peek: HTMLElement | null = null;
  riders: Riders | null = null;
  private overrides = new Map<FoldUnitView, number>();
  private revealed = new Set<FoldUnitView>();
  private segment: Segment | null = null;
  private stepping: (() => void) | null = null;
  private landing: (() => void) | null = null;
  private observer: IntersectionObserver;
  // A near unit is let go where the browser stops laying it out, well past where it came in. Let go at the same edge, its
  // margins (inside the box of a far unit, outside that of a near one) put it back in the band, and it flips every frame.
  private leaving: IntersectionObserver;
  private byRoot = new Map<Element, FoldUnitView>();
  private unitIndex = new Map<FoldUnitView, number>();
  private nearUnits = new Set<FoldUnitView>();
  private nearClean = false;
  private nearScroll = 0;
  private nearHeight = 0;
  private nearScrollHeight = 0;
  // Off-screen units the band reached, by distance from the viewport, waiting for their layout frame.
  private arriving = new Map<FoldUnitView, number>();
  private arrivals: (() => void) | null = null;
  // Far units whose words still show an earlier stop.
  private behind = new Set<FoldUnitView>();
  private catchUp: ReturnType<typeof setTimeout> | null = null;
  private steadyAnchor?: FoldUnitView;
  private steadyTop?: number;
  private steadyScroll = 0;
  private steadyOffset = 0;
  private settleUntil = 0;
  // Late heights extend a hold only until the reader scrolls: units laid out along the way would hold every later scroll back.
  private settling = false;
  private resetSteady = () => { this.steadyAnchor = undefined; this.steadyTop = undefined; this.settling = false; };
  private recordSteady() {
    this.steadyScroll = this.scroller.scrollTop;
    const anchor = this.steadyAnchor;
    this.steadyOffset = anchor ? anchor.root.getBoundingClientRect().top - this.scroller.getBoundingClientRect().top + this.steadyScroll : 0;
  }
  // Native scroll anchoring shifts scrollTop with layout changes above the held line; any other scroll is the reader's.
  private checkScroll() {
    const anchor = this.steadyAnchor;
    if (!anchor || this.scroller.scrollTop === this.steadyScroll) return;
    const dScroll = this.scroller.scrollTop - this.steadyScroll;
    const dAbove = anchor.root.getBoundingClientRect().top - this.scroller.getBoundingClientRect().top + this.scroller.scrollTop - this.steadyOffset;
    const anchored = Math.abs(dAbove) > 0.5 && (
      Math.abs(dScroll - dAbove) <= 4 ||
      (Math.sign(dScroll) === Math.sign(dAbove) && Math.abs(dScroll) <= Math.abs(dAbove) + 2)
    );
    if (!anchored) this.resetSteady();
  }
  private holding() { return this.settling || performance.now() <= this.settleUntil; }
  // Runs after layout, before paint: a far unit resizing late moves the page, never the line under the eye.
  private settle = new ResizeObserver(() => {
    this.checkScroll();
    const anchor = this.steadyAnchor;
    if (!anchor || this.steadyTop === undefined || !this.holding() || !anchor.root.isConnected) return;
    const moved = anchor.root.getBoundingClientRect().top - this.steadyTop;
    if (Math.abs(moved) > 0.5) this.scroller.scrollTop += moved;
    this.recordSteady();
    if (this.settling) this.settleUntil = performance.now() + SETTLE_MS;
  });
  private sources = new Map<FoldUnitView, string>();
  private cutX = 0;
  private cuts = new Map<FoldUnitView, CutGeometry>();

  constructor(private scroller: HTMLElement, private container: HTMLElement, private ladder: FoldDocumentLadder, private documentId: string, reuse?: ReadonlyMap<string, string>, built?: BuiltUnits) {
    this.rendered = built?.rendered ?? new Map();
    if (built) { container.append(...built.units.map(unit => unit.root)); this.units = built.units; }
    else this.units = buildUnits(container, ladder, documentId, this.rendered, reuse);
    this.wordMorph = this.units.length <= WORD_MORPH_LIMIT;
    this.units.forEach((unit, at) => { this.byRoot.set(unit.root, unit); this.unitIndex.set(unit, at); });
    this.leaving = new IntersectionObserver(entries => this.steady(() => {
      const box = scroller.getBoundingClientRect(), reach = box.height * RENDER_SCREENS;
      // A record can be older than the page: taken while a stop hid the unit, delivered after the next stop put it on screen.
      // Let go then, the unit drops to its placeholder height, the page gets too short and the reader's line moves.
      const back = (unit: FoldUnitView) => {
        if (!unit.root.classList.contains("fold-near")) return false;
        const rect = unit.root.getBoundingClientRect();
        return rect.height > 0 && rect.bottom >= box.top - reach && rect.top <= box.bottom + reach;
      };
      // Read every place first, then write: each removal dirties the layout the next read would force.
      const gone = entries.flatMap(entry => {
        const unit = entry.isIntersecting ? undefined : this.byRoot.get(entry.target);
        return unit && !back(unit) ? [unit] : [];
      });
      for (const unit of gone) { unit.root.classList.remove("fold-near"); this.nearUnits.delete(unit); }
    }), { root: scroller, rootMargin: `${RENDER_SCREENS * 100}% 0px` });
    this.observer = new IntersectionObserver(entries => this.steady(() => {
      for (const entry of entries) {
        const unit = this.byRoot.get(entry.target);
        if (!unit) continue;
        if (!entry.isIntersecting) { this.arriving.delete(unit); continue; }
        // A commit that shrinks the page pulls many units in at once: on screen they lay out now, farther ones a few per frame.
        const band = entry.rootBounds!, screen = band.height / (1 + 2 * NEAR_SCREENS), top = band.top + NEAR_SCREENS * screen, rect = entry.boundingClientRect;
        const gap = Math.max(top - rect.bottom, rect.top - top - screen, 0);
        if (gap <= screen / 4) this.arrive(unit); else this.arriving.set(unit, gap);
      }
      this.nearScroll = scroller.scrollTop;
      this.nearHeight = scroller.clientHeight;
      this.nearScrollHeight = scroller.scrollHeight;
      this.nearClean = true;
      if (this.arriving.size && !this.arrivals) this.arrivals = nextFrame(this.layArrivals);
    }), { root: scroller, rootMargin: `${NEAR_SCREENS * 100}% 0px` });
    for (const unit of this.units) { this.leaving.observe(unit.root); this.observer.observe(unit.root); }
    for (const event of ["wheel", "pointerdown", "keydown"]) scroller.addEventListener(event, this.resetSteady, { passive: true });
    this.settle.observe(container);
  }

  private arrive(unit: FoldUnitView) {
    showWords(unit);
    this.behind.delete(unit);
    unit.root.classList.add("fold-near");
    this.nearUnits.add(unit);
    if (this.cutting) this.cutUnit(unit);
  }

  // Nearest first. Reconcile the anchor once after changing the whole batch.
  private layArrivals = () => {
    this.arrivals = null;
    let remaining = ARRIVE_WORDS;
    this.steady(() => {
      for (const [unit] of [...this.arriving].sort((a, b) => a[1] - b[1])) {
        if (remaining <= 0) break;
        this.arriving.delete(unit);
        this.arrive(unit);
        remaining -= unit.kind === "words" ? Math.max(1, unit.tokens.length) : ARRIVE_WORDS;
      }
    });
    if (this.arriving.size) this.arrivals = nextFrame(this.layArrivals);
  };

  // Keep the committed y, not a sum of batch deltas: native anchoring can settle between observer callbacks.
  private steady(change: () => void) {
    this.checkScroll();
    const holding = this.holding();
    const held = this.steadyAnchor, box = held?.root.getBoundingClientRect(), frame = this.scroller.getBoundingClientRect();
    // An arriving heading can become the first visible unit without replacing the line being read. Off screen with the page
    // not scrolled, that line was pushed there by a late height above it: it goes back.
    const anchor = held && box && box.height > 0 && (holding || (box.bottom > frame.top && box.top < frame.bottom))
      ? held : this.anchor(this.near(), unit => this.stopOf(unit), unit => this.stopOf(unit));
    if (anchor !== this.steadyAnchor || !holding) {
      this.steadyAnchor = anchor;
      this.steadyTop = anchor?.root.getBoundingClientRect().top;
    }
    change();
    if (anchor && this.steadyTop !== undefined)
      this.scroller.scrollTop += anchor.root.getBoundingClientRect().top - this.steadyTop;
    this.recordSteady();
    if (this.settling) this.settleUntil = performance.now() + SETTLE_MS;
  }

  private effectiveStop(unit: FoldUnitView, stop: number) {
    return this.revealed.has(unit) && !shows(unit.present, stop) ? 0 : stop;
  }

  stopOf(unit: FoldUnitView) { return this.effectiveStop(unit, this.overrides.get(unit) ?? this.stop); }

  unitOf(element: Element | null) {
    const root = element?.closest(".fold-unit");
    return root ? this.byRoot.get(root) : undefined;
  }

  // The unit's Full author text as rendered HTML: the evidence behind every stop.
  source(unit: FoldUnitView) {
    let html = this.sources.get(unit);
    if (html === undefined) {
      const markdown = this.ladder.byUnit[this.units.indexOf(unit)]?.stops.full ?? "";
      this.sources.set(unit, html = markdown ? renderMarkdown(markdown, this.documentId) : "");
    }
    return html;
  }

  // The visible change; its measure is what the 50 ms commit budget holds. Riders follow the words they ride.
  private commit(units = this.units) {
    this.riders?.capture();
    const start = performance.now(), page = units === this.units;
    for (const unit of units) {
      // The whole page: words in units far off screen follow in short tasks, so one key never flips every word of a long note.
      const later = page && !this.nearUnits.has(unit) && !this.arriving.has(unit);
      applyStop(unit, this.stopOf(unit), later);
      if (later && lagging(unit)) this.behind.add(unit);
    }
    this.nearClean = false;
    void this.scroller.scrollHeight;
    if (this.behind.size) {
      // Read every place first, then write: units the browser may lay out show their words in this frame.
      const box = this.scroller.getBoundingClientRect(), screen = box.height * RENDER_SCREENS;
      const close = [...this.behind].filter(unit => { const rect = unit.root.getBoundingClientRect(); return rect.bottom >= box.top - screen && rect.top <= box.bottom + screen; });
      for (const unit of close) { showWords(unit); this.behind.delete(unit); }
      this.catchUp ??= setTimeout(this.catchingUp);
    }
    const origins = this.riders?.paint();
    performance.measure("omarkie:fold-commit", { start, end: performance.now() });
    return origins;
  }

  // Off-screen words, a few milliseconds per task. The browser skips those units' layout, so the page does not move.
  private catchingUp = () => {
    const until = performance.now() + CATCH_UP_MS;
    for (const unit of this.behind) {
      showWords(unit);
      this.behind.delete(unit);
      if (performance.now() > until) break;
    }
    this.catchUp = this.behind.size ? setTimeout(this.catchingUp) : null;
    if (!this.catchUp) this.riders?.paint();
  };

  private near() {
    const box = this.scroller.getBoundingClientRect(), height = box.height;
    const inBand = (unit: FoldUnitView) => {
      const rect = unit.root.getBoundingClientRect();
      return rect.height > 0 && rect.bottom >= box.top - height / 4 && rect.top <= box.bottom + height / 4;
    };
    if (
      this.nearClean &&
      this.nearUnits.size &&
      !this.arriving.size &&
      this.nearHeight > 0 &&
      this.scroller.clientHeight === this.nearHeight &&
      this.scroller.scrollHeight === this.nearScrollHeight &&
      height <= this.nearHeight * 1.1 &&
      Math.abs(this.scroller.scrollTop - this.nearScroll) + height / 4 < this.nearHeight * NEAR_SCREENS
    ) {
      const hit = [...this.nearUnits].filter(inBand);
      if (hit.length) return hit.sort((a, b) => (this.unitIndex.get(a) ?? 0) - (this.unitIndex.get(b) ?? 0));
    }
    return this.units.filter(inBand);
  }

  // The unit under the reading line that both layouts show; its top stays put across a commit. The first one starting on
  // screen, so what the reader sees holds still: one crossing the viewport top can shrink out of view and drag the page.
  // Only when no such unit starts on screen (one fills it) does the crossing one hold; a single unit changing (`only`) holds
  // itself, as everything above it stays.
  private anchor(units: FoldUnitView[], from: (unit: FoldUnitView) => number, to: (unit: FoldUnitView) => number, only?: FoldUnitView) {
    const { top, bottom } = this.scroller.getBoundingClientRect();
    let crossing: FoldUnitView | undefined;
    for (const unit of units) {
      if (!shows(unit.present, from(unit)) || !shows(unit.present, to(unit))) continue;
      const rect = unit.root.getBoundingClientRect();
      if (rect.bottom <= top) continue;
      if (unit === only || rect.top >= top - 0.5) return rect.top < bottom ? unit : crossing ?? unit;
      crossing ??= unit;
    }
    return crossing;
  }

  private pieces(units: FoldUnitView[], scrubbing = false) {
    const elements: HTMLElement[] = [];
    let wordsLeft = this.wordMorph ? WORD_MORPH_LIMIT : 0;
    if (!scrubbing && wordsLeft && units.reduce((count, unit) => count + (unit.kind === "words" ? unit.tokens.length : 1), 0) > wordsLeft) wordsLeft = 0;
    for (const unit of units) {
      // During scrub, one dense block must not turn off interpolation for all the smaller blocks on screen.
      // Charge the same tokens at both endpoints, including in units currently hidden.
      const count = unit.kind === "words" ? unit.tokens.length : 0, useWords = count > 0 && count <= wordsLeft;
      if (useWords) wordsLeft -= count;
      if (!showing(unit)) continue;
      if (unit.kind === "words" && useWords) {
        for (const token of unit.tokens) { if (!token.classList.contains("fold-off")) elements.push(token); }
        if (this.peek && unit.root.contains(this.peek)) elements.push(this.peek);
        elements.push(...unit.root.querySelectorAll<HTMLElement>(".fold-rider"));
      } else elements.push(unit.root);
    }
    return elements;
  }

  private measure(elements: HTMLElement[]) {
    return new Map(elements.map(element => { const rect = element.getBoundingClientRect(); return [element, [rect.left, rect.top] as const]; }));
  }

  // A new element fades in, or glides out of its origin (a chip leaving the words it stands for).
  private glide(before: Map<HTMLElement, Point>, after: HTMLElement[], origins?: Map<HTMLElement, Point>, held?: HTMLElement) {
    if (reducedMotion()) { this.container.animate([{ opacity: 0.35 }, { opacity: 1 }], { duration: FADE_MS }); return; }
    // Read every landing spot before the first animate: each animation dirties style, so interleaving forces a layout per element.
    const landed = after.map(element => element !== held && (before.has(element) || origins?.has(element)) ? element.getBoundingClientRect() : null);
    after.forEach((element, at) => {
      if (element === held) return;
      const was = before.get(element) ?? origins?.get(element), rect = landed[at];
      if (!was || !rect) { element.animate([{ opacity: 0 }, { opacity: 1 }], { duration: GLIDE_MS, easing: "ease-out" }); return; }
      const dx = was[0] - rect.left, dy = was[1] - rect.top;
      const fade = !before.has(element);
      if (fade || Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) element.animate([{ transform: `translate(${dx}px, ${dy}px)`, ...(fade ? { opacity: 0 } : {}) },
        { transform: "none", ...(fade ? { opacity: 1 } : {}) }], { duration: GLIDE_MS, easing: "ease-out" });
    });
  }

  // Open straight at a stop, no motion.
  jump(stop: number) {
    this.endSegment();
    if (this.cutting) { this.recut(stop); return; }
    this.overrides.clear(); this.stop = stop; this.value = stop;
    this.commit();
  }

  // Change the whole page or one unit with an override; glide survivors around the held reading line.
  switchTo(stop: number, only?: FoldUnitView, glide = true) {
    this.endSegment();
    if (this.cutting) { if (!only) this.recut(stop); return; }
    if (only) { if ((this.revealed.has(only) && !shows(only.present, stop)) || this.stopOf(only) === stop) return; }
    else if (stop === this.stop && !this.overrides.size) return;
    const near = only ? [only] : this.near(), before = glide ? this.measure(this.pieces(near)) : null;
    const next = (unit: FoldUnitView) => only ? (unit === only ? stop : this.stopOf(unit)) : this.effectiveStop(unit, stop);
    const anchor = this.anchor(only ? this.near() : near, unit => this.stopOf(unit), next, only), anchorTop = anchor?.root.getBoundingClientRect().top;
    let origins;
    if (only) { this.overrides.set(only, stop); origins = this.commit([only]); }
    else { this.overrides.clear(); this.stop = stop; this.value = stop; origins = this.commit(); }
    if (anchor !== only) this.hold(anchor, anchorTop);
    if (!before) return;
    // Animation setup gets its own pre-paint task, as reflow does, rather than extending the stop commit.
    const cancel = nextFrame(() => this.land()), held = anchor !== only ? anchor?.root : undefined;
    this.landing = () => {
      cancel();
      this.checkScroll();
      if (held && this.steadyAnchor === anchor && this.steadyTop !== undefined) {
        this.scroller.scrollTop += held.getBoundingClientRect().top - this.steadyTop;
        this.recordSteady();
      }
      this.glide(before, this.pieces(near), origins, held);
    };
  }

  // A continuous slider value: survivors sit part way between the two stops, dropped words fade.
  scrub(value: number) {
    const start = performance.now(), { from, fraction } = scrubSegment(value, STOPS.length);
    this.value = value;
    if (this.cutting) return;
    if (reducedMotion()) { const stop = nearestStop(value, STOPS.length); if (stop !== this.stop) this.switchTo(stop); return; }
    if (this.segment?.from === from && this.segment.live) this.show(fraction);
    else if (!this.stepping) this.stepping = nextFrame(this.step);
    // Each scrub frame's own cost, read by the frame-budget test.
    this.container.dataset.scrubMs = (performance.now() - start).toFixed(2);
  }

  // A new segment costs three layout passes: crossing a stop commits the page, the segment measures both layouts,
  // its first transforms restyle every piece. One per frame, so a drag never stacks them into one long task.
  private step = () => {
    this.stepping = null;
    const { from, to, fraction } = scrubSegment(this.value, STOPS.length);
    if (this.segment?.from === from) { this.segment.live = true; this.show(fraction); return; }
    this.endSegment();
    if (this.stop !== from || this.overrides.size) this.keepAnchor(from);
    else this.segment = this.prepare(from, to);
    this.stepping = nextFrame(this.step);
  };

  private show(fraction: number) {
    const { moves, fades } = this.segment!;
    for (const { element, dx, dy } of moves) element.style.transform = `translate(${dx * fraction}px, ${dy * fraction}px)`;
    for (const element of fades) element.style.opacity = String(1 - fraction);
  }

  // Let go of a scrub: settle on the nearest stop, gliding from where the words are now.
  release(stop = nearestStop(this.value, STOPS.length)) {
    const target = nearestStop(stop, STOPS.length);
    this.land();
    if (!this.segment || this.cutting) { this.switchTo(target); this.value = target; return target; }
    const near = this.near(), before = this.measure(this.pieces(near, true));
    const anchor = this.anchor(near, unit => this.stopOf(unit), unit => this.effectiveStop(unit, target)), anchorTop = anchor?.root.getBoundingClientRect().top;
    this.endSegment();
    this.stop = target; this.value = target;
    const origins = this.commit();
    this.hold(anchor, anchorTop);
    this.glide(before, this.pieces(near, true), origins);
    return target;
  }

  private keepAnchor(stop: number) {
    const anchor = this.anchor(this.near(), unit => this.stopOf(unit), unit => this.effectiveStop(unit, stop)), top = anchor?.root.getBoundingClientRect().top;
    this.overrides.clear(); this.stop = stop;
    this.commit();
    this.hold(anchor, top);
  }

  // Put the anchor back at its top after a commit. Units the new scroll brings near lay out now, not a frame later, when
  // their placeholder height turning real would move the anchor under the reader's eyes; then the anchor is set again.
  private hold(anchor: FoldUnitView | undefined, top: number | undefined) {
    this.steadyAnchor = anchor; this.steadyTop = top; this.settling = true; this.settleUntil = performance.now() + SETTLE_MS;
    if (!anchor || top === undefined) { this.recordSteady(); return; }
    const before = this.scroller.scrollTop;
    this.scroller.scrollTop += anchor.root.getBoundingClientRect().top - top;
    this.layScreen();
    const clamp = (delta: number) => Math.max(0, Math.min(this.scroller.scrollTop + delta, this.scroller.scrollHeight - this.scroller.clientHeight));
    this.scroller.scrollTop = clamp(anchor.root.getBoundingClientRect().top - top);
    if (this.behind.size && this.scroller.scrollTop !== before) {
      const box = this.scroller.getBoundingClientRect(), screen = box.height * RENDER_SCREENS;
      const close = [...this.behind].filter(unit => { const rect = unit.root.getBoundingClientRect(); return rect.bottom >= box.top - screen && rect.top <= box.bottom + screen; });
      if (close.length) {
        for (const unit of close) { showWords(unit); this.behind.delete(unit); }
        this.scroller.scrollTop = clamp(anchor.root.getBoundingClientRect().top - top);
      }
    }
    this.recordSteady();
  }
  // Keep a line where it is now while units around it finish laying out (a card that just opened under it).
  keep(unit: FoldUnitView) {
    this.steadyAnchor = unit; this.steadyTop = unit.root.getBoundingClientRect().top;
    this.settling = true; this.settleUntil = performance.now() + SETTLE_MS;
    this.recordSteady();
  }

  // Land on a stop with one unit's top at a viewport y: a Topic card opens its section where the card was.
  reveal(stop: number, elementId: string, top: number) {
    this.resetSteady();
    this.jump(stop);
    const from = this.units.findIndex(unit => unit.unit.elementId === elementId);
    const target = from < 0 ? undefined : this.units.slice(from).find(showing);
    if (!target) return null;
    // As scrollToLine: units above at placeholder height would resize after the scroll and move the target.
    for (const unit of this.units) { this.arrive(unit); if (unit === target) break; }
    // A card taller than the page has its top above it; the line still lands in sight.
    this.scroller.scrollTop += target.root.getBoundingClientRect().top - Math.max(top, this.scroller.getBoundingClientRect().top);
    this.layScreen();
    this.container.animate([{ opacity: 0 }, { opacity: 1 }], { duration: FADE_MS, easing: "ease-out" });
    return target.root;
  }

  private prepare(from: number, to: number): Segment {
    const near = this.near(), anchor = this.anchor(near, unit => this.effectiveStop(unit, from), unit => this.effectiveStop(unit, to));
    const pieces = this.pieces(near, true), before = this.measure(pieces), anchorTop = anchor?.root.getBoundingClientRect().top ?? 0;
    for (const unit of near) applyStop(unit, this.effectiveStop(unit, to));
    const offset = anchor ? anchor.root.getBoundingClientRect().top - anchorTop : 0;
    const moves: Move[] = [], fades: HTMLElement[] = [];
    for (const element of pieces) {
      const was = before.get(element)!;
      if (element.classList.contains("fold-off") || !element.getClientRects().length) { fades.push(element); continue; }
      const rect = element.getBoundingClientRect(), dx = rect.left - was[0], dy = rect.top - offset - was[1];
      if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) moves.push({ element, dx, dy });
    }
    for (const unit of near) applyStop(unit, this.effectiveStop(unit, from));
    return { from, to, moves, fades, offset, live: false };
  }

  private endSegment() {
    this.land();
    if (this.stepping) { this.stepping(); this.stepping = null; }
    if (!this.segment) return;
    for (const { element } of this.segment.moves) element.style.transform = "";
    for (const element of this.segment.fades) element.style.opacity = "";
    this.segment = null;
  }

  topLine() {
    const top = this.scroller.getBoundingClientRect().top;
    return (this.units.find(unit => unit.root.getBoundingClientRect().bottom > top && showing(unit)) ?? this.units[0])?.unit.line ?? 1;
  }

  // The last shown unit that starts at or before a source line.
  unitAtLine(line: number) {
    let target: FoldUnitView | undefined;
    for (const unit of this.units) { if (unit.unit.line > line) break; if (showing(unit)) target = unit; }
    return target;
  }

  // Put that line's unit `offset` px below the viewport top. Units never painted sit at their placeholder
  // height (content-visibility), so everything above the target lays out once first; the observer trims it after.
  scrollToLine(line: number, offset = 0) {
    this.resetSteady();
    const target = this.unitAtLine(line);
    if (!target) return target;
    for (const unit of this.units) { this.arrive(unit); if (unit === target) break; }
    this.nearClean = false;
    const put = () => { this.scroller.scrollTop += target.root.getBoundingClientRect().top - this.scroller.getBoundingClientRect().top - offset; };
    put();
    this.layScreen();
    // Near the end, lines below at their placeholder height can leave the page too short to put the target there at once.
    put();
    return target;
  }

  // The lines a landing shows lay out now, not when the observer reaches them: a placeholder height turning real a frame
  // or a busy task later moves every line below it, out from under a pointer already resting on one.
  private layScreen() {
    this.nearClean = false;
    for (let more = true; more;) {
      more = false;
      for (const unit of this.near()) if (!this.nearUnits.has(unit) || lagging(unit)) { this.arrive(unit); more = true; }
    }
  }

  // A layout change outside the stops (a peek opening): what moves glides, the change itself fades in.
  // The glide reads the new layout in the next frame, before it paints: the change commits in a short task of its own.
  reflow(change: () => void) {
    this.endSegment();
    this.resetSteady();
    const near = this.near(), before = this.measure(this.pieces(near));
    change();
    this.nearClean = false;
    const cancel = nextFrame(() => this.land());
    this.landing = () => { cancel(); this.glide(before, this.pieces(this.near())); };
  }

  // Start a reflow glide still waiting for its frame: whatever measures next sees the words where they were.
  private land() {
    const landing = this.landing;
    this.landing = null;
    landing?.();
  }

  // Fold the page down to what a range collapse or a squeeze mode keeps: every hidden run becomes one seam.
  squeeze(hidden: ReadonlySet<number>, seam: (run: Run) => HTMLElement, reveal: ReadonlySet<number> = new Set(), pinOpen: ReadonlySet<number> = new Set()) {
    this.endSegment();
    const seams = () => [...this.container.querySelectorAll<HTMLElement>(":scope > .fold-seam")];
    const near = this.near(), before = this.measure([...this.pieces(near), ...seams()]), top = this.scroller.getBoundingClientRect().top;
    const willShow = (unit: FoldUnitView, at: number) => {
      if (hidden.has(at)) return false;
      const base = this.overrides.get(unit) ?? this.stop;
      return shows(unit.present, (reveal.has(at) || pinOpen.has(at)) && !shows(unit.present, base) ? 0 : base);
    };
    const anchor = near.find(unit => showing(unit) && willShow(unit, this.units.indexOf(unit)) && unit.root.getBoundingClientRect().bottom > top);
    const anchorTop = anchor?.root.getBoundingClientRect().top;
    this.riders?.capture();
    this.revealed.clear();
    for (const at of reveal) if (!hidden.has(at) && this.units[at]) this.revealed.add(this.units[at]);
    for (const at of pinOpen) {
      const unit = this.units[at];
      if (unit && !hidden.has(at) && !shows(unit.present, this.stopOf(unit))) this.overrides.set(unit, 0);
    }
    for (const old of seams()) old.remove();
    this.units.forEach((unit, at) => unit.root.classList.toggle(SQUEEZED, hidden.has(at)));
    if (this.cutting) for (const unit of this.units) { clearCut(unit); markCut(unit, this.stopOf(unit)); }
    else for (const unit of this.units) applyStop(unit, this.stopOf(unit));
    for (const run of hiddenRuns(hidden, this.units.length)) this.units[run[0]].root.before(seam(run));
    this.nearClean = false;
    const origins = this.riders?.paint();
    if (anchor && anchorTop !== undefined && showing(anchor)) this.scroller.scrollTop += anchor.root.getBoundingClientRect().top - anchorTop;
    if (this.cutting) this.remeasureCut();
    this.glide(before, [...this.pieces(this.near()), ...seams()], origins);
  }

  // Corte: the page lays out at Full; words the current stop drops are marked and either side of the divider shows or hides them.
  setCut(on: boolean) {
    if (on === this.cutting) return;
    this.endSegment();
    const near = this.near(), before = this.measure(this.pieces(near));
    const anchor = this.anchor(near, unit => on ? this.stopOf(unit) : 0, unit => on ? 0 : this.stopOf(unit)), anchorTop = anchor?.root.getBoundingClientRect().top;
    this.cutting = on;
    this.container.classList.toggle("fold-cutting", on);
    this.cuts.clear();
    if (on) for (const unit of this.units) { applyStop(unit, 0); markCut(unit, this.stopOf(unit)); }
    else for (const unit of this.units) { clearCut(unit); applyStop(unit, this.stopOf(unit)); }
    this.nearClean = false;
    this.riders?.paint();
    void this.scroller.scrollHeight;
    if (anchor && anchorTop !== undefined) this.scroller.scrollTop += anchor.root.getBoundingClientRect().top - anchorTop;
    if (on) for (const unit of this.nearUnits) this.cutUnit(unit);
    this.glide(before, this.pieces(near));
  }

  // Divider position as a fraction of the scroller width.
  cutAt(fraction: number) {
    this.cutX = fraction * this.scroller.getBoundingClientRect().width;
    if (this.cutting) for (const unit of this.nearUnits) this.cutUnit(unit);
  }

  // Width changed: words rewrapped, so cached geometry is stale.
  remeasureCut() {
    this.cuts.clear();
    if (!this.cutting) return;
    for (const unit of new Set([...this.nearUnits, ...this.near()])) this.cutUnit(unit);
  }

  private recut(stop: number) {
    this.overrides.clear(); this.stop = stop; this.value = stop;
    const start = performance.now();
    for (const unit of this.units) { clearCut(unit); markCut(unit, this.stopOf(unit)); }
    this.nearClean = false;
    this.cuts.clear();
    for (const unit of this.nearUnits) this.cutUnit(unit);
    performance.measure("omarkie:fold-commit", { start, end: performance.now() });
  }

  private cutUnit(unit: FoldUnitView) {
    if (!showing(unit)) return;
    let geometry = this.cuts.get(unit);
    if (!geometry) {
      const left = this.scroller.getBoundingClientRect().left;
      const tokens = unit.kind === "words" ? unit.tokens.filter(token => token.classList.contains("fold-cut")) : [];
      const blocks = [...unit.root.querySelectorAll<HTMLElement>(".fold-cut-block")];
      geometry = {
        tokens, blocks, gone: new Uint8Array(tokens.length).fill(2),
        centres: Float64Array.from(tokens, token => { const rect = token.getBoundingClientRect(); return rect.left + rect.width / 2 - left; }),
        lefts: Float64Array.from(blocks, block => block.getBoundingClientRect().left - left),
      };
      this.cuts.set(unit, geometry);
    }
    const { tokens, centres, gone, blocks, lefts } = geometry, x = this.cutX;
    for (let i = 0; i < tokens.length; i++) {
      const hidden = centres[i] > x ? 1 : 0;
      if (gone[i] !== hidden) { gone[i] = hidden; tokens[i].classList.toggle("fold-cut-gone", hidden === 1); }
    }
    for (let i = 0; i < blocks.length; i++) blocks[i].style.setProperty("--cut-local", `${x - lefts[i]}px`);
  }

  dispose() {
    this.endSegment(); this.observer.disconnect(); this.leaving.disconnect(); this.settle.disconnect(); this.arrivals?.(); if (this.catchUp !== null) clearTimeout(this.catchUp);
    for (const event of ["wheel", "pointerdown", "keydown"]) this.scroller.removeEventListener(event, this.resetSteady);
  }
}

// Mark what `stop` drops from a unit laid out at Full. Table rows go one by one; any other changed raw block goes whole.
function markCut(unit: FoldUnitView, stop: number) {
  if (unit.kind === "words") {
    for (let i = 0; i < unit.tokens.length; i++) if (shows(unit.bits[i], 0) && !shows(unit.bits[i], stop)) unit.tokens[i].classList.add("fold-cut");
    return;
  }
  const full = unit.variants[0], kept = unit.variants[stop];
  if (kept === full) return;
  const rows = [...full.querySelectorAll("tr")];
  if (rows.length && shows(unit.present, stop)) {
    const keep = new Set([...kept.querySelectorAll("tr")].map(row => row.textContent));
    for (const row of rows) if (!keep.has(row.textContent)) for (const cell of row.cells) cell.classList.add("fold-cut-block");
  } else full.classList.add("fold-cut-block");
}

function clearCut(unit: FoldUnitView) {
  if (unit.kind === "words") { for (const token of unit.tokens) token.classList.remove("fold-cut", "fold-cut-gone"); return; }
  for (const block of unit.root.querySelectorAll<HTMLElement>(".fold-cut-block")) { block.classList.remove("fold-cut-block"); block.style.removeProperty("--cut-local"); }
}
