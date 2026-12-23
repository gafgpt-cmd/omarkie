import { RenderedHtml } from "../RenderedHtml";
import { createContext, memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from "react";
import { Background, BackgroundVariant, ConnectionMode, Handle, Position, ReactFlow, ReactFlowProvider, useReactFlow, type Edge, type Node, type NodeChangeset, type NodeProps } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { ArrowLeftRight, Columns2, LayoutDashboard, Link2, Map as MapIcon, Sparkles, X } from "lucide-react";
import { renderDiagrams } from "../../editor/diagrams";
import { renderMarkdown } from "../../editor/markdown";
import { renderMath } from "../../editor/math";
import { highlightHex } from "../../../shared/highlight-colours.mjs";
import { t } from "../../i18n";
import { foldDragType } from "../fold/drag";
import { HelpButton } from "../HelpButton";
import {
  explodeLayers, explodeSizes, frameFocus, initHistory, inkLinkOpacity, inkShape, layerOf, layoutExplode, minZoom, nextSideMode, otherLinkEnd, peekTarget, pushHistory, reconcileExplode, stepFocus, stepHistory, tetherLive, zoomFocus,
  type ArtefactInput, type ArtefactKind, type CameraHistory, type ExplodeLayer, type ExplodeLayout, type Focus, type InkLinkInput, type PartInput, type PeekState, type PlacedArtefact, type PlacedPart, type Section, type Side, type SideMode, type Size, type View, type Viewport,
} from "./explode-model";
import "./explode.css";

interface LinkPill { id: string; to: string; label?: string }
type PartNode = Node<{ part: PlacedPart; html: string; focused: boolean; hasExcerpt: boolean; tetherActive: boolean; links: LinkPill[]; leftHandle: boolean; rightHandle: boolean }, "part">;
type ArtefactNode = Node<{ artefact: PlacedArtefact; ask: string; ink?: ReturnType<typeof inkShape>; focused: boolean; peeking: boolean; links: LinkPill[]; leftHandle: boolean; rightHandle: boolean }, "artefact">;
type SectionNode = Node<{ section: Section; focused: boolean }, "section">;
type ExplodeNode = PartNode | ArtefactNode | SectionNode;

interface PeekApi { holdStart(artefactId: string, partId: string): void; holdEnd(cancelled?: boolean): void; consumeClick(): boolean }
const PeekContext = createContext<PeekApi | null>(null);
const FlyContext = createContext<((id: string) => void) | null>(null);
interface PolishApi {
  fling(rawId: string, side: Side): void;
  ask?(text: string, line: number): void;
}
const PolishContext = createContext<PolishApi | null>(null);

const sideKey = "omarkie-explode-side";
const overrideKey = "omarkie-explode-overrides";
const readSide = (): SideMode => { try { const value = localStorage.getItem(sideKey); return value === "right" || value === "left" ? value : "kind"; } catch { return "kind"; } };
const readOverrides = (): Record<string, Side> => {
  try {
    const raw = JSON.parse(localStorage.getItem(overrideKey) || "{}") as Record<string, unknown>;
    const out: Record<string, Side> = {};
    for (const [k, v] of Object.entries(raw)) if (v === "left" || v === "right") out[k] = v;
    return out;
  } catch { return {}; }
};
const reduced = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
// One wheel gesture (a trackpad fling fires many events) moves one stop.
const wheelGap = 240;
const flight = 240;
const holdMs = 220;

const kindLabel: Readonly<Record<ArtefactKind, string>> = {
  highlight: "高亮", ink: "Ink", card: "Card", note: "Note", question: "Question", clip: "Clip", drawing: "Image", label: "Label",
};
const layerLabel: Readonly<Record<ExplodeLayer, string>> = {
  cards: "Cards", notes: "Notes", highlights: "Highlights", ink: "Ink", clips: "Clips",
};
const sideLabel: Readonly<Record<SideMode, string>> = { kind: "Dock: by kind", right: "Dock: all right", left: "Dock: all left" };
function SideHandles({ left, right }: { left: boolean; right: boolean }) {
  return <>
    {left && <Handle id="left" type="source" position={Position.Left} isConnectable={false} className="explode-handle" />}
    {right && <Handle id="right" type="source" position={Position.Right} isConnectable={false} className="explode-handle" />}
  </>;
}

// Faintly tint excerpted quotes inside a rendered source block without touching raw HTML structure.
function tintExcerptHtml(html: string, quotes: readonly string[]): string {
  const needles = quotes.map(q => q.trim()).filter(q => q.length >= 4);
  if (!needles.length || typeof document === "undefined" || typeof DOMParser === "undefined") return html;
  const doc = new DOMParser().parseFromString(html, "text/html");
  for (const needle of needles) {
    const lower = needle.toLowerCase();
    const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
    let node: Text | null;
    while ((node = walker.nextNode() as Text | null)) {
      if (node.parentElement?.closest("mark.explode-source-tint")) continue;
      const text = node.nodeValue ?? "";
      const idx = text.toLowerCase().indexOf(lower);
      if (idx < 0) continue;
      const frag = doc.createDocumentFragment();
      if (idx > 0) frag.append(text.slice(0, idx));
      const mark = doc.createElement("mark");
      mark.className = "explode-source-tint";
      mark.textContent = text.slice(idx, idx + needle.length);
      frag.append(mark);
      if (idx + needle.length < text.length) frag.append(text.slice(idx + needle.length));
      node.parentNode?.replaceChild(frag, node);
      break;
    }
  }
  return doc.body.innerHTML;
}

function LinkPills({ links }: { links: readonly LinkPill[] }) {
  const fly = useContext(FlyContext);
  if (!links.length || !fly) return null;
  return <div className="explode-ink-links">{links.map(link => <button key={`${link.id}:${link.to}`} type="button" className="explode-ink-pill"
    data-ink-link-fly={link.to} data-ink-link-id={link.id} aria-label={t("Fly to linked end")} title={link.label || t("Fly to linked end")}
    onClick={event => { event.stopPropagation(); fly(link.to); }}><Link2 size={11} aria-hidden="true" />{link.label || t("Fly to linked end")}</button>)}</div>;
}

const PartCard = memo(function PartCard({ data }: NodeProps<PartNode>) {
  const polish = useContext(PolishContext);
  return <article className="explode-part" data-explode-kind={data.part.kind} data-line={data.part.line}
    data-focused={data.focused || undefined} data-has-excerpt={data.hasExcerpt || undefined} data-tether-active={data.tetherActive || undefined}>
    {polish?.ask && <button type="button" className="explode-ai-square" data-explode-ai={data.part.id} aria-label={t("Ask AI about this piece")} title={t("Ask AI about this piece")}
      onClick={event => { event.stopPropagation(); polish.ask?.(data.part.source, data.part.line); }}><Sparkles size={12} aria-hidden="true" /></button>}
    <RenderedHtml className="explode-part-body" html={data.html} /><LinkPills links={data.links} /><SideHandles left={data.leftHandle} right={data.rightHandle} />
  </article>;
});
const ArtefactCard = memo(function ArtefactCard({ data }: NodeProps<ArtefactNode>) {
  const { artefact } = data, sheet = artefact.kind === "highlight";
  const peek = useContext(PeekContext);
  const polish = useContext(PolishContext);
  const rawId = artefact.id.startsWith("a:") ? artefact.id.slice(2) : artefact.id;
  const otherSide: Side = artefact.side === "right" ? "left" : "right";
  const timer = useRef<number | null>(null);
  useEffect(() => () => { if (timer.current !== null) { window.clearTimeout(timer.current); timer.current = null; } }, []);
  const clear = (cancelled: boolean) => {
    if (timer.current !== null) { window.clearTimeout(timer.current); timer.current = null; }
    peek?.holdEnd(cancelled);
  };
  return <aside className="explode-artefact" data-explode-kind={artefact.kind} data-side={artefact.side}
    data-focused={data.focused || undefined} data-peeking={data.peeking || undefined}
    title={t("Hold Space to peek source")}
    style={artefact.colour ? { "--explode-mark": sheet ? highlightHex(artefact.colour) : artefact.colour } as React.CSSProperties : undefined}
    onPointerDown={event => {
      if (event.button !== 0 || !peek || (event.target instanceof HTMLElement && event.target.closest("button"))) return;
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => { timer.current = null; peek.holdStart(artefact.id, artefact.part); }, holdMs);
    }}
    onPointerUp={() => clear(false)} onPointerCancel={() => clear(true)} onPointerLeave={() => clear(true)}>
    <div className="explode-artefact-head">
      <small>{t(kindLabel[artefact.kind])}</small>
      <div className="explode-artefact-actions">
        {polish && <button type="button" className="explode-fling" data-explode-fling={rawId} aria-label={t("Move to other side")} title={t("Move to other side")}
          onClick={event => { event.stopPropagation(); polish.fling(rawId, otherSide); }}><ArrowLeftRight size={11} aria-hidden="true" /></button>}
        {polish?.ask && data.ask && <button type="button" className="explode-ai-square" data-explode-ai={artefact.id} aria-label={t("Ask AI about this piece")} title={t("Ask AI about this piece")}
          onClick={event => { event.stopPropagation(); polish.ask?.(data.ask, artefact.line); }}><Sparkles size={11} aria-hidden="true" /></button>}
      </div>
    </div>
    {artefact.text && <p>{artefact.text}</p>}
    {artefact.question && <p className="explode-question">{artefact.question}</p>}
    {artefact.answer && <p className="explode-answer">{artefact.answer}</p>}
    {data.ink ? <img className="explode-ink" alt={t(kindLabel.ink)} width={data.ink.width} height={data.ink.height} src={`data:image/svg+xml,${encodeURIComponent(data.ink.svg)}`} />
      : !artefact.text && !artefact.question && <span className="explode-swatch" aria-hidden="true" />}
    <LinkPills links={data.links} />
    <SideHandles left={data.leftHandle} right={data.rightHandle} />
  </aside>;
});
const SectionFrame = memo(function SectionFrame({ data }: NodeProps<SectionNode>) {
  return <div className="explode-section" data-focused={data.focused || undefined}>{data.section.title && <span>{data.section.title}</span>}</div>;
});
const nodeTypes = { part: PartCard, artefact: ArtefactCard, section: SectionFrame };

