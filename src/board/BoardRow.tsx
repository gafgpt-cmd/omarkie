import { Eye, EyeOff, LayoutDashboard, Maximize2 } from "lucide-react";
import { useState } from "react";
import { t } from "../i18n";
import { setBoardLayer, useBoardLayer } from "./note-board";

// The Board layer sits on top of the stack: eye shows the board's cards beside the text they came
// from, opacity fades them, Spread opens the whole board with the note in the middle.
export default function BoardRow({ note, vault, onSpread }: { note: string; vault: string | null; onSpread?(): void }) {
  const layer = useBoardLayer(vault, note);
  const [draft, setDraft] = useState<number>();
  const commit = () => {
    if (draft !== undefined && draft !== layer.opacity) setBoardLayer(vault, note, { opacity: draft });
    setDraft(undefined);
  };
  const name = t("Board");
  return <div className="glass-layer-row board-layer-row" data-board-layer-row aria-label={t("Board layer")}>
    <button type="button" className="glass-layer-eye" aria-pressed={layer.visible}
      aria-label={t(layer.visible ? "Hide {{layer}} layer" : "Show {{layer}} layer", { layer: name })}
      title={t(layer.visible ? "Hide board cards on the page" : "Show board cards beside the text they came from")}
      onClick={() => setBoardLayer(vault, note, { visible: !layer.visible })}>
      {layer.visible ? <Eye size={14} aria-hidden="true" /> : <EyeOff size={14} aria-hidden="true" />}
    </button>
    <LayoutDashboard size={13} aria-hidden="true" className="glass-layer-lock" />
    <label className="glass-layer-opacity">
      <input type="range" min="10" max="100" step="1" value={draft ?? layer.opacity} aria-label={t("{{layer}} opacity", { layer: name })}
        onChange={event => setDraft(Number(event.target.value))}
        onPointerUp={commit} onKeyUp={commit} onBlur={commit} />
    </label>
    <span className="glass-layer-name">{name}</span>
    {onSpread && <button type="button" className="glass-layer-spread" data-board-spread onClick={onSpread}
      aria-label={t("Spread board")} title={t("Spread: open this note's whole board, with the note in the middle (Ctrl+wheel out)")}>
      <Maximize2 size={13} aria-hidden="true" />
    </button>}
  </div>;
}
