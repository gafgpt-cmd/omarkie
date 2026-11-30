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

export function stopLabel(stop: FoldStop) {
  return stop === "estudio" ? t("Estudio") : stop === "full" ? t("Full") : stop === "brief" ? t("Brief") : stop === "key" ? t("Key") : stop === "takeaway" ? t("Takeaway") : t("Topic");
}
