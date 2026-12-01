import { useRef, type ReactNode } from "react";
import { Download, Presentation } from "lucide-react";
import { t } from "../../i18n";
import { STOPS, snapStop, stepStop, stopLabel as labelOf } from "./stops";

const stopLabel = (index: number) => labelOf(STOPS[index]);

// Five local stops, then Estudio, the lecture player, the Marks and Hits modes, Corte, Cómo creció, and Nueva edición.
// With marks on the note, each stop also says how many of them it shows. The growth scrubber or fold-mode row takes the hint's row.
export function FoldBar({ index, percents, merged = -1, ticks, disabled, hint, pick, scrub, release, study, cut, toggleCut, growing, toggleGrowth, edition, toggleEdition, exportFold, exportSlides, player, recall, patient, modes, children }: {
  index: number;
  percents: number[];
  // A stop that shows the same as the one before it: hidden, and the slider steps over it.
  merged?: number;
  ticks?: readonly { shown: number; total: number }[];
  disabled: boolean;
  hint: boolean;
  pick(index: number): void;
  scrub(value: number): void;
  release(value: number): void;
  study: { available: boolean; reason: string; shown: number; total: number };
  cut: boolean;
  toggleCut(): void;
  growing: boolean;
  toggleGrowth(): void;
  // The stops fold what changed since an earlier edition; absent when no other note can be one.
  edition: boolean;
  toggleEdition?(): void;
  exportFold?: { disabled: boolean; run(): void };
  exportSlides?: { disabled: boolean; run(): void };
  player?: ReactNode;
  recall?: ReactNode;
  patient?: ReactNode;
  // Fold modes that keep only some passages (marked ones, search hits), beside the stops.
  modes?: ReactNode;
  children?: ReactNode;
}) {
  const track = useRef<HTMLDivElement>(null), drag = useRef<{ id: number; moved: boolean; x: number; value: number } | null>(null);
  // Piecewise between stop label centres, so the thumb lands on a label at each whole stop.
  const valueAt = (x: number) => {
    const shown = [...track.current!.querySelectorAll<HTMLElement>(study.available ? "[data-stop]:not([data-merged])" : "[data-stop]:not(.fold-estudio):not([data-merged])")];
    const centres = shown.map(item => { const rect = item.getBoundingClientRect(); return rect.left + rect.width / 2; });
    const at = shown.map(item => item.classList.contains("fold-estudio") ? STOPS.length : STOPS.indexOf(item.dataset.stop as typeof STOPS[number]));
    if (x <= centres[0]) return at[0];
    for (let i = 1; i < centres.length; i++) if (x <= centres[i]) return at[i - 1] + (x - centres[i - 1]) / (centres[i] - centres[i - 1]) * (at[i] - at[i - 1]);
    return at[at.length - 1];
  };
  const isStudy = index === STOPS.length, last = STOPS.length - Number(!study.available);
  const label = isStudy ? labelOf("estudio") : stopLabel(index), tick = isStudy ? study : ticks?.[index];
  const words = isStudy ? label : t("{{level}}, {{percent}}% of words", { level: label, percent: percents[index] });
  return <div className="fold-bar" data-disabled={disabled || undefined}>
    {children ?? (disabled ? <p className="fold-bar-note" role="status">{t("Too short to fold")}</p> : hint && <p className="fold-bar-note">{t("Local fold · model lines when you choose")}</p>)}
    <div className="fold-bar-row">
      <div ref={track} className="fold-track" role="slider" tabIndex={disabled ? -1 : 0} aria-label={t("Fold level")} aria-disabled={disabled || undefined}
        aria-valuemin={1} aria-valuemax={last + 1} aria-valuenow={index + 1} aria-description={study.available ? undefined : study.reason}
        aria-valuetext={disabled ? t("Too short to fold") : tick?.total ? (isStudy ? `${label} · ${tick.shown}/${tick.total}` : t("{{level}}, {{percent}}% of words, {{shown}}/{{total}} marks", { level: label, percent: percents[index], shown: tick.shown, total: tick.total })) : words}
        onKeyDown={event => {
          if (disabled) return;
          const step = event.key === "ArrowRight" || event.key === "ArrowUp" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowDown" ? -1 : 0;
          const next = step ? stepStop(index, step, merged) : event.key === "Home" ? 0 : event.key === "End" ? last : null;
          if (next === null) return;
          event.preventDefault(); event.stopPropagation();
          pick(Math.max(0, Math.min(last, next)));
        }}
        onPointerDown={event => {
          if (disabled || event.button !== 0 || (event.target as Element).closest("[data-unavailable]")) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { id: event.pointerId, moved: false, x: event.clientX, value: index };
        }}
        onPointerMove={event => {
          const current = drag.current;
          if (!current || current.id !== event.pointerId) return;
          if (!current.moved && Math.abs(event.clientX - current.x) < 3) return;
          current.moved = true;
          current.value = valueAt(event.clientX);
          scrub(current.value);
        }}
        onPointerUp={event => {
          const current = drag.current;
          if (!current || current.id !== event.pointerId) return;
          drag.current = null;
          const value = valueAt(event.clientX);
          if (current.moved) release(value); else pick(snapStop(value, merged));
        }}
        onLostPointerCapture={() => { if (drag.current?.moved) release(drag.current.value); drag.current = null; }}>
        {STOPS.map((stop, i) => <span key={stop} data-stop={stop} className="fold-stop" aria-hidden="true" data-current={i === index || undefined} data-merged={i === merged || undefined}>
          <span>{stopLabel(i)}</span><small>{percents[i]}%</small>
          {!!ticks?.[i]?.total && <small className="fold-ticks">{ticks[i].shown}/{ticks[i].total}</small>}
        </span>)}
        <span className="fold-gap" aria-hidden="true" />
        <span data-stop="estudio" className="fold-stop fold-estudio" aria-hidden="true" data-current={isStudy || undefined} data-unavailable={!study.available || undefined}
          title={study.available ? undefined : study.reason}>
          <span>{labelOf("estudio")}</span>{!study.available ? <small>{t("off")}</small> : study.total > 0 ? <small className="fold-ticks">{study.shown}/{study.total}</small> : <small>6</small>}
        </span>
      </div>
      <span className="fold-gap" aria-hidden="true" />
      {player && <>{player}<span className="fold-gap" aria-hidden="true" /></>}
      {modes && <>{modes}<span className="fold-gap" aria-hidden="true" /></>}
      <button type="button" className="fold-stop fold-cut-toggle" aria-pressed={cut} disabled={disabled || edition || isStudy} title={t("Compare with Full · C")} onClick={toggleCut}>
        <span>{t("Corte")}</span><small aria-hidden="true">C</small>
      </button>
      <button type="button" className="fold-stop fold-cut-toggle fold-growth-toggle" aria-pressed={growing} disabled={disabled || edition || isStudy} aria-label={t("How it grew")} title={t("How it grew · T")} onClick={toggleGrowth}>
        <svg className="fold-growth-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8M3 3v5h5M12 7v5l4 2" /></svg>
        <span>{t("How it grew")}</span><small aria-hidden="true">T</small>
      </button>
      <span className="fold-gap" aria-hidden="true" />
      <button type="button" className="fold-stop fold-edition-toggle" aria-pressed={edition} disabled={!toggleEdition || isStudy} title={t("Compare with an earlier edition · E")} onClick={toggleEdition}>
        <span>{t("New edition")}</span><small aria-hidden="true">E</small>
      </button>
      {exportFold && <button type="button" className="fold-stop fold-export" disabled={exportFold.disabled}
        aria-label={t("Export {{level}} as Markdown", { level: label })} title={t("Export {{level}} as Markdown", { level: label })} onClick={exportFold.run}>
        <Download size={16} aria-hidden="true" />
      </button>}
      {exportSlides && <button type="button" className="fold-stop fold-export" disabled={exportSlides.disabled}
        aria-label={t("Export {{level}} as Marp slides", { level: label })} title={t("Export {{level}} as Marp slides", { level: label })} onClick={exportSlides.run}>
        <Presentation size={16} aria-hidden="true" />
      </button>}
      {recall && <><span className="fold-gap" aria-hidden="true" />{recall}</>}
      {patient && <><span className="fold-gap" aria-hidden="true" />{patient}</>}
    </div>
  </div>;
}
