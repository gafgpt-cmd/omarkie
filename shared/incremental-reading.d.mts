export interface ReadingBookmark { offset: number; before: string; after: string }
export interface ReadingProgress { bookmark: ReadingBookmark; day: string }
export interface ReadingPassage { from: number; text: string; next: number }
export interface PassageSelection { from: number; to: number; text: string }
export interface ReadingCloze { front: string; back: string }
export function readingPassage(text: string, at: number): ReadingPassage | null;
export interface ReadingView { text: string; map: number[] }
export function readingView(raw: string): ReadingView;
export function readingRaw(view: ReadingView, raw: string, from: number, to: number): { from: number; to: number };
export function readingBookmark(text: string, offset: number): ReadingBookmark;
export function readingSourcePosition(text: string, exact: string, at: number): number | null;
export function readingResume(text: string, bookmark?: ReadingBookmark): number | null;
export function localReadingDay(at?: number): string;
export function validReadingProgress(value: unknown): value is ReadingProgress;
export function readingSelection(text: string, start: number, end: number): PassageSelection | null;
export function readingSpans(text: string, locale: string, granularity: "sentence" | "word"): { from: number; to: number }[];
export function readingSpanStep(spans: readonly { from: number; to: number }[], start: number, end: number, backward: boolean,
  step: -1 | 1 | "first" | "last", extend: boolean): { from: number; to: number; backward: boolean } | null;
export function readingCloze(text: string, start: number, end: number): ReadingCloze | null;
export function readingClipId(source: string): string | undefined;
