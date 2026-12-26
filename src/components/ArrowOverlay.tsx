import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { arrowColors, arrowEndKey, arrowHeads, arrowStyles, type ArrowBend, type ArrowColor, type ArrowEnd, type ArrowStyle } from "../../shared/glass-marks.mjs";
import { arrowDistanceOpacity, arrowPath, bendOf, depthAt, edgePoint, headPath, type ArrowMark, type ArrowRoute, type ArrowSnap, type Box, type EndMark, type Jump, type Point, jumpFor } from "../glass/arrow-model";
import { t } from "../i18n";
import { ScanEye, Trash2, X } from "lucide-react";
import "./arrows.css";

export interface Hit { end: ArrowEnd; box: EndMark; name: string; point?: Point; word?: Box; snap?: ArrowSnap }

interface Props {
  routes: readonly ArrowRoute[];
  arrows: readonly ArrowMark[];
  selected?: string;
  view: { top: number; height: number; width: number; page: number };
  names: Record<string, { from: string; to: string }>;
  tool: boolean;
  style: ArrowStyle;
  color: ArrowColor;
  scroller: HTMLElement;
  hitTest(x: number, y: number, known?: DOMRect): Hit | undefined;
  onCreate(from: ArrowEnd, to: ArrowEnd): void;
  onSelect(id?: string): void;
  onDelete(id: string): void;
  onUpdate(id: string, patch: Partial<ArrowMark>): void;
  onMissing(): void;
}

// One place names each style, so the palette and the selected-arrow tools say the same thing.
export function arrowStyleInfo(style: ArrowStyle): { glyph: string; label: string; title: string } {
  if (style === "curved") return { glyph: "⌒", label: t("Curved arrow"), title: t("Curved arrow: bends between its two ends; drag its middle handle to reshape the curve") };
  if (style === "u") return { glyph: "◡", label: t("U arrow"), title: t("U arrow: dips under the words like a slur; drag its handle up or down to set the depth") };
  if (style === "c") return { glyph: "⊏", label: t("C arrow"), title: t("C arrow: runs down the margin beside rows or paragraphs; drag its handle to pick the side") };
  return { glyph: "╱", label: t("Straight arrow"), title: t("Straight arrow: a direct line between its two ends; drag its middle handle to add a corner") };
}

const colorOf = (color: ArrowColor) => color === "red" ? "#cf3b32" : color === "blue" ? "#2f6fb5" : color === "green" ? "#2f9e5f" : "var(--ink, #333)";

const ArrowPaths = memo(function ArrowPaths({ routes, arrows, selected, onSelect, onDelete, onFly }: Pick<Props, "routes" | "arrows" | "selected" | "onSelect" | "onDelete"> & { onFly(point: Point): void }) {
  const byId = new Map(arrows.map(arrow => [arrow.id, arrow]));
  return <svg className="glass-arrow-paths" aria-label={t("Glass arrows")} data-glass-layer="notes">
    {routes.map(route => {
      const arrow = byId.get(route.id);
      if (!arrow) return null;
      const on = selected === route.id;
      const opacity = on ? 1 : arrowDistanceOpacity(route.from, route.to);
      return <g key={route.id} data-arrow={route.id} data-selected={on || undefined} data-arrow-opacity={opacity} className="glass-arrow" style={{ color: colorOf(arrow.color), opacity }}>
        {on && <path className="glass-arrow-halo" d={route.d} />}
        <path className="glass-arrow-line" data-arrow-path={route.id} d={route.d} role="button" tabIndex={0}
          aria-label={arrow.label ? t("Arrow, {{label}}", { label: arrow.label }) : t("Arrow")}
          onPointerDown={event => { event.stopPropagation(); onSelect(route.id); }}
          onKeyDown={event => {
            if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onSelect(route.id); }
            else if (event.key === "Delete" || event.key === "Backspace") { event.preventDefault(); event.stopPropagation(); onDelete(route.id); }
          }} />
        {route.head && <path className="glass-arrow-head" data-arrow-head={route.id} d={route.head}
          fill={route.filled ? "currentColor" : "none"} stroke={route.filled ? "none" : "currentColor"}
          strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" pointerEvents="none" />}
        <circle className="glass-arrow-end" data-arrow-end="from" data-arrow-link={route.id} cx={route.from.x} cy={route.from.y} r={6}
          role="button" tabIndex={0} aria-label="Fly to arrow target"
          onPointerDown={event => { event.stopPropagation(); onFly(route.to); }}
          onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onFly(route.to); } }} />
        <circle className="glass-arrow-end" data-arrow-end="to" data-arrow-link={route.id} cx={route.to.x} cy={route.to.y} r={6}
          role="button" tabIndex={0} aria-label="Fly to arrow start"
          onPointerDown={event => { event.stopPropagation(); onFly(route.from); }}
          onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onFly(route.from); } }} />
        {arrow.label && <text className="glass-arrow-label" data-arrow-label-text={route.id} x={route.label.x} y={route.label.y}
          textAnchor="middle" dominantBaseline="middle" pointerEvents="none">{arrow.label}</text>}
      </g>;
    })}
  </svg>;
});

