export interface ParsedPdfLink {
  path: string;
  page: number;
  kind: "pdf" | "office";
}

export declare const PDF_ZOOM_MIN: number;
export declare const PDF_ZOOM_MAX: number;
export declare const PDF_ZOOM_DEFAULT: number;
export declare function parsePdfLink(rawUrl: string): ParsedPdfLink | null;
export declare function clampPdfZoom(value: number): number;
export declare function stepPdfZoom(current: number, direction: "in" | "out" | "reset"): number;
