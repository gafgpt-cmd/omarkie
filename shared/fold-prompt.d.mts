import type { RawClass, Slot } from "./fold-format.mjs";
import type { ChunkPin } from "./fold-cache.mjs";
import type { AskLoss, FoldLineAnswer } from "./fold-ask.mjs";
import type { EstudioRetry } from "./fold-estudio.mjs";
import type { RetryWords } from "./fold-check.mjs";

export interface FoldReply { written: unknown[]; sections: unknown[] }
/** An Estudio reply as the model sent it: every block, missing ones empty. Quotes are not yet placed. */
export type EstudioReply = { oneLiner: Record<string, unknown> | null } & Record<"caso" | "vs" | "numeros" | "flujo" | "bloques" | "nunca" | "buzzwords" | "mnemonics" | "cards" | "gaps", unknown[]>;
/** One unit of a chunk call: ladder units carry their brief, Estudio table units their cells. */
export interface FoldChunkUnit {
  elementId: string;
  kind: string;
  raw: RawClass | null;
  sectionId: string | null;
  text: string;
  brief?: string;
  cells?: readonly { elementId: string; row: number; column: number; text: string }[];
}
/** One chunk call; `retry` is what the slot's checker refused last time. */
export interface FoldChunkRequest {
  slot: Slot;
  outLang: string;
  chunk: { units: readonly FoldChunkUnit[]; pins: readonly ChunkPin[] };
  retry?: Record<string, RetryWords> | readonly EstudioRetry[] | null;
}
export interface FoldAskRequest {
  outLang: string;
  ask: { answer: FoldLineAnswer; shown: string; lost?: AskLoss; sources: readonly { elementId: string; markdown: string }[] };
}

export declare const FOLD_PROMPT_VERSION: 2;
export declare const FOLD_SCHEMA_VERSION: 1;
export declare const ESTUDIO_PROMPT_VERSION: 4;
export declare const ESTUDIO_SCHEMA_VERSION: 1;
export declare const FOLD_REPLY_BYTES: number;
/** Prompt and schema versions of a slot: both join its chunk keys. */
export declare function foldVersions(slot: Slot): { promptVersion: number; schemaVersion: number };
/** JSON Schema (2020-12) of one ladder reply. */
export declare const FOLD_LADDER_SCHEMA: Readonly<Record<string, unknown>>;
/** JSON Schema (2020-12) of one Estudio reply. */
export declare const FOLD_ESTUDIO_SCHEMA: Readonly<Record<string, unknown>>;

export declare function foldInstruction(request: { outLang: string }): string;
export declare function foldJob(request: FoldChunkRequest): Record<string, unknown>;
export declare function estudioInstruction(request: { outLang: string; chunk?: { units?: readonly { text?: string }[] } }): string;
export declare function estudioJob(request: FoldChunkRequest): Record<string, unknown>;
/** Chat messages of one chunk call, by `request.slot`. */
export declare function foldMessages(request: FoldChunkRequest): { role: "system" | "user"; content: string }[];
export declare function parseFoldReply(text: string, slot?: "ladder"): FoldReply;
export declare function parseFoldReply(text: string, slot: "estudio"): EstudioReply;
export declare function parseFoldReply(text: string, slot?: Slot): FoldReply | EstudioReply;
/** The JSON value of a reply's text, before any contract is checked. */
export declare function replyValue(text: string): unknown;
export declare function foldReplyObject(value: unknown, slot?: "ladder"): FoldReply;
export declare function foldReplyObject(value: unknown, slot: "estudio"): EstudioReply;
export declare function foldReplyObject(value: unknown, slot?: Slot): FoldReply | EstudioReply;
export declare function anchorReply(reply: FoldReply, units: { elementId: string; text: string }[]): FoldReply;
export declare function ladderReplyProblems(reply: unknown, units: readonly { elementId: string; kind: string; raw: string | null; sectionId?: string | null; text: string }[]): string[];
/** Contract problems of an Estudio reply: schema, shape, and every quote word for word in a unit or table cell of the job. */
export declare function estudioReplyProblems(reply: unknown, units: readonly { elementId: string; text: string; cells?: readonly { elementId: string; text: string }[] }[]): string[];

export interface AskReply { why: string; dropped: string; quotes: string[] }
export declare function askInstruction(request: { outLang: string }): string;
export declare function askJob(request: FoldAskRequest): Record<string, unknown>;
export declare function askMessages(request: FoldAskRequest): { role: "system" | "user"; content: string }[];
export declare function askReplyObject(value: unknown): AskReply;
export declare function parseAskReply(text: string): AskReply;
