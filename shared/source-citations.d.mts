export interface ParsedCitationTag {
  raw: string;
  code: string;
  pageSpec: string;
  page: number;
  label: string;
}

export interface ResolvedSourceCitation {
  code: string;
  page: number;
  label: string;
  target: string;
}

export declare function extractSourceMap(markdown: string): Record<string, string>;
export declare function parseCitationTag(input: string): ParsedCitationTag | null;
export declare function resolveSourceCitation(tag: ParsedCitationTag | null, sourceMap: Record<string, string> | undefined): ResolvedSourceCitation | null;
