import { useLayoutEffect, useRef } from "react";
import { X } from "lucide-react";
import { goToStep, useHistoryList, type HistoryStep } from "../app-history";
import { ownerNames, textStepName } from "../history-names";
import { t } from "../i18n";
import { useRightPanel } from "./right-panel";
import "./history-panel.css";

// Every step name a part of the app can record, translated here so the catalogs carry each one.
function stepLabels(): Record<string, string> {
  return {
    "Type text": t("Type text"), "Delete text": t("Delete text"), "Edit text": t("Edit text"), Paste: t("Paste"), Cut: t("Cut"), Drop: t("Drop"),
    "Format text": t("Format text"), "Edit table": t("Edit table"), "New line": t("New line"),
    "Add card": t("Add card"), "Add sticky note": t("Add sticky note"), Draw: t("Draw"), "Add arrow": t("Add arrow"), "Add sticker": t("Add sticker"),
    "Add image": t("Add image"), "Add label": t("Add label"), "Add clipping": t("Add clipping"), "Add page": t("Add page"), "Cut out": t("Cut out"),
    Measure: t("Measure"), Trace: t("Trace"), "Add comparison": t("Add comparison"), "Add tile": t("Add tile"), "Add bubble": t("Add bubble"),
    "Add comment": t("Add comment"), Highlight: t("Highlight"), "Add timeline": t("Add timeline"), "Add timestamp": t("Add timestamp"),
    "Add mark": t("Add mark"), "Delete mark": t("Delete mark"), "Restore mark": t("Restore mark"), "Move to layer": t("Move to layer"),
    "Move mark": t("Move mark"), "Edit mark": t("Edit mark"), "Change layer": t("Change layer"), "Clear layer": t("Clear layer"),
    Flatten: t("Flatten"), "Add voice memo": t("Add voice memo"), "Glass change": t("Glass change"),
    "Add layer": t("Add layer"), "Delete layer": t("Delete layer"), "Rename layer": t("Rename layer"), "Reorder layers": t("Reorder layers"),
    "Show layer": t("Show layer"), "Hide layer": t("Hide layer"), "Lock layer": t("Lock layer"), "Unlock layer": t("Unlock layer"), "Layer opacity": t("Layer opacity"),
    "Add sheet": t("Add sheet"), "Add note": t("Add note"), "Draw link": t("Draw link"), "Rate confidence": t("Rate confidence"),
    "Delete sheet": t("Delete sheet"), "Delete note": t("Delete note"), "Delete highlight": t("Delete highlight"), "Delete link": t("Delete link"),
    Delete: t("Delete"), Add: t("Add"), "Change sheet": t("Change sheet"), "Change highlight": t("Change highlight"), "Edit note": t("Edit note"),
    "Study change": t("Study change"), "Make cards": t("Make cards"), "Accept cards": t("Accept cards"), "Move on board": t("Move on board"),
    "Send to board": t("Send to board"), "Send from Fold": t("Send from Fold"),
  };
}
export const stepLabel = (step: HistoryStep, labels = stepLabels()) => {
  const name = step.text ? textStepName(step.text.kind, step.text.inserted) : step.name ?? ownerNames[step.owner];
  return (name && labels[name]) || t("Change");
};

// The app's one Undo history, named like Photoshop's: oldest at the top, the current step marked, steps taken back greyed until a new step cuts them.
// A click jumps to the state right after that step through the same Undo and Redo the keys use.
export function HistoryPanel({ close }: { close(): void }) {
  const panel = useRightPanel("history");
  const { steps, at } = useHistoryList();
  const labels = stepLabels();
  const list = useRef<HTMLOListElement>(null);
  useLayoutEffect(() => { list.current?.querySelector("[aria-current]")?.scrollIntoView({ block: "nearest" }); }, [at, steps.length]);
  return <aside className="payload-panel history-panel" data-history-panel data-focus-region="side" aria-label={t("History")} {...panel.attributes}>
    {panel.edge}
    <header>
      <h2>{t("History")}</h2>
      <span className="right-panel-actions">{panel.wideToggle}{panel.toggle}
        <button type="button" className="icon-button" aria-label={t("Close history")} title={t("Close history")} onClick={close}><X size={15} aria-hidden="true" /></button></span>
    </header>
    <div className="payload-body"><ol ref={list} className="history-steps" aria-label={t("Undo history")}>
      <li><button type="button" data-history-step={0} aria-current={at === 0 ? "step" : undefined} onClick={() => void goToStep()}>{t("Start")}</button></li>
      {steps.map((step, index) => <li key={index}>
        <button type="button" data-history-step={index + 1} data-undone={index >= at || undefined} aria-current={index === at - 1 ? "step" : undefined}
          onClick={() => void goToStep(step)}>{stepLabel(step, labels)}</button>
      </li>)}
    </ol>
    {!steps.length && <p className="dialog-note history-empty">{t("No steps yet. Each edit you make is listed here.")}</p>}</div>
  </aside>;
}
