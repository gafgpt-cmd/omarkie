import { memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { EditorHandle } from "../editor/MarkdownEditor";
import { liveBlocks } from "../glass/anchor-map";
import type { GlassMagnet } from "../glass/glass-model";
import { holdInk } from "../glass/ink-in-hand";
import { takeOut } from "../glass/take-out";
import { dragWords, type WordDrag } from "../glass/word-drag";
import { paintHighlights } from "../highlight-style";
import type { HighlightPresetId } from "../../shared/highlight-colours.mjs";
import {
  inkFields, inkStrokeFromMagnet, liveBoxes, newInkId, placeInk, splitStroke,
  type InkPart, type InkPlacement, type InkSample, type InkStroke,
} from "../glass/ink-model";
import { biteRuns, boxPart, drawsPointer, inkPath, pressureOf, type InkTool } from "../../shared/ink-core.mjs";
import "./glass.css";

// The pencil. Strokes live in the journal like any magnet, split per element box, drawn on
// a content-anchored SVG; the pointer surface and the in-progress stroke are viewport-fixed,
// so a stroke can start anywhere on the page and still land on the content under it.
type InkMode = InkTool | "eraser";
export interface InkApi {
  remove(id: string): void; restore(stroke: InkStroke): void;
  setFields(id: string, fields: Record<string, unknown>): void;
  pngOf(id: string): string | null;
}
export interface InkPick { stroke: InkStroke; rect: { x: number; y: number; width: number; height: number } }

type InkEdit = { type: "del"; id: string } | { type: "set"; id: string; after: InkPart[] };

// The stroke keeps the ink it was pressed with: a tool or a colour picked before the release belongs to the next one.
interface Pending { pointerId: number; points: InkSample[]; historyGroup: string; straight: boolean; line: boolean; note?: string;
  tool: InkMode; color: string; size: number; eraser: "bite" | "stroke"; sheet?: HTMLElement; words?: { colour: HighlightPresetId; drag: WordDrag } }

// One straight line from the press to the pointer, in 45° steps, sampled every few pixels so it splits across paragraphs
// like any stroke. Pulling back a little shortens the line; a swipe there and back ends near its start and keeps its reach.
function straightLine(points: readonly InkSample[]): InkSample[] {
  const start = points[0], reach = (point: InkSample) => Math.hypot(point.x - start.x, point.y - start.y);
  const far = points.reduce((best, point) => reach(point) > reach(best) ? point : best);
  const end = reach(points.at(-1)!) < reach(far) / 4 ? far : points.at(-1)!;
  const step = Math.PI / 4, angle = Math.round(Math.atan2(end.y - start.y, end.x - start.x) / step) * step;
  const length = (end.x - start.x) * Math.cos(angle) + (end.y - start.y) * Math.sin(angle);
  const count = Math.max(1, Math.ceil(Math.abs(length) / 6));
  return Array.from({ length: count + 1 }, (_, index) => ({
    x: start.x + Math.cos(angle) * length * index / count, y: start.y + Math.sin(angle) * length * index / count, pressure: start.pressure,
  }));
}
const drawnPoints = (gesture: Pending) => gesture.straight && gesture.points.length > 1 ? straightLine(gesture.points) : gesture.points;

const eraserRadius = 14;

// What lies under the drawing surface, which covers the whole window.
const underSurface = (surface: Element, x: number, y: number) =>
  document.elementsFromPoint(x, y).find(element => element !== surface);

const sampleOf = (event: PointerEvent | React.PointerEvent): InkSample => ({
  x: event.clientX, y: event.clientY, pressure: pressureOf(event.pointerType || "mouse", event.pressure),
});

// Untrusted events (tests, some remote desktops) report no coalesced samples; the event itself is one.
const coalesced = (event: PointerEvent) => {
  const samples = event.getCoalescedEvents?.() ?? [];
  return samples.length ? samples : [event];
};

// Keeps only points that actually move: a resting finger must not flood the journal.
function appendSample(points: InkSample[], sample: InkSample) {
  const last = points.at(-1);
  if (last && Math.hypot(sample.x - last.x, sample.y - last.y) < 1.2 && Math.abs(sample.pressure - last.pressure) < 0.05) return;
  points.push(sample);
}

const inkPoints = (points: readonly InkSample[]) => points.map(point => [point.x, point.y, point.pressure] as [number, number, number]);

const InkBitmap = memo(function InkBitmap({ x, y, width, height, left, top, color, d, parts }: {
  x: number; y: number; width: number; height: number; left: number; top: number; color: string; d: string; parts: number;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const ratio = Math.min(window.devicePixelRatio, 2);
  useLayoutEffect(() => {
    const element = canvas.current, ctx = element?.getContext("2d");
    if (!element || !ctx) return;
    const path = new Path2D(d);
    const paint = () => {
      ctx.resetTransform();
      ctx.clearRect(0, 0, element.width, element.height);
      ctx.setTransform(ratio, 0, 0, ratio, -left * ratio, -top * ratio);
      ctx.fillStyle = getComputedStyle(element).color;
      ctx.fill(path);
    };
    paint();
    const theme = new MutationObserver(paint);
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ["data-appearance"] });
    return () => theme.disconnect();
  }, [d, left, top, width, height, ratio, color]);
  return <foreignObject x={x + left} y={y + top} width={width} height={height} data-ink-batch={parts}>
    <canvas ref={canvas} width={Math.ceil(width * ratio)} height={Math.ceil(height * ratio)}
      className="glass-ink-bitmap" data-ink-colour={color} style={{ width, height, "--glass-ink-color": color } as React.CSSProperties} />
  </foreignObject>;
});

