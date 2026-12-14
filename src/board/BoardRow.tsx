import { Eye, EyeOff, LayoutDashboard, Maximize2 } from "lucide-react";
import { useEffect, useState } from "react";
import { t } from "../i18n";
import { glassScope, soloGlassLayer, useGlassLayerSnapshot } from "../glass/layers";
import { boardChangedEvent, boardSolo, linkedCards, setBoardLayer, useBoardLayer } from "./note-board";

// The Board layer sits on top of the stack: eye shows the board's cards beside the text they came
// from, opacity fades them, Spread opens the whole board with the note in the middle.
export default function BoardRow({ note, vault, shortcut, onSpread }: { note: string; vault: string | null; shortcut?: number; onSpread?(): void }) {
  const layer = useBoardLayer(vault, note);
  const scope = glassScope(vault, note);
  const { solo } = useGlassLayerSnapshot(scope);
  const [draft, setDraft] = useState<number>();
  const [count, setCount] = useState<{ note: string; cards: number }>();
  // Counted only while shown: pairing makes the board file, so a hidden board stays untouched.
  useEffect(() => {
    if (!layer.visible) return;
    let current = true;
    const load = () => void linkedCards(note).then(list => { if (current) setCount({ note, cards: list.length }); }).catch(() => undefined);
    load();
    const changed = (event: Event) => { if ((event as CustomEvent<{ note?: string }>).detail?.note === note) load(); };
    window.addEventListener(boardChangedEvent, changed);
    return () => { current = false; window.removeEventListener(boardChangedEvent, changed); };
  }, [layer.visible, note]);
  const cards = layer.visible && count?.note === note ? count.cards : undefined;
  const commit = () => {
    if (draft !== undefined && draft !== layer.opacity) setBoardLayer(vault, note, { opacity: draft });
    setDraft(undefined);
  };
  const name = t("Board");
  return <div className="glass-layer-row board-layer-row" data-board-layer-row aria-label={t("Board layer")} data-empty={cards === 0 || undefined}>
    <button type="button" className="glass-layer-eye" aria-pressed={layer.visible} data-solo={solo === boardSolo || undefined}
      data-layer-key={shortcut} aria-keyshortcuts={shortcut === undefined ? undefined : `Alt+${shortcut}`}
      aria-label={t(layer.visible ? "Hide {{layer}} layer" : "Show {{layer}} layer", { layer: name })}
      title={`${t(layer.visible ? "Hide board cards on the page" : "Show board cards beside the text they came from")} ${t("Alt-click: show only this layer.")}${shortcut === undefined ? "" : ` · Alt+${shortcut}`}`}
      onClick={event => {
        if (event.altKey && scope) { if (!layer.visible) setBoardLayer(vault, note, { visible: true }); soloGlassLayer(scope, solo === boardSolo ? undefined : boardSolo); return; }
        setBoardLayer(vault, note, { visible: !layer.visible });
      }}>
      {layer.visible ? <Eye size={14} aria-hidden="true" /> : <EyeOff size={14} aria-hidden="true" />}
    </button>
    <LayoutDashboard size={13} aria-hidden="true" className="glass-layer-lock" />
    <label className="glass-layer-opacity">
      <input type="range" min="10" max="100" step="1" value={draft ?? layer.opacity} aria-label={t("{{layer}} opacity", { layer: name })}
        onChange={event => setDraft(Number(event.target.value))}
        onPointerUp={commit} onKeyUp={commit} onBlur={commit} />
    </label>
    <span className="glass-layer-name">{name}</span>
    <small aria-hidden="true">{cards || ""}</small>
    {onSpread && <button type="button" className="glass-layer-spread" data-board-spread onClick={onSpread}
      aria-label={t("Spread board")} title={t("Spread: open this note's whole board, with the note in the middle (Ctrl+wheel out)")}>
      <Maximize2 size={13} aria-hidden="true" />
    </button>}
  </div>;
}
