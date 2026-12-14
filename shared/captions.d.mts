export const captionDefaults: { bytes: number; cues: number; text: number };
export function parseCaptions(text: unknown, limit?: number): { start: number; end: number; text: string }[];