function bitmapBounds(placed: readonly InkPlacement[], start: number, end: number) {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (let i = start; i < end; i++) {
    const { points, stroke: { size } } = placed[i];
    for (const [x, y] of points) {
      left = Math.min(left, x - size); top = Math.min(top, y - size);
      right = Math.max(right, x + size); bottom = Math.max(bottom, y + size);
    }
  }
  left = Math.floor(left); top = Math.floor(top);
  const width = Math.ceil(right) - left, height = Math.ceil(bottom) - top;
  if (width > 0 && height > 0 && width <= 2048 && height <= 2048 && width * height <= 262144)
    return { left, top, width, height };
}

const InkPaths = memo(function InkPaths({ placed, pathOf }: { placed: InkPlacement[]; pathOf: (placement: InkPlacement) => string }) {
  const children = [];
  for (let i = 0; i < placed.length;) {
    const first = placed[i], { tool, color, id } = first.stroke;
    const transform = `translate(${first.x} ${first.y})`;
    let end = i + 1;
    if (tool === "pen") {
      while (end < placed.length) {
        const next = placed[end];
        if (next.stroke.tool !== tool || next.stroke.color !== color || next.x !== first.x || next.y !== first.y) break;
        end++;
      }
    }
    // Keep dense settled pen ink in a bounded bitmap; transparent marks retain SVG paint order.
    const bounds = end - i >= 64 ? bitmapBounds(placed, i, end) : undefined;
    if (bounds) {
      const outlines = [];
      for (let j = i; j < end; j++) outlines.push(pathOf(placed[j]));
      children.push(<InkBitmap key={`batch:${id}:${first.part}`} x={first.x} y={first.y} {...bounds}
        d={outlines.join(" ")} parts={end - i} color={color} />);
    } else for (let j = i; j < end; j++) {
      const placement = placed[j];
      children.push(<path key={`${placement.stroke.id}:${placement.part}`} d={pathOf(placement)} transform={transform}
        data-ink={placement.stroke.id} data-ink-part={placement.part} data-ink-tool={tool} data-ink-colour={color}
        data-ink-box={placement.stroke.parts[placement.part]?.box.kind ?? "block"}
        fill={color} fillOpacity={tool === "highlighter" ? 0.42 : 1}
        style={{ mixBlendMode: tool === "highlighter" ? "multiply" : "normal" }} />);
    }
    i = end;
  }
  return children;
});

export type GlassInkProps = Parameters<typeof GlassInk>[0];

