export function citationMatch(text: string): string;
export function citationBlocks(markdown: string): { line: number; headings: string[]; text: string }[];
export function citationRange(content: string, source: { line: number; text: string }): { from: number; to: number; line: number } | null;
export function citationPreview(text: string, limit?: number): string;
