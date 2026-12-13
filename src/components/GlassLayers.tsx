import { Eye, EyeOff, LayoutDashboard, Lock, Maximize2, Trash2, Unlock } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { glassLayerIds, glassLayerNames, glassLayerOf, layerCreated, type GlassLayerId } from "../../shared/glass-layers.mjs";
import { glassScope, patchGlassLayer, publishGlassLayers, queueGlassRead, queueGlassWrite, useGlassLayerCounts, useGlassLayers } from "../glass/layers";
import { t } from "../i18n";
import type { DesktopReply } from "../types";
import { setBoardLayer, useBoardLayer } from "../board/note-board";

interface Props {
  note?: string;
  vault: string | null;
  glassOn: boolean;
  onToggleGlass?(): void;
  saved: boolean;
  compact: boolean;
  studyCounts: Partial<Record<GlassLayerId, number>>;
  onNotice(message: string): void;
  // Opens the full note board with the note as its central card.
  onSpread?(): void;
}

// Five shared layers, auto-made on first use. The rail row owns eye, lock, opacity and count;
// the compact chip keeps the same controls reachable at 720 px.
export default function GlassLayers({ note, vault, glassOn, onToggleGlass, saved, compact, studyCounts, onNotice, onSpread }: Props) {
  const scope = glassScope(vault, note);
  const layers = useGlassLayers(scope);
  const counts = useGlassLayerCounts(scope);
  const [drafts, setDrafts] = useState<Partial<Record<GlassLayerId, number>>>({});
  const [pulse, setPulse] = useState<string>();
  const [confirmClear, setConfirmClear] = useState<GlassLayerId | null>(null);
  const clearTimer = useRef<number | undefined>(undefined);
  const reloadLayers = useRef<() => Promise<void>>(undefined);
  const editable = !!note && !!saved && glassOn;

  useLayoutEffect(() => {
    if (!scope) return;
    let current = true;
    let seq = 0;
    const load = async () => {
      if (!current) return;
      const mine = ++seq;
      await queueGlassRead(scope, () => current && mine === seq, async fresh => {
        const reply = await window.desktop?.glass?.<DesktopReply<{ layers: Parameters<typeof publishGlassLayers>[1]; counts?: Record<string, number> }>>({ note, vault, action: "layers" }).catch(() => undefined);
        if (fresh() && reply?.ok) publishGlassLayers(scope, reply.value.layers, reply.value.counts);
      });
    };
    reloadLayers.current = load;
    void load();
    let timer: number | undefined;
    const stop = window.desktop?.onGlassChanged?.((event: { note?: string; action?: string } | undefined) => {
      if (!event || event.note !== note || !["layer", "add", "set", "delete", "restore", "bring"].includes(event.action ?? "")) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void load(), 120);
    });
    return () => { current = false; reloadLayers.current = undefined; window.clearTimeout(timer); window.clearTimeout(clearTimer.current); stop?.(); };
  }, [note, scope, vault]);

  const clearLayer = async (layer: GlassLayerId) => {
    if (!editable || !scope || layers[layer].locked) return;
    if (confirmClear !== layer) {
      setConfirmClear(layer);
      window.clearTimeout(clearTimer.current);
      clearTimer.current = window.setTimeout(() => setConfirmClear(cur => cur === layer ? null : cur), 4000);
      return;
    }
    setConfirmClear(null);
    window.clearTimeout(clearTimer.current);
    const reload = reloadLayers.current;
    setPulse(layer);
    try {
      const list = await window.desktop?.glass?.<DesktopReply<{ magnets?: unknown[] }>>({ note, vault, action: "list" }).catch(() => undefined);
      const magnets = (list?.ok && Array.isArray(list.value?.magnets) ? list.value.magnets : []) as { id?: string; kind?: string; fields?: { kind?: string } }[];
      const targets = magnets.filter(m => typeof m.id === "string" && glassLayerOf((m.fields?.kind ?? m.kind) ?? "") === layer);
      let lastHistory: unknown;
      for (const target of targets) {
        const reply = await queueGlassWrite(scope, async () => window.desktop?.glass?.<DesktopReply<{ undoState?: unknown }>>({ note, vault, action: "delete", magnet: target.id })).catch(() => undefined);
        if (reply?.ok && reply.value?.undoState) lastHistory = reply.value.undoState;
      }
      if (reloadLayers.current !== reload) return;
      await reload?.();
      window.dispatchEvent(new CustomEvent("omarkie:glass-history", { detail: { note, vault, history: lastHistory, reload: true } }));
    } finally {
      if (reloadLayers.current === reload) setPulse(undefined);
    }
  };

  const change = async (layer: GlassLayerId, patch: { visible?: boolean; locked?: boolean; opacity?: number }) => {
    if (!editable || !scope) return;
    const reload = reloadLayers.current;
    patchGlassLayer(scope, layer, patch);
    setPulse(layer);
    const reply = await queueGlassWrite(scope, async () => window.desktop?.glass?.<DesktopReply<{ undoState?: unknown }>>({ note, vault, action: "layer", layer, ...patch })).catch(() => undefined);
    if (reloadLayers.current !== reload) return;
    setPulse(undefined);
    if (!reply?.ok) onNotice(reply?.error ?? t("Could not change the layer."));
    await reload?.();
    if (reply?.ok) window.dispatchEvent(new CustomEvent("omarkie:glass-history", { detail: { note, vault, history: reply.value.undoState } }));
  };

  const commitOpacity = (layer: GlassLayerId) => {
    const value = drafts[layer];
    if (value === undefined) return;
    setDrafts(current => ({ ...current, [layer]: undefined }));
    if (value !== layers[layer].opacity) void change(layer, { opacity: value });
  };

  if (!note) return null;
  const board = <ul className={compact ? "glass-layer-chips" : "glass-layer-list"}><BoardRow note={note} vault={vault} onSpread={onSpread} compact={compact} /></ul>;
  if (!glassOn) return <section className="glass-layers" aria-label={t("Glass layers")}>
    {board}
    {onToggleGlass ? <button type="button" className="glass-layers-open" data-glass-open-button onClick={onToggleGlass}>
      <span>{t("Open Glass toolbar")}</span><kbd aria-hidden="true">G</kbd>
    </button> : <p className="glass-layers-empty">{t("Glass is off. Press G to show glass, then its layers.")}</p>}
  </section>;
  const shown = glassLayerIds.filter(id => layerCreated(id, layers[id], counts[id] ?? 0, studyCounts[id] ?? 0));
  const controls = (id: GlassLayerId) => {
    const name = t(glassLayerNames[id]), layer = layers[id];
    return <>
      <button type="button" className="glass-layer-eye" aria-pressed={layer.visible}
        aria-label={t(layer.visible ? "Hide {{layer}} layer" : "Show {{layer}} layer", { layer: name })}
        title={t(layer.visible ? "Hide layer" : "Show layer")} disabled={!editable}
        onClick={() => void change(id, { visible: !layer.visible })}>
        {layer.visible ? <Eye size={14} aria-hidden="true" /> : <EyeOff size={14} aria-hidden="true" />}
      </button>
      <button type="button" className="glass-layer-lock" aria-pressed={layer.locked}
        aria-label={t(layer.locked ? "Unlock {{layer}} layer" : "Lock {{layer}} layer", { layer: name })}
        title={t(layer.locked ? "Unlock layer" : "Lock layer")} disabled={!editable}
        onClick={() => void change(id, { locked: !layer.locked })}>
        {layer.locked ? <Lock size={13} aria-hidden="true" /> : <Unlock size={13} aria-hidden="true" />}
      </button>
      <label className="glass-layer-opacity">
        <input type="range" min="0" max="100" step="1" value={drafts[id] ?? layer.opacity}
          aria-label={t("{{layer}} opacity", { layer: name })} disabled={!editable}
          onChange={event => setDrafts(current => ({ ...current, [id]: Number(event.target.value) }))}
          onPointerUp={() => commitOpacity(id)} onKeyUp={() => commitOpacity(id)} onBlur={() => commitOpacity(id)} />
      </label>
    </>;
  };
  const total = (id: GlassLayerId) => (counts[id] ?? 0) + (studyCounts[id] ?? 0);
  return <section className="glass-layers" aria-label={t("Glass layers")}>
    {board}
    {shown.length === 0
      ? <p className="glass-layers-empty">{t("Layers appear when you first add ink, a note, a photo, a card or a comment.")}</p>
      : compact
        ? <ul className="glass-layer-chips">{shown.map(id => <li key={id} data-glass-layer-row={id} data-pulse={pulse === id || undefined}
            aria-label={t("{{layer}} layer, {{count}} marks", { layer: t(glassLayerNames[id]), count: total(id) })}>
            {controls(id)}<span className="glass-layer-name">{t(glassLayerNames[id])}</span><small>{total(id) || ""}</small>
          </li>)}</ul>
        : <ul className="glass-layer-list">{shown.map(id => <li key={id} className="glass-layer-row" data-glass-layer-row={id} data-pulse={pulse === id || undefined}
            aria-label={t("{{layer}} layer, {{count}} marks", { layer: t(glassLayerNames[id]), count: total(id) })}>
            {controls(id)}<span className="glass-layer-name">{t(glassLayerNames[id])}</span><small aria-hidden="true">{total(id) || ""}</small>
            {editable && !layers[id].locked && (counts[id] ?? 0) > 0 && <button type="button" className="glass-layer-clear" data-glass-layer-clear={id}
              data-confirm={confirmClear === id || undefined}
              aria-label={confirmClear === id ? t("Confirm clear {{layer}} layer", { layer: t(glassLayerNames[id]) }) : t("Clear {{layer}} layer", { layer: t(glassLayerNames[id]) })}
              title={confirmClear === id ? t("Click again to move all marks on this layer to Trash") : t("Clear layer (moves to Trash)")}
              onClick={() => void clearLayer(id)}><Trash2 size={13} aria-hidden="true" /></button>}
          </li>)}</ul>}
  </section>;
}

// The Board layer sits on top of the stack: eye shows the board's cards beside the text they came
// from, opacity fades them, Spread opens the whole board with the note in the middle.
function BoardRow({ note, vault, onSpread, compact }: { note: string; vault: string | null; onSpread?(): void; compact: boolean }) {
  const layer = useBoardLayer(vault, note);
  const [draft, setDraft] = useState<number>();
  const commit = () => {
    if (draft !== undefined && draft !== layer.opacity) setBoardLayer(vault, note, { opacity: draft });
    setDraft(undefined);
  };
  const name = t("Board");
  return <li className={compact ? undefined : "glass-layer-row board-layer-row"} data-board-layer-row aria-label={t("Board layer")}>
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
  </li>;
}
