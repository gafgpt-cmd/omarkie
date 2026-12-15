import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import { GripVertical, Undo2 } from "lucide-react";
import { t } from "../i18n";
import type { GlassBlock } from "../glass/anchor-map";
import { floating, flingRest, flingSpeed, marginSpot, tileDefaults, type TileBox } from "../glass/tile-model";
import type { TileShape } from "./GlassTiles";
import "./floating-blocks.css";

// Manual explosion (plan P.4): a block is dragged aside with its words, a dim ghost stays home and a thread
// ties the two. The stored piece is the Glass tile mark (dx, dy = the float offset); the note never changes.
// A fast release (fling) parks the block in the side margin; Shift locks one axis, Alt floats a copy and
// leaves the words at home, Ctrl places it exactly where it was let go.

type Drag = { box: TileBox; x: number; y: number; dx: number; dy: number; copy: boolean; samples: { x: number; y: number; t: number }[]; landed?: boolean };
const fling = 1.1;

function boxOf(block: GlassBlock, frame: DOMRect): TileBox | undefined {
  const rect = block.element?.getBoundingClientRect();
  if (!rect?.width || !rect.height) return undefined;
  const { padX, padY } = tileDefaults;
  return { key: `tile-${block.line}`, line: block.line, lines: [block.line], x: Math.round(rect.left - frame.left - padX), y: Math.round(rect.top - frame.top - padY),
    w: Math.round(rect.width + padX * 2), h: Math.round(rect.height + padY * 2), dx: 0, dy: 0, dw: 0, dh: 0, rotate: 0, fuse: false };
}

// The words a piece carries: a copy of its blocks' rendered DOM, inert, with nothing that could be found as the page.
// The copy lives outside .rich-document (so no page query ever finds it), so it takes the page's look inline.
const looks = ["font", "line-height", "color", "margin", "padding", "list-style", "text-decoration", "background-color", "border-left", "white-space", "display"];
const filled = new WeakMap<HTMLElement, string>();
function fill(target: HTMLElement | null, elements: readonly HTMLElement[]) {
  if (!target) return;
  // Re-copy only when the words at home changed: a drag re-renders every frame.
  const source = elements.map(element => element.outerHTML).join("");
  if (filled.get(target) === source) return;
  filled.set(target, source);
  const copies = elements.map(element => {
    const copy = element.cloneNode(true) as HTMLElement;
    const from = [element, ...element.querySelectorAll<HTMLElement>("*")], to = [copy, ...copy.querySelectorAll<HTMLElement>("*")];
    to.forEach((node, at) => {
      const style = from[at] ? getComputedStyle(from[at]) : undefined;
      if (style) node.style.cssText = looks.map(name => `${name}:${style.getPropertyValue(name)}`).join(";");
      node.removeAttribute("id"); node.removeAttribute("data-cid"); node.removeAttribute("contenteditable"); node.removeAttribute("tabindex"); node.removeAttribute("class");
    });
    return copy;
  });
  target.replaceChildren(...copies);
}