// Controlled nodes carry their measured size back in, or React Flow hides them until it measures again.
function nodesOf(layout: ExplodeLayout, focus: Focus, peeking: { from: string; to: string } | null, links: readonly InkLinkInput[], documentId: string, html: Map<string, string>, sizes: ReadonlyMap<string, Size>): ExplodeNode[] {
  const pad = 24, nodes: ExplodeNode[] = [];
  const measured = (id: string) => { const size = sizes.get(id); return size ? { measured: { width: size.w, height: size.h } } : {}; };
  const quotesByPart = new Map<string, string[]>();
  for (const artefact of layout.artefacts) {
    const q = artefact.kind === "clip" || artefact.kind === "highlight" ? artefact.text : undefined;
    if (q) quotesByPart.set(artefact.part, [...quotesByPart.get(artefact.part) ?? [], q]);
  }
  const activePart = peeking?.to ?? (focus.level === "element" && focus.id ? layout.artefacts.find(a => a.id === focus.id)?.part : undefined);
  const pills = new Map<string, LinkPill[]>();
  const pushPill = (nodeId: string, pill: LinkPill) => pills.set(nodeId, [...pills.get(nodeId) ?? [], pill]);
  const placed = new Set([...layout.parts, ...layout.artefacts].map(item => item.id));
  const byId = new Map<string, PlacedPart | PlacedArtefact>([...layout.parts, ...layout.artefacts].map(item => [item.id, item]));
  const usedHandles = new Map<string, Set<Side>>();
  const markHandle = (nodeId: string, side: Side) => {
    const set = usedHandles.get(nodeId) ?? new Set<Side>();
    set.add(side);
    usedHandles.set(nodeId, set);
  };
  for (const artefact of layout.artefacts) {
    markHandle(artefact.part, artefact.side);
    markHandle(artefact.id, artefact.side === "right" ? "left" : "right");
  }
  for (const link of links) {
    if (!placed.has(link.from) || !placed.has(link.to)) continue;
    pushPill(link.from, { id: link.id, to: link.to, label: link.label });
    pushPill(link.to, { id: link.id, to: link.from, label: link.label });
    const from = byId.get(link.from), to = byId.get(link.to);
    if (from && to) {
      markHandle(link.from, to.x >= from.x ? "right" : "left");
      markHandle(link.to, to.x >= from.x ? "left" : "right");
    }
  }
  for (const section of layout.sections) nodes.push({ id: `s:${section.index}`, type: "section", position: { x: section.x - pad, y: section.y - pad },
    style: { width: section.w + pad * 2, height: section.h + pad * 2 }, measured: { width: section.w + pad * 2, height: section.h + pad * 2 }, zIndex: -1, focusable: false, selectable: false,
    data: { section, focused: focus.level === "section" && focus.section === section.index } });
  for (const part of layout.parts) {
    let rendered = html.get(part.source);
    if (rendered === undefined) { rendered = renderMarkdown(part.source, documentId); html.set(part.source, rendered); }
    const partQuotes = quotesByPart.get(part.id) ?? [];
    let tinted = rendered;
    if (partQuotes.length) {
      const key = `${part.source}\u0000${partQuotes.join("\u0001")}`;
      tinted = html.get(key) ?? tintExcerptHtml(rendered, partQuotes);
      html.set(key, tinted);
    }
    const sides = usedHandles.get(part.id);
    nodes.push({ id: part.id, type: "part", position: { x: part.x, y: part.y }, style: { width: part.w }, ...measured(part.id), focusable: false,
      data: { part, html: tinted, focused: (peeking ? peeking.to === part.id : focus.level === "element" && focus.id === part.id), hasExcerpt: partQuotes.length > 0, tetherActive: activePart === part.id, links: pills.get(part.id) ?? [], leftHandle: !!sides?.has("left"), rightHandle: !!sides?.has("right") } });
  }
  const sourceOf = new Map(layout.parts.map(part => [part.id, part.source.trim()]));
  for (const artefact of layout.artefacts) {
    const sides = usedHandles.get(artefact.id);
    nodes.push({ id: artefact.id, type: "artefact", position: { x: artefact.x, y: artefact.y }, style: { width: artefact.w }, ...measured(artefact.id), focusable: false,
      data: { artefact, ink: inkShape(artefact, byId.get(artefact.part)!), ask: artefact.question || artefact.text || sourceOf.get(artefact.part) || "", focused: !peeking && focus.level === "element" && focus.id === artefact.id, peeking: peeking?.from === artefact.id, links: pills.get(artefact.id) ?? [], leftHandle: !!sides?.has("left"), rightHandle: !!sides?.has("right") } });
  }
  return nodes;
}

