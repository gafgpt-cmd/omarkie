import { Ellipsis, Eye, EyeOff, LayoutDashboard, Lock, PencilLine, PenTool, Plus, TextCursorInput, Trash2, Unlock, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  glassLayerIds, glassLayerNames, magnetLayerOf, newManualLayerId, validGlassLayer,
  type GlassLayerId, type GlassLayerPatch, type GlassStackEntry,
} from "../../shared/glass-layers.mjs";
import {
  glassScope, patchGlassLayer, publishGlassLayers, queueGlassRead, queueGlassWrite, readGlassLayers, setActiveGlassLayer, soloGlassLayer, useGlassLayerSnapshot,
} from "../glass/layers";
import { useLayerRows } from "../glass/layer-rows";
import { onLayerStep } from "../glass/layer-step";
import { stepComing } from "../app-history";
import { commandForKey } from "../commands";
import { takeLayerRestore } from "./workspaces";
import { glassStepName, layerStepName } from "../history-names";
import { t } from "../i18n";
import type { DesktopReply } from "../types";
import { HelpButton } from "./HelpButton";
import { heldText, holdText, OverLimit } from "./GlassHeld";

interface Props {
  note?: string;
  vault: string | null;
  glassOn: boolean;
  drawOn?: boolean;
  onToggleGlass?(): void;
  openBoard?(): void;
  saved: boolean;
  // The study sheets are layers of the same list; the page's own row closes it.
  sheets?: ReactNode;
  flatten?: ReactNode;
  sheetsShown?: boolean;
  showSheets(visible: boolean): void;
  studyCounts: Partial<Record<GlassLayerId, number>>;
  onNotice(message: string): void;
}

type LayersReply = DesktopReply<{ layers: Parameters<typeof publishGlassLayers>[1]; counts?: Record<string, number>; stack?: GlassStackEntry[]; members?: Record<string, string> }>;

const layerNameLimit = 60;

// What each automatic layer holds, in plain words for the row tooltip.
const autoHints: Record<GlassLayerId, string> = {
  ink: "Pen and highlighter strokes.",
  notes: "Sticky notes and stickers.",
  media: "Photos, clips and audio.",
  cards: "Cards from the tutor, Fold and Board.",
  comments: "Comment threads.",
};