export default memo(function FloatingBlocks({ boxes, blocks, root, layer, scroller, enabled, onShape, onHome }: {
  boxes: readonly TileBox[]; blocks(): readonly GlassBlock[]; root: HTMLElement; layer: HTMLElement | null; scroller: HTMLElement; enabled: boolean;
  onShape(box: TileBox, shape: TileShape): void; onHome(box: TileBox): void;
}) {
  const pieces = boxes.filter(floating);
  const [hot, setHot] = useState<TileBox>();
  const [drag, setDrag] = useState<Drag>();
  const dragRef = useRef<Drag | undefined>(undefined);
  dragRef.current = drag;
  const latest = useRef({ boxes, blocks, enabled });
  latest.current = { boxes, blocks, enabled };
  const words = useRef(new Map<string, HTMLDivElement>());

  const elementsOf = (box: TileBox) => box.lines.flatMap(line => latest.current.blocks().find(block => block.line === line)?.element ?? []);
  // A stored tile (fused sheet included) wins over the bare block under the pointer.
  const known = (box: TileBox) => latest.current.boxes.find(item => item.lines.includes(box.line)) ?? box;

  // Hover: the block under the pointer gets a grip in the margin. No mode to enter.
  useEffect(() => {
    let frame = 0, point = { x: 0, y: 0 };
    const paint = () => {
      frame = 0;
      if (!latest.current.enabled || dragRef.current || !layer) return;
      const page = root.getBoundingClientRect();
      if (point.y < page.top || point.y > page.bottom) return;
      const probe = document.elementFromPoint(Math.min(page.right - 2, Math.max(page.left + 40, point.x)), point.y);
      if (probe?.closest(".floating-block, .floating-grip")) return;
      let element = probe instanceof HTMLElement ? probe : null;
      while (element && element.parentElement !== root) element = element.parentElement;
      const block = element ? latest.current.blocks().find(item => item.element === element) : undefined;
      const box = block ? boxOf(block, layer.getBoundingClientRect()) : undefined;
      if (!box) return;
      setHot(current => current?.line === box.line && current.y === box.y && current.x === box.x ? current : box);
    };
    const move = (event: PointerEvent) => { point = { x: event.clientX, y: event.clientY }; if (!frame) frame = requestAnimationFrame(paint); };
    const leave = () => setHot(undefined);
    scroller.addEventListener("pointermove", move, { passive: true });
    scroller.addEventListener("pointerleave", leave);
    return () => { if (frame) cancelAnimationFrame(frame); scroller.removeEventListener("pointermove", move); scroller.removeEventListener("pointerleave", leave); };
  }, [layer, root, scroller]);
  useEffect(() => { if (!enabled) setHot(undefined); }, [enabled]);

  // Words follow every edit and relayout; a lifting block shows its words from the first frame.
  useLayoutEffect(() => {
    for (const box of pieces) fill(words.current.get(box.key) ?? null, elementsOf(box));
    if (drag && !floating(drag.box)) fill(words.current.get(`lift-${drag.box.key}`) ?? null, elementsOf(drag.box));
  });
  // A landed drag holds its place until the measured piece arrives, so nothing jumps back first.
  // The landed piece takes focus, so arrows nudge it and Ctrl+Z undoes the move (Glass owns undo inside its layer).
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const landed = dragRef.current?.landed ? dragRef.current.box.line : undefined;
    if (landed === undefined) return;
    setDrag(undefined);
    host.current?.querySelector<HTMLElement>(`.floating-block[data-floating="${landed}"]`)?.focus({ preventScroll: true });
  }, [boxes]);
  useEffect(() => {
    if (!drag?.landed) return;
    const timer = setTimeout(() => setDrag(undefined), 1500);
    return () => clearTimeout(timer);
  }, [drag?.landed]);

  const begin = (event: React.PointerEvent<HTMLElement>, box: TileBox) => {
    if (event.button !== 0 || !layer) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const now = performance.now();
    setHot(undefined);
    const next = { box: known(box), x: event.clientX, y: event.clientY, dx: 0, dy: 0, copy: event.altKey && !floating(box), samples: [{ x: event.clientX, y: event.clientY, t: now }] };
    dragRef.current = next;
    setDrag(next);
  };
  const moveTo = (event: React.PointerEvent<HTMLElement>) => {
    const active = dragRef.current;
    if (!active || active.landed) return;
    let dx = event.clientX - active.x, dy = event.clientY - active.y;
    if (event.shiftKey) { if (Math.abs(dx) >= Math.abs(dy)) dy = 0; else dx = 0; }
    const samples = [...active.samples, { x: event.clientX, y: event.clientY, t: performance.now() }].slice(-6);
    // Several moves can arrive before React renders: the ref holds the latest at once.
    const next = { ...active, dx, dy, samples };
    dragRef.current = next;
    setDrag(next);
  };
  const end = (event: React.PointerEvent<HTMLElement>) => {
    const active = dragRef.current;
    if (!active || active.landed) return;
    if (Math.abs(active.dx) + Math.abs(active.dy) < 3) { setDrag(undefined); return; }
    const { box } = active, recent = active.samples.filter(sample => performance.now() - sample.t < flingRest), first = recent[0], last = recent.at(-1);
    const speed = flingSpeed(active.samples, performance.now());
    let dx = box.dx + active.dx, dy = box.dy + active.dy, dw: number | undefined;
    if (speed > fling && !event.ctrlKey && !event.shiftKey && first && last && layer) {
      const spot = parkIn(box, last.x >= first.x ? 1 : -1);
      if (spot) ({ dx, dy, dw } = spot);
    }
    const landed = { ...active, dx: dx - box.dx, dy: dy - box.dy, landed: true };
    dragRef.current = landed;
    setDrag(landed);
    onShape(box, { dx, dy, ...(dw !== undefined ? { dw } : {}), ...(active.copy ? { copy: true } : {}) });
  };
  // The side margin it was thrown towards, clear of the text column and of the pieces parked there.
  const parkIn = (box: TileBox, toward: 1 | -1) => {
    if (!layer) return undefined;
    // The text column is where the words are, not the editor box (its padding and centring vary).
    const frame = layer.getBoundingClientRect(), words = [...root.children].map(child => child.getBoundingClientRect()).filter(rect => rect.width > 0);
    if (!words.length) return undefined;
    const left = Math.min(...words.map(rect => rect.left)) - frame.left, right = Math.max(...words.map(rect => rect.right)) - frame.left;
    const home = { x: box.x - box.dx, y: box.y - box.dy, w: box.w - box.dw, h: box.h };
    const parked = latest.current.boxes.filter(item => floating(item) && item.line !== box.line);
    return marginSpot(home, home, { left, right }, { width: frame.width }, parked, toward);
  };

  const keys = (event: React.KeyboardEvent<HTMLElement>, box: TileBox) => {
    const step = event.shiftKey ? 10 : 1;
    const arrows: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const nudge = arrows[event.key];
    if (nudge) { event.preventDefault(); event.stopPropagation(); onShape(box, { dx: box.dx + nudge[0], dy: box.dy + nudge[1] }); }
    else if (event.key === "Home" || event.key === "Delete" || event.key === "Backspace") { event.preventDefault(); event.stopPropagation(); onHome(box); }
    else if (event.key === "Escape") event.currentTarget.blur();
  };

  const lifting = drag && !floating(drag.box) ? drag : undefined;
  const threads = pieces.flatMap(box => drag?.box.key === box.key ? [] : [{ box, x: box.x, y: box.y }]);
  if (drag) threads.push({ box: drag.box, x: drag.box.x + drag.dx, y: drag.box.y + drag.dy });
  // The grip that started a drag stays mounted under the pointer: it holds the pointer capture.
  const grip = lifting && !lifting.landed ? lifting.box : enabled && !drag ? hot : undefined;

  return <div ref={host} className="floating-blocks" data-floating-blocks={pieces.length}>
    <svg className="floating-threads" aria-hidden="true">
      {threads.map(({ box, x, y }) => {
        const homeX = box.x - box.dx + box.w / 2, homeY = box.y - box.dy + box.h / 2;
        return <line key={box.key} data-floating-thread={box.line} x1={homeX} y1={homeY} x2={x + box.w / 2} y2={y + box.h / 2} />;
      })}
    </svg>
    {pieces.map(box => box.copy ? null : <div key={`ghost-${box.key}`} className="floating-ghost" data-floating-ghost={box.line} aria-hidden="true"
      style={{ left: box.x - box.dx, top: box.y - box.dy, width: box.w, height: box.h }} />)}
    {lifting && !floating(lifting.box) && !lifting.copy && <div className="floating-ghost" data-floating-ghost={lifting.box.line} aria-hidden="true"
      style={{ left: lifting.box.x, top: lifting.box.y, width: lifting.box.w, height: lifting.box.h }} />}
    {pieces.map(box => {
      const moving = drag?.box.key === box.key ? drag : undefined;
      return <div key={box.key} className="floating-block" data-floating={box.line} data-tile-id={box.id} data-copy={box.copy || undefined}
        data-lifting={moving && !moving.landed ? "" : undefined} role="button" tabIndex={0}
        aria-label={t("Floating block, line {{line}}. Drag to move, arrows nudge, Home sends it back.", { line: box.line })}
        style={{ left: box.x, top: box.y, width: box.w, minHeight: box.h, ...(moving ? { transform: `translate3d(${moving.dx}px, ${moving.dy}px, 0)` } : {}) }}
        onPointerDown={event => begin(event, box)} onPointerMove={moveTo} onPointerUp={end} onPointerCancel={end}
        onDoubleClick={event => { event.stopPropagation(); onHome(box); }} onKeyDown={event => keys(event, box)}>
        <div className="floating-words" aria-hidden="true" inert ref={element => { if (element) words.current.set(box.key, element); else words.current.delete(box.key); }} />
        <button type="button" className="floating-home" data-floating-home={box.line} aria-label={t("Snap home")} data-tip={t("Snap home: send this block back to its words (double-click)")}
          onPointerDown={event => event.stopPropagation()} onClick={event => { event.stopPropagation(); onHome(box); }}><Undo2 size={12} /></button>
      </div>;
    })}
    {lifting && !floating(lifting.box) && <div className="floating-block" data-floating-lift={lifting.box.line} data-lifting="" aria-hidden="true"
      style={{ left: lifting.box.x, top: lifting.box.y, width: lifting.box.w, minHeight: lifting.box.h, transform: `translate3d(${lifting.dx}px, ${lifting.dy}px, 0)` }}>
      <div className="floating-words" inert ref={element => { if (element) words.current.set(`lift-${lifting.box.key}`, element); else words.current.delete(`lift-${lifting.box.key}`); }} />
    </div>}
    {grip && !pieces.some(box => box.lines.includes(grip.line)) && <button type="button" className="floating-grip" data-floating-grip={grip.line}
      aria-label={t("Float this block")} data-tip={t("Drag the block aside; fling it to park in the margin. Alt-drag floats a copy.")}
      style={{ left: Math.max(0, grip.x - 24), top: grip.y + 2 }}
      onPointerDown={event => begin(event, grip)} onPointerMove={moveTo} onPointerUp={end} onPointerCancel={end}
      onKeyDown={event => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        const spot = parkIn(known(grip), 1);
        if (spot) onShape(known(grip), spot);
      }}><GripVertical size={14} /></button>}
  </div>;
});