// Leaders (live while source and excerpt are visible or peeking) + OM-153 ink arrow two-way links.
function edgesOf(layout: ExplodeLayout, links: readonly InkLinkInput[], viewport: Viewport | undefined, view: View | undefined, focus: Focus, peeking: { from: string; to: string } | null): Edge[] {
  const partsById = new Map(layout.parts.map(part => [part.id, part]));
  const leaders: Edge[] = layout.artefacts.map(artefact => {
    const near: Side = artefact.side === "right" ? "left" : "right";
    const isPeek = peeking?.from === artefact.id;
    const isLive = isPeek || (focus.level === "element" && focus.id === artefact.id) || tetherLive(layout, artefact, viewport, view, partsById);
    const cls = isPeek ? "explode-leader explode-tether-live explode-tether-peek" : isLive ? "explode-leader explode-tether-live" : "explode-leader";
    return { id: `l:${artefact.id}`, source: artefact.part, sourceHandle: artefact.side, target: artefact.id, targetHandle: near,
      type: "default", focusable: false, selectable: false, className: cls };
  });
  const byId = new Map<string, PlacedPart | PlacedArtefact>([...layout.parts, ...layout.artefacts].map(item => [item.id, item]));
  const inkEdges: Edge[] = [];
  for (const link of links) {
    const from = byId.get(link.from), to = byId.get(link.to);
    if (!from || !to) continue;
    const opacity = inkLinkOpacity(from, to);
    const sourceHandle: Side = to.x >= from.x ? "right" : "left";
    const targetHandle: Side = to.x >= from.x ? "left" : "right";
    inkEdges.push({
      id: `k:${link.id}`, source: link.from, sourceHandle, target: link.to, targetHandle,
      type: "default", focusable: false, selectable: false, className: "explode-ink-link",
      style: { opacity }, data: { link, opacity }, label: link.label,
    });
  }
  return [...leaders, ...inkEdges];
}

