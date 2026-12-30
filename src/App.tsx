import { lazy, Suspense, useCallback, useEffect, useEffectEvent, useInsertionEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { FilePlus2, Files, FolderOpen, PenTool, X, AlertCircle } from "lucide-react";
import { folderName } from "../shared/sidebar-notes.mjs";
import { conflictCopy, copiesOf } from "../shared/sync-conflicts.mjs";
import { viewKeys } from "../shared/fold-personal.mjs";
import { foldAutoRouteKey, foldRoute } from "../shared/fold-route.mjs";
import { studyMemory, studySections } from "../shared/study-sections.mjs";
import { copyNoteMemory, hasNoteMemory } from "../shared/note-memory.mjs";
import { markdownElements } from "../shared/element-model.mjs";
import { useDocuments } from "./useDocuments";
import { boardsOpen, closeBoards, leaveBoards, watchBoards } from "./board/leave";
import { boardCommand } from "./board/commands";
import { agentSlot } from "./components/agent-slot";
import { EncodingDialog, encodingNames } from "./components/EncodingDialog";
import { Toolbar, type View, type ViewId } from "./components/Toolbar";
import { Sidebar } from "./components/Sidebar";
import { MarkdownEditor } from "./editor/MarkdownEditor";
import type { EditorHandle, EditorRange } from "./editor/MarkdownEditor";
import { selectionActions } from "./editor/selectionCommands";
import { ConceptCards } from "./components/ConceptCards";
import { fontFacesReady } from "./fontFaces.ts";
import { loadHighlighting, extractHeadings, renderMarkdown, setMarkdownOptions } from "./editor/markdown";
import { host } from "./host";
import { refreshDiagrams, renderDiagrams } from "./editor/diagrams";
import { speech } from "./speech";
import { renderMath } from "./editor/math";
import { blockFragment, findBlock } from "../shared/block-ids.mjs";
import { resolveVaultRelative, type SourceTab } from "../shared/source-tabs.mjs";
import { SourceTabs } from "./components/SourceTabs";
import { headingSlug } from "../shared/wiki-syntax.mjs";
import { parsePdfLink } from "../shared/pdf-link.mjs";
import { parseMediaLink } from "../shared/media-link.mjs";
import { blockNotice } from "./editor/blockNotice";
import type { BaseFiles } from "./editor/base-history";
import { BeforeCommit } from "./components/fold/BeforeCommit";
import { configureEmbeds, embeddedMarkdown, embedFileWritten, freezeEmbeds, openVaultNote, renderEmbeds, unresolvedEmbeds, updateEmbedDrafts, updateEmbedFiles } from "./editor/embeds";
import { exportHtml, portableHtml, conversionMarkdown, imagePage, selectedLines, settleImages } from "./editor/print";
import { commandForKey, commandKey, commandsByAction } from "./commands";
import { focusScopes, loadPreferences, readPreferences } from "./preferences";
import { getSetting, setSetting } from "./settings";
import { useSentenceFocus } from "./focus-sentence";
import { stepLayer } from "./glass/layer-step";
import { applyFonts } from "./fonts";
import { glassPinEvent, pinWaiting, playWaiting, timelinePlayEvent } from "./board/note-requests";
const PreferencesDialog = lazy(() => import("./components/PreferencesDialog").then(module => ({ default: module.PreferencesDialog })));
import { InsertDialog } from "./components/InsertDialog";
import type { InsertKind } from "./components/InsertDialog";
import { QuickOpen } from "./components/QuickOpen";
const HistoryPanel = lazy(() => import("./components/HistoryPanel").then(module => ({ default: module.HistoryPanel })));
const PdfPanel = lazy(() => import("./components/PdfPanel"));
const MediaPanel = lazy(() => import("./components/MediaPanel"));
import { NoteTabs, SideTile, sideTileOrder, sizeSideTile, stepPane, stepTab, useFocusRing, type SideTileKind } from "./components/DeskManners";
import { useSidebarGrip } from "./components/right-panel";
import { Dialog, trapTab } from "./components/Dialog";
import { GlassExport } from "./components/GlassExport";
import { ImageExport, type ImageChoice } from "./components/ImageExport";
import { paintGlassPrint } from "./editor/glass-print";
import { imageReferences, updateImageReferences } from "./editor/images";
import { documentStatistics } from "./editor/statistics";
import { FileOperationDialog, RecentDialog, GlobalSearch } from "./components/WorkspaceDialog";
import type { FileOperation } from "./types";
import type { CanvasRequest } from "./components/CanvasView";
import type { CanvasNode } from "../shared/json-canvas.mjs";
import type { Command, ConversionOptions, DesktopReply, DocumentRecord, FileEntry } from "./types";
import type { EditionSources } from "./components/fold/FoldEdition";
import type { ToolTab } from "./components/DocumentTools";
const DocumentTools = lazy(() => import("./components/DocumentTools").then(module => ({ default: module.DocumentTools })));
const CleanLayer = lazy(() => import("./components/CleanLayer").then(module => ({ default: module.CleanLayer })));
const PayloadPanel = lazy(() => import("./components/PayloadPanel"));
const BaseView = lazy(() => import("./components/BaseView").then(module => ({ default: module.BaseView })));
const FoldView = lazy(() => import("./components/fold/FoldView"));
const FoldCourse = lazy(() => import("./components/fold/FoldCourse"));
import { STOPS, stopLabel, type FoldStart, type FoldStop } from "./components/fold/stops";
import { useLadder } from "./components/fold/useLadder";
import { createFoldMarks } from "./components/fold/fold-marks";
import type { FoldOut } from "./components/fold/drag";
import { estudioSource } from "./components/fold/estudio-study";
import { readingClipId, readingSourcePosition } from "../shared/incremental-reading.mjs";
import { citationRange } from "../shared/tutor-citations.mjs";
import { anchorFrom } from "./glass/glass-state";
import { finishInkInHand } from "./glass/ink-in-hand";
import type { LiveTutor } from "./components/tutor-live";
import Scratchpad, { type ScratchSave } from "./components/Scratchpad";
import { READ_DWELL, markRead } from "./components/fold/personal";
import type { FlashcardPanel } from "./components/Flashcards";
import type { SrsCard } from "./glass/srs-model";
const Flashcards = lazy(() => import("./components/Flashcards"));
import appIcon from "../design/icon.svg";
import { version as appVersion } from "../package.json";
import { applyTheme, builtInThemes, darkThemeActive, toggledTheme, type OmarchyPalette } from "./themes";
import { useSettled } from "./useSettled";
import { countCharacters } from "./characters";
import type { PluginRuntime } from "./plugins/runtime";
import { t } from "./i18n";
import { appHistory, forgetSteps, ownHistory, redoLast, undoLast } from "./app-history";
import { afterDocumentPaint } from "./plugins/startup";
import { bundledPlugins, defaultPluginConfig, learningPluginId, loadPluginPreferences, pluginPreferenceKey } from "./plugins/catalog";
import type { PluginDefinition, PluginState } from "./plugins/types";
const PluginsDialog = lazy(() => import("./components/PluginsDialog").then(module => ({ default: module.PluginsDialog })));
import { backgroundRevisionKey, backgroundStyle } from "./background";
import { imeKey } from "./editor/composition";
import type { BackgroundAsset } from "./background";
import { fromPromise } from "xstate";
import { useMachineActor } from "./machines/use-actor";
import { remoteToggleMachine, type HostAnswer } from "./machines/remote-toggle";
import { busyTaskMachine } from "./machines/busy-task";
import { learningModeMachine } from "./machines/learning-mode";
import { readingViewMachine } from "./machines/reading-view";
const LearningMode = lazy(() => import("./components/LearningMode"));
const SyncDialog = lazy(() => import("./components/SyncDialog"));
const VersionCompare = lazy(() => import("./components/VersionCompare"));
const CompanionDialog = lazy(() => import("./components/CompanionDialog"));
const CanvasView = lazy(() => import("./components/CanvasView"));
const StudyCockpit = lazy(() => import("./components/StudyCockpit"));
const UserGuideDialog = lazy(() => import("./components/UserGuideDialog"));
const BRING_TIMEOUT = 60_000;
const deskAnywhere = new Set(["pane-next", "pane-previous", "side-tile", "side-tile-wider", "side-tile-narrower", "scratchpad"]);
const KeyboardModifiersDialog = lazy(() => import("./components/KeyboardModifiersDialog"));
import type { CockpitTarget, StudyPlace } from "./components/StudyCockpit";
import { commandEvent } from "./help/help-topics";
import { bindHighlightSwatches } from "./highlight-swatches";

function subscribeHalfTile(listener: () => void) {
  const tile = window.matchMedia("(max-width: 820px)");
  tile.addEventListener("change", listener);
  window.addEventListener("resize", listener);
  return () => { tile.removeEventListener("change", listener); window.removeEventListener("resize", listener); };
}

function getHalfTile() {
  return window.matchMedia("(max-width: 820px)").matches;
}

const threeColumns = "(min-width: 1200px)";
function subscribeThreeColumns(listener: () => void) {
  const room = window.matchMedia(threeColumns);
  room.addEventListener("change", listener);
  return () => room.removeEventListener("change", listener);
}

// A packaged build stamps its logical version (0.5.0-alpha.N or 0.5.0), channel (alpha/stable), commit
// and plain release notes into <meta> tags; unpackaged runs leave `dev` and blank marks.
// The unpackaged line keeps its separate text nodes: one merged string shapes differently and moves pixels in the
// approved About screenshot.
const buildMark = (name: string) => document.querySelector<HTMLMetaElement>(`meta[name="${name}"]`)?.content;
function aboutBuild(version: string) {
  const build = buildMark("omarkie-build") || "dev";
  return build === "dev" ? <>{version} ({build}) · </> : <>{build}<br /></>;
}
function aboutChannel(build: string): "alpha" | "stable" | "test" | "" {
  if (build === "dev") return "";
  const marked = buildMark("omarkie-channel");
  if (marked === "alpha" || marked === "stable" || marked === "test") return marked;
  if (/^\d+\.\d+\.\d+-alpha\.\d+$/.test(build)) return "alpha";
  if (/^0\.0\.\d+$/.test(build)) return "test";
  return "stable";
}
function aboutNotes(build: string): string[] {
  if (build === "dev") return [];
  const raw = buildMark("omarkie-notes");
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
      : [];
  } catch {
    return [];
  }
}

function vaultRelative(folder: string | null | undefined, file: string | null | undefined) {
  if (!folder || !file) return;
  const root = folder.replaceAll("\\", "/").replace(/\/+$/u, ""), path = file.replaceAll("\\", "/");
  if (root && path.startsWith(`${root}/`)) return path.slice(root.length + 1);
  return /^(?:[a-z]:)?\//iu.test(path) ? undefined : path;
}

// Nueva edición: any other open note (as it stands in memory) or vault Markdown file can be the earlier edition.
function foldEditions(documents: DocumentRecord[], files: FileEntry[], activeId: string): EditionSources {
  const open = documents.filter(record => record.id !== activeId);
  return {
    list: () => [
      ...open.map(record => ({ key: `open:${record.id}`, name: record.name, detail: record.path || t("本地草稿") })),
      ...files.filter(file => file.isDirectory !== "true" && /\.(?:md|markdown|mdown)$/iu.test(file.name) && !documents.some(record => record.path === file.path))
        .map(file => ({ key: `file:${file.relative}`, name: file.name, detail: file.relative })),
    ],
    read: async key => {
      if (key.startsWith("open:")) return open.find(record => `open:${record.id}` === key)?.content ?? null;
      if (!host.readNotes) return null;
      const [note] = await host.readNotes([key.slice("file:".length)]);
      return note?.content ?? null;
    },
  };
}

// Sliders, checkboxes and radios take no text, so shortcuts keep working on them.
const typingField = 'input:not([type="range"],[type="checkbox"],[type="radio"]),textarea,select';

