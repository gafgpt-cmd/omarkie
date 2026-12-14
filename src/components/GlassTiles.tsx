import { memo, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { LayoutDashboard, Link2, RotateCcw, Unlink2 } from "lucide-react";
import { t } from "../i18n";
import { tileAt, tileDefaults, tilesInBand, type TileBox } from "../glass/tile-model";
import "./glass-tiles.css";

export interface TileShape { dx?: number; dy?: number; dw?: number; dh?: number; rotate?: number; fuse?: boolean; copy?: boolean }
type Gesture = { kind: "move" | "size" | "turn"; box: TileBox; element: HTMLElement; x: number; y: number; center?: { x: number; y: number }; angle?: number };

const clamp = (value: number, limit: number) => Math.max(-limit, Math.min(limit, Math.round(value)));
const restore = (element: HTMLElement, box: TileBox) => {
  element.style.transformOrigin = "";
  element.style.transform = box.rotate ? `rotate(${box.rotate}deg)` : "";
};

// Pieces of ice over the page: one clear square per block. The shine is a static gradient and a thin edge;
// only the hovered or picked tile lights up, and only through opacity and transform.
// `band` (tileBand) is the stretch of page drawn: tiles far off screen are not in the DOM at all.
export default memo(function GlassTiles({ boxes, band, scroller, editing, selected, onSelect, onShape, onReset, onSend }: {
  boxes: readonly TileBox[]; band: string; scroller: HTMLElement; editing: boolean; selected?: string;
  onSelect(key: string | undefined): void; onShape(box: TileBox, shape: TileShape): void; onReset(box: TileBox): void;
  onSend?(box: TileBox): void;
}) {
  const host = useRef<HTMLDivElement>(null), latest = useRef(boxes);
  latest.current = boxes;
  const shown = useMemo(() => tilesInBand(boxes, band), [boxes, band]);

  // Hover is one attribute on one tile, written straight to the DOM: React never re-renders for the pointer.
  useEffect(() => {
    let frame = 0, hot: HTMLElement | null = null, point = { x: 0, y: 0 };
    const paint = () => {
      frame = 0;
      const surface = host.current;
      if (!surface) return;
      const box = surface.getBoundingClientRect();
      const tile = tileAt(latest.current, { x: point.x - box.left, y: point.y - box.top });
      const next = tile ? surface.querySelector<HTMLElement>(`[data-tile="${tile.line}"]`) : null;
      if (next === hot) return;
      hot?.removeAttribute("data-hot");
      next?.setAttribute("data-hot", "");
      hot = next;
    };
    const move = (event: PointerEvent) => { point = { x: event.clientX, y: event.clientY }; if (!frame) frame = requestAnimationFrame(paint); };
    const leave = () => { hot?.removeAttribute("data-hot"); hot = null; };
    scroller.addEventListener("pointermove", move, { passive: true });
    scroller.addEventListener("pointerleave", leave);
    return () => { if (frame) cancelAnimationFrame(frame); scroller.removeEventListener("pointermove", move); scroller.removeEventListener("pointerleave", leave); };
  }, [scroller]);

  // A gesture leaves its transform until the measured tile lands, so the ice never jumps back first.
  useLayoutEffect(() => {
    for (const element of host.current?.querySelectorAll<HTMLElement>(".glass-tile[data-shaped]") ?? []) {
      const box = latest.current.find(item => String(item.line) === element.dataset.tile);
      delete element.dataset.shaped;
      if (box) restore(element, box);
    }
  }, [boxes]);

  const gesture = useRef<Gesture | undefined>(undefined);
  const begin = (event: React.PointerEvent<HTMLElement>, box: TileBox, kind: Gesture["kind"]) => {
    if (!editing || event.button !== 0) return;
    const element = (event.currentTarget.closest(".glass-tile") ?? event.currentTarget) as HTMLElement;
    event.preventDefault();
    event.stopPropagation();
    onSelect(box.key);
    const rect = element.getBoundingClientRect(), center = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    gesture.current = { kind, box, element, x: event.clientX, y: event.clientY, center,
      angle: Math.atan2(event.clientY - center.y, event.clientX - center.x) * 180 / Math.PI };
    element.setPointerCapture?.(event.pointerId);
    element.dataset.lifting = "";
  };
  const shapeOf = (active: Gesture, event: { clientX: number; clientY: number }): TileShape => {
    const dx = event.clientX - active.x, dy = event.clientY - active.y, { box } = active;
    if (active.kind === "move") return { dx: clamp(box.dx + dx, tileDefaults.shift), dy: clamp(box.dy + dy, tileDefaults.shift) };
    if (active.kind === "size") return { dw: box.dw + Math.round(Math.max(tileDefaults.min, box.w + dx) - box.w), dh: box.dh + Math.round(Math.max(tileDefaults.min, box.h + dy) - box.h) };
    const angle = Math.atan2(event.clientY - active.center!.y, event.clientX - active.center!.x) * 180 / Math.PI;
    return { rotate: clamp(box.rotate + angle - active.angle!, tileDefaults.turn) };
  };
  const move = (event: React.PointerEvent<HTMLElement>) => {
    const active = gesture.current;
    if (!active) return;
    const shape = shapeOf(active, event), { box, element } = active;
    // A live gesture is transform only: the page under the ice never reflows while a tile moves.
    const x = (shape.dx ?? box.dx) - box.dx, y = (shape.dy ?? box.dy) - box.dy;
    const sx = shape.dw === undefined ? 1 : (box.w + shape.dw - box.dw) / box.w, sy = shape.dh === undefined ? 1 : (box.h + shape.dh! - box.dh) / box.h;
    element.style.transformOrigin = shape.dw === undefined ? "" : "0 0";
    element.style.transform = `translate3d(${x}px, ${y}px, 0) rotate(${shape.rotate ?? box.rotate}deg) scale(${sx}, ${sy})`;
  };
  const end = (event: React.PointerEvent<HTMLElement>) => {
    const active = gesture.current;
    if (!active) return;
    gesture.current = undefined;
    delete active.element.dataset.lifting;
    const shape = shapeOf(active, event), { box } = active;
    const moved = Math.abs(event.clientX - active.x) + Math.abs(event.clientY - active.y) > 2;
    if (!moved) { restore(active.element, box); return; }
    active.element.dataset.shaped = "";
    onShape(box, shape);
  };

  return <div className="glass-tiles" ref={host} data-glass-tiles={editing ? "edit" : "on"} aria-hidden={editing ? undefined : "true"}>
    {shown.map(box => {
      const picked = selected === box.key;
      return <div key={box.key} className="glass-tile" data-tile={box.line} data-tile-id={box.id}
        data-tile-lines={box.lines.length > 1 ? box.lines.length : undefined} data-selected={picked || undefined}
        role={editing ? "button" : undefined} tabIndex={editing ? 0 : -1} aria-pressed={editing ? picked : undefined}
        aria-label={editing ? (box.lines.length > 1 ? `Glass sheet, ${box.lines.length} blocks` : `Glass tile, line ${box.line}`) : undefined}
        style={{ left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, height: `${box.h}px`, ...(box.rotate ? { transform: `rotate(${box.rotate}deg)` } : {}) }}
        onPointerDown={event => begin(event, box, "move")} onPointerMove={move} onPointerUp={end} onPointerCancel={end}
        onKeyDown={event => {
          if (!editing || event.target !== event.currentTarget) return;
          const step = event.shiftKey ? 1 : tileDefaults.nudge;
          const arrows: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
          const nudge = arrows[event.key];
          if (nudge) { event.preventDefault(); onShape(box, { dx: box.dx + nudge[0], dy: box.dy + nudge[1] }); }
          else if (event.key === "[" || event.key === "]") { event.preventDefault(); onShape(box, { rotate: clamp(box.rotate + (event.key === "]" ? 3 : -3), tileDefaults.turn) }); }
          else if (event.key.toLowerCase() === "f") { event.preventDefault(); onShape(box, { fuse: !box.fuse }); }
          else if (event.key === "Delete" || event.key === "Backspace") { event.preventDefault(); onReset(box); }
          else if (event.key === "Escape") { onSelect(undefined); event.currentTarget.blur(); }
        }}
        onFocus={() => { if (editing) onSelect(box.key); }}>
        <span className="glass-tile-sheen" aria-hidden="true" />
        {picked && editing && <>
          <span className="glass-tile-turn" data-tile-handle="turn" title="Turn the tile" onPointerDown={event => begin(event, box, "turn")} onPointerMove={move} onPointerUp={end} onPointerCancel={end} />
          <span className="glass-tile-size" data-tile-handle="size" title="Resize the tile" onPointerDown={event => begin(event, box, "size")} onPointerMove={move} onPointerUp={end} onPointerCancel={end} />
          <span className="glass-tile-actions" role="group" aria-label="Tile" onPointerDown={event => event.stopPropagation()}>
            <button type="button" data-tile-action="fuse" aria-pressed={box.fuse} title={box.fuse ? "Split from the next tile (F)" : "Fuse with the next tile (F)"}
              onClick={() => onShape(box, { fuse: !box.fuse })}>{box.fuse ? <Unlink2 size={13} /> : <Link2 size={13} />}<span>{box.fuse ? "Split" : "Fuse"}</span></button>
            <button type="button" data-tile-action="reset" disabled={!box.id} title="Reset the tile (Delete)" onClick={() => onReset(box)}><RotateCcw size={13} /><span>Reset</span></button>
            {onSend && <button type="button" data-tile-action="board" title={t("Put this block on this note's board as a card that links back here")} onClick={() => onSend(box)}><LayoutDashboard size={13} /><span>{t("Board")}</span></button>}
          </span>
        </>}
      </div>;
    })}
  </div>;
});