// The annotation part of the layer stack, top first: the Board row, manual layers, then the five automatic Glass layers.
// Each row: eye (Alt-click shows only it), lock, opacity, count; manual rows add the pencil, rename and delete.
// Rows drag to reorder. A row shows its eye, name and count; everything else is behind its "…".
export default function GlassLayers({ note, vault, glassOn, drawOn = false, onToggleGlass, openBoard, saved, studyCounts, onNotice, sheets, flatten, sheetsShown, showSheets }: Props) {
  const scope = glassScope(vault, note);
  const snapshot = useGlassLayerSnapshot(scope);
  const { layers, counts, stack, active, solo } = snapshot;
  const rows = useLayerRows();
  const [drafts, setDrafts] = useState<Record<string, number | undefined>>({});
  const [pulse, setPulse] = useState<string>();
  const [confirm, setConfirm] = useState<string | null>(null);
  const heldName = `layer-name-${note}`;
  const [naming, setNaming] = useState<{ id?: string; value: string } | null>(() => JSON.parse(heldText(heldName) ?? "null"));
  const nameTooLong = (naming?.value.trim().length ?? 0) > layerNameLimit;
  useEffect(() => { holdText(heldName, nameTooLong ? JSON.stringify(naming) : null); }, [heldName, nameTooLong, naming]);
  const [dragging, setDragging] = useState<string>();
  const confirmTimer = useRef<number | undefined>(undefined);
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
        const reply = await window.desktop?.glass?.<LayersReply>({ note, vault, action: "layers" }).catch(() => undefined);
        if (fresh() && reply?.ok) publishGlassLayers(scope, reply.value.layers, reply.value.counts, { stack: reply.value.stack, members: reply.value.members });
      });
    };
    reloadLayers.current = load;
    void load();
    let timer: number | undefined;
    const stop = window.desktop?.onGlassChanged?.((event: { note?: string; action?: string; vault?: string } | undefined) => {
      if (event?.vault && vault && event.vault !== vault) return;
      if (!event || event.note !== note || !["layer", "add", "set", "delete", "restore", "bring"].includes(event.action ?? "")) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void load(), 120);
    });
    return () => { current = false; reloadLayers.current = undefined; window.clearTimeout(timer); window.clearTimeout(confirmTimer.current); stop?.(); };
  }, [note, scope, vault]);

  // Destructive buttons ask twice: the first click arms them for four seconds.
  const armed = (key: string) => {
    if (confirm === key) { setConfirm(null); window.clearTimeout(confirmTimer.current); return true; }
    setConfirm(key);
    window.clearTimeout(confirmTimer.current);
    confirmTimer.current = window.setTimeout(() => setConfirm(cur => cur === key ? null : cur), 4000);
    return false;
  };

  const write = (scope: string, request: Record<string, unknown>, name: string) => {
    const reply = queueGlassWrite(scope, async () => {
      const reply = await window.desktop?.glass?.<DesktopReply<{ undoState?: unknown }>>({ note, vault, ...request });
      // Each write reports its own depth before the next one runs: the app history counts steps by comparing one report
      // with the last, so a depth that skips a mark made in between, or lands after it, makes Undo take back the wrong step.
      if (reply?.ok) window.dispatchEvent(new CustomEvent("omarkie:glass-history", { detail: { note, vault, history: reply.value?.undoState, name } }));
      return reply;
    }).catch(() => undefined);
    void stepComing("glass", reply.then(reply => reply?.ok));
    return reply;
  };

  const clearLayer = async (layer: GlassLayerId) => {
    if (!editable || !scope || layers[layer].locked || !armed(`clear:${layer}`)) return;
    const reload = reloadLayers.current;
    setPulse(layer);
    try {
      const list = await window.desktop?.glass?.<DesktopReply<{ magnets?: unknown[] }>>({ note, vault, action: "list" }).catch(() => undefined);
      const magnets = (list?.ok && Array.isArray(list.value?.magnets) ? list.value.magnets : []) as { id?: string; kind?: string; fields?: { kind?: string; layer?: string } }[];
      const targets = magnets.filter(m => typeof m.id === "string" && magnetLayerOf(m) === layer);
      const historyGroup = crypto.randomUUID();
      let refusal: string | undefined;
      for (const target of targets) {
        const reply = await write(scope, { action: "delete", magnet: target.id, historyGroup }, glassStepName({ action: "clear-layer" }));
        if (!reply?.ok) refusal = reply?.error ?? t("Could not change the layer.");
      }
      window.dispatchEvent(new CustomEvent("omarkie:glass-history", { detail: { note, vault, reload: true } }));
      if (reloadLayers.current !== reload) return;
      if (refusal) onNotice(refusal);
      await reload?.();
    } finally {
      if (reloadLayers.current === reload) setPulse(undefined);
    }
  };

  const change = async (layer: string, patch: GlassLayerPatch) => {
    if (!editable || !scope) return false;
    const reload = reloadLayers.current;
    const { visible, locked, opacity } = patch;
    if (visible !== undefined || locked !== undefined || opacity !== undefined) patchGlassLayer(scope, layer, Object.fromEntries(Object.entries({ visible, locked, opacity }).filter(([, value]) => value !== undefined)));
    setPulse(layer);
    const reply = await write(scope, { action: "layer", layer, ...patch }, layerStepName(patch, patch.name !== undefined && patch.order !== undefined && !stack.some(entry => entry.id === layer)));
    if (reloadLayers.current !== reload) return false;
    setPulse(undefined);
    if (!reply?.ok) onNotice(reply?.error ?? t("Could not change the layer."));
    await reload?.();
    return !!reply?.ok;
  };

  const commitOpacity = (layer: string) => {
    const value = drafts[layer];
    if (value === undefined) return;
    setDrafts(current => ({ ...current, [layer]: undefined }));
    if (value !== layers[layer]?.opacity) void change(layer, { opacity: value });
  };

  const commitName = async () => {
    if (!naming || !scope) return;
    const name = naming.value.trim();
    if (nameTooLong) return;
    setNaming(null);
    if (!name) return;
    if (naming.id) { if (name !== stack.find(entry => entry.id === naming.id)?.name) void change(naming.id, { name }); return; }
    const id = newManualLayerId();
    const top = Math.max(0, ...stack.map(entry => entry.order));
    if (await change(id, { name, order: Math.floor(top) + 1 })) setActiveGlassLayer(scope, id);
  };

  const removeLayer = (id: string) => {
    if (!scope || layers[id]?.locked || !armed(`delete:${id}`)) return;
    if (active === id) setActiveGlassLayer(scope, undefined);
    if (solo === id) soloGlassLayer(scope, undefined);
    void change(id, { removed: true });
  };

  // Drop `id` just above `target`, or at the bottom of the annotation part when `target` is missing.
  const moveTo = (id: string, target: string | undefined) => {
    const others = stack.filter(entry => entry.id !== id);
    const at = target === undefined ? others.length : others.findIndex(entry => entry.id === target);
    if (at < 0) return;
    const above = others[at - 1]?.order, below = others[at]?.order;
    const order = above === undefined ? (below ?? 0) + 1 : below === undefined ? above - 1 : (above + below) / 2;
    if (stack.find(entry => entry.id === id)?.order !== order) void change(id, { order });
  };
  const moveByKey = (event: KeyboardEvent, id: string) => {
    if (!event.altKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
    event.preventDefault();
    const index = stack.findIndex(entry => entry.id === id);
    if (event.key === "ArrowUp" && index > 0) moveTo(id, stack[index - 1].id);
    if (event.key === "ArrowDown" && index < stack.length - 1) moveTo(id, stack[index + 2]?.id);
  };
  const dropOn = (event: DragEvent, target: string) => {
    if (!dragging) return;
    event.preventDefault();
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const lower = event.clientY > box.top + box.height / 2;
    const rest = stack.filter(entry => entry.id !== dragging);
    if (target !== dragging) moveTo(dragging, lower ? rest[rest.findIndex(entry => entry.id === target) + 1]?.id : target);
    setDragging(undefined);
  };

  const eyeClick = (event: MouseEvent, id: string) => {
    if (!scope) return;
    if (event.altKey) { soloGlassLayer(scope, solo === id ? undefined : id); return; }
    void change(id, { visible: !layers[id].visible });
  };

  // Alt+digit toggles a row's eye and Alt+Shift+digit shows only that row: Board 0, the stack top down, then Exam blanks and Landmarks.
  const order = ["board", ...stack.filter(entry => layers[entry.id]).map(entry => entry.id), "exam", "landmarks"];
  const shortcutOf = (id: string) => { const at = order.indexOf(id); return at >= 0 && at <= 9 ? at : undefined; };
  useEffect(() => {
    if (!glassOn) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (!event.altKey || event.ctrlKey || event.metaKey || event.defaultPrevented) return;
      const digit = /^Digit(\d)$/.exec(event.code)?.[1];
      // An app command on the same chord (Alt+Shift+5 is strikethrough on Linux and Windows) keeps it.
      if (!digit || commandForKey(event) || (event.target instanceof Element && event.target.closest("input, textarea"))) return;
      const eyes = [...document.querySelectorAll<HTMLButtonElement>(`.glass-layers [data-layer-key="${digit}"]`)];
      const eye = eyes.find(button => button.getClientRects().length) ?? eyes[0];
      if (!eye) return;
      event.preventDefault();
      if (!eye.disabled) eye.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true, altKey: event.shiftKey }));
    };
    // Capture: the rich editor keeps Alt+digit from bubbling.
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [glassOn]);

  // A workspace switch hands over layer visibility; it lands once Glass is on and the layers are loaded.
  useEffect(() => {
    if (!editable || !scope || !Object.keys(layers).length) return;
    const apply = () => {
      const next = takeLayerRestore();
      if (!next) return;
      for (const [id, visible] of Object.entries(next.visible)) if (layers[id] && layers[id].visible !== visible) void change(id, { visible });
      soloGlassLayer(scope, next.solo && layers[next.solo] ? next.solo : undefined);
    };
    apply();
    window.addEventListener("omarkie:layers-restore", apply);
    return () => window.removeEventListener("omarkie:layers-restore", apply);
  });
  const nameOf = (entry: GlassStackEntry) => entry.manual ? entry.name : t(glassLayerNames[entry.id]);
  // Next / previous layer key: the front layer steps down the stack (solo), then back to all; its name shows briefly.
  const [open, setOpen] = useState<string>();
  const [front, setFront] = useState<string>();
  useEffect(() => {
    const onStep = (event: Event) => {
      const step = (event as CustomEvent<string>).detail;
      if (step !== "layer-next" && step !== "layer-previous") return;
      if (!scope || !glassOn) { if (!event.defaultPrevented) { event.preventDefault(); onNotice(t("Glass is off. Press G to show glass, then its layers.")); } return; }
      const ids = stack.filter(entry => layers[entry.id]).map(entry => entry.id);
      if (!ids.length) return;
      const live = readGlassLayers();
      let next = live.note === scope ? live.solo : undefined;
      if (!event.defaultPrevented) {
        event.preventDefault();
        const ring: (string | undefined)[] = [undefined, ...ids];
        const at = Math.max(0, ring.indexOf(next));
        next = ring[(at + (step === "layer-next" ? 1 : -1) + ring.length) % ring.length];
        soloGlassLayer(scope, next);
      }
      const entry = stack.find(item => item.id === next);
      setFront(entry ? nameOf(entry) : t("All layers"));
    };
    return onLayerStep(onStep);
  });
  useEffect(() => {
    if (!front) return;
    const timer = window.setTimeout(() => setFront(undefined), 2500);
    return () => window.clearTimeout(timer);
  }, [front, solo]);
  const frontBadge = front && createPortal(<output className="glass-front-layer" data-front-layer aria-live="polite">{t("Front layer: {{layer}}", { layer: front })}</output>, document.body);

  if (!note) return null;
  if (!glassOn) return null;

  const total = (id: string) => (counts[id] ?? 0) + (validGlassLayer(id) ? studyCounts[id] ?? 0 : 0);
  const why = !saved ? t("Save the note to change its layers.") : "";
  const controls = (entry: GlassStackEntry) => {
    const { id } = entry, name = nameOf(entry), layer = layers[id], key = shortcutOf(id);
    if (!layer) return null;
    return <>
      <button type="button" className="glass-layer-eye" aria-pressed={layer.visible} data-solo={solo === id || undefined}
        data-layer-key={key} aria-keyshortcuts={key === undefined ? undefined : `Alt+${key}`}
        aria-label={t(layer.visible ? "Hide {{layer}} layer" : "Show {{layer}} layer", { layer: name })}
        title={why || `${t("Show or hide this layer. Alt-click: show only this layer.")}${key === undefined ? "" : ` · Alt+${key}`}`} disabled={!editable}
        onClick={event => eyeClick(event, id)}>
        {layer.visible ? <Eye size={14} aria-hidden="true" /> : <EyeOff size={14} aria-hidden="true" />}
      </button>
    </>;
  };
  const settings = (entry: GlassStackEntry) => {
    const { id } = entry, name = nameOf(entry), layer = layers[id];
    return <>
      <button type="button" className="glass-layer-lock" aria-pressed={layer.locked}
        aria-label={t(layer.locked ? "Unlock {{layer}} layer" : "Lock {{layer}} layer", { layer: name })}
        title={why || t("Lock: marks on this layer cannot be moved or edited.")} disabled={!editable}
        onClick={() => void change(id, { locked: !layer.locked })}>
        {layer.locked ? <Lock size={13} aria-hidden="true" /> : <Unlock size={13} aria-hidden="true" />}<span>{t(layer.locked ? "Unlock" : "Lock")}</span>
      </button>
      <label className="glass-layer-opacity" title={why || t("How see-through this layer is.")}>
        <span>{t("Opacity")}</span><input type="range" min="0" max="100" step="1" value={drafts[id] ?? layer.opacity}
          aria-label={t("{{layer}} opacity", { layer: name })} disabled={!editable}
          onChange={event => setDrafts(current => ({ ...current, [id]: Number(event.target.value) }))}
          onPointerUp={() => commitOpacity(id)} onKeyUp={() => commitOpacity(id)} onBlur={() => commitOpacity(id)} />
      </label>
    </>;
  };
  const label = (entry: GlassStackEntry) => t("{{layer}} layer, {{count}} marks", { layer: nameOf(entry), count: total(entry.id) });

  // The name picks the layer: it shows alone, and new notes land on it when it is one of yours.
  const pick = (entry: GlassStackEntry) => {
    if (!scope) return;
    const alone = solo === entry.id;
    soloGlassLayer(scope, alone ? undefined : entry.id);
    if (entry.manual) setActiveGlassLayer(scope, alone ? undefined : entry.id);
  };
  const anyShown = !!sheetsShown || Object.values(layers).some(layer => layer.visible);
  const showAll = () => {
    if (!scope) return;
    soloGlassLayer(scope, undefined);
    for (const [id, layer] of Object.entries(layers)) if (layer.visible === anyShown) void change(id, { visible: !anyShown });
    if (sheetsShown !== undefined && sheetsShown === anyShown) showSheets(!anyShown);
  };
  const nameInput = (id?: string) => <><input className="glass-layer-rename" autoFocus value={naming?.value ?? ""}
    aria-label={t(id ? "New name for this layer" : "Name of the new layer")} placeholder={t("Layer name")}
    onChange={event => setNaming(current => current && { ...current, value: event.target.value })}
    onBlur={() => void commitName()}
    onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); void commitName(); } if (event.key === "Escape") { event.preventDefault(); setNaming(null); } }} />
    <OverLimit text={naming?.value.trim() ?? ""} limit={layerNameLimit} /></>;
  const board = rows.board?.({ note, vault, saved, shortcut: shortcutOf("board") });
  const allEmpty = glassLayerIds.every(id => !total(id));
  return <section className="glass-layers" aria-label={t("Glass layers")}>
    {frontBadge}
    <header className="layers-head">
      <button type="button" className="glass-layer-eye" data-layers-all aria-pressed={anyShown} disabled={!editable} title={why || t("Show or hide every layer.")}
        aria-label={t(anyShown ? "Hide every layer" : "Show every layer")} onClick={showAll}>{anyShown ? <Eye size={14} aria-hidden="true" /> : <EyeOff size={14} aria-hidden="true" />}</button>
      <h2>{t("All layers")}</h2><HelpButton topic="layers" />
    </header>
    <ul className="glass-layer-list" onDragOver={event => { if (dragging) event.preventDefault(); }}>{stack.filter(entry => layers[entry.id]).map(entry => {
      const { id } = entry, layer = layers[id], count = total(id);
      const hint = entry.manual ? t("Your layer. Move a note or card here from its menu.") : t(autoHints[id as GlassLayerId]);
      return <li key={id} className="glass-layer-row" data-glass-layer-row={id} data-front={solo === id || undefined} data-manual={entry.manual || undefined}
        data-pulse={pulse === id || undefined} data-empty={!count || undefined} data-dragging={dragging === id || undefined}
        aria-label={label(entry)} title={`${nameOf(entry)}: ${hint}${count ? "" : ` ${t("Empty for now.")}`} ${t("Alt+Up or Alt+Down moves it.")}`}
        draggable={editable && !naming} tabIndex={-1}
        onDragStart={event => { event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", id); setDragging(id); }}
        onDragEnd={() => setDragging(undefined)} onDragOver={event => { if (dragging) event.preventDefault(); }} onDrop={event => dropOn(event, id)}
        onKeyDown={event => editable && moveByKey(event, id)}>
        {controls(entry)}
        {naming?.id === id ? nameInput(id) : <button type="button" className="glass-layer-name" aria-pressed={solo === id} disabled={!editable}
          onClick={() => pick(entry)} onDoubleClick={() => entry.manual && editable && !nameTooLong && setNaming({ id, value: entry.name })}>{nameOf(entry)}</button>}
        {layer.locked && <Lock className="glass-layer-locked" size={12} aria-hidden="true" />}
        <small aria-hidden="true">{count || ""}</small>
        <button type="button" className="glass-layer-more" data-layer-more={id} aria-expanded={open === id} aria-label={t("More for {{layer}}", { layer: nameOf(entry) })} title={t("Opacity, lock and more")}
          onClick={() => setOpen(value => value === id ? undefined : id)}><Ellipsis size={14} aria-hidden="true" /></button>
        <div className="glass-layer-settings" hidden={open !== id}>
          {settings(entry)}
          {entry.manual ? <>
            <button type="button" className="glass-layer-rename-open" disabled={!editable || nameTooLong} onClick={() => { setOpen(undefined); setNaming({ id, value: entry.name }); }}><TextCursorInput size={13} aria-hidden="true" /><span>{t("Rename")}</span></button>
          <button type="button" className="glass-layer-pencil" aria-pressed={active === id} disabled={!editable}
            aria-label={t("Draw on {{layer}}", { layer: nameOf(entry) })}
            title={why || t("Pencil: new notes and cards land on this layer.")}
            onClick={() => scope && setActiveGlassLayer(scope, active === id ? undefined : id)}><PencilLine size={13} aria-hidden="true" /><span>{t("New notes go here")}</span></button>
          <button type="button" className="glass-layer-delete" data-confirm={confirm === `delete:${id}` || undefined} disabled={!editable || layer.locked}
            aria-label={confirm === `delete:${id}` ? t("Confirm delete {{layer}} layer", { layer: nameOf(entry) }) : t("Delete {{layer}} layer", { layer: nameOf(entry) })}
            title={layer.locked ? t("Unlock the layer to delete it.") : confirm === `delete:${id}` ? t("Click again to delete. Its marks go back to their own layers.") : t("Delete layer. Its marks go back to their own layers.")}
            onClick={() => removeLayer(id)}>{confirm === `delete:${id}` ? <Trash2 size={13} aria-hidden="true" /> : <X size={13} aria-hidden="true" />}<span>{t("Delete layer")}</span></button>
          </> : editable && !layer.locked && (counts[id] ?? 0) > 0 && <button type="button" className="glass-layer-clear" data-glass-layer-clear={id}
          data-confirm={confirm === `clear:${id}` || undefined}
          aria-label={confirm === `clear:${id}` ? t("Confirm clear {{layer}} layer", { layer: nameOf(entry) }) : t("Clear {{layer}} layer", { layer: nameOf(entry) })}
          title={confirm === `clear:${id}` ? t("Click again to move all marks on this layer to Trash") : t("Clear layer (moves to Trash)")}
          onClick={() => void clearLayer(id as GlassLayerId)}><Trash2 size={13} aria-hidden="true" /><span>{t("Clear layer")}</span></button>}
        </div>
      </li>;
    })}{sheets}</ul>
    <div className="glass-layer-new">
      {naming && !naming.id ? nameInput() : <button type="button" data-layer-new disabled={!editable}
        title={why || t("New layer: a named layer of your own. New notes and cards land on it while its pencil is on.")}
        onClick={() => setNaming({ value: "" })}><Plus size={13} aria-hidden="true" /><span>{t("New layer")}</span></button>}
      {flatten}
    </div>
    <div className="glass-layer-board" data-layer-row="board">
      {board ?? <button type="button" className="glass-layer-board-open" disabled={!openBoard}
        title={openBoard ? t("Open the filled board") : t("The board needs a note saved in a folder.")}
        onClick={() => openBoard?.()}><LayoutDashboard size={14} aria-hidden="true" /><span>{t("Note board")}</span></button>}
    </div>
    {rows.drafts?.({ note, vault, saved })}
    {rows.gaps?.({ note, vault, saved })}
    {rows.exam?.({ note, vault, saved, shortcut: shortcutOf("exam") })}
    {rows.landmarks?.({ note, vault, saved, shortcut: shortcutOf("landmarks") })}
    {rows.edits?.({ note, vault, saved })}
    {allEmpty && (
      <div className="glass-layers-empty-box">
        <p className="glass-layers-empty">{t("Layers appear when you first add ink, a note, a photo, a card or a comment.")}</p>
        {saved && !drawOn && onToggleGlass && (
          <button type="button" className="glass-layers-draw" onClick={onToggleGlass}>
            <PenTool size={13} aria-hidden="true" />
            <span>{t("Draw", { context: "view" })}</span>
          </button>
        )}
      </div>
    )}
  </section>;
}
