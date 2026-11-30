import type { EstudioSheet, FoldMeta } from "./fold-format.mjs";
import type { FoldDocumentLadder } from "./fold-units.mjs";

export function topicMarkdown(title: string, ladder: FoldDocumentLadder): string;
export function estudioMarkdown(title: string, fold: { estudio: EstudioSheet; meta: FoldMeta }, stale: boolean,
  options?: { slides?: boolean; canvasLabel?: (key: string) => string; t?: (key: string) => string }): string;
