import type { PinRef } from "./fold-cache.mjs";
import type { EstudioElement, EstudioPart } from "./fold-estudio.mjs";
import type { EstudioBlock, EstudioSheet, Evidence } from "./fold-format.mjs";
import type { DocumentUnit } from "./fold-units.mjs";

/** Words a long note's sheet may hold. */
export declare const CHOICE_WORDS: number;
export interface NotePart { heading: string | null; line: number; unitIds: string[] }
/** The note's parts in reading order: the sections of its shallowest heading level used at least twice. */
export declare function noteParts(units: readonly DocumentUnit[]): NotePart[];
/** The entries of `checks.dropped` a reader misses. */
export declare function leftOutOf(sheet: EstudioSheet): EstudioSheet["checks"]["dropped"];
export interface LeftOut { heading: string | null; line: number; count: number; evidence: Evidence[] }
/** Left-out items by part of the note: how many, and their quotes. */
export declare function leftOutByPart(
  dropped: readonly { evidence: readonly Evidence[] }[], units: readonly DocumentUnit[], elements: ReadonlyMap<string, EstudioElement>,
): LeftOut[];
/** A ranking kept by the items' own words: `keep` best first, `out` judged and not picked. */
export interface StoredChoice { keep: string[]; out: string[] }
interface ChoiceItem { block: EstudioBlock; item: unknown; evidence: Evidence[]; part: number; words: number; stars: number; key: string; kind?: string }
/** The items a model could rank, and the room they share. */
export interface PendingChoice { items: ChoiceItem[]; parts: NotePart[]; always: unknown[]; room: number }
export interface ChoiceJob {
  count: number; room: number; always: string[];
  parts: { part: number; title?: string; items: { n: number; kind: string; stars: number; words: number; text: string }[] }[];
}
interface ChoiceRequest { choice: ChoiceJob; retry?: string | null }
export declare function chooseEstudio(sheets: readonly (EstudioPart | null | undefined)[], options: {
  units: readonly DocumentUnit[]; elements: Map<string, EstudioElement>; choice?: StoredChoice | null; pins?: readonly PinRef[]; budget?: number;
}): { estudio: EstudioSheet; pending: PendingChoice | null };
export declare const choiceInstruction: string;
export declare function choiceJob(pending: PendingChoice): ChoiceJob;
export declare function choiceWire(request: ChoiceRequest): Omit<ChoiceJob, "count"> & { task: "choose"; retry?: string };
export declare function choiceMessages(request: ChoiceRequest): { role: "system" | "user"; content: string }[];
/** The reply's item numbers, each once; throws `FOLD_REPLY_INVALID` on anything else. */
export declare function choiceReply(value: unknown, count: number): { keep: number[] };
export declare function choiceRecord(pending: PendingChoice, reply: { keep: readonly number[] }): StoredChoice & { format: string; version: number };
export declare function readChoice(value: unknown): StoredChoice | null;
