import type { ReadingStore, ReadingTarget } from "../shared/reading-store.ts";
import type { TutorVerb } from "./components/tutor-verbs";
import type { FoldEgress, SlotRoute } from "../shared/fold-route.mjs";
import type { Fold, LevelId, Slot } from "../shared/fold-format.mjs";
import type { GroundedAsk } from "../shared/fold-ask.mjs";
import type { CourseCard } from "../shared/fold-course.mjs";
import type { SheetVerificationCell } from "../shared/fold-verify.mjs";
import type { StudyPlan } from "../shared/study-plan.mjs";

export interface DocumentRecord {
  readingRecoveryWarning?: boolean;
  id: string;
  path: string | null;
  name: string;
  content: string;
  savedContent: string;
  diskHash: string | null;
  lineEnding: string;
  conflict?: boolean;
  missing?: boolean;
  bom?: boolean;
  encoding?: string;
  controlCharacters?: number;
}
export interface FileEntry {
  token: string;
  name: string;
  relative: string;
  path: string;
  target?: string;
  isDirectory?: string;
  modified?: string;
  created?: string;
}
// home: the board lives in the folder's store home (app data for loose notes), not in the folder itself.
export type CanvasRequest = { action: "list" } | { action: "read"; file: string; home?: boolean } | { action: "note"; file: string }
  | { action: "save"; file: string; text: string; base: string | null; home?: boolean } | { action: "create"; folder?: string; name?: string; home?: boolean }
  | { action: "pair"; note: string; peek?: boolean } | { action: "peek"; note: string }
  | { action: "asset"; board: string; name: string; extension: string; text?: string; base64?: string; replace?: string; home?: boolean }
  | { action: "relink"; board: string; home?: boolean } | { action: "embed"; reference: string; note?: string } | { action: "open"; file: string }
  | { action: "photo"; board: string; home?: boolean } | { action: "picture"; file: string; home?: boolean }
  | { action: "png" | "print"; name: string; rect: { x: number; y: number; width: number; height: number } };
export interface CanvasBoard { file: string; name: string; text: string; hash: string; home?: boolean; note?: string }
export interface CanvasNote { file: string; text?: string; hash?: string; missing?: boolean }
/** Reply of each canvas action (electron/canvas-store.mjs). */
export interface CanvasReplies {
  list: { files: { file: string; name: string; modified: number }[]; truncated: boolean };
  read: CanvasBoard;
  create: CanvasBoard;
  note: CanvasNote;
  save: Omit<CanvasBoard, "text">;
  pair: CanvasBoard & { note: string; home: boolean };
  // A board not made yet reads as empty, hash null, missing true; nothing is written.
  peek: Omit<CanvasBoard, "hash"> & { hash: string | null; note: string; home: boolean; missing?: boolean };
  asset: { file: string };
  relink: { file: string } | null;
  embed: { url?: string };
  open: { file: string };
  photo: { file: string } | null;
  picture: { file: string; url?: string; missing?: boolean };
  png: { file: string } | null;
  print: { file: string } | null;
}
export interface RecentEntry { path: string; name: string; folder: boolean; pinned: boolean }
export interface FileOperation { action: "new-file" | "new-folder" | "new-base" | "duplicate" | "rename" | "move" | "trash" | "undo"; path?: string; name?: string; target?: string }
export interface PathChange { fromPath?: string; toPath?: string; removedPath?: string; newPath?: string }
export interface SearchMatch { token: string; path: string; name: string; line: number; column: number; length: number; preview: string }
export interface SearchResult { matches: SearchMatch[]; truncated: boolean; partial?: boolean; timedOut?: boolean; skipped: number }
export interface ImportedVault { fromVault: string; toVault: string; prefix: string }
export interface FolderResult {
  readingRecoveryWarning?: boolean;
  folder: string | null;
  files: FileEntry[];
  truncated: boolean;
  skipped?: number;
  pinned?: boolean;
  importedVaults?: ImportedVault[];
}
export interface ExternalMove { fromPath: string; toPath: string; isFolder?: boolean }
export interface Recovery {
  readingRecoveryWarning?: boolean;
  documents: DocumentRecord[];
  activeId?: string;
  folder?: string | null;
  restoreError?: string;
  moved?: ExternalMove[];
}
export interface DiskChange {
  content?: string;
  diskHash?: string;
  error?: string;
  missing?: boolean;
  moved?: boolean;
  fromPath?: string;
  path?: string;
  name?: string;
  encoding?: string;
  bom?: boolean;
}
export interface DiskVersion { content: string; diskHash: string; path: string; name: string; encoding: string; bom: boolean }
export type ConflictRequest =
  { action: "keep-draft" | "keep-disk"; text: string; diskHash: string } |
  { action: "restore"; text: string } |
  { action: "drop-copy" | "use-copy"; token: string };
