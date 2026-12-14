import { useState } from "react";
import "./glass-pins.css";
import { Eye, EyeOff, Home, Trash2 } from "lucide-react";
import { t } from "../i18n";
import type { ClipPage } from "../glass/clip-model";
import { pinMoved, type PinGeometry } from "../glass/pin-model";

// OM-202: one pinned piece = home on the words (dim hole + tether when moved) + the piece itself.
export function PinView({ clip, geometry, selected, onSelect, onHome, onCover, onNudge, onDelete }: {
  clip: ClipPage; geometry: PinGeometry; selected: boolean;
  onSelect(): void; onHome(): void; onCover(cover: boolean): void; onNudge(dx: number, dy: number): void; onDelete(): void;
}) {
  const [revealed, setRevealed] = useState(false);
  const { home, rows, font } = geometry;
  const moved = pinMoved(clip);
  const hidden = clip.cover === true && !revealed;
  const x = home.x + clip.x, y = home.y + clip.y;
  const fontStyle = { fontFamily: font.family, fontSize: font.size, fontWeight: font.weight, fontStyle: font.style, lineHeight: font.line };
  const from = { x: home.x + home.w / 2, y: home.y + home.h / 2 }, to = { x: x + home.w / 2, y: y + home.h / 2 };
  const label = clip.pin === "sticker" ? t("Sticker: {{text}}", { text: clip.text.slice(0, 60) }) : t("Excerpt: {{text}}", { text: clip.text.slice(0, 60) });
  return <>
    {moved && <div className="glass-pin-home" data-pin-home={clip.id} aria-hidden="true"
      style={{ left: `${home.x}px`, top: `${home.y}px`, width: `${home.w}px`, height: `${home.h}px` }}>
      {rows.map((row, index) => <span key={index} className="glass-pin-hole" style={{ left: `${row.x}px`, top: `${row.y}px`, width: `${row.w}px`, height: `${row.h}px` }} />)}
    </div>}
    {moved && <svg className="glass-pin-tether" data-pin-tether={clip.id}
      style={{ left: `${Math.min(from.x, to.x) - 4}px`, top: `${Math.min(from.y, to.y) - 4}px` }}
      width={Math.abs(to.x - from.x) + 8} height={Math.abs(to.y - from.y) + 8}>
      <title>{t("Fly home")}</title>
      <line x1={from.x - Math.min(from.x, to.x) + 4} y1={from.y - Math.min(from.y, to.y) + 4} x2={to.x - Math.min(from.x, to.x) + 4} y2={to.y - Math.min(from.y, to.y) + 4}
        onClick={onHome} />
    </svg>}
    <div className="glass-clip glass-pin" data-magnet={clip.id} data-clip data-pin={clip.pin} data-pin-moved={moved || undefined}
      data-pin-cover={clip.cover || undefined} data-pin-hidden={hidden || undefined} data-glass-layer="notes" data-selected={selected || undefined}
      style={{ left: `${x}px`, top: `${y}px`, width: `${home.w}px`, height: `${home.h}px`, ...fontStyle }}
      tabIndex={0} role="group" aria-label={label} title={t("Drag off its words; double-click flies it home")}
      onPointerDown={onSelect}
      onClick={() => { if (clip.cover) setRevealed(value => !value); }}
      onDoubleClick={event => { event.preventDefault(); onHome(); }}
      onKeyDown={event => {
        if (event.target !== event.currentTarget) return;
        if (event.key === "Delete" || event.key === "Backspace") { event.preventDefault(); onDelete(); }
        else if (event.key === "Home") { event.preventDefault(); onHome(); }
        else if (event.key.startsWith("Arrow")) {
          event.preventDefault();
          const step = event.shiftKey ? 10 : 1;
          onNudge(event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0, event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0);
        }
      }}>
      {rows.map((row, index) => <span key={index} className="glass-pin-row" data-pin-row={index}
        style={{ left: `${row.x}px`, top: `${row.y}px`, width: `${row.w}px`, height: `${row.h}px` }}>{row.text}</span>)}
      {selected && <span className="glass-pin-actions" role="group" aria-label={t("Pinned piece")}>
        <button type="button" data-pin-snap={clip.id} disabled={!moved} title={t("Snap home: back over its words")} aria-label={t("Snap home")}
          onClick={event => { event.stopPropagation(); onHome(); }}><Home size={13} /></button>
        <button type="button" data-pin-cover-toggle={clip.id} aria-pressed={clip.cover === true}
          title={t(clip.cover ? "Uncover: show the words" : "Cover: hide the words; click the piece to reveal")} aria-label={t(clip.cover ? "Uncover" : "Cover")}
          onClick={event => { event.stopPropagation(); setRevealed(false); onCover(!clip.cover); }}>{clip.cover ? <Eye size={13} /> : <EyeOff size={13} />}</button>
        <button type="button" data-pin-delete={clip.id} title={t("Move this piece to the glass trash")} aria-label={t("Delete piece")}
          onClick={event => { event.stopPropagation(); onDelete(); }}><Trash2 size={13} /></button>
      </span>}
    </div>
  </>;
}
