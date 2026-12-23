import { useEffect, useRef, useState } from "react";
import { Bot, Check, CircleHelp, Plus, X } from "lucide-react";
import { glassLayerNames, glassLayerOf } from "../../shared/glass-layers.mjs";
import { draftRuns, type DraftCredit, type DraftRow, type GapRow } from "../../shared/glass-draft.mjs";
import type { GlassPlacement } from "../glass/anchor-map";
import type { ArrowRoute } from "../glass/arrow-model";
import { host } from "../host";
import { t } from "../i18n";

// The pair hangs from the frame's right end; on a narrow mark at the left edge that would carry it off the page.
function keepOnPage(bar: HTMLDivElement | null) {
  const frame = bar?.parentElement;
  if (!bar || !frame) return;
  bar.style.left = bar.style.right = "";
  if (frame.offsetLeft + bar.offsetLeft < 0) { bar.style.left = `${-frame.offsetLeft}px`; bar.style.right = "auto"; }
}

// Cards have their own Accept button; every other draft gets a dashed frame and this pair.
const ownControls = new Set(["card"]);

function CreditChip({ credit }: { credit: DraftCredit }) {
  const name = credit.title || (URL.parse(credit.url ?? "")?.hostname ?? credit.url ?? "");
  const extra = [credit.date, credit.licence].filter(Boolean).join(" · ");
  const title = [t("Source: {{name}}", { name }), extra, credit.url].filter(Boolean).join("\n");
  const url = credit.url;
  return url
    ? <a className="glass-draft-credit" data-draft-credit href={url} rel="noreferrer" title={title}
      onClick={event => { event.preventDefault(); void host.openLink(url).catch(() => undefined); }}>{name}</a>
    : <span className="glass-draft-credit" data-draft-credit title={title}>{name}</span>;
}

