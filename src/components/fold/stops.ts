import { t } from "../../i18n";
import type { EstudioCaseResume } from "./estudio-case";

export const STOPS = ["full", "brief", "key", "takeaway", "topic"] as const;
export type Stop = typeof STOPS[number];
export type FoldStop = Stop | "estudio";
// Where Fold view opens: a source line, optionally at a viewport y with that line focused (the return from the editor).
export interface FoldStart {
  line: number;
  y?: number;
  focus?: boolean;
  estudioCase?: EstudioCaseResume;
  audio?: { src: string; time: number };
}

// The nearest stop for a value between stops, never a `merged` stop (one that shows the same as the stop before it).
export function snapStop(value: number, merged: number) {
  const near = Math.round(value);
  return near !== merged ? near : value < merged ? merged - 1 : merged + 1;
}
// One stop on from `index`, stepping over a merged stop.
export const stepStop = (index: number, step: number, merged: number) => index + step + (index + step === merged ? step : 0);

export function stopLabel(stop: FoldStop) {
  return stop === "estudio" ? t("Estudio") : stop === "full" ? t("Full") : stop === "brief" ? t("Brief") : stop === "key" ? t("Key") : stop === "takeaway" ? t("Takeaway") : t("Topic");
}
