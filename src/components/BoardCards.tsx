import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { glassLayerIds, glassLayerNames, type GlassLayerId } from "../../shared/glass-layers.mjs";
import { boardChangedEvent, boardSolo, cardWords, noteBoardCards, reanchorCard, useBoardLayer, type LinkedCard } from "../board/note-board";
import { playInNote } from "../board/note-requests";
import type { EditorHandle } from "../editor/MarkdownEditor";
import { glassScope, useGlassLayerSnapshot } from "../glass/layers";
import { t } from "../i18n";
import { useOneStep } from "../app-history";
import "./board-cards.css";

interface Props {
  root: HTMLElement;
  editor(): EditorHandle | null | undefined;
  note: string;
  vault: string | null;
  // Zooming out of the page (Ctrl+wheel) spreads to the full board.
  spread?(): void;
}
interface Placed { card: LinkedCard; top: number }
// hold: the page height when the drag began, kept while the card moves so a card leaving the bottom never scrolls the page under the pointer.
interface Drag { id: string; pointer: number; x: number; y: number; dx: number; dy: number; moving: boolean; hold: number }
interface Moved { id: string; from: number; to: number }

const cardWidth = 220, gap = 8;

// The Board layer on the page: cards sent from this note float in the margin beside the text they
// came from. A card from a hidden Glass layer hides with it.
export default function BoardCards({ root, editor, note, vault, spread }: Props) {
  const layer = useBoardLayer(vault, note);
  const { layers: glass, solo } = useGlassLayerSnapshot(glassScope(vault, note));
  // Solo on another layer hides the board; solo on the board shows every card, whatever its Glass layer.
  const shown = layer.visible && (!solo || solo === boardSolo);
  const [cards, setCards] = useState<LinkedCard[]>([]);
  // Cards on the board not sent from this note; undefined until the first look.
  const [free, setFree] = useState<number>();
  const [placed, setPlaced] = useState<{ items: Placed[]; left: number }>({ items: [], left: 0 });
  const [error, setError] = useState("");
  const [line, setLine] = useState(0);
  const scroller = root.parentElement;

  useEffect(() => {
    if (!layer.visible) return;
    let current = true;
    const load = () => void noteBoardCards(note).then(board => { if (current) { setCards(board.cards); setFree(board.free); setError(""); } })
      .catch((failure: unknown) => { if (current) setError(failure instanceof Error ? failure.message : String(failure)); });
    load();
    const changed = (event: Event) => { if ((event as CustomEvent<{ note?: string }>).detail?.note === note) load(); };
    window.addEventListener(boardChangedEvent, changed);
    window.addEventListener("focus", load);
    return () => { current = false; window.removeEventListener(boardChangedEvent, changed); window.removeEventListener("focus", load); };
  }, [layer.visible, note]);

  const place = useCallback(() => {
    if (!scroller) return;
    const room = scroller.clientWidth - (root.offsetLeft + root.offsetWidth) - gap * 2;
    const left = room >= cardWidth ? root.offsetLeft + root.offsetWidth + gap : Math.max(0, scroller.clientWidth - cardWidth - gap * 2);
    const kept = cards.filter(card => solo === boardSolo || !(glassLayerIds as readonly string[]).includes(card.link.layer) || glass[card.link.layer as GlassLayerId]?.visible !== false);
    let floor = 0;
    const items = kept.map(card => ({ card, want: editor()?.topOfLine(card.link.line) ?? null }))
      .filter((item): item is { card: LinkedCard; want: number } => item.want !== null)
      .sort((a, b) => a.want - b.want)
      .map(({ card, want }) => {
        const top = Math.max(want, floor);
        floor = top + 96 + gap;
        return { card, top };
      });
    setPlaced({ items, left });
  }, [cards, glass, solo, root, scroller, editor]);
  // The observer fires once on observe, so this also places the cards after each load.
  useLayoutEffect(() => {
    const observer = new ResizeObserver(place);
    observer.observe(root);
    if (scroller) observer.observe(scroller);
    return () => observer.disconnect();
  }, [place, root, scroller]);

  useEffect(() => {
    if (!layer.visible || !spread || !scroller) return;
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey || event.deltaY <= 0) return;
      event.preventDefault();
      spread();
    };
    scroller.addEventListener("wheel", wheel, { passive: false });
    return () => scroller.removeEventListener("wheel", wheel);
  }, [layer.visible, scroller, spread]);

  // No card from this note: the empty state stays at the reading line, whatever the scroll.
  const empty = shown && !error && free !== undefined && cards.length === 0;
  useEffect(() => {
    if (!empty || !scroller) return;
    const follow = () => setLine(scroller.scrollTop);
    follow();
    scroller.addEventListener("scroll", follow, { passive: true });
    return () => scroller.removeEventListener("scroll", follow);
  }, [empty, scroller]);

  // OM-169: drag a card onto another passage (or Alt+Arrow on it) and its link moves to that line; Undo puts it back.
  const [drag, setDrag] = useState<Drag>();
  const [moved, setMoved] = useState<Moved>();
  const dragged = useRef(false);
  const lines = () => [...new Set((editor()?.readingContext()?.nodes ?? []).map(node => node.line))].sort((a, b) => a - b);
  // In the space the cards are placed in: the board-cards box, whose top is the content top topOfLine measures from.
  const lineAt = (clientY: number, space: HTMLElement) => {
    const handle = editor(), list = lines();
    if (!handle || !scroller || !list.length) return;
    const y = clientY - space.getBoundingClientRect().top;
    let low = 0, high = list.length - 1, best = list[0];
    while (low <= high) {
      const middle = (low + high) >> 1, top = handle.topOfLine(list[middle]!);
      if (top === null) break;
      if (top <= y) { best = list[middle]; low = middle + 1; } else high = middle - 1;
    }
    return best;
  };
  const reanchor = async (id: string, line: number, undo = false) => {
    try {
      const from = await reanchorCard(note, id, line);
      setMoved(undo || from === undefined ? undefined : { id, from, to: line });
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
  };
  useEffect(() => {
    if (!moved) return;
    const timer = setTimeout(() => setMoved(undefined), 8000);
    return () => clearTimeout(timer);
  }, [moved]);
  useOneStep("board-move", moved, () => moved && reanchor(moved.id, moved.from, true));

  if (!shown || !scroller) return null;
  const jump = (card: LinkedCard) => {
    editor()?.jump(card.link.line);
    if (card.link.timeline && card.link.time !== undefined) playInNote({ note, timeline: card.link.timeline, time: card.link.time });
    if (card.link.id) window.dispatchEvent(new CustomEvent("omarkie:glass-focus", { detail: { note, id: card.link.id } }));
  };
  const step = (card: LinkedCard, by: number) => {
    const list = lines(), here = list.findLastIndex(line => line <= card.link.line), next = list[Math.max(0, here) + by];
    if (next !== undefined && next !== card.link.line) void reanchor(card.node.id, next);
  };
  const layerName = (id: string) => id === "text" ? t("Note text") : t(glassLayerNames[id as GlassLayerId] ?? id);
  return createPortal(<div className="board-cards" data-board-layer aria-label={t("Board cards")} role="group" style={{ opacity: layer.opacity / 100, ...(drag?.moving ? { height: drag.hold } : {}) }}>
    {error && <p className="board-cards-error" role="status" style={{ left: placed.left }}>{error}</p>}
    {empty && <div className="board-card board-card-empty" data-board-empty role="status" style={{ top: line + 24, left: placed.left, width: cardWidth }}
      title={t("Board layer: cards you send from this note show here, beside their words.")}>
      <span className="board-card-text">{t("No cards yet. Select text, then Send to, Note board.")}</span>
      {free ? <small data-board-free={free}>{t("Cards on the board: {{number}}", { number: free })}</small> : null}
      {spread && <button type="button" data-board-open onClick={spread}
        title={t("Open board: this note's own board, filled with its parts and marks (Ctrl+wheel out)")}>{t("Open board")}</button>}
    </div>}
    {placed.items.map(({ card, top }) => {
      const mine = drag?.id === card.node.id && drag.moving;
      return <button key={card.node.id} type="button" className="board-card" data-board-card={card.node.id} data-layer={card.link.layer} data-line={card.link.line}
        data-dragging={mine || undefined}
        style={{ top, left: placed.left, width: cardWidth, ...(mine ? { transform: `translate(${drag.dx}px, ${drag.dy}px)` } : {}) }}
        onClick={() => { if (dragged.current) { dragged.current = false; return; } jump(card); }}
        onPointerDown={event => {
          if (event.button !== 0) return;
          dragged.current = false;
          setDrag({ id: card.node.id, pointer: event.pointerId, x: event.clientX, y: event.clientY, dx: 0, dy: 0, moving: false, hold: 0 });
        }}
        onPointerMove={event => {
          if (!drag || drag.id !== card.node.id || drag.pointer !== event.pointerId) return;
          if ((event.buttons & 1) === 0) { setDrag(undefined); return; }
          const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
          if (!drag.moving && Math.hypot(dx, dy) < 6) return;
          if (!drag.moving) event.currentTarget.setPointerCapture(event.pointerId);
          setDrag({ ...drag, dx, dy, moving: true, hold: drag.moving ? drag.hold : scroller.scrollHeight });
        }}
        onPointerUp={event => {
          if (!drag || drag.id !== card.node.id) return;
          setDrag(undefined);
          if (!drag.moving) return;
          dragged.current = true;
          const line = lineAt(event.clientY, event.currentTarget.parentElement!);
          if (line !== undefined && line !== card.link.line) void reanchor(card.node.id, line);
        }}
        onPointerCancel={() => setDrag(undefined)}
        onKeyDown={event => {
          if (!event.altKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
          event.preventDefault();
          step(card, event.key === "ArrowDown" ? 1 : -1);
        }}
        title={t("From the {{layer}} layer. Click to go to its place in the note. Drag onto another passage, or Alt+Up/Down, to re-anchor it.", { layer: layerName(card.link.layer) })}>
        <span className="board-card-text">{cardWords(card)}</span>
        <small>{layerName(card.link.layer)}</small>
      </button>;
    })}
    {moved && <div className="board-cards-moved" role="status" data-board-moved={moved.id}>
      <span>{t("Card re-anchored to line {{line}}", { line: moved.to })}</span>
      <button type="button" data-board-reanchor-undo title={t("Put the card back on line {{line}}", { line: moved.from })}
        onClick={() => void reanchor(moved.id, moved.from, true)}>{t("Undo")}</button>
    </div>}
  </div>, scroller);
}
