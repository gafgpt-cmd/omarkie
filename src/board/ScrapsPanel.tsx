import { useRef, useState, type DragEvent } from "react";
import { ArrowDownToLine, ChevronDown, ChevronUp, FileText, Image as ImageIcon, Inbox, Link2, Plus, X } from "lucide-react";
import type { CanvasNode } from "../../shared/json-canvas.mjs";
import { t } from "../i18n";
import { noteTitle } from "./NoteHead";

const shownKey = "omarkie-canvas-scraps";
/** Whether a point on screen is over the Scraps corner. */
export const overScraps = (point: { x: number; y: number }) => !!document.elementsFromPoint(point.x, point.y).find(element => element.closest("[data-scraps]"));

const words = (node: CanvasNode) => String(node.type === "text" ? node.text ?? "" : node.type === "link" ? node.url : noteTitle(String(node.file ?? ""))).replace(/^#+\s*/, "").replace(/\s+/g, " ").trim();

interface Props {
  scraps: CanvasNode[];
  pictures: Record<string, { url?: string }>;
  // A card dragged from the board is over the corner.
  target: boolean;
  readOnly: boolean;
  // Puts the selected cards in Scraps; none while no card is selected.
  take?(): void;
  add(text: string): void;
  addPicture(): void;
  // at: where on screen it was let go; none puts it in view.
  put(id: string, at?: { x: number; y: number }): void;
  remove(id: string): void;
  dropFiles?(event: DragEvent): void;
}

export function ScrapsPanel({ scraps, pictures, target, readOnly, take, add, addPicture, put, remove, dropFiles }: Props) {
  const [open, setOpen] = useState(() => localStorage.getItem(shownKey) !== "closed");
  const [carried, setCarried] = useState<{ id: string; x: number; y: number } | null>(null);
  const [filesOver, setFilesOver] = useState(false);
  const press = useRef<{ id: string; pointer: number; x: number; y: number } | null>(null);
  const drop = (event: DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
    setFilesOver(false);
    if (event.dataTransfer.types.includes("Files") || event.dataTransfer.types.includes("application/x-omarkie-file")) dropFiles?.(event);
    else { const text = event.dataTransfer.getData("text/plain").trim(); if (text) add(text); }
  };
  const named = carried && scraps.find(node => node.id === carried.id);
  return <section className={`board-scraps${target || filesOver ? " board-scraps-target" : ""}`} data-scraps aria-label={t("Scraps")}
    onDragOver={event => { if (readOnly) return; event.preventDefault(); event.stopPropagation(); setFilesOver(true); }} onDragLeave={() => setFilesOver(false)} onDrop={event => { if (!readOnly) drop(event); }}>
    <button type="button" className="board-scraps-head" data-scraps-toggle aria-expanded={open} title={t("Scraps: loose text, pictures and parts. Play skips them.")}
      onClick={() => { setOpen(!open); localStorage.setItem(shownKey, open ? "closed" : "open"); }}>
      <Inbox size={15} aria-hidden="true" />{t("Scraps")}{scraps.length > 0 && <small>{scraps.length}</small>}{open ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronUp size={14} aria-hidden="true" />}
    </button>
    {take && <button type="button" className="board-scraps-take" data-scraps-take onClick={take}><ArrowDownToLine size={14} aria-hidden="true" />{t("Put the selected cards in Scraps")}</button>}
    {open && scraps.length > 0 && <ul>{scraps.map(node => {
      const picture = node.type === "file" ? pictures[String(node.file)]?.url : undefined, text = words(node);
      return <li key={node.id} data-scrap={node.id} className={carried?.id === node.id ? "board-scrap-carried" : undefined}
        onPointerDown={event => {
          if (readOnly || event.button !== 0 || (event.target as HTMLElement).closest("button")) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          press.current = { id: node.id, pointer: event.pointerId, x: event.clientX, y: event.clientY };
        }}
        onPointerMove={event => {
          const from = press.current;
          if (from?.pointer !== event.pointerId || !carried && Math.hypot(event.clientX - from.x, event.clientY - from.y) < 5) return;
          setCarried({ id: from.id, x: event.clientX, y: event.clientY });
        }}
        onPointerUp={event => {
          const at = { x: event.clientX, y: event.clientY };
          press.current = null;
          setCarried(null);
          if (carried && !overScraps(at)) put(node.id, at);
        }}
        onPointerCancel={() => { press.current = null; setCarried(null); }}>
        {picture ? <img src={picture} alt={text} draggable={false} /> : <>{node.type === "link" ? <Link2 size={13} aria-hidden="true" /> : node.type === "file" ? <FileText size={13} aria-hidden="true" /> : null}<span title={text}>{text}</span></>}
        {!readOnly && <>
          <button type="button" className="canvas-card-action" data-scrap-put aria-label={t("Put on the board")} title={t("Put on the board")} onClick={() => put(node.id)}><Plus size={14} /></button>
          <button type="button" className="canvas-card-action" data-scrap-remove aria-label={t("Delete scrap")} title={t("Delete scrap")} onClick={() => remove(node.id)}><X size={14} /></button>
        </>}
      </li>;
    })}</ul>}
    {open && !readOnly && <form onSubmit={event => {
      event.preventDefault();
      const field = event.currentTarget.elements.namedItem("scrap") as HTMLInputElement, text = field.value.trim();
      if (!text) return;
      add(text);
      field.value = "";
    }}>
      <input name="scrap" autoComplete="off" aria-label={t("Add a scrap")} placeholder={t("Type or drop")} />
      <button type="button" className="canvas-card-action" data-scrap-picture aria-label={t("Add a picture to Scraps")} title={t("Add a picture to Scraps")} onClick={addPicture}><ImageIcon size={14} /></button>
    </form>}
    {named && carried && <div className="board-scrap-ghost" style={{ left: carried.x, top: carried.y }} aria-hidden="true">{words(named) || t("Picture")}</div>}
  </section>;
}
