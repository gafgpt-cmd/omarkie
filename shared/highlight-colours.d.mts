export type HighlightPresetId = "yellow" | "blue" | "pink" | "green" | "orange" | "purple" | "red" | "gray";
export type LegacyHighlightColour = "amber" | "rose";
export type HighlightColour = HighlightPresetId | LegacyHighlightColour | `#${string}`;

export declare const highlightPresets: readonly { readonly id: HighlightPresetId; readonly hex: string }[];
export declare const legacyHighlightColours: Readonly<Record<LegacyHighlightColour, HighlightPresetId>>;
export declare const defaultHighlightColour: HighlightPresetId;
export declare const maxCustomHighlights: number;
export declare function parseHexColour(value: unknown): `#${string}` | null;
export declare function storedHighlightColour(value: unknown): HighlightColour | null;
export declare function highlightColour(value: unknown): HighlightPresetId | `#${string}`;
export declare function highlightHex(value: unknown): string;
export declare function highlightKey(value: unknown): string;
export declare function rememberHighlight(list: unknown, value: unknown): `#${string}`[];
