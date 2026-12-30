import { lazy, memo, Suspense, useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { BookmarkPlus, BookOpen, ChevronDown, CircleX, Download, Ellipsis, Expand, Eye, EyeOff, FoldVertical, GraduationCap, Heading, HelpCircle, Layers2, LayoutDashboard, LockKeyhole, MessageSquare, PencilLine, Redo2, Scissors, Search, Send, Sparkles, SquareStack, StickyNote, Undo2, X } from "lucide-react";
import { sourceLines } from "../../shared/source-lines.mjs";
import { studySheetLayer, type GlassLayerId } from "../../shared/glass-layers.mjs";
import type { ConfidenceLevel, ReadingAnchor, ReadingBlock, ReadingResults, ReadingTarget, SheetColour, StudyItem } from "../../shared/reading-store.ts";
import type { EditorHandle, ReadingContext } from "../editor/MarkdownEditor";
import type { WordsMenu } from "../editor/SpellCheck";
import { sourceOffset } from "../editor/model";
import { host } from "../host";
import { t } from "../i18n";
import { defaultHighlightColour, highlightPresets } from "../../shared/highlight-colours.mjs";
import { HighlightSwatches } from "./HighlightSwatches";
import { Dialog } from "./Dialog";
import { walkMenu } from "./walk-menu";
import ElementHalo from "./ElementHalo";
import GlassLayer from "./GlassLayer";
import GlassLayers from "./GlassLayers";
import SharedGlassLayer from "./SharedGlassLayer";
import { FloatImages, StudyImage, imageTransfer, readImageBytes, scrapDrag } from "./learning-images.tsx";
import { LearningOverlays, type StudyMark, type StudyOverlay } from "./learning-overlays.tsx";
import { noteHead, readingBlocks, readingSelection, type StudySelection } from "./reading-selection";
import type { Preferences } from "../preferences";
import { extractHeadings, safeProposal, speechText } from "../editor/markdown";
import { AgentSettings } from "./TutorConnection";
import { goTo } from "./HelpButton";
import { agentSetup } from "../help/help-topics";
import TutorCurtain, { ProposalDiff } from "./TutorCurtain";
import { resolveTutorCitations } from "./tutor-citations";
import { useLiveTutor, type LiveTutor } from "./tutor-live";
import { runStudyUp } from "../glass/study-up";
import LearningSearch from "./LearningSearch";
import StudyQueue from "./StudyQueue";
import type { StudySearchMatch, TutorSource } from "../types";
import type { FlashcardPanel } from "./Flashcards";
import type { TutorDraft, TutorReply, TutorVerb } from "./tutor-verbs";
import type { CanvasNode } from "../../shared/json-canvas.mjs";
import { headingNode, snapshotNode } from "../../shared/papercut.mjs";
import { linkKey, selectionCard } from "../../shared/board-links.mjs";
import { cardTitle } from "../../shared/board-outline.mjs";
import { sendToBoard, unsendFromBoard, useLinkedCards } from "../board/note-board";
import { openBoardCardEvent } from "../board/note-requests";
import BoardRow from "../board/BoardRow";
import { registerLayerRow } from "../glass/layer-rows";
import BoardCards from "./BoardCards";
import { STOPS, stopLabel, type FoldStop, type Stop } from "./fold/stops";
import { foldRowState } from "../../shared/fold-row.mjs";
import { commandKey, commandsByAction, shortcutLabel } from "../commands";
import type { LadderState } from "./fold/useLadder";
import { artefactFrom, partKind, type ExplodeLayout, type InkLinkInput } from "./explode/explode-model";
import { BoardSilent, fillNoteBoard } from "../board/fill-board";
import { arrowFromMagnet } from "../glass/arrow-model";
import { tileFromMagnet } from "../glass/tile-model";
import type { ArrowEnd } from "../../shared/glass-marks.mjs";
import { emptyFoldMarks, quoteOccurrence, type FoldDoubt, type FoldGrowth, type FoldMark, type FoldMarks } from "./fold/fold-marks";
import { fallbackQuestion, isCapture, sourceDraft, suggestCards, type StoredCard } from "../flashcards";
import { growthPoints, type GrowthCard, type Life } from "../../shared/fold-growth.mjs";
import { glassMarks } from "./fold/glass-marks";
import { indexBlocks, liveBlocks } from "../glass/anchor-map";
import { bulkReanchor } from "../glass/reanchor";
import type { GlassMagnet } from "../glass/glass-model";
import type { SrsCard } from "../glass/srs-model";
import { squash } from "../../shared/fold-project.mjs";
import { foldDragType, foldWikiLink, type FoldOut, type FoldPayload, type FoldSent, type FoldTarget } from "./fold/drag";
import { cardAnchor, newCardId } from "../glass/card-model";
import { useRightPanel } from "./right-panel";
import { HelpButton } from "./HelpButton";
import { helpTopic } from "../help/help-topics";
import type { ScratchSave } from "./Scratchpad";
import { queueLayerRestore, readViewBefore, readWorkspaces, saveViewBefore, saveWorkspace, workspaceSlots, type ViewBefore, type Workspace } from "./workspaces";
import { glassScope, readGlassLayers } from "../glass/layers";
import { didStep, forgetSteps, historyList, kept, ownHistory, redidStep, stepComing, undidStep, useOneStep } from "../app-history";
import { studyStepName } from "../history-names";
import "./reading-layers.css";
import "./rail.css";
import "./calm-shell.css";

const IncrementalReading = lazy(() => import("./IncrementalReading"));
const ExplodeView = lazy(() => import("./explode/ExplodeView"));
const GlassFlatten = lazy(() => import("./GlassFlatten"));

type Sheet = Extract<StudyItem, { type: "sheet" }>;
type Scrap = Extract<StudyItem<ReadingAnchor>, { type: "scrap" }>;
type Confidence = Extract<StudyItem<ReadingAnchor>, { type: "confidence" }>;
type Ink = Extract<StudyItem<ReadingAnchor>, { type: "ink" }>;
// What the store gets, in this order, to take one step back and to put it on again.
type StudyStep = { undo: StudyItem[]; redo: StudyItem[] };
type Replay = "undo" | "redo";
type MarkEntry = Extract<ReadingResults["study"]["entries"][number], { type: "mark" }>;
const flattened = new Map<string, MarkEntry>();
// The study steps of one open document, newest last: as many as the app history lists for "study", or its Undo passes over one
// and takes back older work. Kept outside the component, which goes away with the last study view while the app history stays.
const studySteps: { document: string; undo: StudyStep[]; redo: StudyStep[] } = { document: "", undo: [], redo: [] };
// The steps this document can still take when its study views open again: opening another document in between cleared the app history.
function stepsLeft(document: string): Record<Replay, StudyStep[]> {
  if (studySteps.document !== document) return { undo: [], redo: [] };
  const { steps, at } = historyList(), undos = steps.slice(0, at).filter(step => step.owner === "study").length;
  const redos = steps.slice(at).filter(step => step.owner === "study").length;
  return { undo: studySteps.undo.slice(Math.max(0, studySteps.undo.length - undos)), redo: studySteps.redo.slice(Math.max(0, studySteps.redo.length - redos)) };
}
// The sheet writes under way, by vault. Sheets belong to the vault and each write waits for the disk, so the writes outlive the
// note that asked for them: a note opened meanwhile would take half moved sheets for the view the person chose, and a quit
// before they land would leave the rest unsaved.
const sheetMoves = new Map<string | null, Promise<unknown>>();
function sheetsMove(vault: string | null, turn: Promise<boolean>) {
  const moves: Promise<unknown> = Promise.allSettled([sheetMoves.get(vault), turn]).then(() => { if (sheetMoves.get(vault) === moves) sheetMoves.delete(vault); });
  sheetMoves.set(vault, moves);
  return turn;
}
async function sheetWritesIdle() {
  while (sheetMoves.size) await Promise.all([...sheetMoves.values()]);
}
if (typeof window === "object") window.desktop?.onGlassDrain?.(sheetWritesIdle);
const levels = ["Not rated", "Lost", "Shaky", "Solid"] as const;
const keyVerb: Readonly<Record<string, TutorVerb>> = { a: "answer", p: "propose", e: "explain", q: "quiz" };
const defaultSheets: Sheet[] = [
  { type: "sheet", id: "notes", name: "Notes", colour: "blue", order: 0, visible: true },
  { type: "sheet", id: "highlights", name: "Highlights", colour: "amber", order: 1, visible: true },
  { type: "sheet", id: "images", name: "Images", colour: "green", order: 2, visible: true },
  { type: "sheet", id: "tutor-answers", name: "Tutor answers", colour: "green", order: 3, visible: true },
  { type: "sheet", id: "proposals", name: "Proposals", colour: "rose", order: 4, visible: true },
  { type: "sheet", id: "doubts", name: "Doubts", colour: "rose", order: 5, visible: true },
  { type: "sheet", id: "exam", name: "Exam points", colour: "amber", order: 6, visible: true },
  { type: "sheet", id: "glossary", name: "Glossary", colour: "blue", order: 7, visible: true },
];

// One dot per paragraph: tucked behind a summary in the rail so long notes stay calm until opened, and a single row in the narrow strip.
const Understanding = memo(function Understanding({ paragraphs, confidence, busy, rate, hidden, compact }: {
  paragraphs: ReadingBlock[]; hidden: boolean; compact?: boolean; confidence: ReadonlyMap<number, Confidence>; busy: boolean; rate: RefObject<(block: ReadingBlock, level: ConfidenceLevel) => void>;
}) {
  const dots = <div className="study-confidence-dots">{paragraphs.map(block => {
    const level = confidence.get(block.line)?.level ?? 0;
    const label = t("Paragraph {{line}}: {{level}}", { line: block.line, level: t(levels[level]) });
    return <button type="button" key={block.line} data-confidence={level} title={label} aria-label={label} disabled={busy}
      onClick={() => rate.current(block, ((level + 1) % 4) as ConfidenceLevel)} />;
  })}</div>;
  if (compact) return <section className="study-confidence" aria-label={t("Understanding")} hidden={hidden}><strong>{t("Understanding")}</strong>{dots}</section>;
  return <details className="study-confidence" aria-label={t("Understanding")} hidden={hidden}>
    <summary><span>{t("Understanding")}</span></summary>
    {dots}
  </details>;
});
const emptyStudy: ReadingResults["study"] = { entries: [], locations: [] };
const pageScroller = ".writing-area > .document-editor:not([hidden]) .rich-scroller:not([hidden])";

function defaultTutorTarget(context: ReadingContext | undefined) {
  if (!context) return;
  const node = context.nodes[context.index];
  const paragraph = node?.kind === "paragraph_open" ? node : context.nodes.find(candidate => candidate.kind === "paragraph_open");
  const block = paragraph && readingBlocks(context).find(candidate => candidate.line === paragraph.line);
  return block && { ...block, quote: block.block.trim().slice(0, 240) };
}

// The Fold bar sits above the Study bar, whose rows wrap with the window: its real height, not a guess, keeps them apart.
function measureStudyBar(bar: HTMLDivElement | null) {
  const area = bar?.closest<HTMLElement>(".writing-area");
  if (!bar || !area) return;
  const measure = () => area.style.setProperty("--study-bar-height", `${bar.offsetHeight + (parseFloat(getComputedStyle(bar).marginBottom) || 0)}px`);
  const observer = new ResizeObserver(measure);
  observer.observe(bar);
  measure();
  return () => { observer.disconnect(); area.style.removeProperty("--study-bar-height"); };
}

const neverChanges = () => () => {};

export default function LearningMode({ id, content, editor, note, vault, saved, onDisk = saved, inOpenFolder = saved, scopePending = false, ready, rendered, sheetsRoot, canWrite, cleanVisible, pageOnly, layersOpen, studyBar, explodeSoon, onExplode, flattenSoon, onFlatten, onListening, scratch, cardsKind, fold, glass, toggleGlass, glassSaved, shared, reloadNote, tutor, askPayload, openCard, openSearchHit, openStudySource, openCitation, cards, closeCards, boardRequest, remoteMedia, openBoard, fill, onFilled, tutorRequest, recallTutor, followReference, notKept }: {
  id: string; content: string; editor(): EditorHandle | undefined; note?: string; vault: string | null; saved: boolean; onDisk?: boolean; inOpenFolder?: boolean; scopePending?: boolean; ready: boolean; rendered: boolean;
  sheetsRoot: HTMLElement | null; canWrite: boolean; openCard(target?: ReadingTarget, answer?: FlashcardPanel["answer"], highlights?: FlashcardPanel["highlights"]): void; openSearchHit(match: StudySearchMatch): Promise<boolean>; cards: ReactNode; closeCards?(): void;
  openStudySource(card: SrsCard): Promise<void>; openCitation(source: TutorSource): Promise<boolean>;
  followReference(url: string): void;
  // Says why a change to this note was refused, for one refused after another note has taken its place.
  notKept(reason: string): void;
  layersOpen: boolean; studyBar: { open: boolean; set(open: boolean): void }; explodeSoon: boolean; onExplode(open: boolean): void; flattenSoon: boolean; onFlatten(open: boolean, problem?: string): void; onListening(): () => void; scratch: ScratchSave | null;
  askPayload?(source: string): void;
  cleanVisible: boolean; pageOnly: { on: boolean; enter(): void; leave(): void }; cardsKind?: "cards" | "study"; fold: { open: boolean; stop: FoldStop | null; nextStop: FoldStop; toggle(): void; setStop?(stop: Stop): void; marks: FoldMarks; out: RefObject<FoldOut | null>; ladder: LadderState; percents?: (number | string)[] | null }; glass: boolean; toggleGlass?(): void; glassSaved: boolean; shared?: boolean; reloadNote?(): void | Promise<unknown>;
  boardRequest?: { note: string; magnet: string; at: number }; remoteMedia?: boolean;
  openBoard?(clips?: CanvasNode[], options?: { file?: string; note?: string; focusId?: string }): void;
  // A note board waiting to be filled from this page before it shows; line and focusId name the part or card to show.
  fill?: { note: string; line?: number; focusId?: string; at: number }; onFilled?(at: number, focusId?: string, problem?: string, silent?: boolean): void; tutorRequest?: { text: string; at: number };
  recallTutor: RefObject<LiveTutor["send"] | null>;
  tutor?: { open: boolean; root: HTMLElement | null; preferences: Preferences; configure(): void; show(): void; close(): void };
}) {
  const store = host.readingStore!;
  const [selection, select] = useState<StudySelection & { payloadSource?: string; edit?: WordsMenu["edit"] }>(), [draft, setDraft] = useState<string>();
  const [draftKind, setDraftKind] = useState<"note" | "doubt" | "ink">("note");
  const [study, setStudy] = useState(emptyStudy), [revision, invalidate] = useState(0);
  const historyKey = JSON.stringify([vault, note, id]);
  const [held, setHeld] = useState(() => { const { undo, redo } = stepsLeft(historyKey); return { undo: undo.length, redo: redo.length }; }), [picking, setPicking] = useState<Scrap>(), [peek, setPeek] = useState(false);
  const [activeSheet, setActiveSheet] = useState<string>();
  const [solo, setSolo] = useState<string>();
  const [searching, setSearching] = useState(false);
  const [dailyReading, setDailyReading] = useState<ReadingContext>();
  const [dragging, setDragging] = useState<string>();
  const bare = peek || pageOnly.on;
  const side = useRightPanel("study");
  // Closed until something new lands in the tray: a drag, a pick, or another loose scrap.
  const [sideClosedAt, setSideClosedAt] = useState<string>();
  // OM-171: one Send to menu on the selection; every send leaves an Undo for 8 s.
  const [sendMenu, setSendMenu] = useState(false), [sent, setSent] = useState<{ message: string; undo(): Promise<unknown> }>();
  const sendMenuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!sent) return;
    const timer = setTimeout(() => setSent(undefined), 8_000);
    return () => clearTimeout(timer);
  }, [sent]);
  const [remote, setRemote] = useState<{ url: URL; anchor: ReadingTarget | null; side: "left" | "right" }>();
  const [tutorDraft, setTutorDraft] = useState<TutorDraft>();
  const tutorOpen = tutor?.open ?? false;
  const [wasTutorOpen, setWasTutorOpen] = useState(tutorOpen);
  if (wasTutorOpen !== tutorOpen) {
    setWasTutorOpen(tutorOpen);
    if (!tutorOpen) setTutorDraft(undefined);
  }
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const popup = useRef<HTMLDivElement>(null), keyboardFocus = useRef(false);
  const opened = useRef<{ selection: typeof selection; above: boolean; left: number; top: number }>(undefined);
  useLayoutEffect(() => {
    const element = popup.current;
    if (!element || !selection) return;
    // The picked element's Change pill opens at the same spot, a frame later: the menu gives way to it.
    const place = () => {
      const trayTop = document.querySelector<HTMLElement>("[data-glass-tray]")?.getBoundingClientRect().top;
      const limit = trayTop && trayTop > 120 ? Math.min(window.innerHeight, trayTop - 6) : window.innerHeight;
      element.style.maxHeight = "";
      const height = element.offsetHeight, { box } = selection;
      // Below the words, else above, else beside them: a right click on the words must reach the words, not the menu.
      // The place is picked once, so a row that opens more rows stays under the pointer.
      if (opened.current?.selection !== selection) {
        const below = selection.y + 6 + height + 4 <= limit, above = !below && box.top - 6 - height >= 4;
        const beside = !below && !above && box.right + 6 + element.offsetWidth + 4 <= window.innerWidth;
        opened.current = { selection, above, left: beside ? box.right + 6 : selection.x, top: above ? box.top - 6 - height : selection.y + 6 };
      }
      const start = opened.current;
      element.style.left = `${Math.max(4, Math.min(start.left, window.innerWidth - element.offsetWidth - 4))}px`;
      const { left, right } = element.getBoundingClientRect();
      let top = Math.max(4, Math.min(start.above ? Math.max(start.top, box.top - 6 - height) : start.top, limit - height - 4));
      const pill = document.querySelector<HTMLElement>(".element-halo-pill:not([hidden])")?.getBoundingClientRect();
      if (pill && pill.left < right && pill.right > left && pill.top < top + height && pill.bottom > top) {
        const under = limit - pill.bottom - 6, over = pill.top - 10;
        // Neither side holds the whole menu: it takes the larger one and scrolls.
        if (under >= height || under > over) top = pill.bottom + 6;
        else top = Math.max(4, pill.top - 6 - height);
        const room = under >= height || under > over ? under : over;
        if (room < height) element.style.maxHeight = `${room}px`;
      }
      element.style.top = `${top}px`;
    };
    place();
    // Spelling suggestions arrive after the menu opens and make it taller.
    const grown = new ResizeObserver(place);
    grown.observe(element);
    window.addEventListener("resize", place);
    window.addEventListener("omarkie:element-pill", place);
    return () => { grown.disconnect(); window.removeEventListener("resize", place); window.removeEventListener("omarkie:element-pill", place); };
  });
  const pending = useRef({ queue: Promise.resolve(true), count: 0 });
  const studiedNodes = useRef<NonNullable<ReturnType<EditorHandle["readingContext"]>>["nodes"]>(undefined);
  const writable = useRef(canWrite);
  useLayoutEffect(() => {
    writable.current = canWrite;
    return () => { writable.current = false; };
  }, [canWrite]);
  const onScreen = useRef(false);
  useLayoutEffect(() => { onScreen.current = true; return () => { onScreen.current = false; }; }, []);
  const [tutorRoute, setTutorRoute] = useState<"local" | "payload">("local");
  // Background Tutor attachment follows the open vault so switching folders does not resurrect the old vault's bridge on an outside tab.
  const live = useLiveTutor(id, saved && !!tutor && (inOpenFolder || tutor.open), () => invalidate(value => value + 1), receiveTutor);
  const sendTutor = live?.send;
  useLayoutEffect(() => {
    recallTutor.current = sendTutor ?? null;
    return () => { recallTutor.current = null; };
  }, [recallTutor, sendTutor]);
  const getContext = useEffectEvent(editor);
  const [reading, setReading] = useState(() => ({ editor, ready, rendered, content, context: ready ? editor()?.readingContext() : undefined }));
  if (reading.editor !== editor || reading.ready !== ready || reading.rendered !== rendered || reading.content !== content) {
    setReading({ editor, ready, rendered, content, context: ready ? editor()?.readingContext() : undefined });
  }
  const { context } = reading;
  const paragraphs = useMemo(() => {
    if (!context) return [];
    const lines = new Set(context.nodes.filter(node => node.kind === "paragraph_open").map(node => node.line));
    return readingBlocks(context).filter(block => lines.has(block.line));
  }, [context]);
  // The read in flight, for a reader that must not work from the state before the reader's own last write.
  const studyRead = useRef<Promise<ReadingResults["study"] | undefined>>(undefined);
  // No revision has been read until the first read returns, however soon a key asks for the sheets.
  const [readRevision, setReadRevision] = useState(-1);
  const readBack = useRef<(() => void)[]>([]);
  useEffect(() => {
    studyRead.current = undefined;
    if (!saved || !ready) return;
    const context = getContext()?.readingContext();
    if (!context) return;
    let current = true;
    const read = store(id, { action: "study", blocks: readingBlocks(context) });
    studyRead.current = read.catch(() => undefined);
    void read.then(result => {
      if (current) { studiedNodes.current = context.nodes; setStudy(result); }
    }).catch(error => { if (current) setError(t(error.message)); }).finally(() => { if (current) setReadRevision(revision); });
    return () => { current = false; };
  }, [id, saved, ready, content, revision, store]);

  useEffect(() => {
    if (!saved || !note) return;
    return window.desktop?.onGlassChanged?.((event: { note?: string; action?: string; vault?: string } | undefined) => {
      if (event?.action !== "move" && event?.action !== "bring") return;
      if (event.vault && vault && event.vault !== vault) return;
      if (!event.note || event.note === note) invalidate(value => value + 1);
    });
  }, [saved, note, vault]);

  function dismiss(restore = false) {
    select(undefined); setDraft(undefined); setSendMenu(false);
    if (restore) editor()?.focus();
  }
  // False once another document's steps are held: a write that lands after the switch is no step of the document now open.
  function hold(undo: StudyStep[], redo: StudyStep[] = []) {
    if (studySteps.document !== historyKey) return false;
    Object.assign(studySteps, { undo, redo });
    setHeld({ undo: undo.length, redo: redo.length });
    return true;
  }
  function record(step: StudyStep, name?: string) {
    if (hold([...studySteps.undo, step])) didStep("study", name);
  }
  // Writes run one at a time, in call order: a write asked for while another is in flight waits its turn.
  // `replay` "quiet": a write the app makes for a preset, a workspace or a flatten's highlights, not a step the user took.
  function change(run: () => Promise<StudyStep | undefined>, focus = false, replay?: Replay | "quiet", name?: string) {
    pending.current.count += 1; setBusy(true);
    const turn = pending.current.queue.then(async () => {
      setError("");
      try {
        const step = await run();
        const { undo, redo } = studySteps;
        if (replay === "undo" || replay === "redo") {
          if (step && replay === "undo") { if (hold(undo.slice(0, -1), [...redo, step])) undidStep("study"); }
          else if (step && hold([...undo, step], redo.slice(0, -1))) redidStep("study");
        } else if (step && !replay) record(step, name);
        else if (hold(step ? [step] : [])) forgetSteps("study");
        setPicking(undefined);
        dismiss(focus);
        return true;
      } catch (err) {
        const reason = (err as Error).message;
        if (onScreen.current) setError(t(reason)); else notKept(reason);
        return false;
      }
      // After a failure too: a change of several items may have kept the first ones.
      finally { invalidate(value => value + 1); if (--pending.current.count === 0) setBusy(false); }
    });
    pending.current.queue = turn;
    return replay ? turn : stepComing("study", turn);
  }
  async function put(items: StudyItem[]) { for (const item of items) await store(id, { action: "put", item }); }
  function write(item: StudyItem, previous?: StudyItem, focus = false, quiet = false) {
    const turn = change(async () => {
      await put([item]);
      return previous && { undo: [previous], redo: [item] };
    }, focus, quiet ? "quiet" : undefined, studyStepName(item, previous));
    return item.type === "sheet" ? sheetsMove(vault, turn) : turn;
  }
  // One change for all of them: with a change per sheet, only the sheet being written would count as under way.
  function moveSheets(wanted: (sheet: Sheet) => boolean | undefined) {
    const undo = sheets.filter(sheet => (wanted(sheet) ?? sheet.visible) !== sheet.visible);
    const redo = undo.map(sheet => ({ ...sheet, visible: !sheet.visible }));
    return !undo.length || sheetsMove(vault, change(async () => { await put(redo); return { undo, redo }; }, false, "quiet"));
  }
  function anchorFor(block: HTMLElement, context: ReturnType<EditorHandle["readingContext"]>) {
    const node = context?.nodes.find(node => node.id === block.dataset.cid);
    const match = node && context && readingBlocks(context).find(candidate => candidate.line === node.line);
    return match && { ...match, quote: match.block.trim().slice(0, 240) };
  }

  const tutorParagraph = tutor && selection?.range && context?.nodes.some(node => node.line === selection.target.line &&
    node.kind === "paragraph_open" && node.source === selection.target.block);
  function tutorAt(anchor: ReadingTarget, verb: TutorVerb = "answer", text?: string, parent?: string) {
    if (!tutor) return;
    setTutorDraft({ anchor, verb, text, parent }); tutor.show(); dismiss();
  }
  function askTutor(verb: TutorVerb = "answer") { if (tutorParagraph && selection) tutorAt(selection.target, verb); }
  // Board clips arrive only after the user previewed them; the clip text is the whole context, and the
  // curtain still waits for an explicit send.
  const boardTutor = useRef(tutorRequest?.at);
  const openBoardTutor = useEffectEvent((text: string) => {
    tutorAt({ block: text, headings: [], line: 1, quote: text.trim().slice(0, 240) }, "answer");
  });
  useEffect(() => {
    if (!tutorRequest || tutorRequest.at === boardTutor.current) return;
    boardTutor.current = tutorRequest.at;
    openBoardTutor(tutorRequest.text.slice(0, 24_000));
  }, [tutorRequest]);
  const spreadBoard = () => { if (note) openBoard?.(undefined, { note }); };
  // The Board row in the Layers panel: this note's board, through the panel's reserved "board" row.
  const openBoardRef = useRef(openBoard);
  useLayoutEffect(() => { openBoardRef.current = openBoard; });
  useEffect(() => registerLayerRow("board", context => context.note && context.saved && host.canvas
    ? <BoardRow note={context.note} vault={context.vault} shortcut={context.shortcut} onSpread={() => openBoardRef.current?.(undefined, { note: context.note })} /> : null), []);
  // OM-169: a pinned sticky opens its card on the board.
  useEffect(() => {
    const open = (event: Event) => {
      const detail = (event as CustomEvent<{ note?: string; card?: string }>).detail;
      if (detail?.note && detail.note === note) openBoardRef.current?.(undefined, { note: detail.note, focusId: detail.card });
    };
    window.addEventListener(openBoardCardEvent, open);
    return () => window.removeEventListener(openBoardCardEvent, open);
  }, [note]);
  // Send to board: the card lands on this note's own board and shows beside the passage on the Board layer.
  function sendSelection(heading: boolean) {
    if (!selection || !note || !host.canvas) return;
    const { target } = selection;
    const card = heading ? { ...headingNode({ file: note, headings: target.headings }), [linkKey]: { file: note, layer: "text", kind: "heading", line: target.line } }
      : selectionCard({ file: note, quote: target.quote, line: target.line, headings: target.headings }, t("Snapshot"));
    void sendToBoard(vault, note, card).then(ids => setSent({ message: "Sent to the note board", undo: () => unsendFromBoard(note, ids) }),
      (failure: Error) => setError(t(failure.message)));
    dismiss();
  }
  function clipToBoard(heading: boolean) {
    if (!selection || !note || !openBoard) return;
    const { target } = selection;
    openBoard([heading ? headingNode({ file: note, headings: target.headings })
      : snapshotNode({ file: note, quote: target.quote, line: target.line, headings: target.headings }, t("Snapshot"))]);
    dismiss();
  }
  function saveTutorReply(reply: TutorReply) {
    const { id, anchor, verb, parent, text } = reply, body = resolveTutorCitations(reply.body, reply.sources);
    const kind = verb === "propose" ? "proposal" : verb === "exam" || verb === "quiz" ? "exam" : verb === "glossary" ? "gloss" : "answer";
    const sheet = kind === "proposal" ? "proposals" : kind === "exam" ? "exam" : kind === "gloss" ? "glossary" : "tutor-answers";
    const item = { id, type: "scrap", kind, sheet, anchor, body, ...(text?.trim() ? { question: text } : {}),
      folded: true, stackOf: parent ?? null, ...(kind === "proposal" ? { before: anchor.block } : {}) } as const;
    return write(item, { ...item, deleted: true });
  }
  async function receiveTutor(reply: TutorReply) {
    if (reply.verb === "study") {
      if (reply.pieces?.length) await runStudyUp({ tier: "agent", pieces: reply.pieces, run: reply.run, sentence: reply.text, by: live?.owner ?? undefined });
      return;
    }
    const replacement = reply.verb === "propose" ? reply.body : reply.replacement;
    if (replacement && replacement !== reply.anchor.block.trim()) {
      if (!safeProposal(replacement)) throw new Error("Tutor did not return a safe paragraph. Ask for a prose rewrite.");
      await saveTutorReply({ ...reply, id: crypto.randomUUID(), parent: undefined, body: replacement, verb: "propose" });
    }
    if (reply.confidence) await setConfidence(reply.anchor, reply.confidence);
    if (reply.verb === "quiz") await saveTutorReply(reply);
  }
  function addImages(local: ReturnType<typeof imageTransfer>["local"], anchor: ReadingTarget | null, side: "left" | "right") {
    void change(async () => {
      const undo: StudyItem[] = [], redo: StudyItem[] = [];
      for (const { name, image } of local) {
        let entry;
        try {
          entry = await store(id, { action: "putImage", name: name.trim().slice(0, 200) || t("图片"),
            bytes: await readImageBytes(image), id: crypto.randomUUID(), anchor, side, width: 240 });
        } catch (err) {
          if (redo.length) { invalidate(value => value + 1); record({ undo, redo }, "Add image"); }
          throw err;
        }
        if (entry.type === "scrap") { undo.push({ ...entry, deleted: true }); redo.push(entry); }
      }
      return redo.length ? { undo, redo } : undefined;
    }, false, undefined, "Add image");
  }
  function fetchImage() {
    if (!remote) return;
    const { url, anchor, side } = remote;
    setRemote(undefined);
    void change(async () => {
      const name = url.pathname.split("/").at(-1)?.slice(0, 200) || t("图片");
      const entry = await store(id, { action: "putImage", address: url.href, name, id: crypto.randomUUID(), anchor, side, width: 240 });
      return entry.type === "scrap" ? { undo: [{ ...entry, deleted: true }], redo: [entry] } : undefined;
    }, false, undefined, "Add image");
  }
  function move(scrap: Scrap, anchor: ReadingTarget | null, side?: "left" | "right") {
    const image = scrap.image && side ? { ...scrap.image, side } : scrap.image;
    void write({ ...scrap, anchor, image, stackOf: null, folded: false }, scrap);
  }
  const transfer = useEffectEvent((event: DragEvent | ClipboardEvent, data: DataTransfer) => {
    const target = event.target instanceof Element ? event.target : null;
    const surface = target?.closest(pageScroller)?.querySelector<HTMLElement>(".rich-document");
    const tray = target?.closest(".study-tray");
    const dragged = data.getData(scrapDrag);
    const stack = target?.closest<HTMLElement>(".study-scrap[data-scrap]:not([data-nested])")?.dataset.scrap;
    if (!surface && !(dragged && (tray || stack))) return;
    const x = "clientX" in event ? event.clientX : undefined;
    const context = editor()?.readingContext();
    const current = target?.closest<HTMLElement>(".rich-document > [data-cid]");
    let block: HTMLElement | undefined = current?.matches("p") && current.textContent?.trim() ? current : undefined;
    if (!block && surface && context) {
      const paragraphs = Array.from(surface.querySelectorAll<HTMLElement>(":scope > p[data-cid]")).filter(element => element.textContent?.trim());
      if ("clientY" in event) {
        const distance = (element: HTMLElement) => { const rect = element.getBoundingClientRect(); return Math.max(rect.top - event.clientY, event.clientY - rect.bottom, 0); };
        block = paragraphs.reduce<HTMLElement | undefined>((best, candidate) => !best || distance(candidate) < distance(best) ? candidate : best, undefined);
      } else block = paragraphs.find(element => element.dataset.cid === context.nodes[context.index]?.id) || paragraphs[0];
      block ??= current?.matches("h1,h2,h3,h4,h5,h6") ? current : undefined;
    }
    const anchor = block ? anchorFor(block, context) ?? null : null;
    const bounds = block?.getBoundingClientRect() ?? surface?.getBoundingClientRect();
    const side = bounds && x !== undefined && x < bounds.left + bounds.width / 2 ? "left" : "right";
    if (dragged) {
      event.preventDefault(); event.stopPropagation(); setDragging(undefined);
      const scrap = scraps.find(item => item.id === dragged);
      if (!scrap || busy || scrap.kind === "proposal") return;
      const parent = stack && scraps.find(item => item.id === stack && !item.image && item.kind !== "proposal");
      if (parent && !scrap.image && parent.id !== scrap.id && !children.has(scrap.id)) void write({ ...scrap, stackOf: parent.id }, scrap);
      else if (anchor || tray) move(scrap, anchor, side);
      return;
    }
    const { local, url } = imageTransfer(data);
    // With the glass on, pictures are glass magnets; Learning mode's own image scraps are legacy.
    if (glass && local.length) return;
    if (!local.length && !url) return;
    event.preventDefault(); event.stopPropagation();
    if (local.length) addImages(local, anchor, side);
    else if (url) {
      try {
        const address = new URL(url);
        if (address.protocol !== "https:" || address.username || address.password) throw new Error();
        setRemote({ url: address, anchor, side });
      } catch { setError(t("Use an HTTPS image or paste a copy.")); }
    }
  });
  const capture = useEffectEvent((surface: HTMLElement, keyboard: boolean, image?: HTMLImageElement, rightClick?: WordsMenu) => {
    if (rightClick && bare || draft !== undefined || picking || busy) return false;
    const current = editor(), next = current && readingSelection(current, surface, image);
    const payloadSource = askPayload && !image ? current?.selectionText(true) : undefined;
    if (!next || (!saved && !payloadSource)) return false;
    keyboardFocus.current = keyboard; select({ ...next, payloadSource, ...rightClick && { ...rightClick, box: { left: rightClick.x, right: rightClick.x, top: rightClick.y, bottom: rightClick.y } } }); setError("");
    return true;
  });
  const clearPointer = useEffectEvent((target: EventTarget | null) => {
    if (draft === undefined && target instanceof Node && !popup.current?.contains(target)) dismiss();
  });
  const onMoveTarget = useEffectEvent((target: EventTarget | null) => {
    if (!picking || busy || !(target instanceof Element)) return false;
    const block = target.closest<HTMLElement>(".document-editor:not([hidden]) .rich-document > [data-cid]");
    const context = block && editor()?.readingContext();
    if (!context) return false;
    const anchor = block && anchorFor(block, context);
    if (!anchor) return false;
    move(picking, anchor);
    return true;
  });
  const openDialog = () => document.querySelector('.utility-dialog, [role="dialog"]:not(dialog), dialog[open]');
  const handleExplodeKey = useEffectEvent((event: KeyboardEvent) => {
    // The board being opened answers Esc.
    if (filling) return;
    if (event.defaultPrevented || event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.target instanceof Element && event.target.closest('input:not([type="range"],[type="checkbox"],[type="radio"]),textarea,select,[contenteditable="true"],[role="dialog"],dialog')) return;
    // The view answers its own Esc; this one is for focus left on the page or a sidebar behind it.
    if (event.key === "Escape" && exploded !== undefined && !openDialog()) {
      event.preventDefault();
      closeExplode();
      return;
    }
    if (event.key.toLowerCase() !== "x") return;
    if (exploded !== undefined) {
      if (!openDialog()) { event.preventDefault(); closeExplode(); }
      return;
    }
    if (pageOnly.on || picking || selection || fold.open || cleanVisible || cards || !context || openDialog()) return;
    event.preventDefault();
    openExplode();
  });
  useEffect(() => {
    if (!ready) return;
    const onKey = (event: KeyboardEvent) => handleExplodeKey(event);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [ready]);
  const handleKeys = useEffectEvent((event: KeyboardEvent) => {
    if (event.isComposing || (event.target instanceof Element && event.target.closest('input:not([type="range"],[type="checkbox"],[type="radio"]),textarea,select,[contenteditable="true"]'))) return;
    if (event.key === "Escape" && picking) { setPicking(undefined); return; }
    if (event.key === "Escape" && selection && !event.defaultPrevented && !openDialog()) { event.preventDefault(); dismiss(); return; }
    if (pageOnly.on || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === "`") {
      if (cards || exploded !== undefined || fold.open || cleanVisible || openDialog()) return;
      setPeek(true);
      event.preventDefault();
    }
    else if (!picking && selection && !busy && exploded === undefined && !openDialog()) {
      const key = event.key.toLowerCase();
      if (key === "n" || key === "d" || key === "w") { event.preventDefault(); beginDraft(key === "n" ? "note" : key === "d" ? "doubt" : "ink"); }
      else if (key === "c") { event.preventDefault(); openCard(selection.target); dismiss(); }
      else if (/^[1-8]$/.test(key)) { event.preventDefault(); mark(highlightPresets[Number(key) - 1].id); }
      else if (Object.hasOwn(keyVerb, key) && tutorParagraph) { event.preventDefault(); askTutor(keyVerb[key]); }
    }
  });
  const allowsPayload = !!askPayload;
  useEffect(() => {
    if ((!saved && !allowsPayload) || !ready) return;
    const surface = (node: EventTarget | null) => {
      const parent = node instanceof Element ? node : node instanceof Node ? node.parentElement : null;
      const element = parent?.closest<HTMLElement>(".rich-document,.cm-content");
      return element?.closest(".writing-area > .document-editor:not([hidden])") ? element : null;
    };
    let released: number | undefined;
    const point = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest(".study-image")) return;
      if (event.button !== 0 || onMoveTarget(event.target)) return;
      const target = surface(event.target);
      const image = event.target instanceof HTMLImageElement ? event.target : undefined;
      // A press inside selected words unselects them on mouseup, which follows pointerup in the same task:
      // read any sooner, the menu would open for words that are no longer selected.
      if (target) released = window.setTimeout(() => capture(target, false, image));
    };
    const up = (event: KeyboardEvent) => {
      if (event.key === "`") { setPeek(false); return; }
      if (event.isComposing) return;
      const keyboard = event.altKey && event.key === "Enter";
      const target = surface(event.target) || (keyboard ? surface(window.getSelection()?.focusNode ?? null) : null);
      if (target && (keyboard || event.shiftKey && /^(Arrow|Home|End|Page)/.test(event.key)) && capture(target, keyboard) && keyboard) event.preventDefault();
    };
    const wordsMenu = (event: Event) => {
      const target = surface(event.target);
      if (target && capture(target, false, undefined, (event as CustomEvent<WordsMenu>).detail)) event.preventDefault();
    };
    const down = (event: KeyboardEvent) => { if (saved) handleKeys(event); };
    const dismiss = (event: PointerEvent) => { window.clearTimeout(released); clearPointer(event.target); };
    const blur = () => setPeek(false);
    const dragOver = (event: DragEvent) => {
      const types = event.dataTransfer?.types;
      if (!types || !(event.target instanceof Element)) return;
      const internal = types.includes(scrapDrag);
      if (internal ? !event.target.closest(`${pageScroller},.study-tray,.study-scrap`) :
        !event.target.closest(pageScroller) || !types.some(type => ["Files", "text/html", "text/uri-list"].includes(type))) return;
      event.preventDefault();
      event.dataTransfer!.dropEffect = internal ? "move" : "copy";
    };
    const drop = (event: DragEvent) => { if (event.dataTransfer) transfer(event, event.dataTransfer); };
    const paste = (event: ClipboardEvent) => { if (event.clipboardData) transfer(event, event.clipboardData); };
    const dragEnd = () => setDragging(undefined);
    // A fold line on the move opens the loose tray as a drop target; Fold view handles the drop.
    const dragStart = (event: DragEvent) => { if (event.dataTransfer?.types.includes(foldDragType)) setDragging(foldDragType); };
    if (saved) {
      document.addEventListener("dragover", dragOver, true);
      document.addEventListener("drop", drop, true);
      document.addEventListener("paste", paste, true);
      document.addEventListener("dragend", dragEnd);
      document.addEventListener("dragstart", dragStart);
    }
    document.addEventListener("omarkie:words-menu", wordsMenu);
    document.addEventListener("pointerup", point);
    document.addEventListener("pointerdown", dismiss, true);
    document.addEventListener("keyup", up);
    document.addEventListener("keydown", down);
    window.addEventListener("blur", blur);
    // Lazy chunk: these listeners exist only after it loads; mark readiness so tests cannot race the mount.
    document.documentElement.dataset.studySelection = "ready";
    return () => {
      window.clearTimeout(released);
      delete document.documentElement.dataset.studySelection;
      document.removeEventListener("omarkie:words-menu", wordsMenu); document.removeEventListener("pointerup", point); document.removeEventListener("pointerdown", dismiss, true);
      document.removeEventListener("keyup", up); document.removeEventListener("keydown", down);
      window.removeEventListener("blur", blur);
      document.removeEventListener("dragover", dragOver, true); document.removeEventListener("drop", drop, true);
      document.removeEventListener("paste", paste, true); document.removeEventListener("dragend", dragEnd); document.removeEventListener("dragstart", dragStart);
    };
  }, [saved, ready, allowsPayload]);
  useEffect(() => {
    if (!selection || !keyboardFocus.current) return;
    keyboardFocus.current = false;
    (popup.current?.querySelector<HTMLButtonElement>("[data-layer-action]:enabled") ?? popup.current?.querySelector<HTMLButtonElement>("button:enabled"))?.focus();
  }, [selection]);

  const sheets = useMemo(() => {
    const items = new Map(defaultSheets.map(sheet => [sheet.id, sheet]));
    for (const entry of study.entries) if (entry.type === "sheet") items.set(entry.id, entry);
    return [...items.values()].sort((a, b) => a.order - b.order);
  }, [study]);
  const sheetById = useMemo(() => new Map(sheets.map(sheet => [sheet.id, sheet])), [sheets]);
  const locations = useMemo(() => new Map(study.locations.map(({ id, line }) => [id, line])), [study]);
  const visibleSheet = useCallback((id: string) => solo ? solo === id : sheetById.get(id)?.visible === true, [solo, sheetById]);
  const scraps = study.entries.filter((entry): entry is Scrap & { document: string; at: string } => entry.type === "scrap" && visibleSheet(entry.sheet));
  const byId = new Map(scraps.map(scrap => [scrap.id, scrap]));
  const children = new Map<string, Scrap[]>();
  const roots: typeof scraps = [];
  for (const scrap of scraps) {
    const parent = scrap.stackOf && byId.get(scrap.stackOf);
    if (parent && !parent.stackOf) {
      const items = children.get(parent.id);
      if (items) items.push(scrap); else children.set(parent.id, [scrap]);
    } else roots.push(scrap);
  }
  const loose: typeof scraps = [];
  const byLine = new Map<number, { scraps: typeof scraps; images: typeof scraps; marks: StudyMark[] }>();
  function atLine(line: number) {
    let group = byLine.get(line);
    if (!group) byLine.set(line, group = { scraps: [], images: [], marks: [] });
    return group;
  }
  for (const scrap of roots) {
    const line = locations.get(scrap.id);
    if (!rendered || line == null) loose.push(scrap);
    else if (scrap.image) atLine(line).images.push(scrap);
    else atLine(line).scraps.push(scrap);
  }
  for (const entry of study.entries) if (entry.type === "mark" && visibleSheet(entry.sheet)) {
    const line = locations.get(entry.id);
    if (line != null) atLine(line).marks.push(entry);
  }
  // Flatten writes visible highlights as ==text==; the study marks it wrote are kept here so its Undo brings them back.
  const [flattenOpen, setFlattenOpen] = useState(false);
  const flattenMarks = study.entries.filter((entry): entry is MarkEntry => entry.type === "mark" && visibleSheet(entry.sheet) && !isCapture(entry));
  const flattenHighlights = flattenMarks.map(entry => ({ id: entry.id, quote: entry.anchor.quote, line: locations.get(entry.id) ?? entry.anchor.line }));
  const flattenKey = (id: string) => JSON.stringify([vault, note, id]);
  async function dropHighlights(ids: string[]) {
    for (const entry of flattenMarks.filter(item => ids.includes(item.id))) {
      flattened.set(flattenKey(entry.id), entry);
      await write({ ...entry, deleted: true }, entry, false, true);
    }
  }
  async function restoreHighlights(ids: string[]) {
    for (const id of ids) {
      const entry = flattened.get(flattenKey(id));
      if (!entry) continue;
      flattened.delete(flattenKey(id));
      await write(entry, { ...entry, deleted: true }, false, true);
    }
  }
  // Glass undo/redo of a flatten: its highlights come back or go again with it.
  const onFlattenHistory = useEffectEvent((detail: { note?: string; restore?: string[]; drop?: string[] }) => {
    if (detail.note !== note) return;
    if (detail.restore?.length) void restoreHighlights(detail.restore);
    if (detail.drop?.length) void dropHighlights(detail.drop);
  });
  useEffect(() => {
    const listen = (event: Event) => onFlattenHistory((event as CustomEvent).detail ?? {});
    window.addEventListener("omarkie:flatten-history", listen);
    return () => window.removeEventListener("omarkie:flatten-history", listen);
  }, []);
  function paragraphTarget(line: number): ReadingTarget | undefined {
    const current = editor()?.readingContext();
    const block = current && current.nodes.some(node => node.line === line && node.kind === "paragraph_open")
      ? readingBlocks(current).find(candidate => candidate.line === line) : undefined;
    return block && { ...block, quote: block.block.trim().slice(0, 240) };
  }
  // Exploded note: undefined closed, else the source line the reader was at when it opened.
  const [exploded, setExploded] = useState<number | null>();
  // A board asked for from elsewhere is filled from the same pages, laid out unseen.
  const filling = fill && fill.note === note ? fill : undefined, gathering = exploded !== undefined || !!filling;
  // Read stays up until its board shows, is refused or is called off.
  const [filledAt, setFilledAt] = useState(filling?.at);
  if (filledAt !== filling?.at) { setFilledAt(filling?.at); if (!filling) setExploded(undefined); }
  // Fold carries the same layers the page shows: with Draw on, or with only the Layers list open.
  const foldOpen = fold.open, foldGlass = foldOpen && (glass || layersOpen) && !!note, glassWanted = (foldGlass || gathering) && !!note;
  const magnetNote = glassWanted ? note : undefined;
  const [loadedMagnets, setLoadedMagnets] = useState<{ note?: string; values?: GlassMagnet[] }>(() => ({ note: magnetNote }));
  if (loadedMagnets.note !== magnetNote) setLoadedMagnets({ note: magnetNote });
  const magnets = loadedMagnets.values;
  useEffect(() => {
    if (!magnetNote) return;
    let current = true;
    const load = () => window.desktop?.glass?.<{ ok?: boolean; value?: { magnets?: GlassMagnet[] } } | null>({ note: magnetNote, ...(vault ? { vault } : {}), action: "list" })
      .then(reply => { if (current && reply?.ok) setLoadedMagnets({ note: magnetNote, values: reply.value?.magnets ?? [] }); }).catch(() => {});
    void load();
    const stop = window.desktop?.onGlassChanged?.((event: { note?: string; action?: string; vault?: string } | undefined) => {
      if (event?.vault && vault && event.vault !== vault) return;
      if (!event?.note || event.note === magnetNote) void load();
    });
    return () => { current = false; stop?.(); };
  }, [magnetNote, vault]);
  const glassList = useMemo(() => magnets ? glassMarks(magnets, context) : [], [magnets, context]);
  // Lines with a card on the note board ride Fold as board marks: kept through Takeaway, kept by Marks, counted on seams.
  const boardCards = useLinkedCards(foldOpen && note ? note : undefined);
  const boardList = useMemo(() => boardCards.map(({ node, link }): FoldMark => ({ id: `board:${node.id}`, kind: "magnet", line: link.line, type: "board", text: cardTitle(node) })), [boardCards]);
  // The note's cards, so the fold strip counts highlights still without one; read again when the card panel closes.
  const [noteCards, setNoteCards] = useState<StoredCard[]>();
  const cardsOpen = !!cards;
  useEffect(() => {
    if (!foldOpen || !saved || cardsOpen) return;
    let current = true;
    void store(id, { action: "list", types: ["card"] })
      .then(items => { if (current) setNoteCards(items.filter((item): item is StoredCard => item.type === "card")); }).catch(() => {});
    return () => { current = false; };
  }, [foldOpen, saved, cardsOpen, id, store]);
  const highlights = useMemo(() => study.entries.flatMap(entry => entry.type === "mark" && visibleSheet(entry.sheet) && !isCapture(entry) ? [entry.anchor] : []), [study.entries, visibleSheet]);
  const uncarded = useMemo(() => noteCards ? suggestCards(noteCards, highlights, [], "", () => "").length : 0, [noteCards, highlights]);
  // Fold view projects these marks onto its lines; it writes through `highlight` and `undo` only.
  const foldActions = useRef({ highlight: foldHighlight, undo: () => replayHistory("undo"), makeCards, growth: foldGrowth });
  foldActions.current = { highlight: foldHighlight, undo: () => replayHistory("undo"), makeCards, growth: foldGrowth };
  function makeCards() { openCard(undefined, undefined, highlights); }
  const published = useRef("");
  const highlightMark = (entry: Extract<typeof study.entries[number], { type: "mark" }>, lines = locations): FoldMark =>
    ({ id: entry.id, kind: "highlight", line: lines.get(entry.id) ?? null, colour: entry.colour, quote: entry.anchor.quote,
      occurrence: quoteOccurrence(entry.anchor.block, entry.anchor.quote, entry.start) });
  useEffect(() => {
    if (!foldOpen) return;
    const marks: FoldMark[] = [], doubts: FoldDoubt[] = [];
    for (const entry of study.entries) {
      if (entry.type === "mark" && visibleSheet(entry.sheet)) marks.push(highlightMark(entry));
      if (entry.type === "mark" && entry.sheet === "doubts" && visibleSheet(entry.sheet))
        doubts.push({ id: entry.id, line: locations.get(entry.id) ?? null, quote: entry.anchor.quote });
      else if (entry.type === "scrap" && entry.kind === "doubt" && visibleSheet(entry.sheet))
        doubts.push({ id: entry.id, line: entry.anchor ? locations.get(entry.id) ?? null : null, quote: entry.anchor?.quote, text: entry.body.trim() });
    }
    if (foldGlass) marks.push(...glassList);
    marks.push(...boardList);
    const undos = held.undo;
    const signature = JSON.stringify([marks, doubts, undos, uncarded]);
    if (signature === published.current) return;
    published.current = signature;
    fold.marks.set({
      marks, doubts, undos, uncarded,
      study: new Map([...byLine].filter(([, group]) => group.marks.length).map(([line, group]) => [line, group.marks])),
      highlight: (...args) => foldActions.current.highlight(...args), undo: () => foldActions.current.undo(), makeCards: () => foldActions.current.makeCards(),
      growth: () => foldActions.current.growth(),
    });
  });
  useEffect(() => () => { published.current = ""; fold.marks.set(emptyFoldMarks); }, [fold.marks]);
  useEffect(() => { if (!foldOpen) published.current = ""; }, [foldOpen]);
  // Exploded note: the page's parts plus the marks riding them (study highlights, Glass magnets).
  const explodeParts = useMemo(() => {
    if (!gathering || !context) return [];
    // Blocks floated on the page (Glass tiles moved off home) keep the place the reader gave them.
    const tiles = (magnets ?? []).flatMap(magnet => magnet.deleted ? [] : tileFromMagnet(magnet) ?? []).filter(tile => !tile.copy && (tile.dx || tile.dy));
    const blocks = tiles.length ? liveBlocks(context, document.createElement("div")) : [];
    const floats = new Map(tiles.length ? bulkReanchor(tiles.map(tile => ({ id: tile.id, anchor: tile.anchor })), blocks, indexBlocks(blocks))
      .flatMap(row => { const tile = tiles.find(item => item.id === row.id); return row.state === "tray" || row.line == null || !tile ? [] : [[row.line, { dx: tile.dx, dy: tile.dy }] as const]; }) : []);
    return context.nodes.flatMap(node => {
      const kind = partKind(node.kind, node.source), float = floats.get(node.line);
      return kind ? [{ cid: node.id, line: node.line, kind, source: node.source, ...(float ? { float } : {}) }] : [];
    });
  }, [gathering, context, magnets]);
  const explodeMarks: FoldMark[] = [];
  if (gathering) for (const entry of study.entries) if (entry.type === "mark" && visibleSheet(entry.sheet)) explodeMarks.push(highlightMark(entry));
  const explodeFound = !gathering ? [] : [...explodeMarks, ...glassList].flatMap(mark => artefactFrom(mark) ?? []);
  // Same artefacts, same array: the exploded view relays out only when one changes.
  const explodeKey = JSON.stringify(explodeFound);
  const [artefacts, setArtefacts] = useState(() => ({ key: explodeKey, items: explodeFound }));
  if (artefacts.key !== explodeKey) setArtefacts({ key: explodeKey, items: explodeFound });
  const explodeArtefacts = artefacts.items;
  const explodeLinks = useMemo<InkLinkInput[]>(() => {
    if (!gathering || !magnets?.length) return [];
    const sortedParts = [...explodeParts].sort((a, b) => a.line - b.line);
    const arrows = magnets.flatMap(magnet => magnet.deleted ? [] : arrowFromMagnet(magnet) ?? []);
    const ends = arrows.flatMap(arrow => [["from", arrow.from], ["to", arrow.to]] as const)
      .flatMap(([side, end], at) => end.kind === "element" ? [{ id: `${arrows[at >> 1].id}:${side}`, anchor: end.anchor }] : []);
    const blocks = liveBlocks(context, document.createElement("div"));
    const lines = new Map(bulkReanchor(ends, blocks, indexBlocks(blocks)).map(row => [row.id, row.state === "tray" ? null : row.line]));
    const resolveEnd = (end: ArrowEnd, key: string): string | undefined => {
      if (end.kind === "magnet") return `a:${end.magnet}`;
      const line = lines.get(key);
      if (line == null) return undefined;
      const owner = sortedParts.findLast(part => part.line <= line) ?? sortedParts[0];
      return owner ? `p:${owner.line}` : undefined;
    };
    const out: InkLinkInput[] = [];
    for (const arrow of arrows) {
      const from = resolveEnd(arrow.from, `${arrow.id}:from`), to = resolveEnd(arrow.to, `${arrow.id}:to`);
      if (from && to && from !== to) out.push({ id: arrow.id, from, to, ...(arrow.label ? { label: arrow.label } : {}), color: arrow.color });
    }
    return out;
  }, [gathering, magnets, explodeParts, context]);
  function openExplode() {
    const scroller = document.querySelector<HTMLElement>(".writing-area > .document-editor:not([hidden]) .rich-scroller:not([hidden])");
    const top = scroller?.getBoundingClientRect().top ?? 0;
    const block = scroller && [...scroller.querySelectorAll<HTMLElement>(".rich-document > [data-cid]")].find(element => element.getBoundingClientRect().bottom > top + 8);
    setExploded(context?.nodes.find(node => node.id === block?.dataset.cid)?.line ?? null);
  }
  const onExplodePress = useEffectEvent(() => { if (exploded === undefined) { if (context) openExplode(); } else closeExplode(); });
  const onExplodeWord = (event: DragEvent) => event.target instanceof Element && !!event.target.closest('[data-view="board"]');
  const onExcerptDrop = useEffectEvent((event: DragEvent) => {
    const raw = event.dataTransfer?.getData(foldDragType);
    if (!raw || !saved || !note || !window.desktop?.glass) return;
    try {
      const parsed = JSON.parse(raw) as { text?: string; line?: number };
      if (parsed.text?.trim()) { event.preventDefault(); pullDroppedExcerpt(parsed.text.trim(), parsed.line); }
    } catch { /* not a fold payload */ }
  });
  // The app shows the reason: Study may be on for this press alone, and then it closes with it.
  const onFlattenPress = useEffectEvent(() => { if (note && saved && glassSaved) setFlattenOpen(true); else onFlatten(false, t("Save the note before flattening.")); });
  useEffect(() => {
    const press = () => onExplodePress();
    window.addEventListener("omarkie:explode", press);
    // Words dragged out of Fold land on the Board word as an excerpt.
    const over = (event: DragEvent) => { if (onExplodeWord(event) && event.dataTransfer?.types.includes(foldDragType)) event.preventDefault(); };
    const drop = (event: DragEvent) => { if (onExplodeWord(event)) onExcerptDrop(event); };
    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    return () => { window.removeEventListener("dragover", over); window.removeEventListener("drop", drop); window.removeEventListener("omarkie:explode", press); };
  }, []);
  const explodeReady = explodeSoon && !!context;
  useEffect(() => { if (explodeReady) onExplodePress(); }, [explodeReady]);
  const isExploded = exploded !== undefined, reportExplode = useEffectEvent((open: boolean) => onExplode(open));
  useEffect(() => { if (isExploded) { reportExplode(true); return () => reportExplode(false); } }, [isExploded]);
  // Flatten takes the note's highlights once, as it opens, so it waits until its scope and highlights are read.
  const flattenReady = flattenSoon && !!context && !scopePending && (!saved || readRevision === revision);
  useEffect(() => {
    if (!flattenReady) return;
    const frame = requestAnimationFrame(() => onFlattenPress());
    return () => cancelAnimationFrame(frame);
  }, [flattenReady]);
  const reportFlatten = useEffectEvent((open: boolean) => onFlatten(open));
  useEffect(() => { if (flattenOpen) { reportFlatten(true); return () => reportFlatten(false); } }, [flattenOpen]);
  function closeExplode(line?: number) {
    setExploded(undefined);
    if (line != null) editor()?.jump(line);
  }
  // A heading of this note is shown inside Explode; a web address opens outside; anything else leaves Explode, as
  // following it from the page would.
  function followFromExplode(url: string) {
    if (url.startsWith("#")) {
      let id = url.slice(1);
      try { id = decodeURIComponent(id); } catch { /* keep raw fragment */ }
      return extractHeadings(content).find(heading => heading.id === id)?.line;
    }
    if (!/^(?:https?:|mailto:)/i.test(url)) closeExplode();
    followReference(url);
  }
  // OM-202: the piece stays on its words; Explode is a lens the reader opens by choice.
  async function pullExcerpt(target: ReadingTarget, open = false, pin: "excerpt" | "sticker" = "excerpt", start?: number) {
    const api = window.desktop?.glass;
    if (!api || !note || !saved) return;
    const quote = target.quote.trim();
    if (!quote) return;
    const magnet = `excerpt-${crypto.randomUUID().slice(0, 8)}`;
    try {
      const reply = await api({
        note,
        ...(vault ? { vault } : {}),
        action: "add",
        magnet,
        fields: { kind: "clip", title: "", text: quote, anchor: cardAnchor(target), pin,
          start: start ?? Math.max(0, target.block.indexOf(quote)) },
      });
      if (!reply?.ok) { setError(t(reply?.error ?? "Could not keep the line.")); return; }
      setSent({ message: "Pulled out as an excerpt", undo: async () => {
        const undone = await api({ note, ...(vault ? { vault } : {}), action: "delete", magnet });
        if (!undone?.ok) throw new Error(undone?.error ?? "Could not keep the line.");
      } });
      dismiss();
      if (open) setExploded(target.line);
    } catch (failure) {
      setError(t((failure as Error).message || "Could not keep the line."));
    }
  }
  function pullDroppedExcerpt(quote: string, line?: number) {
    const current = editor()?.readingContext();
    if (!current || !quote.trim()) return;
    const blocks = readingBlocks(current);
    const block = (line != null ? blocks.find(b => b.line === line) ?? blocks.findLast(b => b.line <= line) : undefined)
      ?? blocks.find(b => b.block.includes(quote.trim()));
    if (block) void pullExcerpt({ ...block, quote: quote.trim().slice(0, 240) }, true);
  }
  // Arrange: the pages fill the note's own board, which opens on the part or card in view.
  async function arrange(pages: ExplodeLayout, focused?: string) {
    if (!note || !filling) return;
    const line = filling.line, part = line === undefined ? focused : pages.parts.findLast(item => item.line <= line)?.id;
    let cards: Record<string, string> = {}, problem: string | undefined, silent = false;
    try { cards = await fillNoteBoard(note, pages); }
    catch (failure) { problem = t((failure as Error).message); silent = failure instanceof BoardSilent; }
    onFilled?.(filling.at, filling.focusId ?? (part ? cards[part] : undefined), problem, silent);
  }
  async function foldHighlight(line: number, endLine: number, quote: string, colour: SheetColour) {
    const current = editor()?.readingContext(), needle = squash(quote);
    if (!current || !saved || !needle) return false;
    const blocks = readingBlocks(current).filter(block => block.line >= line && block.line <= endLine);
    const block = blocks.find(candidate => squash(candidate.block).includes(needle)) ?? blocks[0];
    if (!block) return false;
    const start = Math.max(0, block.block.normalize("NFC").replace(/\s+/gu, " ").trimStart().indexOf(quote));
    const item = { type: "mark", id: crypto.randomUUID(), sheet: activeSheet ?? "highlights", anchor: { ...block, quote }, colour, start, end: start + quote.length } as const;
    return write(item, { ...item, deleted: true });
  }
  // Cómo creció: highlights from their study stamp; with the glass on, every magnet that ever stood
  // and the note's cards, each riding its magnet's line. Read-only.
  async function foldGrowth(): Promise<FoldGrowth | null> {
    const items: FoldGrowth["items"] = [];
    // A highlight made a moment ago is still on its way back from the store: the history is read once, so it waits for that.
    const fresh = await studyRead.current ?? study;
    const lines = fresh === study ? locations : new Map(fresh.locations.map(({ id, line }) => [id, line]));
    for (const entry of fresh.entries) if (entry.type === "mark" && visibleSheet(entry.sheet)) {
      const at = Date.parse(entry.at);
      if (Number.isFinite(at)) items.push({ mark: highlightMark(entry, lines), lives: [[at, null]] });
    }
    if (foldGlass && note) {
      type Reply = { ok?: boolean; value?: { magnets?: (GlassMagnet & { lives: Life[] })[]; cards?: GrowthCard[] } } | null | undefined;
      const reply: Reply = await window.desktop?.glass?.<Reply>({ note, ...(vault ? { vault } : {}), action: "growth" }).catch(() => null);
      if (!reply?.ok) return null;
      const magnets = reply.value?.magnets ?? [], lives = new Map(magnets.map(magnet => [magnet.id, magnet.lives]));
      const lines = new Map<string, number>();
      for (const mark of glassMarks(magnets.map(magnet => ({ ...magnet, deleted: false })), context)) {
        const id = mark.ink?.stroke ?? mark.id;
        if (mark.line !== null && !lines.has(id)) lines.set(id, mark.line);
        items.push({ mark, lives: lives.get(id) ?? [] });
      }
      for (const card of reply.value?.cards ?? [])
        items.push({ mark: { id: card.id, kind: "card", line: lines.get(card.magnet) ?? null, text: card.front }, lives: [[card.born, null]], weak: card.weak });
    }
    return { items, points: growthPoints(items) };
  }
  function replayHistory(direction: Replay) {
    if (!studySteps[direction].length) return Promise.resolve(false);
    return sheetsMove(vault, change(async () => {
      // Read at its turn: a write still on its way is the newest step by then.
      const step = studySteps[direction].at(-1);
      if (step) await put(step[direction]);
      return step;
    }, false, direction));
  }
  // The app history routes Undo and Redo here when a study step (a side note peeled off, a highlight) is the newest.
  const replayStep = useEffectEvent((direction: Replay) => studySteps[direction].length > 0 && replayHistory(direction).then(done => done || kept));
  useEffect(() => {
    if (studySteps.document !== historyKey) forgetSteps("study");
    Object.assign(studySteps, stepsLeft(historyKey), { document: historyKey });
    return ownHistory("study", { undo: () => replayStep("undo"), redo: () => replayStep("redo") });
  }, [historyKey]);
  useOneStep("send-study", sent, () => { const undo = sent?.undo; setSent(undefined); return undo?.().catch((failure: Error) => setError(t(failure.message))); });
  // Where Fold view can send a line: a card (or scrap) at its evidence, a study sheet, the loose tray.
  useEffect(() => {
    const out = fold.out;
    out.current = { send: sendFold, targets: () => saved ? [
      { kind: "page", id: "page", label: glass ? t("Card on the page") : t("Scrap on the page") },
      ...sheets.map(sheet => ({ kind: "sheet" as const, id: sheet.id, label: t(sheet.name) })),
      { kind: "tray", id: "tray", label: t("Loose scraps") },
    ] : [] };
    return () => { out.current = null; };
  });
  const confidence = useMemo(() => {
    const latest = new Map<number, Confidence & { at: string }>();
    for (const item of study.entries) {
      const line = locations.get(item.id);
      if (item.type !== "confidence" || line == null) continue;
      const previous = latest.get(line);
      if (!previous || item.at >= previous.at) latest.set(line, item);
    }
    return latest;
  }, [study, locations]);
  const ink = new Map<number, Ink[]>(), looseInk: Ink[] = [];
  for (const item of study.entries) {
    if (item.type !== "ink" || !visibleSheet(item.sheet)) continue;
    const line = locations.get(item.id);
    if (line == null || !rendered) looseInk.push(item);
    else { const notes = ink.get(line); if (notes) notes.push(item); else ink.set(line, [item]); atLine(line); }
  }
  const sideState = `${loose.length + looseInk.length}:${picking?.id ?? ""}:${dragging ?? ""}`;
  // The evidence block the line was cut from, as the page reads it now.
  function foldAnchor(payload: FoldPayload): ReadingTarget | null {
    const context = editor()?.readingContext();
    if (!context) return null;
    const blocks = readingBlocks(context);
    const block = blocks.find(item => item.line === payload.line) ?? blocks.find(item => item.line > payload.line && item.line <= payload.endLine)
      ?? blocks.findLast(item => item.line < payload.line);
    return block ? { ...block, quote: block.block.trim().slice(0, 240) } : null;
  }
  const sendFold = useEffectEvent(async (payload: FoldPayload, target: FoldTarget): Promise<FoldSent> => {
    if (!saved || payload.note !== (note ?? "")) throw new Error(t("Open Layers on a saved note to keep this line."));
    const anchor = foldAnchor(target.kind === "page" && target.at ? { ...payload, ...target.at } : payload);
    if (target.kind !== "tray" && !anchor) throw new Error(t("This line has no paragraph to pin to."));
    const api = window.desktop?.glass;
    if (target.kind === "page" && glass && api && note && anchor) {
      const magnet = newCardId();
      const reply = await api({ note, ...(vault ? { vault } : {}), action: "add", magnet, fields: {
        kind: "card", card: "fold", layer: "ai-cards", title: "", question: payload.text, answer: payload.quote, link: foldWikiLink(payload), stop: payload.stop,
        anchor: cardAnchor(anchor), x: 0, y: 0, w: 300, folded: false,
      } });
      if (!reply?.ok) throw new Error(reply?.error ?? t("Could not keep the line."));
      return { message: t("Card pinned beside line {{line}}", { line: anchor.line }), line: anchor.line, undo: async () => {
        const undone = await api({ note, ...(vault ? { vault } : {}), action: "delete", magnet });
        if (!undone?.ok) throw new Error(undone?.error ?? t("Could not keep the line."));
      } };
    }
    const sheet = target.kind === "sheet" ? target.id : activeSheet ?? "notes";
    const item = { type: "scrap", id: crypto.randomUUID(), sheet, kind: "evidence", anchor: target.kind === "tray" ? null : anchor,
      body: payload.text, question: payload.quote.length > 1000 ? `${payload.quote.slice(0, 999).toWellFormed()}…` : payload.quote, stackOf: null, folded: false } as const;
    if (!await write(item, { ...item, deleted: true })) throw new Error(t("Could not keep the line."));
    const name = t(sheetById.get(sheet)?.name ?? "Notes");
    return { message: target.kind === "tray" ? t("Added to loose scraps") : t("Added to {{sheet}}", { sheet: name }),
      line: item.anchor?.line, undo: async () => { if (!await write({ ...item, deleted: true })) throw new Error(t("Could not keep the line.")); } };
  });
  function setConfidence(anchor: ReadingTarget, level: ConfidenceLevel) {
    const previous = confidence.get(anchor.line);
    const item = { id: previous?.id ?? crypto.randomUUID(), type: "confidence", anchor, level } as const;
    return write(item, previous ?? { ...item, level: 0 });
  }

  function acceptProposal(scrap: Scrap) {
    void change(async () => {
      if (!editor() || !writable.current || !scrap.anchor || !scrap.before || !safeProposal(scrap.body)) throw new Error(t("当前不可编辑"));
      const stale = () => new Error(t("The paragraph changed. Ask for a new proposal."));
      // Any render rebuilds the editor handle, so read it after the disk check; a closed note has cleared `writable`.
      const target = !await host.check(id) && writable.current ? editor() : undefined;
      if (!target) throw stale();
      const current = target.readingContext(), source = target.markdown();
      if (!current) throw stale();
      const headings = JSON.stringify(scrap.anchor.headings);
      const matches = readingBlocks(current).filter(block => block.block === scrap.before &&
        JSON.stringify(block.headings.map(heading => heading.normalize("NFC").replace(/\s+/gu, " ").trim())) === headings);
      const paragraph = matches.length === 1 && matches[0].line === scrap.anchor.line
        ? current.nodes.find(node => node.line === matches[0].line && node.kind === "paragraph_open") : undefined;
      if (!paragraph) throw stale();
      const from = sourceOffset(source, paragraph.from), to = sourceOffset(source, paragraph.to - paragraph.from, from);
      const expected = source.slice(from, to);
      if (expected.replace(/\r\n?/g, "\n") !== scrap.before || !target.replaceRange(from, to, scrap.body, expected, true)) throw stale();
      await store(id, { action: "put", item: { ...scrap, deleted: true } });
      return undefined;
    }, true);
  }
  function proposalCard(scrap: Scrap) {
    return <section className="study-scrap tutor-proposal" aria-label={t("Edit proposal")} data-colour="rose" key={scrap.id}>
      <h3>{t("Edit proposal")}</h3>
      <ProposalDiff before={scrap.before!} after={scrap.body} />
      {scrap.question && <p>{scrap.question}</p>}
      <div className="study-actions">
        <button type="button" className="primary-button" disabled={busy || !canWrite} onClick={() => acceptProposal(scrap)}>{t("Accept into Markdown")}</button>
        <button type="button" disabled={busy} onClick={() => void write({ ...scrap, deleted: true }, scrap)}>{t("Reject")}</button>
      </div>
    </section>;
  }

  // `hidden`: the sheet this highlight brings back. One step holds both, or a Redo leaves the highlight on a sheet nobody sees.
  function mark(colour: SheetColour, words = selection, focus = true, hidden?: Sheet) {
    if (!words?.range || words.range.start >= words.range.end) return;
    const item = { type: "mark", id: crypto.randomUUID(), sheet: activeSheet ?? "highlights", anchor: words.target, colour, ...words.range } as const;
    const off = { ...item, deleted: true };
    return sheetsMove(vault, change(async () => {
      // Read at its turn: a drag just before this one may have brought the sheet back already, and that step owns its hiding.
      const last = studySteps.undo.flatMap(step => step.redo).findLast(entry => entry.type === "sheet" && entry.id === hidden?.id);
      const step: StudyStep = hidden && !(last?.type === "sheet" && last.visible)
        ? { undo: [off, hidden], redo: [{ ...hidden, visible: true }, item] } : { undo: [off], redo: [item] };
      await put(step.redo);
      return step;
    }, focus, undefined, studyStepName(item, off)));
  }
  // The Highlighter's words are read through the selection, as the menu reads them, so both save the same highlight.
  async function markWords(range: Range, colour: SheetColour, leaving = false) {
    if (!saved) return "Save the note first.";
    if (draft !== undefined) return "Finish the note you are writing first.";
    const current = editor(), native = window.getSelection();
    if (!current || !root || !native) return;
    const { anchorNode, anchorOffset, focusNode, focusOffset } = native;
    native.setBaseAndExtent(range.startContainer, range.startOffset, range.endContainer, range.endOffset);
    const words = readingSelection(current, root);
    if (anchorNode && focusNode) native.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset);
    else native.removeAllRanges();
    if (!words?.range) return "Those words cannot take a highlight.";
    const sheet = sheetById.get(activeSheet ?? "highlights");
    const unseen = sheet && !visibleSheet(sheet.id);
    if (unseen) setSolo(undefined);
    // The drag's own paint stays until the kept highlight is drawn, or the words would blink between the two.
    if (await mark(colour, words, false, unseen && !sheet.visible ? sheet : undefined) && !leaving) await new Promise<void>(done => { readBack.current.push(done); });
  }
  // OM-151: one capture = highlight + card + FSRS review item (same object, no copy).
  async function captureOne() {
    if (!selection?.range || selection.range.start >= selection.range.end) return;
    const target = selection.target;
    const draft = sourceDraft(target, t("[…]"), fallbackQuestion(target));
    const item = { type: "mark", id: crypto.randomUUID(), sheet: activeSheet ?? "highlights", anchor: target, colour: defaultHighlightColour, ...selection.range, front: draft.front } as const;
    if (await write(item, { ...item, deleted: true }, true)) window.dispatchEvent(new CustomEvent("omarkie:study-changed"));
  }
  function beginDraft(kind: typeof draftKind) { setDraftKind(kind); setDraft(""); }
  async function saveNote(check = false) {
    const body = draft?.trim(), anchor = selection?.target;
    if (!body || !anchor) return;
    const id = crypto.randomUUID();
    const item = draftKind === "ink" ? { type: "ink", id, sheet: activeSheet ?? "notes", anchor, from: anchor.quote, to: body } as const
      : { type: "scrap", id, sheet: activeSheet ?? (draftKind === "doubt" ? "doubts" : "notes"), kind: draftKind, anchor, body, stackOf: null, folded: false } as const;
    if (await write(item, { ...item, deleted: true }, !check) && check) tutorAt(anchor, "check", body);
  }
  // Scratchpad: the passage in view is the first block on screen that the reading model can anchor to.
  async function scratchSave({ kind, body }: ScratchSave) {
    if (!saved) { setError(t("请先打开文件夹并保存文档。")); return false; }
    const scroller = document.querySelector<HTMLElement>(pageScroller), context = editor()?.readingContext();
    const top = scroller?.getBoundingClientRect().top ?? 0;
    const blocks = scroller ? [...scroller.querySelectorAll<HTMLElement>(".rich-document > [data-cid]")].filter(element => element.getBoundingClientRect().bottom > top + 8) : [];
    const anchor = blocks.reduce<ReturnType<typeof anchorFor>>((found, block) => found ?? (block.textContent?.trim() ? anchorFor(block, context) : undefined), undefined);
    if (!anchor) { setError(t("Scroll to a paragraph first.")); return false; }
    const item = { type: "scrap", id: crypto.randomUUID(), sheet: kind === "doubt" ? "doubts" : activeSheet ?? "notes", kind, anchor, body, stackOf: null, folded: false } as const;
    return write(item, { ...item, deleted: true });
  }
  // The box is the app's own and opens before Study has loaded: a save reaches Study as a request, taken once.
  const takenScratch = useRef<ScratchSave | null>(null);
  const onScratch = useEffectEvent((request: ScratchSave) => { void scratchSave(request).then(request.done); });
  useEffect(() => {
    if (!scratch || scopePending || takenScratch.current === scratch) return;
    takenScratch.current = scratch;
    onScratch(scratch);
  }, [scratch, scopePending]);
  function drag(event: React.DragEvent, scrap: Scrap) {
    if (busy) { event.preventDefault(); return; }
    event.dataTransfer.setData(scrapDrag, scrap.id);
    event.dataTransfer.effectAllowed = "move";
    setDragging(scrap.id);
  }
  function acceptImage(scrap: Scrap, source: string) {
    const target = editor(), before = target?.markdown(), line = locations.get(scrap.id);
    if (!target || !scrap.image || before === undefined || !writable.current) return;
    if (!locationIsCurrent(scrap, line, target)) { setError(t("预览已过期，请重新预览后再应用。")); return; }
    const { side, width } = scrap.image;
    void change(async () => {
      const raw = atob(source.slice(source.indexOf(",") + 1));
      const bytes = Uint8Array.from(raw, character => character.charCodeAt(0));
      const relative = await host.importImage(id, bytes, scrap.body, { source: before });
      const offset = line == null ? before.length : sourceLines(before).offsets[line - 1];
      const eol = before.match(/\r\n|\r|\n/)?.[0] || "\n";
      const label = scrap.body.replace(/[\r\n\t]+/g, " ").replace(/[\\[\]]/g, "\\$&");
      const prefix = line == null && before ? eol.repeat(2) : "";
      const next = before.slice(0, offset) + `${prefix}![${label}](${relative}){width=${width} float=${side}}${eol.repeat(2)}` + before.slice(offset);
      if (!writable.current || !target.replaceRange(0, before.length, next, before, true)) throw new Error(t("预览已过期，请重新预览后再应用。"));
      await store(id, { action: "put", item: { ...scrap, deleted: true } });
      return undefined;
    });
  }
  function locationIsCurrent(scrap: Scrap, line: number | null | undefined, target: EditorHandle) {
    if (line == null) return !scrap.anchor;
    const context = target.readingContext();
    return !!context && context.nodes === studiedNodes.current;
  }
  function imageCard(scrap: Scrap, floating?: boolean) {
    return <StudyImage key={scrap.id} id={id} image={scrap.image!} name={scrap.body} busy={busy} floating={floating}
      drag={event => drag(event, scrap)} move={() => setPicking(scrap)}
      resize={width => void write({ ...scrap, image: { ...scrap.image!, width } }, scrap)}
      peel={() => void write({ ...scrap, deleted: true }, scrap)}
      accept={canWrite && (floating || !scrap.anchor) ? source => acceptImage(scrap, source) : undefined} />;
  }
  function scrapCard(scrap: Scrap, nested = false) {
    if (scrap.kind === "proposal") return proposalCard(scrap);
    // Keep Markdown in the store; show and announce the plain text.
    const plain = speechText(scrap.body) || scrap.body;
    const expanded = !scrap.folded || nested;
    const excerpt = expanded && scrap.kind === "evidence" && (scrap.question ?? scrap.anchor?.quote);
    const quote = excerpt ? speechText(excerpt) || excerpt : "";
    return <article className="study-scrap" key={scrap.id} data-scrap={scrap.id} data-nested={nested || undefined} data-colour={sheetById.get(scrap.sheet)?.colour} aria-label={plain}
      onKeyDown={event => { if (!busy && event.key === "Backspace" && event.target === event.currentTarget) { event.preventDefault(); void write({ ...scrap, deleted: true }, scrap); } }} tabIndex={0}>
      <header draggable={!busy} onDragStart={event => drag(event, scrap)}><strong>{t(sheetById.get(scrap.sheet)?.name ?? "Notes")}</strong>{!nested && <button type="button" onClick={() => void write({ ...scrap, folded: !scrap.folded }, scrap)} disabled={busy}>{t(scrap.folded ? "Unfold" : "Fold")}</button>}</header>
      {expanded && <>
        {scrap.kind === "evidence" ? <><p className="study-fold-line">{plain}</p>{quote && quote !== plain && <q>{quote}</q>}</> : <>
          {scrap.anchor && <q>{scrap.anchor.quote}</q>}
          {scrap.question && <p><strong>{scrap.question}</strong></p>}
          <p>{scrap.body}</p>
        </>}
        {scrap.anchor && tutor && (scrap.kind === "doubt" || scrap.kind === "answer") && <div className="study-actions">
          <button type="button" disabled={busy} onClick={() => tutorAt(scrap.anchor!, "simplify", scrap.body.slice(0, 760), scrap.stackOf ?? scrap.id)}>{t("Still lost")}</button>
          <button type="button" disabled={busy} onClick={() => void setConfidence(scrap.anchor!, 3)}>{t("Got it")}</button>
        </div>}
        <div className="study-actions">
          {rendered && <button type="button" disabled={busy} onClick={() => setPicking(scrap)}>{t("Move")}</button>}
          {picking && !picking.image && picking.id !== scrap.id && !nested && !children.has(picking.id) && <button type="button" disabled={busy} onClick={() => void write({ ...picking, stackOf: scrap.id }, picking)}>{t("Stack here")}</button>}
          {nested && <button type="button" disabled={busy} onClick={() => void write({ ...scrap, stackOf: null, folded: false }, scrap)}>{t("Unstack")}</button>}
          <button type="button" disabled={busy} onClick={() => void write({ ...scrap, deleted: true }, scrap)}>{t("Peel off")}</button>
        </div>
        {children.get(scrap.id)?.map(entry => scrapCard(entry, true))}
      </>}
      {!expanded && <p className="study-snippet">{scrap.kind === "evidence" ? plain : scrap.body}</p>}
    </article>;
  }
  function inkCard(item: Ink) {
    return <article className="study-scrap" key={item.id} data-colour="blue" aria-label={t("Correction on the sheet")}>
      <strong>{t("Correction on the sheet")}</strong>
      <ProposalDiff before={item.from} after={item.to} />
      <div className="study-actions">
        {tutor && <button type="button" onClick={() => tutorAt(item.anchor, "check", item.to)}>{t("Check correction")}</button>}
        <button type="button" disabled={busy} onClick={() => void write({ ...item, deleted: true }, item)}>{t("Peel off")}</button>
      </div>
    </article>;
  }
  const groups: StudyOverlay[] = [];
  if (!bare && rendered) for (const [line, { scraps, marks }] of byLine) if (scraps.length || marks.length || ink.has(line)) groups.push({
    line, marks, tabs: scraps.map(scrap => <button key={scrap.id} type="button" className="study-tab" draggable={!busy && scrap.kind !== "proposal"} onDragStart={event => drag(event, scrap)} data-colour={sheetById.get(scrap.sheet)?.colour}
      aria-label={t("Fold or unfold: {{note}}", { note: scrap.body })} title={scrap.body} aria-expanded={!scrap.folded} disabled={busy}
      onClick={() => void write({ ...scrap, folded: !scrap.folded }, scrap)}><StickyNote size={13} />{children.has(scrap.id) ? 1 + children.get(scrap.id)!.length : null}</button>),
    tucks: [...(ink.get(line) ?? []).map(inkCard), ...scraps.filter(scrap => !scrap.folded).map(scrap => scrapCard(scrap))],
  });
  // The page's own view hides it behind Fold and Clean in the same commit that draws this, so what drawing finds can be out of date.
  // The store hook looks again once the commit is in the document, and draws again when the page came or went.
  const root = useSyncExternalStore(neverChanges, () => context && rendered ? document.querySelector<HTMLElement>(".writing-area > .document-editor:not([hidden]) .rich-scroller:not([hidden]) > .rich-document") : null);
  const floats = !bare && root && context ? context.nodes.flatMap(node => {
    const images = byLine.get(node.line)?.images;
    return images?.length ? [{ blockId: node.id, content: images.map(scrap => imageCard(scrap, true)) }] : [];
  }) : [];
  const tutorTarget = useMemo(() => tutorOpen ? tutorDraft?.anchor ?? (context && defaultTutorTarget(editor()?.readingContext())) : undefined, [tutorOpen, tutorDraft, context, editor]);
  const canPropose = !!tutorTarget && context?.nodes.some(node => node.line === tutorTarget.line && node.kind === "paragraph_open" && node.source === tutorTarget.block) === true;
  const studyTarget = useMemo(() => tutorOpen && note && content.trim() ? { block: noteHead(content), headings: [], line: 1, quote: note.replace(/\.md$/i, "") } : undefined, [tutorOpen, note, content]);
  const tutorView = tutor?.open && tutor.root && createPortal(<TutorCurtain target={tutorTarget} studyTarget={studyTarget} draft={tutorDraft} preferences={tutor.preferences}
    configure={tutor.configure} close={tutor.close} editable={canWrite} canPropose={canPropose} pendingWrites={busy}
    live={live} localRoute={!!live && tutorRoute === "local"} setRoute={setTutorRoute}
    save={saveTutorReply} receive={receiveTutor} writeError={error}
    makeCard={reply => openCard(reply?.anchor ?? tutorTarget, reply ? { front: reply.text || reply.anchor.quote, back: reply.body } : undefined)}
    openSource={openCitation}
    proposals={scraps.filter(scrap => scrap.kind === "proposal").map(proposalCard)} />, tutor.root);
  // Edits row: every proposed rewrite (Tutor or Flatten's AI step) as a tracked change with Accept / Reject.
  const proposals = scraps.filter(scrap => scrap.kind === "proposal");
  const editsKey = proposals.map(scrap => scrap.id).join(" ");
  const edits = useRef({ card: proposalCard, proposals });
  useLayoutEffect(() => { edits.current = { card: proposalCard, proposals }; });
  useEffect(() => {
    if (!saved || !editsKey) return;
    const count = editsKey.split(" ").length;
    return registerLayerRow("edits", () => <section className="glass-layer-row glass-layer-edits" data-layer-row="edits"
      aria-label={t("Edits layer, {{count}} tracked changes", { count })}>
      <header title={t("Edits: rewrites waiting for you. Accept writes one into the Markdown; Reject drops it.")}>
        <PencilLine size={14} aria-hidden="true" /><span className="glass-layer-name">{t("Edits")}</span><small>{count || ""}</small>
      </header>
      {edits.current.proposals.map(scrap => edits.current.card(scrap))}
    </section>);
  }, [saved, editsKey, busy, canWrite]);
  const counts = new Map<string, number>();
  for (const item of study.entries) if ("sheet" in item) counts.set(item.sheet, (counts.get(item.sheet) ?? 0) + 1);
  const studyCounts: Partial<Record<GlassLayerId, number>> = {};
  for (const [sheet, count] of counts) { const layer = studySheetLayer(sheet); studyCounts[layer] = (studyCounts[layer] ?? 0) + count; }
  const keyOf = (action: string) => { const command = commandsByAction.get(action); return command ? shortcutLabel(commandKey(command)) : ""; };
  const shownStop = fold.open ? fold.stop : fold.nextStop;
  const foldLabel = shownStop === null ? t("Too short to fold") : stopLabel(shownStop);
  const foldButton = <button type="button" className="fold-toggle" aria-pressed={fold.open} onClick={fold.toggle}
    aria-label={`${t("Fold view")}: ${foldLabel}`} title={`${t("Fold: show a shorter version of the note at the chosen level.")} (${keyOf("fold")})`}><FoldVertical size={14} aria-hidden="true" /><span>{shownStop === null ? foldLabel : t("Shorten")}</span></button>;
  const foldHints: Record<Stop, string> = {
    full: "Every line, as written.",
    brief: "Every line, in fewer words.",
    key: "The key points of the note.",
    takeaway: "The main takeaways.",
    topic: "One line per topic.",
  };
  const levelStop = shownStop && shownStop !== "estudio" ? shownStop : undefined;
  const foldLevel = fold.setStop && levelStop && <label className="study-bar-level" title={t("The level Fold opens at and shows now.")}>
    <select aria-label={t("Shorten to")} value={levelStop} onChange={event => fold.setStop?.(event.target.value as Stop)}>
      {STOPS.map(stop => <option key={stop} value={stop}>{stopLabel(stop)}</option>)}
    </select>
  </label>;
  const row = foldRowState(fold.ladder);
  const routeAgent = fold.ladder.state?.route.agent;
  const routeText = row.route === "agent" ? routeAgent ?? t("Local agent") : row.route === "payload" ? t("Payload") : t("This computer");
  const stateText = row.state === "writing" ? row.total ? t("Writing · {{done}}/{{total}}", { done: row.done, total: row.total }) : t("Writing model fold…")
    : row.state === "stale" ? t("Some sections changed") : t("local");
  const foldStatus = <span className="rail-fold-status" data-fold-stop={shownStop ?? "none"} data-fold-route={row.route} data-fold-age={row.age} data-fold-state={row.state}>
    {!levelStop && shownStop && <span className="rail-fold-stop">{stopLabel(shownStop)}</span>}
    <span className="rail-fold-route" title={t("Where the model fold is written.")}>{routeText}</span>
    <span className="rail-fold-age" role="img" title={row.age === "stale" ? t("Source changed") : t("Up to date")} aria-label={row.age === "stale" ? t("Source changed") : t("Up to date")} />
    <span className="rail-fold-state">{stateText}</span>
  </span>;
  const flattenButton = saved && note && window.desktop?.glass && <button type="button" className="layers-flatten" aria-pressed={flattenOpen} data-glass-flatten-open
    disabled={!glassSaved} onClick={() => setFlattenOpen(value => !value)}
    title={t(glassSaved ? "Flatten: write the Glass marks into the Markdown as one reviewed diff." : "Save the note before flattening.")}><Layers2 size={13} aria-hidden="true" /><span>{t("Flatten")}</span></button>;
  const writingArea = exploded !== undefined || filling && context ? document.querySelector<HTMLElement>(".writing-area") : null;
  async function activateSheet(sheet: Sheet) {
    if (!sheet.visible && !await write({ ...sheet, visible: true }, sheet)) return;
    setSolo(undefined);
    setActiveSheet(sheet.id);
  }
  const sheetsShown = sheets.some(sheet => sheet.visible);
  function showSheets(visible: boolean) {
    setSolo(undefined);
    void moveSheets(() => visible);
  }
  // One click sets Fold, study sheets and Glass together; a second click goes back to the view before it.
  // Reader is the exception: it hides everything and changes nothing.
  type Preset = "clean" | "study" | "annotate";
  const layerPreset = (): Preset | null => {
    // A note too short to fold has no level: Study still counts as on there.
    if (fold.open && (fold.stop === "key" || fold.stop === null) && (sheetsShown || !sheets.length) && !glass) return "study";
    if (!fold.open && !sheetsShown && glass) return "annotate";
    return null;
  };
  const viewScope = glassScope(vault, note);
  const [initialBefore] = useState(() => viewScope ? readViewBefore(viewScope) : null);
  const beforePreset = useRef<ViewBefore | null>(initialBefore);
  function keepViewBefore(next: ViewBefore | null) {
    beforePreset.current = next;
    if (viewScope) saveViewBefore(viewScope, next);
  }
  // Going from one preset or mix straight to another keeps the view the first one started from.
  function rememberView(by: ViewBefore["by"]) {
    const before = beforePreset.current;
    const chained = before && (typeof before.by === "number" ? workspaceOn(workspaces[before.by]) : layerPreset() === before.by);
    keepViewBefore(chained ? { ...before, by } : { workspace: captureWorkspace(""), stop: fold.nextStop, by });
  }
  function restoreView() {
    const before = beforePreset.current;
    keepViewBefore(null);
    if (!before) {
      if (fold.open) fold.toggle();
      if (glass) toggleGlass?.();
      if (saved && (solo || sheets.some(sheet => !sheet.visible))) showSheets(true);
      return;
    }
    void applyWorkspace(before.workspace);
    if (!before.workspace.fold.open && before.stop !== "estudio") fold.setStop?.(before.stop);
  }
  function pressPreset(next: Preset) {
    if (next === "clean") {
      if (pageOnly.on) { pageOnly.leave(); return; }
      if (exploded !== undefined) closeExplode();
      dismiss();
      pageOnly.enter();
      return;
    }
    pageOnly.leave();
    if (layerPreset() !== next) { rememberView(next); applyPreset(next); return; }
    if (!pageOnly.on) restoreView();
  }
  function pressWorkspace(slot: number, chosen: Workspace) {
    pageOnly.leave();
    if (!workspaceOn(chosen)) { rememberView(slot); void applyWorkspace(chosen); }
    else if (!pageOnly.on) restoreView();
  }
  function applyPreset(next: "study" | "annotate") {
    const wantFold = next === "study";
    if (wantFold && !fold.open) fold.toggle();
    if (wantFold) { fold.setStop?.("key"); studyBar.set(true); }
    if (!wantFold && fold.open) fold.toggle();
    if (glass !== (next === "annotate")) toggleGlass?.();
    if (saved && sheetsShown !== wantFold) showSheets(wantFold);
  }
  // Workspaces: digits 1 to 3 are the presets, 4 to 9 the Custom mixes saved under a name.
  const [workspaces, setWorkspaces] = useState(readWorkspaces);
  const [savingWorkspace, setSavingWorkspace] = useState<{ name: string; slot: number } | null>(null);
  useEffect(() => {
    const reload = () => setWorkspaces(readWorkspaces());
    window.addEventListener("omarkie:workspaces-changed", reload);
    return () => window.removeEventListener("omarkie:workspaces-changed", reload);
  }, []);
  function captureWorkspace(name: string): Workspace {
    const scope = glassScope(vault, note), layers = readGlassLayers();
    const own = !!scope && layers.note === scope;
    return {
      name, fold: { open: fold.open, stop: fold.open ? fold.stop : null }, sheets: Object.fromEntries(sheets.map(sheet => [sheet.id, sheet.visible])), sheetSolo: solo,
      glass: !!glass, layers: { visible: own ? Object.fromEntries(Object.entries(layers.layers).map(([id, layer]) => [id, layer.visible])) : {}, solo: own ? layers.solo : undefined },
    };
  }
  function workspaceOn(workspace: Workspace | undefined) {
    if (!workspace || workspace.fold.open !== fold.open || workspace.glass !== !!glass || workspace.sheetSolo !== solo) return false;
    // A level that applying the mix cannot set (short note, Study cases) does not count against it.
    if (fold.open && fold.stop && workspace.fold.stop && workspace.fold.stop !== "estudio" && workspace.fold.stop !== fold.stop) return false;
    if (sheets.some(sheet => (workspace.sheets[sheet.id] ?? sheet.visible) !== sheet.visible)) return false;
    if (!glass) return true;
    const { visible, solo: layerSolo } = captureWorkspace("").layers;
    return workspace.layers.solo === layerSolo && Object.entries(workspace.layers.visible).every(([layer, shown]) => (visible[layer] ?? shown) === shown);
  }
  async function applyWorkspace(next: Workspace) {
    if (fold.open !== next.fold.open) fold.toggle();
    if (next.fold.open && next.fold.stop && next.fold.stop !== "estudio") fold.setStop?.(next.fold.stop);
    if (glass !== next.glass) toggleGlass?.();
    if (next.glass) queueLayerRestore(next.layers);
    if (saved && !await moveSheets(sheet => next.sheets[sheet.id])) return;
    setSolo(next.sheetSolo && sheets.some(sheet => sheet.id === next.sheetSolo) ? next.sheetSolo : undefined);
  }
  const startSavingWorkspace = () => setSavingWorkspace({ name: "", slot: workspaceSlots.find(slot => !workspaces[slot]) ?? workspaceSlots[0] });
  const waitingWorkspace = useRef<string | null>(null);
  const [earlierMoves, setEarlierMoves] = useState(() => sheetMoves.get(vault));
  useEffect(() => {
    let current = true;
    void earlierMoves?.then(() => { if (current) { setEarlierMoves(undefined); invalidate(value => value + 1); } });
    return () => { current = false; };
  }, [earlierMoves]);
  const sheetsMoving = busy || saved && (!!earlierMoves || !ready || readRevision !== revision);
  useEffect(() => { if (!sheetsMoving) for (const done of readBack.current.splice(0)) done(); }, [sheetsMoving]);
  const onWorkspace = useEffectEvent((action: string) => {
    if (action === "workspace-save") {
      startSavingWorkspace();
      return;
    }
    const digit = Number(/^workspace-([1-9])$/.exec(action)?.[1]);
    // Reader only hides: it never waits for sheets still being saved.
    if (!digit) return;
    // The last key pressed while a write is still under way runs once the sheets it changed are read back: before that,
    // the view to return to would be remembered half changed.
    waitingWorkspace.current = sheetsMoving && digit !== 1 ? action : null;
    if (waitingWorkspace.current) return;
    if (digit <= 3) { pressPreset((["clean", "study", "annotate"] as const)[digit - 1]); return; }
    const chosen = workspaces[digit];
    if (chosen) pressWorkspace(digit, chosen);
    else setError(t("No workspace on {{digit}} yet. Save one first.", { digit }));
  });
  useEffect(() => {
    const listen = (event: Event) => onWorkspace((event as CustomEvent<string>).detail);
    window.addEventListener("omarkie:workspace", listen);
    return () => window.removeEventListener("omarkie:workspace", listen);
  }, []);
  useEffect(() => { if (!sheetsMoving && waitingWorkspace.current) onWorkspace(waitingWorkspace.current); }, [sheetsMoving]);
  // After the effect that listens for the workspace keys: the app sends one that waited as soon as it hears this.
  const listening = useEffectEvent(() => onListening());
  useEffect(() => listening(), []);
  const workspaceDialog = savingWorkspace && <Dialog title={t("Save workspace")} close={() => setSavingWorkspace(null)}>
    <form className="workspace-save" data-workspace-form onSubmit={event => {
      event.preventDefault();
      const name = savingWorkspace.name.trim().slice(0, 40);
      if (!name) return;
      saveWorkspace(savingWorkspace.slot, captureWorkspace(name));
      setSavingWorkspace(null);
    }}>
      <label>{t("Name")}<input autoFocus value={savingWorkspace.name} maxLength={40} data-workspace-name
        onChange={event => setSavingWorkspace(current => current && { ...current, name: event.target.value })} /></label>
      <label>{t("Key")}<select value={savingWorkspace.slot} data-workspace-slot
        onChange={event => setSavingWorkspace(current => current && { ...current, slot: Number(event.target.value) })}>
        {workspaceSlots.map(slot => <option key={slot} value={slot}>{`${shortcutLabel(`Mod-Alt-${slot}`)}${workspaces[slot] ? ` · ${workspaces[slot]!.name}` : ""}`}</option>)}
      </select></label>
      <div className="study-actions"><button type="button" onClick={() => setSavingWorkspace(null)}>{t("取消")}</button>
        <button type="submit" disabled={!savingWorkspace.name.trim()}>{workspaces[savingWorkspace.slot] ? t("Replace {{name}}", { name: workspaces[savingWorkspace.slot]!.name }) : t("Save")}</button></div>
    </form>
  </Dialog>;
  // An empty sheet stays out of the list until it is asked for, or new notes go to it.
  const [emptySheets, setEmptySheets] = useState(false);
  const currentSheet = activeSheet ?? "notes";
  const listed = sheets.filter(sheet => emptySheets || counts.get(sheet.id) || currentSheet === sheet.id && activeSheet);
  const hiddenSheets = sheets.length - listed.length;
  function pickSheet(sheet: Sheet) {
    if (solo === sheet.id) { setSolo(undefined); setActiveSheet("notes"); return; }
    void activateSheet(sheet).then(() => setSolo(sheet.id));
  }
  const sheetRows = saved && <>
    {listed.map(sheet => <li key={sheet.id} className="study-sheet-row" data-fold-drop="sheet" data-sheet={sheet.id} data-colour={sheet.colour} data-empty={!counts.get(sheet.id) || undefined} data-front={solo === sheet.id || undefined}>
      <button type="button" className="study-sheet-eye" aria-pressed={visibleSheet(sheet.id)} data-solo={solo === sheet.id || undefined} disabled={busy}
        aria-label={t(visibleSheet(sheet.id) ? "Hide {{layer}} layer" : "Show {{layer}} layer", { layer: t(sheet.name) })} title={t("Show or hide this sheet. Alt-click: show only this sheet.")}
        onClick={event => {
          if (event.altKey) { setSolo(value => value === sheet.id ? undefined : sheet.id); return; }
          setSolo(undefined); void write({ ...sheet, visible: !sheet.visible }, sheet);
        }}>{visibleSheet(sheet.id) ? <Eye size={14} aria-hidden="true" /> : <EyeOff size={14} aria-hidden="true" />}</button>
      <button type="button" className="study-sheet" aria-pressed={solo === sheet.id} disabled={busy} title={t("Show only this layer; new notes go here. Press again to show all.")} onClick={() => pickSheet(sheet)}>
        <span className="study-swatch" /><span className="study-sheet-name">{t(sheet.name)}</span></button>
      <small aria-hidden="true">{counts.get(sheet.id) || ""}</small>
      <button type="button" className="study-sheet-pencil" aria-label={`${t("当前图层")}: ${t(sheet.name)}`} aria-pressed={currentSheet === sheet.id} disabled={busy} title={t("Pencil: new study notes go on this sheet.")}
        onClick={() => void activateSheet(activeSheet === sheet.id && sheets.find(item => item.id === "notes") || sheet)}><PencilLine size={13} aria-hidden="true" /></button>
    </li>)}
    {(hiddenSheets > 0 || emptySheets) && <li className="study-sheets-empty"><button type="button" data-empty-sheets aria-expanded={emptySheets} onClick={() => setEmptySheets(open => !open)}>
      {emptySheets ? t("Hide empty study sheets") : t("Empty study sheets ({{count}})", { count: hiddenSheets })}</button><HelpButton topic="sheets" /></li>}
  </>;
  // A cards sheet behind the Tutor or folded to its strip is not on screen: the button shows it instead of closing it.
  const cardsShown = tutor?.open || side.folded ? undefined : cardsKind;
  function pressCards(kind: "study" | "cards") {
    if (cardsShown === kind) { closeCards?.(); return; }
    side.unfold();
    if (cardsKind === kind && !tutor?.open) return;
    if (kind === "study") window.dispatchEvent(new CustomEvent("omarkie:study-open", { detail: { start: "auto" } }));
    else openCard();
  }
  const [more, setMore] = useState(false);
  const moreBox = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!more) return;
    const outside = (event: PointerEvent) => { if (event.target instanceof Node && !moreBox.current?.contains(event.target) && !(event.target instanceof Element && event.target.closest(".help-pop"))) setMore(false); };
    window.addEventListener("pointerdown", outside, true);
    return () => window.removeEventListener("pointerdown", outside, true);
  }, [more]);
  // The list closes with the press: the window it opens gives focus back to More, which is still on screen.
  const moreItem = (run: () => void) => () => { moreBox.current?.querySelector<HTMLElement>("[data-study-more]")?.focus(); setMore(false); run(); };
  const rate = useRef<(block: ReadingBlock, level: ConfidenceLevel) => void>(() => {});
  useLayoutEffect(() => {
    rate.current = (block, level) => {
      editor()?.jump(block.line);
      void setConfidence({ ...block, quote: block.block.trim().slice(0, 240) }, level);
    };
  });
  const understanding = !!paragraphs.length && <Understanding paragraphs={paragraphs} confidence={confidence} busy={busy} rate={rate} hidden={peek} />;
  const barOpen = studyBar.open;
  const studyTools = barOpen && <div ref={measureStudyBar} className="study-bar" data-study-bar data-fold={fold.open || undefined} onKeyDown={event => {
    // React also hands over keys pressed in windows opened from the bar: those close themselves only.
    if (event.key !== "Escape" || event.defaultPrevented || !event.currentTarget.contains(event.target as Node)) return;
    event.preventDefault(); event.stopPropagation();
    if (more) setMore(false);
    else { if (fold.open) fold.toggle(); studyBar.set(false); }
  }}>
    {fold.open && <div className="study-bar-fold">{foldStatus}
      {levelStop && <small className="rail-fold-hint">{t(foldHints[levelStop])}
        {fold.percents && <> <span data-fold-hint-percent>{t("{{percent}}% of the words.", { percent: fold.percents[STOPS.indexOf(levelStop)] })}</span></>}</small>}
    </div>}
    <div className="study-bar-row" role="toolbar" aria-label={t("Study")}>
      {saved && <>
        <button type="button" data-study-open aria-pressed={cardsShown === "study"} title={t("Study: Make → Quiz → Grade → Review in one place. Starts the quiz when this note has cards.")}
          onClick={() => pressCards("study")}><GraduationCap size={15} aria-hidden="true" /><span>{t("Quiz", { context: "view" })}</span></button>
        <button type="button" data-open-cards aria-pressed={cardsShown === "cards"} onClick={() => pressCards("cards")}><SquareStack size={15} aria-hidden="true" /><span>{t("Cards")}</span></button>
        <StudyQueue note={note} vault={vault} openSource={openStudySource} />
        <span className="study-bar-gap" aria-hidden="true" />
      </>}
      {foldButton}{foldLevel}<HelpButton topic="fold" />
      {saved && <div className="study-bar-more" ref={moreBox}>
        <button type="button" data-study-more aria-expanded={more} onClick={() => setMore(open => !open)}><Ellipsis size={15} aria-hidden="true" /><span>{t("More")}</span></button>
        <div className="study-more" data-study-more-panel hidden={!more}>
          <button type="button" className="study-more-row" aria-haspopup="dialog" onClick={moreItem(() => setSearching(true))}><Search size={14} aria-hidden="true" /><span>{t("Search scraps")}</span></button>
          {note && ready && window.desktop?.glass && <button type="button" className="study-reading study-more-row" onClick={moreItem(() => setDailyReading(editor()?.readingContext()))}
            aria-label={t("Incremental reading")} aria-haspopup="dialog"><BookOpen size={14} aria-hidden="true" /><span>{t("Incremental reading")}</span></button>}
          <button type="button" className="study-more-row" disabled={busy} onClick={moreItem(() => { setError(""); void store(id, { action: "export" }).catch(err => setError(t(err.message))); })}><Download size={14} aria-hidden="true" /><span>{t("导出笔记和卡片")}</span></button>
          {/* Keyed by place: when the last Undo turns into Redo, the pressed button keeps the keyboard focus. */}
          {(["undo", "redo"] as const).filter(way => held[way]).map((way, place) => <button type="button" key={place} className="study-more-row" disabled={busy} onClick={() => void replayHistory(way)}>{way === "undo" ? <Undo2 size={14} aria-hidden="true" /> : <Redo2 size={14} aria-hidden="true" />}<span>{t(way === "undo" ? "撤销" : "重做")}</span></button>)}
          {understanding}
          <div className="study-more-help" role="group" aria-label={t("帮助")}>{["learning", "incremental", "test-me", "live-render"].map(topic => <div key={topic}><span>{helpTopic(topic)?.feature}</span><HelpButton topic={topic} /></div>)}</div>
        </div>
      </div>}
    </div>
  </div>;
  const layerList = <GlassLayers note={note} vault={vault} glassOn={glass || layersOpen} drawOn={glass} onToggleGlass={toggleGlass} openBoard={note && saved ? openBoard : undefined} saved={saved} studyCounts={studyCounts} onNotice={setError}
    sheets={sheetRows} flatten={flattenButton} sheetsShown={saved ? sheetsShown : undefined} showSheets={showSheets} />;
  return <>
    {sheetsRoot ? createPortal(<section className="layers-rail study-rail" aria-label={t("Layers")}>
      {layerList}
      {!onDisk && <p>{t("请先打开文件夹并保存文档。")}</p>}
      <div className="layers-base" data-layer-row="original" title={t("Original note: the text itself, always on and locked. Live Preview or Source only change how it shows.")}>
        <LockKeyhole size={13} aria-hidden="true" /><span>{t("Original note")}</span></div>
      {error && !tutorOpen && layersOpen && <p role="alert">{error}</p>}
    </section>, sheetsRoot) : <div hidden>{layerList}</div>}
    {studyTools}
    {((error && !tutorOpen && !layersOpen) || picking) && <div className="learning-notice">
      {error && !tutorOpen && !layersOpen && <><p role="alert">{error}</p><button type="button" className="icon-button" aria-label={t("Dismiss")} onClick={() => setError("")}><X size={14} aria-hidden="true" /></button></>}
      {picking && <div className="study-move" role="status"><p>{t("Choose a paragraph, another scrap, or the loose tray.")}</p><button type="button" onClick={() => setPicking(undefined)}>{t("取消")}</button></div>}
    </div>}
    {searching && <LearningSearch id={id} open={openSearchHit} close={() => setSearching(false)} />}
    {dailyReading && note && <Suspense fallback={null}><IncrementalReading note={note} vault={vault} snapshot={dailyReading} saved={glassSaved}
      currentText={() => editor()?.readingContext()?.text} close={() => setDailyReading(undefined)} /></Suspense>}
    {writingArea && createPortal(<Suspense fallback={null}><ExplodeView key={id} parts={explodeParts} artefacts={explodeArtefacts} links={explodeLinks} documentId={id} page={root} note={note} magnets={magnets}
      start={exploded ?? undefined} onPullExcerpt={saved && note && window.desktop?.glass ? pullDroppedExcerpt : undefined}
      unseen={exploded === undefined} arrange={filling?.at} loaded={!!root && (!saved || readRevision === revision) && (!!magnets || !window.desktop?.glass)}
      onArrange={note && host.canvas && onFilled ? (layout, focusId) => void arrange(layout, focusId) : undefined}
      onAsk={note && openBoard && onFilled ? spreadBoard : undefined}
      onAllBoards={openBoard && (() => openBoard())}
      onAskPiece={tutor ? (text, line) => {
        const current = editor()?.readingContext();
        const blocks = current ? readingBlocks(current) : [];
        const block = blocks.find(b => b.line === line) ?? blocks.findLast(b => b.line <= line) ?? blocks[0];
        const target: ReadingTarget = block ? { ...block, quote: text.trim().slice(0, 240) } : { block: text, headings: [], line, quote: text.trim().slice(0, 240) };
        setExploded(undefined);
        tutorAt(target, "answer");
      } : undefined}
      onFollow={followFromExplode} onClose={closeExplode} /></Suspense>, writingArea)}
    {root && !pageOnly.on && note && host.canvas && <BoardCards key={`board:${id}:${note}`} root={root} editor={editor} note={note} vault={vault} spread={openBoard ? spreadBoard : undefined} />}
    {root && !pageOnly.on && shared && <SharedGlassLayer key={`shared:${id}:${note}`} root={root} editor={editor} note={note} vault={vault} />}
    {root && context && !pageOnly.on && (glass || layersOpen
      ? <><GlassLayer key={`${id}:${glass}`} documentId={id} editor={editor} root={root} nodes={context.nodes} groups={groups} note={note} vault={vault} saved={glassSaved} view={!glass}
          live={live} setupAi={tutor && (() => void goTo(agentSetup))} reloadNote={reloadNote} boardRequest={glass ? boardRequest : undefined} remoteMedia={remoteMedia} onWords={markWords} notKept={notKept} />
        {glass && <ElementHalo key={`halo:${id}`} root={root} editor={editor} />}</>
      : groups.length > 0 && <LearningOverlays root={root} nodes={context.nodes} groups={groups} />)}
    {root && floats.length > 0 && <FloatImages root={root} images={floats} />}
    {tutorView}
    {live && <AgentSettings live={live} />}
    {flattenOpen && note && <Suspense fallback={null}><GlassFlatten note={note} vault={vault} live={live} highlights={flattenHighlights}
      targetAt={paragraphTarget} reloadNote={reloadNote} onFlattened={dropHighlights} onUndone={restoreHighlights} close={() => setFlattenOpen(false)} /></Suspense>}
    {saved && !peek && !tutor?.open && (loose.length > 0 || looseInk.length > 0 || picking || dragging || cards) && (cards || sideClosedAt !== sideState) && <div className="layers-right study-right" data-drop-only={!!dragging && !loose.length && !looseInk.length && !cards || undefined} {...side.attributes}>
      {side.edge}
      <header className="right-panel-head"><div className="right-panel-actions">{side.toggle}
        <button type="button" className="icon-button" aria-label={t("Close panel")} title={t("Close panel")} onClick={() => { setSideClosedAt(sideState); closeCards?.(); }}><X size={16} aria-hidden="true" /></button></div></header>
      <div className="right-panel-body">
        {(loose.length > 0 || looseInk.length > 0 || picking || dragging) && <aside className="study-tray" aria-label={t("Loose scraps")} data-dragging={!!dragging || undefined} data-fold-drop="tray">
          <h2>{t("Loose scraps")} <small>{loose.length + looseInk.length}</small></h2>
          {picking && <button type="button" disabled={busy} onClick={() => move(picking, null)}>{t("Move to tray")}</button>}
          {loose.map(scrap => scrap.image ? imageCard(scrap) : scrapCard(scrap))}
          {looseInk.map(inkCard)}
        </aside>}
        {cards}
      </div>
    </div>}
    {remote && <Dialog title={t("Download dropped image?")} close={() => setRemote(undefined)}>
      <p className="dialog-note">{t("Download one image from {{origin}}. No note text is sent.", { origin: remote.url.origin })}</p>
      <div className="study-actions"><button type="button" onClick={() => setRemote(undefined)}>{t("取消")}</button>
        <button type="button" disabled={busy} onClick={fetchImage}>{t("Download image")}</button></div>
    </Dialog>}
    {sent && <div className="board-cards-moved layers-sent" role="status" data-selection-sent>
      <span>{t(sent.message)}</span>
      <button type="button" data-selection-sent-undo title={t("Undo the send")} onClick={() => { const { undo } = sent; setSent(undefined); void undo().catch((failure: Error) => setError(t(failure.message))); }}><Undo2 size={14} aria-hidden="true" />{t("撤销")}</button>
    </div>}
    {!bare && selection && createPortal(<section aria-label={t("选区操作")}><div className="layers-selection" role="group" aria-label={t("选区操作")} ref={popup}
      onKeyDown={event => {
        if (event.key === "Escape") { event.stopPropagation(); dismiss(true); }
        else walkMenu(event, ["ArrowUp", "ArrowLeft"], ["ArrowDown", "ArrowRight"]);
      }}>
      {draft === undefined ? <>
        {selection.edit?.(dismiss)}
        {saved && <>
        {selection.range && <><div className="study-actions layers-highlights" role="group" aria-label={t("高亮")}>
          <HighlightSwatches look="study" disabled={busy} active={activeSheet === "highlights"} pick={mark} />
        </div>
        <button type="button" disabled={busy} data-one-capture title={t("Highlight + card + review")} onClick={() => void captureOne()}><BookmarkPlus size={15} aria-hidden="true" />{t("Capture")}</button>
        <hr /></>}
        <button type="button" disabled={busy} data-layer-action={!['doubts', 'highlights'].includes(activeSheet ?? '') || undefined} onClick={() => beginDraft("note")}><StickyNote size={15} aria-hidden="true" />{t("Note")}<kbd className="layers-key" aria-hidden="true">N</kbd></button>
        <button type="button" disabled={busy} data-layer-action={activeSheet === "doubts" || undefined} onClick={() => beginDraft("doubt")}><HelpCircle size={15} aria-hidden="true" />{t("Doubt")}<kbd className="layers-key" aria-hidden="true">D</kbd></button>
        <button type="button" disabled={busy} onClick={() => beginDraft("ink")}><CircleX size={15} aria-hidden="true" />{t("This is wrong")}<kbd className="layers-key" aria-hidden="true">W</kbd></button>
        <button type="button" onClick={() => {
          window.dispatchEvent(new CustomEvent("omarkie:comment-request", { detail: { line: selection.target.line, quote: selection.target.quote } }));
          dismiss();
        }}><MessageSquare size={15} aria-hidden="true" />{t("Comment")}</button>
        <hr />
        <button type="button" onClick={() => { openCard(selection.target); dismiss(); }}><SquareStack size={15} aria-hidden="true" />{t("制作卡片")}<kbd className="layers-key" aria-hidden="true">C</kbd></button>
        {tutorParagraph && <button type="button" title={`${t("Ask Tutor")} (A / E / Q / P)`} onClick={() => askTutor()}><Sparkles size={15} aria-hidden="true" />{t("Ask Tutor")}<kbd className="layers-key" aria-hidden="true">A</kbd></button>}</>}
        {askPayload && selection.payloadSource && <button type="button" onClick={() => { askPayload(selection.payloadSource!); dismiss(); }}><Sparkles size={15} aria-hidden="true" />{t("Payload")}</button>}
        {saved && note && (host.canvas || openBoard || window.desktop?.glass) && <div className="layers-send">
          <button type="button" data-send-to-menu aria-haspopup="menu" aria-expanded={sendMenu} title={t("Send the selected words to a board or out as an excerpt")}
            onClick={() => setSendMenu(open => !open)}><Send size={15} aria-hidden="true" />{t("Send to")}<ChevronDown size={13} aria-hidden="true" /></button>
          {sendMenu && <div ref={sendMenuRef} role="menu" aria-label={t("Send to")} className="layers-send-menu" onKeyDown={event => {
            const items = [...sendMenuRef.current!.querySelectorAll<HTMLElement>('[role="menuitem"]')], at = items.indexOf(document.activeElement as HTMLElement);
            if (event.key === "ArrowDown") items[(at + 1) % items.length]?.focus();
            else if (event.key === "ArrowUp") items[(at - 1 + items.length) % items.length]?.focus();
            else if (event.key === "Escape") { setSendMenu(false); popup.current?.querySelector<HTMLElement>("[data-send-to-menu]")?.focus(); }
            else return;
            event.preventDefault(); event.stopPropagation();
          }}>
            {host.canvas && <button type="button" role="menuitem" data-send-to="board" data-send-to-board autoFocus title={t("Put the selected words on this note's board as a card that links back here")} onClick={() => sendSelection(false)}><LayoutDashboard size={14} aria-hidden="true" />{t("Note board")}</button>}
            {openBoard && <button type="button" role="menuitem" data-send-to="canvas" autoFocus={!host.canvas} title={t("Copy the selected words to the board as a snapshot")} onClick={() => clipToBoard(false)}><Scissors size={14} aria-hidden="true" />{t("A board you pick")}</button>}
            {openBoard && selection.target.headings.length > 0 && <button type="button" role="menuitem" data-send-to="heading" title={t("Add this section to the board as a live card")} onClick={() => clipToBoard(true)}><Heading size={14} aria-hidden="true" />{t("Heading")}</button>}
            {window.desktop?.glass && <button type="button" role="menuitem" data-send-to="excerpt" data-pull-excerpt autoFocus={!host.canvas && !openBoard} title={t("Keep these words as an excerpt pinned on the page")} onClick={() => void pullExcerpt(selection.target, false, "excerpt", selection.range?.start)}><Expand size={14} aria-hidden="true" />{t("Excerpt")}</button>}
            {window.desktop?.glass && <button type="button" role="menuitem" data-send-to="sticker" data-send-sticker title={t("Lift these words into a sticker over themselves; drag it off, it stays tethered")} onClick={() => void pullExcerpt(selection.target, false, "sticker", selection.range?.start)}><StickyNote size={14} aria-hidden="true" />{t("Sticker")}</button>}
          </div>}
        </div>}
      </> : <form onSubmit={event => { event.preventDefault(); void saveNote(); }}>
        <textarea aria-label={t(draftKind === "note" ? "Note" : draftKind === "doubt" ? "Doubt" : "Your correction")} autoFocus value={draft} maxLength={draftKind === "ink" ? 1000 : undefined} onChange={event => setDraft(event.target.value)}
          onKeyDown={event => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void saveNote(draftKind === "ink" && !!tutor && (event.metaKey || event.ctrlKey)); } }} />
        <div><button type="button" disabled={busy} onClick={() => dismiss(true)}>{t("取消")}</button>
          {draftKind === "ink" && tutor && <button type="button" disabled={busy || !draft.trim()} onClick={() => void saveNote(true)}>{t("Check correction")}</button>}
          <button type="submit" disabled={busy || !draft.trim()}>{t(draftKind === "ink" ? "Keep on sheet" : "固定笔记")}</button></div>
      </form>}
    </div></section>, document.body)}
    {workspaceDialog}
  </>;
}
