import { htmlFragment } from "./htmlFragment.ts";
import type { EditorView } from "@codemirror/view";
import type { Compartment } from "@codemirror/state";
import { codeMirror, loadCodeMirror } from "./loadCodeMirror.ts";
import { codeSelectionCommand, selectionActions, wordRange } from "./selectionCommands.ts";
import emojiNames from "markdown-it-emoji/lib/data/full.mjs";
import { clearInlineFormats } from "./inlineFormats.ts";
import type { InlineFormat } from "./inlineFormats.ts";

import { MarkdownDocument } from "./model.ts";
import type { DocumentNode, SelectionBookmark } from "./model.ts";
import type { DocumentHeading, FootnoteDefinition } from "./markdownExtensions.ts";
import {
  renderNode,
  tableRowCells,
  fenceRange,
  codeBody,
  encodeCodeBody,
  codePosition,
} from "./richRender.ts";
import type { Leaf } from "./richRender.ts";
import { renderDiagrams } from "./diagrams.ts";
import { renderMath } from "./math.ts";
import { onEmbedsChanged, openEmbed, renderEmbeds } from "./embeds.ts";
import { TableHandles } from "./tableHandles.ts";

import { applyBlockCommand } from "./blockCommands.ts";
import type { BlockArguments } from "./blockCommands.ts";

