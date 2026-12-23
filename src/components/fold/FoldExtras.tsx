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
  exportFold?: { disabled: boolean; reason?: string; run(): void };
  exportSlides?: { disabled: boolean; reason?: string; run(): void };
  recall?: ReactNode;
  patient?: ReactNode;
  group?: Ref<HTMLDivElement>;
}) {
  const isStudy = index === STOPS.length, level = isStudy ? stopLabel("estudio") : stopLabel(STOPS[index]);
  // A disabled button says why in its tooltip and to screen readers.
  const blocked = disabled ? t("Too short to fold") : edition ? t("Close the edition comparison first.") : isStudy ? t("Not available in Estudio.") : undefined;
  const cutReason = blocked ?? (index === 0 || index === STOPS.length - 1 ? t("Pick a middle level first.") : undefined);
  const editionReason = isStudy ? t("Not available in Estudio.") : toggleEdition ? undefined : t("No earlier edition of this note here.");
  const tip = (label: string, reason?: string) => reason ? `${label}: ${reason}` : label;
  const slidesReason = exportSlides ? exportSlides.reason : t("Move to Key or Estudio first.");
  return <div ref={group} role="group" className="fold-extras" aria-label={t("Compare and export")}>
    <button type="button" className="fold-cut-toggle" aria-pressed={cut} disabled={!!cutReason} aria-description={cutReason} title={tip(t("Compare with Full · C"), cutReason)} onClick={toggleCut}>
      <span>{t("Corte")}</span><kbd aria-hidden="true">C</kbd>
    </button>
    <button type="button" className="fold-cut-toggle fold-growth-toggle" aria-pressed={growing} disabled={!!blocked} aria-description={blocked} aria-label={t("How it grew")} title={tip(t("How it grew · T"), blocked)} onClick={toggleGrowth}>
      <span>{t("Growth")}</span><kbd aria-hidden="true">T</kbd>
    </button>
    <button type="button" className="fold-edition-toggle" aria-pressed={edition} disabled={!!editionReason} aria-description={editionReason} title={tip(t("Compare with an earlier edition · E"), editionReason)} onClick={toggleEdition}>
      <span>{t("Edition")}</span><kbd aria-hidden="true">E</kbd>
    </button>
    {exportFold && <button type="button" className="fold-export" aria-disabled={exportFold.disabled || undefined} aria-description={exportFold.reason}
      aria-label={t("Export {{level}} as Markdown", { level })} title={exportFold.reason ? tip(t("Export {{level}} as Markdown", { level }), exportFold.reason) : `${t("Export {{level}} as Markdown", { level })} · Enter`}
      onClick={() => { if (!exportFold.disabled) exportFold.run(); }}>
      <Download size={15} aria-hidden="true" /><span>{t("Markdown")}</span>
    </button>}
    {exportFold && <button type="button" className="fold-export" data-unavailable={!exportSlides || undefined}
      aria-disabled={!exportSlides || exportSlides.disabled || undefined} aria-description={slidesReason}
      aria-label={t("Export {{level}} as Marp slides", { level })}
      title={slidesReason ? tip(t("Export {{level}} as Marp slides", { level }), slidesReason) : `${t("Export {{level}} as Marp slides", { level })} · Enter`}
      onClick={() => { if (exportSlides && !exportSlides.disabled) exportSlides.run(); }}>
      <Presentation size={15} aria-hidden="true" /><span>{t("Slides")}</span>
    </button>}
    {recall}
    {patient}
  </div>;
}
