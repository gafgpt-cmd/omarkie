export interface BlockId { id: string; line: number; lines: string[]; block: { start: number; end: number; quotes: number } | null | undefined }
export interface FoundBlock { matches: number; line?: number; end?: number; markdown?: string }
export function blockFragment(fragment: string | undefined): boolean;
export function blockIds(source: string): BlockId[];
export function pickBlock(ids: BlockId[], fragment: string): FoundBlock;
export function findBlock(source: string, fragment: string): FoundBlock;
