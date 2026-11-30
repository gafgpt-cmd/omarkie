import { createContext } from "react";
import { evidenceFits, type FoldLine, type FoldMeta, type WrittenUnit } from "../../../shared/fold-format.mjs";
import type { DocumentUnit } from "../../../shared/fold-units.mjs";
import { t } from "../../i18n";
import type { FoldRouteView, FoldState } from "../../types";
import type { FoldStop } from "./stops";
import type { LadderState } from "./useLadder";

interface ModelLine { entry: Pick<WrittenUnit, "takeaway" | "topic"> & Partial<Pick<WrittenUnit, "key" | "checks">>; stale: boolean; meta: FoldMeta }
export type ModelLines = ReadonlyMap<string, ModelLine>;
export const TopicModelLines = createContext<ModelLines | undefined>(undefined);

export function projectLadder(state: FoldState | null, units: DocumentUnit[], failed: ReadonlySet<string> | undefined) {
  const result = new Map<string, ModelLine>();
  const fold = state?.fold;
  if (!state || !fold || fold.meta.slot !== "ladder") return result;
  const recorded = new Map(fold.units.map(unit => [unit.elementId, unit.hash]));
  const current = new Map(units.map(unit => [unit.elementId, unit]));
  const written = new Map<string, ModelLine["entry"]>(fold.written.map(entry => [entry.elementId, entry]));
  for (const entry of fold.sections) written.set(entry.elementId, entry);
  const fits = (line: FoldLine) => line.by === "author" || line.evidence.every(span => {
    const unit = current.get(span.elementId);
    return !!unit && recorded.get(span.elementId) === unit.hash && evidenceFits(unit.text.normalize("NFC"), span);
  });
  for (const chunk of state.chunks) {
    if (chunk.state !== "written" && chunk.state !== "stale") continue;
    for (const id of chunk.unitIds) {
      const unit = current.get(id), entry = written.get(id);
      if (!unit || !entry || unit.raw || recorded.get(id) !== unit.hash || failed?.has(id)) continue;
      if ((entry.key && !fits(entry.key)) || !fits(entry.takeaway) || !fits(entry.topic)) continue;
      result.set(id, { entry, stale: chunk.state === "stale", meta: fold.meta });
    }
  }
  return result;
}

function routeName(route: Pick<FoldRouteView, "route" | "agent">) {
  return route.route === "agent" ? route.agent ?? t("Local agent") : route.route === "payload" ? t("Payload") : t("local");
}

export function ModelText({ model, stop }: { model?: ModelLine; stop: FoldStop }) {
  if (!model || (stop !== "key" && stop !== "takeaway" && stop !== "topic")) return null;
  const { entry, stale, meta } = model, line = entry[stop];
  if (!line) return null;
  const restored = line.by === "author" && entry.checks && Object.values(entry.checks).includes("fail");
  if (line.by === "author" && !restored) return null;
  return <div className="fold-model-line" data-stale={stale || undefined}>
    {line.by === "model" ? <><span className="fold-model-copy">{line.text}</span> <small>{t("Model")} · {routeName(meta)} · {meta.model}{stale && ` · ${t("Source changed")}`}</small></>
      : <small>{t("Restored from source")}</small>}
  </div>;
}

export function FoldLadder({ ladder, rail = false }: { ladder: LadderState; rail?: boolean }) {
  const { supported, state, run, offline, busy, saved, error } = ladder;
  if (!supported) return rail ? <p className="fold-hint">{t("Local fold · model lines when you choose")}</p> : null;
  const route = state?.route;
  const meta = state?.fold?.meta;
  const written = state?.chunks.filter(chunk => chunk.state === "written").length ?? 0;
  const stale = !!state?.stale;
  const reason = offline ? route?.code === "FOLD_OFFLINE" ? route.message : t("Model route unavailable. Showing local fold.")
    : !saved ? t("Save the note to ask a model.") : route?.message ?? (error && (state ? t("Fold failed. Try again.") : error));
  const status = busy ? run?.total ? t("Writing · {{done}}/{{total}}", { done: run.done, total: run.total }) : t("Writing model fold…")
    : stale ? t("Some sections changed") : written && !offline ? written === state?.chunks.length ? t("Model") : t("Partly written") : t("local");
  const action = offline || error ? t("Retry") : stale ? t("Update model fold") : t("Write model fold");
  const runAction = stale && !error && !offline ? ladder.update : ladder.runModel;
  const date = meta?.created ? new Date(meta.created) : null;
  return <div className="fold-ladder-controls" data-rail={rail || undefined}>
    {(rail || busy || stale || !!written || !!reason || !!run) && <div className="fold-ladder-summary">
      <span role={offline || error ? "alert" : "status"}>
        {status}{reason && ` · ${reason}`}
        {!busy && !!run?.warnings && ` · ${t("Some lines were restored from source")}`}
      </span>
      {rail && <><small className="fold-route">{routeName(busy || offline ? route ?? { route: "local" } : meta ?? route ?? { route: "local" })}</small>
        {date && !offline && <time className="fold-age" dateTime={meta?.created}>{date.toLocaleString([], { dateStyle: "short", timeStyle: "short" })}</time>}</>}
      {rail && run?.calls !== undefined && <small>{t("{{calls}} calls · {{seconds}} s", { calls: run.calls, seconds: (run.ms ?? 0) / 1000 })}</small>}
    </div>}
    {busy ? <button type="button" onClick={() => void ladder.cancel()}>{t("Cancel")}</button>
      : saved && (route?.route !== "local" || error) && <button type="button" disabled={!route?.ready && !error}
        title={route?.egress.destination ?? undefined} onClick={() => route?.ready ? void runAction() : ladder.reload()}>{action}</button>}
    {!busy && !!route?.ready && saved && route.egress.destination && <small className="fold-ladder-destination">{route.egress.destination} · {route.model}</small>}
  </div>;
}