export interface ConflictResult { record: DocumentRecord; copy?: string; removedPath?: string }
export interface SessionSnapshot {
  documents: DocumentRecord[];
  activeId: string;
  closedId?: string;
  closedIds?: string[];
}
export interface Command {
  action: string;
  message?: string;
  document?: DocumentRecord;
  anchor?: string;
  line?: number;
  note?: string;
  magnet?: string;
  stop?: string;
  /** The edit an `edit-text` command carries. */
  run?: () => void;
}
export interface VaultNote { token: string; relative: string; content: string; path?: string }
export interface VaultSnapshot { notes: VaultNote[]; assets: { relative: string }[]; truncated: boolean; folder?: string; pinned?: boolean }
/** Every note of the open folder. `unread` notes are listed without their text; `truncated` means some may not be listed. */
export interface WholeVault { notes: VaultNote[]; truncated: boolean; unread: number }
export interface BundlePayload { notes: VaultNote[]; assets: { source: string; relative: string }[]; index: string; log: string }
export interface ConversionOptions { bibliography?: string; style?: "vancouver"; letterhead?: { name: string; detail: string } }
export interface PayloadRequest {
  baseUrl: string;
  confirmedOrigin: string;
  allowedOrigin?: string;
  model: string;
  source: string;
  question?: string;
  proposal?: true;
  tutorVerb?: Exclude<TutorVerb, "answer" | "propose">;
  modernLimit: boolean;
}
export interface CitationMatch { id: string; title: string; authors: string }
export interface BibliographyInfo { csl: string; source: string | null; stale: boolean }
interface BibliographyOperations {
  info: BibliographyInfo;
  save: void;
  clear: void;
  link: boolean;
  disconnect: void;
  suggest: CitationMatch[];
  open: void;
}
export interface TutorAgentOption { id: string; label: string; command: string }
export type TutorBridgeRequest = { lease: string } & (
  { action: "attach" | "detach" | "agents" | "stop" } |
  { action: "launch"; agent: string } |
  { action: "submit"; target: ReadingTarget; question: string; verb: TutorVerb; context?: { before?: string; after?: string }; origin?: "bubble" }
);
export interface FoldRouteView { slot: "ladder" | "estudio"; route: SlotRoute; agent?: string; model?: string; egress: FoldEgress; ready: boolean; code: string | null; message: string | null }
interface FoldChunkState { index: number; key: string | null; sectionIds: string[]; unitIds: string[]; state: string }
export interface FoldState { noteId: string | null; sourceHash: string; fold: Fold | null; chunks: FoldChunkState[]; stale: number; running: boolean; choosing?: boolean; unchosen?: boolean; route: FoldRouteView; sheetRevision?: string | null; verificationUnavailable?: string | null }
export type FoldProgress = { runId: string; noteId: string; slot: Slot; phase: "start" | "chunk" | "choose" | "done" | "cancelled" | "error"; error?: { message: string; code: string }; chunk?: FoldChunkState; chunks?: FoldChunkState[]; total?: number; calls?: number; ms?: number; warnings?: number; [field: string]: unknown };
interface FoldRunRequest { note: string; slot?: "ladder" | "estudio"; sections?: string[]; chunkIndexes?: number[]; sourceHash?: string; vault?: string; routeKey?: string; visible?: string; outLang?: string }
export interface FoldAskRequest { id: string; note: string; vault?: string; elementId: string; hash: string; stop: "full" | "brief" | "key" | "takeaway" | "topic" }
export interface FoldAskResult { route: FoldRouteView; answer: GroundedAsk }
interface FoldVerifyRequest { id: string; note: string; vault?: string; revision: string }
interface FoldVerifyResult { revision: string; cells: SheetVerificationCell[] }
export type TutorReceipt = "queued" | "seen" | "working" | "done";
export type TutorEvent = { lease: string } & (
  { type: "receipt"; id: string; owner: string | null; status: TutorReceipt } |
  { type: "reply"; id: string; owner: string | null; text: string; sources?: TutorSource[] } |
  { type: "error"; id: string; owner: string | null; error: string } |
  { type: "agent"; owner: string | null; managedAgent?: TutorAgentOption | null } | { type: "expired"; id: string } | { type: "refresh" }
);
/** A vault block the app found for a Tutor ask; the answer cites it as [S1]. */
export interface TutorSource { id: string; doc: string; line: number; headings: string[]; text: string }
export interface StudySearchMatch { document: string; line: number | null; kind: string; text: string }
export interface Host {
  readingStore?: ReadingStore;
  tutorBridge?(id: string, request: TutorBridgeRequest): Promise<{
    id?: string;
    vault?: string;
    cli?: string;
    agents?: TutorAgentOption[];
    agent?: TutorAgentOption;
    managedAgent?: TutorAgentOption | null;
    owner?: string;
    stopped?: boolean;
  } | undefined>;
  onTutor?(callback: (event: TutorEvent) => void): () => void;
  learningSearch?(id: string, query: string): Promise<StudySearchMatch[]>;
  vaultSnapshot(chaptersOnly?: boolean): Promise<VaultSnapshot>;
  wholeVault?(): Promise<WholeVault>;
  readNotes?(relatives: string[], expectedFolder?: string): Promise<{ relative: string; content: string }[]>;
  /** Saves the text of a `.base` file; refused with EXTERNAL_CHANGE when it no longer reads `base`. */
  saveBase?(relative: string, text: string, base: string): Promise<void>;
  writeNote?(relative: string, before: string, after: string, expectedFolder: string): Promise<boolean>;
  courseRecall?(vault: string, notes: string[]): Promise<{ cards: CourseCard[]; incomplete: boolean }>;
  bibliography?<T extends keyof BibliographyOperations>(folder: string, action: T, value?: string): Promise<BibliographyOperations[T]>;
  exportBundle(payload: BundlePayload): Promise<string | null>;
  cleanConverted?(body: string): Promise<string | null>;
  native: boolean;
  peek?(token: string): Promise<DiskVersion>;
  resolveConflict?(id: string, request: ConflictRequest): Promise<ConflictResult>;
  cancelClose(): Promise<unknown>;
  windowAction(action: string): Promise<unknown>;
  imageAction(id: string, sources: string[], action: string, options?: Record<string, unknown>): Promise<Record<string, string> | null>;
  imageSizes(id: string, sources: string[]): Promise<Record<string, [number, number]>>;
  themes(): Promise<{ id: string; name: string; css: string }[]>;
  installTheme(): Promise<string | null>;
  removeTheme(id: string): Promise<void>;
  omarchyTheme(): Promise<import("./themes").OmarchyPalette | null>;
  spellcheckLanguages(languages?: string[]): Promise<string[]>;
  spelling?(request: { words: string[] } | { suggest: string } | { learn: string }): Promise<unknown>;
  checkGrammar?(url: string, approvedOrigin: string, text: string, language: string): Promise<unknown>;
  setRemoteImages(allow: boolean, embeds?: boolean): Promise<unknown>;
  background(): Promise<import("./background").BackgroundAsset | null>;
  chooseBackground(): Promise<import("./background").BackgroundAsset | null>;
  clearBackground(): Promise<unknown>;
  foldGet?(request: { note: string; slot?: "ladder" | "estudio"; vault?: string }): Promise<FoldState>;
  foldAsk?(request: FoldAskRequest | { id: string; action: "cancel" }): Promise<FoldAskResult | { cancelled: boolean }>;
  foldVerify?(request: FoldVerifyRequest | { id: string; action: "cancel" }): Promise<FoldVerifyResult | { cancelled: boolean }>;
  foldRun?(request: FoldRunRequest): Promise<{ runId: string; noteId: string; outLang: string; route: FoldRouteView }>;
  foldCancel?(request: { noteId: string; slot?: "ladder" | "estudio" }): Promise<{ cancelled: boolean }>;
  onFoldProgress?(callback: (event: FoldProgress) => void): () => void;
  studyPlanGet?(request: { vault: string; notes: string[] }): Promise<StudyPlanPicks>;
  studyPlanRun?(request: { id: string; vault: string; program: string; notes: string[]; hashes: string[] }): Promise<StudyPlanResult>;
  studyPlanLocal?(request: { vault: string; notes: string[] }): Promise<StudyPlanResult>;
  studyPlanCancel?(request: { id: string }): Promise<{ cancelled: boolean }>;
  onStudyPlanProgress?(callback: (event: StudyPlanProgress) => void): () => void;
  plugins(): Promise<{ id: string; name: string; url: string }[]>;
  installPlugin(folder?: boolean): Promise<{ id: string; name: string; url: string } | null>;
  removePlugin(id: string): Promise<unknown>;
  conversionSettings(choose?: boolean): Promise<{ pandoc: string; word: boolean; libreOffice?: string }>;
  importDocument(): Promise<{ html?: string; markdown?: string; name: string } | null>;
  exportConverted(id: string, format: string, source: string, html: string, options?: ConversionOptions): Promise<string | null>;
  exportConverted(project: { folder: string }, format: "docx" | "pdf", chapters: string[], html: "", options?: ConversionOptions): Promise<string | null>;
  restore(): Promise<Recovery | null>;
  showcase(): Promise<FolderResult & { document: DocumentRecord }>;
  registerDraft(record: DocumentRecord): Promise<unknown>;
  open(): Promise<DocumentRecord | null>;
  openFolder(): Promise<FolderResult | null>;
  scan(): Promise<FolderResult>;
  scanWhole?(): Promise<FolderResult>;
  noteScope?(id: string): Promise<{ vault: string; note: string; inOpenFolder: boolean } | null>;
  adoptFolder(id: string): Promise<FolderResult | null>;
  fileOperation(operation: FileOperation): Promise<PathChange | null>;
  onFileOperation(callback: (phase: string, change: PathChange) => Promise<boolean>): () => void;
  onExternalMoves?(callback: (moves: ExternalMove[]) => void): () => void;
  recent(): Promise<RecentEntry[]>;
  recentAction(action: string, path?: string): Promise<FolderResult | DocumentRecord | RecentEntry[] | null>;
  searchFiles(query: string, options: { regex: boolean; caseSensitive: boolean }): Promise<SearchResult>;
  reveal(path: string): Promise<unknown>;
  openToken(token: string): Promise<DocumentRecord>;
  reopen(id: string): Promise<DocumentRecord>;
  chooseImage(id: string, options?: Record<string, unknown>): Promise<{ path: string; alt: string } | null>;
  save(
    id: string,
    text: string,
    saveAs?: boolean,
    force?: boolean,
    options?: { encoding?: string; bom?: boolean; expectedHash?: string | null },
  ): Promise<DocumentRecord | null>;
  persist(session: SessionSnapshot): Promise<unknown>;
  check(id: string, expectedHash?: string | null): Promise<DiskChange | null>;
  reload(id: string, encoding?: string): Promise<DocumentRecord>;
  acceptDisk(
    id: string,
    content: string,
    hash: string,
  ): Promise<DocumentRecord>;
  importImage(id: string, bytes: Uint8Array, name: string, options?: Record<string, unknown>): Promise<string>;
  exportPdf(html?: string, options?: Record<string, unknown>): Promise<string | null>;
  exportHtml(name: string, html: string): Promise<string | null>;
  exportImage?(name: string, html: string, options: { scale: 1 | 2 }): Promise<string | null>;
  writeClipboard(text: string): Promise<unknown>;
  readClipboard(): Promise<string>;
  readAloud?(text: string | null): Promise<void>;
  openLink(url: string): Promise<unknown>;
  openDocumentLink(id: string, url: string, wiki?: boolean): Promise<unknown>;
  readPdf?(id: string, url: string): Promise<{ name: string; bytes: Uint8Array }>;
  openPdfExternal?(id: string, url: string): Promise<unknown>;
  confirmDiscard(name: string): Promise<boolean>;
  confirmClose(name: string): Promise<"save" | "discard" | "cancel">;
  setDirty(dirty: boolean): Promise<unknown>;
  closeWindow(): Promise<unknown>;
  /** Glass replies vary by action; the caller names the one it expects. */
  glass?<Reply = unknown>(request: Record<string, unknown>): Promise<Reply>;
  canvas?<Request extends CanvasRequest>(request: Request): Promise<CanvasReplies[Request["action"]]>;
  // Files dropped on a board: `paths` are file tree drags, `files` are OS files, located by the preload.
  canvasDrop?(request: { board: string; home?: boolean; paths: string[] }, files: File[]): Promise<{ files: { file: string; picture: boolean }[] }>;
  ocrAvailable?(): Promise<{ ok?: boolean; value?: { available: boolean; reason?: string } } | { available: boolean; reason?: string } | null>;
  glassOcr?(request: { png: string }): Promise<{ ok?: boolean; value?: { text: string }; error?: string } | null>;
  exportGlass?(request: { note: string; vault?: string; mode: string; stop?: LevelId; target?: string; order?: string[] }): Promise<{ out: string; files: string[]; note: string } | null>;
  importGlass?(): Promise<{ note: string; file: string } | null>;
  sharedGlass?(note: string, vault?: string): Promise<{ note: string; magnets: { id: string; fields: Record<string, unknown>; kind?: string | null }[]; readOnly: boolean }>;
  sharedGlassState?(request: { action: "read" | "write"; shared?: boolean; vault?: string }): Promise<{ shared: boolean }>;
  sync?<Reply = unknown>(request?: Record<string, unknown>): Promise<Reply>;
  onGlassDrain?(callback: () => Promise<void>): void;
  onGlassStorage?(callback: (status: {
    bring?: {
      count: number;
      vaults?: string[];
      notes?: {
        id: string;
        path: string;
        title?: string | null;
        hash?: string;
        from: string;
        sourcePath?: string | null;
        sourceRoot?: string | null;
        sourceFolder?: string | null;
        sameVault?: boolean;
        fuzzy?: boolean;
        layers?: {
          highlights?: boolean;
          studyMarks?: boolean;
          flashcards?: boolean;
          board?: boolean;
          sketches?: boolean;
          drawings?: boolean;
          stickers?: boolean;
        };
      }[];
    } | null;
    index?: { studyRevision?: number } | null;
  } | null) => void): () => void;
  onCommand(callback: (command: Command) => void): () => void;
  payloadRequest?(request: PayloadRequest): Promise<string>;
  payloadKey?(baseUrl: string, value: string): Promise<boolean | void>;
}
/** Main-process reply to one preload IPC call (electron/main.mjs). */
export type DesktopReply<Value = unknown> =
  | { ok: true; value: Value; error?: undefined; code?: undefined; route?: undefined }
  | { ok: false; value?: undefined; error: string; code?: string; route?: unknown; conflicts?: unknown[] };