const filesColumnKey = "omarkie-files-column", filesKept = () => getSetting(filesColumnKey) === "shown";
export default function App() {
  const [painted, setPainted] = useState(false);
  const [readyEditors, setReadyEditors] = useState<Record<string, "rich" | "source">>({});
  const firstDocumentPainted = useRef(false);
  const [paintedDocument, setPaintedDocument] = useState<string | null>(null);
  const [runtimeLoaded, setRuntimeLoaded] = useState(false);
  const editors = useRef(new Map<string, EditorHandle>());
  const pendingJump = useRef<{ id: string; line: number; range?: EditorRange } | null>(null);
  function jumpTo(id: string, line: number, range?: EditorRange) {
    pendingJump.current = null;
    const target = editors.current.get(id);
    if (target) target.jump(line, range);
    else pendingJump.current = { id, line, range };
  }
  const [mountedDocuments, setMountedDocuments] = useState(() => new Set<string>());
  const session = useDocuments(() => ![...editors.current.values()].some(editor => editor.composing()));
  const { activeId, files: sessionFiles, folder: sessionFolder, setMessage: notify } = session;
  const [dialog, setDialog] = useState<"preferences" | "plugins" | "quick-open" | "statistics" | "recent" | "global-search" | "encoding" | "glass-export" | "image-export" | "user-guide" | "keyboard-modifiers" | InsertKind | null>(null);
  const quickOpenShown = dialog === "quick-open";
  const [wholeInventory, setWholeInventory] = useState<{ folder: string; files: FileEntry[]; truncated: boolean } | null>(null);
  useEffect(() => {
    if (!session.folder || !session.folderTruncated || !host.scanWhole) return;
    let active = true;
    const targetFolder = session.folder;
    void host.scanWhole().then(result => {
      if (active && result.folder === targetFolder) setWholeInventory({ folder: targetFolder, files: result.files, truncated: result.truncated });
    }).catch(() => {});
    return () => { active = false; };
  }, [session.folder, session.folderTruncated, session.files, quickOpenShown]);
  const wholeFiles = session.folder && session.folderTruncated && wholeInventory?.folder === session.folder ? wholeInventory.files : session.files;
  const wholeFilesPartial = Boolean(session.folder && session.folderTruncated && (wholeInventory?.folder === session.folder ? wholeInventory.truncated : true));
  const wholeFilesRef = useRef(wholeFiles);
  wholeFilesRef.current = wholeFiles;
  const embedSession = useRef(session);
  embedSession.current = session;
  useEffect(() => configureEmbeds({
    read: relatives => host.readNotes ? host.readNotes(relatives) : Promise.resolve([]),
    note: id => {
      const current = embedSession.current, record = current.documents.find(item => item.id === id);
      return record && { relative: vaultRelative(current.folder, record.path) ?? "", content: record.content };
    },
    sizes: (id, sources) => host.imageSizes(id, sources),
    open: async (relative, line) => {
      if (/\.base$/i.test(relative)) { setBaseOpen({ relative }); return; }
      const file = wholeFilesRef.current.find(item => item.isDirectory !== "true" && item.relative.replaceAll("\\", "/") === relative);
      const record = file && await embedSession.current.openToken(file.token);
      if (record) jumpTo(record.id, line);
    },
  }), []);
  useEffect(() => { updateEmbedFiles(session.folder ? wholeFiles : []); }, [wholeFiles, session.folder]);
  useEffect(() => {
    updateEmbedDrafts(session.documents.flatMap(record => { const relative = vaultRelative(session.folder, record.path); return relative ? [{ relative, content: record.content }] : []; }));
  }, [session.documents, session.folder]);
  const [startupPreferences] = useState(() => { const initial = readPreferences(); setMarkdownOptions(initial.preferences); return initial; });
  const [preferences, setPreferences] = useState(startupPreferences.preferences);
  const initialPreferences = useRef(preferences);
  const retiredPreferences = useRef(startupPreferences.retired);
  useLayoutEffect(() => bindHighlightSwatches(preferences.highlightSwatches, list => setPreferences(previous => ({ ...previous, highlightSwatches: list }))), [preferences.highlightSwatches]);
  const [themes, setThemes] = useState<{ id: string; name: string; css: string }[]>([]);
  const [background,setBackground] = useState<BackgroundAsset | null>(null);
  const backgroundRequest = useRef(0);
  const [installedPlugins, setInstalledPlugins] = useState<PluginDefinition[]>([]);
  const [pluginPreferences, setPluginPreferences] = useState(loadPluginPreferences);
  const initialPluginPreferences = useRef(pluginPreferences);

  const [pluginStates, setPluginStates] = useState<Record<string, PluginState>>({});
  const [readOnly, setReadOnly] = useState(false);
  const pluginRuntime = useRef<PluginRuntime | null>(null);
  const [typewriter, setTypewriter] = useState(false);
  const [fileOperation, setFileOperation] = useState<FileOperation | null>(null);
  const [course, setCourse] = useState<{ vault: string; folder: string } | null>(null);
  const [tools, setTools] = useState<{ tab: ToolTab; id: string; request?: string } | null>(null);
  const [pdfView, setPdfView] = useState<{ docId: string; url: string; name: string; page: number; seq: number } | null>(null);
  const [mediaView, setMediaView] = useState<{ docId: string; url: string; name: string; kind: "video" | "audio"; startSeconds: number; seq: number } | null>(null);
  // The line `^id` names in this text; with none or several, says so and gives 0.
  function blockLine(content: string, fragment: string, note: string) {
    const block = findBlock(content, fragment);
    if (block.matches !== 1) notify(blockNotice(fragment.trim().slice(1), note, block.matches));
    return block.line ?? 0;
  }
  // Where a link written in a note leads, from the page or from Explode.
  async function followReference(record: { id: string; content: string }, url: string) {
    if (url.startsWith("#")) {
      let id = url.slice(1);
      try { id = decodeURIComponent(id); } catch { /* keep raw fragment */ }
      if (blockFragment(id)) {
        const line = blockLine(record.content, id, session.documents.find(item => item.id === record.id)?.name ?? "");
        if (line) editors.current.get(record.id)?.jump(line);
        return;
      }
      const heading = extractHeadings(record.content).find(heading => heading.id === id);
      if (heading) editors.current.get(record.id)?.jump(heading.line);
      return;
    }
    const pdf = parsePdfLink(url);
    if (pdf && host.readPdf) {
      setMediaView(null);
      setPdfView(prev => ({
        docId: record.id,
        url: pdf.path,
        name: pdf.path.split("/").pop() ?? pdf.path,
        page: pdf.page,
        seq: (prev?.seq ?? 0) + 1,
      }));
      return;
    }
    const media = parseMediaLink(url);
    if (media && host.native) {
      setPdfView(null);
      setMediaView(prev => ({
        docId: record.id,
        url: media.path,
        name: media.path.split("/").pop() ?? media.path,
        kind: media.kind,
        startSeconds: media.startSeconds,
        seq: (prev?.seq ?? 0) + 1,
      }));
      return;
    }
    if (session.folder || /^omarkie-(wiki|tag):/.test(url)) setTools({ tab: "references", id: record.id, request: url });
    else await host.openDocumentLink(record.id, url);
  }
  async function openFrontmatterSource(record: DocumentRecord, tab: SourceTab) {
    if (tab.kind === "markdown" && session.folder) {
      const noteRelative = record.path && record.path.startsWith(session.folder)
        ? record.path.slice(session.folder.length).replace(/^[\\/]+/, "").replaceAll("\\", "/")
        : null;
      const candidates = [resolveVaultRelative(noteRelative, tab.target), resolveVaultRelative(null, tab.target)].filter((item): item is string => Boolean(item));
      for (const candidate of candidates) {
        const match = session.files.find(item => item.isDirectory !== "true" && item.relative.replaceAll("\\", "/") === candidate);
        if (match) {
          await session.openToken(match.token);
          return;
        }
      }
    }
    await followReference(record, tab.target);
  }
  const [view, viewActor] = useMachineActor(() => readingViewMachine);
  const { clean: cleanId, fold: foldId } = view.context;
  const openFold = (doc: string) => {
    // Where the list lies over the page it would cover the fold.
    if (window.matchMedia("(max-width: 559px)").matches) setDrawer(false);
    viewActor.send({ type: "OPEN_FOLD", doc });
  }, closeFold = () => viewActor.send({ type: "CLOSE_FOLD" });
  const [foldStop, setFoldStop] = useState<FoldStop>(preferences.foldDefaultStop), foldStart = useRef<FoldStart>({ line: 1 });
  const [nextFoldDefault, setNextFoldDefault] = useState<FoldStop | null>(null);
  const [foldTooShort, setFoldTooShort] = useState(false);
  const [foldPercents, setFoldPercents] = useState<(number | string)[] | null>(null);
  // Editor reveal from the fold: pending until the fold unmounts, then armed as the way back (Esc or the pill).
  const foldReveal = useRef<(FoldStart & { id: string; y: number; range?: EditorRange }) | null>(null),
    [foldReturn, setFoldReturn] = useState<(FoldStart & { id: string; y: number }) | null>(null);
  const [foldMarks] = useState(createFoldMarks);
  const foldOut = useRef<FoldOut | null>(null);
  const recallTutor = useRef<LiveTutor["send"] | null>(null);
  // An omarkie://open link (a dragged fold line opened from another app): waits for its note to appear in the folder list.
  // With a stop, the note opens in Fold view at that stop, focused on the line.
  const [noteLink, setNoteLink] = useState<{ note: string; line: number; stop?: FoldStop } | null>(null);
  const [linkFold, setLinkFold] = useState<{ id: string; line: number; stop: FoldStop } | null>(null);
  const openNoteLink = useEffectEvent((link: NonNullable<typeof noteLink>) => {
    setNoteLink(null);
    const file = session.files.find(item => item.isDirectory !== "true" && item.relative.replaceAll("\\", "/") === link.note);
    if (!file) { notify(t("Linked note is not in this folder.")); return; }
    void session.openToken(file.token).then(record => {
      if (!record) return;
      jumpTo(record.id, link.line);
      if (link.stop) setLinkFold({ id: record.id, line: link.line, stop: link.stop });
    }).catch((error: Error) => notify(error.message));
  });
  useEffect(() => {
    if (!noteLink || !sessionFiles.length) return;
    let active = true;
    queueMicrotask(() => { if (active) openNoteLink(noteLink); });
    return () => { active = false; };
  }, [noteLink, sessionFiles]);
  const [payload, setPayload] = useState<{ id: string; sequence: number; mode: "summary" | "question"; source: string; selection: boolean } | null>(null);
  const [tutor, setTutor] = useState<string | null>(null), shell = useRef<HTMLDivElement>(null);
  const [showFiles, setShowFiles] = useState(false);
  // The page is read-only while a tool is over it. A tool opened from the top bar borrows that state without its column,
  // and hands the note back for editing when the last tool closes.
  const [borrowed, setBorrowed] = useState(() => getSetting("omarkie-layers") === "hidden");
  const [studyBar, setStudyBar] = useState(false), [exploded, setExploded] = useState(false), [flattening, setFlattening] = useState(false);
  const [opening, setOpening] = useState<"explode" | "flatten" | "tutor" | null>(null);
  const columnBefore = useRef<"files" | "hidden">("files");
  const [sheetsRoot, setSheetsRoot] = useState<HTMLDivElement | null>(null);
  const halfTile = useSyncExternalStore(subscribeHalfTile, getHalfTile);
  const roomForThree = useSyncExternalStore(subscribeThreeColumns, () => window.matchMedia(threeColumns).matches);
type BringOfferLayers = {
  highlights?: boolean;
  studyMarks?: boolean;
  flashcards?: boolean;
  board?: boolean;
  sketches?: boolean;
  drawings?: boolean;
  stickers?: boolean;
};

type BringOfferItem = {
  id: string;
  title?: string | null;
  path: string;
  hash?: string;
  from: string;
  sourcePath?: string | null;
  sourceRoot?: string | null;
  sourceFolder?: string | null;
  sameVault?: boolean;
  fuzzy?: boolean;
  layers?: BringOfferLayers;
};

type GlassOfferState = {
  count: number;
  vaults?: string[];
  notes?: BringOfferItem[];
};

type BringRequestPayload = {
  note?: string;
  confirm?: {
    sourceVaultId?: string;
    sourcePath?: string;
    sourceNoteId?: string;
  };
};

function describeBringLayers(items: BringOfferItem[]): string {
  const present = {
    highlights: false,
    studyMarks: false,
    flashcards: false,
    board: false,
    sketches: false,
    drawings: false,
    stickers: false,
    studyMemory: false,
  };
  for (const item of items) {
    if (item.layers?.highlights) present.highlights = true;
    if (item.layers?.studyMarks) present.studyMarks = true;
    if (item.layers?.flashcards) present.flashcards = true;
    if (item.layers?.board) present.board = true;
    if (item.layers?.sketches) present.sketches = true;
    if (item.layers?.drawings) present.drawings = true;
    if (item.layers?.stickers) present.stickers = true;
    if (item.sourceRoot && item.sourcePath && hasNoteMemory(item.sourceRoot, item.sourcePath)) present.studyMemory = true;
  }
  const words: string[] = [];
  if (present.highlights) words.push(t("highlights"));
  if (present.studyMarks) words.push(t("study marks"));
  if (present.flashcards) words.push(t("flashcards"));
  if (present.board) words.push(t("board"));
  if (present.sketches) words.push(t("sketches"));
  if (present.drawings) words.push(t("drawings"));
  if (present.stickers) words.push(t("stickers"));
  if (present.studyMemory) words.push(t("study memory"));
  if (!words.length) return t("marks");
  try {
    const lang = document.documentElement.lang || "en";
    return new Intl.ListFormat(lang, { style: "long", type: "conjunction" }).format(words);
  } catch {
    return words.join(", ");
  }
}

function shortNoteLabel(relativePath: string | null | undefined, fallback?: string | null): string {
  const raw = relativePath || fallback || "";
  const base = raw.split("/").pop() ?? raw;
  return base.replace(/\.(?:md|markdown|mdown)$/i, "") || raw;
}

  const [drawer, setDrawer] = useState(false);
  const [glassOffer, setGlassOffer] = useState<GlassOfferState | null>(null);
  const [syncOpen, setSyncOpen] = useState(false);
  const [cockpitVault, setCockpitVault] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const cockpitOpen = !!cockpitVault && cockpitVault === session.folder;
  if (!cockpitOpen && cockpitVault) setCockpitVault(null);
  // Bases (`.base`) in the file list open as tables or cards; everything else opens as a document.
  const [baseOpen, setBaseOpen] = useState<{ relative: string; fresh?: boolean } | null>(null);
  function openListed(token: string) {
    showPicked();
    const file = wholeFiles.find(item => item.token === token), relative = file?.relative.replaceAll("\\", "/");
    if (relative && /\.base$/i.test(relative)) { setBaseOpen({ relative }); return Promise.resolve(true); }
    return session.openToken(token);
  }
  // A new Base opens on its columns, once the naming dialog has given its place back.
  async function runFileOperation(operation: FileOperation) {
    const result = await session.fileOperation(operation), relative = operation.action === "new-base" && vaultRelative(session.folder, result?.newPath);
    if (relative) return () => setBaseOpen({ relative, fresh: true });
  }
  // A Base writes to a note where it is: in its editor while one is open there, so its unsaved words and its own Undo stay.
  const baseFolder = session.folder, writeNote = host.writeNote?.bind(host);
  const openNote = (relative: string) => embedSession.current.documents.find(record => vaultRelative(baseFolder, record.path) === relative);
  const baseFiles: BaseFiles | undefined = !readOnly && baseFolder && writeNote ? {
    folder: baseFolder,
    read: async relative => {
      const record = openNote(relative);
      if (record) return editors.current.get(record.id)?.markdown() ?? record.content;
      return (await host.readNotes?.([relative], baseFolder))?.[0]?.content ?? null;
    },
    write: async (relative, before, after) => {
      const session = embedSession.current, record = openNote(relative);
      if (!record) { await writeNote(relative, before, after, baseFolder); embedFileWritten(relative); void session.refresh(); return; }
      const target = editors.current.get(record.id);
      if (session.fileOperationBusy || record.conflict || target?.composing()) throw new Error(t("当前不可编辑"));
      if (!target) { session.update(record.id, { content: after }); return; }
      if (target.markdown() === before) target.transform(() => after);
      if (target.markdown() !== after) throw new Error(t("当前不可编辑"));
    },
  } : undefined;
  const [boardRequest, setBoardRequest] = useState<{ note: string; magnet: string; at: number }>();
  const [canvasRequest, setCanvasRequest] = useState<CanvasRequest | null>(null);
  const [sideTile, setSideTile] = useState<Exclude<SideTileKind, "tutor"> | null>(null);
  useFocusRing();
  const [tutorRequest, setTutorRequest] = useState<{ text: string; at: number }>();
  const glassDismissed = useRef(false);
  const offerFolder = session.ready ? sessionFolder : null;
  const [previousOfferFolder, setPreviousOfferFolder] = useState(offerFolder);
  if (previousOfferFolder !== offerFolder) { setPreviousOfferFolder(offerFolder); setGlassOffer(null); }
  useEffect(() => {
    glassDismissed.current = false;
    if (!offerFolder || !host.glass) return;
    let current = true, received = false;
    const apply = (status: { bring?: NonNullable<typeof glassOffer> | null } | null) => {
      if (!current || glassDismissed.current) return;
      setGlassOffer(status?.bring?.count ? status.bring : null);
    };
    const stop = host.onGlassStorage?.(status => { received = true; apply(status); });
    void host.glass({ action: "status" }).then(status => {
      if (!received) apply(status as Parameters<typeof apply>[0]);
    }).catch(() => {});
    return () => { current = false; stop?.(); };
  }, [offerFolder]);
  // Machine callbacks run after the render that made them; they read the newest message sink.
  const say = useRef(session.setMessage);
  say.current = session.setMessage;
  const offerFolderRef = useRef(offerFolder);
  offerFolderRef.current = offerFolder;
  // One bring at a time; a host that never answers frees the button after BRING_TIMEOUT with a message (busy-task.ts).
  const [bringTask, bringActor] = useMachineActor(() => busyTaskMachine.provide({
    actors: {
      task: fromPromise<unknown, unknown>(({ input }) => {
        const payload = (input && typeof input === "object" ? input : {}) as BringRequestPayload;
        return host.glass!({ action: "bring", ...payload });
      }),
    },
    actions: {
      finished: (_, result) => {
        const reply = result as {
          brought?: { note?: string; sourceRoot?: string | null; sourcePath?: string | null }[];
          offer?: GlassOfferState | null;
        } | undefined;
        const brought = reply?.brought;
        const destFolder = offerFolderRef.current;
        if (Array.isArray(brought) && destFolder) {
          for (const item of brought) {
            if (item?.sourceRoot && item?.sourcePath && item?.note) {
              copyNoteMemory(item.sourceRoot, item.sourcePath, destFolder, item.note);
            }
          }
        }
        setGlassOffer(reply?.offer?.count ? reply.offer : null);
        if (Array.isArray(brought)) say.current(t("Brought marks for {{count}} notes.", { count: brought.length }));
      },
      failed: (_, problem) => say.current(problem.reason === "timeout" ? t("Bringing marks took too long. Try again.") : problem.message),
    },
  }), { input: { timeout: BRING_TIMEOUT } });
  const glassBusy = bringTask.matches("running");
  function bringGlass(request?: BringRequestPayload) {
    if (host.glass) bringActor.send({ type: "START", request });
  }
  useEffect(() => {
    const tile = window.matchMedia("(max-width: 820px)");
    const changed = () => setDrawer(false);
    tile.addEventListener("change", changed);
    return () => tile.removeEventListener("change", changed);
  }, []);
  const [selectedText, setSelectedText] = useState("");
  const [selection, setSelection] = useState("");
  const [countUnit, setCountUnit] = useState<"characters" | "words">(() => getSetting("omarkie-count-unit") === "words" ? "words" : "characters");
  const [exporting, setExporting] = useState(false);
  const exportingRef = useRef(false);
  const imageRange = useRef<{ from: number; to: number } | null>(null);
  const [rendered, setRendered] = useState(true),
    [sidebar, setSidebar] = useState(() => filesKept() && window.innerWidth > 760),
    [focus, setFocus] = useState(false);
  const [tab, setTab] = useState<"files" | "outline" | "tree">("files"),
    [theme, setTheme] = useState(
      () => getSetting("omarkie-theme") || "light",
    );
  const railPress = useRef<{ view: string; tab: "files" | "outline" | "tree"; hidden: boolean; sheets: boolean } | null>(null);
  const [cursor, setCursor] = useState({ line: 1, column: 1 }),
    [about, setAbout] = useState(false), aboutOpener = useRef<HTMLElement | null>(null);
  const [flashcardPanel, setFlashcardPanel] = useState<(FlashcardPanel & { id: string; path: string; folder: string }) | null>(null);
  const editor = useCallback(() => editors.current.get(session.activeId), [session.activeId]);
  useSentenceFocus(focus && preferences.focusScope === "sentence");
  // One history per open document: the page text answers for its own steps, and another document starts clean.
  useEffect(() => {
    const release = ownHistory("text", { undo: () => editor()?.undo(true), redo: () => editor()?.redo(true) });
    return () => { release(); forgetSteps(); };
  }, [editor]);
  const printDocument = useRef<HTMLElement>(null);
  const commands = useRef<(command: Command) => void>(() => {});
  const active = session.active;
  const [compare, setCompare] = useState<"disk" | "copy" | null>(null);
  const activePath = active?.path;
  // The study plan reads notes from disk, so open edits of a picked note go there first.
  const savePicked = useCallback(async (notes: string[]) => {
    const { documents, folder, save } = embedSession.current;
    for (const record of documents) {
      const note = vaultRelative(folder, record.path);
      if (!note || !notes.includes(note) || record.content === record.savedContent) continue;
      if (!await save(false, record.id)) throw new Error(t("{{note}} has edits that could not be saved. Save it, then plan again.", { note }));
    }
  }, []);
  // Conflict copies exist only where the folder scan saw them; hosts without conflict tools skip the banners.
  const folderNotes = useMemo(() => session.files.filter(entry => entry.isDirectory !== "true" && /\.(md|markdown|mdown)$/i.test(entry.name)).map(entry => entry.relative.replaceAll("\\", "/")), [session.files]);
  const conflictCopies = useMemo(() => activePath && host.resolveConflict ? copiesOf(activePath, session.files) : [], [activePath, session.files]);
  // Versions set aside by the conflict the user just settled are still listed in Compare, but raise no banner.
  const [ownCopies, setOwnCopies] = useState<string[]>(() => { try { const value = JSON.parse(getSetting("omarkie-own-copies") ?? "[]"); return Array.isArray(value) ? value : []; } catch { return []; } });
  // Asked from the Sync dialog: the compare opens once the note is up and its new copy is listed.
  const [compareSynced, setCompareSynced] = useState({ id: "", copy: "" });
  if (compareSynced.id && active?.id === compareSynced.id && conflictCopies.some(copy => copy.name === compareSynced.copy)) {
    setCompareSynced({ ...compareSynced, id: "" });
    setCompare("copy");
  }
  const activeCopy = active?.path && host.resolveConflict ? conflictCopy(active.name) : null;
  const activeBase = activeCopy && session.files.find(file => file.path === active!.path!.slice(0, -active!.name.length) + activeCopy.base);
  const openRelative = vaultRelative(session.folder, active?.path);
  const [resolvedScope, setResolvedScope] = useState<{ id: string; path: string; folder: string | null; vault: string | null; note?: string } | null>(null);
  useEffect(() => {
    const id = active?.id, file = active?.path, folder = session.folder;
    if (!id || !file || openRelative || !host.noteScope) return;
    let current = true;
    void host.noteScope(id).then(scope => {
      if (current) setResolvedScope({ id, path: file, folder, vault: scope?.vault ?? null, note: scope?.note });
    }).catch(() => {
      if (current) setResolvedScope({ id, path: file, folder, vault: null });
    });
    return () => { current = false; };
  }, [active?.id, active?.path, session.folder, openRelative]);
  const outsideScope = active?.path && !openRelative && resolvedScope && resolvedScope.id === active.id && resolvedScope.path === active.path && resolvedScope.folder === session.folder
    ? resolvedScope : null;
  const noteVault = openRelative ? session.folder : outsideScope?.vault ?? null;
  const noteKey = openRelative ?? outsideScope?.note;
  const noteScopePending = !!active?.path && !openRelative && !!host.noteScope && !outsideScope;
  const noteOnDisk = !!active?.path && !active.missing && !(!openRelative && outsideScope && !outsideScope.note);
  const glassStateVault = session.folder ?? noteVault;
  const glassStateVaultRef = useRef<string | null>(glassStateVault);
  glassStateVaultRef.current = glassStateVault;
  const readingSupported = !!window.desktop?.readingStore;
  const glassSupported = !!window.desktop?.glassState;
  // The last press owns the state: one write at a time, presses during it queue, a silent host times out (remote-toggle.ts).
  const [glassToggle, glassActor] = useMachineActor(() => remoteToggleMachine.provide({
    actors: { write: fromPromise<HostAnswer, { value: boolean }>(async ({ input }) => {
      const vault = glassStateVaultRef.current;
      const response = await window.desktop!.glassState<DesktopReply<{ visible?: boolean; order?: number }>>({ action: "write", visible: input.value, ...(vault ? { vault } : {}) });
      if (!response?.ok) throw new Error(response?.error ?? t("当前不可编辑"));
      return { value: response.value?.visible === true, order: response.value?.order };
    }) },
    actions: { report: (_, problem) => say.current(problem.reason === "timeout" ? t("Glass did not answer. Try again.") : problem.message) },
  }));
  const glassOn = glassToggle.context.value;
  useEffect(() => {
    if (!glassSupported) return;
    let current = true;
    // A toggle pressed while the read was in flight owns the state; the older read must not undo it.
    const generation = glassActor.getSnapshot().context.generation, studying = studyBarOpen();
    void window.desktop!.glassState<DesktopReply<{ visible?: boolean }>>({ action: "read", ...(glassStateVault ? { vault: glassStateVault } : {}) }).then(response => {
      if (current && response?.ok) glassActor.send({ type: "LOADED", value: response.value?.visible === true, generation });
      // Study pressed while the read was in flight puts Draw away, as it does once the answer is in.
      if (current && response?.ok && !studying && studyBarOpen() && glassActor.getSnapshot().context.value) glassActor.send({ type: "TOGGLE" });
      // The last session ended inside a tool that does not come back: the note opens editable.
      if (current && response?.ok && response.value?.visible !== true && generation === 0) endBorrowedReading();
    }).catch(() => {});
    // A broadcast from a write this window did not start wins; our own late echoes arrive while writing and are ignored.
    const stop = window.desktop!.onGlass?.(event => glassActor.send({ type: "BROADCAST", value: event?.visible === true, order: event?.order }));
    return () => { current = false; stop?.(); };
  }, [glassSupported, glassStateVault, glassActor]);
  const studyBarOpen = useEffectEvent(() => studyBar);
  // A tool or Scratchpad opened before the read answered keeps its page, and so does a press that still waits for the page to be drawn.
  const endBorrowedReading = useEffectEvent(() => { if (borrowed && !toolOpen && !opening && !scratchpadOpen) learningActor.send({ type: "DISABLE" }); });
  function toggleGlass() {
    if (!glassSupported) return;
    if (!glassActor.getSnapshot().context.value) performance.mark("omarkie:glass-toggle");
    glassActor.send({ type: "TOGGLE" });
  }
  const sharedSupported = !!window.desktop?.sharedGlassState;
  const [sharedToggle, sharedActor] = useMachineActor(() => remoteToggleMachine.provide({
    actors: { write: fromPromise<HostAnswer, { value: boolean }>(async ({ input }) => {
      const vault = glassStateVaultRef.current;
      return { value: (await host.sharedGlassState!({ action: "write", shared: input.value, ...(vault ? { vault } : {}) })).shared === true };
    }) },
    actions: { report: (_, problem) => say.current(problem.reason === "timeout" ? t("Shared glass did not answer. Try again.") : problem.message) },
  }));
  const sharedOn = sharedToggle.context.value;
  useEffect(() => {
    // Another folder: the write on its way and any older read belong to the folder before.
    sharedActor.send({ type: "RESET" });
    if (!sharedSupported) return;
    let current = true;
    const generation = sharedActor.getSnapshot().context.generation;
    void host.sharedGlassState!({ action: "read", ...(glassStateVault ? { vault: glassStateVault } : {}) }).then(value => { if (current) sharedActor.send({ type: "LOADED", value: value.shared === true, generation }); }).catch(() => {});
    return () => { current = false; };
  }, [sharedSupported, glassStateVault, sharedActor]);
  function toggleSharedGlass() {
    if (sharedSupported) sharedActor.send({ type: "TOGGLE" });
  }
  // Every door into or out of Learning mode sends here; plugin preferences mirror it (learning-mode.ts).
  const [learning, learningActor] = useMachineActor(() => learningModeMachine.provide({
    actions: { persist: (_, enabled) => setPluginPreferences(previous => ({ ...previous, [learningPluginId]: { ...previous[learningPluginId], enabled } })) },
  }), { input: { enabled: !!pluginPreferences[learningPluginId]?.enabled } });
  const learningEnabled = readingSupported && learning.matches("on");
  // Presses that land before the next render each see where the mode stands: the actor, not this render's value.
  const learningNow = () => readingSupported && learningActor.getSnapshot().matches("on");
  const readingVisible = learningEnabled && !!active && !focus && painted;
  const cleanVisible = !!active && cleanId === active.id;
  // Closing Clean hands focus to the editor in the commit that shows it again. A frame-delayed
  // hand-off could land after the next key reached another control and send it into the editor instead.
  const cleanClosedFocus = useRef<string | null>(null);
  function closeClean() {
    cleanClosedFocus.current = cleanId;
    viewActor.send({ type: "CLOSE_CLEAN" });
  }
  useLayoutEffect(() => {
    const id = cleanClosedFocus.current;
    if (!id || cleanId === id) return;
    cleanClosedFocus.current = null;
    if (active?.id !== id || foldId === id) return;
    editors.current.get(id)?.focus();
  }, [cleanId, foldId, active?.id]);
  function openClean() {
    if (active && !editor()?.composing()) viewActor.send({ type: "OPEN_CLEAN", doc: active.id });
  }
  function toggleClean() {
    if (cleanVisible) closeClean();
    else { closeFold(); openClean(); }
  }
  const foldVisible = !!active && readingVisible && foldId === active.id && !cleanVisible;
  const foldScroller = ".writing-area > .document-editor:not([hidden]) .rich-scroller:not([hidden])";
  // The source line at `offset` px below the top of the page; at 0, the line the fold opens on.
  function editorTopLine(offset = 0) {
    const handle = editor(), scroller = document.querySelector<HTMLElement>(foldScroller);
    if (!active || !handle || !scroller) return 1;
    let low = 1, high = active.content.split("\n").length, best = 1;
    while (low <= high) {
      const middle = (low + high) >> 1, top = handle.topOfLine(middle);
      if (top === null) break;
      if (top <= scroller.scrollTop + offset + 1) { best = middle; low = middle + 1; } else high = middle - 1;
    }
    return best;
  }
  // ◌ Tu pliegue: sections resting READ_DWELL on the rich page count as opened, as they do in the fold. Local only.
  const readNote = openRelative;
  const readMemory = active ? (noteVault && noteKey ? studyMemory(noteVault, noteKey) : active.id) : null;
  const draftKey = active ? active.path || active.id : "";
  const noteIdentity = active ? `${active.id}:${active.path ?? ""}` : null;
  const studyKey = active ? `${active.id}:${active.path}:${noteVault}` : null;
  const recordPageRead = useEffectEvent((memory: string) => {
    const scroller = document.querySelector<HTMLElement>(foldScroller), headings = editor()?.readingContext()?.headings;
    if (!scroller || !headings || document.hidden) return;
    markRead(memory, viewKeys(headings, editorTopLine(), editorTopLine(scroller.clientHeight)));
  });
  useEffect(() => {
    if (!readMemory || foldVisible) return;
    let timer = 0;
    const settle = (event?: Event) => {
      if (event && !(event.target instanceof Element && event.target.matches(foldScroller))) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => recordPageRead(readMemory), READ_DWELL);
    };
    settle();
    document.addEventListener("scroll", settle, true);
    return () => { window.clearTimeout(timer); document.removeEventListener("scroll", settle, true); };
  }, [readMemory, foldVisible]);
  const [previousActive, setPreviousActive] = useState(activeId);
  if (previousActive !== activeId) {
    setPreviousActive(activeId);
    setFoldReturn(null);
  }
  useLayoutEffect(() => { viewActor.send({ type: "ACTIVE", doc: activeId }); }, [activeId, viewActor]);
  const foldOff = !!foldId && (!learningEnabled || focus);
  useLayoutEffect(() => { if (foldOff) viewActor.send({ type: "CLOSE_FOLD" }); }, [foldOff, viewActor]);
  if (foldReturn && !readingVisible) setFoldReturn(null);
  const openLinkedFold = useEffectEvent((link: NonNullable<typeof linkFold>) => {
    setLinkFold(null);
    setFoldStop(link.stop);
    foldStart.current = { line: link.line, focus: true };
    foldOpened.current = null;
    setFoldReturn(null);
    if (!learningNow()) toggleReading();
    else if (focus) setFocus(false);
    openFold(link.id);
  });
  useEffect(() => {
    if (!linkFold || activeId !== linkFold.id) return;
    let active = true;
    queueMicrotask(() => { if (active) openLinkedFold(linkFold); });
    return () => { active = false; };
  }, [linkFold, activeId]);
  function toggleFold() {
    if (!active || editor()?.composing()) return;
    setFoldReturn(null);
    if (foldVisible) { closeFold(); return; }
    if (nextFoldDefault) { setFoldStop(nextFoldDefault); setNextFoldDefault(null); }
    const line = editorTopLine(), top = editor()?.topOfLine(line), scroller = document.querySelector<HTMLElement>(foldScroller);
    foldStart.current = { line };
    foldOpened.current = { id: active.id, line, offset: scroller && top != null ? Math.max(0, scroller.scrollTop - top) : 0 };
    borrowReading();
    openFold(active.id);
  }
  // Back on the page at the fold's top line. Learning mode keeps the page read-only, so focus returns to the fold toggle.
  // After an editor reveal the source line lands at the y the fold line had, and its block flashes.
  // The fold's unmount records the leave; the page takes it in the commit that shows it again. A frame-delayed
  // hand-off could land after the next key reached another control and take focus back from it.
  const foldLeft = useRef<{ id: string; line: number; focused: boolean; reveal: typeof foldReveal.current } | null>(null);
  // Fold hands back a source line, which lands at its block's top. While the fold's top line is still in the block the page
  // was opened at, the reader has not moved: the page goes back to its exact scroll, not up to that block's top (up to a
  // whole paragraph higher).
  const foldOpened = useRef<{ id: string; line: number; offset: number } | null>(null);
  function leaveFold(id: string, line: number, focused: boolean) {
    const reveal = foldReveal.current?.id === id ? foldReveal.current : null;
    foldReveal.current = null;
    foldLeft.current = { id, line, focused, reveal };
  }
  // Reopen the fold at the same stop, the revealed line back at its y and focused.
  function returnToFold() {
    if (!foldReturn || active?.id !== foldReturn.id || editor()?.composing()) return;
    foldStart.current = { line: foldReturn.line, y: foldReturn.y, focus: true, estudioCase: foldReturn.estudioCase, audio: foldReturn.audio };
    foldOpened.current = null;
    setFoldReturn(null);
    openFold(foldReturn.id);
  }
  const escapeToFold = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || foldVisible || pageOnly) return;
    if (event.target instanceof Element && event.target.closest('input,textarea,select,[role="dialog"],[role="menu"]')) return;
    event.preventDefault();
    returnToFold();
  });
  useEffect(() => {
    if (!foldReturn) return;
    const back = (event: KeyboardEvent) => escapeToFold(event);
    window.addEventListener("keydown", back);
    return () => window.removeEventListener("keydown", back);
  }, [foldReturn]);
  type SourceBlock = { from: number; to: number; line: number };
  // Opens a vault note and selects the block `locate` finds in it; false when the block is gone.
  async function revealSource(note: string, locate: (record: DocumentRecord) => Promise<SourceBlock | null | undefined> | SourceBlock | null | undefined) {
    const file = session.files.find(item => item.isDirectory !== "true" && item.relative.replaceAll("\\", "/") === note);
    const current = noteKey === note ? active : null;
    const record = current || (file && await session.openToken(file.token));
    if (!record) throw new Error(t("Linked note is not in this folder."));
    const target = await locate(record);
    if (!target) return false;
    const range = { from: target.from, to: target.to };
    if (foldVisible && current) foldReveal.current = { id: record.id, line: target.line, y: 0, range };
    else jumpTo(record.id, target.line, range);
    if (foldVisible) closeFold();
    if (cleanVisible) closeClean();
    return true;
  }
  async function locateStudySource(note: string, content: string, source: string, vault?: string | null) {
    const clip = readingClipId(source);
    if (!clip) return estudioSource(content, source);
    const reply = await window.desktop?.glass?.<DesktopReply<{ magnet?: { fields?: Record<string, unknown> } }>>({ action: "show", note, ...(vault ? { vault } : {}), magnet: clip });
    const fields = reply?.ok ? reply.value?.magnet?.fields : undefined;
    if (fields?.kind !== "clip" || typeof fields.text !== "string") return undefined;
    const position = anchorFrom(fields.anchor)?.landmarks.find(mark => mark.kind === "position");
    const text = content.replace(/\r\n?/gu, "\n"), quote = fields.text;
    const from = readingSourcePosition(text, quote, position?.value.char ?? -1);
    return from === null ? undefined : { from, to: from + quote.length, line: 1 + (text.slice(0, from).match(/\n/gu)?.length ?? 0) };
  }
  async function openStudySource(card: SrsCard) {
    const found = await revealSource(card.note, record => locateStudySource(card.note, record.content, card.source, noteVault));
    if (!found) throw new Error(t("Source changed"));
  }
  async function openCourseSource(file: FileEntry, line: number, source?: string) {
    const vault = course?.vault;
    if (!vault || embedSession.current.folder !== vault) return false;
    const current = embedSession.current.documents.find(record => record.path === file.path);
    const record = current ?? await session.openToken(file.token);
    if (!record || embedSession.current.folder !== vault) return false;
    if (current) session.setActiveId(current.id);
    const target = source?.startsWith("estudio:") ? estudioSource(record.content, source) : undefined;
    setCourse(null);
    closeFold(); viewActor.send({ type: "CLOSE_CLEAN" });
    setFoldReturn(null);
    requestAnimationFrame(() => jumpTo(record.id, target?.line ?? line, target && { from: target.from, to: target.to }));
    return true;
  }
  async function openCockpitSource({ note, section, source, evidence, exact }: CockpitTarget) {
    const vault = session.folder, stale = () => embedSession.current.folder !== vault;
    const matches = (file: FileEntry) => file.isDirectory !== "true" && file.relative.replaceAll("\\", "/") === note;
    let record = session.documents.find(item => !item.missing && vaultRelative(vault, item.path) === note);
    if (!record) {
      const file = session.files.find(matches) ?? (await host.scan()).files.find(matches);
      if (!file || stale()) throw new Error(t("Linked note is not in this folder."));
      record = await session.openToken(file.token) ?? undefined;
    }
    if (!record || stale()) throw new Error(t("Linked note is not in this folder."));
    let line = 1, range: EditorRange | undefined;
    if (section !== undefined) {
      const target = studySections(record.content).find(item => item.key === section);
      if (!target) throw new Error(t("Source changed"));
      line = target.line;
    } else if (source) {
      const target = await locateStudySource(note, record.content, source);
      if (stale()) throw new Error(t("Linked note is not in this folder."));
      if (!target && exact) throw new Error(t("Source changed"));
      if (target) { line = target.line; range = { from: target.from, to: target.to }; }
    } else if (evidence?.length) {
      const targets = new Map(markdownElements(record.content.replace(/\r\n?/g, "\n")).map(item => [item.id, item]));
      for (const entry of evidence) {
        const target = targets.get(entry.elementId);
        if (!target?.text.normalize("NFC").includes(entry.quote.normalize("NFC"))) continue;
        line = target.line;
        range = { from: target.from, to: target.to };
        break;
      }
    }
    session.setActiveId(record.id);
    closeFold(); viewActor.send({ type: "CLOSE_CLEAN" }); setFoldReturn(null); setFocus(false);
    const { id } = record;
    requestAnimationFrame(() => { if (!stale()) jumpTo(id, line, range); });
    return line;
  }
  const activeEditorReady = active ? readyEditors[active.id] : undefined;
  // A new note is there to be written in: leave blocking modes and focus its editor as soon as it is writable.
  const createdFrom = useRef<string>(undefined);
  function createNote() {
    if (glassActor.getSnapshot().context.value) toggleGlass();
    learningActor.send({ type: "DISABLE" });
    setBorrowed(false);
    setStudyBar(false);
    setOpening(null);
    setExploded(false);
    setFlattening(false);
    setShowFiles(false);
    setDrawer(false);
    closeFlashcards();
    setTutor(null);
    closeFold();
    viewActor.send({ type: "CLOSE_CLEAN" });
    setFoldReturn(null);
    foldLeft.current = null;
    leavePageOnly();
    learningOffFocus.current = undefined;
    if (canvasRequest) void showCanvas(null);
    pluginRuntime.current?.unlockReadOnly();
    createdFrom.current = activeId;
    void session.create();
  }
  const payloadSupported = !!window.desktop?.payloadRequest;
  const learningSaved = readingVisible && !!noteKey && !!noteVault;
  const ladderModel = useLadder(learningSaved ? noteKey : undefined,
    noteVault, active?.diskHash ?? null, !!active && active.content === active.savedContent && !active.conflict, preferences);
  const tutorKey = learningSaved && payloadSupported && activeEditorReady ? `${active.id}:${active.path}:${noteVault}` : null;
  const tutorOpen = !!tutorKey && tutor === tutorKey;
  // Payload and the Tutor curtain share the side slot; the editor being ready is not a Tutor.
  // Keying this on tutorKey hid Payload in every Learning session whose editor stayed mounted.
  const payloadAvailable = payloadSupported && !tutorOpen;
  const activePayload = payload && payload.id === active?.id && payloadAvailable ? payload : null;
  const sidebarOpen = readingVisible && halfTile ? drawer && !activePayload && !tutorOpen : sidebar;
  const sidebarRequired = readingVisible && !halfTile && !borrowed;
  const [previousSidebarRequired, setPreviousSidebarRequired] = useState(sidebarRequired);
  if (previousSidebarRequired !== sidebarRequired) {
    setPreviousSidebarRequired(sidebarRequired);
    if (sidebarRequired) setSidebar(true);
  }
  if (tutor && tutor !== tutorKey) setTutor(null);
  // A press waits for its own note only, so the next note does not open pulled apart, or its Flatten preview, unasked.
  const pressWaits = opening === "explode" || opening === "flatten";
  const [openingNote, setOpeningNote] = useState(active?.id);
  if (openingNote !== active?.id) {
    setOpeningNote(active?.id);
    if (pressWaits) setOpening(null);
  }
  if (opening === "tutor" && tutorKey) {
    setOpening(null);
    setTutor(tutorKey);
    setFlashcardPanel(null);
    if (halfTile) setDrawer(false);
  }
  function openTutor() {
    if (!tutorKey) return;
    leavePageOnly();
    setTutor(tutorKey); closeFlashcards();
    if (halfTile) setDrawer(false);
  }
  function closeTutor() { setTutor(null); editor()?.focus(); }
  // Reader hides both bars and every layer without changing them, so leaving shows the same view again.
  // It holds what was open when it began: a panel, Fold or Glass opened since then needs its place, and ends it.
  const pageDoors = [tutor, payload, sideTile, cockpitVault, historyOpen, flashcardPanel, foldVisible, glassOn];
  const [pageOnlySince, setPageOnlySince] = useState<unknown[] | null>(null);
  if (pageOnlySince && pageDoors.some((door, index) => door !== pageOnlySince[index])) {
    setPageOnlySince(pageDoors.some((door, index) => door && door !== pageOnlySince[index]) ? null : pageDoors);
  }
  const pageOnly = !!pageOnlySince && !!active;
  useLayoutEffect(() => {
    if (createdFrom.current === undefined || createdFrom.current === activeId || !activeEditorReady || learningEnabled || readOnly || pageOnly) return;
    createdFrom.current = undefined;
    editors.current.get(activeId)?.focus();
  }, [activeId, activeEditorReady, learningEnabled, readOnly, pageOnly]);
  // Layers closed, or hidden by Focus mode or Reader, before the press could act: it must not act by itself later.
  if (pressWaits && (!learningEnabled || focus || pageOnly)) setOpening(null);
  // The fold unmounts only when foldShown turns false or its key (note, memory) changes, so a leave is settled in the commit
  // that recorded it, or in the next one when Learning or Focus mode hid the fold: its CLOSE_FOLD commits right after.
  const foldShown = foldVisible && !pageOnly;
  useLayoutEffect(() => {
    const left = foldLeft.current;
    if (!left || foldId === left.id && foldOff) return;
    foldLeft.current = null;
    const { id, line, focused, reveal } = left;
    if (active?.id !== id || foldId === id || cleanId === id) return;
    const handle = editors.current.get(id);
    if (reveal?.range) {
      handle?.jump(reveal.line, reveal.range);
      setFoldReturn(reveal);
      return;
    }
    const top = handle?.topOfLine(reveal ? reveal.line : line), scroller = document.querySelector<HTMLElement>(foldScroller);
    const opened = foldOpened.current;
    const held = !reveal && opened?.id === id && top != null && handle?.topOfLine(opened.line) === top ? opened.offset : 0;
    if (scroller && top !== null && top !== undefined) scroller.scrollTop = reveal ? top - (reveal.y - scroller.getBoundingClientRect().top) : top + held;
    if (reveal) {
      if (reveal.audio && scroller) {
        for (const audio of scroller.querySelectorAll<HTMLAudioElement>("audio[src]")) {
          if (audio.getAttribute("src") !== reveal.audio.src) continue;
          audio.currentTime = reveal.audio.time;
          break;
        }
      }
      const node = handle?.readingContext()?.nodes.findLast(item => item.line <= reveal.line);
      const block = node && scroller?.querySelector<HTMLElement>(`[data-cid="${CSS.escape(node.id)}"]`);
      if (block) {
        block.classList.remove("fold-reveal-flash");
        void block.offsetWidth;
        block.classList.add("fold-reveal-flash");
        block.tabIndex = -1;
        block.focus({ preventScroll: true });
        window.setTimeout(() => block.classList.remove("fold-reveal-flash"), 1200);
      }
      setFoldReturn(reveal);
      return;
    }
    if (!focused) return;
    const toggle = [...document.querySelectorAll<HTMLElement>(".fold-toggle")].find(element => element.getClientRects().length > 0);
    if (toggle) toggle.focus({ preventScroll: true }); else handle?.focus();
  }, [foldShown, readMemory, foldId, foldOff, active?.id, cleanId]);
  // The columns slide only on this switch: a window resize or a dragged column edge must follow at once.
  const [pageSliding, setPageSliding] = useState(false);
  useEffect(() => {
    if (!pageSliding) return;
    const timer = setTimeout(() => setPageSliding(false), 240);
    return () => clearTimeout(timer);
  }, [pageSliding, pageOnly]);
  const leavePageOnly = () => { if (pageOnly) setPageSliding(true); setPageOnlySince(null); };
  const sidebarVisible = sidebarOpen && !pageOnly;
  const sidebarGrip = useSidebarGrip();
  const filesVisible = sidebarVisible && (!readingVisible || showFiles);
  const layersVisible = sidebarVisible && readingVisible && !showFiles;
  // Left column, Tutor and Outline together would leave no page to read: the left column steps aside.
  const outlineOn = !!pluginPreferences.right_outline?.enabled;
  const crowded = !roomForThree && !halfTile && tutorOpen && outlineOn;
  if (crowded && sidebarVisible) {
    if (layersVisible) { setBorrowed(true); setShowFiles(true); }
    setSidebar(false);
  }
  const drawVisible = glassOn && readingVisible && !!noteKey && !foldVisible && !pageOnly;
  const studyVisible = readingVisible && !pageOnly && (foldVisible || studyBar && !glassOn);
  const toolShown = readingVisible && (glassOn || studyBar || foldVisible || exploded || flattening || tutorOpen || opening === "tutor" || !!canvasRequest?.filling || !!flashcardPanel);
  const toolOpen = toolShown || readingVisible && pressWaits;
  const [toolWasOpen, setToolWasOpen] = useState(toolOpen);
  if (toolWasOpen !== toolOpen) {
    setToolWasOpen(toolOpen);
    if (!toolOpen && borrowed && readingVisible) learningActor.send({ type: "DISABLE" });
    if (!learningEnabled) setStudyBar(false);
  }
  useEffect(() => { setSetting("omarkie-layers", borrowed ? "hidden" : "shown"); }, [borrowed]);
  // For a tool: the formatted page shows (marks have no place in the source), turns read-only and the column stays as it was.
  function borrowReading() {
    leavePageOnly();
    if (!renderedView) setReadingView(true);
    if (focus) setFocus(false);
    if (learningNow()) return;
    setBorrowed(true);
    setShowFiles(sidebar);
    learningActor.send({ type: "ENABLE" });
  }
  // Study's file loads on first use, for as long as a busy computer needs: the last workspace key pressed for it waits here until it listens.
  const studyListening = useRef(false), waitingWorkspace = useRef<string | null>(null);
  function sendWorkspace(action: string) {
    window.setTimeout(() => window.dispatchEvent(new CustomEvent("omarkie:workspace", { detail: action })));
  }
  function pressWorkspace(action: string) {
    if (!learningNow()) { if (/^workspace-[4-9]$/.test(action)) toggleReading(); else borrowReading(); }
    else if (focus) setFocus(false);
    if (!learningNow()) return;
    // A workspace stays in Learning mode, also when the Scratchpad had turned it on.
    scratchpadTurnedStudyOn.current = false;
    if (studyListening.current) sendWorkspace(action); else waitingWorkspace.current = action;
  }
  function studyListens() {
    studyListening.current = true;
    if (waitingWorkspace.current) sendWorkspace(waitingWorkspace.current);
    waitingWorkspace.current = null;
    return () => { studyListening.current = false; };
  }
  // Study closed, or hidden by Focus mode, before it could listen: its key must not act the next time Study opens.
  useEffect(() => { if (!readingVisible) waitingWorkspace.current = null; }, [readingVisible]);
  // Set after Study's own effects, which run first: the app gives X up in the same step in which Study starts to hear it.
  const noteReadable = useRef(false);
  useEffect(() => { noteReadable.current = !!activeEditorReady; }, [activeEditorReady]);
  // With the layers open, X belongs to Study: it also closes Read and yields to a selection or a dialog.
  // Until Study hears keys the app takes X, and yields to what Study would.
  const explodeKeyYields = useEffectEvent(() => pageOnly || readingVisible && (studyListening.current && noteReadable.current ||
    foldVisible || cleanVisible || !!flashcardPanel || !!document.querySelector('[role="dialog"]:not(dialog), dialog[open]')));
  // The Scratchpad belongs to the note it opened on. Its text is the app's own, so only what it saves needs Study.
  const [scratchpad, setScratchpad] = useState<{ note: string; from: Element | null } | null>(null);
  const [scratch, setScratch] = useState<ScratchSave | null>(null);
  const scratchpadTurnedStudyOn = useRef(false);
  const scratchpadOpen = !!scratchpad && scratchpad.note === noteIdentity && learningEnabled && !focus;
  function pressScratchpad() {
    if (!noteIdentity) return;
    if (scratchpadOpen) { closeScratchpad(scratchpad.from); return; }
    const wasOn = learningNow();
    if (!wasOn) borrowReading(); else if (focus) setFocus(false);
    if (!learningNow()) return;
    // The Scratchpad hands the mode back as it was.
    scratchpadTurnedStudyOn.current = !wasOn;
    setScratchpad({ note: noteIdentity, from: document.activeElement });
  }
  function closeScratchpad(focusBack: Element | null) {
    setScratchpad(null);
    setScratch(null);
    if (scratchpadTurnedStudyOn.current && learningNow()) learningActor.send({ type: "DISABLE" });
    scratchpadTurnedStudyOn.current = false;
    window.setTimeout(() => {
      if (focusBack instanceof HTMLElement && focusBack.isConnected && focusBack !== document.body) focusBack.focus({ preventScroll: true });
      // Fold opened under the box and hides the page it was called from.
      if (document.activeElement === document.body) document.querySelector<HTMLElement>(".fold-document")?.focus({ preventScroll: true });
    });
  }
  // Another note, Focus mode or Study turned off took it from the screen: it does not come back by itself.
  const scratchpadGone = !!scratchpad && !scratchpadOpen, dropScratchpad = useEffectEvent(() => closeScratchpad(null));
  useEffect(() => { if (scratchpadGone) dropScratchpad(); }, [scratchpadGone]);
  function pressLayers() {
    if (!readingSupported || editor()?.composing()) return;
    if (!layersVisible || !learningNow()) {
      if (!renderedView) setReadingView(true);
      columnBefore.current = filesVisible ? "files" : "hidden";
      setBorrowed(false);
      if (!learningNow()) { toggleReading(); if (halfTile) setDrawer(true); return; }
      if (focus) setFocus(false);
      setShowFiles(false);
      openSidebar();
      return;
    }
    if (pressWaits) setOpening(null);
    if (toolShown) { setBorrowed(true); setShowFiles(true); } else toggleReading();
    if (columnBefore.current === "hidden") { if (halfTile) setDrawer(false); setSidebar(false); }
  }
  function leaveLayersForFiles() {
    if (!readingVisible) return;
    if (pressWaits) setOpening(null);
    if (toolShown) {
      setBorrowed(true);
      setShowFiles(true);
    } else {
      setBorrowed(false);
      setShowFiles(false);
      learningOffFocus.current = document.activeElement;
      learningActor.send({ type: "DISABLE" });
    }
  }
  function pressFiles() {
    if (!filesVisible) {
      railPress.current = { view: tab, tab, hidden: true, sheets: layersVisible && toolShown };
      leaveLayersForFiles();
      openFilesRail();
      return;
    }
    const sheets = railPress.current?.sheets && readingVisible && !borrowed;
    railPress.current = null;
    if (sheets) setShowFiles(false); else toggleSidebar();
  }
  function pressDraw() {
    if (!active) { session.setMessage(t("Open a note first.")); return; }
    if (!active.path) { session.setMessage(t("Save the note first.")); return; }
    if (drawVisible) { toggleGlass(); return; }
    if (foldVisible) toggleFold();
    setStudyBar(false);
    borrowReading();
    if (!glassActor.getSnapshot().context.value) toggleGlass();
  }
  // OM-169: a board card pinned to its note, or played there, lands in Draw. With every view closed nothing else would answer it.
  const requestNote = noteKey;
  const drawForRequest = useEffectEvent(() => { if (!drawVisible && (pinWaiting(requestNote) || playWaiting(requestNote))) pressDraw(); });
  useEffect(() => {
    const frame = requestAnimationFrame(() => drawForRequest());
    window.addEventListener(glassPinEvent, drawForRequest);
    window.addEventListener(timelinePlayEvent, drawForRequest);
    return () => { cancelAnimationFrame(frame); window.removeEventListener(glassPinEvent, drawForRequest); window.removeEventListener(timelinePlayEvent, drawForRequest); };
  }, [requestNote]);
  function pressStudy() {
    if (studyVisible) {
      setStudyBar(false);
      if (foldVisible) toggleFold();
      return;
    }
    setStudyBar(true);
    borrowReading();
    if (glassActor.getSnapshot().context.value) toggleGlass();
  }
  function pressExplode() {
    const shown = readingVisible && !pageOnly;
    if (shown && exploded) { window.dispatchEvent(new CustomEvent("omarkie:explode")); return; }
    if (!shown) borrowReading();
    // Kept until the note can be read: just after a start or a note switch nothing listens for the event yet.
    setOpening("explode");
  }
  // Pressed before the last session is back: it runs on the note that comes back, or says why it cannot.
  const earlyPress = useRef<"board" | "explode" | "glass-flatten" | null>(null);
  const runEarlyPress = useEffectEvent((action: "board" | "explode" | "glass-flatten") => { if (action === "board") pressBoard(); else commands.current({ action }); });
  // One word for a note's board: it opens pulled apart to read; with no note open, the board used last opens.
  function pressBoard() {
    if (!session.ready) earlyPress.current = "board";
    else if (canvasRequest) void showCanvas(null);
    else if (active && readingSupported) pressExplode();
    else openCanvas(undefined, true);
  }
  function pressFlatten() {
    if (flattening) return;
    if (!active?.path || active.content !== active.savedContent) { session.setMessage(t("Save the note before flattening.")); return; }
    if (!readingVisible || pageOnly) borrowReading();
    setOpening("flatten");
  }
  function pressTutor() {
    if (tutorOpen && !pageOnly) { closeTutor(); return; }
    if (tutorKey) { openTutor(); return; }
    borrowReading();
    setOpening("tutor");
  }
  function pressOutline() {
    if (pageOnly) { leavePageOnly(); if (outlineOn) return; }
    setPluginPreferences(previous => ({ ...previous, right_outline: { ...previous.right_outline, enabled: !outlineOn } }));
  }
  // The views close one per Escape, the last one opened first. Draw stays: there Escape puts the tool down.
  const lastView = useRef<"study" | "tutor">("study");
  const tutorVisible = tutorOpen && !pageOnly;
  useEffect(() => { if (studyVisible) lastView.current = "study"; }, [studyVisible]);
  useEffect(() => { if (tutorVisible) lastView.current = "tutor"; }, [tutorVisible]);
  const escapeView = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || drawVisible || foldVisible || pageOnly) return;
    if (event.target instanceof Element && event.target.closest(`${typingField},[contenteditable="true"],[role="dialog"],[role="menu"]`)) return;
    // The Clean preview covers the other views. The key lands here, not on the preview, once focus has left it:
    // baking disables the button that held it, and a click on its heading drops it. A bake cannot be called off, so it stays.
    if (cleanVisible) {
      event.preventDefault();
      if (!document.querySelector('.clean-layer[aria-busy="true"]')) closeClean();
      return;
    }
    const tutorFirst = tutorVisible && (lastView.current === "tutor" || !studyVisible);
    if (!tutorFirst && !studyVisible) return;
    event.preventDefault();
    if (tutorFirst) pressTutor(); else pressStudy();
  });
  useEffect(() => {
    // Read before anyone answers the key: a menu this same Escape closes is already gone when the key gets back here.
    let covered = false;
    const look = () => { covered = !!document.querySelector('.explode-view, .layers-selection, .help-pop, [role="menu"], [role="dialog"], dialog[open]'); };
    const close = (event: KeyboardEvent) => { if (!covered) escapeView(event); };
    window.addEventListener("keydown", look, true);
    window.addEventListener("keydown", close);
    return () => { window.removeEventListener("keydown", look, true); window.removeEventListener("keydown", close); };
  }, []);
  const needsNote = active ? undefined : t("Open a note first.");
  const views: Partial<Record<ViewId, View>> = {
    files: { on: filesVisible, press: pressFiles },
    layers: readingSupported ? { on: layersVisible, press: () => commands.current({ action: "reading-layers" }), reason: needsNote } : undefined,
    study: readingSupported ? { on: studyVisible, press: pressStudy, reason: needsNote } : undefined,
    draw: glassSupported && readingSupported ? { on: drawVisible, press: pressDraw, reason: needsNote ?? (noteOnDisk ? undefined : t("Save the note first.")) } : undefined,
    board: readingSupported || host.canvas ? { on: exploded && readingVisible || !!canvasRequest, press: pressBoard,
      reason: !session.ready || active && readingSupported || session.folder && host.canvas ? undefined : host.canvas ? t("Open a folder first.") : needsNote } : undefined,
    reader: { on: pageOnly, press: () => commands.current({ action: "page-only" }), reason: needsNote },
    tutor: payloadSupported && readingSupported ? { on: tutorOpen && !pageOnly, press: pressTutor, reason: needsNote ?? (noteOnDisk ? undefined : t("Save the note first.")) } : undefined,
    outline: { on: outlineOn && !!active && !pageOnly, press: pressOutline, reason: needsNote },
  };
  function enterPageOnly() {
    if (!active) return;
    for (const panel of document.querySelectorAll<HTMLElement>(".payload-panel, .layers-right")) panel.style.setProperty("--slide", `${panel.offsetWidth}px`);
    setPageSliding(true); setPageOnlySince(pageDoors);
  }
  // After the switch: an open Fold hides the page until then, and a hidden page takes no focus.
  const focusPage = useEffectEvent(() => editor()?.focus());
  useEffect(() => { if (pageOnly) focusPage(); }, [pageOnly]);
  // One side tile beside the page: a second note, the board, the Tutor or the lecture timeline, swapped by key.
  const sideKind = sideTile ?? (tutorOpen ? "tutor" : null);
  // Every change of what the board shows writes the open one first; a board that cannot be written stays.
  async function showCanvas(next: CanvasRequest | null) {
    if (!await leaveBoards()) return false;
    setCanvasRequest(next);
    return true;
  }
  // A board lies over the page, below the top bar: what a menu or view button does to the page waits until the board is away.
  const overBoard = useSyncExternalStore(watchBoards, boardsOpen) && sideTile !== "board";
  async function leaveBoardFor(act: () => void) {
    if (!await closeBoards()) return;
    setCanvasRequest(null);
    window.setTimeout(act);
  }
  function menuCommand(action: string) {
    const answer = overBoard ? boardCommand(action) : "run";
    if (answer === "run") commands.current({ action });
    else if (answer === "leave") void leaveBoardFor(() => commands.current({ action }));
  }
  const [boardDropped, setBoardDropped] = useState(0);
  useEffect(() => { if (boardDropped) void leaveBoards().then(left => { if (left) setCanvasRequest(null); }); }, [boardDropped]);
  async function swapSideTile() {
    const usable: (SideTileKind | null)[] = [...sideTileOrder.filter(kind =>
      kind === "note" ? session.documents.length > 1 : kind === "board" ? !!host.canvas && !!session.folder : kind === "tutor" ? !!tutorKey : !!active), null];
    const next = usable[(usable.indexOf(sideKind) + 1) % usable.length];
    if (sideKind === "board" && next !== "board" && !await showCanvas(null)) return;
    if (sideKind === "tutor" && next !== "tutor") setTutor(null);
    setPayload(null);
    if (next === "tutor") { setSideTile(null); openTutor(); return; }
    setSideTile(next);
    if (next === "board" && !canvasRequest) openSideBoard();
    if (!next) editor()?.focus();
    else requestAnimationFrame(() => document.querySelector<HTMLElement>("[data-side-tile-body], .tutor-panel")?.focus({ preventScroll: true }));
  }
  if (sideTile && (sideTile === "board" && !(host.canvas && session.folder) || activePayload || tutorOpen)) {
    if (sideTile === "board") setBoardDropped(count => count + 1);
    setSideTile(null);
  }
  // The Study plan docks in the same side slot and stays open while its items move the page; whatever else opens there takes the slot.
  if (cockpitOpen && (activePayload || tutorOpen || sideTile)) setCockpitVault(null);
  // The History panel shares that slot the same way.
  if (historyOpen && (activePayload || tutorOpen || sideTile || cockpitOpen)) setHistoryOpen(false);
  async function toggleHistory() {
    if (pageOnly) { leavePageOnly(); if (historyOpen) return; }
    if (historyOpen) { setHistoryOpen(false); editor()?.focus(); return; }
    if (sideTile === "board" && !await showCanvas(null)) return;
    setSideTile(null); setPayload(null); setTutor(null); setCockpitVault(null); setPdfView(null); setMediaView(null);
    setHistoryOpen(true);
  }
  async function openCockpit() {
    if (!session.folder) return;
    if (sideTile === "board" && !await showCanvas(null)) return;
    setSideTile(null); setPayload(null); setTutor(null); setPdfView(null); setMediaView(null);
    setCockpitVault(session.folder);
  }
  // Closing the plan hands focus to its opener in the commit that removes it. A frame-delayed hand-off could land
  // after the next key reached another control and take focus back from it.
  const cockpitClosedFocus = useRef(false);
  function closeCockpit() {
    // Only a close that removes the plan asks: a request left by one that changed nothing would move focus on a
    // later, unrelated commit, such as a note switch, which reruns this effect through `editor`.
    if (cockpitOpen) cockpitClosedFocus.current = true;
    setCockpitVault(null);
  }
  useLayoutEffect(() => {
    const handOff = cockpitClosedFocus.current;
    cockpitClosedFocus.current = false;
    if (!handOff || cockpitOpen) return;
    const opener = document.querySelector<HTMLElement>("[data-testid='cockpit-button']");
    if (opener?.getClientRects().length) opener.focus({ preventScroll: true }); else editor()?.focus();
  }, [cockpitOpen, editor]);
  // The side tile's board is this note's board, or the last one used.
  function openSideBoard() { if (readNote) openCanvas(undefined, false, { note: readNote }); else openCanvas(undefined, true); }
  function openCanvas(clips?: CanvasNode[], last = false, options?: { file?: string; note?: string; focusId?: string; line?: number }) {
    if (!host.canvas || !session.folder) { session.setMessage(t("Open a notes folder to use canvas boards.")); return; }
    const trigger = document.activeElement instanceof HTMLButtonElement ? document.activeElement : undefined;
    // A note's own board waits until the page has filled it, which needs the formatted page.
    const fill = options?.note && !clips && readingSupported ? { filling: true as const, line: options.line } : {};
    void showCanvas({ last, clips, trigger, ...(options?.file ? { file: options.file } : {}), ...(options?.note ? { note: options.note } : {}), ...(options?.focusId ? { focusId: options.focusId } : {}), ...fill, at: Date.now() });
  }
  function boardFilled(at: number, note: string, focusId?: string, problem?: string, silent?: boolean) {
    // A board whose file never answered cannot open: All boards says so.
    const filled = { note: silent ? undefined : note, focusId, problem };
    setCanvasRequest(now => now?.at === at && now.filling ? { ...now, filling: undefined, ...filled } : now);
  }
  // A page that cannot fill the board in time never keeps the board away: it opens as saved.
  const fillingAt = canvasRequest?.filling ? canvasRequest.at : undefined;
  useEffect(() => {
    if (fillingAt === undefined) return;
    const timer = window.setTimeout(() => setCanvasRequest(now => now?.at === fillingAt && now.filling ? { ...now, filling: undefined, problem: t("This board opened as it was saved. The note could not be read in time to fill it.") } : now), 15_000);
    return () => window.clearTimeout(timer);
  }, [fillingAt]);
  // A weak spot opens on its note's board, at the part it came from.
  async function openWeakSpot(target: CockpitTarget) {
    const line = await openCockpitSource(target);
    if (line !== undefined) openCanvas(undefined, false, { note: target.note, line });
  }
  async function openCanvasNote(file: string, line: number, focus?: string) {
    if (!await showCanvas(null)) return;
    const item = session.files.find(entry => entry.isDirectory !== "true" && entry.relative.replaceAll("\\", "/") === file);
    const record = item && await session.openToken(item.token);
    if (!record) { session.setMessage(t("The file no longer exists.")); return; }
    closeFold();
    jumpTo(record.id, line);
    if (focus) window.setTimeout(() => window.dispatchEvent(new CustomEvent("omarkie:glass-focus", { detail: { note: file, id: focus } })), 300);
  }
  async function openSyncConflict(relative: string, copy: string) {
    setSyncOpen(false);
    await session.refresh();
    const item = session.files.find(entry => entry.isDirectory !== "true" && entry.relative.replaceAll("\\", "/") === relative);
    const record = item && await session.openToken(item.token);
    if (!record) { session.setMessage(t("The file no longer exists.")); return; }
    closeFold();
    setCompareSynced({ id: record.id, copy: copy.split("/").at(-1)! });
  }
  const [folderStudyHint, setFolderStudyHint] = useState<string | null>(null);
  const [folderOpenSeq, setFolderOpenSeq] = useState(0);
  function openFilesRail() {
    keepFiles(true);
    setShowFiles(true);
    openSidebar();
  }
  // A new folder opens a closed column on its files (and leaves Outline for Files); a Layers list stays open so its button still closes it.
  function showFolder(opened?: string | null) {
    if (opened) {
      setFolderStudyHint(opened);
      setFolderOpenSeq(seq => seq + 1);
    }
    if (!sidebarVisible) {
      if (tab === "outline") setTab("files");
      openFilesRail();
    } else if (filesVisible && tab === "outline") {
      setTab("files");
    }
  }
  async function openFolder() {
    const opened = await session.openFolder();
    if (opened) showFolder(opened);
  }
  if (payload && !activePayload) setPayload(null);
  // At 760 px or less the sidebar is an overlay drawer: it and a right panel never share the window.
  function drawerTile() { return window.matchMedia("(max-width: 760px)").matches; }
  // On a phone the file list lies over the page: what was picked shows, not the list. The desktop's narrow window keeps it.
  function showPicked() { if (!host.native && drawerTile()) { setDrawer(false); setSidebar(false); } }
  function openPayload(mode: "summary" | "question", selection?: string) {
    if (!active || !payloadAvailable) return;
    if (learningEnabled && halfTile) setDrawer(false);
    if (!(readingVisible && halfTile) && drawerTile()) setSidebar(false);
    const target = editor(), selected = selection ?? target?.selectionText(true);
    const source = selected || target?.markdown() || active.content;
    setPayload(previous => ({ id: active.id, sequence: (previous?.sequence ?? 0) + 1, mode, source, selection: !!selected }));
  }
  function appendPayload(summary: string) {
    const target = editor();
    if (!active || active.conflict || !target || readOnly || session.fileOperationBusy) throw new Error(t("当前不可编辑"));
    const source = target.markdown(), eol = active.lineEnding;
    const callout = ["> [!summary] " + t("Payload summary"), ...summary.split(/\r\n?|\n/).map(line => line ? `> ${line}` : ">")].join(eol);
    if (!target.replaceRange(source.length, source.length, (source ? eol.repeat(2) : "") + callout + eol, "", true)) throw new Error(t("当前不可编辑"));
  }
  const [learningViews, setLearningViews] = useState<Record<string, boolean>>({});
  // The Live Preview layer is remembered per note on this computer.
  const previewKey = (path: string | null) => path ? `omarkie:live-preview:${path}` : undefined;
  const storedPreview = (path: string | null) => {
    const key = previewKey(path);
    try { const value = key ? localStorage.getItem(key) : null; return value === null ? undefined : value === "1"; } catch { return undefined; }
  };
  const renderedFor = (record: DocumentRecord) => learningEnabled ? learningViews[record.id] ?? storedPreview(record.path) ?? rendered : rendered;
  const renderedView = active ? renderedFor(active) : rendered;
  // A board is filled from its own note's formatted page, which holds the ink. The note open before it keeps its view.
  const fillsHere = canvasRequest?.filling && canvasRequest.note === readNote ? canvasRequest.at : undefined;
  // Fold and Clean stand in the page's place, so both close: behind either the page never shows and the fill would never start.
  const showFilledPage = useEffectEvent(() => {
    closeFold(); viewActor.send({ type: "CLOSE_CLEAN" });
    if (!readingVisible || !renderedView || pageOnly) borrowReading();
  });
  useEffect(() => { if (fillsHere !== undefined) showFilledPage(); }, [fillsHere]);
  const suppressRemoteImages = readingVisible || cleanVisible;
  const remoteImages = preferences.remoteImages && !suppressRemoteImages;
  useInsertionEffect(() => {
    // Rich editors read the parser policy in descendant layout effects.
    setMarkdownOptions({ ...preferences, remoteImages });
  }, [preferences, remoteImages]);
  function setReadingView(value: boolean) {
    if (!active) return;
    setLearningViews(previous => ({ ...previous, [active.id]: value }));
    const key = previewKey(active.path);
    try { if (key) localStorage.setItem(key, value ? "1" : "0"); } catch { /* storage unavailable */ }
  }
  function setRenderedView(value: boolean) {
    if (learningEnabled && active) setReadingView(value); else setRendered(value);
  }
  const [mountedScope, setMountedScope] = useState<{ id: string; documents: DocumentRecord[] }>();
  const documents = session.documents;
  if (mountedScope?.id !== activeId || mountedScope?.documents !== documents) {
    setMountedScope({ id: activeId, documents });
    let removed = false;
    for (const id of mountedDocuments) if (!documents.some(record => record.id === id)) { removed = true; break; }
    if (removed || (activeId && !mountedDocuments.has(activeId))) {
      setMountedDocuments(new Set(documents.filter(record => record.id === activeId || mountedDocuments.has(record.id)).map(record => record.id)));
    }
  }
  const pluginContext = useRef({ active, editor, preferences, notify: session.setMessage, session, importCards });
  pluginContext.current = { active, editor, preferences, notify: session.setMessage, session, importCards };
  const pluginDefinitions = useMemo(() => [...bundledPlugins, ...installedPlugins].map(definition => ({ ...definition, config: { ...definition.config, ...pluginPreferences[definition.id]?.config } })), [installedPlugins, pluginPreferences]);
  const runtimeDefinitions = useMemo(() => pluginDefinitions.filter(definition => !definition.renderer), [pluginDefinitions]);
  const runtimeEnabled = runtimeDefinitions.some(definition => pluginPreferences[definition.id]?.enabled);
  const runtimeReady = painted && runtimeEnabled && runtimeLoaded;
  useEffect(() => {
    if (!painted || !runtimeEnabled) return;
    let cancelled = false;
    let loaded: PluginRuntime | null = null;
    void import("./plugins/runtime").then(({ PluginRuntime }) => {
    if (cancelled) return;
    const runtime = new PluginRuntime({
      getMarkdown: () => pluginContext.current.editor()?.markdown() ?? pluginContext.current.active?.content ?? "", getPath: () => pluginContext.current.active?.path || null,
      getSelection: () => pluginContext.current.editor()?.selectionText() || "",
      getDocumentId: () => pluginContext.current.active?.id || "",
      getNumbered: () => pluginContext.current.editor()?.numbered() || [],
      composing: () => !!pluginContext.current.editor()?.composing(),
      editable: () => !!pluginContext.current.active && !!pluginContext.current.editor()?.richMode(),
      getHeadings: () => { const current = pluginContext.current.editor(), text = current?.markdown() || ""; return current?.headings(text) || extractHeadings(text); },
      jump: line => pluginContext.current.editor()?.jump(line),
      imageOffset: image => pluginContext.current.editor()?.imageOffset(image),
      selectionRange: () => pluginContext.current.editor()?.selectionRange(),
      replaceRange: (from, to, text, expected) => pluginContext.current.editor()?.replaceRange(from, to, text, expected) ?? false,
      getWidth: () => pluginContext.current.preferences.editorColumns,
      setWidth: editorColumns => setPreferences(previous => ({ ...previous, editorColumns: Math.max(40, Math.min(160, Math.round(editorColumns))) })),
      insert: text => pluginContext.current.editor()?.insert(text), replace: text => pluginContext.current.editor()?.transform(() => text),
      setReadOnly, notify: text => pluginContext.current.notify(text), changed: (id, state) => setPluginStates(previous => ({ ...previous, [id]: state })),
      reservedHotkeys: [...commandsByAction.values()].map(command => commandKey(command) || "").filter(Boolean),
      saveConfig: (id, config) => setPluginPreferences(previous => ({ ...previous, [id]: { ...previous[id], config: { ...previous[id]?.config, ...config } } })),
      // Obsidian ports read through this; capabilities.ts decides which port may call what.
      ports: {
        snapshot: async () => {
          const { session } = pluginContext.current;
          if (!session.folder) throw new Error(t("Open a folder first. Queries read only notes in the open folder."));
          const value = await host.vaultSnapshot();
          return {
            truncated: value.truncated, assets: value.assets.map(asset => ({ relative: asset.relative.replaceAll("\\", "/") })),
            notes: value.notes.map(note => {
              const path = note.path || session.files.find(file => file.token === note.token)?.path;
              const draft = session.documents.find(record => record.path && record.path === path);
              return { relative: note.relative.replaceAll("\\", "/"), content: draft ? draft.content : note.content };
            }),
          };
        },
        activeNote: () => {
          const { active, editor, session } = pluginContext.current;
          return { relative: vaultRelative(session.folder, active?.path) ?? null, content: editor()?.markdown() ?? active?.content ?? "" };
        },
        open: async (relative, line) => {
          const { session } = pluginContext.current;
          const file = session.files.find(item => item.isDirectory !== "true" && item.relative.replaceAll("\\", "/") === relative);
          const record = file && await session.openToken(file.token);
          if (record && line) jumpTo(record.id, line);
          return !!record;
        },
        draftCards: (drafts, found) => pluginContext.current.importCards(drafts, found),
      },
    });
    loaded = runtime; pluginRuntime.current = runtime; setRuntimeLoaded(true);
    }).catch(error => { if (!cancelled) notify(error.message); });
    return () => { cancelled = true; pluginRuntime.current = null; setRuntimeLoaded(false); void loaded?.destroy(); };
  }, [painted, runtimeEnabled, notify]);
  const pluginsOpen = dialog === "plugins";
  useEffect(() => {
    if (!painted) return;
    void host.plugins().then(items => setInstalledPlugins(items.map(item => ({ ...item, description: t("本地插件，通过兼容接口运行。"), config: {} })))).catch(error => notify(error.message));
  }, [painted, pluginsOpen, notify]);
  useLayoutEffect(() => {
    if (window.desktop?.savePluginPreferences) {
      if (pluginPreferences !== initialPluginPreferences.current || localStorage.getItem(pluginPreferenceKey) !== null)
        window.desktop.savePluginPreferences(JSON.stringify(pluginPreferences));
    } else localStorage.setItem(pluginPreferenceKey, JSON.stringify(pluginPreferences));
  }, [pluginPreferences]);

  useEffect(() => {
    if (!session.ready || !activeId) return;
    for (const definition of runtimeDefinitions) if (!pluginPreferences[definition.id]?.enabled) void pluginRuntime.current?.setEnabled(definition, false);
    if (!activeEditorReady || paintedDocument !== activeId || !runtimeEnabled) return;
    return afterDocumentPaint(() => {
      for (const definition of runtimeDefinitions) if (pluginPreferences[definition.id]?.enabled) void pluginRuntime.current?.setEnabled(definition, true);
    });
  }, [runtimeDefinitions, pluginPreferences, session.ready, activeId, activeEditorReady, paintedDocument, runtimeReady, runtimeEnabled]);
  useEffect(() => { if (preferences.spellcheck) void host.spellcheckLanguages(preferences.spellcheckLanguages).catch(() => {}); }, [preferences.spellcheck, preferences.spellcheckLanguages]);
  useEffect(() => { void host.setRemoteImages(remoteImages, preferences.remoteImages === true).catch(() => {}); }, [remoteImages, preferences.remoteImages]);
  useEffect(() => {
    if (!activeEditorReady || paintedDocument !== active?.id || !pluginRuntime.current) return;
    return afterDocumentPaint(() => pluginRuntime.current?.documentChanged());
  }, [active?.id, active?.path, active?.content, activeEditorReady, paintedDocument, runtimeReady]);
  useEffect(() => { pluginRuntime.current?.event("beforeToggleSourceMode", !renderedView); }, [renderedView]);
  useEffect(() => { pluginRuntime.current?.event("afterToggleSidebar", filesVisible); }, [filesVisible]);
  async function installPlugin(folder = false) { const installed = await host.installPlugin(folder); if (installed) setInstalledPlugins(previous => [...previous.filter(item => item.id !== installed.id), { ...installed, description: t("本地插件，通过兼容接口运行。"), config: {} }]); }
  async function removePlugin(id: string) {
    const definition = pluginDefinitions.find(item => item.id === id); if (!definition || definition.builtin) return;
    await pluginRuntime.current?.setEnabled(definition, false); await host.removePlugin(id);
    setInstalledPlugins(previous => previous.filter(item => item.id !== id));
    setPluginPreferences(previous => { const next = { ...previous }; delete next[id]; return next; });
  }
  const settledContent = useSettled(active?.content || "", active?.id);
  const headings = useMemo(
    () => filesVisible && tab === "outline" ? editors.current.get(activeId)?.headings(settledContent) || extractHeadings(settledContent) : [],
    [settledContent, filesVisible, tab, activeId],
  );
  const characters = useMemo(
    () => countCharacters(settledContent, active?.id),
    [settledContent, active?.id],
  );
  const wholeStatistics = useMemo(() => countUnit === "words" || dialog === "statistics" ? documentStatistics(settledContent, undefined, preferences.readingSpeed) : null, [settledContent, preferences, countUnit, dialog]);
  const statistics = useMemo(() => dialog === "statistics" && selection ? documentStatistics(selection, selection, preferences.readingSpeed) : wholeStatistics, [dialog, selection, preferences.readingSpeed, wholeStatistics]);
  const selectionCharacters = useMemo(() => Array.from(selection.replace(/\s/g, "")).length, [selection]);
  useEffect(() => { setSetting("omarkie-count-unit", countUnit); }, [countUnit]);
  useLayoutEffect(() => {
    if (window.desktop?.savePreferences) {
      if (preferences !== initialPreferences.current || retiredPreferences.current || localStorage.getItem("omarkie-preferences") !== null)
        window.desktop.savePreferences(JSON.stringify(preferences));
    } else localStorage.setItem("omarkie-preferences", JSON.stringify(preferences));
  }, [preferences]);
  useEffect(() => {
    document.documentElement.style.setProperty("--editor-font-size", `${preferences.fontSize}px`);
    document.documentElement.style.setProperty("--editor-line-height", String(preferences.lineHeight));
    document.documentElement.style.setProperty("--editor-columns", `${preferences.editorColumns}ch`);
    document.documentElement.style.setProperty("--toolbar-opacity", `${100 - preferences.toolbarTransparency}%`);
    document.documentElement.style.setProperty("--standalone-image-scale", String(preferences.standaloneImageScale));
    pluginRuntime.current?.event("displayChanged");
  }, [preferences]);
  const checked = useMemo(() => ({ autosave: session.autosave, source: !renderedView, focus, typewriter, sidebar: sidebarVisible, outline: filesVisible && tab === "outline", files: filesVisible && tab === "files", "file-tree": filesVisible && tab === "tree", "reading-layers": layersVisible, "study-bar": studyVisible, "right-outline": outlineOn, "page-only": pageOnly, fold: foldVisible, glass: drawVisible, "shared-glass": sharedOn,
    spellcheck: preferences.spellcheck, "history-panel": historyOpen }),
    [session.autosave, renderedView, focus, typewriter, sidebarVisible, filesVisible, tab, layersVisible, studyVisible, outlineOn, pageOnly, foldVisible, drawVisible, sharedOn, preferences.spellcheck, historyOpen]);
  const menuContext = editor()?.context() || "";
  const noDocument = !active;
  useEffect(() => { if (window.desktop?.viewState) void window.desktop.viewState(focus, typewriter, sidebarVisible, checked, noDocument, menuContext).catch(() => {}); }, [focus, typewriter, sidebarVisible, checked, noDocument, menuContext]);
  function refreshThemes() { return host.themes().then(items => { setThemes(items); return items; }); }
  useEffect(() => { if (painted) void refreshThemes().catch(error => notify(error.message)); }, [painted, notify]);
  const [omarchy, setOmarchy] = useState<OmarchyPalette | null>(null), themeUnset = useRef(!getSetting("omarkie-theme-chosen"));
  // omarkie-theme also stores the automatic default; only a theme the user picked is kept over Omarchy.
  function chooseTheme(next: string | ((value: string) => string)) { setSetting("omarkie-theme-chosen", "true"); themeUnset.current = false; setTheme(next); }
  function toggleTheme() {
    let last: { from: string; to: string } | undefined;
    try { last = JSON.parse(getSetting("omarkie-theme-toggled") ?? "null") ?? undefined; } catch { /* no earlier toggle to return to */ }
    chooseTheme(value => {
      const next = toggledTheme(value, omarchy?.mode !== "light", last);
      setSetting("omarkie-theme-toggled", JSON.stringify({ from: value, to: next }));
      return next;
    });
  }
  function refreshOmarchy() {
    return host.omarchyTheme().catch(() => null).then(palette => {
      setOmarchy(palette);
      if (palette && themeUnset.current) { themeUnset.current = false; setTheme("omarchy"); }
    });
  }
  useEffect(() => { if (painted) void refreshOmarchy(); }, [painted]);
  // Only the selected custom theme feeds applyTheme; a refreshed list with the same CSS must not restyle (full relayout).
  const customThemeCss = themes.find(item => theme === "custom:" + item.id)?.css;
  const installCurrentTheme = useEffectEvent(() => applyTheme(theme, themes, omarchy));
  useLayoutEffect(() => { const remove = installCurrentTheme(); void refreshDiagrams().catch(() => {}); return remove; }, [theme, customThemeCss, omarchy]);
  const installCurrentFonts = useEffectEvent(() => applyFonts(preferences, omarchy?.font ?? null));
  useLayoutEffect(() => installCurrentFonts(), [preferences.documentFont, preferences.headingFont, preferences.codeFont, preferences.interfaceFont, omarchy?.font]);
  // Turning Learning mode off hands stranded focus to the editor in the same commit. A frame-delayed
  // hand-off could land after the next key reached the toggle and send it into the editor instead.
  const learningOffFocus = useRef<Element | null | undefined>(undefined);
  useLayoutEffect(() => {
    const previousFocus = learningOffFocus.current;
    if (previousFocus === undefined || learningEnabled) return;
    learningOffFocus.current = undefined;
    if (document.activeElement === previousFocus || document.activeElement === document.body) editor()?.focus();
  }, [learningEnabled, editor]);
  // An edit command that turned Learning mode off runs once the editor is writable again.
  const learningEdit = learning.context.pendingEdit;
  useEffect(() => {
    if (!learningEdit || learningEnabled) return;
    learningActor.send({ type: "EDIT_RAN" });
    commands.current(learningEdit);
  }, [learningEdit, learningEnabled, learningActor]);
  async function refreshBackground() {
    const request = ++backgroundRequest.current, asset = await host.background();
    if (request === backgroundRequest.current) setBackground(asset);
  }
  useEffect(() => { void refreshBackground().catch(error => notify(t(error.message))); }, [notify]);
  async function chooseBackground() {
    const asset = await host.chooseBackground(); if (!asset) return;
    ++backgroundRequest.current; setBackground(asset); localStorage.setItem(backgroundRevisionKey,crypto.randomUUID());
  }
  async function clearBackground() {
    await host.clearBackground(); ++backgroundRequest.current; setBackground(null); localStorage.setItem(backgroundRevisionKey,crypto.randomUUID());
  }
  // The app's own refusals arrive translated; system and tool errors carry a code or a command line and are not for reading.
  function fileError(error: unknown, plain: string) {
    const { code, message } = error as Error & { code?: unknown };
    return code || /^Command failed/.test(message) ? plain : message;
  }
  async function installTheme() { const selected = await host.installTheme(); if (selected) { await refreshThemes(); chooseTheme("custom:" + selected); } }
  async function removeTheme(id: string) {
    await host.removeTheme(id);
    await refreshThemes();
    if (theme === "custom:" + id) chooseTheme("light");
    // The light/dark toggle must not return to a theme that is gone.
    if (getSetting("omarkie-theme-toggled")?.includes(JSON.stringify("custom:" + id))) setSetting("omarkie-theme-toggled", "null");
  }
  async function importDocument() {
    try { const imported = await host.importDocument(); if (!imported) return; const content = imported.markdown ?? (await import("./editor/clipboard")).htmlToMarkdown(imported.html || ""), record = { id: crypto.randomUUID(), path: null, name: imported.name, content, savedContent: "", diskHash: null, lineEnding: "\n" }; await host.registerDraft(record); await session.add(record); }
    catch (e) { session.setMessage(fileError(e, t("This file could not be read."))); }
  }
  const flashcardsVisible = !!flashcardPanel && flashcardPanel.id === active?.id
    && flashcardPanel.path === active.path && flashcardPanel.folder === noteVault;
  const closeFlashcards = () => setFlashcardPanel(null);
  function openFlashcards(target?: FlashcardPanel["target"], answer?: FlashcardPanel["answer"], highlights?: FlashcardPanel["highlights"]) {
    if (window.desktop?.readingStore && active?.path && noteVault) {
      setTutor(null);
      if (halfTile) setDrawer(false);
      setFlashcardPanel({ id: active.id, path: active.path, folder: noteVault, target, answer, highlights });
    }
  }
  // One Study flow door (Make → Quiz → Grade → Review): Learning mode hosts the panel, so it turns on.
  function openStudy(start?: FlashcardPanel["start"], generate?: boolean) {
    if (!readingSupported) { session.setMessage(t("Study cards need the desktop app.")); return; }
    if (!active?.path || !noteVault) { session.setMessage(t("Save the note first.")); return; }
    if (editor()?.composing()) return;
    borrowReading();
    setTutor(null);
    if (halfTile) setDrawer(false);
    setFlashcardPanel({ id: active.id, path: active.path, folder: noteVault, start, generate });
  }
  const studyOpen = useEffectEvent((event: Event) => {
    const detail = (event as CustomEvent<{ start?: FlashcardPanel["start"]; generate?: boolean }>).detail;
    openStudy(detail?.start, detail?.generate);
  });
  useEffect(() => {
    const listen = (event: Event) => studyOpen(event);
    window.addEventListener("omarkie:study-open", listen);
    return () => window.removeEventListener("omarkie:study-open", listen);
  }, []);
  // The cockpit's counts open where each is made; a place already open stays open.
  // A count opens another tool, which takes the plan's place; places in the note open beside it (openCockpitSource).
  function cockpitGo(place: StudyPlace) {
    setCockpitVault(null);
    if (place === "study-make") openStudy();
    else if (place === "study-quiz") openStudy("auto");
    else if (place === "study-review") openStudy("review");
    else if (place === "learning") { if (!layersVisible) pressLayers(); }
    else if (place === "fold") { if (!foldVisible) toggleFold(); }
    else if (place === "glass") { if (!drawVisible) pressDraw(); }
    else if (place === "board") { if (readNote) openCanvas(undefined, false, { note: readNote }); else openCanvas(); }
  }
  // Spaced Repetition port drafts open in Study cards for review; Learning mode hosts that panel, so it turns on.
  function importCards(drafts: NonNullable<FlashcardPanel["imported"]>["drafts"], found: number) {
    if (!readingSupported) throw new Error(t("Study cards need the desktop app."));
    if (!active?.path || !noteVault) throw new Error(t("Save the note first."));
    if (editor()?.composing()) return;
    borrowReading();
    setTutor(null);
    if (halfTile) setDrawer(false);
    setFlashcardPanel({ id: active.id, path: active.path, folder: noteVault, imported: { drafts, found } });
  }
  // `edit`: the command that turned the mode off; it runs once the editor is writable.
  function toggleReading(edit?: Command) {
    if (!readingSupported || editor()?.composing()) return;
    const wasOn = learningNow();
    leavePageOnly();
    learningActor.send(edit && wasOn ? { type: "EDIT", command: edit } : { type: "TOGGLE" });
    setShowFiles(false);
    setDrawer(false);
    if (wasOn) {
      if (!showFiles) setSidebar(filesKept() && !drawerTile());
      closeFlashcards();
      setTutor(null);
      learningOffFocus.current = document.activeElement;
    } else {
      learningOffFocus.current = undefined;
      setFocus(false);
    }
  }
  // Tiling window managers map the window small, then grow it: a sidebar left open comes back once it fits, unless the user chose.
  // The grow can land between the first render, which read the narrow width, and this effect, so its change event
  // goes unheard; a sidebar that started narrow is checked again once the listener is on.
  const sidebarChosen = useRef(false), startedNarrow = useRef(!sidebar);
  useEffect(() => {
    const narrow = window.matchMedia("(max-width: 760px)");
    const grown = () => { if (narrow.matches || sidebarChosen.current || !filesKept()) return; sidebarChosen.current = true; setSidebar(true); };
    narrow.addEventListener("change", grown);
    if (startedNarrow.current) grown();
    return () => narrow.removeEventListener("change", grown);
  }, []);
  function openSidebar() {
    leavePageOnly();
    if (crowded) setTutor(null);
    const willRead = learningNow() && !!active && !focus && painted;
    if (willRead && halfTile) {
      setTutor(null); setPayload(null); closeFlashcards(); setDrawer(true);
    } else { if (drawerTile()) setPayload(null); setSidebar(true); }
  }
  // The page starts alone: the files column opens on request and the next start remembers it. The layers list never counts as that request.
  function keepFiles(shown: boolean) {
    const willRead = learningNow() && !!active && !focus && painted;
    if (!drawerTile() && !(willRead && halfTile)) setSetting(filesColumnKey, shown ? "shown" : "hidden");
  }
  function toggleSidebar() {
    sidebarChosen.current = true;
    if (!readingVisible || showFiles) keepFiles(pageOnly || !sidebar);
    if (pageOnly) { leavePageOnly(); if (!sidebarOpen) openSidebar(); return; }
    if (readingVisible && halfTile) {
      if (sidebarVisible) setDrawer(false);
      else openSidebar();
    } else { if (!sidebar) { if (crowded) setTutor(null); if (drawerTile()) setPayload(null); } setSidebar(value => !value); }
  }
  // The dialog hands focus back to its opener; the editor takes it only when that opener is gone (a menu item).
  function closeDialog() { setDialog(null); setTimeout(() => { if (!document.activeElement || document.activeElement === document.body) editor()?.focus(); }); }
  function closeAbout() { setAbout(false); if (aboutOpener.current?.isConnected) aboutOpener.current.focus(); }
  function changePreferences(next: typeof preferences) {
    if (next.foldDefaultStop !== preferences.foldDefaultStop) setNextFoldDefault(next.foldDefaultStop);
    const ladderKey = (value: typeof preferences) => foldAutoRouteKey(foldRoute({ slot: "ladder", preferences: value }));
    setPreferences(ladderKey(next) === ladderKey(preferences) ? next : { ...next, foldAutoRefold: {} });
  }
  async function exportDocument(kind: string, options?: ConversionOptions, glassScope?: "page" | "flat" | "handout", image?: ImageChoice) {
    if (exportingRef.current || !active || !printDocument.current) return;
    if (editor()?.composing()) { session.setMessage(t("请先完成当前输入法组合输入，再导出。")); return; }
    exportingRef.current = true; setExporting(true); document.body.classList.add("printing");
    if (glassScope === "handout") document.body.classList.add("printing-handout");
    // HTML and a picture in the active theme keep that theme's page; every other export lands on white paper.
    const light = builtInThemes.find(theme => theme.id === "light"), onPaper = (kind === "png" ? !!image?.light : kind !== "html") && darkThemeActive();
    try {
      await host.persist({ documents: session.documents, activeId: session.activeId });
      await loadHighlighting();
      let text = image?.selection && imageRange.current ? selectedLines(active.content, imageRange.current) : active.content;
      // Pandoc reads Markdown and knows no embeds, and it takes pictures and diagrams from the page: both come from one text.
      if (options || !["png", "pdf", "html"].includes(kind)) {
        const expanded = await embeddedMarkdown({ relative: vaultRelative(session.folder, active.path) ?? "", content: active.content }, active.name);
        if (expanded.unresolved.length) throw unresolvedEmbeds(expanded.unresolved);
        text = expanded.markdown;
      }
      const renderedPrint = new DOMParser().parseFromString(renderMarkdown(text, active.id, { smartPunctuation: preferences.smartPunctuation }), "text/html");
      printDocument.current.replaceChildren(...renderedPrint.body.childNodes);
      await fontFacesReady();
      await renderEmbeds(printDocument.current, active.id); freezeEmbeds(printDocument.current, active.id);
      await Promise.all([renderDiagrams(printDocument.current, onPaper), renderMath(printDocument.current), document.fonts.ready]);
      const glassNote = noteKey;
      if (glassScope && glassNote && host.glass) {
        const glass = await host.glass<{ magnets?: { id: string; fields: Record<string, unknown>; kind?: string | null; deleted?: boolean }[] }>({ action: "list", note: glassNote, ...(noteVault ? { vault: noteVault } : {}) });
        const magnets = (Array.isArray(glass?.magnets) ? glass.magnets : []).filter((magnet: { deleted?: boolean }) => !magnet.deleted);
        if (magnets.length) await paintGlassPrint(printDocument.current, { note: glassNote, vault: noteVault, title: active.name, magnets, scope: glassScope });
      }
      // Image export never fetches: remote pictures become their alt text.
      if (kind === "png") for (const remote of printDocument.current.querySelectorAll<HTMLImageElement>('img[src^="http:" i],img[src^="https:" i]')) remote.replaceWith(remote.alt);
      if (kind === "pdf" && !options) await settleImages(printDocument.current);
      const result = kind === "png" ? await (host.exportImage ? host.exportImage(active.name, imagePage(await portableHtml(printDocument.current, active.name, image?.light ? light : undefined)), { scale: image?.scale ?? 1 }) : Promise.reject(new Error(t("Image export needs the desktop app.")))) : options ? await host.exportConverted(active.id, kind, await conversionMarkdown(text, printDocument.current), await portableHtml(printDocument.current, active.name, onPaper ? light : undefined), options) : kind === "pdf" ? await host.exportPdf(exportHtml(printDocument.current, onPaper ? light : undefined), { paper: preferences.pdfPaper, margin: preferences.pdfMargin, header: preferences.pdfHeader, footer: preferences.pdfFooter, title: active.name }) : kind === "html" ? await host.exportHtml(active.name, await portableHtml(printDocument.current, active.name)) : await host.exportConverted(active.id, kind, await conversionMarkdown(text, printDocument.current, undefined, kind === "latex" || kind === "mediawiki" ? kind : undefined), await portableHtml(printDocument.current, active.name, onPaper ? light : undefined));
      if (result) session.setMessage(t("{{format}} 已导出。", { format: kind.toUpperCase() }));
    } catch (error) { session.setMessage(fileError(error, t("This file could not be written."))); }
    finally { document.body.classList.remove("printing", "printing-handout"); exportingRef.current = false; setExporting(false); }
  }
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    setSetting("omarkie-theme", theme);
  }, [theme]);
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === pluginPreferenceKey && !window.desktop?.savePluginPreferences) {
        const loaded = loadPluginPreferences();
        setPluginPreferences(loaded);
        learningActor.send({ type: "SYNC", enabled: !!loaded[learningPluginId]?.enabled });
      }
      if (event.key === "omarkie-theme") setTheme(event.newValue || "light");
      if (event.key === "omarkie-preferences" && !window.desktop?.savePreferences) setPreferences(loadPreferences());
      if (event.key === backgroundRevisionKey) void refreshBackground().catch(error => notify(error.message));
    };
    window.addEventListener("storage", sync); return () => window.removeEventListener("storage", sync);
  }, [notify, learningActor]);
  const activeName = active?.name;
  useEffect(() => {
    document.title = activeName === undefined ? "Omarkie" : `${activeName} — Omarkie`;
  }, [activeName]);
  useEffect(() => {
    if (document.activeElement?.closest('.menu-bar, .more-menu, [role="dialog"]') || document.querySelector('.menu-bar-panel, .more-menu, [role="dialog"]')) return;
    editor()?.focus();
  }, [editor]);
  commands.current = ({ action, document: opened, anchor, line, message, note: boardNote, magnet: boardMagnet, stop, run }) => {
    if (["new", "newWindow", "newTab", "open"].includes(action) && window.desktop?.windowAction) { void host.windowAction(action).catch((error: Error) => session.setMessage(error.message)); return; }
    // Fold view writes nothing but study marks: each Undo there takes back one more study change, newest first.
    if (action === "undo" && foldVisible) { const feed = foldMarks.get(); if (feed.undos) void feed.undo(); return; }
    const context = commandsByAction.get(action)?.context;
    if (readOnly && ((context && context !== "document") || ["delete-word", "edit-text", "undo", "redo", "paste-plain", "image", "table", "link", "reference-link", "footnote", "copy-all-images", "move-all-images", "upload-all-images"].includes(action))) { session.setMessage(t("只读模式已开启，请先在插件管理中关闭或切换只读效果。")); return; }
    // Learning mode reads the note: an edit command turns it off and then runs, instead of doing nothing.
    if (learningNow() && active && !editor()?.composing() && (((context === "rich" || context === "table") && (!selectionActions.has(action) || action === "delete-word")) || ["cut", "paste", "edit-text", "paste-plain", "image", "table", "link", "reference-link", "footnote"].includes(action))) {
      toggleReading({ action, run });
      session.setMessage(t("Layers are closed so you can edit. Open them again to study."));
      return;
    }
    if (!session.ready && (action === "explode" || action === "glass-flatten")) { earlyPress.current = action; return; }
    if (context && !active) { session.setMessage(t("Open a note first.")); return; }
    if (["rich", "table"].includes(context || "") && !editor()?.richMode()) { session.setMessage(t("This command works on the formatted page. Leave source mode to use it.")); return; }
    if (action === "notice") { if (message) session.setMessage(message); }
    else if (action === "omarchy-theme") void refreshOmarchy();
    else if (action === "open-note") { if (boardNote) setNoteLink({ note: boardNote, line: line || 1, stop: stop === "estudio" ? stop : STOPS.find(item => item === stop) }); }
    else if (action === "opened") {
      if (opened) void session.add(opened).then(record => { if (record && (anchor || line)) { const block = anchor && blockFragment(anchor) ? blockLine(record.content, anchor, record.name) : 0; const heading = anchor ? extractHeadings(record.content).find(heading => heading.id === anchor || heading.text === anchor || heading.id === headingSlug(anchor)) : undefined; jumpTo(record.id, line || block || heading?.line || 1); } });
    } else if (["new", "newWindow", "newTab"].includes(action)) createNote();
    else if (action === "open") void session.open();
    else if (action === "folder") void openFolder();
    else if (action === "showcase") void session.openShowcase();
    else if (action === "save") void session.save();
    else if (["document-tools", "properties", "backlinks", "graph"].includes(action) && active) setTools({ tab: action === "document-tools" ? "okf" : action as ToolTab, id: active.id });
    else if (action === "clean-converted" && active) toggleClean();
    else if (action === "collect-reading" && active) {
      const current = editor();
      if (current?.composing()) { session.setMessage(t("Finish composing text before collecting highlights and callouts.")); return; }
      const markdown = current?.markdown() ?? active.content;
      void import("../shared/reading-collector.ts").then(({ collectReadingItems, readingSummary }) => {
        const items = collectReadingItems(markdown);
        if (!items.length) { session.setMessage(t("No highlights or callouts in this note.")); return; }
        const title = t("Reading summary");
        return session.create({ name: `${title}.md`, body: readingSummary(items, title, t("Source: {{name}}", { name: active.name })) });
      }).catch(error => session.setMessage(error.message));
    }
    else if (action === "encoding") setDialog("encoding");
    else if (action === "saveAs") void session.save(true);
    else if (action === "close") void session.close();
    else if (action === "reopen") {
      if (window.desktop?.windowAction) void host.windowAction("reopen")
        .then((handled: unknown) => { if (!handled) return session.reopen(); })
        .catch((error: Error) => session.setMessage(error.message));
      else void session.reopen();
    }
    else if (action === "quit") void session.quit();
    else if (action === "close-window") void session.closeWindow();
    else if (["text-larger", "text-smaller", "text-reset"].includes(action)) setPreferences(previous => ({ ...previous, fontSize: action === "text-reset" ? 16 : Math.max(12, Math.min(28, previous.fontSize + (action === "text-larger" ? 1 : -1))) }));
    else if (action === "source") setRenderedView(!renderedView);
    else if (action === "spellcheck") setPreferences(previous => ({ ...previous, spellcheck: !previous.spellcheck }));
    else if (action === "grammar-check") editor()?.checkGrammar();
    else if (action === "reading-layers") pressLayers();
    else if (action === "study-bar") pressStudy();
    else if (action === "explode") pressExplode();
    else if (action === "right-outline") pressOutline();
    else if (action === "tutor") pressTutor();
    else if (action === "glass-flatten") pressFlatten();
    else if (action === "fold") { leavePageOnly(); if (!pageOnly || !foldVisible) toggleFold(); }
    else if (action === "glass") pressDraw();
    // Reader needs nothing from Study, so it never waits for it to load.
    else if (action === "workspace-1" && (!learningNow() || !studyListening.current)) { waitingWorkspace.current = null; commands.current({ action: "page-only" }); }
    else if (action === "scratchpad") pressScratchpad();
    else if (action.startsWith("workspace-") && active) pressWorkspace(action);
    else if (action === "layer-next" || action === "layer-previous") { if (!stepLayer(action, readingVisible)) session.setMessage(t("Glass is off. Press G to show glass, then its layers.")); }
    else if (action === "pane-next" || action === "pane-previous") stepPane(action === "pane-next" ? 1 : -1);
    else if (action === "side-tile") swapSideTile();
    else if (action === "history-panel") toggleHistory();
    else if (action === "side-tile-wider" || action === "side-tile-narrower") sizeSideTile(action === "side-tile-wider" ? 1 : -1);
    else if (action === "tab-next" || action === "tab-previous") { const id = stepTab(session.documents, session.activeId, action === "tab-next" ? 1 : -1); if (id) session.setActiveId(id); }
    else if (action === "shared-glass") toggleSharedGlass();
    else if (action === "glass-export" && active) setDialog("glass-export");
    else if (action === "image-export" && active) { const range = editor()?.selectionRange(); imageRange.current = range && range.to > range.from ? range : null; setDialog("image-export"); }
    else if (action === "canvas-boards") openCanvas();
    else if (action === "note-board") { if (readNote) openCanvas(undefined, false, { note: readNote }); else openCanvas(); }
    else if (action === "open-board") {
      if (!boardNote || !boardMagnet) return;
      void (async () => {
        const current = vaultRelative(session.folder, active?.path);
        if (current !== boardNote) {
          const file = session.files.find(item => item.isDirectory !== "true" && item.relative.replaceAll("\\", "/") === boardNote);
          if (!file) { session.setMessage(t("Board note is not in this folder.")); return; }
          const record = await session.openToken(file.token);
          if (!record) return;
        }
        setBoardRequest({ note: boardNote, magnet: boardMagnet, at: Date.now() });
      })().catch((error: Error) => session.setMessage(error.message));
    }
    else if (action === "sidebar") toggleSidebar();
    else if (action === "outline" || action === "files" || action === "file-tree") {
      // A second press undoes the first: back to what the column showed, or away with it.
      const view = action === "file-tree" ? "tree" : action;
      if (filesVisible && tab === view) {
        const last = railPress.current?.view === view ? railPress.current : null;
        railPress.current = null;
        if (last?.sheets) setShowFiles(false);
        else if (last && !last.hidden) setTab(last.tab);
        else toggleSidebar();
      } else {
        railPress.current = { view, tab, hidden: !filesVisible, sheets: sidebarVisible && !filesVisible && toolShown };
        leaveLayersForFiles();
        openFilesRail();
        setTab(view);
      }
    } else if (action === "theme")
      toggleTheme();
    else if (action === "focus") setFocus((value) => !value);
    else if (action === "page-only") { if (pageOnly) leavePageOnly(); else enterPageOnly(); }
    else if (action === "page-only-leave") leavePageOnly();
    else if (action === "typewriter") setTypewriter(value => !value);
    else if (action === "tts-paragraph" || action === "tts-cursor" || action === "tts-stop") {
      if (!window.desktop?.readAloud) return;
      try {
        if (action === "tts-stop") void speech.stop().catch(error => session.setMessage(error.message));
        else speech.play(editor()?.readingText(action === "tts-cursor") ?? "", error => {
          if (error !== undefined) session.setMessage((error as Error).message);
        });
      } catch (error) { session.setMessage((error as Error).message); }
    }
    else if (action === "new-file" || action === "new-folder" || action === "new-base") setFileOperation({ action, path: session.folder || undefined, name: action === "new-file" ? t("未命名.md") : action === "new-base" ? t("Table") : t("新文件夹") });
    else if (action === "undo-file") void session.fileOperation({ action: "undo" }).catch(e => session.setMessage(e.message));
    else if (["preferences", "plugins", "quick-open", "statistics", "recent", "global-search", "user-guide", "keyboard-modifiers", "table", "link", "reference-link", "footnote"].includes(action)) {
      setSelectedText(editor()?.selectionText() || ""); setDialog(action as typeof dialog);
    }
    else if (action === "edit-text") run?.();
    else if (action === "find") editor()?.find();
    else if (action === "find-next") editor()?.findNext();
    else if (action === "find-previous") editor()?.findNext(true);
    else if (action === "undo") editor()?.undo();
    else if (action === "redo") editor()?.redo();
    else if (["cut", "copy", "paste", "select-all"].includes(action)) {
      editor()?.focus();
      void window.desktop?.editRole(action === "select-all" ? "selectAll" : action);
    }
    else if (action === "bold") editor()?.wrap("**", "**");
    else if (action === "italic") editor()?.wrap("*", "*");
    else if (action === "underline") editor()?.wrap("<u>", "</u>");
    else if (action === "comment") editor()?.wrap("<!-- ", " -->");
    else if (action === "strike") editor()?.wrap("~~", "~~");
    else if (action === "inline-code") editor()?.wrap("`", "`");
    else if (action === "highlight") editor()?.wrap("==", "==");
    else if (action === "superscript") editor()?.wrap("^", "^");
    else if (action === "subscript") editor()?.wrap("~", "~");
    else if (action === "clear-format") editor()?.clearFormat();
    else if (action === "code") editor()?.codeBlock();
    else if (action === "autosave") session.setAutosave((value) => !value);
    else if (action === "about") { aboutOpener.current = document.activeElement as HTMLElement | null; setAbout(true); }
    else if (["pdf", "html", "docx", "rtf", "odt", "epub", "latex", "rst", "mediawiki", "textile", "opml", "revealjs"].includes(action)) void exportDocument(action);
    else if (action === "import") void importDocument();
    else if (["copy-all-images", "move-all-images", "upload-all-images"].includes(action) && active) {
      const source = active.content, sources = [...new Set(imageReferences(source).map(image => image.url))];
      if (!sources.length) { session.setMessage(t("当前文档没有图片。")); return; }
      void host.persist({ documents: session.documents, activeId: session.activeId }).then(() => host.imageAction(active.id, sources, action.split("-")[0], { ...preferences })).then(mapping => { if (mapping) editors.current.get(active.id)?.transform(text => updateImageReferences(text, mapping)); }).catch(e => session.setMessage(e.message));
    }
    else if (action === "copy-markdown") void host.writeClipboard(editor()?.selectionText(true) || "").catch(error => session.setMessage(error.message));
    else if (action === "paste-plain") void host.readClipboard().then(text => editor()?.insert(text)).catch(error => session.setMessage(error.message));
    else if (action === "image" && active) void (async () => {
      await host.persist({ documents: session.documents, activeId: session.activeId });
      const image = await host.chooseImage(active.id, { ...preferences, source: active.content }); if (!image) return;
      if (preferences.imageAutoUpload) { try { const mapping = await host.imageAction(active.id, [image.path], "upload", { ...preferences }); if (mapping?.[image.path]) image.path = mapping[image.path]; } catch (e) { session.setMessage(t("上传失败，已保留本地图片：{{message}}", { message: (e as Error).message })); } }
      editors.current.get(active.id)?.insert(`![${image.alt.replace(/[[\]]/g, "")}](${image.path})`);
    })().catch(error => session.setMessage(error.message));
    else editor()?.command(action);
  };
  useEffect(() => {
    if (!session.ready) return;
    performance.mark("omarkie:session-restored");
    void window.desktop?.ready?.();
    const press = earlyPress.current;
    earlyPress.current = null;
    if (press) runEarlyPress(press);
  }, [session.ready]);
  useEffect(() => {
    if (!session.ready || activeId && !activeEditorReady) return;
    const id = activeId || undefined;
    return afterDocumentPaint(() => {
      if (pluginContext.current.active?.id !== id) return;
      if (id && !firstDocumentPainted.current) {
        performance.mark("omarkie:first-document-painted", { detail: { id, mode: activeEditorReady } });
        firstDocumentPainted.current = true;
      }
      setPaintedDocument(id || null);
      setPainted(true);
    });
  }, [session.ready, activeId, activeEditorReady]);
  useEffect(() => host.onCommand((command) => commands.current(command)), []);
  useEffect(() => {
    const run = (event: Event) => { const action = (event as CustomEvent<unknown>).detail; if (typeof action === "string") commands.current({ action }); };
    window.addEventListener(commandEvent, run);
    return () => window.removeEventListener(commandEvent, run);
  }, []);
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      // Pane, side tile and Scratchpad keys work from inside any box too: they are how you leave it.
      const anywhere = !imeKey(event) && commandForKey(event);
      if (anywhere && deskAnywhere.has(anywhere)) { event.preventDefault(); event.stopPropagation(); commands.current({ action: anywhere }); return; }
      if (imeKey(event) || pluginContext.current.editor()?.composing() || document.querySelector(".utility-dialog") || (event.target as HTMLElement)?.closest(`${typingField},[role="dialog"]`)) return;
      // One Escape closes one thing: an open menu or popup goes first.
      if (event.key === "Escape" && !document.querySelector('.explode-view, .layers-selection, .help-pop, [role="menu"]')) {
        if (document.querySelector(".app-shell.focus-mode")) event.preventDefault();
        setFocus(false);
        setAbout(false);
        if (document.querySelector(".app-shell.page-only")) {
          // This Escape is spent: it must not also reopen Fold.
          event.preventDefault();
          commands.current({ action: "page-only-leave" });
        }
      }
      const action = commandForKey(event);
      const commandDef = action ? commandsByAction.get(action) : undefined;
      const printable = commandDef?.key;
      if (action === "explode" && explodeKeyYields()) return;
      if (printable && /^[A-Za-z]$/.test(printable) && event.target instanceof Element && event.target.closest(`${typingField},[contenteditable="true"]`)) return;
      if (action && document.querySelector(".fold-view, .explode-view") && (
        commandDef?.context === "rich" || commandDef?.context === "table" ||
        ["redo", "select-word", "delete-word", "select-line", "select-scope", "jump-selection",
          "copy-markdown", "paste-plain", "find", "find-next", "find-previous", "image", "source", "glass"].includes(action) ||
        (action === "undo" && !!document.querySelector(".explode-view"))
      )) return;
      // With Glass on the page is read-only, so outside a text field Ctrl+Z and the Paper clip key, which is also Code block's, belong to the glass, wherever focus sits.
      if ((action === "undo" || action === "redo" || (action === "code" && event.shiftKey && event.key.toLowerCase() === "k")) && event.target instanceof Element && (event.target.closest(".glass-layer, [data-glass-tray], [data-glass-tool-list]") ||
        (document.querySelector('.glass-layer[data-glass="on"]') && !document.querySelector(".fold-view") &&
          !event.target.closest('input, textarea, [contenteditable="true"], .cm-content')))) return;
      if (window.desktop?.windowAction && ["new", "newWindow", "newTab", "open", "save", "saveAs", "close-window"].includes(action || "")) return;
      // Outside a text field Ctrl+Z takes back the newest step of the whole app; with none recorded it is the page's own undo.
      if ((action === "undo" || action === "redo") && !document.querySelector('.fold-view, [role="dialog"], dialog[open]') &&
        !(event.target instanceof Element && event.target.closest('input, textarea, [contenteditable="true"], .cm-content'))) {
        event.preventDefault();
        event.stopPropagation();
        void (action === "undo" ? undoLast() : redoLast()).then(done => { if (!done && !(action === "redo" && appHistory().cut)) commands.current({ action }); });
        return;
      }
      if (action) {
        event.preventDefault();
        event.stopPropagation();
        commands.current({ action });
      }
    };
    document.addEventListener("keydown", shortcut, true);
    return () => document.removeEventListener("keydown", shortcut, true);
  }, []);
  useEffect(() => {
    if (!session.message) return;
    const timer = setTimeout(() => notify(""), 6500);
    return () => clearTimeout(timer);
  }, [session.message, notify]);
  const studyEntryActive = drawVisible || layersVisible || studyVisible || foldVisible;
  if (folderStudyHint && (folderStudyHint !== session.folder || studyEntryActive)) setFolderStudyHint(null);
  const showStudyEntryBanner = Boolean(
    folderStudyHint &&
    folderStudyHint === session.folder &&
    readingSupported &&
    glassSupported &&
    !studyEntryActive &&
    !focus &&
    !pageOnly &&
    !active?.conflict &&
    !conflictCopies.some(copy => !ownCopies.includes(copy.path)) &&
    !(active?.path && activeCopy),
  );
  const status = session.saving
    ? t("正在保存…")
    : active?.conflict
      ? t("磁盘修改冲突")
      : active?.content !== active?.savedContent
        ? active?.path
          ? session.autosave
            ? t("等待保存")
            : t("未保存")
          : t("本地草稿")
        : active?.path
          ? t("已保存")
          : t("本地草稿");
  const payloadView = activePayload && <Suspense fallback={null}><PayloadPanel
    key={activePayload.sequence} mode={activePayload.mode} source={activePayload.source} selection={activePayload.selection}
    preferences={preferences} editable={!readOnly && !active?.conflict && !session.fileOperationBusy} append={appendPayload}
    configure={() => setDialog("preferences")} close={() => { setPayload(null); editor()?.focus(); }}
  /></Suspense>;
  return (
    <div
      ref={shell} className={`app-shell ${sidebarVisible ? "" : "sidebar-hidden"} ${focus ? "focus-mode" : ""} ${typewriter ? "typewriter-mode" : ""}${readingVisible ? " learning-mode" : ""}${pageOnly ? " page-only" : ""}${pageSliding ? " page-sliding" : ""}${activePayload || tutorOpen || sideTile || cockpitOpen || historyOpen ? " payload-open" : ""}${tutorOpen && !pageOnly ? " tutor-open" : ""}`}
      data-side-tile={sideTile ?? undefined} style={sidebarGrip.style}
      data-focus-scope={focus ? preferences.focusScope : undefined}
    >
      <BeforeCommit on={`${studyKey}:${drawVisible}:${cleanVisible}:${activeEditorReady}:${renderedView}`} run={() => void finishInkInHand()} />
      <Toolbar
        checked={checked}
        name={active?.name || ""}
        tabs={session.documents.length > 1 ? <NoteTabs documents={session.documents} activeId={session.activeId} select={session.setActiveId}
          close={(ids, keep) => void session.closeMany(ids, keep)} /> : undefined}
        edited={!!active && active.content !== active.savedContent}
        rendered={renderedView}
        setRendered={setRenderedView}
        sidebar={toggleSidebar}
        command={menuCommand}
        overBoard={overBoard}
        leaveBoard={act => void leaveBoardFor(act)}
        disabled={!active}
        context={editor()?.context() || ""}
        views={views}
        onDisabled={session.setMessage}
        theme={theme}
        toggleTheme={toggleTheme}
        cockpit={window.desktop?.glass ? { open: cockpitOpen && !pageOnly, docked: true, show: () => { if (pageOnly) leavePageOnly(); else if (cockpitOpen) { closeCockpit(); return; } openCockpit(); }, reason: session.folder ? undefined : t("Open a folder first.") } : undefined}
        history={{ open: historyOpen && !pageOnly, docked: true, show: toggleHistory }}
        sync={window.desktop ? window.desktop.sync ? { open: syncOpen, show: () => setSyncOpen(true), reason: session.folder ? undefined : t("Open a folder first.") } : undefined : { open: syncOpen, show: () => setSyncOpen(true), companion: true }}
        fold={foldVisible && !pageOnly ? { stop: foldTooShort ? t("Too short to fold") : stopLabel(foldStop), close: toggleFold } : undefined}
        payload={payloadSupported ? { open: !!activePayload && !pageOnly, show: () => activePayload && !pageOnly ? setPayload(null) : openPayload("summary"),
          reason: tutorOpen ? t("Close the Tutor first.") : !active ? t("Open a note first.") : undefined } : undefined}
      >
      {glassOffer && (() => {
        const items = glassOffer.notes ?? [];
        const exactItems = items.filter(item => !item.fuzzy);
        const activeRelative = vaultRelative(session.folder, active?.path);
        const fuzzyItems = [...items.filter(item => item.fuzzy)].sort((left, right) => {
          const leftActive = activeRelative && left.path === activeRelative ? 0 : 1;
          const rightActive = activeRelative && right.path === activeRelative ? 0 : 1;
          return leftActive - rightActive;
        });
        const shownFuzzy = fuzzyItems.slice(0, 3);
        return (
          <div className="glass-banner" role="status">
            {exactItems.length > 0 && (
              <div className="glass-banner-row">
                <span>{t("{{count}} notes here have {{layers}} from another folder.", { count: exactItems.length, layers: describeBringLayers(exactItems) })}</span>
                <button className="glass-banner-primary" disabled={glassBusy} onClick={() => bringGlass()}>{t("Bring")}</button>
                <button className="glass-banner-dismiss" aria-label={t("Dismiss")} onClick={() => { glassDismissed.current = true; setGlassOffer(null); }}><X size={15} /></button>
              </div>
            )}
            {shownFuzzy.map((item, index) => {
              const noteLabel = shortNoteLabel(item.path);
              const oldLabel = item.sourcePath || shortNoteLabel(item.sourcePath, item.title);
              const layers = describeBringLayers([item]);
              const message = item.sameVault || !item.sourceFolder
                ? t("“{{note}}” looks like “{{old}}” ({{layers}}).", { note: noteLabel, old: oldLabel, layers })
                : t("“{{note}}” looks like “{{old}}” from {{folder}} ({{layers}}).", { note: noteLabel, old: oldLabel, folder: item.sourceFolder, layers });
              return (
                <div className="glass-banner-row" key={`${item.from}:${item.sourcePath ?? item.id}:${item.path}`}>
                  <span>{message}</span>
                  <button
                    className={exactItems.length === 0 && index === 0 ? "glass-banner-primary" : undefined}
                    disabled={glassBusy}
                    onClick={() => bringGlass({ note: item.path, confirm: { sourceVaultId: item.from, sourcePath: item.sourcePath ?? undefined, sourceNoteId: item.id } })}
                  >
                    {t("Confirm and bring")}
                  </button>
                  {exactItems.length === 0 && index === 0 && (
                    <button className="glass-banner-dismiss" aria-label={t("Dismiss")} onClick={() => { glassDismissed.current = true; setGlassOffer(null); }}><X size={15} /></button>
                  )}
                </div>
              );
            })}
            {exactItems.length === 0 && shownFuzzy.length === 0 && (
              <div className="glass-banner-row">
                <span>{t("{{count}} notes here have {{layers}} from another folder.", { count: glassOffer.count, layers: t("marks") })}</span>
                <button className="glass-banner-primary" disabled={glassBusy} onClick={() => bringGlass()}>{t("Bring")}</button>
                <button className="glass-banner-dismiss" aria-label={t("Dismiss")} onClick={() => { glassDismissed.current = true; setGlassOffer(null); }}><X size={15} /></button>
              </div>
            )}
          </div>
        );
      })()}
      <Sidebar
        newBase={!!host.writeNote}
        operation={operation => { if (operation.action === "trash" || operation.action === "undo" || operation.target) void session.fileOperation(operation).catch(e => session.setMessage(e.message)); else setFileOperation(operation); }}
        search={() => setDialog("global-search")} recent={() => setDialog("recent")} notify={session.setMessage}
        documents={session.documents}
        activeId={session.activeId}
        files={session.files}
        folder={session.folder}
        folderOpenSeq={folderOpenSeq}
        headings={headings}
        tab={tab}
        setTab={value => { setTab(value); leaveLayersForFiles(); }}
        sheets={readingVisible ? { selected: !showFiles, show: () => setShowFiles(false), mount: setSheetsRoot } : undefined}
        select={id => { showPicked(); session.setActiveId(id); }}
        openToken={token => void openListed(token)}
        openFolder={() => void openFolder()}
        foldCourse={session.folder && host.readNotes && host.courseRecall ? folder => {
          if (session.folder && !editor()?.composing()) setCourse({ vault: session.folder, folder });
        } : undefined}
        create={createNote}
        refresh={session.refresh}
        close={session.close}
        closeSaved={session.closeSaved}
        jump={line => { showPicked(); editor()?.jump(line); }}
      />
      </Toolbar>
      <main className={`writing-area ${background ? "has-background" : ""}`} aria-label={t("写作空间")} inert={session.fileOperationBusy}>
        {sidebarVisible && sidebarGrip.grip}
        {background && <div className="background-image editor-background" data-editor-background="true" aria-hidden="true" style={backgroundStyle(background,preferences)} />}
        {active?.conflict && (
          <div className="conflict-banner" role="alert">
            <AlertCircle size={17} />
            <span>{active.missing ? t("This note is gone from disk: deleted or moved away by another app. Your text is kept here.") : t("文件在磁盘上已改变。当前草稿已保留。")}</span>
            {host.resolveConflict ? (active.missing
              ? <button onClick={() => void session.resolveConflict(active.id, { action: "restore", text: active.content })
                  .then(() => session.setMessage(t("Restored “{{name}}” on disk.", { name: active.name })), error => session.setMessage(error instanceof Error ? error.message : String(error)))}>{t("Restore file")}</button>
              : <button onClick={() => setCompare("disk")}>{t("Compare versions")}</button>)
            : <>
              <button onClick={() => void session.reload()}>{t("重新载入")}</button>
              <button onClick={() => void session.save(false, active.id, true)}>{t("覆盖磁盘")}</button>
            </>}
            <button onClick={() => void session.save(true)}>{t("另存副本")}</button>
          </div>
        )}
        {active && !active.conflict && conflictCopies.some(copy => !ownCopies.includes(copy.path)) && (
          <div className="conflict-banner sync-banner" role="status">
            <Files size={17} aria-hidden="true" />
            <span>{t("A sync app kept another version of this note.")}</span>
            <button onClick={() => setCompare("copy")}>{t("Compare versions")}</button>
          </div>
        )}
        {active?.path && activeCopy && (
          <div className="conflict-banner sync-banner" role="status">
            <Files size={17} aria-hidden="true" />
            {activeBase ? <>
              <span>{t("This file is another version of “{{name}}”.", { name: activeCopy.base })}</span>
              <button onClick={() => void session.openToken(activeBase.token)}>{t("Open “{{name}}”", { name: activeCopy.base })}</button>
            </> : <>
              <span>{t("This is the only version left of “{{name}}”.", { name: activeCopy.base })}</span>
              <button disabled={active.content !== active.savedContent} onClick={() => void session.fileOperation({ action: "rename", path: active.path!, name: activeCopy.base }).catch(error => session.setMessage(error instanceof Error ? error.message : String(error)))}>{t("Restore as “{{name}}”", { name: activeCopy.base })}</button>
            </>}
          </div>
        )}
        {showStudyEntryBanner && (
          <div className="conflict-banner sync-banner study-entry-banner" data-study-entry-banner role="status">
            <PenTool size={15} aria-hidden="true" />
            {active && noteOnDisk ? (
              <>
                <span>{t("Start annotating with Draw (pen, highlighter, stickers) or Layers (word highlights).")}</span>
                <button type="button" className="study-entry-primary" onClick={pressDraw}>{t("Draw", { context: "view" })}</button>
                <button type="button" onClick={pressLayers}>{t("Layers", { context: "view" })}</button>
              </>
            ) : (
              <span>{t("Pick a note from {{folder}} to read and annotate.", { folder: folderName(session.folder) })}</span>
            )}
            <button type="button" className="study-entry-dismiss" aria-label={t("Dismiss")} onClick={() => setFolderStudyHint(null)}>
              <X size={14} aria-hidden="true" />
            </button>
          </div>
        )}
        {!session.ready ? (
          <div className="empty-document">{t("正在恢复文档…")}</div>
        ) : !active ? (
          <div className="empty-document">
            <h1>Omarkie</h1>
            <p>{t("新建或打开 Markdown 文档。")}</p>
            <div>
              <button onClick={createNote}>
                <FilePlus2 size={18} />
                {t("新建文档")}
              </button>
              <button onClick={() => void session.open()}>
                <FolderOpen size={18} />
                {t("打开文件")}
              </button>
            </div>
          </div>
        ) : (
          <>
            {session.documents.map((record) => record.id === session.activeId || mountedDocuments.has(record.id) ? (
              <div
                className="document-editor"
                hidden={record.id !== session.activeId || cleanVisible || foldVisible && !pageOnly}
                key={record.id}
              >
                {record.id === session.activeId && !focus && !pageOnly && (
                  <SourceTabs
                    content={record.content}
                    onOpen={tab => void openFrontmatterSource(record, tab).catch(error => session.setMessage(error instanceof Error ? error.message : String(error)))}
                  />
                )}
                <MarkdownEditor
                  key={`${record.id}-${record.lineEnding}`}
                  ref={(handle) => {
                    if (handle) {
                      editors.current.set(record.id, handle);
                      const jump = pendingJump.current;
                      if (jump?.id === record.id) jumpTo(record.id, jump.line, jump.range);
                    } else editors.current.delete(record.id);
                  }}
                  document={record}
                  rendered={renderedFor(record)}
                  active={record.id === session.activeId}
                  readOnly={readOnly}
                  reading={learningEnabled}
                  whenWritable={run => commands.current({ action: "edit-text", run })}
                  citationVault={painted && record.id === session.activeId && host.bibliography ? session.folder ?? undefined : undefined}
                  preferences={preferences}
                  remoteImages={remoteImages}
                  typewriter={typewriter}
                  onChange={(content) => session.update(record.id, { content })}
                  onError={session.setMessage}
                  onCursor={(line, column) => {
                    if (record.id === session.activeId)
                      setCursor({ line, column });
                  }}
                  onSelection={text => { if (record.id === session.activeId) setSelection(text); }}
                  onCompositionEnd={() => { if (record.id === session.activeId) pluginRuntime.current?.documentChanged(); }}
                  onSourceFallback={() => { if (record.id === session.activeId) setRenderedView(false); }}
                  onReady={mode => {
                    if (mode && record.id === session.activeId) performance.mark("omarkie:editor-ready", { detail: { id: record.id, mode } });
                    setReadyEditors(current => {
                      if (mode) return current[record.id] === mode ? current : { ...current, [record.id]: mode };
                      if (!Object.hasOwn(current, record.id)) return current;
                      const next = { ...current }; delete next[record.id]; return next;
                    });
                  }}
                  onReference={url => followReference(record, url)}
                />
              </div>
            ) : null)}
            {painted && session.folder && host.glass && <ConceptCards vault={session.folder} note={active.path ?? active.id} error={session.setMessage} open={async source => {
              const file = session.files.find(item => item.isDirectory !== "true" && item.relative.replaceAll("\\", "/") === source.path);
              const record = file && await session.openToken(file.token);
              if (!record) throw new Error(t("Linked note is not in this folder."));
              if (foldVisible) closeFold();
              if (cleanVisible) closeClean();
              jumpTo(record.id, source.line);
            }} />}
            {cleanVisible && <Suspense fallback={<p className="layers-clean-loading" role="status">{t("正在清理文本…")}</p>}><CleanLayer
              key={active.id} record={active} current={() => pluginContext.current.active} editor={() => pluginContext.current.editor()}
              canBake={!readOnly && !active.conflict && !session.fileOperationBusy} close={closeClean}
            /></Suspense>}
            {foldShown && <Suspense fallback={null}><FoldView
              key={`${active.id}:${readMemory}`} id={active.id} title={active.name.replace(/\.(?:md|markdown|mdown|mkd)$/i, "")} name={active.name} memory={readMemory!} draftKey={draftKey} content={active.content} stop={foldStop} setStop={setFoldStop} close={closeFold}
              reportTooShort={setFoldTooShort} reportPercents={setFoldPercents}
              ladderModel={ladderModel}
              askNote={learningSaved ? noteKey : undefined} saved={active.content === active.savedContent}
              start={foldStart.current} leave={(line, focused) => leaveFold(active.id, line, focused)}
              reveal={(line, y, estudioCase, audio) => { foldReveal.current = { id: active.id, line, y, estudioCase, audio }; closeFold(); }} marks={foldMarks}
              note={noteKey ?? ""} vault={noteVault} out={() => foldOut.current}
              savedContent={active.savedContent} canWrite={!readOnly && !active.conflict && !session.fileOperationBusy} preferences={preferences}
              recallJudge={tutorKey ? (...args) => recallTutor.current?.(...args) ?? Promise.resolve(undefined) : undefined}
              editions={foldEditions(session.documents, session.folder ? session.files : [], active.id)}
              openPalace={host.canvas && session.folder ? (study, trigger) => void showCanvas({ study, trigger, at: Date.now() }) : undefined}
              searchQuery={() => editor()?.searchQuery() ?? ""}
            /></Suspense>}
            {foldReturn && !foldVisible && !pageOnly && readingVisible && active?.id === foldReturn.id &&
              <button type="button" className="leave-focus" onClick={returnToFold}>{t("Back to fold · Esc")}</button>}
            {readingVisible && <Suspense fallback={null}><LearningMode
              key={studyKey} id={active.id} content={settledContent} editor={editor}
              note={noteKey} vault={noteVault}
              saved={learningSaved} onDisk={noteOnDisk} inOpenFolder={Boolean(openRelative)} scopePending={noteScopePending} cleanVisible={cleanVisible} pageOnly={{ on: pageOnly, enter: enterPageOnly, leave: leavePageOnly }} fold={{ open: foldVisible, stop: foldVisible && foldTooShort ? null : foldStop, nextStop: nextFoldDefault ?? foldStop, toggle: toggleFold, setStop: stop => { setNextFoldDefault(null); setFoldStop(stop); }, marks: foldMarks, out: foldOut, ladder: ladderModel, percents: foldVisible ? foldPercents : null }} glass={glassOn && glassSupported && !!noteKey} toggleGlass={glassSupported ? toggleGlass : undefined} layersOpen={layersVisible}
              studyBar={{ open: studyVisible, set: setStudyBar }} flattenSoon={opening === "flatten"} onFlatten={(open, problem) => { setOpening(null); setFlattening(open); if (problem) session.setMessage(problem); }} explodeSoon={opening === "explode"} onExplode={open => { setOpening(null); setExploded(open); }} shared={sharedOn && sharedSupported}
              recallTutor={recallTutor}
              notKept={reason => session.setMessage(t("A change to “{{note}}” was not kept. {{reason}}", { note: active.name, reason: t(reason) }))}
              followReference={url => {
                if (/^(?:https?:|mailto:)/i.test(url)) void host.openLink(url).catch(error => session.setMessage(error.message));
                else void followReference(active, url).catch(error => session.setMessage(error.message));
              }}
              boardRequest={boardRequest} remoteMedia={preferences.remoteImages === true}
              openBoard={host.canvas && session.folder ? (clips, options) => openCanvas(clips, !!clips && !options?.file && !options?.note, options) : undefined}
              fill={canvasRequest?.filling && canvasRequest.note ? { ...canvasRequest, note: canvasRequest.note } : undefined}
              onFilled={host.canvas && session.folder && readNote ? (at, focusId, problem, silent) => boardFilled(at, readNote, focusId, problem, silent) : undefined} tutorRequest={tutorRequest}
              glassSaved={active.content === active.savedContent && !active.missing}
              reloadNote={() => session.reload({ id: active.id, path: active.path, folder: session.folder })}
              ready={!!activeEditorReady} rendered={activeEditorReady === "rich"} sheetsRoot={sheetsRoot} onListening={studyListens}
              scratch={activeEditorReady === (renderedView ? "rich" : "source") ? scratch : null}
              canWrite={!readOnly && !active.conflict && !session.fileOperationBusy}
              tutor={tutorKey ? { open: tutorOpen, root: shell.current, preferences, show: openTutor, close: closeTutor,
                configure: () => setDialog("preferences") } : undefined}
              openCard={openFlashcards}
              openStudySource={openStudySource}
              openCitation={source => revealSource(source.doc, record => citationRange(record.content, source))}
              askPayload={payloadAvailable ? source => openPayload("question", source) : undefined}
              openSearchHit={async match => {
                const file = session.files.find(item => item.isDirectory !== "true" && item.relative.replaceAll("\\", "/") === match.document);
                const record = file && await session.openToken(file.token);
                if (!record) return false;
                if (match.line != null) jumpTo(record.id, match.line);
                return true;
              }}
              closeCards={closeFlashcards} cardsKind={!flashcardsVisible || !flashcardPanel ? undefined : flashcardPanel.start ? "study" : "cards"}
              cards={flashcardsVisible && flashcardPanel && <Suspense fallback={null}><Flashcards
                id={active.id} memory={draftKey} note={noteKey} vault={noteVault} content={active.content} panel={flashcardPanel} close={closeFlashcards}
              /></Suspense>}
            /></Suspense>}
            {scratchpadOpen && <Scratchpad draftKey={draftKey} saving={!!scratch} save={setScratch} close={() => closeScratchpad(scratchpad.from)} />}
            <article
              className="print-document"
              ref={printDocument}
            />
          </>
        )}
      </main>
      {mediaView ? <Suspense fallback={null}><MediaPanel
        key={`${mediaView.docId}:${mediaView.url}`}
        docId={mediaView.docId} url={mediaView.url} name={mediaView.name} kind={mediaView.kind}
        startSeconds={mediaView.startSeconds} requestSeq={mediaView.seq}
        close={() => { setMediaView(null); editor()?.focus(); }} /></Suspense>
        : pdfView ? <Suspense fallback={null}><PdfPanel
        key={`${pdfView.docId}:${pdfView.url}`}
        docId={pdfView.docId} url={pdfView.url} name={pdfView.name} initialPage={pdfView.page} requestSeq={pdfView.seq}
        close={() => { setPdfView(null); editor()?.focus(); }} /></Suspense>
        : historyOpen ? <Suspense fallback={null}><HistoryPanel close={toggleHistory} /></Suspense>
        : cockpitOpen && cockpitVault ? <Suspense fallback={null}><StudyCockpit key={cockpitVault} vault={cockpitVault} note={readNote}
        close={closeCockpit} openSource={async target => { await openCockpitSource(target); }} openBoard={host.canvas ? openWeakSpot : undefined} go={cockpitGo} /></Suspense>
        : sideTile && !activePayload && !tutorOpen ? <SideTile kind={sideTile} documents={session.documents} activeId={session.activeId}
        boardOpen={!!canvasRequest} openBoard={openSideBoard} close={async () => { if (sideTile === "board" && !await showCanvas(null)) return; setSideTile(null); editor()?.focus(); }} /> : payloadView}
      <footer className="statusbar">
        <button id="footer-word-count-label" onClick={() => setDialog("statistics")}
          title={t("{{status}} · 第 {{line}} 行，第 {{column}} 列 · Markdown · {{encoding}}", { status, line: cursor.line, column: cursor.column, encoding: encodingNames[active?.encoding || "utf-8"] })}
          aria-label={t("{{count}} 字，{{status}}", { count: characters, status })}
        >
          {countUnit === "characters" ? t("{{count}} 字", { count: selection ? selectionCharacters : characters }) : t("{{count}} 词", { count: selection ? documentStatistics(selection, selection, preferences.readingSpeed).words : wholeStatistics?.words || 0 })}{selection && t("（选中）")}{exporting && t(" · 正在导出…")}
        </button>
        {active && <button data-testid="text-encoding" aria-label={t("更改文本编码")} title={t("文本编码与字节顺序标记")} onClick={() => setDialog("encoding")}>{encodingNames[active.encoding || "utf-8"]}{active.bom ? " BOM" : ""}</button>}
      </footer>
      {focus && <div className="focus-controls">
        {activeEditorReady === "rich" && <div role="radiogroup" className="focus-scope" aria-label={t("Focus on")} title={t("What stays bright in Focus mode")}
          onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); setFocus(false); editor()?.focus(); } }}>
          <span aria-hidden="true">{t("Focus on")}</span>
          {focusScopes.map(scope => <label key={scope} onClick={event => { if (event.detail > 0) requestAnimationFrame(() => editor()?.focus()); }}>
            <input type="radio" name="focus-scope" value={scope} checked={preferences.focusScope === scope}
              onChange={() => setPreferences(previous => ({ ...previous, focusScope: scope }))} />
            {t(scope === "line" ? "Line" : scope === "sentence" ? "Sentence" : "Paragraph")}
          </label>)}
        </div>}
        <button className="leave-focus" onClick={() => setFocus(false)}>
          {t("退出专注 · Esc")}
        </button>
      </div>}
      {session.message && (
        <div className="toast" role="status">
          <span>{t(session.message)}</span>
          <button aria-label={t("关闭提示")} onClick={() => session.setMessage("")}>
            <X size={15} />
          </button>
        </div>
      )}
      <Suspense fallback={null}>{tools && session.documents.find(record => record.id === tools.id) && <DocumentTools
        key={JSON.stringify([tools.id, tools.request, session.folder])} record={session.documents.find(record => record.id === tools.id)!} documents={session.documents} files={session.files} folder={session.folder} preferences={preferences} initial={tools.tab} request={tools.request}
        close={() => setTools(null)}
        open={async (token, line) => { const opened = await session.openToken(token); if (opened && line) jumpTo(opened.id, line); }}
        openFolder={async () => {
          setTools(current => current && { ...current, tab: "writing" });
          const opened = await session.openFolder();
          if (opened) showFolder(opened);
        }}
        change={async item => {
          if (readOnly || session.fileOperationBusy) throw new Error(t("当前不可编辑"));
          const record = item.token ? await session.openToken(item.token) : session.documents.find(record => record.id === tools.id);
          if (!record) throw new Error(t("文档不可用"));
          for (let attempt = 0; !editors.current.has(record.id) && attempt < 120; attempt++) await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
          const target = editors.current.get(record.id);
          if (!target || target.composing()) throw new Error(t("当前不可编辑"));
          if (target.markdown() !== item.before) throw new Error(t("预览已过期，请重新预览后再应用。"));
          target.transform(() => item.after);
        }}
        create={async (name, content) => { const record = { id: crypto.randomUUID(), path: null, name, content, savedContent: "", diskHash: null, lineEnding: "\n" }; await host.registerDraft(record); await session.add(record); }}
        convert={async (format, options) => { if (session.activeId !== tools.id) throw new Error(t("请先选择原笔记再导出")); await exportDocument(format, options); }}
      />}</Suspense>
      {fileOperation && <FileOperationDialog operation={fileOperation} files={session.files} folder={session.folder} run={runFileOperation} close={() => setFileOperation(null)} />}
      {course && course.vault === session.folder && <Suspense fallback={null}><FoldCourse
        key={course.vault} vault={course.vault} initialFolder={course.folder} files={session.files} documents={session.documents}
        inventoryIncomplete={session.inventoryIncomplete} close={() => setCourse(null)} open={openCourseSource}
      /></Suspense>}
      {dialog === "encoding" && active && <EncodingDialog key={active.id} record={active} change={session.changeEncoding} close={closeDialog} />}
      {dialog === "glass-export" && active && <GlassExport key={active.id} note={noteKey ?? ""} vault={noteVault} close={closeDialog} pdf={scope => exportDocument("pdf", undefined, scope)} />}
      {dialog === "image-export" && active && <ImageExport key={active.id} selection={Boolean(imageRange.current)} close={closeDialog} run={choice => { closeDialog(); return exportDocument("png", undefined, undefined, choice); }} />}
      {dialog === "recent" && <RecentDialog entries={session.recent} action={async (kind, path) => { const opened = await session.recentAction(kind, path); if (opened) showFolder(opened); }} close={closeDialog} />}
      {dialog === "global-search" && <GlobalSearch folder={session.folder} close={closeDialog} open={async match => {
        showPicked();
        if (/\.canvas$/i.test(match.token)) return openCanvas(undefined, false, { file: match.token });
        if (/\.base$/i.test(match.token)) return setBaseOpen({ relative: match.token });
        const record = await session.openToken(match.token); if (record) jumpTo(record.id, match.line);
      }} />}
      {dialog === "user-guide" && <Suspense fallback={null}><UserGuideDialog close={closeDialog} /></Suspense>}
      {dialog === "keyboard-modifiers" && <Suspense fallback={null}><KeyboardModifiersDialog close={closeDialog} /></Suspense>}
      <Suspense fallback={null}>{syncOpen && (window.desktop ? <SyncDialog close={() => setSyncOpen(false)} notify={session.setMessage} compare={(relative, copy) => void openSyncConflict(relative, copy)} />
        : <CompanionDialog close={() => setSyncOpen(false)} mounted={session.refresh} showFolder={showFolder} />)}</Suspense>
      <Suspense fallback={null}>{compare && active && <VersionCompare record={active} mode={compare} copies={[...conflictCopies].sort((a, b) => Number(b.name === compareSynced.copy) - Number(a.name === compareSynced.copy))} close={() => { setCompare(null); setCompareSynced({ id: "", copy: "" }); }}
        resolve={async request => {
          const result = await session.resolveConflict(active.id, request);
          if (result?.copy) { const next = [...ownCopies, result.copy].slice(-200); setOwnCopies(next); setSetting("omarkie-own-copies", JSON.stringify(next)); }
          return result;
        }} notify={session.setMessage} />}</Suspense>
      <Suspense fallback={null}>{canvasRequest && session.folder && host.canvas && <CanvasView key={session.folder} vault={session.folder} folderNotes={folderNotes} request={canvasRequest}
        close={() => {
          setCanvasRequest(null);
          const trigger = canvasRequest.trigger;
          requestAnimationFrame(() => {
            // A slow frame can land after the next dialog opened (the board picker again): that dialog keeps its focus.
            if (document.activeElement?.closest("[aria-modal='true']")) return;
            if (trigger?.isConnected) trigger.focus({ preventScroll: true });
            if (document.activeElement !== trigger || trigger === document.body) editor()?.focus();
          });
        }} openNote={(file, line, focus) => void openCanvasNote(file, line, focus)}
        note={readNote ?? undefined} openNoteBoard={readNote ? () => openCanvas(undefined, false, { note: readNote }) : undefined}
        read={readingSupported && active ? () => menuCommand("explode") : undefined}
        studyPlan={host.studyPlanGet && window.desktop?.glass ? { files: session.files, saveNotes: savePicked, openStudyPlan: () => void openCockpit() } : undefined}
        askTutor={tutorKey ? text => { setCanvasRequest(null); setTutorRequest({ text, at: Date.now() }); } : undefined} />}</Suspense>
      <Suspense fallback={null}>{dialog === "preferences" && <PreferencesDialog value={preferences} change={changePreferences} theme={theme} changeTheme={chooseTheme} themes={themes} installTheme={installTheme} removeTheme={removeTheme} background={background} chooseBackground={chooseBackground} clearBackground={clearBackground} plugins={() => setDialog("plugins")} close={closeDialog} saveSession={() => host.persist({ documents: session.documents, activeId: session.activeId })} agentSlot={readingSupported ? agentSlot.set : undefined}
        foldNote={noteVault && noteKey && active?.diskHash && !active.missing ? { key: studyMemory(noteVault, noteKey), name: noteKey } : undefined} />}
      </Suspense>
      <Suspense fallback={null}>{dialog === "plugins" && <PluginsDialog definitions={pluginDefinitions} preferences={pluginPreferences} states={pluginStates} toggle={(id, enabled) => { if (id === learningPluginId) learningActor.send({ type: enabled ? "ENABLE" : "DISABLE" }); else setPluginPreferences(previous => ({ ...previous, [id]: { ...previous[id], enabled } })); }} defaults={id => ({ ...[...bundledPlugins, ...installedPlugins].find(item => item.id === id)?.config, ...defaultPluginConfig(id) })} configure={(id, config) => setPluginPreferences(previous => ({ ...previous, [id]: { ...previous[id], config } }))} invoke={async (id,action) => { await pluginRuntime.current?.invoke(id,action); }} actions={id => pluginRuntime.current?.actions(id) || []} install={installPlugin} remove={removePlugin} close={closeDialog} />}</Suspense>
      {dialog === "quick-open" && <QuickOpen documents={session.documents} files={wholeFiles} partial={wholeFilesPartial} recent={session.recent} openRecent={async path => { const opened = await session.recentAction("open", path); if (opened) showFolder(opened); }} select={session.setActiveId} open={openListed} run={action => commands.current({ action })} rendered={renderedView} disabled={!active} context={editor()?.context() || ""} close={closeDialog} />}
      <Suspense fallback={null}>{baseOpen && <BaseView key={baseOpen.relative} relative={baseOpen.relative} fresh={baseOpen.fresh} files={baseFiles} notify={session.setMessage} close={() => setBaseOpen(null)} open={relative => openVaultNote(relative)} saved={() => void session.refresh()} />}</Suspense>
      {dialog && ["table", "link", "reference-link", "footnote"].includes(dialog) && <InsertDialog kind={dialog as InsertKind} selected={selectedText} close={closeDialog} submit={value => {
        if (dialog === "link") editor()?.insert(`[${(value.label || value.value || "link").replace(/[[\]]/g, character => "\\" + character)}](${value.value})`);
        else editor()?.command(dialog, value);
        closeDialog();
      }} />}
      {dialog === "statistics" && statistics && <Dialog title={t("字数统计")} close={closeDialog}><dl className="document-statistics"><dt>{t("范围")}</dt><dd>{statistics.selected ? t("选中文字") : t("全文")}</dd><dt>{t("单词")}</dt><dd>{statistics.words}</dd><dt>{t("字符（不含空白）")}</dt><dd>{statistics.compactCharacters}</dd><dt>{t("字符（含空白）")}</dt><dd>{statistics.characters}</dd><dt>{t("行数")}</dt><dd>{statistics.lines}</dd><dt>{t("预计阅读")}</dt><dd>{t("{{count}} 分钟", { count: statistics.minutes })}</dd></dl><label>{t("底部显示")}<select aria-label={t("底部显示")} value={countUnit} onChange={e => setCountUnit(e.target.value as typeof countUnit)}><option value="characters">{t("字符数")}</option><option value="words">{t("单词数")}</option></select></label><p className="dialog-note">{t("单词不计格式符号，中文按每字一词；字符包含源码符号。阅读速度按每分钟 {{count}} 词估算。", { count: preferences.readingSpeed })}</p></Dialog>}
      {about && (() => {
        const build = buildMark("omarkie-build") || "dev";
        const channel = aboutChannel(build);
        const notes = aboutNotes(build);
        const channelLabel = channel === "alpha" ? t("Alpha") : channel === "stable" ? t("Stable") : channel === "test" ? t("Test build") : "";
        return (
          <div className="dialog-backdrop" onClick={closeAbout}>
            <section
              className={`about-dialog${notes.length ? " has-whats-new" : ""}`}
              role="dialog"
              aria-modal="true"
              aria-label={t("关于 Omarkie")}
              tabIndex={-1}
              onClick={(event) => event.stopPropagation()}
              onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); closeAbout(); } else if (event.key === "Tab") trapTab(event.currentTarget, event.nativeEvent); }}
            >
              <button
                className="icon-button close-about"
                aria-label={t("关闭关于")}
                autoFocus
                onClick={closeAbout}
              >
                <X size={18} />
              </button>
              <img className="app-mark" src={appIcon} width={96} height={96} alt="" />
              <h2>Omarkie</h2>
              <p>{t("让文字，回到文字。")}</p>
              {build !== "dev" && (
                <p className="about-version-row">
                  <span className="about-version">{build}</span>
                  {channelLabel && <span className={`about-channel about-channel-${channel}`}>{channelLabel}</span>}
                </p>
              )}
              <p className="about-details">
                {build === "dev" && aboutBuild(import.meta.env.VITE_OMARKIE_VISUAL_VERSION || appVersion)}
                {t("本地 Markdown 写作空间")}
                <br />
                {t("MIT 开源 · 独立实现")}
                {buildMark("omarkie-commit") && <><br />{t("Commit {{commit}}", { commit: buildMark("omarkie-commit") })}</>}
              </p>
              {notes.length > 0 && (
                <div className="about-whats-new">
                  <h3>{t("What's new")}</h3>
                  <ul>
                    {notes.map((item) => <li key={item}>{item}</li>)}
                  </ul>
                </div>
              )}
              <button className="folder-button" onClick={closeAbout}>
                {t("回到写作")}
              </button>
            </section>
          </div>
        );
      })()}
    </div>
  );
}
