import { useRef, useState, type ReactNode } from "react";
import { Download, Presentation } from "lucide-react";
import { t } from "../../i18n";
import { STOPS, stopLabel as labelOf } from "./stops";

const stopLabel = (index: number) => labelOf(STOPS[index]);

// Five local stops, then Estudio, the lecture player, Corte, Cómo creció, and Nueva edición.
// With marks on the note, each stop also says how many of them it shows. The growth scrubber takes the hint's row.
export function FoldBar({ index, percents, ticks, disabled, hint, pick, scrub, release, study, cut, toggleCut, growing, toggleGrowth, edition, toggleEdition, exportFold, exportSlides, player, recall, patient, children }: {
  index: number;
  percents: number[];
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
  children?: ReactNode;
}) {
  const track = useRef<HTMLDivElement>(null), drag = useRef<{ id: number; moved: boolean; x: number; value: number } | null>(null);
  const [preview, setPreview] = useState<number | null>(null);
  // Piecewise between stop label centres, so the thumb lands on a label at each whole stop.
  const valueAt = (x: number) => {
    const centres = [...track.current!.querySelectorAll<HTMLElement>(study.available ? "[data-stop]" : "[data-stop]:not(.fold-estudio)")].map(item => { const rect = item.getBoundingClientRect(); return rect.left + rect.width / 2; });
    if (x <= centres[0]) return 0;
    for (let i = 1; i < centres.length; i++) if (x <= centres[i]) return i - 1 + (x - centres[i - 1]) / (centres[i] - centres[i - 1]);
    return centres.length - 1;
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
          const next = event.key === "ArrowRight" || event.key === "ArrowUp" ? index + 1 : event.key === "ArrowLeft" || event.key === "ArrowDown" ? index - 1
            : event.key === "Home" ? 0 : event.key === "End" ? last : null;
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
          if (current.moved) release(value); else pick(Math.round(value));
        }}
        onLostPointerCapture={event => {
          const current = drag.current;
          if (!current || current.id !== event.pointerId) return;
          drag.current = null;
          setPreview(null);
          if (current.moved) release(current.value);
        }}>
        {STOPS.map((stop, i) => <span key={stop} data-stop={stop} className="fold-stop" aria-hidden="true" data-current={i === index || undefined} title={`${stopLabel(i)} · ${i + 1}`}>
          <span>{stopLabel(i)}</span><small>{percents[i]}%</small>
          {!!ticks?.[i]?.total && <small className="fold-ticks">{ticks[i].shown}/{ticks[i].total}</small>}
        </span>)}
        <span className="fold-gap" aria-hidden="true" />
        <span data-stop="estudio" className="fold-stop fold-estudio" aria-hidden="true" data-current={isStudy || undefined} data-unavailable={!study.available || undefined}
          title={`${study.available ? labelOf("estudio") : study.reason} · 6`}>
          <span>{labelOf("estudio")}</span>{!study.available ? <small>{t("off")}</small> : study.total > 0 ? <small className="fold-ticks">{study.shown}/{study.total}</small> : <small>6</small>}
        </span>
      </div>
      <span className="fold-gap" aria-hidden="true" />
      <span className="fold-player-slot" data-empty={!player || undefined} aria-hidden={!player || undefined}>
        {player || <button type="button" className="fold-stop fold-play fold-listen" tabIndex={-1}><span aria-hidden="true">▶</span></button>}
      </span><span className="fold-gap" aria-hidden="true" />
      <button type="button" className="fold-stop fold-cut-toggle" aria-pressed={cut} disabled={disabled || edition || isStudy || index === 0 || index === STOPS.length - 1} title={t("Compare with Full · C")} onClick={toggleCut}>
        <span>{t("Corte")}</span><small aria-hidden="true">C</small>
      </button>
      <button type="button" className="fold-stop fold-cut-toggle fold-growth-toggle" aria-pressed={growing} disabled={disabled || edition || isStudy} aria-label={t("How it grew")} title={t("How it grew · T")} onClick={toggleGrowth}>
        <svg className="fold-growth-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8M3 3v5h5M12 7v5l4 2" /></svg>
        <span>{t("Growth")}</span><small aria-hidden="true">T</small>
      </button>
      <span className="fold-gap" aria-hidden="true" />
      <button type="button" className="fold-stop fold-edition-toggle" aria-pressed={edition} disabled={!toggleEdition || isStudy} title={t("Compare with an earlier edition · E")} onClick={toggleEdition}>
        <span>{t("Edition")}</span><small aria-hidden="true">E</small>
      </button>
      {exportFold && <button type="button" className="fold-stop fold-export" aria-disabled={exportFold.disabled || undefined}
        aria-label={t("Export {{level}} as Markdown", { level: label })} title={`${t("Export {{level}} as Markdown", { level: label })} · Enter`} onClick={() => { if (!exportFold.disabled) exportFold.run(); }}>
        <Download size={16} aria-hidden="true" />
      </button>}
      <button type="button" className="fold-stop fold-export" data-unavailable={!exportSlides || undefined}
        aria-disabled={!exportSlides || exportSlides.disabled || undefined}
        aria-label={t("Export {{level}} as Marp slides", { level: label })} title={`${t("Export {{level}} as Marp slides", { level: label })} · Enter`}
        onClick={() => { if (exportSlides && !exportSlides.disabled) exportSlides.run(); }}>
        <Presentation size={16} aria-hidden="true" />
      </button>
      {recall && <><span className="fold-gap" aria-hidden="true" />{recall}</>}
      {patient && <><span className="fold-gap" aria-hidden="true" />{patient}</>}
    </div>
  </div>;
}