import { highlightCode, loadHighlighting, markdownOptionsVersion, renderMarkdown } from "./markdown.ts";
import { imeKey } from "./composition.ts";
import { smartPunctuateElement, type SmartStyle } from "./smartPunctuation.ts";
import { blockFragment } from "../../shared/block-ids.mjs";
import { t } from "../i18n.ts";
import { foldBlock, readFoldTransfer } from "../components/fold/drag.ts";
export interface RichCallbacks {
  change(): void;
  cursor(line: number, column: number): void;
  images(files: File[]): void;
  link(url: string): void;
  compositionFinished(): void;
}
export interface RichOptions { spellcheck: boolean; tabSize: number; typewriter: boolean; autoPair?: boolean; emoji?: boolean; codeLineNumbers?: boolean; readOnly?: boolean; smartPunctuation?: SmartStyle }
export class RichEditor {
  leaves = new Map<string, Leaf>();
  composing = false;
  private composingLeaf: Leaf | null = null;
  private compositionTimer: ReturnType<typeof setTimeout> | null = null;
  private compositionSnapshot: { raw: string; positions: number[]; from: number; to: number; start: number; end: number; crossBlock: boolean } | null = null;
  private compositionText: string | null = null;
  private mutating = false;
  private pointing = false;
  private html = new Map<string, string>();
  // Per-block render cache: unchanged blocks skip Markdown rendering and sanitizing on each keystroke.
  // A hit compares identity fields only; leaves are shifted when the block moves and stored back.
  // The line only matters where it reaches the markup (heading anchors).
  private blocks = new Map<string, BlockCache>();
  private renderVersion = 0;
  private renderState = "";
  // Windowed rendering: only blocks near the viewport and the selection have elements. Blocks that
  // scroll out keep their element (with rendered math, diagrams and decoded images) in an LRU.
  private detached = new Map<string, HTMLElement>();
  private heights = new Map<string, number>();
  private prefix: number[] = [];
  private ranges: [number, number][] = [];
  private pins: { from: number; to: number }[] = [];
  private spacers: HTMLElement[] = [];
  private elements = new Map<string, HTMLElement>();
  private calibration = { measured: 0, estimated: 0 };
  private windowFrame = 0;
  windowed = false;
  // Layout seams: the app reads the scroller; tests inject a viewport and heights.
  layout = {
    threshold: 400,
    overscan: 1,
    fallback: 200,
    retain: 300,
    viewport: (): { top: number; height: number } | null => {
      const scroller = this.root.parentElement;
      if (!scroller || !scroller.clientHeight) return null;
      const padding = parseFloat(getComputedStyle(this.root).paddingTop) || 0;
      return { top: scroller.scrollTop - this.root.offsetTop - padding, height: scroller.clientHeight };
    },
    measure: (element: HTMLElement, next: Element | null): number | null => {
      const top = element.offsetTop, bottom = next ? (next as HTMLElement).offsetTop : top + element.offsetHeight;
      return bottom > top ? bottom - top : null;
    },
    estimate: (node: DocumentNode): number => this.estimateHeight(node),
  };
  private pendingFence: HTMLElement | null = null;
  private fence: { id: string; leaf: Leaf; view: EditorView } | null = null;
  private emojiPopup: HTMLDivElement;
  private emojiOptions: string[] = [];
  private emojiIndex = 0;
  private emojiFrom = 0;
  private emojiEnabled = true;
  private emojiDismissed = "";
  private tableToolbar: HTMLDivElement;
  private tableHandles: TableHandles;
  private pendingFormat = new Map<string, string>();
  private tabSize = 2;
  private typewriter = false;
  private autoPair = false;
  private codeLineNumbers = false;
  private readOnly = false;
  private smartPunctuation: SmartStyle = "off";
  private protectReadOnly = (event: Event) => {
    if (!this.readOnly) return;
    if (event.type === "keydown") {
      const key = event as KeyboardEvent;
      if (["Enter", " "].includes(key.key) && key.target instanceof Element && key.target.closest('button.md-ui[contenteditable="false"]')) return;
      if (key.key === "Enter" && (key.metaKey || key.ctrlKey) && this.caretEmbed()) return;
      if (["Tab", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown", "Escape"].includes(key.key) || ((key.metaKey || key.ctrlKey) && ["a", "c", "f"].includes(key.key.toLowerCase()))) return;
      // A read-only page edits nothing on a key, so the key belongs to the app: Glass tools, Ctrl+Z on the glass.
      if (!(key.target instanceof Element && key.target.closest(".cm-editor, input, textarea, select, [contenteditable='true']"))) return;
    }
    event.preventDefault(); event.stopImmediatePropagation();
  };
  private scrollFrame = 0;
  private fenceBehavior: Compartment | null = null;
  private fenceOptions() { return [...(this.codeLineNumbers ? [codeMirror!.lineNumbers()] : []), codeMirror!.EditorState.readOnly.of(this.readOnly), codeMirror!.EditorView.editable.of(!this.readOnly), codeMirror!.indentUnit.of(" ".repeat(this.tabSize)), ...(this.autoPair ? [codeMirror!.closeBrackets(), codeMirror!.keymap.of(codeMirror!.closeBracketsKeymap)] : [])]; }
  readonly root: HTMLElement;
  readonly model: MarkdownDocument;
  readonly documentId: string;
  readonly callbacks: RichCallbacks;
  constructor(
    root: HTMLElement,
    model: MarkdownDocument,
    documentId: string,
    callbacks: RichCallbacks,
    options?: RichOptions,
  ) {
    this.root = root;
    this.model = model;
    this.documentId = documentId;
    this.callbacks = callbacks;
    root.contentEditable = "true";
    root.role = "textbox";
    root.tabIndex = 0;
    root.setAttribute("aria-multiline", "true");
    root.setAttribute("aria-label", t("Markdown 编辑器"));
    root.spellcheck = false;
    for (const type of ["beforeinput", "keydown", "paste", "cut", "drop", "compositionstart"]) root.addEventListener(type, this.protectReadOnly, true);
    root.addEventListener("beforeinput", this.beforeInput);
    root.addEventListener("input", this.input);
    root.addEventListener("keydown", this.keydown);
    root.addEventListener("paste", this.paste);
    root.addEventListener("copy", this.copy);
    root.addEventListener("cut", this.cut);
    root.addEventListener("drop", this.drop);
    root.addEventListener("click", this.click);
    root.addEventListener("pointerdown", this.pointerDown);
    document.addEventListener("pointerup", this.pointerUp);
    root.addEventListener("compositionstart", this.compositionStart);
    root.addEventListener("compositionend", this.compositionEnd);
    document.addEventListener("selectionchange", this.selectionChange);
    root.parentElement?.addEventListener("scroll", this.loaded, { passive: true });
    window.addEventListener("resize", this.loaded);
    // Images and lazily rendered views change block heights after the render.
    root.addEventListener("load", this.loaded, true);
    this.tableToolbar = document.createElement("div");
    this.tableToolbar.className = "table-tools";
    this.tableToolbar.contentEditable = "false";
    this.tableToolbar.hidden = true;
    for (const [label, action] of [
      [t("添加行"), "row"],
      [t("删除行"), "removeRow"],
      [t("添加列"), "column"],
      [t("删除列"), "removeColumn"],
      [t("左对齐"), "left"],
      [t("居中"), "center"],
      [t("右对齐"), "right"],
    ]) {
      const button = document.createElement("button");
      button.textContent = label;
      button.type = "button";
      button.addEventListener("mousedown", (event) => event.preventDefault());
      button.addEventListener("click", () => this.tableAction(action));
      this.tableToolbar.append(button);
    }
    this.emojiPopup = document.createElement("div"); this.emojiPopup.className = "emoji-completion"; this.emojiPopup.hidden = true; this.emojiPopup.role = "listbox"; this.emojiPopup.setAttribute("aria-label", t("Emoji 建议"));
    this.emojiPopup.addEventListener("mousedown", event => event.preventDefault());
    root.parentElement!.append(this.emojiPopup);
    root.parentElement!.append(this.tableToolbar);
    this.tableHandles = new TableHandles(root.parentElement!, {
      move: (axis, from, to, cid) => this.tableMove(axis, from, to, cid),
      resize: (rows, columns, cid) => this.tableResize(rows, columns, cid),
      filledOutside: (rows, columns, cid) => this.tableFilledOutside(rows, columns, cid),
    });
    this.tableToolbar.append(this.tableHandles.sizeButton);
    if (options) this.setOptions(options);
    this.render(false);
  }
  private codeObserver: IntersectionObserver | null = null;
  private highlightVisibleCode() {
    if (typeof IntersectionObserver === "undefined") return;
    this.codeObserver ??= new IntersectionObserver(entries => {
      for (const entry of entries) if (entry.isIntersecting) {
        const code = entry.target as HTMLElement;
        this.codeObserver?.unobserve(code);
        const source = code.textContent || "", language = code.dataset.highlightLanguage || "";
        void loadHighlighting().then(() => {
          if (this.root.contains(code) && !code.closest(".fence-editing") && code.textContent === source) {
            code.replaceChildren(htmlFragment(highlightCode(source, language), code));
            code.dataset.highlightReady = "true";
            this.scheduleMeasure();
          }
        }).catch(() => {});
      }
    });
    this.codeObserver.disconnect();
    for (const code of this.root.querySelectorAll<HTMLElement>("code[data-highlight-language]:not([data-highlight-ready])")) {
      if (!code.dataset.highlightLanguage) continue;
      this.codeObserver.observe(code);
    }
  }
  destroy() {
    this.stopEmbeds();
    this.pendingFence = null;
    this.codeObserver?.disconnect();
    if (this.compositionTimer !== null) clearTimeout(this.compositionTimer);
    for (const type of ["beforeinput", "keydown", "paste", "cut", "drop", "compositionstart"]) this.root.removeEventListener(type, this.protectReadOnly, true);
    cancelAnimationFrame(this.scrollFrame);
    cancelAnimationFrame(this.windowFrame);
    this.root.parentElement?.removeEventListener("scroll", this.loaded);
    window.removeEventListener("resize", this.loaded);
    this.root.removeEventListener("load", this.loaded, true);
    this.detached.clear();
    this.fence?.view.destroy();
    this.tableToolbar.remove(); this.tableHandles.destroy(); this.emojiPopup.remove();
    document.removeEventListener("selectionchange", this.selectionChange);
    document.removeEventListener("pointerup", this.pointerUp);
    for (const [type, listener] of [
      ["beforeinput", this.beforeInput],
      ["input", this.input],
      ["keydown", this.keydown],
      ["paste", this.paste],
      ["copy", this.copy],
      ["cut", this.cut],
      ["drop", this.drop],
      ["click", this.click],
      ["pointerdown", this.pointerDown],
      ["compositionstart", this.compositionStart],
      ["compositionend", this.compositionEnd],
    ] as const)
      this.root.removeEventListener(type, listener as EventListener);
  }
  private textNodes(element: Node): Text[] {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT, {
      acceptNode: (node) =>
        node.parentElement?.closest(".md-view,.md-ui")
          ? NodeFilter.FILTER_REJECT
          : NodeFilter.FILTER_ACCEPT,
    });
    const nodes: Text[] = [];
    let node;
    while ((node = walker.nextNode())) nodes.push(node as Text);
    return nodes;
  }
  private raw(element: Node) {
    return this.textNodes(element)
      .map((n) => n.data)
      .join("");
  }
  private leafElement(node: Node | null | undefined) {
    const element = node?.nodeType === Node.ELEMENT_NODE
      ? node as HTMLElement
      : node?.parentElement;
    return element && this.root.contains(element)
      ? element.closest<HTMLElement>("[data-leaf]")
      : null;
  }
  citationPosition(x: number, y: number) {
    const caret = document.caretPositionFromPoint?.(x, y);
    const range = !caret ? document.caretRangeFromPoint?.(x, y) : null;
    const node = caret?.offsetNode ?? range?.startContainer;
    if (!node || !this.leafElement(node) || this.citationExcluded(node)) return null;
    return this.point(node, caret?.offset ?? range!.startOffset);
  }
  citationExcluded(node: Node | null = window.getSelection()?.anchorNode ?? null) {
    const element = node instanceof Element ? node : node?.parentElement;
    return !element || !this.root.contains(element) || !!element.closest("a,code,pre,.cm-editor,.md-view,.md-ui,[data-mark='code'],[data-mark='math'],[data-mark='image']");
  }
  private point(node: Node, offset: number) {
    const parent =
      node.nodeType === Node.ELEMENT_NODE
        ? (node as HTMLElement)
        : node.parentElement;
    const element = parent?.closest<HTMLElement>("[data-leaf]");
    if (!element || !this.root.contains(element)) {
      const spacer = parent?.closest<HTMLElement>(".md-window-spacer");
      if (spacer && this.root.contains(spacer)) return this.spacerPoint(spacer);
      const block = parent?.closest<HTMLElement>("[data-cid]");
      if (block) return this.model.node(block.dataset.cid!)?.from || 0;
      if (node === this.root) {
        const child = this.root.children[
          Math.min(offset, this.root.children.length - 1)
        ] as HTMLElement | undefined;
        if (child?.classList.contains("md-window-spacer")) return this.spacerPoint(child);
        return this.model.node(child?.dataset.cid || "")?.from ?? this.model.text.length;
      }
      return this.model.selection.head;
    }
    const leaf = this.leaves.get(element.dataset.leaf!);
    if (!leaf) return this.model.selection.head;
    const range = document.createRange();
    range.setStart(element, 0);
    try {
      range.setEnd(node, offset);
    } catch {
      return leaf.positions[0];
    }
    const fragment = range.cloneContents();
    fragment.querySelectorAll(".md-view,.md-ui").forEach((e) => e.remove());
    const local = fragment.textContent?.length || 0;
    return leaf.positions[Math.min(local, leaf.positions.length - 1)];
  }
  bookmark(): SelectionBookmark {
    if (this.fence?.view.hasFocus) {
      const selection = this.fence.view.state.selection.main,
        start = this.fence.leaf.positions[0];
      const node = this.model.node(this.fence.leaf.nodeId);
      if (node && this.fence.leaf.fenceLine !== undefined) {
        const body = codeBody(node, this.fence.leaf.fenceLine),
          raw = this.fence.view.state.doc.toString();
        return {
          anchor: codePosition(
            node.from + body.from,
            raw,
            body.prefix,
            selection.anchor,
          ),
          head: codePosition(
            node.from + body.from,
            raw,
            body.prefix,
            selection.head,
          ),
        };
      }
      return { anchor: start + selection.anchor, head: start + selection.head };
    }
    const selection = window.getSelection();
    if (
      !selection?.anchorNode ||
      !selection.focusNode ||
      !this.root.contains(selection.anchorNode) ||
      !this.root.contains(selection.focusNode)
    )
      return this.model.selection;
    return {
      anchor: this.point(selection.anchorNode, selection.anchorOffset),
      head: this.point(selection.focusNode, selection.focusOffset),
    };
  }
  // A spacer stands for every block outside the window: its start is the first rendered block
  // after it, the top spacer is the document start and the bottom spacer its end.
  private spacerPoint(spacer: HTMLElement) {
    if (!spacer.previousElementSibling) return 0;
    const next = spacer.nextElementSibling as HTMLElement | null;
    if (!next) return this.model.text.length;
    return this.model.node(next.dataset.cid || "")?.from ?? this.model.text.length;
  }
  private covered(from: number, to: number) {
    return this.ranges.some(([start, end]) => from >= start && to <= end);
  }
  private rendered(position: number) {
    if (!this.windowed) return true;
    const index = this.model.nodeIndexNear(position);
    return this.covered(index, Math.min(this.model.nodes.length, index + 2));
  }
  // Render the blocks around these positions (or whole ranges) before the DOM is read.
  ensureRendered(...positions: (number | { from: number; to: number })[]) {
    if (!this.windowed) return;
    const missing = positions.filter(item => typeof item === "number" ? !this.rendered(item) : !this.rendered(item.from) || !this.rendered(item.to) || !this.covered(this.model.nodeIndexNear(item.from), this.model.nodeIndexNear(item.to) + 1));
    if (!missing.length) return;
    this.pins.push(...missing.map(item => typeof item === "number" ? { from: item, to: item } : item));
    this.render(false);
  }
  private domPoint(position: number, exact = false): { node: Node; offset: number } | null {
    if (!exact) this.ensureRendered(position);
    const candidates = [...this.leaves.values()].filter(
      (leaf) =>
        position >= leaf.positions[0] && position <= leaf.positions.at(-1)!,
    );
    if (exact && !candidates.some(leaf => leaf.positions.includes(position))) return null;
    const leaf =
      candidates[0] ||
      [...this.leaves.values()].sort(
        (a, b) =>
          Math.abs(a.positions[0] - position) -
          Math.abs(b.positions[0] - position),
      )[0];
    if (!leaf) return null;
    const element = this.root.querySelector<HTMLElement>(
      `[data-leaf="${leaf.id}"]`,
    );
    if (!element) return null;
    let local = leaf.positions.findIndex((p) => p >= position);
    if (local < 0) local = leaf.raw.length;
    const texts = this.textNodes(element);
    for (const text of texts) {
      if (local === text.length && text.parentElement?.classList.contains("md-cell-break")) {
        const marker = text.parentElement, parent = marker.parentNode!;
        return { node: parent, offset: [...parent.childNodes].indexOf(marker) + 2 };
      }
      if (local <= text.length) return { node: text, offset: local };
      local -= text.length;
    }
    return { node: element, offset: 0 };
  }
  grammarRange(from: number, to: number) {
    const start = this.domPoint(from, true), end = this.domPoint(to, true);
    if (!start || !end) return null;
    const range = document.createRange();
    range.setStart(start.node, start.offset);
    range.setEnd(end.node, end.offset);
    // Do not mark ranges whose Markdown offsets do not map to literal visible text.
    return range.toString() === this.model.text.slice(from, to) ? range : null;
  }
  restore(selection = this.model.selection, focus = true) {
    this.pins = [];
    this.ensureRendered(selection.anchor, selection.head);
    const anchor = this.domPoint(selection.anchor),
      head = this.domPoint(selection.head);
    if (!anchor || !head) return;
    if (focus) this.root.focus({ preventScroll: true });
    // Chromium focuses the editing host when a selection lands inside it; an unfocused restore (find next) keeps the caller's focus.
    const keep = focus ? null : document.activeElement as HTMLElement | null;
    window
      .getSelection()
      ?.setBaseAndExtent(anchor.node, anchor.offset, head.node, head.offset);
    if (keep && keep !== document.activeElement && !this.root.contains(keep)) keep.focus({ preventScroll: true });
    this.expandInline();
  }
  private caretBounds() {
    const selection = window.getSelection();
    if (!selection?.isCollapsed || !selection.rangeCount || !this.root.contains(selection.focusNode)) return null;
    const range = selection.getRangeAt(0);
    const rect = typeof range.getBoundingClientRect === "function" ? range.getBoundingClientRect() : null;
    if (rect?.height) return rect;
    const element = selection.focusNode?.nodeType === Node.ELEMENT_NODE ? selection.focusNode as HTMLElement : selection.focusNode?.parentElement;
    return element?.closest<HTMLElement>("[data-cid]")?.getBoundingClientRect() || null;
  }
  render(restore = true) {
    if (this.composing) return;
    const scroller = this.windowed ? this.root.parentElement : null;
    const caret = scroller && this.caretBounds();
    const bounds = caret?.height && scroller ? scroller.getBoundingClientRect() : null;
    const keepCaret = bounds && caret && caret.top < bounds.bottom && caret.bottom > bounds.top;
    this.mutating = true;
    const fresh = new Map<string, Leaf>();
    const desired: HTMLElement[] = [];
    const existing = new Map<string, HTMLElement>();
    for (const child of this.root.children) { const cid = (child as HTMLElement).dataset.cid; if (cid) existing.set(cid, child as HTMLElement); }
    // Heading and footnote lines shift on every Enter; only ids and text affect other blocks' markup.
    const { headings, footnoteDefinitions, ...rest } = this.model.environment as { headings?: DocumentHeading[]; footnoteDefinitions?: Record<string, FootnoteDefinition> };
    const state = `${this.documentId}\u0001${markdownOptionsVersion}\u0001${this.smartPunctuation}\u0001${JSON.stringify(rest)}\u0001${JSON.stringify(headings?.map(heading => [heading.id, heading.text, heading.level]))}\u0001${JSON.stringify(footnoteDefinitions && Object.values(footnoteDefinitions).map(definition => [definition.id, definition.text]))}`;
    if (state !== this.renderState) { this.renderState = state; this.renderVersion++; }
    const version = this.renderVersion;
    const nodes = this.model.nodes, ranges = this.windowRanges();
    const blocks = new Map<string, BlockCache>();
    for (const id of [...this.detached.keys()]) {
      if (!this.model.node(id)) { this.detached.delete(id); this.html.delete(id); continue; }
      const cached = this.blocks.get(id);
      if (cached) blocks.set(id, cached);
    }
    const elements = new Map<string, HTMLElement>();
    let spacerCount = 0;
    const spacer = (from: number, to: number) => {
      const element = this.spacers[spacerCount] ??= this.createSpacer();
      spacerCount++;
      element.dataset.window = `${from}-${to}`;
      element.style.height = `${Math.max(0, this.prefix[to] - this.prefix[from])}px`;
      desired.push(element);
    };
    let cursor = 0;
    for (const [start, end] of ranges) {
      if (start > cursor) spacer(cursor, start);
      for (let index = start; index < end; index++) {
        const node = nodes[index];
        const parked = this.detached.get(node.id);
        if (parked) this.detached.delete(node.id);
        const previous = existing.get(node.id) || parked || null;
        const cached = node.kind === "toc" ? undefined : this.blocks.get(node.id);
        let element: HTMLElement | null = null, html: string;
        if (cached && previous && cached.source === node.source && cached.kind === node.kind && (!cached.lineSensitive || cached.line === node.line) && cached.version === version && this.html.get(node.id) === cached.html) {
          if (cached.base !== node.from) {
            const delta = node.from - cached.base;
            cached.leaves = cached.leaves.map(leaf => ({ ...leaf, positions: leaf.positions.map(position => position + delta) }));
            cached.base = node.from;
          }
          if (cached.line !== node.line) { cached.line = node.line; previous.dataset.line = String(node.line); }
          for (const leaf of cached.leaves) fresh.set(leaf.id, leaf);
          html = cached.html;
          blocks.set(node.id, cached);
        } else {
          const local = new Map<string, Leaf>();
          element = renderNode(node, this.documentId, local, this.model.environment);
          smartPunctuateElement(element, this.smartPunctuation);
          for (const box of element.querySelectorAll<HTMLInputElement>("input[data-task]")) { const label = box.nextElementSibling?.textContent?.trim(); if (label) box.setAttribute("aria-label", label); }
          html = element.outerHTML;
          for (const [id, leaf] of local) fresh.set(id, leaf);
          if (node.kind !== "toc") blocks.set(node.id, { source: node.source, kind: node.kind, line: node.line, lineSensitive: lineSensitive(node.source), version, html, leaves: [...local.values()], base: node.from });
        }
        if (this.fence?.id === node.id && previous) {
          desired.push(previous);
          elements.set(node.id, previous);
          continue;
        }
        if (previous && this.html.get(node.id) === html) { desired.push(previous); elements.set(node.id, previous); }
        else {
          if (previous && previous.parentNode) previous.replaceWith(element!);
          desired.push(element!);
          elements.set(node.id, element!);
        }
        this.html.set(node.id, html);
      }
      cursor = end;
    }
    if (cursor < nodes.length) spacer(cursor, nodes.length);
    this.leaves = fresh;
    this.elements = elements;
    this.ranges = ranges;
    const kept = new Set<Element>(desired);
    for (const element of [...this.root.children])
      if (!kept.has(element)) { element.remove(); this.park(element as HTMLElement, blocks); }
    this.blocks = blocks;
    // Moving a node collapses any DOM selection inside it: keep the selection's blocks (and the
    // fence being edited) in place and move whatever stands in their way instead.
    const selection = window.getSelection();
    const holds = (element: HTMLElement) => (!!selection?.anchorNode && element.contains(selection.anchorNode)) || (!!selection?.focusNode && element.contains(selection.focusNode)) || (!!this.fence && element.dataset.cid === this.fence.id);
    for (let i = 0; i < desired.length; i++) {
      const current = this.root.children[i] as HTMLElement | undefined;
      if (current === desired[i]) continue;
      if (current && desired[i].parentNode === this.root && holds(desired[i])) { current.remove(); i--; continue; }
      this.root.insertBefore(desired[i], current || null);
    }
    for (const box of this.root.querySelectorAll<HTMLInputElement>("input[data-task]")) box.disabled = this.readOnly;
    if (this.codeLineNumbers) for (const body of this.root.querySelectorAll<HTMLElement>(".md-fence:not(.fence-editing)>.fence-body")) {
      const code = body.querySelector("code"), text = code?.textContent || "";
      if (!code) continue;
      const lines = text.replace(/\n$/, "").split("\n").length;
      if (body.dataset.numberedLines !== String(lines)) { body.dataset.numberedLines = String(lines); body.dataset.lineNumbers = Array.from({ length: lines }, (_, index) => index + 1).join("\n"); }
    }
    this.measure();
    if (restore && !this.fence) this.restore();
    if (keepCaret) {
      const caret = this.caretBounds(), bounds = scroller!.getBoundingClientRect();
      if (caret?.height) {
        if (caret.top < bounds.top) scroller!.scrollTop -= bounds.top - caret.top;
        else if (caret.bottom > bounds.bottom) scroller!.scrollTop += caret.bottom - bounds.bottom;
      }
    }
    this.mutating = false;
    this.highlightVisibleCode();
    void renderDiagrams(this.root).catch(() => {}).then(() => this.scheduleMeasure());
    void renderMath(this.root).catch(() => {}).then(() => this.scheduleMeasure());
    this.refreshEmbeds();
  }
  private refreshEmbeds = () => { void renderEmbeds(this.root, this.documentId).catch(() => {}).then(() => this.scheduleMeasure()); };
  private stopEmbeds = onEmbedsChanged(this.refreshEmbeds);
  // The first note embed on the caret's line: Ctrl/Cmd+Enter opens its source note.
  private caretEmbed() {
    const block = this.leafElement(window.getSelection()?.anchorNode)?.closest<HTMLElement>("[data-cid]");
    return block?.querySelector<HTMLElement>("a[data-embed-open][data-embed-relative]") ?? null;
  }
  // Native ArrowUp/Down has no caret stop in a line that holds only a non-editable embed and skips past it.
  private embedStep(down: boolean) {
    const selection = window.getSelection();
    if (!selection?.rangeCount || !selection.isCollapsed) return false;
    const block = this.leafElement(selection.anchorNode)?.closest<HTMLElement>("[data-cid]"), next = (down ? block?.nextElementSibling : block?.previousElementSibling) as HTMLElement | null;
    const inEmbed = !!block?.querySelector(".note-embed");
    if (!block || !next?.dataset.cid || (!inEmbed && !next.querySelector(".note-embed"))) return false;
    const caret = selection.getRangeAt(0).getBoundingClientRect(), box = block.getBoundingClientRect();
    if (!inEmbed && caret.height && (down ? box.bottom - caret.bottom : caret.top - box.top) > caret.height) return false;
    const node = this.model.nodes.find(item => item.id === next.dataset.cid);
    if (!node) return false;
    const at = down || next.querySelector(".note-embed") ? node.from : node.from + node.source.trimEnd().length;
    this.model.selection = { anchor: at, head: at };
    this.restore();
    next.scrollIntoView({ block: "nearest" });
    return true;
  }
  private createSpacer() {
    const element = document.createElement("div");
    element.className = "md-window-spacer";
    element.contentEditable = "false";
    element.setAttribute("aria-hidden", "true");
    return element;
  }
  // Elements leaving the window wait in an LRU so their rendered views survive a scroll-out.
  private park(element: HTMLElement, blocks: Map<string, BlockCache>) {
    const id = element.dataset.cid;
    if (!id) return;
    if (!this.model.node(id)) { this.html.delete(id); blocks.delete(id); return; }
    this.detached.delete(id);
    this.detached.set(id, element);
    const cached = this.blocks.get(id);
    if (cached) blocks.set(id, cached);
    while (this.detached.size > this.layout.retain) {
      const oldest = this.detached.keys().next().value!;
      this.detached.delete(oldest);
      this.html.delete(oldest);
      blocks.delete(oldest);
    }
  }
  // Visible range (plus overscan) from the height prefix sums, the selection's blocks, pinned
  // positions and the fence being edited. Nearby ranges merge so spacers stay few.
  private windowRanges(): [number, number][] {
    const nodes = this.model.nodes, count = nodes.length;
    this.windowed = count > this.layout.threshold;
    if (!this.windowed) { this.prefix = []; return count ? [[0, count]] : []; }
    if (this.heights.size > count * 2) for (const id of [...this.heights.keys()]) if (!this.model.node(id)) this.heights.delete(id);
    const prefix: number[] = new Array(count + 1);
    prefix[0] = 0;
    for (let index = 0; index < count; index++) prefix[index + 1] = prefix[index] + (this.heights.get(nodes[index].id) ?? this.layout.estimate(nodes[index]));
    this.prefix = prefix;
    const ranges: [number, number][] = [];
    const viewport = this.layout.viewport();
    if (viewport) {
      const over = viewport.height * this.layout.overscan;
      ranges.push([this.indexAt(viewport.top - over), Math.min(count, this.indexAt(viewport.top + viewport.height + over) + 1)]);
    } else {
      const center = this.model.nodeIndexNear(this.model.selection.head), third = Math.floor(this.layout.fallback / 3);
      ranges.push([Math.max(0, center - third), Math.min(count, center + this.layout.fallback - third)]);
    }
    const pin = (from: number, to: number) => {
      const start = this.model.nodeIndexNear(from), end = Math.min(count, this.model.nodeIndexNear(to) + 2);
      ranges.push([start, end]);
    };
    pin(this.model.selection.anchor, this.model.selection.anchor);
    pin(this.model.selection.head, this.model.selection.head);
    for (const item of this.pins) pin(item.from, item.to);
    if (this.fence) { const node = this.model.node(this.fence.id); if (node) pin(node.from, node.from); }
    ranges.sort((a, b) => a[0] - b[0]);
    const merged: [number, number][] = [];
    for (const range of ranges) {
      const last = merged.at(-1);
      if (last && range[0] <= last[1] + 3) last[1] = Math.max(last[1], range[1]);
      else merged.push([range[0], range[1]]);
    }
    return merged;
  }
  // Last block starting at or above the pixel offset.
  private indexAt(pixel: number) {
    let low = 0, high = this.prefix.length - 2;
    while (low < high) { const middle = (low + high + 1) >> 1; if (this.prefix[middle] <= pixel) low = middle; else high = middle - 1; }
    return Math.max(0, low);
  }
  private estimateHeight(node: DocumentNode) {
    let lines = 1;
    for (let at = node.source.indexOf("\n"); at >= 0; at = node.source.indexOf("\n", at + 1)) lines++;
    const wrapped = Math.max(lines, Math.ceil(node.source.length / 80));
    const scale = this.calibration.estimated ? Math.min(3, Math.max(0.3, this.calibration.measured / this.calibration.estimated)) : 1;
    let height = wrapped * 26 + 13;
    if (node.kind === "heading_open") height = 60;
    else if (["fence", "math_block", "html_block", "html_preview", "frontmatter"].includes(node.kind)) height = lines * 24 + 40;
    else if (node.kind === "table_open") height = lines * 36 + 16;
    else if (node.kind === "empty") height = 39;
    return height * scale;
  }
  // Replace estimates with measured heights and resize the spacers; the browser's scroll anchoring
  // keeps the visible content in place when blocks above it change size.
  private measure() {
    if (!this.windowed || !this.layout.viewport()) return;
    let changed = false;
    for (const [start, end] of this.ranges)
      for (let index = start; index < end; index++) {
        const node = this.model.nodes[index], element = this.elements.get(node.id);
        if (!element || !element.isConnected) continue;
        const height = this.layout.measure(element, element.nextElementSibling);
        if (height === null || height === this.heights.get(node.id)) continue;
        if (!this.heights.has(node.id)) { this.calibration.measured += height; this.calibration.estimated += this.layout.estimate(node); }
        this.heights.set(node.id, height);
        changed = true;
      }
    if (!changed) return;
    const nodes = this.model.nodes;
    for (let index = 0; index < nodes.length; index++) this.prefix[index + 1] = this.prefix[index] + (this.heights.get(nodes[index].id) ?? this.layout.estimate(nodes[index]));
    for (const spacer of this.spacers) {
      if (!spacer.isConnected) continue;
      const [from, to] = spacer.dataset.window!.split("-").map(Number);
      spacer.style.height = `${Math.max(0, this.prefix[to] - this.prefix[from])}px`;
    }
  }
  private scheduleMeasure() {
    if (!this.windowed) return;
    cancelAnimationFrame(this.windowFrame);
    this.windowFrame = requestAnimationFrame(() => this.scrolled());
  }
  // Scroll, resize and late loads all coalesce into one check per frame.
  private loaded = () => this.scheduleMeasure();
  // Re-render when the viewport nears the window edge; new blocks are rendered one frame ahead of
  // the scroll position.
  scrolled = () => {
    if (!this.windowed || this.composing || this.mutating) return;
    const viewport = this.layout.viewport();
    if (!viewport) return;
    this.measure();
    const margin = viewport.height * this.layout.overscan / 2;
    const start = this.indexAt(viewport.top - margin), end = Math.min(this.model.nodes.length, this.indexAt(viewport.top + viewport.height + margin) + 1);
    if (!this.covered(start, end)) this.render(false);
  };
  // Test seam: the rendered index ranges in document order.
  windowRangesRendered() {
    return this.ranges.map(([start, end]) => [start, end] as [number, number]);
  }
  // Content-space top of the block holding a 1-based line, mounted or not. Glass needs it to
  // decide what is near the viewport without measuring every offscreen paragraph.
  topOfLine(line: number): number | null {
    const nodes = this.model.nodes;
    if (!nodes.length) return null;
    let low = 0, high = nodes.length - 1, index = 0;
    while (low <= high) {
      const middle = (low + high) >> 1;
      if (nodes[middle].line <= line) { index = middle; low = middle + 1; }
      else high = middle - 1;
    }
    const node = nodes[index];
    if (!this.windowed) {
      const element = this.elements.get(node.id) ?? this.root.querySelector<HTMLElement>(`[data-cid="${CSS.escape(node.id)}"]`);
      return element ? element.offsetTop + this.root.offsetTop : null;
    }
    if (this.prefix.length !== nodes.length + 1) return null;
    const padding = parseFloat(getComputedStyle(this.root).paddingTop) || 0;
    return this.root.offsetTop + padding + this.prefix[index];
  }
  private publish(restore = true) {
    this.render(restore);
    if (!this.fence && !this.composing && this.model.selection.anchor === this.model.selection.head) {
      const leaf = [...this.leaves.values()].find(leaf => leaf.kind === "fence" && this.model.selection.head >= leaf.positions[0] && this.model.selection.head <= leaf.positions.at(-1)!);
      const element = leaf && this.root.querySelector<HTMLElement>(`[data-fence="${leaf.id}"]`); if (element) this.activateFence(element);
    }
    this.callbacks.change();
    this.reportCursor();
  }
  private reportCursor() {
    const { line, column } = this.model.cursorAt(this.model.selection.head);
    this.callbacks.cursor(line, column);
    this.updateWritingMode(); this.updateEmoji();
  }
  setOptions(options: RichOptions) {
    this.readOnly = options.readOnly ?? false;
    // Editable rendering keeps straight punctuation until it has selection and IME parity.
    this.smartPunctuation = this.readOnly ? options.smartPunctuation ?? "off" : "off";
    this.root.contentEditable = String(!this.readOnly);
    this.root.setAttribute("aria-readonly", String(this.readOnly));
    this.tableToolbar.inert = this.readOnly;
    if (this.readOnly) this.tableToolbar.hidden = true;
    this.tableHandles.inert = this.readOnly;
    for (const checkbox of this.root.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')) checkbox.disabled = this.readOnly;
    this.emojiEnabled = options.emoji !== false;
    this.root.spellcheck = options.spellcheck;
    this.tabSize = options.tabSize;
    this.typewriter = options.typewriter;
    this.autoPair = options.autoPair ?? false;
    this.codeLineNumbers = options.codeLineNumbers ?? false;
    this.fence?.view.dispatch({ effects: this.fenceBehavior!.reconfigure(this.fenceOptions()) });
    this.updateWritingMode();
  }
  private updateWritingMode() {
    const active = this.model.nodeAt(this.model.selection.head);
    for (const block of this.root.children) block.classList.toggle("is-active", block.getAttribute("data-cid") === active?.id);
    const activeElement = active && this.root.querySelector<HTMLElement>(`[data-cid="${active.id}"]`), selection = window.getSelection();
    if (activeElement && selection?.rangeCount && activeElement.contains(selection.anchorNode)) {
      const range = selection.getRangeAt(0), rect = typeof range.getBoundingClientRect === "function" ? range.getBoundingClientRect() : null;
      if (rect && rect.height) { const parent = selection.anchorNode?.parentElement, height = parent ? parseFloat(getComputedStyle(parent).lineHeight) || rect.height : rect.height; activeElement.style.setProperty("--focus-line-top", `${Math.max(0, rect.top - activeElement.getBoundingClientRect().top - (height - rect.height) / 2)}px`); activeElement.style.setProperty("--focus-line-height", `${height}px`); }
    }
    if (!this.typewriter || this.composing || !this.root.contains(window.getSelection()?.anchorNode || null)) return;
    cancelAnimationFrame(this.scrollFrame);
    this.scrollFrame = requestAnimationFrame(() => {
      const selection = window.getSelection();
      if (!selection?.rangeCount) return;
      const range = selection.getRangeAt(0), rect = range.getBoundingClientRect();
      const scroller = this.root.parentElement!, bounds = scroller.getBoundingClientRect();
      if (rect.height && Math.abs(rect.top - bounds.top - bounds.height / 2) > 2) scroller.scrollTop += rect.top - bounds.top - bounds.height / 2;
    });
  }
  private expandInline() {
    const selection = window.getSelection(),
      anchor = selection?.anchorNode?.parentElement,
      head = selection?.focusNode?.parentElement;
    this.root
      .querySelectorAll<HTMLElement>(".md-inline")
      .forEach((element) =>
        element.classList.toggle(
          "md-expand",
          !!(
            (anchor && element.contains(anchor) && selection?.isCollapsed) ||
            (head && element.contains(head) && selection?.isCollapsed)
          ),
        ),
      );
    const cell = anchor?.closest<HTMLTableCellElement>("td,th"), table = cell?.closest("table");
    this.tableToolbar.hidden = !table || this.readOnly;
    if (table) {
      const rect = table.getBoundingClientRect(),
        scroller = this.root.parentElement!,
        parent = scroller.getBoundingClientRect();
      // The scroller positions its children; scrolled content needs its scroll offset.
      this.tableToolbar.style.left = `${rect.left - parent.left + scroller.scrollLeft}px`;
      const column = this.root.getBoundingClientRect().right - parseFloat(getComputedStyle(this.root).paddingRight);
      this.tableToolbar.style.maxWidth = `${Math.max(0, column - rect.left)}px`;
      this.tableToolbar.style.top = `${Math.max(0, rect.top - parent.top + scroller.scrollTop - this.tableToolbar.offsetHeight - 14)}px`;
    }
    this.tableHandles.update(table && !this.readOnly ? cell! : null);
  }
  private selectionChange = () => {
    if (
      this.mutating ||
      this.composing ||
      !this.root.contains(window.getSelection()?.anchorNode || null)
    )
      return;
    const selection = this.bookmark();
    if (
      selection.anchor !== this.model.selection.anchor ||
      selection.head !== this.model.selection.head
    ) {
      this.pendingFormat.clear();
      this.model.closeGroup();
    }
    this.model.selection = selection;
    this.pins = [];
    // A caret on a spacer or on the root (Ctrl+End, Ctrl+A) stands for blocks outside the window:
    // render them and place the caret inside the block.
    const focus = window.getSelection()?.focusNode, focusElement = focus?.nodeType === Node.ELEMENT_NODE ? focus as HTMLElement : focus?.parentElement;
    if (this.windowed && !this.pointing && !this.fence && (focus === this.root || focusElement?.closest(".md-window-spacer"))) { this.select(selection, false); return; }
    if (!this.pointing) this.expandInline();
    this.reportCursor();
  };
  private pointerDown = () => {
    this.pointing = true;
  };
  private pointerUp = () => {
    requestAnimationFrame(() => {
      this.pointing = false;
      this.selectionChange();
    });
  };
  private beforeInput = (event: InputEvent) => {
    if (
      this.composing ||
      event.isComposing ||
      (event.target as HTMLElement)?.closest(".cm-editor")
    )
      return;
    const selection = this.bookmark();
    this.model.selection = selection;
    let from = Math.min(selection.anchor, selection.head),
      to = Math.max(selection.anchor, selection.head),
      insert = event.data || "",
      kind = "typing";
    switch (event.inputType) {
      case "historyUndo":
        event.preventDefault();
        this.undo();
        return;
      case "historyRedo":
        event.preventDefault();
        this.redo();
        return;
      case "insertParagraph":
        event.preventDefault();
        this.enter(false);
        return;
      case "insertLineBreak":
        event.preventDefault();
        this.enter(true);
        return;
      case "formatBold":
        event.preventDefault();
        this.wrap("**", "**");
        return;
      case "formatItalic":
        event.preventDefault();
        this.wrap("*", "*");
        return;
      case "deleteContentBackward":
        if (from === to) {
          const marker = [...this.root.querySelectorAll<HTMLElement>(".md-cell-break")].find(element => this.point(element, 0) + (element.textContent?.length || 0) === from);
          if (marker) { from -= marker.textContent!.length; insert = ""; kind = "structure"; break; }
          if (this.leafElement(window.getSelection()?.anchorNode)?.closest("td,th") && /(?<!\\)(?:\\\\)*\\\|$/.test(this.model.text.slice(0, from))) {
            from -= 2; insert = ""; kind = "structure"; break;
          }
          const pairs: Record<string, string> = { "(": ")", "[": "]", "{": "}", '"': '"', "'": "'" };
          if (this.autoPair && pairs[this.model.text[from - 1]] && pairs[this.model.text[from - 1]] === this.model.text[to]) {
            from--; to++; insert = ""; break;
          }
          const node = this.model.nodeAt(from),
            previous = this.model.nodes[this.model.nodes.indexOf(node!) - 1];
          const lineStart = this.model.text.lastIndexOf("\n", from - 1) + 1,
            prefix = this.model.text.slice(lineStart, from);
          if (
            node?.from === from &&
            node.kind === "paragraph_open" &&
            previous &&
            ["paragraph_open", "heading_open"].includes(previous.kind)
          ) {
            from = previous.to;
            kind = "structure";
          } else if (/^\s*#{1,6}\s+$/.test(prefix)) { from = lineStart; kind = "structure"; } else if (
            /^\s*(?:[-+*]|\d+[.)])\s+(?:\[[ xX]\]\s+)?$/.test(prefix)
          ) {
            from = lineStart;
            kind = "structure";
          } else from = previousGrapheme(this.model.text, from);
        }
        insert = "";
        break;
      case "deleteContentForward":
        if (from === to) {
          const marker = [...this.root.querySelectorAll<HTMLElement>(".md-cell-break")].find(element => this.point(element, 0) === from);
          if (marker) { to += marker.textContent!.length; insert = ""; kind = "structure"; break; }
          if (this.leafElement(window.getSelection()?.anchorNode)?.closest("td,th") && this.model.text.slice(from, from + 2) === "\\|") {
            to += 2; insert = ""; kind = "structure"; break;
          }
          const node = this.model.nodeAt(from),
            next = this.model.nodes[this.model.nodes.indexOf(node!) + 1];
          to =
            node?.to === from &&
            next?.kind === "paragraph_open" &&
            ["paragraph_open", "heading_open"].includes(node.kind)
              ? next.from
              : nextGrapheme(this.model.text, to);
        }
        insert = "";
        break;
      case "deleteWordBackward":
        if (from === to)
          from -=
            /[\p{L}\p{M}\p{N}_]+\s*$|\s+$|\P{M}\p{M}*$|.$/u.exec(
              this.model.text.slice(Math.max(0, from - 512), from),
            )?.[0].length || 0;
        insert = "";
        break;
      case "deleteWordForward":
        if (from === to)
          to +=
            /^\s*[\p{L}\p{M}\p{N}_]+|^\s+|^\P{M}\p{M}*|^./u.exec(this.model.text.slice(to))?.[0]
              .length || 0;
        insert = "";
        break;
      case "insertText":
      case "insertReplacementText":
        insert = this.tableText(insert, from);
        if (this.autoPair && event.inputType === "insertText" && insert.length === 1) {
          const pairs: Record<string, string> = { "(": ")", "[": "]", "{": "}", '"': '"', "'": "'" };
          if (from === to && ")]}'\"".includes(insert) && this.model.text[from] === insert) {
            event.preventDefault(); this.model.selection = { anchor: from + 1, head: from + 1 }; this.restore(); this.reportCursor(); return;
          }
          const close = pairs[insert];
          if (close && !(insert === "'" && /[\p{L}\p{N}]/u.test(this.model.text[from - 1] || ""))) {
            const body = this.model.text.slice(from, to), at = from + 1;
            event.preventDefault();
            if (this.model.replace(from, to, insert + body + close, kind, { anchor: at, head: at + body.length })) this.publish();
            return;
          }
        }
        if (from === to && this.pendingFormat.size && insert) {
          const before = [...this.pendingFormat.keys()].join(""), after = [...this.pendingFormat.values()].reverse().join("");
          const at = from + before.length + insert.length;
          this.pendingFormat.clear(); event.preventDefault();
          if (this.model.replace(from, to, before + insert + after, kind, { anchor: at, head: at })) this.publish();
          return;
        }
        break;
      default:
        return;
    }
    event.preventDefault();
    if (this.model.replace(from, to, insert, kind)) this.publish();
  };
  private input = (event: Event) => {
    if (
      this.composing ||
      (event as InputEvent).isComposing ||
      (event.target as HTMLElement).closest(".cm-editor")
    )
      return;
    // Browser-owned spellcheck/accessibility edits reconcile only their edited leaf.
    const element = this.leafElement(window.getSelection()?.anchorNode);
    const leaf = element && this.leaves.get(element.dataset.leaf!);
    if (!leaf || !element) return;
    const raw = this.raw(element);
    if (this.reconcileLeaf(leaf, raw, "native-input")) this.publish();
  };
  private reconcileLeaf(
    leaf: Leaf,
    raw: string,
    kind: string,
    localHead?: number,
  ) {
    if (raw === leaf.raw) return false;
    let before = 0,
      after = 0;
    while (
      before < raw.length &&
      before < leaf.raw.length &&
      raw[before] === leaf.raw[before]
    )
      before++;
    while (
      after < raw.length - before &&
      after < leaf.raw.length - before &&
      raw[raw.length - after - 1] === leaf.raw[leaf.raw.length - after - 1]
    )
      after++;
    const from = leaf.positions[before],
      to = leaf.positions[leaf.raw.length - after],
      rawInsert = raw.slice(before, raw.length - after),
      element = this.root.querySelector<HTMLElement>(`[data-leaf="${leaf.id}"]`),
      insert = this.tableText(rawInsert, from, element);
    const local = localHead ?? before + rawInsert.length;
    const head =
      local < before
        ? leaf.positions[local]
        : local <= raw.length - after
          ? from + this.tableText(rawInsert.slice(0, local - before), from, element).length
          : leaf.positions[local - raw.length + leaf.raw.length] +
            insert.length -
            (to - from);
    return this.model.replace(from, to, insert, kind, { anchor: head, head });
  }
  private compositionStart = (event: CompositionEvent) => {
    if (this.compositionTimer !== null) this.finishComposition();
    const element = this.leafElement(window.getSelection()?.anchorNode);
    this.model.selection = this.bookmark();
    this.model.closeGroup();
    if ((event.target as Element)?.closest(".cm-editor")) this.model.beginComposition();
    this.compositionSnapshot = null;
    this.compositionText = null;
    const selection = window.getSelection();
    if (!(event.target as Element)?.closest(".cm-editor") && selection) {
      let raw = ""; const positions: number[] = [];
      for (const element of this.root.querySelectorAll<HTMLElement>("[data-leaf]")) {
        const leaf = this.leaves.get(element.dataset.leaf!);
        if (!leaf) continue;
        for (let i = 0; i < leaf.raw.length; i++) positions[raw.length+i] = leaf.positions[i];
        raw += leaf.raw;
        positions[raw.length] = leaf.positions.at(-1)!;
      }
      const from = Math.min(this.model.selection.anchor,this.model.selection.head), to = Math.max(this.model.selection.anchor,this.model.selection.head);
      const project = (offset: number) => { const found = positions.findIndex(position=>position>=offset); return found<0?raw.length:found; };
      this.compositionSnapshot = { raw, positions, from, to, start:project(from), end:project(to), crossBlock:this.leafElement(selection.anchorNode)!==this.leafElement(selection.focusNode) };
    }
    this.composingLeaf = element
      ? this.leaves.get(element.dataset.leaf!) || null
      : null;
    this.composing = true;
  };
  private compositionEnd = (event: CompositionEvent) => {
    if (!this.composing) return;
    this.compositionText = event.data;
    if (this.compositionTimer !== null) clearTimeout(this.compositionTimer);
    // WebKit may deliver the final input after compositionend's microtasks.
    this.compositionTimer = setTimeout(() => this.finishComposition(), 0);
  };
  private finishComposition() {
      if (this.compositionTimer !== null) clearTimeout(this.compositionTimer);
      this.compositionTimer = null;
      let changed = false;
      const leaf = this.composingLeaf,
        element = leaf && this.root.querySelector(`[data-leaf="${leaf.id}"]`);
      if (this.compositionSnapshot && (this.compositionSnapshot.crossBlock || !element)) {
        const before = this.compositionSnapshot, raw = this.raw(this.root);
        let start = 0, end = 0;
        // Repeated Chinese text can share a prefix/suffix across paragraph
        // boundaries. Keep the replacement anchored to the original selection.
        while (start < before.start && start < raw.length && before.raw[start] === raw[start]) start++;
        while (end < before.raw.length - before.end && end < raw.length - start && before.raw.at(-1-end) === raw.at(-1-end)) end++;
        if (raw !== before.raw) {
          const from = start===before.start?before.from:before.positions[start], to = before.raw.length-end===before.end?before.to:before.positions[before.raw.length-end];
          changed = this.model.replace(from, to, raw.slice(start,raw.length-end), "composition");
        } else if (before.crossBlock && this.compositionText) {
          // Replacing two paragraphs with the same visible characters still
          // removes their Markdown separator and must be undoable.
          changed = this.model.replace(before.from,before.to,this.compositionText,"composition");
        }
      } else if (leaf && element) {
        const raw = this.raw(element),
          selection = window.getSelection();
        let local = raw.length;
        if (selection?.anchorNode && element.contains(selection.anchorNode)) {
          const range = document.createRange();
          range.setStart(element, 0);
          range.setEnd(selection.anchorNode, selection.anchorOffset);
          local = range.toString().length;
        }
        changed = this.reconcileLeaf(leaf, raw, "composition", local);
      }
      this.composing = false;
      this.composingLeaf = null;
      this.compositionSnapshot = null;
      this.compositionText = null;
      changed = this.model.endComposition() || changed;
      this.model.closeGroup();
      if (changed) this.publish(); else if (leaf) this.render();
      this.callbacks.compositionFinished();
  }
  private paste = async (event: ClipboardEvent) => {
    if ((event.target as HTMLElement).closest(".cm-editor")) return;
    const images = [...(event.clipboardData?.files || [])].filter(file => file.type.startsWith("image/"));
    if (images.length) {
      event.preventDefault();
      this.model.selection = this.bookmark();
      this.callbacks.images(images);
      return;
    }
    const html = event.clipboardData?.getData("text/html");
    const plain = event.clipboardData?.getData("text/plain") || "";
    const own = event.clipboardData?.getData("text/x-omarkie-markdown");
    const fold = readFoldTransfer(event.clipboardData);
    const cell = window.getSelection()?.anchorNode?.parentElement?.closest("td,th");
    const selection = this.bookmark(), revision = this.model.text;
    event.preventDefault();
    const htmlToMarkdown = html && (!own || cell && /<table\b/i.test(html)) ? (await import("./clipboard.ts")).htmlToMarkdown : (text: string) => text;
    if (!this.root.isConnected || this.readOnly) return;
    if (this.model.text === revision) { this.model.selection = selection; this.restore(selection, false); }
    if (cell && (plain.includes("\t") || html && /<table\b/i.test(html))) {
      const table = html ? new DOMParser().parseFromString(html, "text/html").querySelector("table") : null;
      const grid = table ? [...table.rows].map(row => [...row.cells].map(cell => htmlToMarkdown(cell.innerHTML))) : plain.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n").map(line => line.split("\t"));
      if (this.pasteTable(grid, cell as HTMLTableCellElement)) { event.preventDefault(); return; }
    }
    // A copied fold line pastes as a linked excerpt: the line, its evidence quoted, the link back.
    const text = fold ? foldBlock(fold, this.model.text.slice(0, Math.min(selection.anchor, selection.head))) : own || (html ? htmlToMarkdown(html) : plain);
    if (text !== undefined) {
      event.preventDefault();
      this.insert(text, "paste");
    }
  };
  clipboard() {
    const selection = this.bookmark(),
      from = Math.min(selection.anchor, selection.head),
      to = Math.max(selection.anchor, selection.head);
    if (from === to) return { markdown: "", plain: "", html: "" };
    let markdown = this.model.text.slice(from, to);
    let plain = markdown, html = "";
    const range = window.getSelection()?.rangeCount
      ? window.getSelection()!.getRangeAt(0)
      : null;
    if (range) {
      const markers = (node: Node, position: number, opening: boolean) => {
        const result: string[] = [];
        let element =
          node.nodeType === Node.ELEMENT_NODE
            ? (node as HTMLElement)
            : node.parentElement;
        while (element && element !== this.root) {
          if (
            element.matches(
              '.md-inline[data-mark="strong"],.md-inline[data-mark="em"],.md-inline[data-mark="s"],.md-inline[data-mark="code"]',
            )
          ) {
            const leaf = this.leaves.get(
                element.closest<HTMLElement>("[data-leaf]")!.dataset.leaf!,
              )!,
              before = element.firstElementChild?.textContent || "",
              after = element.lastElementChild?.textContent || "";
            const start =
                leaf.positions[Number(element.dataset.inlineFrom)] +
                before.length,
              end =
                leaf.positions[Number(element.dataset.inlineTo)] - after.length;
            if (
              opening
                ? position >= start && position < end
                : position > start && position <= end
            )
              result.push(opening ? before : after);
          }
          element = element.parentElement;
        }
        return opening ? result.reverse().join("") : result.join("");
      };
      markdown =
        markers(range.startContainer, from, true) +
        markdown +
        markers(range.endContainer, to, false);
      const container = document.createElement("div");
      container.append(range.cloneContents());
      // Blocks outside the window have no DOM: the Markdown source is the only complete copy.
      if (container.querySelector(".md-window-spacer")) return { markdown, plain: markdown, html: "" };
      container
        .querySelectorAll(".md-meta,.md-object-source,.md-ui")
        .forEach((e) => e.remove());
      for (const image of container.querySelectorAll("img")) { image.removeAttribute("srcset"); image.removeAttribute("sizes"); }
      const plainCopy = container.cloneNode(true) as HTMLElement;
      plainCopy.querySelectorAll("td,th").forEach(cell => cell.append("\t"));
      plainCopy.querySelectorAll("p,li,h1,h2,h3,h4,h5,h6,tr,br").forEach(block => block.append("\n"));
      plain = plainCopy.textContent?.replace(/\t\n/g, "\n").trimEnd() || this.model.text.slice(from, to);
      let ancestor =
        range.commonAncestorContainer.nodeType === Node.ELEMENT_NODE
          ? (range.commonAncestorContainer as HTMLElement)
          : range.commonAncestorContainer.parentElement;
      while (ancestor && ancestor !== this.root) {
        if (["STRONG", "EM", "S", "CODE"].includes(ancestor.tagName)) {
          const wrapper = document.createElement(
            ancestor.tagName.toLowerCase(),
          );
          wrapper.append(...container.childNodes);
          container.append(wrapper);
        }
        ancestor = ancestor.parentElement;
      }
      html = container.innerHTML;
    }
    return { markdown, plain, html };
  }
  private copy = (event: ClipboardEvent) => {
    if ((event.target as HTMLElement).closest(".cm-editor") || !event.clipboardData || window.getSelection()?.isCollapsed) return;
    event.preventDefault();
    const copied = this.clipboard();
    event.clipboardData.setData("text/plain", copied.plain);
    event.clipboardData.setData("text/html", copied.html);
    event.clipboardData.setData("text/x-omarkie-markdown", copied.markdown);
  };
  private cut = (event: ClipboardEvent) => {
    if ((event.target as HTMLElement).closest(".cm-editor")) return;
    this.copy(event);
    if (!event.defaultPrevented) return;
    const selection = this.bookmark();
    this.model.selection = selection;
    if (
      this.model.replace(
        Math.min(selection.anchor, selection.head),
        Math.max(selection.anchor, selection.head),
        "",
        "cut",
      )
    )
      this.publish();
  };
  private drop = (event: DragEvent) => {
    const droppedPath = event.dataTransfer?.getData("application/x-omarkie-file");
    if (droppedPath) { event.preventDefault(); const name = droppedPath.split("/").at(-1) || "文档"; this.insert(`[${name.replace(/[[\]]/g, "")}](${encodeURI(droppedPath).replace(/[()]/g, c => "%" + c.charCodeAt(0).toString(16))})`, "drop"); return; }
    const fold = readFoldTransfer(event.dataTransfer);
    if (fold && !this.readOnly) {
      event.preventDefault();
      const selection = this.bookmark();
      this.insert(foldBlock(fold, this.model.text.slice(0, Math.min(selection.anchor, selection.head))), "drop");
      return;
    }
    const images = [...(event.dataTransfer?.files || [])].filter(file => file.type.startsWith("image/"));
    if (images.length) {
      event.preventDefault();
      this.model.selection = this.bookmark();
      this.callbacks.images(images);
    }
  };
  private click = (event: MouseEvent) => {
    const target = event.target as HTMLElement,
      box = target.closest<HTMLInputElement>("input[data-task]");
    if (box) {
      event.preventDefault();
      if (this.readOnly) return;
      const block = this.model.node(box.closest<HTMLElement>("[data-cid]")?.dataset.cid || "");
      if (!block) return;
      const from = block.from + Number(box.dataset.task);
      if (
        this.model.replace(
          from,
          from + 1,
          this.model.text[from].toLowerCase() === "x" ? " " : "x",
          "checkbox",
        )
      )
        this.publish(false);
      return;
    }
    // A click on the property chips opens the YAML under them, caret on the first property.
    const chips = target.closest<HTMLElement>(".md-properties");
    if (chips) {
      const block = this.model.node(chips.closest<HTMLElement>("[data-cid]")?.dataset.cid || "");
      if (!block) return;
      event.preventDefault();
      const at = block.from + block.source.indexOf("\n") + 1;
      this.model.selection = { anchor: at, head: at };
      this.restore();
      this.updateWritingMode();
      return;
    }
    const link = target.closest<HTMLAnchorElement>("a");
    if (link) {
      event.preventDefault();
      const address = link.getAttribute("href") || "";
      if (link.dataset.embedOpen) openEmbed(link, this.documentId);
      else if (link.dataset.headingLine) this.jump(Number(link.dataset.headingLine));
      else if (link.dataset.footnote) {
        const definition = (this.model.environment.footnoteDefinitions as Record<string, { line: number }>)?.[link.dataset.footnote];
        if (definition) this.jump(definition.line);
      } else if (event.metaKey || event.ctrlKey) {
        if (address.startsWith("#")) {
          let id = address.slice(1);
          try { id = decodeURIComponent(id); } catch { /* keep raw fragment */ }
          const heading = (this.model.environment.headings as { id: string; line: number }[])?.find(item => item.id === id);
          if (heading) this.jump(heading.line);
          else if (blockFragment(id)) this.callbacks.link(address);
        } else this.callbacks.link(address);
      }
    }
    const fence = target.closest<HTMLElement>("[data-fence]");
    if (!fence) this.pendingFence = null;
    if (fence && !target.closest(".cm-editor")) this.activateFence(fence);
    const object = target.closest<HTMLElement>('.md-inline[data-mark="math"],.md-inline[data-mark="sub"],.md-inline[data-mark="sup"],.md-inline[data-mark="emoji"],.md-inline[data-mark="image"]');
    if (object && target.closest(".md-view")) { const leaf = this.leaves.get(object.closest<HTMLElement>("[data-leaf]")!.dataset.leaf!)!; const at = leaf.positions[Number(object.dataset.inlineFrom)] + (object.dataset.mark === "image" ? 2 : 1); this.model.selection = { anchor: at, head: at }; this.restore(); }
  };
  private updateEmoji() {
    // The pattern spans at most 31 characters; a short tail avoids scanning the whole document.
    const selection = this.model.selection, match = /(?:^|[\s(]):([a-zA-Z0-9_+-]{1,30})$/.exec(this.model.text.slice(Math.max(0, selection.head - 64), selection.head));
    const node = this.model.nodeAt(selection.head);
    if (!this.emojiEnabled || this.composing || this.fence || selection.anchor !== selection.head || !match || ["fence", "frontmatter", "html_preview", "html_block"].includes(node?.kind || "") || !this.root.contains(window.getSelection()?.anchorNode || null) || this.emojiDismissed === `${selection.head}:${match[1]}`) { this.emojiPopup.hidden = true; return; }
    const names = Object.keys(emojiNames).filter(name => name.startsWith(match[1].toLowerCase())).slice(0, 10);
    if (!names.length) { this.emojiPopup.hidden = true; return; }
    if (names.join() !== this.emojiOptions.join()) this.emojiIndex = 0;
    this.emojiOptions = names; this.emojiFrom = selection.head - match[1].length - 1;
    this.emojiPopup.replaceChildren(...names.map((name, index) => { const button = document.createElement("button"); button.role = "option"; button.setAttribute("aria-selected", String(index === this.emojiIndex)); button.textContent = `${emojiNames[name]}  :${name}:`; button.addEventListener("click", () => this.chooseEmoji(index)); return button; }));
    const range = window.getSelection()?.rangeCount ? window.getSelection()!.getRangeAt(0) : null, rect = range && typeof range.getBoundingClientRect === "function" ? range.getBoundingClientRect() : this.root.getBoundingClientRect();
    this.emojiPopup.style.left = `${Math.min(window.innerWidth - 245, Math.max(12, rect.left))}px`; this.emojiPopup.style.top = `${Math.min(window.innerHeight - 300, rect.bottom + 6)}px`; this.emojiPopup.hidden = false;
  }
  private chooseEmoji(index: number) {
    const name = this.emojiOptions[index]; if (!name) return;
    this.emojiPopup.hidden = true; this.model.closeGroup();
    if (this.model.replace(this.emojiFrom, this.model.selection.head, `:${name}:`, "emoji")) this.publish();
  }
  private keydown = (event: KeyboardEvent) => {
    if (
      this.composing ||
      imeKey(event) ||
      (event.target as HTMLElement).closest(".cm-editor")
    )
      return;
    if (this.readOnly && event.key === "Tab") return;
    if (!this.emojiPopup.hidden && ["ArrowDown", "ArrowUp", "Enter", "Tab", "Escape"].includes(event.key)) {
      event.preventDefault(); event.stopPropagation();
      if (event.key === "Escape") { this.emojiDismissed = `${this.model.selection.head}:${this.model.text.slice(this.emojiFrom + 1, this.model.selection.head)}`; this.emojiPopup.hidden = true; }
      else if (event.key === "Enter" || event.key === "Tab") this.chooseEmoji(this.emojiIndex);
      else { this.emojiIndex = (this.emojiIndex + (event.key === "ArrowDown" ? 1 : -1) + this.emojiOptions.length) % this.emojiOptions.length; this.updateEmoji(); }
      return;
    }
    const letter = event.key.toLowerCase();
    if ((event.metaKey || event.ctrlKey) && !event.altKey && (letter === "z" || (letter === "y" && !event.shiftKey))) {
      if (this.readOnly) return;
      event.preventDefault();
      if (event.shiftKey || letter === "y") this.redo(); else this.undo();
      return;
    }
    if (this.readOnly && event.key !== "Enter" && !event.key.startsWith("Arrow")) return;
    if (event.key === "Enter" && !this.readOnly && (event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey &&
        window.getSelection()?.anchorNode?.parentElement?.closest("td,th")) {
      event.preventDefault();
      this.tableAction("row");
      return;
    }
    const embed = event.key === "Enter" && (event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey ? this.caretEmbed() : null;
    if (embed) {
      event.preventDefault();
      openEmbed(embed, this.documentId);
      return;
    }
    if ((event.key === "ArrowDown" || event.key === "ArrowUp") && !event.shiftKey && !event.altKey && !event.metaKey && !event.ctrlKey && this.embedStep(event.key === "ArrowDown")) {
      event.preventDefault();
      return;
    }
    if (event.key === "Tab") {
      event.preventDefault();
      this.tab(event.shiftKey);
    }
  };
  private tableText(text: string, from: number, element = this.leafElement(window.getSelection()?.anchorNode)) {
    if (!element?.closest("td,th")) return text;
    // A literal pipe in a rendered cell must not become a Markdown column.
    // Preserve existing source escapes supplied by clipboard/plugin commands.
    let slashes = /\\*$/.exec(this.model.text.slice(0, from))?.[0].length || 0, output = "";
    for (const character of text.replace(/\r\n?/g, "\n")) {
      if (character === "\n") { output += "<br>"; slashes = 0; continue; }
      if (character === "|" && slashes % 2 === 0) output += "\\";
      output += character;
      slashes = character === "\\" ? slashes + 1 : 0;
    }
    return output;
  }
  insert(text: string, kind = "command") {
    const selection = this.bookmark();
    this.model.selection = selection;
    text = this.tableText(text, Math.min(selection.anchor, selection.head));
    if (
      this.model.replace(
        Math.min(selection.anchor, selection.head),
        Math.max(selection.anchor, selection.head),
        text,
        kind,
      )
    )
      this.publish();
  }
  enter(soft: boolean) {
    const selection = this.bookmark();
    this.model.selection = selection;
    const from = Math.min(selection.anchor, selection.head),
      to = Math.max(selection.anchor, selection.head);
    const table = window
      .getSelection()
      ?.anchorNode?.parentElement?.closest("td,th");
    if (table) {
      if (soft) this.insert("<br>", "structure");
      else this.tableNext(false, true);
      return;
    }
    const node = this.model.nodeAt(from),
      lineStart = from > 0 ? this.model.text.lastIndexOf("\n", from - 1) + 1 : 0;
    const line = this.model.text.slice(
      lineStart,
      this.model.text.indexOf("\n", lineStart) < 0
        ? undefined
        : this.model.text.indexOf("\n", lineStart),
    );
    const header = line.trimEnd();
    if (!soft && from === to && node?.kind === "paragraph_open" && node.from === lineStart && node.to === from &&
        /^ {0,3}\|/.test(header) && header.endsWith("|") && (/(\\*)\|$/.exec(header)?.[1].length || 0) % 2 === 0) {
      const cells = tableRowCells(line);
      if (cells.length > 0 && cells.length <= 30) {
        const separator = "| " + cells.map(() => "---").join(" | ") + " |",
          body = "| " + cells.map(() => "").join(" | ") + " |",
          text = line + "\n" + separator + "\n" + body,
          at = lineStart + line.length + separator.length + 4;
        if (this.model.replace(lineStart, from, text, "table-create", {anchor:at,head:at})) this.publish();
        return;
      }
    }
    const opening = /^(\s*(?:>\s*)*(?:(?:[-+*]|\d+[.)])\s+)?)(`{3,}(?=[^`\n]*$)|~{3,})[^\n]*$/.exec(line);
    if (!soft && from === to && from === lineStart + line.length && node?.kind !== "frontmatter") {
      if (opening) { const prefix = opening[1].replace(/(?:[-+*]|\d+[.)])\s+$/, marker => " ".repeat(marker.length)), at = from + 1 + prefix.length; if (this.model.replace(from, to, `\n${prefix}\n${prefix}${opening[2]}`, "structure", { anchor: at, head: at })) this.publish(); return; }
      if (line.trim() === "$$") { const at = lineStart + 3; if (this.model.replace(lineStart, to, "$$\n\n$$", "structure", { anchor: at, head: at })) this.publish(); return; }
    }
    const list = /^(\s*(?:>\s*)*)([-+*]|\d+[.)])\s+(\[[ xX]\]\s+)?/.exec(line);
    const literal = node?.kind === "fence" || node?.kind === "frontmatter";
    // A lone newline is a CommonMark soft break (shown as a space), so Shift-Enter writes a hard break.
    let insert =
      soft && !literal && !/^ {0,3}#{1,6}(?:\s|$)/.test(line)
        ? "\\\n"
        : soft || literal
          ? "\n"
          : "\n\n";
    if (!soft && list) {
      if (!line.slice(list[0].length).trim()) {
        if (this.model.replace(lineStart, to, "\n", "structure"))
          this.publish();
        return;
      }
      const marker = /^\d/.test(list[2])
        ? `${parseInt(list[2]) + 1}${list[2].at(-1)}`
        : list[2];
      insert = `\n${list[1]}${marker} ${list[3] ? "[ ] " : ""}`;
    } else if (!soft && /^\s*>/.test(line)) {
      const prefix = /^\s*(?:>\s*)+/.exec(line)![0];
      if (!line.slice(prefix.length).trim()) { if (this.model.replace(lineStart, to, prefix.replace(/>\s*$/, ""), "structure")) this.publish(); return; }
      insert = "\n" + prefix;
    }
    if (!soft && from === to) {
      const formats: { open: string; close: string }[] = [];
      let element = window.getSelection()?.anchorNode?.parentElement;
      while (element && element !== this.root) {
        if (
          element.matches(
            '.md-inline[data-mark="strong"],.md-inline[data-mark="em"],.md-inline[data-mark="s"]',
          )
        ) {
          const leaf = this.leaves.get(
              element.closest<HTMLElement>("[data-leaf]")!.dataset.leaf!,
            )!,
            open = element.firstElementChild?.textContent || "",
            close = element.lastElementChild?.textContent || "";
          const start =
              leaf.positions[Number(element.dataset.inlineFrom)] + open.length,
            end =
              leaf.positions[Number(element.dataset.inlineTo)] - close.length;
          if (from > start && from < end) formats.push({ open, close });
        }
        element = element.parentElement || undefined;
      }
      insert =
        formats.map((f) => f.close).join("") +
        insert +
        formats
          .toReversed()
          .map((f) => f.open)
          .join("");
    }
    if (this.model.replace(from, to, insert, "structure")) this.publish();
  }
  private tab(back: boolean) {
    if (window.getSelection()?.anchorNode?.parentElement?.closest("td,th")) {
      this.tableNext(back);
      return;
    }
    const selection = this.bookmark(), from = Math.min(selection.anchor, selection.head), to = Math.max(selection.anchor, selection.head),
      start = from > 0 ? this.model.text.lastIndexOf("\n", from - 1) + 1 : 0;
    if (back || this.model.text.slice(from, to).includes("\n") || /^[ \t]*(?:>[ \t]*)*(?:[-+*]|\d+[.)])[ \t]/.test(this.model.text.slice(start))) {
      this.model.selection = selection;
      if (applyBlockCommand(this.model, back ? "outdent" : "indent", {}, this.tabSize)) this.publish();
    } else this.insert("\t");
  }
  private tableNext(back: boolean, nextRow = false) {
    const cell = window
        .getSelection()
        ?.anchorNode?.parentElement?.closest("td,th"),
      table = cell?.closest("table");
    if (!cell || !table) return;
    const cells = [...table.querySelectorAll("td,th")],
      index = cells.indexOf(cell),
      width = table.rows[0]?.cells.length || 1;
    const next = index + (back ? -1 : nextRow ? width : 1);
    if (next >= cells.length) {
      this.tableAction("row");
      const updated = this.root.querySelector(
        `table[data-cid="${table.dataset.cid}"]`,
      );
      const target =
        updated?.querySelectorAll("td,th")[
          Math.min(next, cells.length + width - 1)
        ];
      if (target) this.selectCell(target);
      return;
    }
    if (next >= 0) this.selectCell(cells[next]);
  }
  private selectCell(cell: Element) {
    const leaf = cell.querySelector<HTMLElement>("[data-leaf]");
    const info = leaf && this.leaves.get(leaf.dataset.leaf!);
    if (info) {
      this.model.selection = {
        anchor: info.positions[0],
        head: info.positions[0],
      };
      this.restore();
    }
  }
  tableAction(action: string) {
    const selection = this.bookmark();
    const node = this.model.nodeAt(selection.head);
    if (!node || node.kind !== "table_open") return;
    const lines = node.source.split("\n"),
      rows = lines.map((line) => tableRowCells(line).map((cell) => cell.raw));
    const currentCell = window
      .getSelection()
      ?.anchorNode?.parentElement?.closest<HTMLTableCellElement>("td,th");
    let local = selection.head - node.from, sourceRow = 0;
    while (sourceRow < lines.length - 1 && local > lines[sourceRow].length) { local -= lines[sourceRow].length + 1; sourceRow++; }
    if (sourceRow === 1) sourceRow = 0;
    const column = currentCell && this.root.querySelector(`[data-cid="${node.id}"]`)?.contains(currentCell) ? currentCell.cellIndex : Math.max(0, tableRowCells(lines[sourceRow]).findIndex(cell => local >= cell.start && local <= cell.end));
    let targetRow = sourceRow, targetColumn = column;
    const oldCell = tableRowCells(lines[sourceRow])[column];
    const oldStart =
      node.from +
      lines.slice(0, sourceRow).reduce((n, line) => n + line.length + 1, 0) +
      (oldCell?.start || 0);
    if (action === "deleteTable" || (action === "removeColumn" && rows[0].length === 1)) {
      this.model.selection = selection;
      if (this.model.replace(node.from, node.to, "", "table", { anchor: node.from, head: node.from })) this.publish();
      return;
    }
    if (action === "row" || action === "rowBefore") {
      const at = Math.max(2, sourceRow + (action === "row" ? 1 : 0));
      rows.splice(
        at,
        0,
        rows[0].map(() => ""),
      );
      targetRow = at;
    }
    else if (action === "removeRow" && sourceRow > 1 && rows.length > 2)
      rows.splice(sourceRow, 1);
    else if (action === "column" || action === "columnBefore") {
      const at = column + (action === "column" ? 1 : 0);
      rows.forEach((cells, i) =>
        cells.splice(at, 0, i === 1 ? "---" : ""),
      );
      targetColumn = at;
    }
    else if (action === "removeColumn" && rows[0].length > 1)
      rows.forEach((cells) => cells.splice(column, 1));
    else if (["left", "center", "right"].includes(action))
      rows[1][column] = ({ left: /^\s*:-+\s*$/, right: /^\s*-+:\s*$/, center: /^\s*:-+:\s*$/ } as Record<string, RegExp>)[action].test(rows[1][column] || "") ? "---" :
        action === "left" ? ":---" : action === "right" ? "---:" : ":---:";
    else if (["moveRowUp", "moveRowDown"].includes(action)) {
      if (sourceRow >= 2) this.tableMove("row", sourceRow - 1, sourceRow - 1 + (action === "moveRowUp" ? -1 : 1), node.id);
      return;
    } else if (["moveColumnLeft", "moveColumnRight"].includes(action)) {
      this.tableMove("column", column, column + (action === "moveColumnLeft" ? -1 : 1), node.id);
      return;
    } else if (action === "size") { this.restore(selection); this.tableHandles.openPicker(); return; }
    else if (action === "format") { /* Normalize the table in the same transaction. */ }
    else return;
    const output = rows.map((cells) => `| ${cells.join(" | ")} |`);
    targetRow = Math.min(targetRow, rows.length - 1);
    targetColumn = Math.min(targetColumn, rows[0].length - 1);
    const cell = tableRowCells(output[targetRow])[targetColumn];
    const start =
      node.from +
      output.slice(0, targetRow).reduce((n, line) => n + line.length + 1, 0) +
      cell.start;
    const nextSelection = {
      anchor:
        start +
        Math.max(0, Math.min(cell.raw.length, selection.anchor - oldStart)),
      head:
        start +
        Math.max(0, Math.min(cell.raw.length, selection.head - oldStart)),
    };
    this.model.selection = selection;
    if (
      this.model.replace(
        node.from,
        node.to,
        output.join("\n"),
        "table",
        nextSelection,
      )
    )
      this.publish();
  }
  // Handles address rendered rows (0 = header); the source has the separator line after the header.
  private tableSource(cid: string) {
    const node = this.model.node(cid);
    if (!node || node.kind !== "table_open") return null;
    const lines = node.source.split("\n"), rows = lines.map(line => tableRowCells(line).map(cell => cell.raw));
    const selection = this.bookmark(), caret = (position: number) => {
      if (position < node.from || position > node.to) return null;
      let local = position - node.from, row = 0;
      while (row < lines.length - 1 && local > lines[row].length) { local -= lines[row].length + 1; row++; }
      const cells = tableRowCells(lines[row]), found = cells.findIndex(cell => local <= cell.end), column = found < 0 ? cells.length - 1 : found;
      return column < 0 ? null : { row, column, offset: Math.max(0, Math.min(cells[column].raw.length, local - cells[column].start)) };
    };
    return { node, lines, rows, width: rows[0].length, selection, anchor: caret(selection.anchor), head: caret(selection.head) };
  }
  // One closed undo group per committed handle, picker or menu transaction; the caret follows its cell.
  private tableCommit(table: NonNullable<ReturnType<RichEditor["tableSource"]>>, output: string[], place: (row: number, column: number) => [number, number]) {
    const { node, selection } = table, at = (point: typeof table.head) => {
      if (!point) return null;
      const [row, column] = place(point.row, point.column), line = Math.max(0, Math.min(output.length - 1, row));
      const cells = tableRowCells(output[line]), index = Math.max(0, Math.min(cells.length - 1, column)), cell = cells[index];
      if (!cell) return null;
      const kept = line === row && index === column;
      return node.from + output.slice(0, line).reduce((n, text) => n + text.length + 1, 0) + cell.start + (kept ? Math.min(cell.raw.length, point.offset) : 0);
    };
    const head = at(table.head) ?? node.from, anchor = at(table.anchor) ?? head;
    this.model.selection = selection;
    this.model.closeGroup();
    const changed = this.model.replace(node.from, node.to, output.join("\n"), "table", { anchor, head });
    if (changed) this.publish();
    return changed;
  }
  tableMove(axis: "row" | "column", from: number, to: number, cid: string) {
    const table = this.tableSource(cid);
    if (!table || from === to) return false;
    const { lines, rows, width } = table;
    if (axis === "row") {
      if (Math.min(from, to) < 1 || Math.max(from, to) > lines.length - 2) return false;
      // Rows keep their exact source lines; only their order changes.
      const order = lines.map((_, index) => index), [moved] = order.splice(from + 1, 1);
      order.splice(to + 1, 0, moved);
      return this.tableCommit(table, order.map(index => lines[index]), (row, column) => [order.indexOf(row), column]);
    }
    if (Math.min(from, to) < 0 || Math.max(from, to) >= width) return false;
    const order = [...Array(width).keys()], [moved] = order.splice(from, 1);
    order.splice(to, 0, moved);
    const output = rows.map((cells, index) => {
      const padded = [...cells, ...Array<string>(Math.max(0, width - cells.length)).fill(index === 1 ? "---" : "")];
      return `| ${[...order.map(column => padded[column]), ...padded.slice(width)].join(" | ")} |`;
    });
    return this.tableCommit(table, output, (row, column) => [row, column < width ? order.indexOf(column) : column]);
  }
  // Size counts rendered rows: the header plus body rows.
  tableFilledOutside(rows: number, columns: number, cid: string) {
    const table = this.tableSource(cid);
    if (!table) return 0;
    return table.rows.reduce((count, cells, index) => index === 1 ? count : count + cells.filter((cell, column) => cell && (index > rows || column >= columns)).length, 0);
  }
  tableResize(rows: number, columns: number, cid: string) {
    const table = this.tableSource(cid);
    if (!table || rows < 2 || columns < 1) return false;
    const { lines, width } = table, blank = (index: number) => index === 1 ? "---" : "";
    // Same width: existing lines stay byte-for-byte; only body rows are added or dropped.
    const output = columns === width
      ? [...lines.slice(0, rows + 1), ...Array.from({ length: Math.max(0, rows + 1 - lines.length) }, () => `| ${Array<string>(width).fill("").join(" | ")} |`)]
      : Array.from({ length: rows + 1 }, (_, index) => `| ${Array.from({ length: columns }, (_, column) => table.rows[index]?.[column] ?? blank(index)).join(" | ")} |`);
    return this.tableCommit(table, output, (row, column) => [row, column]);
  }
  private unwrap(spans: { from: number; to: number; open: number; close: number }[], escapes: number[][] = []) {
    const cuts = spans.flatMap(span => [[span.from, span.from + span.open], [span.to - span.close, span.to]]).concat(escapes)
      .sort((a, b) => a[0] - b[0]).filter((cut, index, all) => !index || cut[0] >= all[index - 1][1]);
    let text = this.model.text;
    for (const [start, end] of cuts.toReversed()) text = text.slice(0, start) + text.slice(end);
    const map = (position: number) => position - cuts.reduce((sum, [start, end]) => sum + Math.max(0, Math.min(position, end) - start), 0);
    const selection = this.model.selection;
    this.releaseFence();
    this.model.closeGroup();
    if (this.model.replace(0, this.model.text.length, text, "format", { anchor: map(selection.anchor), head: map(selection.head) })) this.publish();
  }
  // Comments are found in the source: one that fills its own block has no inline element to read.
  private uncomment() {
    const selection = this.bookmark();
    const from = Math.min(selection.anchor, selection.head), to = Math.max(selection.anchor, selection.head);
    const spans = this.model.nodes.filter(node => node.from <= to && node.to >= from && !["fence", "math_block", "frontmatter"].includes(node.kind))
      .flatMap(node => [...node.source.matchAll(/(<!-- ?)[\s\S]*?( ?-->)/g)].map(match => ({ from: node.from + match.index, to: node.from + match.index + match[0].length, open: match[1].length, close: match[2].length })))
      .filter(span => from === to ? span.from < from && from < span.to : span.from < to && span.to > from);
    if (!spans.length) return false;
    this.model.selection = selection;
    this.unwrap(spans);
    return true;
  }
  // Superscript and subscript with spaces do not render, so their markers are read from the source.
  private scripts(marker: "^" | "~", from: number, to: number) {
    const text = this.model.text, escaped = "\\" + marker;
    const start = from > 0 ? text.lastIndexOf("\n", from - 1) + 1 : 0, next = text.indexOf("\n", to), line = text.slice(start, next < 0 ? text.length : next);
    const rendered = new RegExp(`(?<![\\\\${escaped}])${escaped}(?:\\\\.|[^${escaped}\\\\\\s])+${escaped}(?!${escaped})`, "g");
    const found = [...line.matchAll(rendered)].map(match => ({ from: start + match.index, to: start + match.index + match[0].length, open: 1, close: 1 }))
      .filter(span => from === to ? span.from < from && from < span.to : span.from < to && span.to > from);
    if (found.length || from === to) return found;
    const single = (at: number) => text[at] === marker && text[at - 1] !== marker && text[at + 1] !== marker && text[at - 1] !== "\\";
    const open = single(from - 1) ? from - 1 : single(from) ? from : -1, end = single(to) ? to + 1 : single(to - 1) ? to : -1;
    return open >= 0 && end > open + 1 && !text.slice(open + 1, end - 1).includes(marker) ? [{ from: open, to: end, open: 1, close: 1 }] : [];
  }
  // The backslashes written before spaces and markers go away with the script they belong to.
  private unscript(spans: { from: number; to: number; open: number; close: number }[]) {
    this.unwrap(spans, spans.flatMap(span => [...this.model.text.slice(span.from, span.to).matchAll(/\\([\\ ^~])/g)]
      .filter(match => match[1] !== "\\").map(match => [span.from + match.index, span.from + match.index + 1])));
  }
  // Superscript and subscript cannot hold other markup, so each stretch of plain text inside bold, links and lines is marked on its own.
  private textRuns(leaf: Leaf, from: number, to: number) {
    const element = this.root.querySelector(`[data-leaf="${leaf.id}"]`), source = this.model.text, runs: { from: number; to: number }[] = [];
    for (const node of element ? this.textNodes(element) : []) {
      if (node.parentElement?.closest('.md-meta,.md-object-source,.md-inline[data-mark="code"]')) continue;
      for (let index = 0; index < node.data.length; index++) {
        let start = this.point(node, index);
        const end = this.point(node, index + 1);
        if (start < from || end > to || /[^\S ]/.test(node.data[index])) continue;
        if (start > from && source[start - 1] === "\\" && /[!-/:-@[-`{-~]/.test(source[start])) start--;
        const last = runs.at(-1);
        if (last && last.to === start) last.to = end; else runs.push({ from: start, to: end });
      }
    }
    return runs.flatMap(run => {
      while (run.from < run.to && source[run.from] === " ") run.from++;
      while (run.to > run.from && source[run.to - 1] === " ") run.to--;
      return run.from < run.to ? [run] : [];
    });
  }
  // Spaces and the marker itself are escaped (Pandoc and our parser read them back). If the page would then read differently, nothing changes.
  private script(marker: "^" | "~", runs: { from: number; to: number }[]) {
    if (!runs.length) return;
    const source = this.model.text, escape = new RegExp(`(\\\\.)|([ \\${marker}])`, "g");
    let text = source, anchor = 0, head = 0, grown = 0;
    for (const [index, run] of runs.entries()) {
      const body = source.slice(run.from, run.to).replace(escape, (_, pair: string | undefined, bare: string) => pair ?? "\\" + bare);
      const at = run.from + grown;
      text = text.slice(0, at) + marker + body + marker + text.slice(run.to + grown);
      if (!index) anchor = at + 1;
      head = at + 1 + body.length;
      grown += body.length + 2 - (run.to - run.from);
    }
    const start = source.lastIndexOf("\n", runs[0].from) + 1, next = source.indexOf("\n", runs.at(-1)!.to), end = next < 0 ? source.length : next;
    const page = (markdown: string) => new DOMParser().parseFromString(renderMarkdown(markdown), "text/html").body.textContent;
    if (page(source.slice(start, end)) !== page(text.slice(start, end + grown))) return;
    if (this.model.replace(0, source.length, text, "format", { anchor, head })) this.publish();
  }
  wrap(before: string, after = "") {
    if (before === "<!-- " && this.uncomment()) return;
    if (this.fence?.view.hasFocus) return;
    this.model.selection = this.bookmark();
    const from = Math.min(this.model.selection.anchor, this.model.selection.head),
      to = Math.max(this.model.selection.anchor, this.model.selection.head);
    if (from !== to) this.ensureRendered({ from, to });
    const selectedLeaves = [...this.leaves.values()].filter(leaf => !leaf.kind && leaf.positions[0] < to && leaf.positions.at(-1)! > from);
    const marker = before === "^" || before === "~" ? before : null;
    if (from !== to && selectedLeaves.length > 1) {
      const edits = selectedLeaves.map(leaf => ({ from: Math.max(from, leaf.positions[0]), to: Math.min(to, leaf.positions.at(-1)!) })).filter(edit => edit.from < edit.to).sort((a,b) => a.from - b.from);
      if (marker) {
        const spans = edits.map(edit => this.scripts(marker, edit.from, edit.to));
        if (spans.every(found => found.length)) return this.unscript(spans.flat());
        return this.script(marker, selectedLeaves.flatMap(leaf => this.textRuns(leaf, from, to)).sort((a, b) => a.from - b.from)
          .filter(run => !spans.flat().some(span => span.from < run.to && span.to > run.from)));
      }
      let text = this.model.text;
      for (const edit of edits.toReversed()) text = text.slice(0, edit.from) + before + text.slice(edit.from, edit.to) + after + text.slice(edit.to);
      const mapped = (position: number) => {
        let delta = 0;
        for (const edit of edits) {
          if (position < edit.from) break;
          if (position <= edit.to) return position + delta + before.length;
          delta += before.length + after.length;
        }
        return position + delta;
      };
      const selection = this.model.selection;
      if (this.model.replace(0, this.model.text.length, text, "format", { anchor: mapped(selection.anchor), head: mapped(selection.head) })) this.publish();
      return;
    }
    if (marker) {
      const spans = this.scripts(marker, from, to);
      if (spans.length) return this.unscript(spans);
      // One plain word keeps the straight path below.
      if (from !== to && selectedLeaves.length === 1) {
        const runs = this.textRuns(selectedLeaves[0], from, to);
        if (runs.length !== 1 || runs[0].from !== from || runs[0].to !== to || /[\s^~]/.test(this.model.text.slice(from, to))) return this.script(marker, runs);
      }
    }
    const mark = ({ "**": "strong", "*": "em", "~~": "s", "==": "mark", "`": "code", "<u>": "u", "~": "sub", "^": "sup" } as Record<string, string>)[before] || "";
    const inline = window
      .getSelection()
      ?.anchorNode?.parentElement?.closest<HTMLElement>(
        mark ? `.md-inline[data-mark="${mark}"]` : ".md-inline",
      );
    if (
      inline &&
      mark && inline.dataset.mark === mark
    ) {
      const leafElement = inline.closest<HTMLElement>("[data-leaf]")!,
        leaf = this.leaves.get(leafElement.dataset.leaf!)!;
      const start = leaf.positions[Number(inline.dataset.inlineFrom)],
        end = leaf.positions[Number(inline.dataset.inlineTo)];
      const open = inline.firstElementChild?.classList.contains("md-meta") ? inline.firstElementChild.textContent || before : before;
      const close = inline.lastElementChild?.classList.contains("md-meta") ? inline.lastElementChild.textContent || after : after;
      this.model.replace(
        start,
        end,
        this.model.text.slice(start + open.length, end - close.length),
        "format",
        {
          anchor: Math.max(start, from - open.length),
          head: Math.max(start, to - open.length),
        },
      );
      this.publish();
      return;
    }
    if (from === to) {
      if (this.pendingFormat.has(before)) this.pendingFormat.delete(before); else this.pendingFormat.set(before, after);
      this.restore(); return;
    }
    const text = this.model.text.slice(from, to);
    if (before === "`" && text.includes("`")) {
      const size = Math.max(...[...text.matchAll(/`+/g)].map(match => match[0].length)) + 1;
      before = after = "`".repeat(size);
    }
    if (
      this.model.replace(from, to, before + text + after, "format", {
        anchor: from + before.length,
        head: to + before.length,
      })
    )
      this.publish();
  }
  private selectionCommand(action: string) {
    if (this.fence?.view.hasFocus) { codeSelectionCommand(this.fence.view,action); this.model.selection = this.bookmark(); this.reportCursor(); return; }
    const selection = this.bookmark();
    if (action === "jump-selection") {
      this.restore(selection);
      const range = window.getSelection()?.rangeCount ? window.getSelection()!.getRangeAt(0) : null;
      const element = range?.endContainer.nodeType === Node.ELEMENT_NODE ? range.endContainer as Element : range?.endContainer.parentElement;
      element?.scrollIntoView({block:"center"}); return;
    }
    const head = selection.head, start = Math.min(selection.anchor,head), end = Math.max(selection.anchor,head);
    const leaf = [...this.leaves.values()].find(item => !item.kind && item.positions[0] <= head && item.positions.at(-1)! >= head);
    if (!leaf) return;
    const element = this.root.querySelector<HTMLElement>(`[data-leaf="${leaf.id}"]`);
    if (!element) return;
    let from = leaf.positions[0], to = leaf.positions.at(-1)!;
    const cell = element.closest("td,th");
    if (action === "select-line" && cell) {
      const row = cell.closest("tr")!;
      const leaves = [...row.querySelectorAll<HTMLElement>("[data-leaf]")].map(element=>this.leaves.get(element.dataset.leaf!)!).filter(Boolean);
      from = leaves[0].positions[0]; to = leaves.at(-1)!.positions.at(-1)!;
    } else if (action === "select-scope" && !cell) {
      const scopes = [...element.querySelectorAll<HTMLElement>(".md-inline")].map(inline => {
        const open = inline.firstElementChild?.classList.contains("md-meta") ? inline.firstElementChild.textContent!.length : 0;
        const close = inline.lastElementChild?.classList.contains("md-meta") ? inline.lastElementChild.textContent!.length : 0;
        return {from:leaf.positions[Number(inline.dataset.inlineFrom)+open],to:leaf.positions[Number(inline.dataset.inlineTo)-close]};
      }).filter(scope=>scope.from <= start && scope.to >= end && (scope.from < start || scope.to > end)).sort((a,b)=>(a.to-a.from)-(b.to-b.from));
      if (scopes.length) ({from,to} = scopes[0]);
    } else if (action === "select-word" || action === "delete-word") {
      if (action === "delete-word" && start !== end) { from = start; to = end; }
      else {
        // Segment rendered text and map the result back to source positions;
        // hidden Markdown delimiters must never become part of a word deletion.
        const texts = this.textNodes(element).filter(text=>!text.parentElement?.closest(".md-meta,.md-object-source"));
        const text = texts.find(text=>this.point(text,0) <= head && this.point(text,text.length) >= head);
        if (!text) return;
        const offsets = Array.from({length:text.length+1},(_,i)=>this.point(text,i));
        const caret = Math.max(0,offsets.findLastIndex(position=>position<=head));
        const range = wordRange(text.data,caret);
        from = offsets[range.from]; to = offsets[range.to];
      }
    }
    this.model.closeGroup();
    if (action === "delete-word") {
      // Remove an emptied enclosing mark as part of the same transaction.
      // Leaving **** behind can turn an ordinary paragraph into a thematic break.
      for (const inline of [...element.querySelectorAll<HTMLElement>(".md-inline")].reverse()) {
        const open = inline.firstElementChild, close = inline.lastElementChild;
        if (!open?.classList.contains("md-meta") || !close?.classList.contains("md-meta")) continue;
        const first = Number(inline.dataset.inlineFrom), last = Number(inline.dataset.inlineTo);
        if (leaf.positions[first+open.textContent!.length] === from && leaf.positions[last-close.textContent!.length] === to) {
          from = leaf.positions[first]; to = leaf.positions[last];
        }
      }
      if (!this.readOnly && this.model.replace(from,to,"","delete-word",{anchor:from,head:from})) this.publish();
    } else { this.model.selection = {anchor:from,head:to}; this.restore(); this.reportCursor(); }
  }
  command(action: string, args: BlockArguments = {}) {
    if (this.composing) return;
    if (selectionActions.has(action)) { this.selectionCommand(action); return; }
    if (this.readOnly) return;
    this.model.selection = this.bookmark();
    this.pendingFormat.clear();
    if (action.startsWith("table-")) { this.tableAction(action.slice(6)); return; }
    if (applyBlockCommand(this.model, action, args, this.tabSize)) this.publish();
  }
  clearFormat() {
    if (this.composing || this.fence?.view.hasFocus) return;
    const selection = this.bookmark();
    let from = Math.min(selection.anchor, selection.head), to = Math.max(selection.anchor, selection.head);
    if (from === to) { const leaf = [...this.leaves.values()].find(item => !item.kind && item.positions[0] <= from && item.positions.at(-1)! >= from); if (!leaf) return; from = leaf.positions[0]; to = leaf.positions.at(-1)!; }
    else this.ensureRendered({ from, to });
    const formats: InlineFormat[] = [];
    for (const leaf of this.leaves.values()) {
      if (leaf.kind || leaf.positions[0] > to || leaf.positions.at(-1)! < from) continue;
      const element = this.root.querySelector(`[data-leaf="${leaf.id}"]`);
      for (const inline of element?.querySelectorAll<HTMLElement>(".md-inline") || []) {
        const first = inline.firstElementChild, last = inline.lastElementChild;
        let open = first?.classList.contains("md-meta") ? first.textContent || "" : "", close = last?.classList.contains("md-meta") ? last.textContent || "" : "";
        if (["sub", "sup"].includes(inline.dataset.mark || "")) open = close = inline.dataset.mark === "sub" ? "~" : "^";
        if (!open || !close) continue;
        if (["sub", "sup"].includes(inline.dataset.mark || "")) {
          const start = leaf.positions[Number(inline.dataset.inlineFrom)];
          // Their escaped spaces lose the backslash with the markers.
          for (const match of this.model.text.slice(start, leaf.positions[Number(inline.dataset.inlineTo)]).matchAll(/\\ /g))
            formats.push({ from: start + match.index, to: start + match.index + 2, open: "\\", close: "" });
        }
        formats.push({ from: leaf.positions[Number(inline.dataset.inlineFrom)], to: leaf.positions[Number(inline.dataset.inlineTo)], open, close });
      }
    }
    const next = clearInlineFormats(this.model.text, from, to, formats);
    this.model.closeGroup();
    if (this.model.replace(0, this.model.text.length, next.text, "clear-format", { anchor: next.from, head: next.to })) this.publish();
  }
  pasteTable(grid: string[][], cell: HTMLTableCellElement) {
    if (!grid.length || grid.length > 100 || grid.some(row => row.length > 30)) return false;
    const element = cell.closest<HTMLElement>("[data-cid]"), node = this.model.node(element?.dataset.cid || "");
    if (!node || node.kind !== "table_open") return false;
    const lines = node.source.split("\n"), rows = lines.map(line => tableRowCells(line).map(cell => cell.raw));
    let row = (cell.parentElement as HTMLTableRowElement).rowIndex; if (row > 0) row++;
    const column = cell.cellIndex, width = Math.max(rows[0].length, column + Math.max(...grid.map(row => row.length)));
    if (width > 30 || row + grid.length > 102) return false;
    while (rows.length < row + grid.length + (row === 0 ? 1 : 0)) rows.push(Array(width).fill(""));
    for (const [i, cells] of rows.entries()) while (cells.length < width) cells.push(i === 1 ? "---" : "");
    for (let i = 0; i < grid.length; i++) { const at = row + i + (row === 0 && i > 0 ? 1 : 0); if (!rows[at]) rows[at] = Array(width).fill(""); for (let j = 0; j < grid[i].length; j++) rows[at][column + j] = grid[i][j].replace(/(?<!\\)\|/g, "\\|").replace(/\r?\n/g, "<br>"); }
    const output = rows.map(cells => `| ${cells.join(" | ")} |`).join("\n");
    this.model.closeGroup();
    if (this.model.replace(node.from, node.to, output, "table-paste")) this.publish();
    return true;
  }
  codeBlock() {
    const selection = this.bookmark(); this.model.selection = selection;
    // A second press takes a bare fence away again; one that names a language stays.
    const current = this.model.nodeAt(selection.head), bare = current?.kind === "fence" && /^(`{3,}|~{3,})[ \t]*\n(?:([\s\S]*?)\n)??\1[`~]*[ \t]*$/.exec(current.source);
    if (current?.kind === "fence" && !bare) return;
    if (current && bare) {
      const raw = bare[2] || "", at = current.from + Math.max(0, Math.min(raw.length, selection.head - current.from - bare[0].indexOf("\n") - 1));
      this.releaseFence();
      this.model.closeGroup();
      if (this.model.replace(current.from, current.to, raw, "block-format", { anchor: at, head: at })) this.publish();
      return;
    }
    if (this.fence?.view.hasFocus) return;
    let from = Math.min(selection.anchor, selection.head), to = Math.max(selection.anchor, selection.head);
    const node = this.model.nodeAt(from);
    if (from === to && node && ["paragraph_open", "empty"].includes(node.kind)) { from = node.from; to = node.to; }
    // Fence markers need their own lines; a selection inside a line is split off from the text around it.
    const text = this.model.text, lead = from > 0 && text[from - 1] !== "\n" ? "\n" : "", trail = to < text.length && text[to] !== "\n" ? "\n" : "";
    const raw = text.slice(from, to), width = Math.max(3, ...[...raw.matchAll(/`+/g)].map(match => match[0].length + 1)), marker = "`".repeat(width), at = from + lead.length + width + 1 + Math.max(0, Math.min(raw.length, selection.head - from));
    if (this.model.replace(from, to, `${lead}${marker}\n${raw}\n${marker}${trail}`, "block-format", { anchor: at, head: at })) this.publish();
  }
  undo() {
    this.releaseFence();
    if (this.model.undo()) this.publish();
  }
  redo() {
    this.releaseFence();
    if (this.model.redo()) this.publish();
  }
  select(selection: SelectionBookmark, focus = true) {
    this.releaseFence();
    this.model.selection = selection;
    this.model.closeGroup();
    this.model.refreshCaret();
    this.pins = [];
    this.render(false);
    const node = this.model.nodeAt(selection.head),
      element = this.root.querySelector<HTMLElement>(
        `[data-cid="${node?.id}"]`,
      );
    if (focus && element?.hasAttribute("data-fence")) {
      this.activateFence(element);
      const fence = this.fence;
      if (fence) {
        const start = fence.leaf.positions[0],
          length = fence.view.state.doc.length;
        fence.view.dispatch({
          selection: {
            anchor: Math.max(0, Math.min(length, selection.anchor - start)),
            head: Math.max(0, Math.min(length, selection.head - start)),
          },
        });
      }
    } else this.restore(selection, focus);
    element?.scrollIntoView({ block: "nearest" });
    this.reportCursor();
  }
  jump(line: number) {
    this.releaseFence();
    const from = this.model.lineStart(line);
    this.model.selection = {
      anchor: Math.min(from, this.model.text.length),
      head: Math.min(from, this.model.text.length),
    };
    this.restore();
    const node = this.model.nodeAt(from);
    this.root
      .querySelector(`[data-cid="${node?.id}"]`)
      ?.scrollIntoView({ block: "start" });
  }
  releaseFence() {
    this.pendingFence = null;
    if (!this.fence) return;
    const id = this.fence.id;
    this.fence.view.destroy();
    this.fence = null;
    this.html.delete(id);
    this.render(false);
  }
  private activateFence(element: HTMLElement) {
    if (!codeMirror) { this.pendingFence = element; void loadCodeMirror().then(() => { if (this.pendingFence === element && element.isConnected && this.root.contains(element)) this.activateFence(element); }).catch(() => {}); return; }
    this.pendingFence = null;
    this.fenceBehavior ??= new codeMirror.Compartment();
    if (this.fence && this.fence.leaf.id === element.dataset.fence) return;
    const key = element.dataset.fence!;
    this.releaseFence();
    element =
      this.root.querySelector<HTMLElement>(`[data-fence="${key}"]`) || element;
    const leaf = this.leaves.get(element.dataset.fence!)!,
      body = element.querySelector<HTMLElement>(".fence-body")!;
    if (!leaf || !body) return;
    body.replaceChildren();
    element.classList.add("fence-editing");
    const view = new codeMirror!.EditorView({
      parent: body,
      state: codeMirror!.EditorState.create({
        doc: leaf.raw,
        selection: {
          anchor: Math.max(0, leaf.positions.findLastIndex(position => position <= this.model.selection.anchor)),
          head: Math.max(0, leaf.positions.findLastIndex(position => position <= this.model.selection.head)),
        },
        extensions: [
          this.fenceBehavior!.of(this.fenceOptions()),
          codeMirror!.fenceLanguage(
            element.classList.contains("md-math")
              ? "math"
              : element.querySelector(".fence-language")?.textContent || "",
          ),
          codeMirror!.drawSelection(),
          codeMirror!.EditorView.lineWrapping,
          codeMirror!.keymap.of([
            {
              key: "Mod-z",
              run: () => {
                this.undo();
                return true;
              },
            },
            {
              key: "Mod-Shift-z",
              run: () => {
                this.redo();
                return true;
              },
            },
            {
              key: "Mod-y",
              run: () => {
                this.redo();
                return true;
              },
            },
            {
              key: "Tab",
              run: (cm) => {
                if (!cm.state.selection.main.empty) return codeMirror!.indentMore(cm);
                cm.dispatch(cm.state.replaceSelection(" ".repeat(this.tabSize)));
                return true;
              },
            },
            { key: "Shift-Tab", run: codeMirror!.indentLess },
            ...codeMirror!.defaultKeymap,
          ]),
          codeMirror!.EditorView.updateListener.of((update) => {
            if (!update.docChanged) return;
            const current = this.model.node(leaf.nodeId);
            if (!current) return;
            const range = fenceRange(current),
              body =
                leaf.fenceLine !== undefined
                  ? codeBody(current, leaf.fenceLine)
                  : undefined,
              start = current.from + (body?.from ?? range.start),
              end = current.from + (body?.to ?? range.end);
            let text = update.state.doc.toString();
            if (
              (body ? body.closed : range.closingOnNewLine) &&
              text &&
              !text.endsWith("\n")
            )
              text += "\n";
            const oldPoint = (position: number) =>
              body
                ? codePosition(start, body.raw, body.prefix, position)
                : start + position;
            const newPoint = (position: number) =>
              body
                ? codePosition(start, text, body.prefix, position)
                : start + position;
            this.model.selection = {
              anchor: oldPoint(update.startState.selection.main.anchor),
              head: oldPoint(update.startState.selection.main.head),
            };
            this.model.replace(
              start,
              end,
              body ? encodeCodeBody(text, body.prefix) : text,
              this.composing || update.transactions.some(transaction => transaction.isUserEvent("input.type.compose")) ? "composition" : "typing",
              {
                anchor: newPoint(update.state.selection.main.anchor),
                head: newPoint(update.state.selection.main.head),
              },
            );
            this.callbacks.change();
            this.reportCursor();
          }),
        ],
      }),
    });
    this.fence = { id: leaf.nodeId, leaf, view };
    view.focus();
    view.dom.addEventListener("focusout", (event) => {
      if (
        !view.dom.contains((event as FocusEvent).relatedTarget as Node | null)
      )
        queueMicrotask(() => {
          if (this.fence?.view === view && !view.hasFocus) this.releaseFence();
        });
    });
  }
}
interface BlockCache { source: string; kind: string; line: number; lineSensitive: boolean; version: number; html: string; leaves: Leaf[]; base: number }
// Heading anchors are looked up by line; nothing else in a block's markup depends on its line.
const lineSensitive = (source: string) => /#|^ {0,3}[=-]+[ \t]*$/m.test(source);
// Segment only a short window before the caret; a grapheme cluster never spans 64 code units here.
function previousGrapheme(text: string, position: number) {
  const start = Math.max(0, position - 64);
  const segments = [
    ...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(
      text.slice(start, position),
    ),
  ];
  return start + (segments.at(-1)?.index || 0);
}
function nextGrapheme(text: string, position: number) {
  const segment = new Intl.Segmenter(undefined, { granularity: "grapheme" })
    .segment(text.slice(position))[Symbol.iterator]()
    .next().value;
  return position + (segment?.segment.length || 0);
}
