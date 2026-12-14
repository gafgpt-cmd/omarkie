import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import { glassLayerIds, glassLayerNames, type GlassLayerId } from "../../shared/glass-layers.mjs";
import { boardChangedEvent, boardSolo, noteBoardCards, useBoardLayer, type LinkedCard } from "../board/note-board";
import type { EditorHandle } from "../editor/MarkdownEditor";
import { glassScope, useGlassLayerSnapshot } from "../glass/layers";
import { t } from "../i18n";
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

const cardWidth = 220, gap = 8;
const cardWords = (card: LinkedCard) => String(card.node.text ?? card.link.file).replace(/\n\n[^\n]*\[\[[^\]]*\]\]\s*$/, "").replace(/^>\s?/gm, "").trim();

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

  if (!shown || !scroller) return null;
  const jump = (card: LinkedCard) => {
    editor()?.jump(card.link.line);
    if (card.link.id) window.dispatchEvent(new CustomEvent("omarkie:glass-focus", { detail: { note, id: card.link.id } }));
  };
  const layerName = (id: string) => id === "text" ? t("Note text") : t(glassLayerNames[id as GlassLayerId] ?? id);
  return createPortal(<div className="board-cards" data-board-layer aria-label={t("Board cards")} role="group" style={{ opacity: layer.opacity / 100 }}>
    {error && <p className="board-cards-error" role="status" style={{ left: placed.left }}>{error}</p>}
    {empty && <div className="board-card board-card-empty" data-board-empty role="status" style={{ top: line + 24, left: placed.left, width: cardWidth }}
      title={t("Board layer: cards you send from this note show here, beside their words.")}>
      <span className="board-card-text">{t("No cards yet. Select text, Send to board.")}</span>
      {free ? <small data-board-free={free}>{t("Cards on the board: {{number}}", { number: free })}</small> : null}
      {spread && <button type="button" data-board-open onClick={spread}
        title={t("Open board: this note's whole board, with the note in the middle (Ctrl+wheel out)")}>{t("Open board")}</button>}
    </div>}
    {placed.items.map(({ card, top }) => <button key={card.node.id} type="button" className="board-card" data-board-card={card.node.id} data-layer={card.link.layer}
      style={{ top, left: placed.left, width: cardWidth }} onClick={() => jump(card)}
      title={t("From the {{layer}} layer. Click to go to its place in the note.", { layer: layerName(card.link.layer) })}>
      <span className="board-card-text">{cardWords(card)}</span>
      <small>{layerName(card.link.layer)}</small>
    </button>)}
  </div>, scroller);
}