function routeBox(route: ArrowRoute) {
  const points = [route.from, route.to, route.label, ...route.bends];
  const xs = points.map(point => point.x), ys = points.map(point => point.y);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

export function DraftMarks({ rows, places, routes, onAccept, onReject }: {
  rows: readonly DraftRow[]; places: Record<string, GlassPlacement>; routes: readonly ArrowRoute[]; onAccept(ids: string[]): void; onReject(ids: string[]): void;
}) {
  return <>{rows.map(row => {
    if (ownControls.has(row.kind)) return null;
    const route = routes.find(item => item.id === row.id);
    const placed = places[row.id];
    const place = route ? routeBox(route) : placed?.status === "resolved" ? placed : undefined;
    if (!place) return null;
    const by = row.by || "ai";
    // The frame stops at the page edges: the bar hangs 2px past it, so it keeps that much room on the right.
    const left = Math.max(0, place.x - 4);
    return <div key={row.id} className="glass-draft" data-glass-draft={row.id} data-glass-layer={glassLayerOf(row.kind) ?? "notes"}
      style={{ left: `${left}px`, top: `${place.y - 4}px`, width: `min(${place.x + place.width + 4 - left}px, calc(100% - ${left + 2}px))`, height: `${place.height + 8}px` }}>
      <div className="glass-draft-bar" ref={bar => keepOnPage(bar)} role="group" aria-label={t("Draft by {{by}}", { by })}>
        <span className="glass-draft-tag" title={t("Draft by {{by}}. Not in review, export or the board until you accept it.", { by })}>
          <Bot size={11} aria-hidden="true" />{by === "ai" ? t("AI") : by}</span>
        {row.credit && <CreditChip credit={row.credit} />}
        <button type="button" data-draft-accept={row.id} aria-label={t("Accept draft")} title={t("Accept draft: keep it as your own mark")}
          onClick={() => onAccept([row.id])}><Check size={12} aria-hidden="true" /></button>
        <button type="button" data-draft-reject={row.id} aria-label={t("Reject draft")} title={t("Reject draft: remove it (Undo brings it back)")}
          onClick={() => onReject([row.id])}><X size={12} aria-hidden="true" /></button>
      </div>
    </div>;
  })}</>;
}

// The Layers panel row: drafts waiting, then accept or clear per layer, per run, or all at once.
export function DraftTray({ rows, onAccept, onReject, openAt }: { rows: readonly DraftRow[]; onAccept(ids: string[]): void; onReject(ids: string[]): void; openAt?: number }) {
  const [open, setOpen] = useState(false), [opened, setOpened] = useState(openAt);
  const tray = useRef<HTMLDivElement>(null);
  // A finished Study it up run opens the tray so the review starts where the drafts are.
  if (openAt !== opened) { setOpened(openAt); if (openAt) setOpen(true); }
  useEffect(() => { if (openAt) tray.current?.scrollIntoView({ block: "nearest" }); }, [openAt, rows.length]);
  if (!rows.length) return null;
  const all = rows.map(row => row.id);
  const layers = new Map<string, string[]>();
  for (const row of rows) layers.set(row.layer, [...(layers.get(row.layer) ?? []), row.id]);
  const runs = draftRuns(rows);
  const layerName = (id: string) => glassLayerNames[id] ? t(glassLayerNames[id]) : t("Your layer");
  const pair = (key: string, ids: string[], name: string) => <span className="glass-draft-actions">
    <button type="button" data-draft-accept-group={key} aria-label={t("Accept drafts in {{name}} ({{n}})", { n: ids.length, name })}
      title={t("Accept drafts in {{name}} ({{n}})", { n: ids.length, name })} onClick={() => onAccept(ids)}><Check size={12} aria-hidden="true" /></button>
    <button type="button" data-draft-reject-group={key} aria-label={t("Reject drafts in {{name}} ({{n}})", { n: ids.length, name })}
      title={t("Reject drafts in {{name}} ({{n}}). One Undo brings them back.", { n: ids.length, name })} onClick={() => onReject(ids)}><X size={12} aria-hidden="true" /></button>
  </span>;
  return <div ref={tray} className="glass-draft-tray" data-layer-row="drafts" data-glass-drafts={rows.length}>
    <div className="glass-layer-row glass-layer-overlay">
      <button type="button" className="glass-draft-open" aria-expanded={open} data-draft-tray-toggle
        title={t("Drafts the agent proposed. Accept keeps them; reject removes them.")} onClick={() => setOpen(value => !value)}>
        <Bot size={14} aria-hidden="true" /><span className="glass-layer-name">{t("Drafts")}</span></button>
      <small aria-hidden="true">{rows.length}</small>
      <button type="button" data-draft-accept-all aria-label={t("Accept all drafts")} title={t("Accept all drafts")} onClick={() => onAccept(all)}>
        <Check size={13} aria-hidden="true" /></button>
    </div>
    {open && <ul className="glass-draft-groups">
      {[...layers].map(([layer, ids]) => <li key={`layer:${layer}`} data-draft-layer={layer}>
        <span>{layerName(layer)}</span><small>{ids.length}</small>{pair(`layer:${layer}`, ids, layerName(layer))}</li>)}
      {runs.length > 1 && runs.map((run, at) => {
        const name = t("Run {{n}}", { n: runs.length - at });
        return <li key={`run:${run.run ?? ""}`} data-draft-run={run.run ?? ""}><span>{name}</span><small>{run.ids.length}</small>{pair(`run:${run.run ?? ""}`, run.ids, name)}</li>;
      })}
    </ul>}
  </div>;
}

// What is missing: every term the note uses but never defines, each with a one-click draft definition card.
export function GapSheet({ rows, onFix }: { rows: readonly GapRow[]; onFix(row: GapRow): void }) {
  if (!rows.length) return null;
  return <div className="glass-draft-tray" data-layer-row="gaps" data-glass-gaps={rows.length}>
    <div className="glass-layer-row glass-layer-overlay">
      <span className="glass-draft-open" title={t("What is missing: terms this note uses but never defines.")}>
        <CircleHelp size={14} aria-hidden="true" /><span className="glass-layer-name">{t("What is missing")}</span></span>
      <small aria-hidden="true">{rows.length}</small>
    </div>
    <ul className="glass-draft-groups">
      {rows.map(row => <li key={row.id} data-gap={row.term}><span>{row.term}</span>
        <span className="glass-draft-actions">
          <button type="button" data-gap-fix={row.term} disabled={row.fixed}
            aria-label={row.fixed ? t("Definition card added for {{term}}", { term: row.term }) : t("Add a definition card for {{term}}", { term: row.term })}
            title={row.fixed ? t("Definition card added for {{term}}", { term: row.term }) : t("Add a draft card asking what {{term}} is; ask the Tutor or write the answer. Undo removes it.", { term: row.term })}
            onClick={() => onFix(row)}>{row.fixed ? <Check size={12} aria-hidden="true" /> : <Plus size={12} aria-hidden="true" />}</button>
        </span></li>)}
    </ul>
  </div>;
}