export default function GlassInk({ editor, root, note, tool, color, size, eraser, straight, words, onWords, api, onNotice, onStroke, onSheetStroke, onSheetErase, ocr, ocrMiss = "Click an ink stroke to read it.", onOcrPick, magnets, send, deleteMark, reloadInk, saved, locked = false, onStart }: {
  editor(): EditorHandle | undefined;
  root: HTMLElement;
  note?: string;
  tool: InkMode | null;
  color: string;
  size: number;
  eraser: "bite" | "stroke";
  straight: boolean;
  // Set while the Highlighter colours the words themselves: the drag is handed over as a range and leaves no ink.
  words?: HighlightPresetId;
  // Resolves once the highlight is kept and drawn, with the reason when it was refused. `leaving`: kept is enough, for the page is going.
  onWords?(range: Range, colour: HighlightPresetId, leaving?: boolean): Promise<string | undefined>;
  api?: { current: InkApi | null };
  onNotice?(text: string): void;
  onStroke?(stroke: InkStroke, points: readonly InkSample[], historyGroup: string): void;
  // Ink begun over an extra page or a clipped page belongs to that page, which would cover it on the note.
  onSheetStroke?(sheet: HTMLElement, stroke: { tool: InkTool; color: string; size: number }, points: readonly InkSample[], historyGroup: string): void;
  onSheetErase?(sheet: HTMLElement, point: { x: number; y: number }, radius: number, mode: "bite" | "stroke", historyGroup: string): void;
  ocr?: boolean;
  ocrMiss?: string;
  onOcrPick?(pick: InkPick): void;
  magnets: readonly GlassMagnet[];
  send(request: Record<string, unknown>): Promise<unknown>;
  // Sends the delete, and puts the mark back when the store refuses it.
  deleteMark(id: string, putBack: () => void): void;
  reloadInk(): Promise<unknown> | undefined;
  saved: string;
  locked?: boolean;
  onStart?(historyGroup: string): void;
}) {
  const surface = useRef<HTMLDivElement>(null);
  const ocrSurface = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const live = useRef<SVGPathElement>(null);
  const liveFrame = useRef(0);
  const cursor = useRef<HTMLDivElement>(null);
  const [strokes, setStrokes] = useState<InkStroke[]>([]);
  const [placed, setPlaced] = useState<InkPlacement[]>([]);
  const [orphans, setOrphans] = useState(0);
  const paths = useRef(new WeakMap<InkPart, { tool: InkTool; size: number; width: number; height: number; path: string }>());
  const pending = useRef<Pending | null>(null);
  const [held, setHeld] = useState<{ tool: InkMode; color: string }>();
  const penSeen = useRef(false);
  const drawing = useRef(false);
  const placedRef = useRef<InkPlacement[]>([]);
  const latest = useRef({ strokes, note, tool, color, size, eraser, straight, words, editor, locked });
  const callbacks = useRef({ onNotice, onStroke, onSheetStroke, onSheetErase, onOcrPick, onStart, onWords });
  const reload = useRef(false);
  useLayoutEffect(() => {
    latest.current = { strokes, note, tool, color, size, eraser, straight, words, editor, locked };
    callbacks.current = { onNotice, onStroke, onSheetStroke, onSheetErase, onOcrPick, onStart, onWords };
    placedRef.current = placed;
  }, [strokes, note, tool, color, size, eraser, straight, words, editor, locked, onNotice, onStroke, onSheetStroke, onSheetErase, onOcrPick, onStart, onWords, placed]);

  const measure = useCallback(() => {
    const element = svg.current;
    if (!element) { setPlaced([]); return; }
    const viewport = root.closest<HTMLElement>(".rich-scroller") ?? root;
    const bounds = viewport.getBoundingClientRect();
    const clip = `inset(${Math.max(0, bounds.top)}px ${Math.max(0, innerWidth - bounds.right)}px ${Math.max(0, innerHeight - bounds.bottom)}px ${Math.max(0, bounds.left)}px)`;
    if (surface.current) surface.current.style.clipPath = clip;
    if (ocrSurface.current) ocrSurface.current.style.clipPath = clip;
    const blocks = liveBlocks(latest.current.editor()?.readingContext(), root);
    const origin = element.getBoundingClientRect();
    const result = placeInk(latest.current.strokes, blocks, origin, root);
    setPlaced(result.placed);
    setOrphans(result.orphans);
  }, [root]);

  // A field edit is on screen before the journal echoes it; the echo must not undo it.
  const pendingFields = useRef(new Map<string, { fields: Record<string, unknown>; at: number }>());
  // A fresh stroke is on screen before its add reaches the journal; an older snapshot must not drop it.
  // An entry leaves on echo, refused write, delete, note change or the reload after the stroke; never on a clock.
  const pendingAdds = useRef(new Map<string, { stroke: InkStroke; at: number }>());
  useEffect(() => { pendingAdds.current.clear(); }, [note]);
  useEffect(() => {
    if (drawing.current) { reload.current = true; return; }
    const now = performance.now();
    const echoed = new Set(magnets.map(magnet => magnet.id));
    for (const id of pendingAdds.current.keys()) if (echoed.has(id)) pendingAdds.current.delete(id);
    const unsaved = [...pendingAdds.current.values()].map(add => add.stroke);
    setStrokes((previous) => !previous.length && !magnets.length ? previous : [...magnets.flatMap(magnet => {
      const stroke = inkStrokeFromMagnet(magnet);
      if (!stroke) return [];
      const pending = pendingFields.current.get(stroke.id);
      if (!pending) return [stroke];
      const settled = Object.entries(pending.fields).every(([field, value]) => stroke[field as "tool" | "color" | "size"] === value);
      if (settled || now - pending.at > 4_000) { pendingFields.current.delete(stroke.id); return [stroke]; }
      return [{ ...stroke, ...(pending.fields as Partial<Pick<InkStroke, "tool" | "color" | "size">>) }];
    }), ...unsaved.map(stroke => previous.find(item => item.id === stroke.id) ?? stroke)]);
  }, [magnets]);

  useEffect(() => {
    measure();
  }, [strokes, measure]);

  useEffect(() => {
    const element = svg.current;
    if (!element) return;
    let scheduled = 0;
    const schedule = () => { if (!scheduled) scheduled = requestAnimationFrame(() => { scheduled = 0; measure(); }); };
    const sizes = new ResizeObserver(schedule);
    sizes.observe(root);
    sizes.observe(root.parentElement ?? root);
    const edits = new MutationObserver(() => schedule());
    edits.observe(root, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["style", "data-line"] });
    window.addEventListener("resize", schedule);
    return () => {
      if (scheduled) cancelAnimationFrame(scheduled);
      sizes.disconnect();
      edits.disconnect();
      window.removeEventListener("resize", schedule);
    };
  }, [root, measure]);

  const pathOf = useCallback((placement: InkPlacement) => {
    const { stroke, width, height } = placement, { tool, size } = stroke;
    const part = stroke.parts[placement.part];
    const cached = paths.current.get(part);
    if (cached?.tool === tool && cached.size === size && cached.width === width && cached.height === height) return cached.path;
    const path = inkPath(placement.points, { tool, size });
    paths.current.set(part, { tool, size, width, height, path });
    return path;
  }, []);

  // Rasterise one stroke in black on transparent for the OCR hook, as the canvas already
  // paints it. Client coordinates, so the image is the ink the eye sees, not the page.
  const rasterStroke = useCallback((id: string): string | null => {
    const items = placedRef.current.filter(item => item.stroke.id === id && item.points.length);
    if (!items.length) return null;
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    for (const item of items) {
      const pad = item.stroke.size + 8;
      for (const [x, y] of item.points) {
        left = Math.min(left, item.rect.left + x - pad); top = Math.min(top, item.rect.top + y - pad);
        right = Math.max(right, item.rect.left + x + pad); bottom = Math.max(bottom, item.rect.top + y + pad);
      }
    }
    const width = Math.ceil(right - left), height = Math.ceil(bottom - top);
    if (!(width > 0 && height > 0) || width > 4096 || height > 4096) return null;
    const ratio = 2;
    const canvas = document.createElement("canvas");
    canvas.width = width * ratio; canvas.height = height * ratio;
    const context = canvas.getContext("2d");
    if (!context) return null;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.fillStyle = "#000";
    for (const item of items) {
      context.save();
      context.translate(item.rect.left - left, item.rect.top - top);
      context.fill(new Path2D(pathOf(item)));
      context.restore();
    }
    return canvas.toDataURL("image/png");
  }, [pathOf]);

  // The OCR pick is a click on a stroke: nearest drawn part wins, within a forgiving 18 px.
  const pickAt = useCallback((x: number, y: number): InkPick | undefined => {
    const groups = new Map<string, InkPlacement[]>();
    for (const item of placedRef.current) groups.set(item.stroke.id, [...(groups.get(item.stroke.id) ?? []), item]);
    let best: { stroke: InkStroke; rect: InkPick["rect"]; distance: number } | undefined;
    for (const items of groups.values()) {
      let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity, distance = Infinity;
      for (const item of items) {
        for (let index = 0; index < item.points.length; index++) {
          const px = item.rect.left + item.points[index][0], py = item.rect.top + item.points[index][1];
          left = Math.min(left, px); top = Math.min(top, py); right = Math.max(right, px); bottom = Math.max(bottom, py);
          const previous = item.points[Math.max(0, index - 1)];
          const ax = item.rect.left + previous[0], ay = item.rect.top + previous[1];
          const dx = px - ax, dy = py - ay, length = dx * dx + dy * dy;
          const t = length ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / length)) : 0;
          distance = Math.min(distance, Math.hypot(x - (ax + t * dx), y - (ay + t * dy)));
        }
      }
      const pad = 10;
      const rect = { x: left - pad, y: top - pad, width: Math.max(1, right - left) + pad * 2, height: Math.max(1, bottom - top) + pad * 2 };
      const inside = x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height;
      distance = inside ? Math.min(distance, 8) : distance;
      if (distance <= 18 && (!best || distance < best.distance)) best = { stroke: items[0].stroke, rect, distance };
    }
    return best ? { stroke: best.stroke, rect: best.rect } : undefined;
  }, []);

  useEffect(() => {
    const host = window as unknown as { __omarkieInkPng?: (id: string) => string | null };
    host.__omarkieInkPng = id => rasterStroke(id);
    return () => { delete host.__omarkieInkPng; };
  }, [rasterStroke]);


  const addStroke = useCallback((stroke: InkStroke, historyGroup: string) => {
    pendingAdds.current.set(stroke.id, { stroke, at: performance.now() });
    setStrokes(current => [...current, stroke]);
    void send({ action: "add", magnet: stroke.id, fields: inkFields(stroke), historyGroup }).then(value => {
      if (!value) { pendingAdds.current.delete(stroke.id); setStrokes(current => current.filter(item => item.id !== stroke.id)); }
    });
  }, [send]);

  // A magic gesture may transform or replace its raw stroke; every change keeps the same
  // magnet id so the chip can restore exactly what the hand drew.
  const removeStroke = useCallback((id: string) => {
    pendingAdds.current.delete(id);
    deleteMark(id, takeOut(setStrokes, stroke => stroke.id === id));
  }, [deleteMark]);

  const restoreStroke = useCallback((stroke: InkStroke) => {
    setStrokes(current => current.some(item => item.id === stroke.id) ? current : [...current, stroke]);
    void send({ action: "restore", magnet: stroke.id });
  }, [send]);

  const setStrokeFields = useCallback((id: string, fields: Record<string, unknown>) => {
    const change = { fields, at: performance.now() };
    pendingFields.current.set(id, change);
    setStrokes(current => current.map(stroke => stroke.id === id
      ? { ...stroke, ...(fields as Partial<Pick<InkStroke, "tool" | "color" | "size">>) } : stroke));
    void send({ action: "set", magnet: id, fields }).then(value => {
      if (pendingFields.current.get(id) === change) pendingFields.current.delete(id);
      if (!value) void reloadInk();
    });
  }, [send, reloadInk]);

  const applyEdit = useCallback((op: InkEdit) => {
    const historyGroup = pending.current?.historyGroup;
    if (op.type === "del") {
      setStrokes(current => current.filter(stroke => stroke.id !== op.id));
      void send({ action: "delete", magnet: op.id, historyGroup });
      return;
    }
    setStrokes(current => current.map(stroke => stroke.id === op.id ? { ...stroke, parts: op.after } : stroke));
    void send({ action: "set", magnet: op.id, fields: { parts: op.after }, historyGroup });
  }, [send]);


  useImperativeHandle(api, () => ({ remove: removeStroke, restore: restoreStroke, setFields: setStrokeFields, pngOf: rasterStroke }),
    [removeStroke, restoreStroke, setStrokeFields, rasterStroke]);

  const painted = useRef(new Set<string>());
  const paintWords = useCallback((range?: Range, colour?: HighlightPresetId) =>
    paintHighlights("words", new Map(range && colour ? [[colour, [range]]] : []), painted.current), []);
  useEffect(() => () => paintWords(), [paintWords]);

  const flushLive = useCallback(() => {
    const gesture = pending.current, path = live.current;
    if (gesture?.words) { paintWords(gesture.words.drag.range(), gesture.words.colour); return; }
    if (!gesture || !path) return;
    if (gesture.tool === "eraser") return;
    path.setAttribute("d", inkPath(inkPoints(drawnPoints(gesture)), { tool: gesture.tool, size: gesture.size }));
  }, [paintWords]);

  const scheduleLive = useCallback(() => {
    if (liveFrame.current) return;
    liveFrame.current = requestAnimationFrame(() => {
      liveFrame.current = 0;
      flushLive();
    });
  }, [flushLive]);
  useEffect(() => () => cancelAnimationFrame(liveFrame.current), []);

  const finishDraw = useCallback((gesture: Pending, leaving: boolean) => {
    const points = drawnPoints(gesture), { tool, color, size } = gesture;
    if (tool === "eraser" || !points.length || !gesture.note || gesture.note !== latest.current.note) return;
    if (gesture.sheet?.isConnected) { callbacks.current.onSheetStroke?.(gesture.sheet, { tool, color, size }, points, gesture.historyGroup); return; }
    const list = liveBlocks(latest.current.editor()?.readingContext(), root);
    const stroke: InkStroke = { id: newInkId(), tool, color, size, parts: splitStroke(points, liveBoxes(list), list, root) };
    addStroke(stroke, gesture.historyGroup);
    // Smart ink reads a stroke the hand finished; half of one is kept as drawn.
    if (!leaving) callbacks.current.onStroke?.(stroke, points, gesture.historyGroup);
  }, [addStroke, root]);

  const finishWords = useCallback(async ({ note, words }: Pending, leaving: boolean) => {
    const range = note === latest.current.note ? words!.drag.range() : undefined;
    paintWords(range, words!.colour);
    if (!range) return;
    const refused = await callbacks.current.onWords?.(range, words!.colour, leaving);
    if (refused) callbacks.current.onNotice?.(refused);
    // A drag begun meanwhile owns the paint.
    if (!pending.current?.words) paintWords();
  }, [paintWords]);

  const applyErase = useCallback((gesture: Pending, point: { x: number; y: number }) => {
    const sheet = surface.current && underSurface(surface.current, point.x, point.y)?.closest<HTMLElement>(".glass-sheet");
    if (sheet) { callbacks.current.onSheetErase?.(sheet, point, eraserRadius, gesture.eraser, gesture.historyGroup); return; }
    const current = latest.current.strokes;
    const hits = new Map<string, Set<number>>();
    for (const placement of placedRef.current) {
      let near = false;
      const limit = eraserRadius + placement.stroke.size / 2;
      for (let index = 0; index < placement.points.length; index += 1) {
        const a = placement.points[Math.max(0, index - 1)], b = placement.points[index];
        const dx = b[0] - a[0], dy = b[1] - a[1], length2 = dx * dx + dy * dy;
        const x = point.x - placement.rect.left - a[0], y = point.y - placement.rect.top - a[1];
        const t = length2 ? Math.max(0, Math.min(1, (x * dx + y * dy) / length2)) : 0;
        const gapX = x - t * dx, gapY = y - t * dy;
        if (gapX * gapX + gapY * gapY <= limit * limit) { near = true; break; }
      }
      if (!near) continue;
      const set = hits.get(placement.stroke.id) ?? new Set<number>();
      set.add(placement.part);
      hits.set(placement.stroke.id, set);
    }
    if (!hits.size) return;
    const ops: InkEdit[] = [];
    for (const [id, parts] of hits) {
      const stroke = current.find(item => item.id === id);
      if (!stroke) continue;
      if (gesture.eraser === "stroke") {
        ops.push({ type: "del", id });
        continue;
      }
      const next: InkPart[] = [];
      let changed = false;
      stroke.parts.forEach((part, index) => {
        const placement = placedRef.current.find(item => item.stroke.id === id && item.part === index);
        if (!parts.has(index) || !placement) { next.push(part); return; }
        const rect = placement.rect;
        const points = placement.points.map(([x, y, pressure]) => [rect.left + x, rect.top + y, pressure] as [number, number, number]);
        const runs = biteRuns(points, point, eraserRadius);
        if (runs.length === 1 && runs[0].length === points.length && runs[0].every((sample, index) =>
          sample[0] === points[index][0] && sample[1] === points[index][1] && sample[2] === points[index][2])) { next.push(part); return; }
        changed = true;
        for (const run of runs) next.push({ box: part.box, anchor: part.anchor, ...boxPart(run, rect) });
      });
      // Nothing left of the stroke: the journal refuses a stroke without parts, so it goes to the trash whole.
      if (changed) ops.push(next.length ? { type: "set", id, after: next } : { type: "del", id });
    }
    if (!ops.length) return;
    for (const op of ops) applyEdit(op);
    reload.current = true;
  }, [applyEdit]);

  const settleGesture = useCallback((leaving = false) => {
    const gesture = pending.current;
    pending.current = null;
    drawing.current = false;
    cancelAnimationFrame(liveFrame.current);
    liveFrame.current = 0;
    live.current?.setAttribute("d", "");
    const words = gesture?.words && finishWords(gesture, leaving);
    if (gesture && !words && gesture.tool !== "eraser") { finishDraw(gesture, leaving); reload.current = true; }
    if (reload.current) {
      reload.current = false;
      // The read queues behind the add, so the snapshot it brings is authoritative for every stroke sent before it.
      const sent = [...pendingAdds.current.keys()];
      void Promise.resolve(reloadInk()).then(() => { for (const id of sent) pendingAdds.current.delete(id); });
    }
    return words;
  }, [finishDraw, finishWords, reloadInk]);
  const stopGesture = useCallback((leaving?: boolean) => { setHeld(undefined); return settleGesture(leaving); }, [settleGesture]);
  useLayoutEffect(() => holdInk(() => stopGesture(true)), [stopGesture]);

  const moveGesture = useCallback((event: PointerEvent) => {
    const gesture = pending.current;
    if (!gesture || event.pointerId !== gesture.pointerId) return;
    if (gesture.tool === "eraser") { applyErase(gesture, { x: event.clientX, y: event.clientY }); return; }
    if (gesture.words) gesture.words.drag.to(event.clientX, event.clientY);
    else for (const item of coalesced(event)) appendSample(gesture.points, sampleOf(item));
    gesture.straight = gesture.tool === "highlighter" && (gesture.line || event.shiftKey);
    // Pointer moves already arrive once per frame: drawing here puts the stroke in the frame being built,
    // where a scheduled frame would show it one refresh late.
    cancelAnimationFrame(liveFrame.current);
    liveFrame.current = 0;
    flushLive();
  }, [applyErase, flushLive]);

  const endGesture = useCallback((event: PointerEvent) => {
    const gesture = pending.current;
    if (!gesture || event.pointerId !== gesture.pointerId) return;
    if (gesture.words) {
      // The system took the pointer away: words nobody let go of are not coloured.
      if (event.type === "pointercancel") { pending.current = null; paintWords(); }
      else gesture.words.drag.to(event.clientX, event.clientY);
    } else if (gesture.tool !== "eraser") {
      for (const item of coalesced(event)) appendSample(gesture.points, sampleOf(item));
      gesture.straight = gesture.tool === "highlighter" && (gesture.line || event.shiftKey);
    }
    stopGesture();
  }, [paintWords, stopGesture]);

  const startGesture = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const type = event.pointerType || "mouse";
    if (type === "pen") penSeen.current = true;
    const { tool, color, size, eraser, straight, words, note } = latest.current;
    if (pending.current || !note || !tool) return;
    if (!drawsPointer(type, { penSeen: penSeen.current, drawing: drawing.current })) return;
    if (type === "mouse" && event.button !== 0) return;
    // A locked layer still owns the pointer: no stroke, no text selection underneath, and a word why. Coloured words are not on it.
    if (!words && latest.current.locked) { event.preventDefault(); callbacks.current.onNotice?.("Ink layer is locked."); return; }
    event.preventDefault();
    const under = underSurface(event.currentTarget, event.clientX, event.clientY);
    const pageTool = under?.closest<HTMLButtonElement>("[data-sheet-ink-toggle]");
    if (pageTool) { pageTool.click(); return; }
    const historyGroup = crypto.randomUUID();
    if (!words) callbacks.current.onStart?.(historyGroup);
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* synthetic pointers have no capture */ }
    drawing.current = true;
    pending.current = { pointerId: event.pointerId, points: [sampleOf(event)], historyGroup, note, tool, color, size, eraser,
      straight: straight && tool === "highlighter", line: straight, sheet: under?.closest<HTMLElement>(".glass-sheet") ?? undefined,
      words: words && { colour: words, drag: dragWords(root, event.currentTarget, event.clientX, event.clientY) } };
    setHeld({ tool, color });
    if (tool === "eraser") applyErase(pending.current, { x: event.clientX, y: event.clientY });
    else scheduleLive();
  }, [applyErase, root, scheduleLive]);

  const trackCursor = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const element = cursor.current;
    if (!element) return;
    element.style.transform = `translate3d(${event.clientX}px, ${event.clientY}px, 0)`;
  }, []);

  const active = tool !== null && !!note;
  useLayoutEffect(() => { if (active || ocr) measure(); }, [active, ocr, measure]);
  // The surface leaves with the tool: a stroke still in hand has no pointerup left, so it ends here as it was drawn.
  if (!active && held) setHeld(undefined);
  useEffect(() => { if (!active) settleGesture(); }, [active, settleGesture]);
  const shown = held ?? { tool, color };
  // Rounded down: with the tool menu closed, a stroke at the window's bottom edge must not leave a pixel to scroll.
  const lowest = useMemo(() => {
    let end = 0;
    for (const { y, points } of placed) for (const point of points) end = Math.max(end, y + point[1]);
    return Math.floor(end);
  }, [placed]);
  return <>
    <svg ref={svg} className="glass-ink" data-glass-layer="ink" data-glass-ink={strokes.length} data-ink-orphans={orphans || undefined}
      data-ink-saved={saved} aria-hidden="true">
      <InkPaths placed={placed} pathOf={pathOf} />
    </svg>
    {lowest > 0 && <div className="glass-ink-end" style={{ top: lowest - 1 }} aria-hidden="true" />}
    {active && createPortal(<>
      <div ref={surface} className="glass-ink-surface" data-ink-surface data-ink-tool={tool} data-ink-mode={tool === "eraser" ? eraser : undefined} data-ink-words={words}
        onPointerDown={startGesture}
        onPointerMove={event => { trackCursor(event); moveGesture(event.nativeEvent); }}
        onPointerUp={event => endGesture(event.nativeEvent)}
        onPointerCancel={event => endGesture(event.nativeEvent)}
        onWheel={event => {
          // The page scrolls in .rich-scroller, not in the .rich-document the ink rides;
          // scrolling the wrong element left the wheel dead while a pen was in hand.
          const scroller = root.closest<HTMLElement>(".rich-scroller") ?? root.parentElement ?? root;
          const step = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? scroller.clientHeight : 1;
          scroller.scrollBy({ top: event.deltaY * step, left: event.deltaX * step });
        }} onPointerLeave={() => { if (cursor.current) cursor.current.style.transform = "translate3d(-999px,-999px,0)"; }} />
      <svg className="glass-ink-live" aria-hidden="true"><path ref={live} data-ink-live={shown.tool} data-ink-colour={shown.tool === "eraser" ? undefined : shown.color}
        fill={shown.tool === "eraser" ? "none" : shown.color} fillOpacity={shown.tool === "highlighter" ? 0.42 : 1}
        style={{ mixBlendMode: shown.tool === "highlighter" ? "multiply" : "normal" }} /></svg>
      {tool === "eraser" && <div ref={cursor} className="glass-ink-eraser" data-ink-eraser aria-hidden="true" />}
    </>, document.body)}
    {/* OCR reads one drawn stroke: the click chooses the region, no rectangle tool needed. */}
    {ocr && createPortal(<div ref={ocrSurface} className="glass-ink-surface" data-glass-ocr-surface
      onPointerDown={event => {
        if (event.button !== 0) return;
        event.preventDefault();
        const pick = pickAt(event.clientX, event.clientY);
        if (!pick) { callbacks.current.onNotice?.(ocrMiss); return; }
        callbacks.current.onOcrPick?.(pick);
      }} />, document.body)}
  </>;
}