function ArrowJumps({ routes, view, names, scroller }: Pick<Props, "routes" | "view" | "names" | "scroller">) {
  const chips: { route: ArrowRoute; jump: Jump }[] = [];
  for (const route of routes) {
    const jump = jumpFor(view, route);
    if (jump) chips.push({ route, jump });
  }
  return <>{chips.map(({ route, jump }) => {
    const far = jump.far === "to" ? route.to : route.from;
    const ends = names[route.id];
    const name = (jump.far === "to" ? ends?.to : ends?.from) ?? "";
    return <button type="button" key={route.id} className="glass-arrow-jump" data-arrow-jump={route.id} data-direction={jump.direction} data-glass-layer="notes"
      style={{ left: `${clamp(jump.point.x, 12, Math.max(12, view.width - 12))}px`,
        top: `${jump.direction === "up" ? view.top + 12 : view.top + view.height - 70}px` }}
      title={name ? t("Jump to {{label}}", { label: name }) : t("Jump to the other end")}
      aria-label={name ? t("Jump to {{label}}", { label: name }) : t("Jump to the other end")}
      onClick={() => scroller.scrollTo({ top: Math.max(0, far.y - 120), behavior: "smooth" })}>
      <span aria-hidden="true">{glyph(jump.direction)}</span>{name || t("the other end")}</button>;
  })}</>;
}

type ArrowLook = Pick<ArrowMark, "style" | "color" | "head">;

// One row above the tool menu: it changes the picked arrow, or sets up the next one when none is picked.
export function ArrowRow({ arrow, next, box, onNext, onUpdate, onDelete, onClose, onXray }: {
  arrow?: ArrowMark; next: ArrowLook; box: React.Ref<HTMLDivElement>;
  onNext(look: Partial<ArrowLook>): void; onUpdate: Props["onUpdate"]; onDelete: Props["onDelete"]; onClose(): void; onXray(id: string): void;
}) {
  const look = arrow ?? next;
  const set = (patch: Partial<ArrowLook>) => arrow ? onUpdate(arrow.id, patch) : onNext(patch);
  return <div className="glass-palette glass-tool-row" ref={box} role="group" aria-label={t(arrow ? "This arrow" : "Next arrow")}
    data-glass-palette="arrow" data-arrow-tools={arrow?.id}>
    <p className="glass-tool-line" data-arrow-line><b>{t(arrow ? "This arrow" : "Next arrow")}</b>{!arrow && <> {t("Drag from a word, corner, edge or any spot to another; the far end scrolls into view.")}</>}</p>
    <div className="glass-palette-row">
      <span className="glass-tool-group" role="group" aria-label={t("Shape")}>{arrowStyles.map(style => <button type="button" key={style} data-arrow-style={style} aria-pressed={look.style === style}
        aria-label={arrowStyleInfo(style).label} title={arrowStyleInfo(style).title} onClick={() => set({ style })}>{arrowStyleInfo(style).glyph}</button>)}</span>
      <span className="glass-tool-group" role="group" aria-label={t("Colour")}>{arrowColors.map(color => <button type="button" key={color} data-arrow-colour={color} data-arrow-pick-colour={color} aria-pressed={look.color === color}
        aria-label={t("{{color}} arrow", { color: t(color) })} title={t("{{color}} arrow", { color: t(color) })} className="glass-arrow-swatch" style={{ color: colorOf(color) }}
        onClick={() => set({ color })}>●</button>)}</span>
      <span className="glass-tool-group" role="group" aria-label={t("Head")}>{arrowHeads.map(head => <button type="button" key={head} data-arrow-head-shape={head} data-arrow-pick-head={head} aria-pressed={look.head === head}
        aria-label={t("{{shape}} head", { shape: t(head) })} title={t("{{shape}} head", { shape: t(head) })} onClick={() => set({ head })}>{head === "solid" ? "▸" : head === "open" ? "›" : "—"}</button>)}</span>
      {arrow && <span className="glass-tool-group">
        <ArrowLabel key={arrow.id} arrow={arrow} onUpdate={onUpdate} />
        <button type="button" data-glass-xray-open={arrow.id} aria-haspopup="dialog" title={t("X-ray: exactly what the agent will see")} onClick={() => onXray(arrow.id)}><ScanEye size={14} aria-hidden="true" /> {t("X-ray")}</button>
        <button type="button" data-arrow-delete aria-label={t("Delete arrow")} title={t("Delete arrow")} onClick={() => onDelete(arrow.id)}><Trash2 size={14} aria-hidden="true" /></button>
        <button type="button" aria-label={t("Close arrow tools")} title={t("Close")} onClick={onClose}><X size={14} aria-hidden="true" /></button>
      </span>}
    </div>
  </div>;
}

