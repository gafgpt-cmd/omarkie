import { useId, useRef, useState, type ReactNode, type RefObject } from "react";
import { Download, MoreHorizontal, Presentation } from "lucide-react";
import { t } from "../../i18n";
import { STOPS, snapStop, stepStop, stopLabel as labelOf } from "./stops";

const stopLabel = (index: number) => labelOf(STOPS[index]);

// Five local stops, then Estudio. Playback and fold modes stay reachable independently of the actions disclosure.
// With marks on the note, each stop also says how many of them it shows. The growth scrubber or fold-mode row takes the hint's row.
export function FoldBar({ index, percents, merged = -1, ticks, disabled, hint, pick, scrub, release, study, cut, toggleCut, growing, toggleGrowth, edition, toggleEdition, exportFold, exportSlides, player, listen, actionsButton, recall, patient, modes, children }: {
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
  listen?: ReactNode;
  actionsButton: RefObject<HTMLButtonElement | null>;
  recall?: ReactNode;
  patient?: ReactNode;
  // Fold modes that keep only some passages (marked ones, search hits), beside the stops.
  modes?: ReactNode;
  children?: ReactNode;
}) {
  const track = useRef<HTMLDivElement>(null), drag = useRef<{ id: number; moved: boolean; x: number; value: number } | null>(null);
  const [preview, setPreview] = useState<number | null>(null);
  const [actionsOpen, setActionsOpen] = useState(false), actionsId = useId();
  const closeActions = () => {
    actionsButton.current?.focus({ preventScroll: true });
    setActionsOpen(false);
  };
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
  const reported = Math.min(last, preview ?? index), reportsStudy = reported === STOPS.length;
  const label = reportsStudy ? labelOf("estudio") : stopLabel(reported), tick = reportsStudy ? study : ticks?.[reported];
  const words = reportsStudy ? label : t("{{level}}, {{percent}}% of words", { level: label, percent: percents[reported] });
  return <div className="fold-bar" data-disabled={disabled || undefined}>
    {children ?? (disabled ? <p className="fold-bar-note" role="status">{t("Too short to fold")}</p> : hint && <p className="fold-bar-note">{t("Local fold · model lines when you choose")}</p>)}
    <div className="fold-bar-row">
      <div ref={track} className="fold-track" role="slider" tabIndex={disabled ? -1 : 0} aria-label={t("Fold level")} aria-disabled={disabled || undefined}
        aria-valuemin={1} aria-valuemax={last + 1} aria-valuenow={reported + 1} aria-description={study.available ? undefined : study.reason}
        aria-valuetext={disabled ? t("Too short to fold") : tick?.total ? (reportsStudy ? `${label} · ${tick.shown}/${tick.total}` : t("{{level}}, {{percent}}% of words, {{shown}}/{{total}} marks", { level: label, percent: percents[reported], shown: tick.shown, total: tick.total })) : words}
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
          setPreview(Math.round(current.value));
          scrub(current.value);
        }}
        onPointerUp={event => {
          const current = drag.current;
          if (!current || current.id !== event.pointerId) return;
          drag.current = null;
          setPreview(null);
          const value = valueAt(event.clientX);
          if (current.moved) release(value); else pick(snapStop(value, merged));
        }}
        onLostPointerCapture={event => {
          const current = drag.current;
          if (!current || current.id !== event.pointerId) return;
          drag.current = null;
          setPreview(null);
          if (current.moved) release(current.value);
        }}>
        {STOPS.map((stop, i) => <span key={stop} data-stop={stop} className="fold-stop" aria-hidden="true" data-current={i === index || undefined} data-merged={i === merged || undefined} title={`${stopLabel(i)} · ${i + 1}`}>
          <span>{stopLabel(i)}</span><small>{percents[i]}%</small>
          {!!ticks?.[i]?.total && <small className="fold-ticks">{ticks[i].shown}/{ticks[i].total}</small>}
        </span>)}
        <span className="fold-gap" aria-hidden="true" />
        <span data-stop="estudio" className="fold-stop fold-estudio" aria-hidden="true" aria-disabled={!study.available || undefined} data-current={isStudy || undefined} data-unavailable={!study.available || undefined}
          title={`${study.available ? labelOf("estudio") : study.reason} · 6`}>
          <span>{labelOf("estudio")}</span>{!study.available ? <small>{t("off")}</small> : study.total > 0 ? <small className="fold-ticks">{study.shown}/{study.total}</small> : <small>6</small>}
        </span>
      </div>
      <div className="fold-player-slot">
        {player}
        <span className="fold-listen-slot">{listen}</span>
        {modes}
      </div>
      <div className="fold-actions" onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) setActionsOpen(false);
      }} onKeyDown={event => {
        if (event.key !== "Escape" || !actionsOpen) return;
        event.preventDefault();
        event.stopPropagation();
        closeActions();
      }}>
        <button ref={actionsButton} type="button" className="fold-actions-toggle" aria-label={t("更多操作")} title={t("更多操作")}
          aria-expanded={actionsOpen} aria-controls={actionsId} onClick={() => setActionsOpen(!actionsOpen)}>
          <MoreHorizontal size={18} aria-hidden="true" />
        </button>
        <div id={actionsId} className="fold-actions-panel" hidden={!actionsOpen} onClick={event => {
          if ((event.target as Element).closest('button:not(:disabled):not([aria-disabled="true"])')) closeActions();
        }}>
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
            title={`${t("Export {{level}} as Markdown", { level: label })} · Enter`} onClick={() => { if (!exportFold.disabled) exportFold.run(); }}>
            <Download size={16} aria-hidden="true" /><span>{t("Export {{level}} as Markdown", { level: label })}</span>
          </button>}
          <button type="button" className="fold-export" data-unavailable={!exportSlides || undefined}
            aria-disabled={!exportSlides || exportSlides.disabled || undefined}
            title={`${t("Export {{level}} as Marp slides", { level: label })} · Enter`}
            onClick={() => { if (exportSlides && !exportSlides.disabled) exportSlides.run(); }}>
            <Presentation size={16} aria-hidden="true" /><span>{t("Export {{level}} as Marp slides", { level: label })}</span>
          </button>
          {recall}
          {patient}
        </div>
      </div>
    </div>
  </div>;
}
