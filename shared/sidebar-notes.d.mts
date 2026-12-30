export interface SidebarDocumentLike {
  id: string;
  path: string | null;
  name: string;
  content: string;
  savedContent: string;
  conflict?: boolean;
  missing?: boolean;
}

export interface SidebarFileLike {
  path: string;
  target?: string;
  isDirectory?: string;
}

export interface ElsewhereEntry<D extends SidebarDocumentLike = SidebarDocumentLike> {
  record: D;
  folderPath: string | null;
  folderLabel: string | null;
  unsaved: boolean;
}

export interface SidebarPartition<
  D extends SidebarDocumentLike = SidebarDocumentLike,
  F extends SidebarFileLike = SidebarFileLike,
> {
  folderOpen: D[];
  folderUnopened: F[];
  treeOpenExtra: D[];
  elsewhere: ElsewhereEntry<D>[];
  activeInElsewhere: D | null;
  unsavedElsewhereCount: number;
  savedElsewhereIds: string[];
}

export function folderName(folder: string | null | undefined): string;
export function parentFolderPath(filePath: string | null | undefined): string | null;
export function isPathInsideFolder(folder: string | null | undefined, filePath: string | null | undefined): boolean;
export function isSavedDocument(record: SidebarDocumentLike | null | undefined): boolean;
export function folderLabels(paths: readonly (string | null | undefined)[]): Map<string, string>;
export function partitionSidebarNotes<
  D extends SidebarDocumentLike,
  F extends SidebarFileLike,
>(input: {
  folder: string | null;
  files: readonly F[];
  documents: readonly D[];
  activeId: string;
}): SidebarPartition<D, F>;
