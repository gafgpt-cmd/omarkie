export interface DraftCredit { url?: string; title?: string; date?: string; licence?: string }
export interface DraftRow { id: string; kind: string; layer: string; run: string | null; by: string | null; credit?: DraftCredit }
export interface DraftRun { run: string | null; by: string | null; ids: string[] }
type MagnetLike = { id: string; kind?: unknown; deleted?: unknown; fields?: Record<string, unknown> };

export declare function validRunId(value: unknown): value is string;
export declare function creditOf(value: unknown): DraftCredit | null;
export declare function splitDraftFields<T extends Record<string, unknown>>(fields: T): { draft: Record<string, unknown>; rest: T };
export declare function isDraft(magnet: { fields?: Record<string, unknown> } | null | undefined): boolean;
export declare function withoutDrafts<T extends { fields?: Record<string, unknown> }>(magnets: readonly T[]): T[];
export declare function draftRows(magnets: readonly MagnetLike[], saved?: unknown): DraftRow[];
export declare function draftRuns(rows: readonly DraftRow[]): DraftRun[];
export interface GapRow { id: string; term: string; anchor: unknown; run: string | null; fixed: boolean }
export declare function gapRows(magnets: readonly MagnetLike[]): GapRow[];
type NoteBox = { x: number; y: number; w: number; h: number };
export declare function spreadNotes(notes: readonly (NoteBox & { id: string; cited: NoteBox })[], taken: readonly NoteBox[], page: number, rtl?: boolean, gap?: number): Map<string, { x: number; y: number }>;
