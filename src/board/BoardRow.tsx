import { Ellipsis, Eye, EyeOff, LayoutDashboard } from "lucide-react";
import { useEffect, useState } from "react";
import { t } from "../i18n";
import { glassScope, soloGlassLayer, useGlassLayerSnapshot } from "../glass/layers";
import { boardChangedEvent, boardSolo, noteBoardCards, setBoardLayer, useBoardLayer } from "./note-board";

// The Note board layer sits on top of the stack: eye shows the board's cards beside the text they came
// from, opacity fades them, Open shows the whole board.
export default function BoardRow({ note, vault, shortcut, onSpread }: { note: string; vault: string | null; shortcut?: number; onSpread?(): void }) {
  const layer = useBoardLayer(vault, note);
  const scope = glassScope(vault, note);
  const { solo } = useGlassLayerSnapshot(scope);
  const [draft, setDraft] = useState<number>();
  const [open, setOpen] = useState(false);
  const [count, setCount] = useState<{ note: string; cards: number; sent: number }>();
  // Counted whether shown or not: a peek never makes the board file.
  useEffect(() => {
    let current = true;
    const load = () => void noteBoardCards(note).then(board => { if (current) setCount({ note, cards: board.cards.length + board.parts, sent: board.cards.length }); }).catch(() => undefined);
    load();
    const changed = (event: Event) => { if ((event as CustomEvent<{ note?: string }>).detail?.note === note) load(); };
    window.addEventListener(boardChangedEvent, changed);
    window.addEventListener("focus", load);
    return () => { current = false; window.removeEventListener(boardChangedEvent, changed); window.removeEventListener("focus", load); };
  }, [note]);
  const { cards, sent } = count?.note === note ? count : { cards: 0, sent: 0 };
  const commit = () => {
    if (draft !== undefined && draft !== layer.opacity) setBoardLayer(vault, note, { opacity: draft });
    setDraft(undefined);
  };
  const name = t("Note board");
  return <div className="glass-layer-row board-layer-row" data-board-layer-row aria-label={t("Note board layer, {{number}} cards", { number: cards })} data-empty={cards === 0 || undefined}>
    <button type="button" className="glass-layer-eye" aria-pressed={layer.visible} data-solo={solo === boardSolo || undefined}
      data-layer-key={shortcut} aria-keyshortcuts={shortcut === undefined ? undefined : `Alt+${shortcut}`}
      aria-label={t(layer.visible ? "Hide {{layer}} layer" : "Show {{layer}} layer", { layer: name })}
      title={`${t(layer.visible ? "Hide board cards on the page" : "Show board cards beside the text they came from")} ${sent ? "" : `${t("No cards yet: shows how to send one.")} `}${t("Alt-click: show only this layer.")}${shortcut === undefined ? "" : ` · Alt+${shortcut}`}`}
      onClick={event => {
        if (event.altKey && scope) { if (!layer.visible) setBoardLayer(vault, note, { visible: true }); soloGlassLayer(scope, solo === boardSolo ? undefined : boardSolo); return; }
        setBoardLayer(vault, note, { visible: !layer.visible });
      }}>
      {layer.visible ? <Eye size={14} aria-hidden="true" /> : <EyeOff size={14} aria-hidden="true" />}
    </button>
    <span className="glass-layer-name">{name}</span>
    <small aria-hidden="true" data-board-count={cards} title={t("Cards from this note: {{number}}", { number: cards })}>{cards}</small>
    {onSpread && <button type="button" className="glass-layer-spread" data-board-spread onClick={onSpread}
      aria-label={t("Open the filled board")} title={`${t("Open the filled board")} (Ctrl+wheel)`}>
      <LayoutDashboard size={13} aria-hidden="true" />
    </button>}
    <button type="button" className="glass-layer-more" data-layer-more="board" aria-expanded={open} aria-label={t("More for {{layer}}", { layer: name })} title={t("Opacity")}
      onClick={() => setOpen(value => !value)}><Ellipsis size={14} aria-hidden="true" /></button>
    <div className="glass-layer-settings" hidden={!open}>
      <label className="glass-layer-opacity" title={t("How see-through this layer is.")}>
        <span>{t("Opacity")}</span>
        <input type="range" min="10" max="100" step="1" value={draft ?? layer.opacity} aria-label={t("{{layer}} opacity", { layer: name })}
          onChange={event => setDraft(Number(event.target.value))}
          onPointerUp={commit} onKeyUp={commit} onBlur={commit} />
      </label>
    </div>
  </div>;
}