/** One preload IPC call; the caller names the reply it expects. */
export type DesktopCall = <Reply = DesktopReply>(...args: unknown[]) => Promise<Reply>;
type DesktopListener<Event> = (callback: (event: Event) => void) => () => void;
type HostListener = "onTutor" | "onStudyPlanProgress" | "onFoldProgress" | "onFileOperation" | "onExternalMoves" | "onCommand" | "onGlassStorage";
/** Renderer view of `window.desktop` (electron/preload.cjs): Host calls wrapped in their IPC reply, plus bridge-only members. */
export type DesktopBridge = { [Name in keyof Omit<Host, "native" | HostListener>]: DesktopCall } & Pick<Host, HostListener> & {
  glassState: DesktopCall;
  glassConsent: DesktopCall;
  captureRegion: DesktopCall;
  anki: DesktopCall;
  voice: DesktopCall;
  viewState: DesktopCall;
  editRole: DesktopCall;
  historyState?: DesktopCall;
  readResource: DesktopCall;
  setLanguage: DesktopCall;
  ready: DesktopCall;
  onGlass: DesktopListener<{ visible?: boolean; order?: number }>;
  onGlassChanged: DesktopListener<{ note?: string; action?: string; vault?: string; markdownChanged?: boolean }>;
  language(): { language: string; choice: string };
  loadPreferences(): string | null;
  savePreferences(value: string): void;
  reportError?(report: string): void;
  reloadWindow?(): void;
  loadPluginPreferences(): string | null;
  savePluginPreferences(value: string): void;
  loadSettings?(): string | null;
  saveSettings?(value: string): void;
  loadKept?(): string | null;
  saveKept?(value: string): void;
};
declare global {
  interface Window {
    desktop?: DesktopBridge;
  }
}

export type StudyPlanNote = { note: string; characters: number; requests: number; hash: string; missing?: false } | { note: string; missing: true };
export interface StudyPlanPicks { notes: StudyPlanNote[]; neverOnline: boolean; programs: { id: string; label: string }[] }
/** dropped: links and cards the program offered that did not hold up against the notes. */
export interface StudyPlanResult { plan: StudyPlan; unread: string[]; dropped: number }
export type StudyPlanProgress = { id: string; done: number; count: number } & (
  | { stage: "note"; note: string; state: "reading"; part: number; parts: number }
  | { stage: "note"; note: string; state: "read" | "unread" }
  | { stage: "links" });
