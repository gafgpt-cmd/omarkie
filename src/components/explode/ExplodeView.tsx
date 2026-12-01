import { createContext, memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { ConnectionMode, Handle, Position, ReactFlow, ReactFlowProvider, useReactFlow, type Edge, type Node, type NodeChangeset, type NodeProps } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { Columns2, Link2, Map as MapIcon, X } from "lucide-react";
import { renderMarkdown } from "../../editor/markdown";
import { t } from "../../i18n";
import {
  explodeSizes, frameFocus, inkLinkOpacity, layoutExplode, minZoom, nextSideMode, otherLinkEnd, stepFocus, zoomFocus,
  type ArtefactInput, type ArtefactKind, type ExplodeLayout, type Focus, type InkLinkInput, type PartInput, type PlacedArtefact, type PlacedPart, type Section, type Side, type SideMode, type Size, type View, type Viewport,
} from "./explode-model";
import "./explode.css";

interface LinkPill { id: string; to: string; label?: string }
type PartNode = Node<{ part: PlacedPart; html: string; focused: boolean; links: LinkPill[] }, "part">;
type ArtefactNode = Node<{ artefact: PlacedArtefact; focused: boolean; links: LinkPill[] }, "artefact">;
type SectionNode = Node<{ section: Section; focused: boolean }, "section">;
type ExplodeNode = PartNode | ArtefactNode | SectionNode;

const FlyContext = createContext<((id: string) => void) | null>(null);

const sideKey = "omarkie-explode-side";
const readSide = (): SideMode => { try { const value = localStorage.getItem(sideKey); return value === "right" || value === "left" ? value : "kind"; } catch { return "kind"; } };
const reduced = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
// One wheel gesture (a trackpad fling fires many events) moves one stop.
const wheelGap = 240;
const flight = 180;

const kindLabel: Readonly<Record<ArtefactKind, string>> = {
  highlight: "高亮", ink: "Ink", card: "Card", note: "Note", question: "Question", clip: "Clip", drawing: "Image", label: "Label",
};
const sideLabel: Readonly<Record<SideMode, string>> = { kind: "Dock: by kind", right: "Dock: all right", left: "Dock: all left" };
const handles = (["left", "right"] as const).map(side => <Handle key={side} id={side} type="source" position={side === "left" ? Position.Left : Position.Right} isConnectable={false} className="explode-handle" />);

function LinkPills({ links }: { links: readonly LinkPill[] }) {
  const fly = useContext(FlyContext);
  if (!links.length || !fly) return null;
  return <div className="explode-ink-links">{links.map(link => <button key={`${link.id}:${link.to}`} type="button" className="explode-ink-pill"
    data-ink-link-fly={link.to} data-ink-link-id={link.id} aria-label={t("Fly to linked end")} title={link.label || t("Fly to linked end")}
    onClick={event => { event.stopPropagation(); fly(link.to); }}><Link2 size={11} aria-hidden="true" />{link.label || t("Fly to linked end")}</button>)}</div>;
}

const PartCard = memo(function PartCard({ data }: NodeProps<PartNode>) {
  return <article className="explode-part" data-explode-kind={data.part.kind} data-line={data.part.line} data-focused={data.focused || undefined}>
    <div className="explode-part-body" dangerouslySetInnerHTML={{ __html: data.html }} /><LinkPills links={data.links} />{handles}
  </article>;
});
const ArtefactCard = memo(function ArtefactCard({ data }: NodeProps<ArtefactNode>) {
  const { artefact } = data, sheet = artefact.kind === "highlight";
  return <aside className="explode-artefact" data-explode-kind={artefact.kind} data-side={artefact.side} data-focused={data.focused || undefined}
    data-colour={sheet ? artefact.colour : undefined}
    style={!sheet && artefact.colour ? { "--explode-mark": artefact.colour } as React.CSSProperties : undefined}>
    <small>{t(kindLabel[artefact.kind])}</small>
    {artefact.text ? <p>{artefact.text}</p> : <span className="explode-swatch" aria-hidden="true" />}
    <LinkPills links={data.links} />
    {handles}
  </aside>;
});
const SectionFrame = memo(function SectionFrame({ data }: NodeProps<SectionNode>) {
  return <div className="explode-section" data-focused={data.focused || undefined}>{data.section.title && <span>{data.section.title}</span>}</div>;
});
const nodeTypes = { part: PartCard, artefact: ArtefactCard, section: SectionFrame };

// Controlled nodes carry their measured size back in, or React Flow hides them until it measures again.
function nodesOf(layout: ExplodeLayout, focus: Focus, links: readonly InkLinkInput[], documentId: string, html: Map<string, string>, sizes: ReadonlyMap<string, Size>): ExplodeNode[] {
  const pad = 24, nodes: ExplodeNode[] = [];
  const measured = (id: string) => { const size = sizes.get(id); return size ? { measured: { width: size.w, height: size.h } } : {}; };
  const pills = new Map<string, LinkPill[]>();
  const pushPill = (nodeId: string, pill: LinkPill) => pills.set(nodeId, [...pills.get(nodeId) ?? [], pill]);
  for (const link of links) {
    pushPill(link.from, { id: link.id, to: link.to, label: link.label });
    pushPill(link.to, { id: link.id, to: link.from, label: link.label });
  }
  for (const section of layout.sections) nodes.push({ id: `s:${section.index}`, type: "section", position: { x: section.x - pad, y: section.y - pad },
    style: { width: section.w + pad * 2, height: section.h + pad * 2 }, measured: { width: section.w + pad * 2, height: section.h + pad * 2 }, zIndex: -1, focusable: false, selectable: false,
    data: { section, focused: focus.level === "section" && focus.section === section.index } });
  for (const part of layout.parts) {
    let rendered = html.get(part.source);
    if (rendered === undefined) { rendered = renderMarkdown(part.source, documentId); html.set(part.source, rendered); }
    nodes.push({ id: part.id, type: "part", position: { x: part.x, y: part.y }, style: { width: part.w }, ...measured(part.id), focusable: false,
      data: { part, html: rendered, focused: focus.level === "element" && focus.id === part.id, links: pills.get(part.id) ?? [] } });
  }
  for (const artefact of layout.artefacts) nodes.push({ id: artefact.id, type: "artefact", position: { x: artefact.x, y: artefact.y }, style: { width: artefact.w }, ...measured(artefact.id), focusable: false,
    data: { artefact, focused: focus.level === "element" && focus.id === artefact.id, links: pills.get(artefact.id) ?? [] } });
  return nodes;
}

// Leaders + OM-153 ink arrow two-way links (line fades with distance).
function edgesOf(layout: ExplodeLayout, links: readonly InkLinkInput[]): Edge[] {
  const leaders: Edge[] = layout.artefacts.map(artefact => {
    const near: Side = artefact.side === "right" ? "left" : "right";
    return { id: `l:${artefact.id}`, source: artefact.part, sourceHandle: artefact.side, target: artefact.id, targetHandle: near,
      type: "straight", focusable: false, selectable: false, className: "explode-leader" };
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

function Exploded({ parts, artefacts, links = [], documentId, start, onClose }: {
  parts: readonly PartInput[]; artefacts: readonly ArtefactInput[]; links?: readonly InkLinkInput[]; documentId: string; start?: number; onClose(line?: number): void;
}) {
  const flow = useReactFlow<ExplodeNode>();
  const shell = useRef<HTMLDivElement>(null), html = useRef(new Map<string, string>());
  const [sizes, setSizes] = useState<ReadonlyMap<string, Size>>(() => new Map());
  const [side, setSide] = useState<SideMode>(readSide);
  const [view, setView] = useState<View>();
  const layout = useMemo(() => layoutExplode(parts, artefacts, side, sizes), [parts, artefacts, side, sizes]);
  const [focus, setFocus] = useState<Focus>(() => {
    const owner = start == null ? undefined : [...parts].sort((left, right) => left.line - right.line).findLast(part => part.line <= start);
    return owner ? { level: "element", id: `p:${owner.line}` } : { level: "note" };
  });
  const measured = layout.parts.every(part => sizes.has(part.id)) && layout.artefacts.every(artefact => sizes.has(artefact.id));
  const nodes = useMemo(() => nodesOf(layout, focus, links, documentId, html.current, sizes), [layout, focus, links, documentId, sizes]);
  const edges = useMemo(() => edgesOf(layout, links), [layout, links]);
  const [rest, setRest] = useState<Viewport>();
  const flyTo = useCallback((id: string) => setFocus({ level: "element", id }), []);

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
    const step = (by: 1 | -1) => { event.preventDefault(); if (view) move(old => stepFocus(layout, old, by, view)); };
    if (event.key === "ArrowRight" || event.key === "ArrowDown") step(1);
    else if (event.key === "ArrowLeft" || event.key === "ArrowUp") step(-1);
    else if (event.key === "Home") { event.preventDefault(); move(old => ({ ...old, level: "note" })); }
    else if (event.key === "-" || event.key === "PageUp") { event.preventDefault(); move(old => zoomFocus(layout, old, true)); }
    else if (event.key === "+" || event.key === "=" || event.key === "PageDown") { event.preventDefault(); move(old => zoomFocus(layout, old, false)); }
    else if (event.key === "Escape" || event.key === "Enter") { event.preventDefault(); event.stopPropagation(); close(); }
  };

  const floor = view ? minZoom(layout.world, view) : 0.05;
  return <FlyContext.Provider value={flyTo}><div ref={shell} className="explode-view" role="region" aria-label={t("Exploded note")} tabIndex={-1} onKeyDown={keys}
    data-level={focus.level} data-focus={focus.level === "element" ? focus.id : focus.level === "section" ? `s:${focus.section}` : "note"}
    data-zoom={rest ? rest.zoom.toFixed(4) : undefined} data-camera={rest ? `${rest.x.toFixed(2)} ${rest.y.toFixed(2)} ${rest.zoom.toFixed(4)}` : undefined} data-side-mode={side} data-ready={measured && !!view || undefined}>
    <header className="explode-bar">
      <button type="button" onClick={() => move(old => ({ ...old, level: "note" }))} aria-pressed={focus.level === "note"} title={t("Whole note")}><MapIcon size={14} />{t("Whole note")}</button>
      <button type="button" data-explode-side onClick={() => setSide(old => { const next = nextSideMode(old); try { localStorage.setItem(sideKey, next); } catch { /* the dial still holds for this view */ } return next; })}
        title={t(sideLabel[side])}><Columns2 size={14} />{t(sideLabel[side])}</button>
      <p className="explode-hint">{t("Arrows step, wheel zooms between stops, Esc returns to the page")}</p>
      <button type="button" onClick={close} aria-label={t("Back to the page")} title={t("Back to the page")}><X size={15} /></button>
    </header>
    <ReactFlow<ExplodeNode> nodes={nodes} edges={edges} nodeTypes={nodeTypes} onNodesChange={onNodesChange}
      connectionMode={ConnectionMode.Loose}
      onNodeClick={(_, node) => setFocus(node.type === "section" ? { level: "section", section: (node.data as SectionNode["data"]).section.index } : { level: "element", id: node.id })}
      onEdgeClick={(_, edge) => {
        const link = (edge.data as { link?: InkLinkInput } | undefined)?.link;
        if (link) flyTo(otherLinkEnd(link, focus.id));
      }}
      nodesDraggable={false} nodesConnectable={false} elementsSelectable={false} nodesFocusable={false} edgesFocusable={false}
      panOnDrag={false} panOnScroll={false} zoomOnScroll={false} zoomOnPinch={false} zoomOnDoubleClick={false} preventScrolling
      minZoom={floor} maxZoom={explodeSizes.maxZoom}
      defaultViewport={{ x: 0, y: 0, zoom: 1 }} proOptions={{ hideAttribution: true }} />
  </div></FlyContext.Provider>;
}

// The note pulled apart beside its Glass artefacts; Esc folds it back onto the page at the part in view.
export default function ExplodeView(props: { parts: readonly PartInput[]; artefacts: readonly ArtefactInput[]; links?: readonly InkLinkInput[]; documentId: string; start?: number; onClose(line?: number): void }) {
  return <ReactFlowProvider><Exploded {...props} /></ReactFlowProvider>;
}
