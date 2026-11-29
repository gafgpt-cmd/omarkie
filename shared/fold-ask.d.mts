import type { PayloadClass } from "./fold-check.mjs";
import type { LocalLevelId } from "./fold-text.mjs";
import type { DocumentUnit, FoldDocumentLadder } from "./fold-units.mjs";

export type AskReason = "full" | "whole" | "heading" | "raw" | "code" | "table" | "brief" | "list" | "key" | "list-top" | "section" | "document" | "guard" | "hidden";

/** An exact note span: content.slice(start, end) === quote. */
export interface AskSpan { quote: string; start: number; end: number; line: number }
export interface AskAbsorbed extends Partial<AskSpan> { elementId: string; kind: string; line: number; endLine: number; words: number; more?: boolean }

export interface FoldLineAnswer {
  elementId: string;
  kind: string;
  line: number;
  endLine: number;
  hash: string;
  stop: LocalLevelId;
  reason: AskReason;
  previous?: LocalLevelId;
  kept: AskSpan[];
  dropped: AskSpan[];
  droppedMore: number;
  absorbed: AskAbsorbed[];
  absorbedMore: number;
  /** Dropped and absorbed source text, capped; input to lostPayload. */
  lostText: string;
  words: { shown: number; full: number };
}

export type AskLoss = { class: PayloadClass; tokens: string[] }[];
export interface GroundedAsk { why: string; dropped: string; quotes: (AskSpan & { elementId: string })[]; rejected: number }

export declare const ASK_REASONS: readonly AskReason[];
export declare function foldLineAnswer(ladder: FoldDocumentLadder, index: number, stop: LocalLevelId): FoldLineAnswer;
export declare function lostPayload(shown: string, dropped: string): AskLoss;
export declare function answerSources(ladder: FoldDocumentLadder, answer: FoldLineAnswer): DocumentUnit[];
export declare function groundAskReply(reply: { why?: unknown; dropped?: unknown; quotes?: unknown }, sources: readonly DocumentUnit[]): GroundedAsk;
