export interface PlanAnchor { version: number; landmarks: { kind: string; block: string; headings: string[]; line: number }[] }
export interface PlanCardFields {
  kind: "card"; card: "prompt"; title: string; question: string; answer: string; anchor: PlanAnchor;
  x: number; y: number; w: number; folded: boolean;
}
export interface PlanEnd { note: string; quote: string; anchor: PlanAnchor }
export interface PlanOrder { id: "order"; notes: { note: string; quote?: string }[] }
export interface PlanLink { id: string; from: PlanEnd; to: PlanEnd; why: string }
export interface PlanCard { id: string; note: string; quote: string; fields: PlanCardFields }
export interface StudyPlan { order: PlanOrder; links: PlanLink[]; cards: PlanCard[] }
export type PlanItem = PlanOrder | PlanLink | PlanCard;
export type PlanDecisions = Record<string, "accepted" | "rejected">;
export type PlanAction = { type: "accept" | "reject"; id: string } | { type: "accept-all" | "reject-rest" };
interface ReadNote { note: string; title: string; quotes: { quote: string; anchor: PlanAnchor }[]; cards: Omit<PlanCard, "id" | "note">[] }
type QuoteIds = Map<string, { at: number; quote: string; anchor: PlanAnchor }>;

export declare const PART_CHARACTERS: number;
export declare const NOTE_INSTRUCTIONS: string;
export declare const LINK_INSTRUCTIONS: string;
export declare function sentText(markdown: string): string;
export declare function splitNote(text: string, limit?: number): string[];
export declare function noteSize(markdown: string): { characters: number; requests: number };
export declare function noteTitle(note: string, text: string): string;
export declare function replyObject(reply: string): Record<string, unknown> | null;
export declare function readNoteReply(markdown: string, sent: string, reply: string): (Pick<ReadNote, "quotes" | "cards"> & { dropped: number }) | null;
/** A quote as the reader sees it, without the marks of the list, table or emphasis it stands in. */
export declare function quoteWords(quote: string): string;
/** The line that holds the quote word for word now, nearest to its anchor; null when the note no longer says it. */
export declare function quotedLine(markdown: string, quote: string, anchor: PlanAnchor): number | null;
export declare function linkRequest(notes: readonly ReadNote[], limit?: number): { text: string; ids: QuoteIds };
export declare function readLinkReply(notes: readonly ReadNote[], ids: QuoteIds, reply: string): { order: PlanOrder["notes"]; links: Omit<PlanLink, "id">[]; dropped: number; ordered: boolean; readable: boolean };
export declare function buildPlan(notes: readonly Pick<ReadNote, "note" | "cards">[], linked: { order: PlanOrder["notes"]; links: Omit<PlanLink, "id">[] }): StudyPlan;
export declare function localPlan(notes: readonly { note: string; markdown: string }[], options?: { labels?: Record<string, string> }): StudyPlan;
export declare function decide(plan: StudyPlan, decided: PlanDecisions, action: PlanAction): { decided: PlanDecisions; save: PlanItem[] };
