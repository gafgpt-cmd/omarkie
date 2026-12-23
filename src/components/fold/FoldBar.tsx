import { useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { t } from "../../i18n";
import { HelpButton } from "../HelpButton";
import { STOPS, snapStop, stepStop, stopLabel as labelOf } from "./stops";

const stopLabel = (index: number) => labelOf(STOPS[index]);

// Five local stops, then Estudio. Playback, fold modes and the extras group each keep their own place.
// With marks on the note, each stop also says how many of them it shows. The growth scrubber or fold-mode row takes the hint's row.
export function FoldBar({ index, percents, merged = -1, ticks, disabled, hint, pick, scrub, release, study, player, listen, extras, modes, close, children }: {
  index: number;
  percents: (number | string)[];
  // A stop that shows the same as the one before it: hidden, and the slider steps over it.
  merged?: number;
  ticks?: readonly { shown: number; total: number }[];
  disabled: boolean;
  hint: boolean;
  pick(index: number): void;
  scrub(value: number): void;
  release(value: number): void;
  study: { available: boolean; reason: string; shown: number; total: number };
  player?: ReactNode;
  listen?: ReactNode;
  // Compare and export (FoldExtras): its own row under the stops.
  extras?: ReactNode;
  // Fold modes that keep only some passages (marked ones, search hits), beside the stops.
  modes?: ReactNode;
  // The visible way out of Fold: same as Esc.
  close?(): void;
  children?: ReactNode;
}) {
  const track = useRef<HTMLDivElement>(null), drag = useRef<{ id: number; moved: boolean; x: number; value: number } | null>(null);
  const [preview, setPreview] = useState<number | null>(null);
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
    </div>
    {extras}
    <div className="fold-corner"><HelpButton topic="fold-modes" />
      {close && <button type="button" className="fold-close" data-fold-close aria-label={t("Close fold")} aria-keyshortcuts="Escape"
        data-tip={t("Close fold and go back to the page")} onClick={close}>
        <X size={14} aria-hidden="true" /><span>{t("Close fold")}</span><kbd>Esc</kbd></button>}
    </div>
  </div>;
}
