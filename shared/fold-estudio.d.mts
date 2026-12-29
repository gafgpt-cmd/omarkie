import type { Evidence, EstudioSheet } from "./fold-format.mjs";
import type { PinRef } from "./fold-cache.mjs";
import type { RetryWords, SourceTerms } from "./fold-check.mjs";

interface EstudioUnit { elementId: string; text: string; sectionId?: string | null; headings?: readonly string[]; cells?: readonly { elementId: string; row: number; column: number; text: string }[] }
/** A unit or table cell an Estudio quote may sit in, with its reading order. `headings` holds the texts that may name its unit, nearest first. */
export interface EstudioElement { text: string; unitId: string; order: number; headings: readonly (readonly (string | undefined)[])[]; row?: number; header?: boolean; table?: boolean }
export interface EstudioRetry extends RetryWords { block: string; text: string; words?: number; numbers?: string[]; branches?: string[] }
/** A chunk's sheet before it is stored: no format or version yet. */
export type EstudioPart = Partial<Omit<EstudioSheet, "checks">> & { checks?: Partial<EstudioSheet["checks"]> };

export declare function isRuleExceptionTable(table: { columns?: readonly string[] } | null | undefined): boolean;
export declare function lineParts(text: string): string[];
export declare function filledColumns(table: { columns: readonly string[]; rows: readonly { cells: readonly { text: string }[] }[] }): number[];
export declare function estudioElements(units: readonly EstudioUnit[]): Map<string, EstudioElement>;
/** Dice coefficient of character 3-grams, accents and case folded: 1 is the same words. */
export declare function dice(a: string, b: string): number;
/** Two items say the same thing: overlapping quotes of one element and nearly the same words. */
export declare function sameItem(a: unknown, b: unknown): boolean;
export declare function checkEstudioChunk(
  ask: (retry: EstudioRetry[] | null) => Promise<unknown>,
  options: { units: readonly EstudioUnit[]; pins?: readonly PinRef[]; outLang?: string | null; noteTerms?: SourceTerms | null },
): Promise<{ estudio: EstudioSheet; retried: number; outOfFold: PinRef[] }>;
/** Every quote of an item, its rows, steps and letters included. */
export declare function evidenceOf(value: unknown): Evidence[];
/** The lines an item counts as: rows, steps, bullets, letters, or the item itself. */
export declare function linesOf(item: unknown): unknown[];
/** Whether an item limits a formula of `items`: it states a limit and quotes the paragraph the formula quotes. */
export declare function limitsFormula(items: readonly unknown[]): (item: unknown) => boolean;
/** Whether `quotes` hold (nearly) every quoted character of an item's evidence. */
export declare function quotedBy(quotes: readonly Evidence[]): (evidence: readonly Evidence[]) => boolean;
/** The words of an item as one line, without ids and quotes. */
export declare function textOf(value: unknown): string;
/** Merges chunk sheets in reading order: duplicates fold together, `limits` keep the most starred. */
export declare function mergeEstudio(sheets: readonly (EstudioPart | null | undefined)[], options?: { elements?: Map<string, EstudioElement>; limits?: Readonly<Record<string, number>> }): EstudioSheet;
/** The sheet's items whose every quote `keep` accepts. */
export declare function filterEstudio(sheet: EstudioSheet, keep: (entry: Evidence) => boolean, touches?: ((entry: Evidence) => boolean) | null): EstudioPart;
/** Pins no sheet line holds. */
export declare function estudioOutOfFold(sheet: EstudioSheet, pins?: readonly PinRef[]): PinRef[];