function ArrowLabel({ arrow, onUpdate }: { arrow: ArrowMark; onUpdate: Props["onUpdate"] }) {
  const [draft, setDraft] = useState({ source: arrow.label, label: arrow.label });
  if (draft.source !== arrow.label) setDraft({ source: arrow.label, label: arrow.label });
  const { label } = draft;
  const setLabel = (label: string) => setDraft({ source: arrow.label, label });
  // Enter and Escape settle the edit themselves; the blur they cause must not save again.
  const settled = useRef(false);
  const commit = () => { if (!settled.current && label !== arrow.label) onUpdate(arrow.id, { label }); };
  // A press on the page or on another arrow takes this field away before its blur can save.
  const leave = useRef(commit);
  useLayoutEffect(() => { leave.current = commit; });
  useLayoutEffect(() => () => leave.current(), []);
  return <input className="glass-arrow-label-input" aria-label={t("Arrow label")} placeholder={t("Label")} value={label} maxLength={240} data-arrow-label
    onChange={event => setLabel(event.target.value)} onBlur={commit}
    onKeyDown={event => {
      if (event.key !== "Enter" && event.key !== "Escape") return;
      event.preventDefault();
      if (event.key === "Enter") commit(); else setLabel(arrow.label);
      settled.current = true;
      event.currentTarget.blur();
      settled.current = false;
    }} />;
}

type Drag =
  | { from: ArrowEnd; box: EndMark; origin: Point; point?: Point }
  | { end: "from" | "to"; route: ArrowRoute; arrow: ArrowMark; line: SVGPathElement | null; head: SVGPathElement | null }
  | { shape: "bend" | "insert" | "depth"; index: number; route: ArrowRoute; arrow: ArrowMark; line: SVGPathElement | null; head: SVGPathElement | null;
      origin: Point; patch?: Pick<ArrowMark, "bends" | "depth"> };

// Excalidraw-style handles: each bend point, a midpoint on every segment that adds a point, or the U/C depth.
function shapeHandles(arrow: ArrowMark, route: ArrowRoute): { shape: "bend" | "insert" | "depth"; index: number; point: Point }[] {
  if (arrow.style === "u" || arrow.style === "c") return [{ shape: "depth", index: 0, point: route.label }];
  const points = [route.from, ...route.bends, route.to];
  const inserts = route.bends.length >= 8 ? [] : route.bends.length
    ? points.slice(1).map((point, index) => ({ shape: "insert" as const, index, point: { x: (points[index].x + point.x) / 2, y: (points[index].y + point.y) / 2 } }))
    : [{ shape: "insert" as const, index: 0, point: arrowPath(route.from, route.to, arrow.style).mid }];
  return [...route.bends.map((point, index) => ({ shape: "bend" as const, index, point })), ...inserts];
}

function reshape(state: Extract<Drag, { shape: string }>, at: Point): Pick<ArrowMark, "bends" | "depth"> {
  const { arrow, route } = state;
  if (state.shape === "depth") return { depth: depthAt(arrow.style, route.from, route.to, route.span, at) };
  const bends: ArrowBend[] = [...(arrow.bends ?? [])], bend = bendOf(route.from, route.to, at);
  if (state.shape === "insert") bends.splice(state.index, 0, bend);
  else bends[state.index] = bend;
  return { bends: bends.slice(0, 8) };
}

