// D4: Local mastery map (sections x FSRS stability, no LLM) + 7/30/90-day retention stats.

export interface RetentionWindow {
  days: number;
  total: number;
  passed: number;
  rate: number | null;
}

export interface RetentionSummary {
  windows: RetentionWindow[];
  streakDays: number;
}

export type MasteryState = "unseen" | "weak" | "shaky" | "solid";

export interface SectionMastery {
  key: string;
  text: string | null;
  level: number;
  state: MasteryState;
  stability: number;
  cards: number;
  due: number;
  lapses: number;
}

export interface NoteMastery {
  sections: SectionMastery[];
  summary: { solid: number; shaky: number; weak: number; unseen: number };
}

export interface MasteryCardSample {
  id: string;
  note: string;
  front: string;
  back?: string;
  due: number;
  reps: number;
  lapses: number;
  stability: number;
  lastRating?: string | null;
}

export function retentionStats(
  reviews: readonly { rating: string; at: string; preview?: boolean }[],
  now?: number
): RetentionSummary;

export function selectMasteryNote(
  sectionsByNote: ReadonlyMap<string, readonly { key: string; text: string | null; level?: number }[]>,
  current?: string | null
): string | null;

export function noteMasteryMap(
  sections: readonly { key: string; text: string | null; level?: number }[],
  cards: readonly MasteryCardSample[],
  now?: number
): NoteMastery;
