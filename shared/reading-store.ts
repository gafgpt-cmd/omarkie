import type { HighlightColour } from "./highlight-colours.mjs";

export interface ReadingBlock {
  block: string;
  headings: readonly string[];
  line: number;
}

export interface ReadingTarget extends ReadingBlock {
  quote: string;
}

export interface ReadingAnchor extends ReadingTarget {
  hash: string;
}

/** A preset id, an old colour name, or `#rrggbb`: see highlight-colours.mjs. */
export type SheetColour = HighlightColour;
export type ScrapKind = "note" | "doubt" | "answer" | "clip" | "card" | "exam" | "evidence" | "gloss" | "proposal";
export type ConfidenceLevel = 0 | 1 | 2 | 3;
export interface ScrapImage { hash: string; side: "left" | "right"; width: number }
export type StudyItem<A = ReadingTarget> = { id: string } & (
  | { type: "sheet"; name: string; colour: SheetColour; order: number; visible: boolean }
  | { type: "scrap"; sheet: string; kind: ScrapKind; anchor: A | null; body: string; stackOf: string | null; folded: boolean; deleted?: boolean; image?: ScrapImage; before?: string; question?: string }
  | { type: "mark"; sheet: string; anchor: A; start: number; end: number; colour: SheetColour; deleted?: boolean; front?: string }
  | { type: "ink"; sheet: string; anchor: A; from: string; to: string; deleted?: boolean }
  | { type: "confidence"; anchor: A; level: ConfidenceLevel }
);

/** Review state a card brings from another app: when it is due (ISO instant), its interval in days, and its FSRS memory. */
export interface CardSchedule { due: string; interval: number; stability: number; difficulty: number }

export type ReadingItem<A = ReadingTarget> = { id: string } & (
  | { type: "note"; body: string; anchor: A }
  | { type: "card"; front: string; back: string; anchor?: A; deleted?: boolean; schedule?: CardSchedule }
  | { type: "answer"; cardId: string; rating: number }
) | StudyItem<A>;

export type ReadingEntry = ReadingItem<ReadingAnchor> & { document: string; at: string };

export interface ReadingLocation {
  id: string;
  line: number | null;
}

export interface ReadingRequests {
  list: { scope?: "document" | "vault"; types?: readonly ReadingItem["type"][]; studyNotes?: boolean };
  put: { item: ReadingItem; owner?: string };
  putImage: { id: string; anchor: ReadingTarget | null; name: string; side: ScrapImage["side"]; width: number } & ({ bytes: string } | { address: string });
  readImage: { hash: string };
  resolve: { blocks: readonly ReadingBlock[] };
  study: { blocks: readonly ReadingBlock[] };
  export: { action: "export" };
}

export interface ReadingResults {
  list: ReadingEntry[];
  put: ReadingEntry;
  putImage: ReadingEntry;
  readImage: string;
  resolve: ReadingLocation[];
  study: { entries: (StudyItem<ReadingAnchor> & { document: string; at: string })[]; locations: ReadingLocation[] };
  export: boolean;
}

export interface ReadingStore {
  <K extends keyof ReadingRequests>(id: string, request: { action: K } & ReadingRequests[K]): Promise<ReadingResults[K]>;
}
