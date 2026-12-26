// The marks the Fold view projects: study highlights, Glass magnets and study cards, read from where they live.
// Learning mode publishes them; the fold never copies or writes a mark itself, it asks the publisher.
import type { GrowthItem } from "../../../shared/fold-growth.mjs";
import type { SheetColour } from "../../../shared/reading-store.ts";
import type { InkTool } from "../../../shared/ink-core.mjs";
import { squash } from "../../../shared/fold-project.mjs";
import type { InkPart } from "../../glass/ink-model";
import type { StudyMark } from "../learning-overlays";

export type FoldMarkKind = "highlight" | "ink" | "sticky" | "magnet" | "card";
export type MagnetType = "clip" | "card" | "image" | "question" | "arrow" | "label" | "comment" | "voice" | "board" | "other";

export interface FoldInk { stroke: string; tool: InkTool; color: string; size: number; part: InkPart }

export interface FoldMark {
  id: string;
  kind: FoldMarkKind;
  // Source line it rides; null: no paragraph holds it any more (the re-anchor tray).
  line: number | null;
  // Glass placement the reader should confirm.
  check?: boolean;
  colour?: SheetColour;
  quote?: string;
  // Which repeat of `quote` in its block (0-based), as the page tells repeats apart.
  occurrence?: number;
  text?: string;
  // A Glass card's two sides.
  question?: string;
  answer?: string;
  type?: MagnetType;
  ink?: FoldInk;
  // A study card that has lapsed at least once (⚡).
  weak?: boolean;
}

// Matches of `quote` before `start` in `block`, compared letters and digits only as the fold's tokens are.
export function quoteOccurrence(block: string, quote: string, start: number) {
  const needle = squash(quote), before = squash(block.slice(0, start)).length, text = squash(block);
  let count = 0;
  if (needle) for (let at = text.indexOf(needle); at >= 0 && at < before; at = text.indexOf(needle, at + needle.length)) count++;
  return count;
}

// Cómo creció: every mark with the spans it stood, and the moments the fold changed (wall-clock ms).
export interface FoldGrowth { items: GrowthItem<FoldMark>[]; points: number[] }

// A doubt the reader left: a Doubt scrap or a highlight on the Doubts sheet. `text` is the reader's own words.
export interface FoldDoubt { id: string; line: number | null; quote?: string; text?: string }

export interface FoldMarksState {
  marks: readonly FoldMark[];
  // Study marks by source line, for the Rayos X lens.
  study: ReadonlyMap<number, readonly StudyMark[]>;
  // The reader's doubts, for the fold's Dudas box (? stickers arrive as marks of type "question").
  doubts: readonly FoldDoubt[];
  // How many study changes Undo can still take back.
  undos: number;
  // Make a highlight from author words inside these source lines; false when it was not saved.
  highlight(line: number, endLine: number, quote: string, colour: SheetColour): Promise<boolean>;
  // Take back the last study change.
  undo(): Promise<boolean>;
  // Highlights that could still become cards (the note's card limit counted), and opening their drafts for review.
  uncarded: number;
  makeCards(): void;
  // Read the history the fold grew from; null when it cannot be read.
  growth(): Promise<FoldGrowth | null>;
}

export interface FoldMarks {
  get(): FoldMarksState;
  set(next: FoldMarksState): void;
  subscribe(listener: () => void): () => void;
}

export const emptyFoldMarks: FoldMarksState = { marks: [], study: new Map(), doubts: [], undos: 0, highlight: async () => false, undo: async () => false, uncarded: 0, makeCards: () => {}, growth: async () => null };

export function createFoldMarks(): FoldMarks {
  let state = emptyFoldMarks;
  const listeners = new Set<() => void>();
  return {
    get: () => state,
    set(next) { state = next; for (const listener of listeners) listener(); },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
  };
}
