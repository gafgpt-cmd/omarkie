export type QuoteMarkKind = "highlight" | "cover" | "link";
export declare function isQuoteMark(kind: unknown): kind is QuoteMarkKind;
export declare function webUrl(value: unknown): string | null;
export declare function isVideoUrl(value: unknown): boolean;
export declare function quoteMarkFields(kind: QuoteMarkKind, fields: Record<string, unknown>, partial: boolean): Record<string, unknown>;
export declare function quoteSpan(paragraph: string, quote: unknown): { start: number; end: number } | null;
