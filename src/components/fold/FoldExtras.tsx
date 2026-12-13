import type { ReactNode, Ref } from "react";
import { Download, Presentation } from "lucide-react";
import { t } from "../../i18n";
import { STOPS, stopLabel } from "./stops";

// Compare and export: one labelled group, always visible, so it can mount in the Fold bar or a layer row as is.
export function FoldExtras({ index, disabled, cut, toggleCut, growing, toggleGrowth, edition, toggleEdition, exportFold, exportSlides, recall, patient, group }: {
  index: number;
  disabled: boolean;
  cut: boolean;
  toggleCut(): void;
  growing: boolean;
  toggleGrowth(): void;
  edition: boolean;
  toggleEdition?(): void;
  exportFold?: { disabled: boolean; run(): void };
  exportSlides?: { disabled: boolean; run(): void };
  recall?: ReactNode;
  patient?: ReactNode;
  group?: Ref<HTMLDivElement>;
}) {
  const isStudy = index === STOPS.length, level = isStudy ? stopLabel("estudio") : stopLabel(STOPS[index]);
  return <div ref={group} role="group" className="fold-extras" aria-label={t("Compare and export")}>
    <button type="button" className="fold-cut-toggle" aria-pressed={cut} disabled={disabled || edition || isStudy || index === 0 || index === STOPS.length - 1} title={t("Compare with Full · C")} onClick={toggleCut}>
      <span>{t("Corte")}</span><kbd aria-hidden="true">C</kbd>
    </button>
    <button type="button" className="fold-cut-toggle fold-growth-toggle" aria-pressed={growing} disabled={disabled || edition || isStudy} aria-label={t("How it grew")} title={t("How it grew · T")} onClick={toggleGrowth}>
      <span>{t("Growth")}</span><kbd aria-hidden="true">T</kbd>
    </button>
    <button type="button" className="fold-edition-toggle" aria-pressed={edition} disabled={!toggleEdition || isStudy} title={t("Compare with an earlier edition · E")} onClick={toggleEdition}>
      <span>{t("Edition")}</span><kbd aria-hidden="true">E</kbd>
    </button>
    {exportFold && <button type="button" className="fold-export" aria-disabled={exportFold.disabled || undefined}
      aria-label={t("Export {{level}} as Markdown", { level })} title={`${t("Export {{level}} as Markdown", { level })} · Enter`}
      onClick={() => { if (!exportFold.disabled) exportFold.run(); }}>
      <Download size={15} aria-hidden="true" /><span>{t("Markdown")}</span>
    </button>}
    {exportFold && <button type="button" className="fold-export" data-unavailable={!exportSlides || undefined}
      aria-disabled={!exportSlides || exportSlides.disabled || undefined} aria-description={exportSlides ? undefined : t("Move to Key or Estudio first.")}
      aria-label={t("Export {{level}} as Marp slides", { level })}
      title={exportSlides ? `${t("Export {{level}} as Marp slides", { level })} · Enter` : `${t("Export {{level}} as Marp slides", { level })}: ${t("Move to Key or Estudio first.")}`}
      onClick={() => { if (exportSlides && !exportSlides.disabled) exportSlides.run(); }}>
      <Presentation size={15} aria-hidden="true" /><span>{t("Marp")}</span>
    </button>}
    {recall}
    {patient}
  </div>;
}
