import { useLayoutEffect, useRef } from "react";
import { language, t } from "../../i18n";
import { Bolt } from "./Bolt";

const when = new Intl.DateTimeFormat(language, { dateStyle: "medium", timeStyle: "short" });

export interface GrowthScrub { points: readonly number[]; index: number; playing: boolean }
export type GrowthView = GrowthScrub | "loading" | "empty" | "error";

// Cómo creció: one range over the moments the fold changed; the page shows the marks, cards and ⚡ standing then.
// Read-only. Arrows, Home and End step it; Esc or Back to now returns to the live fold.
export function FoldGrowth({ growth, counts, seek, play, close }: {
  growth: GrowthView;
  counts: { marks: number; cards: number; weak: number };
  seek(index: number): void;
  play(): void;
  close(): void;
}) {
  const range = useRef<HTMLInputElement>(null), back = useRef<HTMLButtonElement>(null);
  const ready = typeof growth === "object", steppable = ready && growth.points.length > 1;
  const loading = growth === "loading";
  useLayoutEffect(() => { (steppable ? range.current : back.current)?.focus({ preventScroll: true }); }, [ready, steppable, loading]);
  const backButton = <button key="back" ref={back} type="button" className="fold-growth-back" onClick={close}>{t("Back to now")}</button>;
  if (!ready) return <div className="fold-growth" role="group" tabIndex={-1} aria-label={t("How it grew")}>
    <p className="fold-growth-note" role="status">{growth === "loading" ? t("Reading the history…") : growth === "error" ? t("The history could not be read") : t("No history to replay yet")}</p>
    {backButton}
  </div>;
  const at = when.format(growth.points[growth.index]), last = growth.points.length - 1;
  const chips = [t("Marks · {{n}}", { n: counts.marks }), t("Cards · {{n}}", { n: counts.cards }), t("Weak spots · {{n}}", { n: counts.weak })];
  return <div className="fold-growth" role="group" tabIndex={-1} aria-label={t("How it grew")}>
    <button type="button" className="fold-growth-play" aria-pressed={growth.playing} disabled={!last} onClick={play}>{growth.playing ? t("Pause") : t("Play")}</button>
    <input ref={range} type="range" className="fold-growth-range" min={0} max={last} step={1} value={growth.index} disabled={!last}
      aria-label={t("Fold history")} aria-valuetext={[at, ...chips].join(", ")} onChange={event => seek(Number(event.currentTarget.value))} />
    <output className="fold-growth-at">{at}</output>
    <span className="fold-growth-counts" aria-hidden="true">
      <span>{chips[0]}</span><span>{chips[1]}</span>
      <span data-weak={counts.weak ? "" : undefined}><Bolt />{chips[2]}</span>
    </span>
    {backButton}
  </div>;
}
