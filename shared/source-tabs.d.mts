export type SourceTabKind = "markdown" | "pdf" | "office" | "video" | "file";

export interface SourceTab {
  key: string;
  label: string;
  target: string;
  kind: SourceTabKind;
}

export declare function extractSourceTabs(markdown: string): SourceTab[];
export declare function resolveVaultRelative(currentNoteRelative: string | null | undefined, target: string): string | null;
