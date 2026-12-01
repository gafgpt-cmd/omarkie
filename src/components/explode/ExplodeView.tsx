import { createContext, memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { Handle, Position, ReactFlow, ReactFlowProvider, useReactFlow, type Edge, type Node, type NodeChangeset, type NodeProps } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { ArrowLeftRight, Columns2, Map as MapIcon, Sparkles, X } from "lucide-react";
import { renderMarkdown } from "../../editor/markdown";
import { t } from "../../i18n";
import {
  explodeLayers, explodeSizes, frameFocus, initHistory, layerOf, layoutExplode, minZoom, nextSideMode, pushHistory, stepFocus, stepHistory, zoomFocus,
  type ArtefactInput, type ArtefactKind, type CameraHistory, type ExplodeLayer, type ExplodeLayout, type Focus, type PartInput, type PlacedArtefact, type PlacedPart, type Section, type Side, type SideMode, type Size, type View, type Viewport,
} from "./explode-model";
import "./explode.css";

type PartNode = Node<{ part: PlacedPart; html: string; focused: boolean }, "part">;
type ArtefactNode = Node<{ artefact: PlacedArtefact; focused: boolean }, "artefact">;
type SectionNode = Node<{ section: Section; focused: boolean }, "section">;
type ExplodeNode = PartNode | ArtefactNode | SectionNode;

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
const flight = 180;

const kindLabel: Readonly<Record<ArtefactKind, string>> = {
  highlight: "高亮", ink: "Ink", card: "Card", note: "Note", question: "Question", clip: "Clip", drawing: "Image", label: "Label",
};
const layerLabel: Readonly<Record<ExplodeLayer, string>> = {
  cards: "Cards", notes: "Notes", highlights: "Highlights", ink: "Ink", clips: "Clips",
};
const sideLabel: Readonly<Record<SideMode, string>> = { kind: "Dock: by kind", right: "Dock: all right", left: "Dock: all left" };
const handles = (["left", "right"] as const).map(side => <Handle key={side} id={side} type="source" position={side === "left" ? Position.Left : Position.Right} isConnectable={false} className="explode-handle" />);

const PartCard = memo(function PartCard({ data }: NodeProps<PartNode>) {
  const polish = useContext(PolishContext);
  return <article className="explode-part" data-explode-kind={data.part.kind} data-line={data.part.line} data-focused={data.focused || undefined}>
    {polish?.ask && <button type="button" className="explode-ai-square" data-explode-ai={data.part.id} aria-label={t("Ask AI about this piece")} title={t("Ask AI about this piece")}
      onClick={event => { event.stopPropagation(); polish.ask?.(data.part.source, data.part.line); }}><Sparkles size={12} aria-hidden="true" /></button>}
    <div className="explode-part-body" dangerouslySetInnerHTML={{ __html: data.html }} />{handles}
  </article>;
});
const ArtefactCard = memo(function ArtefactCard({ data }: NodeProps<ArtefactNode>) {
  const { artefact } = data, sheet = artefact.kind === "highlight";
  const polish = useContext(PolishContext);
  const rawId = artefact.id.startsWith("a:") ? artefact.id.slice(2) : artefact.id;
  const otherSide: Side = artefact.side === "right" ? "left" : "right";
  return <aside className="explode-artefact" data-explode-kind={artefact.kind} data-side={artefact.side} data-focused={data.focused || undefined}
    data-colour={sheet ? artefact.colour : undefined}
    style={!sheet && artefact.colour ? { "--explode-mark": artefact.colour } as React.CSSProperties : undefined}>
    <div className="explode-artefact-head">
      <small>{t(kindLabel[artefact.kind])}</small>
      <div className="explode-artefact-actions">
        {polish && <button type="button" className="explode-fling" data-explode-fling={rawId} aria-label={t("Move to other side")} title={t("Move to other side")}
          onClick={event => { event.stopPropagation(); polish.fling(rawId, otherSide); }}><ArrowLeftRight size={11} aria-hidden="true" /></button>}
        {polish?.ask && artefact.text && <button type="button" className="explode-ai-square" data-explode-ai={artefact.id} aria-label={t("Ask AI about this piece")} title={t("Ask AI about this piece")}
          onClick={event => { event.stopPropagation(); polish.ask?.(artefact.text!, artefact.line); }}><Sparkles size={11} aria-hidden="true" /></button>}
      </div>
    </div>
    {artefact.text ? <p>{artefact.text}</p> : <span className="explode-swatch" aria-hidden="true" />}
    {handles}
  </aside>;
});
const SectionFrame = memo(function SectionFrame({ data }: NodeProps<SectionNode>) {
  return <div className="explode-section" data-focused={data.focused || undefined}>{data.section.title && <span>{data.section.title}</span>}</div>;
});
const nodeTypes = { part: PartCard, artefact: ArtefactCard, section: SectionFrame };

// Controlled nodes carry their measured size back in, or React Flow hides them until it measures again.
function nodesOf(layout: ExplodeLayout, focus: Focus, documentId: string, html: Map<string, string>, sizes: ReadonlyMap<string, Size>): ExplodeNode[] {
  const pad = 24, nodes: ExplodeNode[] = [];
  const measured = (id: string) => { const size = sizes.get(id); return size ? { measured: { width: size.w, height: size.h } } : {}; };
  for (const section of layout.sections) nodes.push({ id: `s:${section.index}`, type: "section", position: { x: section.x - pad, y: section.y - pad },
    style: { width: section.w + pad * 2, height: section.h + pad * 2 }, measured: { width: section.w + pad * 2, height: section.h + pad * 2 }, zIndex: -1, focusable: false, selectable: false,
    data: { section, focused: focus.level === "section" && focus.section === section.index } });
  for (const part of layout.parts) {
    let rendered = html.get(part.source);
    if (rendered === undefined) { rendered = renderMarkdown(part.source, documentId); html.set(part.source, rendered); }
    nodes.push({ id: part.id, type: "part", position: { x: part.x, y: part.y }, style: { width: part.w }, ...measured(part.id), focusable: false,
      data: { part, html: rendered, focused: focus.level === "element" && focus.id === part.id } });
  }
  for (const artefact of layout.artefacts) nodes.push({ id: artefact.id, type: "artefact", position: { x: artefact.x, y: artefact.y }, style: { width: artefact.w }, ...measured(artefact.id), focusable: false,
    data: { artefact, focused: focus.level === "element" && focus.id === artefact.id } });
  return nodes;
}

// Leaders: from the page edge facing the artefact to the artefact's near edge.
function edgesOf(layout: ExplodeLayout): Edge[] {
  return layout.artefacts.map(artefact => {
    const near: Side = artefact.side === "right" ? "left" : "right";
    return { id: `l:${artefact.id}`, source: artefact.part, sourceHandle: artefact.side, target: artefact.id, targetHandle: near,
      type: "straight", focusable: false, selectable: false, className: "explode-leader" };
  });
}

function Exploded({ parts, artefacts, documentId, start, onAskPiece, onClose }: {
  parts: readonly PartInput[]; artefacts: readonly ArtefactInput[]; documentId: string; start?: number;
  onAskPiece?(text: string, line: number): void; onClose(line?: number): void;
}) {
  const flow = useReactFlow<ExplodeNode>();
  const shell = useRef<HTMLDivElement>(null), html = useRef(new Map<string, string>());
  const [sizes, setSizes] = useState<ReadonlyMap<string, Size>>(() => new Map());
  const [side, setSide] = useState<SideMode>(readSide);
  const [overrides, setOverrides] = useState<Record<string, Side>>(readOverrides);
  const [hiddenLayers, setHiddenLayers] = useState<ReadonlySet<ExplodeLayer>>(() => new Set());
  const [view, setView] = useState<View>();
  const visibleArtefacts = useMemo(() => artefacts.filter(item => !hiddenLayers.has(layerOf(item.kind))), [artefacts, hiddenLayers]);
  const layout = useMemo(() => layoutExplode(parts, visibleArtefacts, side, sizes, overrides), [parts, visibleArtefacts, side, sizes, overrides]);
  const [history, setHistory] = useState<CameraHistory>(() => {
    const owner = start == null ? undefined : [...parts].sort((left, right) => left.line - right.line).findLast(part => part.line <= start);
    return initHistory(owner ? { level: "element", id: `p:${owner.line}` } : { level: "note" });
  });
  const focus = history.stack[history.index] ?? { level: "note" };
  const setFocus = useCallback((next: Focus | ((old: Focus) => Focus)) => {
    setHistory(current => {
      const old = current.stack[current.index] ?? { level: "note" };
      const target = typeof next === "function" ? next(old) : next;
      return pushHistory(current, target);
    });
  }, []);
  const measured = layout.parts.every(part => sizes.has(part.id)) && layout.artefacts.every(artefact => sizes.has(artefact.id));
  const nodes = useMemo(() => nodesOf(layout, focus, documentId, html.current, sizes), [layout, focus, documentId, sizes]);
  const edges = useMemo(() => edgesOf(layout), [layout]);
  const [rest, setRest] = useState<Viewport>();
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

  // Every change of focus, size or layout lands the camera on its one resting frame.
  const first = useRef(true);
  useEffect(() => {
    if (!view) return;
    const { viewport } = frameFocus(layout, focus, view);
    setRest(viewport);
    const instant = first.current || !measured || reduced();
    if (measured) first.current = false;
    void flow.setViewport(viewport, instant ? undefined : { duration: flight });
  }, [flow, layout, focus, view, measured]);

  const onNodesChange = useCallback((changeset: NodeChangeset<ExplodeNode>) => {
    const next: [string, Size][] = [];
    for (const change of changeset.toArray()) if (change.type === "dimensions" && change.dimensions && !change.id.startsWith("s:")) next.push([change.id, { w: Math.round(change.dimensions.width), h: Math.round(change.dimensions.height) }]);
    if (next.length) setSizes(old => next.every(([id, size]) => Math.abs((old.get(id)?.h ?? -9) - size.h) < 1) ? old : new Map([...old, ...next]));
  }, []);

  const move = useCallback((make: (focus: Focus) => Focus) => setFocus(old => make(old)), []);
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
      const now = performance.now(), quiet = now - lastWheel.current > wheelGap;
      lastWheel.current = now;
      if (!quiet || Math.abs(event.deltaY) < 1) return;
      move(old => zoomFocus(layout, old, event.deltaY > 0));
    };
    element.addEventListener("wheel", wheel, { passive: false, capture: true });
    return () => element.removeEventListener("wheel", wheel, { capture: true });
  }, [layout, move]);

  const keys = (event: ReactKeyboardEvent) => {
    if (event.target instanceof HTMLElement && event.target.closest("button") && (event.key === "Enter" || event.key === " ")) return;
    if (event.key === "Tab") {
      const buttons = [...shell.current?.querySelectorAll<HTMLButtonElement>(".explode-bar button") ?? []];
      const first = buttons[0], last = buttons.at(-1);
      const wrap = event.shiftKey ? (event.target === first || event.target === shell.current) && last : event.target === last && first;
      if (wrap) { event.preventDefault(); wrap.focus(); }
      return;
    }
    if (event.altKey && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
      event.preventDefault();
      setHistory(current => stepHistory(current, event.key === "ArrowLeft" ? -1 : 1).history);
      return;
    }
    if (event.shiftKey && (event.key === "ArrowLeft" || event.key === "ArrowRight") && focus.level === "element" && focus.id?.startsWith("a:")) {
      event.preventDefault();
      fling(focus.id.slice(2), event.key === "ArrowLeft" ? "left" : "right");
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

  const floor = view ? minZoom(layout.world, view) : 0.05;
  return <PolishContext.Provider value={polishApi}><div ref={shell} className="explode-view" role="region" aria-label={t("Exploded note")} tabIndex={-1} onKeyDown={keys}
    data-level={focus.level} data-focus={focus.level === "element" ? focus.id : focus.level === "section" ? `s:${focus.section}` : "note"}
    data-history-index={history.index} data-history-length={history.stack.length}
    data-zoom={rest ? rest.zoom.toFixed(4) : undefined} data-camera={rest ? `${rest.x.toFixed(2)} ${rest.y.toFixed(2)} ${rest.zoom.toFixed(4)}` : undefined} data-side-mode={side} data-ready={measured && !!view || undefined}>
    <header className="explode-bar">
      <button type="button" onClick={() => move(old => ({ ...old, level: "note" }))} aria-pressed={focus.level === "note"} title={t("Whole note")}><MapIcon size={14} />{t("Whole note")}</button>
      <button type="button" data-explode-side onClick={() => setSide(old => { const next = nextSideMode(old); try { localStorage.setItem(sideKey, next); } catch { /* the dial still holds for this view */ } return next; })}
        title={t(sideLabel[side])}><Columns2 size={14} />{t(sideLabel[side])}</button>
      <p className="explode-hint">{t("Arrows step, wheel zooms between stops, Esc returns to the page")}</p>
      <button type="button" onClick={close} aria-label={t("Back to the page")} title={t("Back to the page")}><X size={15} /></button>
    </header>
    <ReactFlow<ExplodeNode> nodes={nodes} edges={edges} nodeTypes={nodeTypes} onNodesChange={onNodesChange}
      onNodeClick={(_, node) => setFocus(node.type === "section" ? { level: "section", section: (node.data as SectionNode["data"]).section.index } : { level: "element", id: node.id })}
      onPaneClick={() => move(old => zoomFocus(layout, old, true))}
      nodesDraggable={false} nodesConnectable={false} elementsSelectable={false} nodesFocusable={false} edgesFocusable={false}
      panOnDrag={false} panOnScroll={false} zoomOnScroll={false} zoomOnPinch={false} zoomOnDoubleClick={false} preventScrolling
      minZoom={floor} maxZoom={explodeSizes.maxZoom}
      defaultViewport={{ x: 0, y: 0, zoom: 1 }} proOptions={{ hideAttribution: true }} />
    {presentLayers.length > 0 && <div className="explode-layers" role="group" aria-label={t("Explode layers")}>
      {presentLayers.map(layer => {
        const on = !hiddenLayers.has(layer);
        return <button key={layer} type="button" data-explode-layer={layer} aria-pressed={on}
          onClick={() => setHiddenLayers(old => { const next = new Set(old); if (next.has(layer)) next.delete(layer); else next.add(layer); return next; })}>
          {t(layerLabel[layer])}
        </button>;
      })}
    </div>}
  </div></PolishContext.Provider>;
}

// The note pulled apart beside its Glass artefacts; Esc folds it back onto the page at the part in view.
export default function ExplodeView(props: { parts: readonly PartInput[]; artefacts: readonly ArtefactInput[]; documentId: string; start?: number; onAskPiece?(text: string, line: number): void; onClose(line?: number): void }) {
  return <ReactFlowProvider><Exploded {...props} /></ReactFlowProvider>;
}