function Exploded({ parts, artefacts, links = [], documentId, start, onPullExcerpt, onOpenBoard, onAskPiece, onFollow, onClose }: {
  parts: readonly PartInput[]; artefacts: readonly ArtefactInput[]; links?: readonly InkLinkInput[]; documentId: string; start?: number;
  onPullExcerpt?(quote: string, line?: number): void; onOpenBoard?(layout: ExplodeLayout, focusId?: string): void; onAskPiece?(text: string, line: number): void; onFollow?(url: string): number | undefined; onClose(line?: number): void;
}) {
  const flow = useReactFlow<ExplodeNode>();
  const shell = useRef<HTMLDivElement>(null);
  const [html] = useState(() => new Map<string, string>());
  const [sizes, setSizes] = useState<ReadonlyMap<string, Size>>(() => new Map());
  const [side, setSide] = useState<SideMode>(readSide);
  const dial = useRef<HTMLButtonElement>(null);
  const turnDial = () => setSide(old => { const next = nextSideMode(old); try { localStorage.setItem(sideKey, next); } catch { /* the dial still holds for this view */ } return next; });
  const [overrides, setOverrides] = useState<Record<string, Side>>(readOverrides);
  const [hiddenLayers, setHiddenLayers] = useState<ReadonlySet<ExplodeLayer>>(() => new Set());
  const [view, setView] = useState<View>();
  const visibleArtefacts = useMemo(() => artefacts.filter(item => !hiddenLayers.has(layerOf(item.kind))), [artefacts, hiddenLayers]);
  const layout = useMemo(() => layoutExplode(parts, visibleArtefacts, side, sizes, overrides), [parts, visibleArtefacts, side, sizes, overrides]);
  const [history, setHistory] = useState<CameraHistory>(() => {
    const owner = start == null ? undefined : [...parts].sort((left, right) => left.line - right.line).findLast(part => part.line <= start);
    return initHistory(owner ? { level: "element", id: `p:${owner.line}` } : { level: "note" });
  });
  const [peeking, setPeeking] = useState<PeekState | null>(null);
  const didPeek = useRef(false);
  const focus = useMemo<Focus>(() => history.stack[history.index] ?? { level: "note" }, [history]);
  const setFocus = useCallback((next: Focus | ((old: Focus) => Focus)) => {
    setHistory(current => {
      const old = current.stack[current.index] ?? { level: "note" };
      const target = typeof next === "function" ? next(old) : next;
      return pushHistory(current, target);
    });
  }, []);
  const measured = layout.parts.every(part => sizes.has(part.id)) && layout.artefacts.every(artefact => sizes.has(artefact.id));
  const cameraFocus: Focus = useMemo(() => peeking ? { level: "element", id: peeking.to } : focus, [peeking, focus]);
  const rest = useMemo(() => view ? frameFocus(layout, cameraFocus, view).viewport : undefined, [layout, cameraFocus, view]);
  const nodes = useMemo(() => nodesOf(layout, focus, peeking, links, documentId, html, sizes), [layout, focus, peeking, links, documentId, html, sizes]);
  const edges = useMemo(() => edgesOf(layout, links, rest, view, focus, peeking), [layout, links, rest, view, focus, peeking]);
  const liveTethers = useMemo(() => edges.filter(edge => edge.className?.includes("explode-tether-live")).length, [edges]);
  const flyTo = useCallback((id: string) => setFocus({ level: "element", id }), [setFocus]);
  // A link in a part opens with the note's own gesture, Ctrl or Cmd and a click; a drag or a selection is not one.
  const pressed = useRef({ x: 0, y: 0 });
  const followLink = (event: ReactMouseEvent) => {
    const link = (event.target as Element).closest<HTMLAnchorElement>(".explode-part-body a[href]");
    if (!link || !onFollow || !(event.ctrlKey || event.metaKey)) return;
    event.preventDefault();
    event.stopPropagation();
    const selection = window.getSelection();
    if (event.detail && Math.hypot(event.clientX - pressed.current.x, event.clientY - pressed.current.y) > 4) return;
    if (selection && !selection.isCollapsed && shell.current?.contains(selection.anchorNode)) return;
    // A link inside the note leads to the piece holding its heading; Explode stays open.
    const line = onFollow(link.getAttribute("href")!);
    const part = line == null ? undefined : [...parts].sort((left, right) => left.line - right.line).findLast(item => item.line <= line);
    if (part) flyTo(`p:${part.line}`);
  };

  const peekApi = useMemo<PeekApi>(() => ({
    holdStart(artefactId, partId) {
      didPeek.current = true;
      setPeeking({ from: artefactId, to: partId });
    },
    holdEnd(cancelled = false) {
      if (cancelled) didPeek.current = false;
      else if (didPeek.current) requestAnimationFrame(() => { didPeek.current = false; });
      setPeeking(current => current ? null : current);
    },
    consumeClick() {
      if (!didPeek.current) return false;
      didPeek.current = false;
      return true;
    },
  }), []);
  const presentLayers = useMemo(() => {
    const set = new Set<ExplodeLayer>();
    for (const item of artefacts) set.add(layerOf(item.kind));
    return explodeLayers.filter(layer => set.has(layer));
  }, [artefacts]);
  const fling = useCallback((rawId: string, nextSide: Side) => {
    setOverrides(old => {
      const updated = { ...old, [rawId]: nextSide };
      try { localStorage.setItem(overrideKey, JSON.stringify(updated)); } catch { /* in-memory override holds */ }
      return updated;
    });
  }, []);
  const polishApi = useMemo<PolishApi>(() => ({ fling, ask: onAskPiece }), [fling, onAskPiece]);

  useLayoutEffect(() => {
    const element = shell.current;
    if (!element) return;
    // Layout size, not the painted box: the entrance spring scales the view while it opens.
    const read = () => { const pane = element.querySelector<HTMLElement>(".react-flow"), w = pane?.clientWidth, h = pane?.clientHeight; if (w && h) setView(old => old?.w === w && old.h === h ? old : { w, h }); };
    read();
    const observer = new ResizeObserver(read);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => { shell.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => {
    const root = shell.current;
    if (!root) return;
    void renderMath(root).catch(() => {});
    void renderDiagrams(root).catch(() => {});
  }, [nodes]);

  useEffect(() => {
    const { history: nextHistory, peeking: nextPeeking } = reconcileExplode(layout, history, peeking);
    if (nextPeeking === peeking && nextHistory === history) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      if (nextPeeking !== peeking) setPeeking(nextPeeking);
      if (nextHistory !== history) setHistory(current => reconcileExplode(layout, current, null).history);
    });
    return () => { cancelled = true; };
  }, [layout, history, peeking]);

  // Every change of focus, peek, size or layout lands the camera on its one resting frame.
  const first = useRef(true);
  useEffect(() => {
    if (!rest) return;
    const instant = first.current || !measured || reduced();
    if (measured) first.current = false;
    void flow.setViewport(rest, instant ? undefined : { duration: flight });
  }, [flow, rest, measured]);

  const onNodesChange = useCallback((changeset: NodeChangeset<ExplodeNode>) => {
    const next: [string, Size][] = [];
    for (const change of changeset.toArray()) if (change.type === "dimensions" && change.dimensions && !change.id.startsWith("s:")) next.push([change.id, { w: Math.round(change.dimensions.width), h: Math.round(change.dimensions.height) }]);
    if (next.length) setSizes(old => next.every(([id, size]) => Math.abs((old.get(id)?.h ?? -9) - size.h) < 1) ? old : new Map([...old, ...next]));
  }, []);

  const move = useCallback((make: (focus: Focus) => Focus) => setFocus(old => make(old)), [setFocus]);
  const lineOf = (target: Focus) => target.id ? layout.parts.find(part => part.id === target.id)?.line ?? layout.artefacts.find(item => item.id === target.id)?.line
    : layout.sections[target.section ?? -1]?.line;
  const close = () => onClose(lineOf(focus));

  // Wheel and pinch step between stops; the canvas never zooms or pans freely.
  const lastWheel = useRef(0);
  useEffect(() => {
    const element = shell.current;
    if (!element) return;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      event.stopPropagation();
      if (Math.abs(event.deltaY) < 1) return;
      const now = performance.now();
      if (now - lastWheel.current <= wheelGap) return;
      lastWheel.current = now;
      move(old => zoomFocus(layout, old, event.deltaY > 0));
    };
    element.addEventListener("wheel", wheel, { passive: false, capture: true });
    return () => element.removeEventListener("wheel", wheel, { capture: true });
  }, [layout, move]);

  const keys = (event: ReactKeyboardEvent) => {
    if (event.ctrlKey || event.metaKey) return;
    if (event.altKey) {
      if (!event.shiftKey && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
        event.preventDefault();
        setHistory(current => stepHistory(current, event.key === "ArrowLeft" ? -1 : 1).history);
      }
      return;
    }
    if (event.target instanceof Element && event.target.closest("button") && (event.key === "Enter" || event.key === " ")) return;
    if (event.key === " ") {
      const target = peekTarget(layout, focus);
      if (target) {
        event.preventDefault();
        if (!event.repeat) setPeeking(target);
        return;
      }
    }
    // Tab steps elements like the arrows; the bar keeps its own Tab ring, entered by D, left by Esc.
    const buttons = [...shell.current?.querySelectorAll<HTMLButtonElement>(".explode-bar button, .explode-layers button") ?? []];
    const current = event.target instanceof Element ? event.target.closest<HTMLButtonElement>("button") : null;
    const index = current ? buttons.indexOf(current) : -1;
    if (event.key === "Tab" && index >= 0) {
      event.preventDefault();
      buttons[(index + (event.shiftKey ? -1 : 1) + buttons.length) % buttons.length]?.focus();
      return;
    }
    if (event.key === "Escape" && index >= 0) { event.preventDefault(); event.stopPropagation(); shell.current?.focus({ preventScroll: true }); return; }
    if (event.key === "d" || event.key === "D") { event.preventDefault(); turnDial(); dial.current?.focus(); return; }
    if (event.key === "Tab") {
      event.preventDefault();
      if (view) move(old => stepFocus(layout, old, event.shiftKey ? -1 : 1, view));
      shell.current?.focus({ preventScroll: true });
      return;
    }
    if (event.shiftKey && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
      if (focus.level === "element" && focus.id?.startsWith("a:") && layout.order.includes(focus.id)) {
        event.preventDefault();
        fling(focus.id.slice(2), event.key === "ArrowLeft" ? "left" : "right");
      }
      return;
    }
    const step = (by: 1 | -1) => { event.preventDefault(); if (view) move(old => stepFocus(layout, old, by, view)); };
    if (event.key === "ArrowRight" || event.key === "ArrowDown") step(1);
    else if (event.key === "ArrowLeft" || event.key === "ArrowUp") step(-1);
    else if (event.key === "Backspace") { event.preventDefault(); move(old => zoomFocus(layout, old, true)); }
    else if (event.key === "Home") { event.preventDefault(); move(old => ({ ...old, level: "note" })); }
    else if (event.key === "-" || event.key === "PageUp") { event.preventDefault(); move(old => zoomFocus(layout, old, true)); }
    else if (event.key === "+" || event.key === "=" || event.key === "PageDown") { event.preventDefault(); move(old => zoomFocus(layout, old, false)); }
    else if (event.key === "Escape" || event.key === "Enter") { event.preventDefault(); event.stopPropagation(); close(); }
  };

  const keysUp = (event: ReactKeyboardEvent) => {
    if (event.key === " " && peeking) {
      event.preventDefault();
      setPeeking(null);
    }
  };

  const floor = view ? minZoom(layout.world, view) : 0.05;
  return <PeekContext.Provider value={peekApi}><FlyContext.Provider value={flyTo}><PolishContext.Provider value={polishApi}><div ref={shell} className="explode-view" role="region" aria-label={t("Exploded note")} tabIndex={-1}
    onPointerDownCapture={event => { didPeek.current = false; pressed.current = { x: event.clientX, y: event.clientY }; }}
    onClickCapture={followLink}
    onKeyDown={keys} onKeyUp={keysUp} onBlur={() => { if (peeking) setPeeking(null); }}
    onDragOver={event => { if (onPullExcerpt && event.dataTransfer.types.includes(foldDragType)) event.preventDefault(); }}
    onDrop={event => {
      const raw = event.dataTransfer.getData(foldDragType);
      if (!onPullExcerpt || !raw) return;
      try {
        const parsed = JSON.parse(raw) as { text?: string; line?: number };
        if (parsed.text?.trim()) { event.preventDefault(); onPullExcerpt(parsed.text.trim(), parsed.line); }
      } catch { /* not a fold payload */ }
    }}
    data-level={cameraFocus.level} data-focus={cameraFocus.level === "element" ? cameraFocus.id : cameraFocus.level === "section" ? `s:${cameraFocus.section}` : "note"}
    data-peeking={peeking ? peeking.to : undefined} data-live-tethers={liveTethers}
    data-history-index={history.index} data-history-length={history.stack.length}
    data-zoom={rest ? rest.zoom.toFixed(4) : undefined} data-camera={rest ? `${rest.x.toFixed(2)} ${rest.y.toFixed(2)} ${rest.zoom.toFixed(4)}` : undefined} data-side-mode={side} data-ready={measured && !!view || undefined}>
    <header className="explode-bar">
      <button type="button" onClick={() => move(old => ({ ...old, level: "note" }))} aria-pressed={focus.level === "note"} title={t("Whole note")}><MapIcon size={14} />{t("Whole note")}</button>
      <button ref={dial} type="button" data-explode-side onClick={turnDial} aria-keyshortcuts="D"
        title={t(sideLabel[side])}><Columns2 size={14} />{t(sideLabel[side])}</button>
      {onOpenBoard && <button type="button" data-explode-board onClick={() => onOpenBoard(layout, focus.id)} title={t("Lay these pages out on this note's board and open it")}><LayoutDashboard size={14} aria-hidden="true" />{t("Open free board")}</button>}
      <p className="explode-hint">{t("Arrows or Tab step, D docks, wheel zooms between stops, Esc returns to the page")}</p>
      <button type="button" onClick={close} aria-label={t("Back to the page")} title={t("Back to the page")}><X size={15} /></button>
      <HelpButton topic="explode" /><HelpButton topic="floating" />
    </header>
    {!parts.length && <p className="explode-empty">{t("Nothing to explode yet")}</p>}
    <ReactFlow<ExplodeNode> nodes={nodes} edges={edges} nodeTypes={nodeTypes} onNodesChange={onNodesChange}
      connectionMode={ConnectionMode.Loose}
      onNodeClick={(_, node) => {
        if (peekApi.consumeClick()) return;
        setFocus(node.type === "section" ? { level: "section", section: (node.data as SectionNode["data"]).section.index } : { level: "element", id: node.id });
      }}
      onEdgeClick={(_, edge) => {
        const link = (edge.data as { link?: InkLinkInput } | undefined)?.link;
        if (link) flyTo(otherLinkEnd(link, focus.id));
      }}
      onPaneClick={() => move(old => zoomFocus(layout, old, true))}
      nodesDraggable={false} nodesConnectable={false} elementsSelectable={false} nodesFocusable={false} edgesFocusable={false}
      panOnDrag={false} panOnScroll={false} zoomOnScroll={false} zoomOnPinch={false} zoomOnDoubleClick={false} preventScrolling
      minZoom={floor} maxZoom={explodeSizes.maxZoom}
      defaultViewport={{ x: 0, y: 0, zoom: 1 }} proOptions={{ hideAttribution: true }}>
      <Background variant={BackgroundVariant.Dots} gap={24} size={1.25} />
    </ReactFlow>
    {presentLayers.length > 0 && <div className="explode-layers" role="group" aria-label={t("Explode layers")}>
      {presentLayers.map(layer => {
        const on = !hiddenLayers.has(layer);
        return <button key={layer} type="button" data-explode-layer={layer} aria-pressed={on}
          onClick={() => setHiddenLayers(old => { const next = new Set(old); if (next.has(layer)) next.delete(layer); else next.add(layer); return next; })}>
          {t(layerLabel[layer])}
        </button>;
      })}
    </div>}
  </div></PolishContext.Provider></FlyContext.Provider></PeekContext.Provider>;
}

// The note pulled apart beside its Glass artefacts; Esc folds it back onto the page at the part in view.
export default function ExplodeView(props: { parts: readonly PartInput[]; artefacts: readonly ArtefactInput[]; links?: readonly InkLinkInput[]; documentId: string; start?: number; onPullExcerpt?(quote: string, line?: number): void; onOpenBoard?(layout: ExplodeLayout, focusId?: string): void; onAskPiece?(text: string, line: number): void; onFollow?(url: string): number | undefined; onClose(line?: number): void }) {
  return <ReactFlowProvider><Exploded {...props} /></ReactFlowProvider>;
}
