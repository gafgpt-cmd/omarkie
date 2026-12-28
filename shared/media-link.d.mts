export interface ParsedMediaLink {
  path: string;
  kind: "video" | "audio";
  startSeconds: number;
}

export declare function parseMediaTimestamp(fragment: string): number;
export declare function parseMediaLink(rawUrl: string): ParsedMediaLink | null;
