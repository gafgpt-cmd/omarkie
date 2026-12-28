export type PandocDivTone = "info" | "tip" | "warning" | "danger" | "example" | "neutral";

export interface ParsedPandocDivOpen {
  colons: number;
  classes: string[];
}

export declare function parsePandocClasses(rawAttr: string): string[];
export declare function parsePandocDivOpen(line: string): ParsedPandocDivOpen | null;
export declare function parsePandocDivClose(line: string, minColons?: number): boolean;
export declare function pandocDivTone(classes: readonly string[]): PandocDivTone;
