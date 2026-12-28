export interface ParsedDetailsBlock {
  open: boolean;
  summary: string | null;
  body: string;
  blockBody: boolean;
}

export declare function parseDetailsBlock(raw: string): ParsedDetailsBlock | null;
