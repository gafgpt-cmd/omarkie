import type { DocumentUnit } from "./fold-units.mjs";
import type { FoldTopic } from "./fold-topic.mjs";

/** Author words a signal sits on: an element id and a verbatim slice of its text. */
export interface PersonalQuote { elementId: string; quote: string }

/** One card of the note as the `srs-note` Glass action reads it; `element` is its Estudio source resolved by the renderer. */
export interface RecallCard {
  id: string; magnet: string; front: string; back: string; source: string; element?: string | null;
  lapses: number; again: number; last: "again" | "hard" | "good" | "easy" | null; at: string | null;
  rescueLapses?: number;
}

export interface ExamMiss { id: string; cue: string; answer: string; evidence: PersonalQuote[]; count: number }

/** The fields of a fold mark the personal weights read. */
export interface PersonalMark { id: string; kind: string; line: number | null; type?: string; text?: string }
export interface PersonalDoubt { id: string; line: number | null; quote?: string; text?: string }

export interface WeakSpot {
  id: string; kind: "card" | "exam"; cue: string; answer: string;
  /** Unit index, -1 when the source is gone. */
  unit: number; line: number | null; evidence: PersonalQuote[];
  weight: number; lapses: number; misses: number;
}

export interface Duda {
  id: string; kind: "doubt" | "sticker"; line: number | null; unit: number;
  /** The reader's own words, if any. */
  text: string; evidence: PersonalQuote[];
}

export declare const MISS_STORE: "omarkie-fold-misses:";
export declare const READ_STORE: "omarkie-fold-read:";
export declare function textSentences(text: string): string[];
export declare function weakSpots(input: { units: readonly DocumentUnit[]; cards?: readonly RecallCard[]; misses?: readonly ExamMiss[]; marks?: readonly PersonalMark[] }): WeakSpot[];
export declare function weakUnits(spots: readonly WeakSpot[]): Map<number, number>;
export declare function weakElements(spots: readonly WeakSpot[]): Map<string, string[]>;
export declare function isWeak(weak: ReadonlyMap<string, readonly string[]>, entry: PersonalQuote): boolean;
export declare function dudas(input: { units: readonly DocumentUnit[]; doubts?: readonly PersonalDoubt[]; marks?: readonly PersonalMark[] }): Duda[];
export declare function unitKeys(units: readonly DocumentUnit[]): string[];
export declare function viewKeys(headings: readonly { line: number; text: string }[], top: number, bottom: number): string[];
export declare function unreadSections(topic: FoldTopic, units: readonly DocumentUnit[], read: ReadonlySet<string>): Set<string>;
export declare function readKeys(raw: string | null | undefined): Set<string>;
export declare function addRead(read: ReadonlySet<string>, keys: readonly string[]): string | null;
export declare function missKey(cue: string, answer: string): string;
export declare function readMisses(raw: string | null | undefined): ExamMiss[];
export declare function gradeMiss(misses: readonly ExamMiss[], item: { cue: string; answer: string; evidence: readonly PersonalQuote[] }, grade: "again" | "hard" | "good" | "easy"): ExamMiss[] | null;