export default function ArrowOverlay(props: Props) {
  const { routes, arrows, selected, view, names, tool, style, color, scroller, hitTest, onCreate, onSelect, onDelete, onUpdate, onMissing } = props;
  const root = useRef<HTMLDivElement>(null);
  const preview = useRef<SVGPathElement>(null), previewHead = useRef<SVGPathElement>(null), snap = useRef<HTMLDivElement>(null);
  const snapWord = useRef<HTMLDivElement>(null), snapPoint = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | undefined>(undefined), last = useRef<Point | undefined>(undefined), frame = useRef<number | undefined>(undefined);
  const live = useRef({ hitTest, onCreate, onUpdate, onSelect, onDelete, onMissing, scroller, arrows, style, color, tool });
  useLayoutEffect(() => {
    live.current = { hitTest, onCreate, onUpdate, onSelect, onDelete, onMissing, scroller, arrows, style, color, tool };
  }, [hitTest, onCreate, onUpdate, onSelect, onDelete, onMissing, scroller, arrows, style, color, tool]);
  const arrow = arrows.find(item => item.id === selected), route = routes.find(item => item.id === selected);

  const showSnap = useCallback((hit: Hit | undefined) => {
    const element = snap.current, word = snapWord.current, dot = snapPoint.current;
    if (!element || !word || !dot) return;
    if (!hit) { element.hidden = true; word.hidden = true; dot.hidden = true; return; }
    element.hidden = false;
    element.style.left = `${hit.box.x}px`;
    element.style.top = `${hit.box.y}px`;
    element.style.width = `${hit.box.width}px`;
    element.style.height = `${hit.box.height}px`;
    element.dataset.arrowSnapName = hit.name;
    word.hidden = !hit.word;
    if (hit.word) {
      word.style.left = `${hit.word.x}px`;
      word.style.top = `${hit.word.y}px`;
      word.style.width = `${hit.word.width}px`;
      word.style.height = `${hit.word.height}px`;
    }
    dot.hidden = !hit.point;
    if (hit.point) {
      dot.style.left = `${hit.point.x}px`;
      dot.style.top = `${hit.point.y}px`;
      dot.dataset.arrowSnap = hit.snap ?? "free";
    }
  }, []);

  useEffect(() => { if (!tool && !drag.current) showSnap(undefined); }, [tool, showSnap]);

  const drawPreview = useCallback((at: Point) => {
    const state = drag.current;
    if (!state || !("box" in state)) return;
    const start = state.box, current = live.current;
    const path = arrowPath(state.point ?? edgePoint(start, at), at, current.style);
    preview.current?.setAttribute("d", path.d);
    previewHead.current?.setAttribute("d", headPath(path.end, path.angle, "solid"));
    preview.current?.style.setProperty("stroke", colorOf(current.color));
    previewHead.current?.style.setProperty("fill", colorOf(current.color));
  }, []);

  const local = useCallback((clientX: number, clientY: number): Point => {
    const rect = root.current?.getBoundingClientRect();
    return rect ? { x: clientX - rect.left, y: clientY - rect.top } : { x: clientX, y: clientY };
  }, []);

  const redrawEnd = useCallback((state: Extract<Drag, { end: string }>, at: Point) => {
    const other = state.end === "from" ? state.route.to : state.route.from;
    const start = state.end === "from" ? at : other, finish = state.end === "from" ? other : at;
    const path = arrowPath(start, finish, state.arrow.style, { bends: state.arrow.bends, depth: state.arrow.depth, span: state.route.span });
    state.line?.setAttribute("d", path.d);
    state.head?.setAttribute("d", headPath(path.end, path.angle, state.arrow.head));
  }, []);

  useEffect(() => {
    let scrollTime: number | undefined, zoneRect: DOMRect | undefined, pageRect: DOMRect | undefined, rectFor: Drag | undefined;
    const step = (time: number) => {
      frame.current = undefined;
      const point = last.current, state = drag.current;
      last.current = undefined;
      if (!point) return;
      const current = live.current;
      // Before a press the arrow tool shows where an end would land: box, corners, word, spot.
      if (!state) { if (current.tool) showSnap(current.hitTest(point.x, point.y)); return; }
      // One layout read per frame: the zone and page rects only move when this drag scrolls.
      if (rectFor !== state) { rectFor = state; pageRect = undefined; zoneRect = undefined; }
      const rect = zoneRect ??= current.scroller.getBoundingClientRect();
      const zone = 52;
      const direction = point.y < rect.top + zone ? -1 : point.y > rect.bottom - zone ? 1 : 0;
      if (direction) {
        const delta = Math.min(64, Math.max(0, time - (scrollTime ?? time - 16.7)));
        current.scroller.scrollBy(0, direction * delta * 1.1);
        zoneRect = undefined;
        pageRect = undefined;
        scrollTime = time;
        last.current = point;
        frame.current = requestAnimationFrame(step);
      } else scrollTime = undefined;
      // The product's own work for this frame: hit test, geometry and the two path writes.
      const own = performance.now();
      const pageBox = pageRect ??= root.current?.getBoundingClientRect();
      const raw = pageBox ? { x: point.x - pageBox.left, y: point.y - pageBox.top } : { x: point.x, y: point.y };
      if ("shape" in state) {
        state.patch = reshape(state, raw);
        const path = arrowPath(state.route.from, state.route.to, state.arrow.style, { ...state.patch, span: state.route.span });
        state.line?.setAttribute("d", path.d);
        state.head?.setAttribute("d", headPath(path.end, path.angle, state.arrow.head));
        return;
      }
      const hit = current.hitTest(point.x, point.y, pageBox);
      const at = hit?.point ?? raw;
      if ("end" in state) redrawEnd(state, at);
      else drawPreview(at);
      showSnap(hit);
      document.documentElement.dataset.glassArrowMs = (performance.now() - own).toFixed(2);
    };
    const move = (event: PointerEvent) => {
      if (!drag.current && !live.current.tool) return;
      last.current = { x: event.clientX, y: event.clientY };
      if (frame.current === undefined) frame.current = requestAnimationFrame(step);
    };
    const cancel = () => {
      const state = drag.current;
      drag.current = undefined;
      last.current = undefined;
      scrollTime = undefined;
      if (frame.current !== undefined) cancelAnimationFrame(frame.current);
      frame.current = undefined;
      showSnap(undefined);
      preview.current?.setAttribute("d", "");
      previewHead.current?.setAttribute("d", "");
      if (state && ("end" in state || "shape" in state)) {
        state.line?.setAttribute("d", state.route.d);
        state.head?.setAttribute("d", state.route.head ?? "");
      }
    };
    const finish = (event: PointerEvent) => {
      const state = drag.current;
      if (!state) return;
      const current = live.current;
      if ("shape" in state) {
        const moved = Math.hypot(event.clientX - state.origin.x, event.clientY - state.origin.y) >= 3;
        const pageBox = root.current?.getBoundingClientRect();
        const at = pageBox ? { x: event.clientX - pageBox.left, y: event.clientY - pageBox.top } : { x: event.clientX, y: event.clientY };
        cancel();
        if (moved) current.onUpdate(state.arrow.id, reshape(state, at));
        return;
      }
      const hit = current.hitTest(event.clientX, event.clientY);
      cancel();
      if (!hit) return;
      if ("end" in state) {
        const mark = current.arrows.find(item => item.id === state.arrow.id);
        const other = state.end === "from" ? mark?.to : mark?.from;
        if (mark && !sameEnd(hit.end, other)) current.onUpdate(mark.id, state.end === "from" ? { from: hit.end } : { to: hit.end });
      } else if (Math.hypot(event.clientX - state.origin.x, event.clientY - state.origin.y) >= 8) {
        current.onCreate(state.from, hit.end);
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", cancel);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", cancel);
      if (frame.current) cancelAnimationFrame(frame.current);
    };
  }, [drawPreview, local, redrawEnd, showSnap]);

  const begin = (state: Drag) => {
    drag.current = state;
    last.current = undefined;
    if ("box" in state) showSnap({ end: state.from, box: state.box, name: "", point: state.point });
  };

  const startCreate = (event: React.PointerEvent) => {
    if (event.button !== 0) return;
    const hit = hitTest(event.clientX, event.clientY);
    if (!hit) { onMissing(); return; }
    event.preventDefault();
    begin({ from: hit.end, box: hit.box, origin: { x: event.clientX, y: event.clientY }, ...(hit.point ? { point: hit.point } : {}) });
  };

  const startEnd = (end: "from" | "to") => (event: React.PointerEvent) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    if (!route || !arrow || !root.current) return;
    begin({ route, arrow, end,
      line: root.current.querySelector(`[data-arrow-path="${route.id}"]`),
      head: root.current.querySelector(`[data-arrow-head="${route.id}"]`) });
  };

  const startShape = (shape: "bend" | "insert" | "depth", index: number) => (event: React.PointerEvent) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    if (!route || !arrow || !root.current) return;
    begin({ route, arrow, shape, index, origin: { x: event.clientX, y: event.clientY },
      line: root.current.querySelector(`[data-arrow-path="${route.id}"]`),
      head: root.current.querySelector(`[data-arrow-head="${route.id}"]`) });
  };

  const dropBend = (index: number) => {
    if (!arrow?.bends) return;
    onUpdate(arrow.id, { bends: arrow.bends.filter((_, item) => item !== index) });
  };

  const flyTo = useCallback((point: Point) => {
    scroller.scrollTo({ top: Math.max(0, point.y - 120), behavior: "smooth" });
  }, [scroller]);

  return <div className="glass-arrow-overlay" ref={root} data-glass-arrows style={{ height: `${view.page}px` }}>
    <ArrowPaths routes={routes} arrows={arrows} selected={selected} onSelect={onSelect} onDelete={onDelete} onFly={flyTo} />
    <ArrowJumps routes={routes} view={view} names={names} scroller={scroller} />
    <div className="glass-arrow-snap" ref={snap} hidden>
      {["0 0", "50% 0", "100% 0", "0 50%", "50% 50%", "100% 50%", "0 100%", "50% 100%", "100% 100%"].map(spot => {
        const [left, top] = spot.split(" ");
        return <i key={spot} className="glass-arrow-snap-spot" style={{ left, top }} />;
      })}
    </div>
    <div className="glass-arrow-snap-word" ref={snapWord} hidden />
    <div className="glass-arrow-snap-point" ref={snapPoint} hidden />
    {selected && route && ["from", "to"].map(end => {
      const point = end === "from" ? route.from : route.to;
      return <button type="button" key={end} className="glass-arrow-handle" data-arrow-handle={end}
        aria-label={t(end === "from" ? "Move the start of the arrow" : "Move the end of the arrow")} title={t("Drag to re-attach")}
        style={{ left: `${point.x}px`, top: `${point.y}px` }} onPointerDown={startEnd(end as "from" | "to")} />;
    })}
    {arrow && route && shapeHandles(arrow, route).map(({ shape, index, point }) =>
      <button type="button" key={`${shape}-${index}`} className="glass-arrow-handle glass-arrow-bend" data-arrow-shape-handle={shape} data-arrow-shape-index={index}
        aria-label={shape === "depth" ? t("Move the arrow's dip") : shape === "bend" ? t("Move this bend") : t("Drag to bend the arrow here")}
        title={shape === "depth" ? t("Drag to set how far the arrow dips and on which side") : shape === "bend" ? t("Drag to move this bend; double-click or Delete removes it") : t("Drag to bend the arrow here")}
        style={{ left: `${point.x}px`, top: `${point.y}px` }} onPointerDown={startShape(shape, index)}
        onDoubleClick={shape === "bend" ? () => dropBend(index) : undefined}
        onKeyDown={shape === "bend" ? event => { if (event.key === "Delete" || event.key === "Backspace") { event.preventDefault(); dropBend(index); } } : undefined} />)}
    <svg className="glass-arrow-preview" aria-hidden="true" style={{ height: `${view.page}px` }}><path ref={preview} /><path ref={previewHead} fill="currentColor" stroke="none" /></svg>
    {tool && <div className="glass-arrow-surface" data-glass-arrow-surface role="region" aria-label={t("Drag from one paragraph or sticker to another")}
      style={{ top: 0, height: `${Math.max(view.page, view.top + view.height)}px` }} onPointerDown={startCreate}
      onPointerLeave={() => { if (!drag.current) showSnap(undefined); }} />}
  </div>;
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

function glyph(direction: "up" | "down") {
  return direction === "up" ? "↑" : "↓";
}

function sameEnd(left: ArrowEnd, right: ArrowEnd | undefined) {
  return !!right && arrowEndKey(left) === arrowEndKey(right);
}
