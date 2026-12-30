import { lazy, Suspense, useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useReducer, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { createPortal } from "react-dom";
import interact from "interactjs";
import { AppWindow, ArrowUpRight, AudioLines, BookOpenCheck, Captions, ChevronDown, Columns2, Eraser, Eye, EyeOff, FileAudio, FileText, FileVideo, Gem, Globe, GraduationCap, Grid3x3, Highlighter, History, Image as ImageIcon, Layers as SheetsIcon, LayoutDashboard, LayoutGrid, ListVideo, Magnet, MessageCircle, MessageSquarePlus, Mic, MonitorUp, MousePointer2, Move, Paperclip, PenLine, Redo2, Ruler, ScanEye, Scissors, SquareStack, Star, StickyNote as StickyIcon, Tag, Trash2, Undo2, Video } from "lucide-react";
import { labelDefaults, magnetLabel as describeMagnet } from "../../shared/glass-labels.mjs";
import type { EditorHandle, ReadingContext } from "../editor/MarkdownEditor";
import { youtubeId } from "../../shared/youtube.mjs";
import type { PageElement } from "../../shared/element-model.mjs";
import { markdownElements } from "../../shared/element-model.mjs";
import { captureAnchor, indexBlocks, liveBlocks, matchIndexed, placeAnchor, resolveAnchor, textHash, type BlockIndex, type GlassAnchor, type GlassBlock, type GlassPlacement } from "../glass/anchor-map";
import { bubbleBundle, bubblePayload, findIdentifiers, payloadText, type BubbleBundle, type BubblePayload, type IdentifierFlag } from "../../shared/bubble-context.mjs";
import { centroid, classifyGesture } from "../../shared/glass-gestures.mjs";
import { arrowEndKey, customStickerBytes, type ArrowColor, type ArrowHead, type ArrowStyle } from "../../shared/glass-marks.mjs";
import { anchorFrom, fixtureAnchor, glassFixture, rememberFixtureAnchor } from "../glass/glass-state";
import GlassLandmarks, { landmarkSeeds } from "./GlassLandmarks";
import { registerLayerRow } from "../glass/layer-rows";
import { newStudyRun, registerStudyUp, type StudyUpRequest, type StudyUpResult } from "../glass/study-up";
import { modifierFor } from "../glass/modifiers";
import { draftRows, gapRows, spreadNotes, type DraftRow, type GapRow } from "../../shared/glass-draft.mjs";
import { DraftMarks, DraftTray, GapSheet } from "./GlassDrafts";
import BubbleLayer from "./BubbleLayer";
import ArrowOverlay, { ArrowRow, type Hit } from "./ArrowOverlay";
import StickerView from "./StickerView";
import StickerArt from "./StickerArt";
import type { LiveTutor } from "./tutor-live";
import type { TutorReply } from "./tutor-verbs";
import { noteHead, readingSelection } from "./reading-selection";
import type { ReadingTarget } from "../../shared/reading-store.ts";
import GlassInk, { type GlassInkProps, type InkApi, type InkPick } from "./GlassInk";
import GlassInkRow from "./GlassInkRow";
import { inkColourNames, inkToolsReducer, isOn, nextStroke, pickDraw, pickMode, pickPagePen, rowOf, smartInkFor, startInkTools, type DrawTool, type Hand, type InkTools } from "../glass/ink-tools";
import { eraseSheetInk, sheetStrokeOf } from "../glass/sheet-ink";
import { highlightHex } from "../../shared/highlight-colours.mjs";
import { inkColors, inkDefaults, inkWidths } from "../../shared/ink-core.mjs";
import type { InkSample, InkStroke } from "../glass/ink-model";
import type { StudyOverlay } from "./learning-overlays";
import {
  anchorOf, insideSurface, nearestBlock, newStickyId, offsetIn, stickyDefaults, stickyFields, stickyFromMagnet, stickyColors,
  type GlassMagnet, type StickyNote,
} from "../glass/glass-model";
import { displayNeeded, imageDefaults, imageTypeOf } from "../../shared/glass-images.mjs";
import { imageFromMagnet, type GlassImage } from "../glass/image-model";
import { imageCopy } from "../glass/glass-assets";
import { aiCard, cardFieldsOf, cardFromMagnet, cardGap, cardMaxWidth, cardMinWidth, pillPlacement, type GlassCard } from "../glass/card-model";
import { cardDefaults } from "../../shared/glass-cards.mjs";
import GlassCardView, { NewCardDialog } from "./GlassCard";
import GlassPrompt from "./GlassPrompt";
import GlassLabelView from "./GlassLabel";
import ExamPanel, { examPosition, examShown, type ExamItem } from "./ExamPanel";
import GlassExamBlanks, { examPlaces, examUnits, quoteRange } from "./GlassExamBlanks";
import GlassQuoteMarks, { quoteFromMagnet, type QuoteBox, type QuoteMark } from "./GlassQuoteMarks";
import { examBlanks } from "../glass/exam-blanks";
import { labelCue, labelFieldsOf, labelFromMagnet, labelPoint, newLabelId, type GlassLabel } from "../glass/label-model";
import type { SrsGrade, StudyState } from "../glass/srs-model";
import GlassImageFrame from "./GlassImage";
import { ClipView, CutoutView, ExtraPageView } from "./GlassClippings";
import { heldText, holdText, OverLimit, useHeld } from "./GlassHeld";
import { PinView } from "./GlassPins";
import { pinGeometry, type PinGeometry } from "../glass/pin-model";
import {
  clipDefaults, clipFields, clipFromMagnet, cutoutDefaults, cutoutFields, cutoutFromMagnet, extraPageDefaults,
  extraPageFields, extraPageFromMagnet, extraPagePapers, newClipId, type ClipPage, type Cutout, type ExtraPage,
} from "../glass/clip-model";
import { lassoOf, regionOf, sheetInkColors, validSheetStrokes, type SheetStroke } from "../../shared/glass-clips.mjs";
import { bulkReanchor, reanchorThresholds, type ReanchorRow } from "../glass/reanchor";
import { glassWindow } from "../glass/glass-window";
import { formatTime, portableSrc, timelineDefaults, timelineFromMagnet, timestampFromMagnet, transcriptLine, type TimelineMark, type TimestampMark } from "../glass/timeline-model";
import GlassTimeline from "./GlassTimeline";
import { attachMedia, mediaCues, transcribeMedia, type AttachedMedia } from "../voice/media-client";
import { useTimelineDock } from "../glass/side-tile";
import { appHistory, didStep, historyPlace, kept as stepKept, ownHistory, placeStands, redidStep, redoLast, stepComing, undidStep, undoLast, useAppHistory, useOneStep, type HistoryPlace } from "../app-history";
import GlassTiles, { type TileShape } from "./GlassTiles";
import FloatingBlocks from "./FloatingBlocks";
import { glassTilesEvent, newTileId, plainTile, readGlassTiles, tileAt, tileBand, tileBoxes, tileFields, tileFromMagnet, writeGlassTiles, type TileBox, type TileMark, type TileRect } from "../glass/tile-model";
import { stickerIds, stickerAt, stickerFields, stickerFromMagnet, stickerName, type StickerMark } from "../glass/sticker-model";
import { arrowDefaults, arrowFields, arrowFromMagnet, fractionIn, routeArrows, snapSpot, type ArrowEndContext, type ArrowMark, type ArrowRoute, type EndMark } from "../glass/arrow-model";
import { glassLayerNames, glassLayerOf, layerCounts, layerMembers, manualLayerId, type GlassLayerId, type GlassStackEntry } from "../../shared/glass-layers.mjs";
import { magnetsAt } from "../../shared/glass-scrub.mjs";
import { glassStepName } from "../history-names";
import { activeGlassLayer, glassScope, patchGlassLayer, publishGlassLayers, queueGlassRead, queueGlassWrite, readGlassLayers, soloGlassLayer, useGlassLayerSnapshot, useGlassLayers, type GlassMarkStep } from "../glass/layers";
import { takeOut } from "../glass/take-out";
import { useDialogFocus } from "../glass/dialog-focus";
import { elementNode } from "../glass/element-node";
import { wordAt, wordRect } from "../glass/arrow-words";
import { elementKindName } from "../glass/element-label";
import { elementCard, type BoardLayerId } from "../../shared/board-links.mjs";
import { sendToBoard, unsendFromBoard } from "../board/note-board";
import { glassPinEvent, openBoardCardEvent, pinWaiting, playWaiting, takePin, takePlay, timelinePlayEvent } from "../board/note-requests";
import { host } from "../host";
import { snapBox, snapDefaults, snapSetting, type SnapBox, type SnapColumn, type SnapGuide, type SnapLine } from "../../shared/glass-snap.mjs";
import { compareDirection, measurePrecisions, measureUnits, scaleFromLine, type MeasurePrecision, type MeasureUnit, type Point2, type TraceTool } from "../../shared/glass-visual.mjs";
import {
  compareFields, compareFromMagnet, measureFields, measureFromMagnet, newVisualId, sheetLabelFields,
  sheetLabelFromMagnet, traceFields, traceFromMagnet, type CompareMark, type MeasureMark, type SheetLabel, type TraceMark,
} from "../glass/visual-model";
import GlassCompareCard from "./GlassCompareCard";
import GlassVoice from "./GlassVoice";
import { newVoiceId, voiceFromMagnet, voiceMemoDefaults, type VoiceMemo } from "../glass/voice-model";
import {
  blobBase64, cancelTranscribe, LectureRecorder, type LectureSource, transcribeCapture, VoiceRecorder, voiceInfo,
  type VoiceInfo,
} from "../voice/voice-client";
import { voiceSetupHint } from "../voice/voice-setup";
import { GlassFamilyButton, GlassListButton, GlassMediaButton, type ToolItem } from "./GlassMediaMenu";
import { keepLastUsed, lastUsedFrom, pageDot, pickedButton, shownTool, type Family } from "../glass/tool-menu";
import { shortcutLabel } from "../commands";
import { setRecordingClock } from "../glass/recording-clock";
import { encodeVoiceWav, lectureDefaults, timestampLabel, voiceDefaults, voiceKeyMatches, type Utterance } from "../../shared/voice.mjs";
import GlassSwapPanel from "./GlassSwapPanel";
import type { MeasureMode } from "./ImageVisuals";
import MoveToLayer from "./MoveToLayer";
import { t } from "../i18n";
import "./glass.css";
import "./board.css";
import { HelpButton } from "./HelpButton";
import { glassToolTopic, helpOpenEvent } from "../help/help-topics";

const BoardView = lazy(() => import("./BoardView"));

interface SnapContext { others: SnapBox[]; column?: SnapColumn; lines: SnapLine[] }

interface Layout {
  places: Record<string, GlassPlacement>;
  promptLines: Record<string, number>;
  routes: ArrowRoute[];
  names: Record<string, { from: string; to: string }>;
  orphanArrows: string[];
  quotes?: Record<string, QuoteBox[]>;
  checks: Record<string, NonNullable<ReanchorRow["candidate"]> extends never ? never : {
    line: number | null; confidence: number; tier: string;
    old: ReanchorRow["old"]; candidate?: ReanchorRow["candidate"];
  }>;
  fixture?: GlassPlacement;
  loaded?: boolean;
  tiles?: TileBox[];
  pins?: Record<string, PinGeometry>;
  blocks?: GlassBlock[];
  index?: BlockIndex;
  boxes?: Record<string, EndMark>;
}
interface Reply { ok: boolean; value?: GlassReply; error?: string }
interface BoardMark { id: string; name: string; asset: string }

function boardFromMagnet(magnet: GlassMagnet): BoardMark | null {
  const fields = (magnet.fields ?? {}) as Record<string, unknown>;
  if (fields.kind !== "board" || typeof fields.asset !== "string") return null;
  return { id: magnet.id, name: typeof fields.name === "string" && fields.name ? fields.name : typeof fields.title === "string" && fields.title ? fields.title : "Board", asset: fields.asset };
}

// A label rides on a picture magnet or a page image; the pin keeps its fractional spot inside that box.
function labelBox(label: GlassLabel, places: Record<string, GlassPlacement>, boxes: Record<string, EndMark>) {
  if (label.target.kind === "magnet") {
    const place = places[label.target.magnet];
    return place?.status === "resolved" ? { x: place.x, y: place.y, width: place.width, height: place.height } : undefined;
  }
  return boxes[label.target.element];
}
interface MergeRow { kind: "context" | "add" | "remove"; text: string }
interface VoiceRun {
  id: string;
  mode: "dictation" | "memo" | "lecture";
  phase: "recording" | "transcribing" | "saving";
  block: GlassBlock;
  offset: { x: number; y: number };
  segments: { startMs: number; endMs: number; text: string }[];
  marks: { atMs: number; label?: string }[];
  pending: number;
  noPicture?: boolean;
  elapsed?: number;
}
interface MergePreview {
  note: string; magnet: string; kind: string; label: string; baseHash: string; baseSize: number; eol: string; bom: boolean;
  diff: MergeRow[]; added: string[]; removed: string[]; attachment: string | null; linkStyle: string; attachmentFolder: string;
  element: { id: string; kind: string; line: number; headings: string[] }; confidence: number; tier: string;
}
const noHistory = { canUndo: false, canRedo: false, undoDepth: 0, redoDepth: 0 };
interface GlassHistoryState { canUndo?: boolean; canRedo?: boolean; undoDepth?: number; redoDepth?: number }
interface GlassReply extends GlassHistoryState {
  undoState?: GlassHistoryState;
  changed?: boolean;
  markdownChanged?: boolean;
  highlights?: { restore: string[]; drop: string[] };
  magnets?: GlassMagnet[];
  trash?: GlassMagnet[];
  magnet?: GlassMagnet | null;
  stack?: GlassStackEntry[];
  members?: Record<string, string>;
  promptDue?: Record<string, number>;
  due?: number;
  graded?: boolean;
  saved?: boolean;
  merge?: MergePreview;
  preview?: MergePreview;
  merged?: boolean;
  stale?: boolean;
  needsUser?: boolean;
  message?: string;
  path?: string;
  note?: string;
  title?: string;
  audio?: string | null;
  layers?: Partial<Record<GlassLayerId, { visible?: boolean; locked?: boolean; opacity?: number }>>;
  counts?: Record<string, number>;
  points?: ScrubPoint[];
  previews?: GlassMagnet[][];
  journalLines?: string[];
  at?: number;
  lines?: number;
}
interface Viewport { top: number; height: number; width: number; page: number }
const imageFile = /\.(?:png|jpe?g|gif|webp|avif|heic|heif|tiff?)$/i;
async function requestGlass(request: Record<string, unknown>): Promise<GlassReply> {
  const api = window.desktop?.glass;
  if (!api) throw new Error("Glass storage is not available here.");
  const reply: Reply = await api(request);
  if (!reply?.ok) throw new Error(reply?.error ?? "Glass storage refused the change.");
  return reply.value ?? {};
}

// Failures stay on screen longer than confirmations, so they can be read.
const failures = new Set<string>();
const message = (error: unknown) => {
  const text = error instanceof Error ? error.message : String(error);
  failures.add(text);
  return text;
};
// The page media a Timeline follows: an audio or video file, or a YouTube embed's address.
// An embed is a YouTube iframe, or its placeholder while the page blocks remote media (Learning mode).
const isEmbed = (media: HTMLElement) => media.tagName === "IFRAME" || media.dataset.remoteEmbed !== undefined;
const mediaSource = (media: HTMLElement) => isEmbed(media)
  ? media.dataset.remoteEmbed ?? media.getAttribute("src") ?? undefined
  : (media as HTMLMediaElement).currentSrc || (media as HTMLMediaElement).src || media.querySelector("source")?.src;
const glassGridKey = "omarkie-glass-grid";
const glassFamiliesKey = "omarkie-glass-families";
const glassMagicKey = "omarkie-glass-magic";
const highlighterWayKey = "omarkie-highlighter-way";
const pagePenSize = inkDefaults("pen").size;
const lensRadius = 120;
type GlassGrid = { on: boolean; size: number };
function readGlassGrid(): GlassGrid {
  const off: GlassGrid = { on: false, size: snapDefaults.grid };
  try { return snapSetting(JSON.parse(localStorage.getItem(glassGridKey) ?? "null") ?? off); } catch { return off; }
}
const readLastUsed = () => {
  try { return lastUsedFrom(JSON.parse(localStorage.getItem(glassFamiliesKey) ?? "null")); } catch { return lastUsedFrom(null); }
};
function savedInkTools(): InkTools {
  try { return startInkTools(localStorage.getItem(glassMagicKey), localStorage.getItem(highlighterWayKey)); } catch { return startInkTools(); }
}

// A page's own pen works only inside that page: everywhere else the glass answers as it does to Select.
const atRest = (hand: Hand) => hand === "select" || hand === "page-pen";
function readHidden(key: string): boolean {
  try { return localStorage.getItem(key) === "1"; } catch { return false; }
}
// A Glass overlay shown as a Layers panel row: eye (Alt-click shows only it), name and live count.
function OverlayRow({ id, scope, name, shown, count, hint, shortcut, help, toggle }: {
  id: string; scope?: string; name: string; shown: boolean; count: number; hint: string; shortcut?: number; help?: string; toggle(): void;
}) {
  const { solo } = useGlassLayerSnapshot(scope);
  const click = (event: ReactMouseEvent) => {
    if (!event.altKey || !scope) { toggle(); return; }
    soloGlassLayer(scope, solo === id ? undefined : id);
    if (solo !== id && !shown) toggle();
  };
  return <div className="glass-layer-row glass-layer-overlay" data-layer-row={id} data-empty={!count || undefined}
    aria-label={t("{{layer}} layer, {{count}} marks", { layer: name, count })} title={`${name}: ${hint}`}>
    <button type="button" className="glass-layer-eye" aria-pressed={shown} data-solo={solo === id || undefined}
      data-layer-key={shortcut} aria-keyshortcuts={shortcut === undefined ? undefined : `Alt+${shortcut}`}
      title={`${t("Show or hide this layer. Alt-click: show only this layer.")}${shortcut === undefined ? "" : ` · Alt+${shortcut}`}`}
      aria-label={t(shown ? "Hide {{layer}} layer" : "Show {{layer}} layer", { layer: name })} onClick={click}>
      {shown ? <Eye size={14} aria-hidden="true" /> : <EyeOff size={14} aria-hidden="true" />}
    </button>
    <span className="glass-layer-name">{name}</span>
    <small aria-hidden="true">{count || ""}</small>
    {help && <HelpButton topic={help} />}
  </div>;
}
interface MagicChip {
  kind: "bubble" | "highlight" | "connector";
  low: boolean;
  at: { x: number; y: number };
  apply?: () => void;
  revert: () => void;
}
interface ScrubPoint { at: number; events: number; kinds: string[] }
interface ScrubSession {
  note: string;
  points: ScrubPoint[];
  previews?: GlassMagnet[][];
  // Replayed here, step by step, when the history is past the preview cap.
  journalLines?: string[];
  replayed?: Map<number, readonly GlassMagnet[]>;
}
function preparedScrub(session: ScrubSession, index: number): readonly GlassMagnet[] | undefined {
  const ready = session.previews?.[index] ?? session.replayed?.get(index);
  if (ready || !session.journalLines) return ready;
  const magnets = magnetsAt(session.journalLines, session.points[index].at).magnets;
  session.replayed?.set(index, magnets);
  return magnets;
}
interface ScrubView {
  points: ScrubPoint[];
  index: number;
  at: number;
  marks: number;
  bubbles: number;
}
interface XrayView {
  id: string;
  label: string;
  kind: string;
  bundle: BubbleBundle;
  payload: BubblePayload;
  flags: IdentifierFlag[];
}
const imageFiles = (data: DataTransfer | null) => {
  if (!data) return [];
  const files = [...data.files];
  if (!files.length) for (const item of [...data.items]) {
    const file = item.kind === "file" && item.type.startsWith("image/") ? item.getAsFile() : null;
    if (file) files.push(file);
  }
  return files.filter(file => file.type.startsWith("image/") || imageFile.test(file.name));
};
async function fileBase64(file: File) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let text = "";
  for (let index = 0; index < bytes.length; index += 32_768) text += String.fromCharCode(...bytes.subarray(index, index + 32_768));
  return btoa(text);
}
const arrowKeys: Record<string, true> = { ArrowLeft: true, ArrowRight: true, ArrowUp: true, ArrowDown: true };
function toolbarStop(element: HTMLDivElement, preferred = element.querySelector<HTMLButtonElement>("button[tabindex='0']")) {
  const buttons = element.querySelectorAll<HTMLButtonElement>("button");
  const wasFocused = preferred === document.activeElement;
  let active = preferred && element.contains(preferred) && !preferred.disabled ? preferred : undefined;
  if (!active) for (const button of buttons) if (!button.disabled) { active = button; break; }
  for (const button of buttons) button.tabIndex = button === active ? 0 : -1;
  if (wasFocused && active !== preferred) active?.focus();
}
function toolbarKey(event: React.KeyboardEvent<HTMLDivElement>) {
  if (arrowKeys[event.key] !== true && event.key !== "Home" && event.key !== "End") return;
  const buttons = event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)");
  if (!buttons.length) return;
  let index = 0;
  for (let at = 0; at < buttons.length; at++) if (buttons[at] === event.target) index = at;
  const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
  const backwards = event.key === "ArrowUp" || event.key === (rtl ? "ArrowRight" : "ArrowLeft");
  index = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : (index + (backwards ? -1 : 1) + buttons.length) % buttons.length;
  event.preventDefault(); event.stopPropagation();
  buttons[index].focus();
}
const snippet = (text: string) => text.length > 28 ? `${text.slice(0, 28).toWellFormed()}…` : text;
const magnetLabel = (magnet: GlassMagnet) => {
  for (const field of ["name", "title", "text", "label"]) {
    const value = magnet.fields[field];
    if (typeof value === "string" && value.trim()) return snippet(value.trim());
  }
  return describeMagnet(magnet.kind ?? "", magnet.fields, t);
};

// One sticky note: paper, six colours, fold to a dot, delete to the trash, typing saved as it settles.
function StickyView({ note, place, selected, editing, onSelect, onEdit, onText, onFold, onColor, onDelete, onMerge, onJump, onBoard, onNudge, onLayer }: {
  note: StickyNote; place: GlassPlacement; selected: boolean; editing: boolean; onSelect(): void; onEdit(editing: boolean): void;
  onText(text: string): void; onFold(folded: boolean): void; onColor(color: StickyNote["color"]): void; onDelete(): void;
  onMerge(): void; onJump?(): void; onBoard?(): void; onNudge(dx: number, dy: number): void; onLayer(layer: string): void;
}) {
  const [draft, setDraft] = useState(() => heldText(note.id) ?? note.text);
  const committed = useRef(note.text), latest = useRef(draft), text = useRef<HTMLTextAreaElement>(null);
  const writeText = useRef(onText);
  useLayoutEffect(() => { writeText.current = onText; latest.current = draft; }, [onText, draft]);
  const flush = useCallback(() => {
    if (latest.current === committed.current || latest.current.length > stickyDefaults.textLimit) return;
    committed.current = latest.current;
    writeText.current(latest.current);
  }, []);
  useEffect(() => flush, [flush]);
  useEffect(() => { holdText(note.id, draft.length > stickyDefaults.textLimit ? draft : null); }, [note.id, draft]);
  useEffect(() => {
    if (draft === committed.current) return;
    const timer = setTimeout(flush, 400);
    return () => clearTimeout(timer);
  }, [draft, flush]);
  // Another hand (an agent, another device) can rewrite the note; adopt it unless typing is pending here.
  useEffect(() => {
    if (note.text === committed.current || latest.current !== committed.current) return;
    committed.current = note.text;
    setDraft(note.text);
  }, [note.text]);
  useEffect(() => { if (editing) text.current?.focus(); }, [editing]);
  if (place.status === "orphan") return null;
  return <div className="glass-note" data-magnet={note.id} data-colour={note.color} data-folded={note.folded || undefined} data-glass-layer="notes"
    data-selected={selected || undefined} data-editing={editing || undefined} tabIndex={0} aria-label={t("Sticky note, {{color}}", { color: t(note.color) })}
    style={{ left: `${place.x}px`, top: `${place.y}px`, width: `${note.folded ? stickyDefaults.folded : place.width}px`, height: `${note.folded ? stickyDefaults.folded : place.height}px` }}
    onPointerDown={onSelect} onFocus={event => { if (event.target === event.currentTarget) onSelect(); }} onDoubleClick={() => onEdit(true)} onKeyDown={event => {
      if (event.target !== event.currentTarget) return;
      if (event.key === "Enter") { event.preventDefault(); onEdit(true); }
      else if (event.key === "Delete" || event.key === "Backspace") { event.preventDefault(); onDelete(); }
      else if (event.key === "f" || event.key === "F") { event.preventDefault(); onFold(!note.folded); }
      else if (arrowKeys[event.key] === true) {
        event.preventDefault();
        onNudge(event.key === "ArrowLeft" ? -8 : event.key === "ArrowRight" ? 8 : 0, event.key === "ArrowUp" ? -8 : event.key === "ArrowDown" ? 8 : 0);
      }
      else if (event.key === "Escape") event.currentTarget.blur();
    }}>
    {note.folded ? <button type="button" className="glass-note-dot" aria-label={t("Unfold note")} title={t("Unfold note")} onClick={() => onFold(false)} /> : <>
      <span className="glass-note-head" aria-hidden="true" />
      <span className="glass-note-mark" aria-hidden="true" />
      <textarea ref={text} className="glass-note-text" aria-label={t("Sticky note text")} value={draft} placeholder={t("Write a note")}
        onChange={event => setDraft(event.target.value)} onBlur={flush} onFocus={() => onEdit(true)}
        onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); event.currentTarget.blur(); } }} />
      <OverLimit text={draft} limit={stickyDefaults.textLimit} />
      <div className="glass-note-tools" role="group" aria-label={t("Sticky note")}>
        {stickyColors.map(colour => <button type="button" key={colour} className="glass-note-colour" data-colour={colour}
          aria-label={t("{{color}} note", { color: t(colour) })} aria-pressed={note.color === colour} onClick={() => onColor(colour)} />)}
        <button type="button" className="glass-note-tool" aria-label={t("Fold note")} title={t("Fold note")} onClick={() => onFold(true)}>–</button>
        {onJump && note.source && <button type="button" className="glass-note-tool" data-glass-jump aria-label={t("Jump to source")} title={t("Jump to source")} onClick={onJump}>↩</button>}
        {onBoard && <button type="button" className="glass-note-tool" data-glass-board-card={note.board?.card} aria-label={t("Open the card on the board")} title={t("Open the card on the board")} onClick={onBoard}>▦</button>}
        <button type="button" className="glass-note-tool" data-glass-merge={note.id} aria-label={t("Merge down")} title={t("Merge down into the page")} onClick={onMerge}>⇩</button>
        <MoveToLayer magnet={note.id} home="notes" onMove={onLayer} />
        <button type="button" className="glass-note-tool" aria-label={t("Move note to trash")} title={t("Move to trash")} onClick={onDelete}>×</button>
      </div>
      <span className="glass-note-grip glass-note-grip-right" data-grip="right" aria-hidden="true" />
      <span className="glass-note-grip glass-note-grip-bottom" data-grip="bottom" aria-hidden="true" />
    </>}
  </div>;
}

function MergeDiff({ rows, stamp }: { rows: MergeRow[]; stamp: string }) {
  return <pre className="glass-merge-diff" data-glass-merge-diff={stamp}>
    {rows.map((row, index) => <div key={index} data-diff={row.kind}>
      <span aria-hidden="true">{row.kind === "add" ? "+" : row.kind === "remove" ? "-" : " "}</span>{row.text || " "}
    </div>)}
  </pre>;
}

// The tool in hand, never a switch such as Exam that is only on.
const heldButton = () => document.querySelector<HTMLElement>('.glass-tray button[aria-pressed="true"]:not([data-exam-toggle])');
const focusTray = () => heldButton()?.focus();

export default function GlassLayer({ documentId, editor, root, nodes, groups, note, vault, saved: documentSaved, live, setupAi, reloadNote, boardRequest, remoteMedia = false, view = false, onWords, notKept }: {
  documentId?: string; editor(): EditorHandle | undefined; root: HTMLElement; nodes: ReadingContext["nodes"]; groups: StudyOverlay[]; note?: string; vault: string | null; saved: boolean;
  live?: LiveTutor; setupAi?(): void; reloadNote?(): void | Promise<unknown>; boardRequest?: { note: string; magnet: string; at: number }; remoteMedia?: boolean;
  // Draw is off and the Layers list is open: the marks show and their eyes work, with no pens and no keys.
  view?: boolean;
  onWords?: GlassInkProps["onWords"];
  // Says why a change to this note was refused once its page, and the notice on it, has gone.
  notKept?(reason: string): void;
}) {
  const scroller = root.parentElement!;
  // Stored x runs from the inline start; RTL notes mirror it at paint time, never in the journal.
  const rtlNow = useCallback(() => getComputedStyle(root).direction === "rtl", [root]);
  const scope = glassScope(vault, note);
  const owner = useRef<string | undefined>(undefined);
  const layers = useGlassLayers(scope);
  const layersRef = useRef(layers);
  useLayoutEffect(() => { layersRef.current = layers; }, [layers]);
  const lockedLayer = (kind: string) => { const id = glassLayerOf(kind); return !!id && layersRef.current[id].locked; };
  // A card on a hidden layer would save without showing; the layer it lands on refuses it like a locked one.
  const cardRefusal = useCallback(() => {
    const id = activeGlassLayer(scope) ?? glassLayerOf("card");
    const target = id ? layersRef.current[id] : undefined;
    if (!id || !target) return undefined;
    const manual = id !== "cards";
    if (target.locked) return manual ? "That layer is locked." : "AI cards layer is locked.";
    if (!target.visible) return manual ? "That layer is hidden. Show it to add a card." : "AI cards layer is hidden. Show it to add a card.";
    const { layers: shown, solo } = readGlassLayers();
    return shown === layersRef.current && solo && solo !== id
      ? manual ? "That layer is hidden. Show it to add a card." : "Another layer is shown alone. Alt-click its eye to show AI cards." : undefined;
  }, [scope]);
  const layer = useRef<HTMLDivElement>(null);
  const [layerElement, setLayerElement] = useState<HTMLDivElement | null>(null);
  const attachLayer = useCallback((element: HTMLDivElement | null) => { layer.current = element; setLayerElement(element); }, []);
  const lastPassage = useRef<HTMLElement | null>(null);
  useEffect(() => {
    lastPassage.current = null;
    const remember = (event: Event) => {
      const block = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-cid]") : null;
      if (block?.parentElement === root) lastPassage.current = block;
    };
    root.addEventListener("pointerdown", remember);
    root.addEventListener("focusin", remember);
    return () => {
      root.removeEventListener("pointerdown", remember);
      root.removeEventListener("focusin", remember);
    };
  }, [note, root]);
  const fixture = useMemo(() => glassFixture(), []);
  const seeds = useMemo(() => landmarkSeeds(), []);
  const [landmarks, setLandmarks] = useState<GlassMagnet[]>([]);
  const [comments, setComments] = useState<GlassMagnet[]>([]);
  const [magnets, setMagnets] = useState<StickyNote[]>([]);
  const [images, setImages] = useState<GlassImage[]>([]);
  const [ink, setInk] = useState<GlassMagnet[]>([]);
  // Once the pen was out on this note, the ink surface stays: a stroke still on its way to the journal must not unmount with the tool.
  const [inkNote, setInkNote] = useState<string>();
  const [historyState, setHistoryState] = useState(noHistory);
  // The Glass journal's depths as last heard; unknown until the first answer for this note.
  const historyNow = useRef<typeof noHistory | null>(null);
  // Undo and Redo take back the newest step of the whole app; with none recorded they act on the Glass journal.
  const steps = useAppHistory();
  const canUndo = steps.canUndo || historyState.canUndo, canRedo = steps.canRedo || historyState.canRedo && !steps.cut;
  const inkApi = useRef<InkApi | null>(null);
  const historyGroup = useRef<string | undefined>(undefined);
  const historyConflict = useRef<"undo" | "redo" | undefined>(undefined);
  const chipGroup = useRef<string | undefined>(undefined);
  const [chip, setChip] = useState<MagicChip | null>(null);
  // `by` says what moved the journal: a write here, or an Undo/Redo replay. A plain read only syncs the depths.
  const acceptHistory = useCallback((value?: GlassHistoryState, by?: "write" | "replay", name?: string) => {
    if (typeof value?.canUndo !== "boolean" || typeof value.canRedo !== "boolean") return;
    const before = historyNow.current;
    const next = { canUndo: value.canUndo, canRedo: value.canRedo, undoDepth: value.undoDepth ?? 0, redoDepth: value.redoDepth ?? 0 };
    historyNow.current = next;
    if (before && by) {
      const grew = next.undoDepth - before.undoDepth;
      if (by === "replay") { if (grew < 0) undidStep("glass"); else if (grew > 0) redidStep("glass"); }
      else if (grew > 0 || grew === 0 && before.redoDepth > 0 && next.redoDepth === 0) didStep("glass", name);
    }
    setHistoryState(current => current.canUndo === next.canUndo && current.canRedo === next.canRedo && current.undoDepth === next.undoDepth && current.redoDepth === next.redoDepth ? current : next);
  }, []);
  const grouped = useCallback((work: () => void, group: string = crypto.randomUUID()) => {
    const previous = historyGroup.current;
    historyGroup.current = group;
    try { work(); } finally { historyGroup.current = previous; }
  }, []);
  const [stickers, setStickers] = useState<StickerMark[]>([]);
  const [arrows, setArrows] = useState<ArrowMark[]>([]);
  const [cards, setCards] = useState<GlassCard[]>([]);
  const [drafts, setDrafts] = useState<DraftRow[]>([]);
  const [gaps, setGaps] = useState<GapRow[]>([]);
  const [promptDue, setPromptDue] = useState<Record<string, number>>();
  const [clips, setClips] = useState<ClipPage[]>([]);
  const [extraPages, setExtraPages] = useState<ExtraPage[]>([]);
  const [cutouts, setCutouts] = useState<Cutout[]>([]);
  const [boards, setBoards] = useState<BoardMark[]>([]);
  const [boardOpen, setBoardOpen] = useState<{ id: string; name: string } | null>(null);
  const [boardPicker, setBoardPicker] = useState(false);
  const [handledBoard, setHandledBoard] = useState(0);
  const [cutMode, setCutMode] = useState<"rect" | "lasso">("rect");
  const [pagePaper, setPagePaper] = useState<(typeof extraPagePapers)[number]>("lined");
  const [capturing, setCapturing] = useState(false);
  const [backTo, setBackTo] = useState<{ top: number; id: string; label: string }>();
  const [cutDrag, setCutDrag] = useState<{ start: [number, number]; end: [number, number]; points: [number, number][]; model: "rect" | "lasso" }>();
  const cutDraftRef = useRef<{ start: [number, number]; end: [number, number]; points: [number, number][]; model: "rect" | "lasso" } | undefined>(undefined);
  const [labels, setLabels] = useState<GlassLabel[]>([]);
  const [study, setStudy] = useState<StudyState>({ exam: false, labelsHidden: false });
  const [revealed, setRevealed] = useState<Set<string>>(new Set());
  const [labelEditing, setLabelEditing] = useState<string>();
  const [examOpen, setExamOpen] = useState(false);
  const [examMarkedOnly, setExamMarkedOnly] = useState(true);
  const [examIndex, setExamIndex] = useState(0);
  const [traces, setTraces] = useState<TraceMark[]>([]);
  const [sheetLabels, setSheetLabels] = useState<SheetLabel[]>([]);
  const [measures, setMeasures] = useState<MeasureMark[]>([]);
  const [compares, setCompares] = useState<CompareMark[]>([]);
  const [voices, setVoices] = useState<VoiceMemo[]>([]);
  const [timelines, setTimelines] = useState<TimelineMark[]>([]);
  const [quotes, setQuotes] = useState<QuoteMark[]>([]);
  const timelineDock = useTimelineDock();
  const [timestamps, setTimestamps] = useState<TimestampMark[]>([]);
  // OM-162/163: running transcriptions by timeline, the passage pin playback is on, seeks asked from the page.
  const [transcribing, setTranscribing] = useState<Record<string, string>>({});
  const [following, setFollowing] = useState<string>();
  const [timelineSeek, setTimelineSeek] = useState<Record<string, { t: number; at: number }>>({});
  const [mediaChoice, setMediaChoice] = useState<HTMLElement[]>();
  const [tiles, setTiles] = useState<TileMark[]>([]);
  const [tilesOn, setTilesOn] = useState(readGlassTiles);
  const [selectedTile, setSelectedTile] = useState<string>();
  const floatingCount = tiles.filter(tile => tile.dx || tile.dy).length;
  const tileShift = useRef(new Map<number, { dx: number; dy: number }>());
  // Each card's paragraph origin from the last measure: a drag turns the dropped spot back into an offset.
  const cardOrigins = useRef(new Map<string, { start: number; top: number }>());
  const offsetOf = (block: GlassBlock, point: { x: number; y: number }, rtl = false) => {
    const shift = tileShift.current.get(block.line) ?? { dx: 0, dy: 0 };
    return offsetIn(block, { x: point.x - shift.dx, y: point.y - shift.dy }, rtl);
  };
  const nearestAt = (point: { x: number; y: number }) => nearestBlock(blocks.current, point, block => tileShift.current.get(block.line));
  const [voice, setVoice] = useState<Pick<VoiceInfo, "configured" | "valid" | "key" | "language" | "notes">>({ configured: false, valid: false, key: voiceDefaults.defaultKey, language: "auto", notes: [] });
  const [run, setRun] = useState<VoiceRun>();
  const runRef = useRef<VoiceRun | undefined>(undefined);
  const voiceStarting = useRef(false);
  const alive = useRef(true);
  const recorder = useRef<VoiceRecorder | undefined>(undefined);
  const voiceTick = useRef<number | undefined>(undefined);
  const lecture = useRef<{ recorder: LectureRecorder; chain: Promise<void>; kind: LectureSource } | undefined>(undefined);
  const [lectureKind, setLectureKind] = useState<LectureSource>("audio");
  const [sheetsOpen, setSheetsOpen] = useState<Record<string, boolean>>({});
  const [traceTool, setTraceTool] = useState<TraceTool>("pen");
  const [traceColor, setTraceColor] = useState(inkDefaults("pen").color);
  const [traceSize, setTraceSize] = useState(inkDefaults("pen").size);
  const [labelMode, setLabelMode] = useState(false);
  const [labelText, setLabelText] = useHeld("sheet-label", labelDefaults.textLimit);
  const [measureMode, setMeasureMode] = useState<MeasureMode | undefined>();
  const [calibration, setCalibration] = useState<{ image: string; line: [Point2, Point2]; frame: [number, number] } | undefined>();
  const [compareOpen, setCompareOpen] = useState(false);

  const [trash, setTrash] = useState<GlassMagnet[]>([]);
  const [layout, setLayout] = useState<Layout>({ places: {}, promptLines: {}, routes: [], names: {}, orphanArrows: [], checks: {} });
  const journalMagnets = useRef<readonly GlassMagnet[]>([]);
  const [keptFor, setKeptFor] = useState<Map<string, string>>(() => new Map());
  // The layer each mark added here went to: it can leave the page again before the journal has been read back.
  const addedTo = useRef(new Map<string, string>());
  // Marks the store never took: a delete of one is refused too, and must bring back neither the mark nor its count.
  const neverSaved = useRef(new Set<string>());
  useLayoutEffect(() => { journalMagnets.current = []; addedTo.current.clear(); neverSaved.current.clear(); }, [scope]);
  const kept = useMemo(() => {
    const result = new Set<string>();
    for (const [id, revision] of keptFor)
      if (revision === textHash(layout.checks[id]?.candidate?.quote ?? "")) result.add(id);
    return result;
  }, [keptFor, layout.checks]);
  const [checksCollapsed, setChecksCollapsed] = useState(false);
  const [focusedMagnet, setFocusedMagnet] = useState<string | undefined>(undefined);
  const [offscreenOpen, setOffscreenOpen] = useState(false);
  // One state holds the tool in hand and each ink tool's own settings, so no pick can change another tool.
  const [tools, setTool] = useReducer(inkToolsReducer, undefined, savedInkTools);
  const tool = tools.hand;
  const toolsRef = useRef(tools);
  useLayoutEffect(() => { toolsRef.current = tools; }, [tools]);
  const toolRef = useRef(tool);
  useLayoutEffect(() => { toolRef.current = tool; }, [tool]);
  if (tool === "ink" && note && inkNote !== note) setInkNote(note);
  const [stickerChoice, setStickerChoice] = useState<string>(stickerIds[0]);
  // A sticker picked with the pointer moves its sheet out of the way: the paragraph it is for may lie underneath.
  const [stickersTucked, setStickersTucked] = useState(false);
  if (stickersTucked && tool !== "sticker") setStickersTucked(false);
  const [customImage, setCustomImage] = useState<string>();
  const [arrowStyle, setArrowStyle] = useState<ArrowStyle>(arrowDefaults.style);
  const [arrowColor, setArrowColor] = useState<ArrowColor>(arrowDefaults.color);
  const [arrowHead, setArrowHead] = useState<ArrowHead>(arrowDefaults.head);
  const [cardSpot, setCardSpot] = useState<{ block: GlassBlock; x: number; y: number; w: number }>();
  const [freshCard, setFreshCard] = useState<string>();
  const [selected, setSelected] = useState<string>();
  const [selectedArrow, setSelectedArrow] = useState<string>();
  const surfaceDown = useRef<{ pointerId: number; x: number; y: number; tool: typeof tool } | undefined>(undefined);
  const [grid, setGrid] = useState<GlassGrid>(readGlassGrid);
  const nudged = (at: { x: number; y: number }, dx: number, dy: number) => {
    const move = (value: number, delta: number) => grid.on ? (Math.round(value / grid.size) + Math.sign(delta)) * grid.size : value + delta;
    return { x: move(at.x, rtlNow() ? -dx : dx), y: move(at.y, dy) };
  };
  const [lensOn, setLensOn] = useState(false);
  const [lens, setLens] = useState<{ x: number; y: number } | null>(null);
  const [ocrSetup, setOcrSetup] = useState<string | undefined>(() => t("Reading ink needs a text recognition program, and none is set up on this computer."));
  const [scrub, setScrub] = useState<ScrubView | null>(null);
  // The slider's requested stop while a long history replays it in the service; the next step starts from here.
  const [scrubAim, setScrubAim] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentScope, setCurrentScope] = useState(scope);
  if (currentScope !== scope) {
    setCurrentScope(scope);
    setKeptFor(new Map());
    setHistoryState(noHistory);
    setScrub(null);
    setPlaying(false);
  }
  if (playing && scrub && scrub.index >= scrub.points.length - 1) setPlaying(false);
  const scrubSession = useRef<ScrubSession | null>(null);
  const scrubRequest = useRef(0);
  const [xray, setXray] = useState<XrayView>();
  const pointer = useRef<{ x: number; y: number } | undefined>(undefined);
  const lensFrame = useRef(0);
  const lensOnRef = useRef(false);
  useLayoutEffect(() => { lensOnRef.current = lensOn; }, [lensOn]);
  const guidesEl = useRef<HTMLDivElement>(null);
  const [lastUsed, setLastUsed] = useState(readLastUsed);
  const usedNow = keepLastUsed(lastUsed, tool);
  if (usedNow !== lastUsed) setLastUsed(usedNow);
  const usedTool = useCallback((id: string) => setLastUsed(last => keepLastUsed(last, id)), []);
  useEffect(() => { try { localStorage.setItem(glassFamiliesKey, JSON.stringify(lastUsed)); } catch { /* storage unavailable */ } }, [lastUsed]);
  const gridRef = useRef(grid);
  useLayoutEffect(() => { gridRef.current = grid; }, [grid]);
  const snapCache = useRef<{ id: string; context: SnapContext } | undefined>(undefined);
  useEffect(() => { try { localStorage.setItem(glassGridKey, JSON.stringify(grid)); } catch { /* storage unavailable */ } }, [grid]);
  const [viewport, setViewport] = useState<Viewport>({ top: 0, height: 0, width: 0, page: 0 });
  const [editing, setEditing] = useState<string>();
  const [openTrash, setOpenTrash] = useState(false);
  const [saved, setSaved] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [notice, setNotice] = useState("");
  const onPage = useRef(false), afterPage = useRef(notKept);
  useLayoutEffect(() => { afterPage.current = notKept; }, [notKept]);
  useLayoutEffect(() => { onPage.current = true; return () => { onPage.current = false; }; }, []);
  // One turn late: a stroke that ends because its page is going can be refused before the page has gone.
  const refuse = useCallback((reason: string) => queueMicrotask(() => { if (onPage.current) setNotice(reason); else afterPage.current?.(reason); }), [setNotice]);
  const [swapTarget, setSwapTarget] = useState<{ id: string; kind: string; line: number }>();
  // Each open gets its own panel instance, so re-opening the same element reads the journal again.
  const [swapOpen, setSwapOpen] = useState(0);
  const [mergeOpen, setMergeOpen] = useState<MergePreview>();
  const [mergeStale, setMergeStale] = useState<MergePreview>();
  const [mergeBusy, setMergeBusy] = useState(false);
  const [mergeDone, setMergeDone] = useState(false);
  const [underHost, setUnderHost] = useState<HTMLDivElement | null>(null);
  const blocks = useRef<GlassBlock[]>([]), index = useRef<BlockIndex>(indexBlocks([]));
  const spacers = useRef(new Map<string, HTMLSpanElement>());
  const picker = useRef<HTMLInputElement>(null);
  const elements = useRef<{ text: string; list: PageElement[] }>({ text: "", list: [] });
  const elementBoxes = useRef<Record<string, EndMark>>({});
  const elementNodes = useRef<Record<string, HTMLElement>>({});
  // A smart-ink arrow measures the page once, on its own stroke, not on every layout pass.
  const measureArrowsNow = useRef(false);
  const placesRef = useRef<Record<string, GlassPlacement>>({});
  const fileInput = useRef<HTMLInputElement>(null);
  const trayElement = useRef<HTMLDivElement | null>(null);
  const latest = useRef({ magnets, images, stickers, arrows, cards, clips, extraPages, cutouts, labels, study, compares, traces, measures, voices, timelines, timestamps, tiles, tilesOn, quotes, note, tool, drafts });
  // How far a draft sticky is drawn from its stored spot, so a drag or a nudge starts where it is seen.
  const spread = useRef(new Map<string, { x: number; y: number }>());
  const shownBlocks = useRef<GlassBlock[]>([]);
  const fingerprint = useRef(""), mounted = useRef(false), ready = useRef(false), loaded = useRef(!note), loadedNote = useRef<string | undefined>(undefined), dragging = useRef(false);
  useLayoutEffect(() => { latest.current = { magnets, images, stickers, arrows, cards, clips, extraPages, cutouts, labels, study, compares, traces, measures, voices, timelines, timestamps, tiles, tilesOn, quotes, note, tool, drafts }; });
  // Whether an answer still moves the open document's steps. Closing Draw does not end that when the request came before it.
  const counts = useCallback((path: unknown, place?: HistoryPlace) => path === latest.current.note
    && (owner.current === scope || owner.current === undefined && !!place && placeStands(place)), [scope]);
  // A write clears the gesture chip only when it was issued after the chip appeared, outside the chip's group.
  const glassCall = useCallback(async (request: Record<string, unknown>, chipAtStart = chipGroup.current, place?: HistoryPlace) => {
    const value = await requestGlass({ ...request, vault });
    if (value.undoState && counts(request.note, place)) {
      acceptHistory(value.undoState, request.action === "history" ? undefined : request.action === "undo" || request.action === "redo" ? "replay" : "write", glassStepName(request));
      if (request.action !== "undo" && request.action !== "redo") historyConflict.current = undefined;
      if (chipAtStart && chipGroup.current === chipAtStart && request.historyGroup !== chipAtStart) { chipGroup.current = undefined; setChip(null); }
    }
    return value;
  }, [acceptHistory, counts, setChip, vault]);

  // A wrapped picture reserves its box in the paragraph, so the page text flows around it.
  const flow = useCallback((image: GlassImage, element: HTMLElement, width = image.w, height = image.h) => {
    let spacer = spacers.current.get(image.id);
    if (!spacer) {
      spacer = document.createElement("span");
      spacer.className = "glass-flow";
      spacer.dataset.glassFlow = image.id;
      spacer.contentEditable = "false";
      spacer.setAttribute("aria-hidden", "true");
      spacers.current.set(image.id, spacer);
    }
    if (spacer.parentElement !== element) element.prepend(spacer);
    const side = image.wrap === "left" ? "left" : "right";
    if (spacer.style.cssFloat !== side) spacer.style.cssFloat = side;
    if (spacer.style.width !== `${width}px`) spacer.style.width = `${width}px`;
    if (spacer.style.height !== `${height}px`) spacer.style.height = `${height}px`;
    return spacer;
  }, []);

  const dropSpacers = useCallback((keep: Set<string>) => {
    for (const [id, spacer] of spacers.current) if (!keep.has(id)) { spacer.remove(); spacers.current.delete(id); }
  }, []);

  const measure = useCallback(() => {
    const surface = layer.current;
    if (!surface) return;
    for (const name of ["measure:start", "context", "blocks", "indexed", "anchored", "placed", "page", "measure:end"]) performance.clearMarks(`omarkie:glass-${name}`);
    performance.clearMeasures("omarkie:glass-measure");
    performance.mark("omarkie:glass-measure:start");
    if (!mounted.current) performance.mark("omarkie:glass-open-context");
    performance.mark("omarkie:glass-context");
    blocks.current = liveBlocks(editor()?.readingContext(), root);
    if (!mounted.current) performance.mark("omarkie:glass-open-extracted");
    performance.mark("omarkie:glass-extracted");
    index.current = indexBlocks(blocks.current);
    const indexedAt = performance.mark("omarkie:glass-indexed").startTime;
    const byLine = new Map(blocks.current.map(block => [block.line, block]));
    const frame = surface.getBoundingClientRect();
    const places: Record<string, GlassPlacement> = {};
    const needsArrows = latest.current.arrows.length > 0 || latest.current.tool === "arrow"
      || latest.current.labels.length > 0 || latest.current.tool === "label" || measureArrowsNow.current;
    const lines = new Map<string, number | null>();
    // Exact block first, then the six-landmark resolver: an edited paragraph keeps its mark.
    const matchLine = (anchor: Parameters<typeof matchIndexed>[1] | undefined) => {
      if (!anchor) return null;
      const key = JSON.stringify(anchor.landmarks);
      let line = lines.get(key);
      if (line === undefined) {
        line = matchIndexed(index.current, anchor);
        if (line === null) {
          const hit = resolveAnchor(anchor, blocks.current);
          line = hit.confidence >= reanchorThresholds.check ? hit.line : null;
        }
        lines.set(key, line);
      }
      return line;
    };
    performance.mark("omarkie:glass-anchored");
    const anchored = [...latest.current.magnets, ...latest.current.stickers, ...latest.current.timelines, ...latest.current.images,
      ...latest.current.cards, ...latest.current.voices, ...latest.current.labels, ...latest.current.clips, ...latest.current.cutouts,
      ...latest.current.extraPages, ...latest.current.measures, ...latest.current.compares, ...latest.current.quotes];
    // One bulk pass answers every mark: the check tray lists what moved, nothing is deleted.
    const checks: Layout["checks"] = {};
    const rows = new Map<string, ReanchorRow>();
    const anchoredEntries = anchored.flatMap(mark => "anchor" in mark && mark.anchor ? [{ id: mark.id, anchor: mark.anchor }] : []);
    for (const row of bulkReanchor(anchoredEntries, blocks.current, index.current)) {
      rows.set(row.id, row);
      // Every unsure mark is listed; the tray puts the ones it could place first, so the reader
      // confirms a spot before hunting for a paragraph that is gone.
      if (row.state !== "placed") checks[row.id] = { line: row.line, confidence: row.confidence, tier: row.tier, old: row.old, ...(row.candidate ? { candidate: row.candidate } : {}) };
    }
    // Placement follows the tray: a mark the resolver could only guess at (state "tray") stays
    // an orphan until the reader says where it belongs.
    const lineOf = (mark: { id: string; anchor?: GlassAnchor }) => {
      const row = rows.get(mark.id);
      if (row) return row.state === "tray" ? null : row.line;
      return matchLine(mark.anchor);
    };
    // Pictures and clipped paper are spatial objects: the saved spot is the placement, so a lost
    // quote never hides them; the resolver still decides which paragraph they ride.
    const spatialOf = (mark: { id: string; anchor?: GlassAnchor }) => {
      const row = rows.get(mark.id);
      return row ? row.line : matchLine(mark.anchor);
    };
    const rtl = rtlNow();
    const paragraphRects = new Map<number, { left: number; right: number; top: number; width: number; height: number }>();
    let pageRect: DOMRect | undefined;
    const rectOf = (line: number | null) => {
      if (line === null) return;
      const cached = paragraphRects.get(line);
      if (cached) return cached;
      const element = byLine.get(line)?.element;
      if (element) {
        const rect = element.getBoundingClientRect();
        paragraphRects.set(line, rect);
        return rect;
      }
      const top = editor()?.topOfLine(line);
      if (top === null || top === undefined) return;
      pageRect ??= root.getBoundingClientRect();
      const rect = { left: pageRect.left, right: pageRect.right, top: frame.top + top, width: pageRect.width, height: 0 };
      paragraphRects.set(line, rect);
      return rect;
    };
    // Tiles first: a moved tile carries everything stuck to its blocks, so their paragraphs read shifted.
    let tileList: TileBox[] | undefined;
    tileShift.current = new Map();
    // Stored tiles are floating blocks too, so they are measured with the ice off as well.
    if (latest.current.tilesOn || latest.current.tiles.length) {
      const marks = new Map<number, TileMark>();
      for (const tile of latest.current.tiles) { const line = matchLine(tile.anchor); if (line !== null && !marks.has(line)) marks.set(line, tile); }
      const rects: TileRect[] = [];
      for (const block of blocks.current) {
        if (!block.element) continue;
        const rect = block.element.getBoundingClientRect();
        if (!rect.width || !rect.height) continue;
        paragraphRects.set(block.line, rect);
        rects.push({ line: block.line, x: rect.left - frame.left, y: rect.top - frame.top, w: rect.width, h: rect.height });
      }
      tileList = tileBoxes(rects, marks);
      for (const box of tileList) {
        if (!box.dx && !box.dy || box.copy) continue;
        for (const line of box.lines) {
          tileShift.current.set(line, { dx: box.dx, dy: box.dy });
          const rect = paragraphRects.get(line);
          if (rect) paragraphRects.set(line, new DOMRect(rect.left + box.dx, rect.top + box.dy, rect.width, rect.height));
        }
      }
    }
    const placedAt = performance.mark("omarkie:glass-placed").startTime;
    // A lifted mark has no landmarks and keeps the spot it stood on; it is a paper object, not a stray.
    const freeAt = (id: string, x: number, y: number, w: number, h: number) => {
      places[id] = { status: "resolved", x: rtl ? frame.width - w - x : x, y, width: w, height: h };
    };
    for (const mark of [...latest.current.magnets, ...latest.current.stickers, ...latest.current.timelines]) {
      if (!mark.anchor?.landmarks.length) { freeAt(mark.id, mark.x, mark.y, mark.w, mark.h); continue; }
      // A timeline rides the media block it was made from; like pictures, it keeps its spot.
      const line = "src" in mark ? spatialOf(mark) : lineOf(mark);
      const rect = rectOf(line);
      if (!rect) { places[mark.id] = { status: "orphan" }; continue; }
      const start = rtl ? rect.right - frame.left : rect.left - frame.left;
      places[mark.id] = { status: "resolved", x: rtl ? start - mark.w - mark.x : start + mark.x, y: rect.top - frame.top + mark.y, width: mark.w, height: mark.h };
    }
    const flowing = new Set<string>();
    const mediaShown = layers.media.visible;
    for (const memo of latest.current.voices) {
      const line = lineOf(memo);
      const rect = rectOf(line);
      if (!rect) { places[memo.id] = { status: "orphan" }; continue; }
      places[memo.id] = { status: "resolved", x: rect.left - frame.left + memo.x, y: rect.top - frame.top + memo.y, width: memo.w, height: memo.h };
    }
    // OM-163: a passage pin is a band over its paragraph.
    for (const stamp of latest.current.timestamps) {
      if (!stamp.anchor) continue;
      const rect = rectOf(lineOf(stamp));
      if (!rect) { places[stamp.id] = { status: "orphan" }; continue; }
      places[stamp.id] = { status: "resolved", x: rect.left - frame.left, y: rect.top - frame.top, width: rect.width, height: rect.height };
    }
    for (const image of latest.current.images) {
      if (!image.anchor?.landmarks.length) { freeAt(image.id, image.x, image.y, image.w, image.h); continue; }
      const line = spatialOf(image);
      const element = line === null ? undefined : byLine.get(line)?.element;
      const rect = rectOf(line);
      if (!rect) { places[image.id] = { status: "orphan" }; continue; }
      if (element && mediaShown && (image.wrap === "left" || image.wrap === "right")) {
        // A float may use at most 60% of the measure, so its text keeps a readable column.
        const limit = Math.round((element.clientWidth || 0) * 0.6);
        const width = limit > 0 ? Math.max(imageDefaults.minW, Math.min(image.w, limit)) : image.w;
        const height = width === image.w ? image.h : Math.max(imageDefaults.minH, Math.round(width / image.aspect));
        const spacer = flow(image, element, width, height);
        const rect = spacer.getBoundingClientRect();
        flowing.add(image.id);
        places[image.id] = { status: "resolved", x: rect.left - frame.left, y: rect.top - frame.top, width, height };
      } else {
        places[image.id] = { status: "resolved", x: rect.left - frame.left + image.x, y: rect.top - frame.top + image.y, width: image.w, height: image.h };
      }
    }
    // Pills keep to the margin column; a pill that would land on another slides down instead of stacking on it.
    const pillSpots: { x: number; y: number }[] = [];
    const promptLines: Record<string, number> = Object.create(null);
    for (const card of latest.current.cards) {
      const line = lineOf(card);
      const element = line === null ? undefined : byLine.get(line)?.element;
      if (card.card === "prompt") {
        if (line === null) places[card.id] = { status: "orphan" };
        else if (element) promptLines[card.id] = line;
        continue;
      }
      // A free card measures from the same element it was placed against: the last block on its line that is on the page.
      const own = card.free && line !== null ? blocks.current.findLast(block => block.line === line && block.element)?.element : undefined;
      const rect = (own && tileShift.current.size === 0 ? own.getBoundingClientRect() : undefined) ?? rectOf(line);
      if (!rect) { places[card.id] = { status: "orphan" }; continue; }
      const start = rtl ? rect.right - frame.left : rect.left - frame.left;
      cardOrigins.current.set(card.id, { start, top: rect.top - frame.top });
      // A free card is where the reader put it, offset from its paragraph like a sticky note.
      if (card.free) {
        places[card.id] = { status: "resolved", x: Math.max(0, rtl ? start - card.w - card.x : start + card.x), y: rect.top - frame.top + card.y, width: card.w, height: 0 };
        continue;
      }
      const spot = pillPlacement(rect, frame);
      const x = spot.width === 24 ? spot.x : insideSurface(spot.x + card.x, spot.width, frame.width);
      let y = spot.y + card.y;
      while (pillSpots.some(other => Math.abs(other.x - x) < spot.width + 8 && y < other.y + 28 && other.y < y + 28)) y += 28;
      pillSpots.push({ x, y });
      places[card.id] = { status: "resolved", x, y, width: spot.width, height: 0 };
    }
    // G13: clipped pages, cutouts and extra sheets are pinned to their paragraph like paper.
    const pins: Record<string, PinGeometry> = {};
    for (const clip of latest.current.clips) {
      const line = lineOf(clip);
      const rect = rectOf(line);
      if (!rect) { places[clip.id] = { status: "orphan" }; continue; }
      // OM-202: a pinned piece rides its words; one whose words are gone falls back to its paragraph.
      const element = clip.pin && line !== null ? byLine.get(line)?.element : undefined;
      const pin = element ? pinGeometry(clip, element, frame) : undefined;
      if (pin) {
        pins[clip.id] = pin;
        places[clip.id] = { status: "resolved", x: pin.home.x + clip.x, y: pin.home.y + clip.y, width: pin.home.w, height: pin.home.h };
        continue;
      }
      places[clip.id] = { status: "resolved", x: rect.left - frame.left + clip.x, y: rect.top - frame.top + clip.y,
        width: clip.folded ? clipDefaults.foldedW : clip.w, height: clip.folded ? clipDefaults.foldedH : clip.h };
    }
    for (const page of latest.current.extraPages) {
      const line = lineOf(page);
      const rect = rectOf(line);
      if (!rect) { places[page.id] = { status: "orphan" }; continue; }
      places[page.id] = { status: "resolved", x: rect.left - frame.left + page.x, y: rect.top - frame.top + page.y, width: page.w, height: page.h };
    }
    for (const cutout of latest.current.cutouts) {
      const line = lineOf(cutout);
      const rect = rectOf(line);
      if (!rect) { places[cutout.id] = { status: "orphan" }; continue; }
      places[cutout.id] = { status: "resolved", x: rect.left - frame.left + cutout.x, y: rect.top - frame.top + cutout.y, width: cutout.w, height: cutout.h };
    }
    for (const compare of latest.current.compares) {
      const line = lineOf(compare);
      const rect = rectOf(line);
      if (!rect) { places[compare.id] = { status: "orphan" }; continue; }
      places[compare.id] = { status: "resolved", x: rect.left - frame.left + compare.x, y: rect.top - frame.top + compare.y,
        width: compare.w, height: compare.h };
    }
    const quoteBoxes: Record<string, QuoteBox[]> = {};
    for (const mark of latest.current.quotes) {
      const line = lineOf(mark), element = line === null ? undefined : byLine.get(line)?.element;
      const range = element?.isConnected ? quoteRange(element, mark.quote) : undefined;
      const boxes = range ? [...range.getClientRects()].filter(rect => rect.width > 1 && rect.height > 1)
        .map(rect => ({ x: Math.round(rect.left - frame.left), y: Math.round(rect.top - frame.top), w: Math.round(rect.width), h: Math.round(rect.height) })) : [];
      if (!boxes.length) { places[mark.id] = { status: "orphan" }; continue; }
      quoteBoxes[mark.id] = boxes;
      const left = Math.min(...boxes.map(box => box.x)), top = Math.min(...boxes.map(box => box.y));
      places[mark.id] = { status: "resolved", x: left, y: top, width: Math.max(...boxes.map(box => box.x + box.w)) - left, height: Math.max(...boxes.map(box => box.y + box.h)) - top };
    }
    // GS-08: a narrower window draws every mark inside the surface; the journal keeps the saved spot.
    for (const place of Object.values(places)) if (place.status === "resolved") place.x = insideSurface(place.x, place.width, frame.width);
    spread.current = new Map();
    const proposed = new Set(latest.current.drafts.map(row => row.id));
    if (proposed.size) {
      // Only drafts still where they were proposed move: one the reader dragged or nudged stays put.
      const loose: Parameters<typeof spreadNotes>[0][number][] = [], taken: Parameters<typeof spreadNotes>[1][number][] = [];
      for (const sticky of latest.current.magnets) {
        const place = places[sticky.id];
        if (place?.status !== "resolved") continue;
        const size = sticky.folded ? { w: stickyDefaults.folded, h: stickyDefaults.folded } : { w: place.width, h: place.height };
        const rect = proposed.has(sticky.id) && (sticky.x === 560 || sticky.x === 0) && sticky.y % 120 === 0 ? rectOf(lineOf(sticky)) : undefined;
        if (rect) loose.push({ id: sticky.id, x: place.x, y: place.y, ...size, cited: { x: rect.left - frame.left, y: rect.top - frame.top, w: rect.width, h: rect.height } });
        else taken.push({ x: place.x, y: place.y, ...size });
      }
      for (const [id, spot] of spreadNotes(loose, taken, frame.width, rtl)) {
        const place = places[id];
        if (place.status !== "resolved") continue;
        spread.current.set(id, { x: (spot.x - place.x) * (rtl ? -1 : 1), y: spot.y - place.y });
        place.x = spot.x; place.y = spot.y;
      }
    }
    dropSpacers(flowing);
    placesRef.current = places;
    let routed: { routes: ArrowRoute[]; orphans: string[] } = { routes: [], orphans: [] };
    const names: Record<string, { from: string; to: string }> = {};
    // Element boxes and arrow routing cost one rect per paragraph; skip them until arrows need the page.
    if (needsArrows) {
      const text = editor()?.readingContext()?.text;
      if (text !== undefined && text !== elements.current.text) elements.current = { text, list: markdownElements(text) };
      const list = elements.current.list;
      const boxes: Record<string, EndMark> = {}, nodes: Record<string, HTMLElement> = {};
      for (const element of list) {
        const node = elementNode(root, element, list);
        const rect = node?.getBoundingClientRect();
        if (!node || !rect?.width || !rect.height) continue;
        boxes[element.id] = { x: rect.left - frame.left, y: rect.top - frame.top, width: rect.width, height: rect.height };
        nodes[element.id] = node;
      }
      elementBoxes.current = boxes;
      elementNodes.current = nodes;
      const chosenAt = (line: number, id?: string) => {
        const at = list.filter(element => element.blockLine === line);
        return (id ? at.find(element => element.id === id) : undefined) ?? at[0];
      };
      const ends: ArrowEndContext = {
        line: matchLine,
        elementAt: (line, id) => { const chosen = chosenAt(line, id); return chosen ? boxes[chosen.id] : undefined; },
        magnet: id => { const place = places[id]; return place?.status === "resolved" ? place : undefined; },
        word: (line, id, word) => {
          const chosen = chosenAt(line, id), node = chosen ? nodes[chosen.id] : undefined;
          const rect = node ? wordRect(node, word) : undefined;
          return rect ? { x: rect.left - frame.left, y: rect.top - frame.top, width: rect.width, height: rect.height } : undefined;
        },
      };
      routed = routeArrows(latest.current.arrows, ends);
      for (const arrow of latest.current.arrows)
        names[arrow.id] = { from: endName(arrow.from, list, ends, latest.current), to: endName(arrow.to, list, ends, latest.current) };
    } else { elementBoxes.current = {}; elementNodes.current = {}; }
    let marker: GlassPlacement | undefined;
    if (fixture && !seeds?.length) {
      let anchor = fixtureAnchor();
      if (!anchor) {
        const paragraph = blocks.current.find(block => block.element?.tagName === "P" && !!block.element.textContent?.trim());
        if (paragraph) { anchor = captureAnchor(paragraph, blocks.current); rememberFixtureAnchor(anchor); }
      }
      if (anchor) marker = placeAnchor(anchor, { x: 0, y: 0 }, blocks.current, surface);
    }
    // Size the paper grid after the measurements, so this write never forces a second layout.
    const page = `${Math.max(scroller.scrollHeight, frame.height)}px`;
    if (surface.style.getPropertyValue("--glass-page") !== page) surface.style.setProperty("--glass-page", page);
    performance.mark("omarkie:glass-page");
    if (!mounted.current) { mounted.current = true; performance.mark("omarkie:glass-mounted"); }
    performance.mark("omarkie:glass-measure:end");
    const measured = performance.measure("omarkie:glass-measure", "omarkie:glass-measure:start", "omarkie:glass-measure:end");
    surface.dataset.measureMs = measured.duration.toFixed(2);
    surface.dataset.glassMeasures = String(Number(surface.dataset.glassMeasures ?? 0) + 1);
    const durations = (window as unknown as { __glassDurations?: { total: number; magnet: number }[] }).__glassDurations;
    if (durations) durations.push({ total: measured.duration, magnet: placedAt - indexedAt });
    const labelPins = latest.current.labels.map(label => {
      const box = labelBox(label, places, elementBoxes.current);
      return box ? [label.id, Math.round(labelPoint(box, label.nx, label.ny).x), Math.round(labelPoint(box, label.nx, label.ny).y)] : [label.id, null];
    });
    const examMounted = latest.current.study.exam ? blocks.current.flatMap(block => {
      if (!block.element) return [];
      const rect = block.element.getBoundingClientRect();
      return [`${block.line}:${Math.round(rect.left - frame.left)}:${Math.round(rect.top - frame.top)}:${Math.round(rect.width)}:${Math.round(rect.height)}`];
    }).join(",") : null;
    const serialized = JSON.stringify([places, promptLines, routed.routes, names, routed.orphans, marker ?? null, loaded.current, labelPins, checks, tileList ?? null, examMounted, quoteBoxes, pins]);
    const shown = shownBlocks.current;
    const blocksMoved = blocks.current.length !== shown.length || blocks.current.some((block, at) => block.line !== shown[at]?.line || block.element !== shown[at]?.element);
    if (serialized === fingerprint.current && !blocksMoved) return;
    fingerprint.current = serialized;
    shownBlocks.current = blocks.current;
    setLayout({ places, promptLines, routes: routed.routes, names, orphanArrows: routed.orphans, checks, fixture: marker, loaded: loaded.current, quotes: quoteBoxes, pins, blocks: blocks.current, index: index.current, boxes: elementBoxes.current, ...(tileList ? { tiles: tileList } : {}) });
  }, [dropSpacers, editor, fixture, flow, layers, root, rtlNow, scroller, seeds]);

  useEffect(() => () => { for (const spacer of spacers.current.values()) spacer.remove(); spacers.current.clear(); }, []);

  useLayoutEffect(() => {
    if (layout.loaded && !ready.current) { ready.current = true; performance.mark("omarkie:glass-ready"); }
  }, [layout.loaded]);

  // The host announces only outside writes; the rail recounts after this window adds or removes a mark.
  const recount = useCallback(() => {
    const path = latest.current.note;
    if (!path || !scope) return;
    void queueGlassRead(scope, () => owner.current === scope && path === latest.current.note, async fresh => {
      const value = await glassCall({ note: path, action: "layers" }).catch(() => undefined);
      if (fresh() && value?.layers) publishGlassLayers(scope, value.layers, value.counts, { stack: value.stack, members: value.members });
    });
  }, [glassCall, scope]);

  // Adding to a layer that does not show would look like nothing happened, so it shows again first.
  const revealLayer = useCallback((id: string, historyGroup?: string) => {
    const path = latest.current.note;
    const { note: shownScope, layers: states, stack, solo } = readGlassLayers();
    const state = shownScope === scope ? states[id] : undefined;
    if (!path || !scope || !state) return;
    const alone = !!solo && solo !== id;
    const patch = { ...(state.visible ? {} : { visible: true }), ...(state.opacity ? {} : { opacity: 100 }) };
    if (!alone && !Object.keys(patch).length) return;
    if (alone) soloGlassLayer(scope, undefined);
    if (Object.keys(patch).length) {
      patchGlassLayer(scope, id, patch);
      void queueGlassWrite(scope, () => glassCall({ note: path, action: "layer", layer: id, ...patch, historyGroup })).catch(error => refuse(message(error)));
    }
    const standard = (glassLayerNames as Record<string, string>)[id];
    const name = stack.find(entry => entry.id === id)?.name;
    setNotice(t("{{layer}} layer shown again.", { layer: standard && (!name || name === standard) ? t(standard) : name ?? id }));
  }, [glassCall, refuse, scope, setNotice]);

  // One write at a time, in the order the hand made them: a fresh note must exist before its text lands.
  const pendingWrites = useRef(0);
  const readDepths = useCallback(async (path: string) => {
    const value = await glassCall({ note: path, action: "history" });
    if ((owner.current ?? scope) === scope) acceptHistory(value);
  }, [acceptHistory, glassCall, scope]);
  // Which layer counts a mark that is added, deleted or put back, before the store has answered.
  const markStep = useCallback((mark: string, action: string, added: string | null): GlassMarkStep | undefined => {
    if (added) {
      addedTo.current.set(mark, added);
      return { mark, layer: added, act: "add" };
    }
    if ((action !== "delete" && action !== "restore") || neverSaved.current.has(mark)) return undefined;
    const known = journalMagnets.current.find(magnet => magnet.id === mark);
    const layer = readGlassLayers().members[mark] ?? addedTo.current.get(mark) ?? glassLayerOf(String(known?.kind ?? known?.fields.kind ?? ""));
    return layer ? { mark, layer, act: action } : undefined;
  }, []);
  const send = useCallback((request: Record<string, unknown>, place = historyPlace()) => {
    const path = latest.current.note;
    if (!path || !scope) return Promise.resolve(undefined);
    const replay = request.action === "undo" || request.action === "redo";
    if (!replay) historyConflict.current = undefined;
    const mutation: Record<string, unknown> = { note: path, ...request };
    // The pencil on a layer a person made sends new marks there; ink keeps its shared surface.
    const active = activeGlassLayer(scope);
    const fields = request.fields as Record<string, unknown> | undefined;
    if (request.action === "add" && active && fields && typeof fields === "object" && !manualLayerId(fields.layer)) {
      const home = glassLayerOf(String(fields.kind ?? ""));
      if (home && home !== "ink") mutation.fields = { ...fields, layer: active };
    }
    const added = request.action === "add" ? mutation.fields as Record<string, unknown> | undefined : undefined;
    const target = added ? manualLayerId(added.layer) ? String(added.layer) : glassLayerOf(String(added.kind ?? ""))
      : request.action === "voice-memo" || (request.action === "board" && request.mode === "add") ? "media" : null;
    // Showing the layer and adding to it are one step, so one Undo takes both back.
    const group = (request.historyGroup ?? historyGroup.current ?? (target ? crypto.randomUUID() : undefined)) as string | undefined;
    if (group) mutation.historyGroup = group;
    if (target) revealLayer(target, group);
    const mark = typeof request.magnet === "string" ? request.magnet : undefined;
    const step = mark ? markStep(mark, String(request.action), added ? target : null) : undefined;
    const chipAtSend = chipGroup.current;
    pendingWrites.current += 1;
    setSaved("saving");
    const write = queueGlassWrite(scope, async () => {
      // Without the depths before it, a replay cannot be told from a step that was already gone.
      if (replay && !historyNow.current) await readDepths(path);
      const value = await glassCall(mutation, chipAtSend, place);
      if (replay && counts(path, place)) acceptHistory(value, "replay");
      if (Array.isArray(value.trash)) setTrash(value.trash);
      pendingWrites.current = Math.max(0, pendingWrites.current - 1);
      if (pendingWrites.current === 0) setSaved("saved");
      if (mark) neverSaved.current.delete(mark);
      if (["add", "delete", "restore", "voice-memo"].includes(String(request.action)) || (request.action === "set" && fields && "layer" in fields)) recount();
      return value;
    }, step).catch(error => {
      pendingWrites.current = Math.max(0, pendingWrites.current - 1);
      setSaved("error");
      refuse(message(error));
      if (mark && (added || target)) neverSaved.current.add(mark);
      return undefined;
    });
    // An online search counts when its finds land: Undo must not wait on the network for something not on the page yet.
    return replay || request.action === "study-find" ? write : stepComing("glass", write, place);
  }, [acceptHistory, counts, glassCall, markStep, readDepths, recount, refuse, revealLayer, scope]);

  // Off the page at once; back where it was when the store refuses, unless another note is open by then.
  const deleteMark = useCallback((id: string, putBack: () => void, historyGroup?: string) => {
    const path = latest.current.note;
    void send({ action: "delete", magnet: id, ...(historyGroup ? { historyGroup } : {}) }).then(value => {
      if (!value && scope && owner.current === scope && latest.current.note === path && !neverSaved.current.has(id)) putBack();
    });
  }, [scope, send]);
  const takeOff = useCallback((id: string, historyGroup?: string) => {
    const own = (item: { id: string }) => item.id === id;
    // What lies on a picture, compares it or marks a moment of a recording leaves and returns with it.
    const onPicture = (item: { id: string; image: string }) => item.id === id || item.image === id;
    const taken = [
      takeOut(setMagnets, own), takeOut(setImages, own), takeOut(setStickers, own), takeOut(setArrows, own), takeOut(setCards, own),
      takeOut(setLabels, own), takeOut(setClips, own), takeOut(setExtraPages, own), takeOut(setComments, own), takeOut(setCutouts, own),
      takeOut(setVoices, own), takeOut(setQuotes, own), takeOut(setTiles, own), takeOut(setTimelines, own), takeOut(setDrafts, own),
      takeOut(setTraces, onPicture), takeOut(setSheetLabels, onPicture), takeOut(setMeasures, onPicture),
      takeOut(setCompares, item => item.id === id || item.left === id || item.right === id),
      takeOut(setTimestamps, item => item.id === id || item.timeline === id),
    ];
    setSelected(current => current === id ? undefined : current);
    setSelectedArrow(current => current === id ? undefined : current);
    deleteMark(id, () => { for (const putBack of taken) putBack(); }, historyGroup);
  }, [deleteMark, setSelected, setSelectedArrow]);

  const loadSeq = useRef(0);
  // One mapping from stored magnets to the live layers; the scrub replays the same shapes
  // from the journal without touching the current state.
  const applyMagnets = useCallback((incoming: readonly GlassMagnet[]) => {
    journalMagnets.current = incoming;
    const nextKept = new Map<string, string>();
    const stickies: StickyNote[] = [], nextImages: GlassImage[] = [], nextStickers: StickerMark[] = [], nextArrows: ArrowMark[] = [], nextCards: GlassCard[] = [], nextLabels: GlassLabel[] = [];
    const nextClips: ClipPage[] = [], nextPages: ExtraPage[] = [], nextCutouts: Cutout[] = [];
    const nextTraces: TraceMark[] = [], nextSheetLabels: SheetLabel[] = [], nextMeasures: MeasureMark[] = [], nextCompares: CompareMark[] = [];
    const nextVoices: VoiceMemo[] = [];
    const nextTimelines: TimelineMark[] = [], nextTimestamps: TimestampMark[] = [], nextTiles: TileMark[] = [], nextQuotes: QuoteMark[] = [];
    const landmarks: GlassMagnet[] = [], nextComments: GlassMagnet[] = [], nextInk: GlassMagnet[] = [], nextBoards: BoardMark[] = [];
    for (const magnet of incoming) {
      const anchor = magnet.fields?.anchor;
      if (anchor && typeof anchor === "object" && "acceptedFor" in anchor
        && typeof anchor.acceptedFor === "string" && /^[a-f0-9]{16}$/.test(anchor.acceptedFor)) nextKept.set(magnet.id, anchor.acceptedFor);
      // A lifted mark keeps its kind in fields while the journal line names the lift itself.
      const kind = (magnet.fields?.kind as string | undefined) ?? magnet.kind;
      if (kind === "sticky") {
        const sticky = stickyFromMagnet(magnet);
        if (sticky) stickies.push(sticky);
      } else if (kind === "image") {
        const picture = imageFromMagnet(magnet);
        if (picture) nextImages.push(picture);
      } else if (kind === "sticker") {
        const stamp = stickerFromMagnet(magnet);
        if (stamp) nextStickers.push(stamp);
      } else if (kind === "arrow") {
        const arrow = arrowFromMagnet(magnet);
        if (arrow) nextArrows.push(arrow);
      } else if (kind === "card") {
        const card = cardFromMagnet(magnet);
        if (card) nextCards.push(card);
      } else if (kind === "label") {
        const label = labelFromMagnet(magnet);
        if (label) nextLabels.push(label);
      } else if (kind === "clip") {
        const clip = clipFromMagnet(magnet);
        if (clip) nextClips.push(clip);
      } else if (kind === "extra-page") {
        const page = extraPageFromMagnet(magnet);
        if (page) nextPages.push(page);
      } else if (kind === "cutout") {
        const cutout = cutoutFromMagnet(magnet);
        if (cutout) nextCutouts.push(cutout);
      } else if (kind === "trace") {
        const trace = traceFromMagnet(magnet);
        if (trace) nextTraces.push(trace);
      } else if (kind === "sheet-label") {
        const label = sheetLabelFromMagnet(magnet);
        if (label) nextSheetLabels.push(label);
      } else if (kind === "measure") {
        const measure = measureFromMagnet(magnet);
        if (measure) nextMeasures.push(measure);
      } else if (kind === "compare") {
        const compare = compareFromMagnet(magnet);
        if (compare) nextCompares.push(compare);
      } else if (kind === "timeline") {
        const timeline = timelineFromMagnet(magnet, documentId);
        if (timeline) nextTimelines.push(timeline);
      } else if (kind === "timestamp") {
        const stamp = timestampFromMagnet(magnet);
        if (stamp) nextTimestamps.push(stamp);
      } else if (kind === "voice") {
        const memo = voiceFromMagnet(magnet);
        if (memo) nextVoices.push(memo);
      } else if (kind === "tile") {
        const tile = tileFromMagnet(magnet);
        if (tile) nextTiles.push(tile);
      } else if (kind === "highlight" || kind === "cover" || kind === "link") {
        const quote = quoteFromMagnet(magnet);
        if (quote) nextQuotes.push(quote);
      } else if (kind === "comment") nextComments.push(magnet);
      else if (kind === "ink") nextInk.push(magnet);
      else {
        const board = boardFromMagnet(magnet);
        if (board) nextBoards.push(board);
        landmarks.push(magnet);
      }
    }
    setKeptFor(nextKept);
    setMagnets(stickies);
    setImages(nextImages);
    setStickers(nextStickers);
    setArrows(nextArrows);
    setCards(previous => JSON.stringify(previous) === JSON.stringify(nextCards) ? previous : nextCards);
    setLandmarks(previous => JSON.stringify(previous) === JSON.stringify(landmarks) ? previous : landmarks);
    setBoards(previous => JSON.stringify(previous) === JSON.stringify(nextBoards) ? previous : nextBoards);
    setComments(previous => JSON.stringify(previous) === JSON.stringify(nextComments) ? previous : nextComments);
    // Always a fresh list: the pencil draws ahead of the journal, so an empty read after an empty read must still reconcile it.
    setInk(nextInk);
    setLabels(previous => JSON.stringify(previous) === JSON.stringify(nextLabels) ? previous : nextLabels);
    setClips(previous => JSON.stringify(previous) === JSON.stringify(nextClips) ? previous : nextClips);
    setExtraPages(previous => JSON.stringify(previous) === JSON.stringify(nextPages) ? previous : nextPages);
    setCutouts(previous => JSON.stringify(previous) === JSON.stringify(nextCutouts) ? previous : nextCutouts);
    setTraces(previous => JSON.stringify(previous) === JSON.stringify(nextTraces) ? previous : nextTraces);
    setSheetLabels(previous => JSON.stringify(previous) === JSON.stringify(nextSheetLabels) ? previous : nextSheetLabels);
    setMeasures(previous => JSON.stringify(previous) === JSON.stringify(nextMeasures) ? previous : nextMeasures);
    setCompares(previous => JSON.stringify(previous) === JSON.stringify(nextCompares) ? previous : nextCompares);
    setVoices(previous => JSON.stringify(previous) === JSON.stringify(nextVoices) ? previous : nextVoices);
    setTimelines(previous => JSON.stringify(previous) === JSON.stringify(nextTimelines) ? previous : nextTimelines);
    setTimestamps(previous => JSON.stringify(previous) === JSON.stringify(nextTimestamps) ? previous : nextTimestamps);
    setTiles(previous => JSON.stringify(previous) === JSON.stringify(nextTiles) ? previous : nextTiles);
    setQuotes(previous => JSON.stringify(previous) === JSON.stringify(nextQuotes) ? previous : nextQuotes);
    const nextDrafts = draftRows(incoming);
    setDrafts(previous => JSON.stringify(previous) === JSON.stringify(nextDrafts) ? previous : nextDrafts);
    const nextGaps = gapRows(incoming);
    setGaps(previous => JSON.stringify(previous) === JSON.stringify(nextGaps) ? previous : nextGaps);
    return { marks: stickies.length + nextImages.length + nextStickers.length + nextArrows.length + nextCards.length + nextInk.length,
      bubbles: nextComments.length };
  }, [documentId]);

  const load = useCallback(async () => {
    const path = latest.current.note;
    if (!path || !scope || owner.current !== scope) return;
    const mine = ++loadSeq.current;
    const current = () => owner.current === scope && mine === loadSeq.current && path === latest.current.note && !scrubSession.current;
    await queueGlassRead(scope, current, async fresh => {
      try {
        const value = await glassCall({ note: path, action: "list" });
        if (!fresh()) return;
        loaded.current = true;
        loadedNote.current = path;
        applyMagnets(value.magnets ?? []);
        setPromptDue(value.promptDue);
        setTrash(value.trash ?? []);
        publishGlassLayers(scope, value.layers, value.counts ?? layerCounts(value.magnets ?? []), { stack: value.stack, members: value.members ?? layerMembers(value.magnets ?? []) });
        setSaved("saved");
        const studyState = await glassCall({ note: path, action: "study-state" }).catch(() => undefined);
        if (!fresh()) return;
        if (studyState && typeof studyState === "object") {
          const state = studyState as { exam?: unknown; labelsHidden?: unknown };
          setStudy(previous => ({
            exam: state.exam === true,
            labelsHidden: state.labelsHidden === true || (state.exam === true && previous.labelsHidden),
          }));
        }
        const undoState = await glassCall({ note: path, action: "history" });
        if (fresh()) acceptHistory(undoState);
      } catch (error) {
        if (fresh()) { setSaved("error"); setNotice(message(error)); }
      }
    });
  }, [acceptHistory, applyMagnets, glassCall, scope]);

  const changeHistory = useCallback(async (action: "undo" | "redo") => {
    const path = latest.current.note;
    if (document.activeElement instanceof HTMLElement && document.activeElement.matches("input, textarea, [contenteditable='true']")) document.activeElement.blur();
    const value = await send({ action, ...(historyConflict.current === action ? { force: true } : {}) });
    if (!value || owner.current !== scope || latest.current.note !== path) return stepKept;
    if (value.stale) {
      historyConflict.current = action;
      setNotice(t(action === "undo"
        ? "The note changed after this Glass edit. Press Undo again to restore it anyway."
        : "The note changed after this Glass edit. Press Redo again to restore it anyway."));
      return stepKept;
    }
    historyConflict.current = undefined;
    if (value.changed === false) return;
    setNotice(value.message ?? ""); setMergeDone(false); setChip(null); setSwapTarget(undefined);
    setSelected(undefined); setSelectedArrow(undefined); setEditing(undefined);
    if (value.markdownChanged) await reloadNote?.();
    if (value.highlights) window.dispatchEvent(new CustomEvent("omarkie:flatten-history", { detail: { note: path, ...value.highlights } }));
    await load();
    if (document.activeElement === document.body) trayElement.current?.querySelector<HTMLButtonElement>("button[tabindex='0']")?.focus();
  }, [send, load, reloadNote, scope, setNotice, setChip, setSwapTarget, setSelected, setSelectedArrow]);
  useEffect(() => ownHistory("glass", {
    undo: () => historyNow.current?.canUndo !== false && changeHistory("undo"),
    redo: () => historyNow.current?.canRedo !== false && changeHistory("redo"),
  }), [changeHistory]);
  // The Undo and Redo buttons and keys: the newest step of the whole app first, the Glass journal when none is recorded.
  const stepHistory = useCallback(async (action: "undo" | "redo") => {
    const redo = action === "redo";
    if (await (redo ? redoLast() : undoLast())) {
      if (document.activeElement === document.body) trayElement.current?.querySelector<HTMLButtonElement>("button[tabindex='0']")?.focus();
      return;
    }
    if (!redo || !appHistory().cut) await changeHistory(action);
  }, [changeHistory]);
  const reloadAfterMutation = useCallback(async () => { historyConflict.current = undefined; await load(); }, [load]);

  useLayoutEffect(() => {
    owner.current = scope;
    historyConflict.current = undefined;
    historyNow.current = null;
    // Ahead of the page's marks, and never skipped as a read is: a mark made while they load is counted against these depths.
    if (note && scope) void queueGlassWrite(scope, () => readDepths(note)).catch(() => undefined);
    void load();
    const subscribe = window.desktop?.onGlassChanged;
    const stop = subscribe?.((event: { note?: string; action?: string; vault?: string; markdownChanged?: boolean } | undefined) => {
      if (event?.vault && vault && event.vault !== vault) return;
      if (event && (event.note === latest.current.note || event.action === "bring" && !event.note)) {
        historyConflict.current = undefined;
        if (!event.action?.startsWith("swap-") || event.markdownChanged) setMergeDone(false);
        void load();
      }
    });
    const onFocus = () => { if (loaded.current) void load(); };
    window.addEventListener("focus", onFocus);
    const onHistory = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (detail?.note === latest.current.note && detail.vault === vault) {
        historyConflict.current = undefined;
        if (detail.history) acceptHistory(detail.history, "write", typeof detail.name === "string" ? detail.name : undefined);
        if (detail.reload) void load();
      }
    };
    window.addEventListener("omarkie:glass-history", onHistory);
    return () => {
      owner.current = undefined; loadSeq.current += 1; stop?.();
      scrubRequest.current += 1;
      scrubSession.current = null;
      window.removeEventListener("focus", onFocus); window.removeEventListener("omarkie:glass-history", onHistory);
    };
  }, [acceptHistory, load, note, readDepths, scope, vault]);

  if (boardRequest && boardRequest.note === note && handledBoard !== boardRequest.at) {
    const board = boards.find(item => item.id === boardRequest.magnet);
    // Board links wait for the first list when they just opened the note.
    if (board || layout.loaded) {
      setHandledBoard(boardRequest.at);
      if (!board) setNotice("Board not found in this note.");
      else setBoardOpen({ id: board.id, name: board.name });
    }
  }

  useEffect(() => {
    const surface = layer.current;
    if (!surface) return;
    let frame = 0;
    const schedule = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; measure(); }); };
    const sizes = new ResizeObserver(schedule);
    sizes.observe(scroller);
    sizes.observe(root);
    // Our own boxes are React output; their mutations must not schedule another pass.
    const edits = new MutationObserver(records => { if (records.every(record => surface.contains(record.target))) return; schedule(); });
    edits.observe(scroller, { childList: true, subtree: true, characterData: true });
    window.addEventListener("resize", schedule);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      sizes.disconnect();
      edits.disconnect();
      window.removeEventListener("resize", schedule);
    };
  }, [scroller, root, measure]);

  const showingArrows = arrows.length > 0 || tool === "arrow" || labels.length > 0 || tool === "label";
  useLayoutEffect(() => { measure(); }, [nodes, groups, magnets, images, stickers, arrows, cards, clips, extraPages, cutouts, labels, compares, traces, measures, voices, timelines, timestamps, tiles, quotes, tilesOn, tool, showingArrows, drafts, measure]);

  // The visible band in content coordinates: it changes with scroll, not with layout, and both the
  // arrow jump chip and the mount window read it.
  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      const next = { top: scroller.scrollTop, height: scroller.clientHeight, width: scroller.clientWidth, page: Math.max(scroller.scrollHeight, scroller.clientHeight) };
      setViewport(previous => previous.top === next.top && previous.height === next.height && previous.width === next.width && previous.page === next.page ? previous : next);
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
    update();
    update();
    scroller.addEventListener("scroll", schedule, { passive: true });
    const sizes = new ResizeObserver(schedule);
    sizes.observe(scroller);
    sizes.observe(root);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      scroller.removeEventListener("scroll", schedule);
      sizes.disconnect();
    };
  }, [scroller, root]);

  const narrowGutter = viewport.width < 1000 && cards.some(card => card.card !== "prompt");
  useLayoutEffect(() => {
    root.classList.toggle("glass-card-gutter", narrowGutter);
    return () => root.classList.remove("glass-card-gutter");
  }, [narrowGutter, root]);

  // OM-163: while a recording plays, the passage it has reached stays in view.
  useEffect(() => {
    // Passage pins draw in the glass layer, which sits beside the note root, not inside it.
    if (following) layerElement?.querySelector(`[data-glass-passage-pin="${CSS.escape(following)}"]`)?.scrollIntoView({ block: "nearest" });
  }, [following, layerElement]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), failures.has(notice) ? 10_000 : 3_000);
    return () => clearTimeout(timer);
  }, [notice]);

  if (selected && !magnets.some(item => item.id === selected) && !images.some(item => item.id === selected) && !stickers.some(item => item.id === selected)
    && !clips.some(item => item.id === selected) && !extraPages.some(item => item.id === selected) && !cutouts.some(item => item.id === selected)
    && !cards.some(item => item.id === selected) && !voices.some(item => item.id === selected) && !timelines.some(item => item.id === selected)) setSelected(undefined);
  if (selectedArrow && !arrows.some(item => item.id === selectedArrow)) setSelectedArrow(undefined);

  const patchImage = useCallback((id: string, patch: Partial<GlassImage>, persist = false) => {
    setImages(current => current.map(item => item.id === id ? { ...item, ...patch } : item));
    if (persist) void send({ action: "set", magnet: id, fields: patch as Record<string, unknown> });
  }, [send]);

  const patchCard = useCallback((id: string, patch: Partial<GlassCard>, persist = true) => {
    setCards(current => current.map(item => item.id === id ? { ...item, ...patch } : item));
    if (!persist) return Promise.resolve(undefined);
    const fields: Record<string, unknown> = {};
    if (patch.folded !== undefined) fields.folded = patch.folded;
    if (patch.answer !== undefined) fields.answer = patch.answer;
    if (patch.answerAt !== undefined) fields.answerAt = patch.answerAt;
    if (patch.title !== undefined) fields.title = patch.title;
    if (patch.proposed !== undefined) fields.proposed = patch.proposed;
    if (patch.marked !== undefined) fields.marked = patch.marked;
    for (const key of ["x", "y", "w", "free"] as const) if (patch[key] !== undefined) fields[key] = patch[key];
    return Object.keys(fields).length ? send({ action: "set", magnet: id, fields }) : Promise.resolve(undefined);
  }, [send]);

  // A dragged card lands where it was dropped: the drop spot becomes an offset from its paragraph, so reflow,
  // reload and a panel resize keep it beside the same text. A margin card becomes free on its first move.
  const moveCard = useCallback((id: string, left: number, top: number) => {
    const origin = cardOrigins.current.get(id), card = latest.current.cards.find(item => item.id === id);
    if (!origin || !card || lockedLayer("card")) return;
    const place = placesRef.current[id];
    const w = Math.max(cardMinWidth, Math.min(cardMaxWidth, Math.round(!card.free && place?.status === "resolved" ? place.width : card.w)));
    const x = Math.round(rtlNow() ? origin.start - w - left : left - origin.start), y = Math.round(top - origin.top);
    void patchCard(id, { free: true, x, y, w });
  }, [patchCard, rtlNow]);

  useEffect(() => {
    const follow = (event: Event) => setTilesOn((event as CustomEvent<boolean>).detail === true);
    window.addEventListener(glassTilesEvent, follow);
    return () => window.removeEventListener(glassTilesEvent, follow);
  }, []);

  // A tile becomes a magnet the first time it leaves its block's shape, and goes back to nothing on reset.
  const shapeTile = useCallback((box: TileBox, shape: TileShape) => {
    if (!latest.current.note) return;
    const current = box.id ? latest.current.tiles.find(tile => tile.id === box.id) : undefined;
    const block = blocks.current.find(item => item.line === box.line);
    if (!current && !block) return;
    const next: TileMark = { ...(current ?? { id: newTileId(), anchor: anchorOf(block!), dx: 0, dy: 0, dw: 0, dh: 0, rotate: 0, fuse: false }), ...shape };
    if (current && plainTile(next)) {
      takeOff(current.id);
      return;
    }
    if (!current && plainTile(next)) return;
    setTiles(list => current ? list.map(tile => tile.id === current.id ? next : tile) : [...list, next]);
    // Storage refuses a set that names the kind: a magnet keeps the kind it was born with.
    const shapeFields = Object.fromEntries(Object.entries(tileFields(next)).filter(([key]) => key !== "kind"));
    void send(current ? { action: "set", magnet: current.id, fields: shapeFields } : { action: "add", magnet: next.id, fields: tileFields(next) });
  }, [send, takeOff]);

  const resetTile = useCallback((box: TileBox) => {
    if (box.id) takeOff(box.id);
  }, [takeOff]);

  // Gather: every floating block flies home in one history step.
  const gather = useCallback(() => {
    const historyGroup = `gather-${Date.now().toString(36)}`;
    for (const tile of latest.current.tiles) if (tile.dx || tile.dy) takeOff(tile.id, historyGroup);
  }, [takeOff]);

  const patchCompare = useCallback((id: string, patch: Partial<CompareMark>, persist = true) => {
    setCompares(current => current.map(item => item.id === id ? { ...item, ...patch } : item));
    if (!persist) return;
    const fields: Record<string, unknown> = {};
    for (const key of ["left", "right", "value", "direction", "before", "after", "anchor", "x", "y", "w", "h"] as const)
      if (patch[key] !== undefined) fields[key] = patch[key];
    if (Object.keys(fields).length) void send({ action: "set", magnet: id, fields });
  }, [send]);

  const addTrace = useCallback((fields: Record<string, unknown>) => {
    const id = newVisualId("tr"), trace = traceFromMagnet({ id, fields });
    if (!trace) return;
    setTraces(current => [...current, trace]);
    void send({ action: "add", magnet: id, fields: traceFields(trace) });
  }, [send]);

  const addSheetLabel = useCallback((fields: Record<string, unknown>) => {
    const id = newVisualId("sl"), label = sheetLabelFromMagnet({ id, fields });
    if (!label) return;
    setSheetLabels(current => [...current, label]);
    void send({ action: "add", magnet: id, fields: sheetLabelFields(label) });
  }, [send]);

  const addMeasure = useCallback((image: string, type: MeasureMark["type"], points: Point2[]) => {
    const id = newVisualId("ms"), measure = measureFromMagnet({ id, fields: { kind: "measure", layer: "measure", image, type, points } });
    if (!measure) return;
    setMeasures(current => [...current, measure]);
    void send({ action: "add", magnet: id, fields: measureFields(measure) });
  }, [send]);

  const createCompare = useCallback((leftId: string, rightId: string, value = 50) => {
    const left = latest.current.images.find(image => image.id === leftId);
    const right = latest.current.images.find(image => image.id === rightId);
    if (!left || !right || left.id === right.id) return;
    const width = Math.min(420, Math.max(160, left.w));
    const height = Math.round(Math.min(420, Math.max(120, width / left.aspect)));
    const compare: CompareMark = { id: newVisualId("cmp"), left: left.id, right: right.id, value,
      direction: compareDirection(left.aspect, right.aspect), before: "Before", after: "After", anchor: left.anchor,
      x: 0, y: 0, w: width, h: height };
    setCompares(current => [...current, compare]);
    void send({ action: "add", magnet: compare.id, fields: compareFields(compare) });
  }, [send]);

  const createCard = useCallback((card: GlassCard) => {
    const refused = cardRefusal(); if (refused) { setNotice(refused); return Promise.resolve(undefined); }
    if (card.card === "prompt") return send({ action: "add", magnet: card.id, fields: cardFieldsOf(card) }).then(value => {
      if (value?.magnet) setCards(current => [...current.filter(item => item.id !== card.id), card]);
      return value;
    });
    const closing = card.folded ? [] : latest.current.cards.filter(item => !item.folded);
    setCards(current => [...current.map(item => closing.some(open => open.id === item.id) ? { ...item, folded: true } : item)
      .filter(item => item.id !== card.id), card]);
    // The new card and the cards it folds shut are one step to undo.
    const historyGroup = closing.length ? crypto.randomUUID() : undefined;
    for (const open of closing) void send({ action: "set", magnet: open.id, fields: { folded: true }, historyGroup });
    const fields = cardFieldsOf(card);
    if (card.answer) { fields.answer = card.answer; fields.answerAt = card.answerAt; }
    return send({ action: "add", magnet: card.id, fields, historyGroup });
  }, [cardRefusal, send, setNotice]);

  // One card unfolds at a time: a popup must not bury its neighbours under a stack of panels.
  const toggleCard = useCallback((id: string) => {
    const target = latest.current.cards.find(item => item.id === id);
    if (!target) return;
    const folded = !target.folded;
    const closing = folded ? [] : latest.current.cards.filter(item => item.id !== id && !item.folded);
    setCards(current => current.map(item => item.id === id ? { ...item, folded }
      : closing.some(open => open.id === item.id) ? { ...item, folded: true } : item));
    const historyGroup = closing.length ? crypto.randomUUID() : undefined;
    void send({ action: "set", magnet: id, fields: { folded }, historyGroup });
    for (const open of closing) void send({ action: "set", magnet: open.id, fields: { folded: true }, historyGroup });
  }, [send]);

  // A bubble pins its answer as an AI card on the glass; the markdown note keeps only the comment.
  const pinCard = useCallback(async (reply: TutorReply) => {
    const question = reply.question.trim() || reply.anchor.quote || reply.anchor.block.slice(0, 240);
    const card = aiCard(question.split(/\r?\n/)[0]?.slice(0, 200) ?? "", question, reply.body, reply.anchor);
    return !!(await createCard(card))?.magnet;
  }, [createCard]);

  // Guides measure what the hand can see: every placed magnet in the frame, the page text
  // column, and the line boxes of the paragraphs on screen. Built once per pick-up.
  const snapContext = useCallback((skip: string): SnapContext => {
    const surface = layer.current;
    if (!surface) return { others: [], lines: [] };
    const frame = surface.getBoundingClientRect();
    const others = Object.entries(placesRef.current).flatMap(([id, place]) =>
      id === skip || place.status !== "resolved" ? [] : [{ x: place.x, y: place.y, w: place.width, h: place.height }]);
    const column = root.getBoundingClientRect();
    const view = scroller.getBoundingClientRect();
    const lines: SnapLine[] = [];
    for (const block of blocks.current) {
      const element = block.element;
      if (!element || lines.length >= 400) continue;
      const rect = element.getBoundingClientRect();
      if (!rect.width || rect.bottom < view.top || rect.top > view.bottom) continue;
      const range = document.createRange();
      range.selectNodeContents(element);
      for (const line of range.getClientRects())
        if (line.width > 8 && line.height > 0) lines.push({ y: line.top - frame.top, x: line.left - frame.left, width: line.width });
    }
    return { others, column: { left: column.left - frame.left, right: column.right - frame.left }, lines };
  }, [root, scroller]);

  const paintGuides = useCallback((guides: readonly SnapGuide[], cost: number) => {
    const holder = guidesEl.current;
    if (!holder) return;
    const shown = new Map<string, SnapGuide>();
    for (const guide of guides) {
      const key = guide.kind === "spacing" ? "spacing" : guide.axis;
      if (!shown.has(key)) shown.set(key, guide);
    }
    for (const node of holder.querySelectorAll<HTMLElement>("[data-guide]")) {
      const guide = shown.get(node.dataset.guide!);
      node.hidden = !guide;
      if (!guide) continue;
      node.dataset.kind = guide.kind;
      const cross = guide.from !== undefined && guide.to !== undefined;
      if (guide.axis === "y") {
        node.style.top = `${guide.at}px`;
        node.style.left = `${guide.from ?? 0}px`;
        node.style.width = cross ? `${Math.max(4, guide.to! - guide.from!)}px` : "100%";
        node.style.height = "1px";
      } else {
        node.style.left = `${guide.at}px`;
        node.style.top = `${guide.from ?? 0}px`;
        node.style.height = cross ? `${Math.max(4, guide.to! - guide.from!)}px` : "100%";
        node.style.width = guide.kind === "spacing" ? `${Math.max(2, guide.gap ?? 0)}px` : "1px";
        if (guide.kind === "spacing") node.dataset.label = `${guide.gap ?? 0}`;
      }
    }
    holder.dataset.snapMs = cost.toFixed(2);
    holder.dataset.snap = guides.length ? "on" : "off";
  }, []);

  // The one rule every magnet follows: align to a neighbour or the column, glue the top to a
  // text line, else round to the grid. Alt skips it all.
  const resolveSnap = useCallback((box: SnapBox, context: SnapContext, alt: boolean) => {
    const setting = gridRef.current;
    const started = performance.now();
    const result = snapBox({ box, others: context.others, column: context.column, lines: context.lines,
      grid: setting.on ? setting.size : 0, disabled: alt });
    paintGuides(alt ? [] : result.guides, performance.now() - started);
    return result;
  }, [paintGuides]);

  const settle = useCallback((element: HTMLElement) => {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    element.classList.add("is-settling");
    window.setTimeout(() => element.classList.remove("is-settling"), snapDefaults.settleMs + 80);
  }, []);

  useEffect(() => {
    const surface = layer.current;
    if (!surface) return;
    // interact hands listeners the interactable element, not the mark under the pointer, so remember it.
    let downSource: Element | null = null;
    const track = (event: Event) => { downSource = event.target as Element; };
    surface.addEventListener("pointerdown", track, true);
    const markElement = (target: Element) => ((downSource ?? target).closest?.(".glass-note, .glass-sticker, .glass-clip, .glass-extra-page, .glass-cutout") ?? target) as HTMLElement;
    const findMark = (id: string) => {
      const sticky = latest.current.magnets.find(item => item.id === id);
      if (sticky) return { kind: "sticky" as const, x: sticky.x + (spread.current.get(id)?.x ?? 0), y: sticky.y + (spread.current.get(id)?.y ?? 0), w: sticky.w, h: sticky.h };
      const sticker = latest.current.stickers.find(item => item.id === id);
      if (sticker) return { kind: "sticker" as const, x: sticker.x, y: sticker.y, w: sticker.w, h: sticker.h };
      const clip = latest.current.clips.find(item => item.id === id);
      if (clip) return { kind: "clip" as const, x: clip.x, y: clip.y, w: clip.w, h: clip.h };
      const page = latest.current.extraPages.find(item => item.id === id);
      if (page) return { kind: "extra-page" as const, x: page.x, y: page.y, w: page.w, h: page.h };
      const cutout = latest.current.cutouts.find(item => item.id === id);
      return cutout ? { kind: "cutout" as const, x: cutout.x, y: cutout.y, w: cutout.w, h: cutout.h } : undefined;
    };
    const place = (id: string, patch: { x: number; y: number; w?: number; h?: number }) => {
      setMagnets(current => current.map(item => item.id === id ? { ...item, ...patch } : item));
      setStickers(current => current.map(item => item.id === id ? { ...item, ...patch } : item));
      setClips(current => current.map(item => item.id === id ? { ...item, ...patch } : item));
      setExtraPages(current => current.map(item => item.id === id ? { ...item, ...patch } : item));
      setCutouts(current => current.map(item => item.id === id ? { ...item, ...patch } : item));
      const fields: Record<string, number> = { x: patch.x, y: patch.y };
      if (patch.w !== undefined) fields.w = patch.w;
      if (patch.h !== undefined) fields.h = patch.h;
      void send({ action: "set", magnet: id, fields });
    };
    const instance = interact(surface);
    let drag: { element: HTMLElement; id: string; x: number; y: number; pageX: number; pageY: number;
      moved: boolean; place?: SnapBox; context?: SnapContext } | undefined;
    instance.draggable({
      allowFrom: ".glass-note, .glass-note-head, .glass-sticker, .glass-clip, .glass-sheet-head, .glass-cutout",
      ignoreFrom: ".glass-note-text, .glass-note-tools, .glass-note-grip, .glass-note-dot, .glass-sticker-grip, .glass-sticker-rotate, .glass-sticker-delete, .glass-sheet-text, .glass-sheet-ink, .glass-sheet-actions, .glass-sheet-ink-toggle, .glass-sheet-grip, .glass-sheet-body, .glass-cutout-actions, .glass-cutout-grip, textarea, input, button",
      listeners: {
        start(event) {
          const element = markElement(event.target);
          const id = element.dataset.magnet ?? "";
          const mark = findMark(id);
          if (!mark) return;
          // Guides are built after the press has painted: picking up 200 magnets must stall neither
          // the press nor the first move.
          // The style a drag starts from is what the last measure wrote, to the pixel.
          const box = element.getBoundingClientRect();
          drag = { element, id, x: mark.x, y: mark.y, pageX: event.pageX, pageY: event.pageY, moved: false,
            place: { x: Number.parseFloat(element.style.left) || box.left, y: Number.parseFloat(element.style.top) || box.top, w: box.width, h: box.height } };
          const warming = drag;
          setTimeout(() => { if (drag === warming && !warming.context) warming.context = snapContext(id); }, 0);
        },
        move(event) {
          if (!drag) return;
          const startedAt = performance.now();
          const dx = event.pageX - drag.pageX, dy = event.pageY - drag.pageY;
          if (!drag.moved) {
            if (Math.hypot(dx, dy) < 5) return;
            drag.moved = true;
            dragging.current = true;
            drag.element.classList.add("is-lifting");
          }
          let x = dx, y = dy;
          // OM-202 pins follow the modifier map: Shift = axis lock, Alt = copy, Ctrl = no snap.
          const pinned = !!drag.element.dataset.pin;
          if (pinned && event.shiftKey) { if (Math.abs(dx) >= Math.abs(dy)) y = 0; else x = 0; }
          if (drag.place && !(pinned && event.shiftKey)) {
            drag.context ??= snapContext(drag.id);
            const proposal = { x: drag.place.x + dx, y: drag.place.y + dy, w: drag.place.w, h: drag.place.h };
            const result = resolveSnap(proposal, drag.context, pinned ? event.ctrlKey || event.altKey : event.altKey);
            x += result.x - proposal.x;
            y += result.y - proposal.y;
          }
          drag.element.style.transform = `translate3d(${x}px, ${y}px, 0)`;
          surface.dataset.dragMs = (performance.now() - startedAt).toFixed(2);
        },
        end(event) {
          const start = drag;
          drag = undefined;
          dragging.current = false;
          if (!start) return;
          start.element.classList.remove("is-lifting");
          start.element.style.removeProperty("transform");
          paintGuides([], 0);
          if (!start.moved) return;
          const dx = event.pageX - start.pageX, dy = event.pageY - start.pageY;
          const rtl = rtlNow();
          let x = start.x + (rtl ? -dx : dx), y = start.y + dy;
          const pin = start.element.dataset.pin ? latest.current.clips.find(item => item.id === start.id) : undefined;
          if (pin && event.shiftKey) {
            if (Math.abs(dx) >= Math.abs(dy)) y = start.y; else x = start.x;
          } else if (start.place && pin && (event.ctrlKey || event.altKey)) {
            // no snap
          } else if (start.place) {
            const proposal = { x: start.place.x + dx, y: start.place.y + dy, w: start.place.w, h: start.place.h };
            const result = resolveSnap(proposal, start.context ?? snapContext(start.id), event.altKey);
            const moved = result.x - start.place.x, raised = result.y - start.place.y;
            x = start.x + (rtl ? -moved : moved);
            y = start.y + raised;
          } else if (gridRef.current.on) {
            x = Math.round(x / gridRef.current.size) * gridRef.current.size;
            y = Math.round(y / gridRef.current.size) * gridRef.current.size;
          }
          if (pin && event.altKey) {
            // Alt-drag leaves the piece home and floats a second one on the same words and tether.
            const copy = { ...pin, id: newClipId(), x: Math.round(x), y: Math.round(y) };
            setClips(current => [...current, copy]);
            void send({ action: "add", magnet: copy.id, fields: clipFields(copy) });
          } else place(start.id, { x: Math.round(x), y: Math.round(y) });
          settle(start.element);
        },
      },
    }).resizable({
      edges: { right: ".glass-note-grip-right, .glass-sticker-grip, .glass-sheet-grip", bottom: ".glass-note-grip-bottom, .glass-cutout-grip" },
      listeners: {
        start(event) {
          const element = markElement(event.target);
          const mark = findMark(element.dataset.magnet ?? "");
          if (!mark) return;
          dragging.current = true;
          const rect = element.getBoundingClientRect();
          const limits = mark.kind === "clip" ? [clipDefaults.minW, clipDefaults.minH]
            : mark.kind === "extra-page" ? [extraPageDefaults.minW, extraPageDefaults.minH]
            : mark.kind === "cutout" ? [cutoutDefaults.minW, cutoutDefaults.minH] : [stickyDefaults.minW, stickyDefaults.minH];
          element.dataset.resize = JSON.stringify({ id: element.dataset.magnet, kind: mark.kind, width: rect.width, height: rect.height,
            minW: limits[0], minH: limits[1], pageX: event.pageX, pageY: event.pageY });
        },
        move(event) {
          const element = markElement(event.target), data = element.dataset.resize;
          if (!data) return;
          const start = JSON.parse(data);
          if (Math.hypot(event.pageX - start.pageX, event.pageY - start.pageY) < 3) return;
          if (start.kind === "sticker") {
            const size = Math.max(24, Math.min(1200, Math.round(start.width + event.pageX - start.pageX)));
            element.style.width = `${size}px`;
            element.style.height = `${size}px`;
            element.dataset.size = String(size);
            return;
          }
          const width = Math.max(start.minW ?? stickyDefaults.minW, start.width + event.pageX - start.pageX), height = Math.max(start.minH ?? stickyDefaults.minH, start.height + event.pageY - start.pageY);
          element.style.width = `${width}px`;
          element.style.height = `${height}px`;
          element.dataset.size = JSON.stringify({ width, height });
        },
        end(event) {
          const element = markElement(event.target), data = element.dataset.resize;
          dragging.current = false;
          if (!data) return;
          const start = JSON.parse(data), size = element.dataset.size;
          const step = gridRef.current.on ? gridRef.current.size : 1;
          delete element.dataset.resize;
          delete element.dataset.size;
          if (size === undefined) return;
          if (start.kind === "sticker") {
            const id = element.dataset.magnet!;
            const edge = Math.round(Math.max(24, Number(size)) / step) * step;
            place(id, { x: findMark(id)?.x ?? 0, y: findMark(id)?.y ?? 0, w: edge, h: edge });
            return;
          }
          const id = element.dataset.magnet!;
          const box = JSON.parse(size);
          place(id, { x: findMark(id)?.x ?? 0, y: findMark(id)?.y ?? 0, w: Math.round(box.width / step) * step, h: Math.round(box.height / step) * step });
        },
      },
    });
    return () => { surface.removeEventListener("pointerdown", track, true); instance.unset(); };
  }, [paintGuides, resolveSnap, rtlNow, send, settle, snapContext]);

  const create = useCallback((point: { x: number; y: number }) => {
    const surface = layer.current;
    if (!surface || !latest.current.note) return;
    if (lockedLayer("sticky")) { setNotice("Notes & stickers layer is locked."); return; }
    const block = nearestAt(point);
    if (!block) return;
    // A click drops the note exactly under the pointer; the eight-pixel grid is for drags.
    const rtl = rtlNow(), at = block.element?.getBoundingClientRect(), shift = tileShift.current.get(block.line) ?? { dx: 0, dy: 0 };
    const offset = at
      ? { x: Math.round((rtl ? at.right + shift.dx - point.x : point.x - at.left - shift.dx) * 100) / 100, y: Math.round((point.y - at.top - shift.dy) * 100) / 100 }
      : offsetIn(block, point, rtl);
    const stickie: StickyNote = {
      id: newStickyId(), text: "", color: stickyColors[0], anchor: anchorOf(block),
      x: offset.x, y: offset.y, w: stickyDefaults.w, h: stickyDefaults.h, folded: false,
    };
    setMagnets(current => [...current, stickie]);
    setSelected(stickie.id);
    setSelectedArrow(undefined);
    setEditing(stickie.id);
    setTool(current => current === "sticky" ? "select" : current);
    void send({ action: "add", magnet: stickie.id, fields: stickyFields(stickie) });
  }, [rtlNow, send]);

  const tilesRef = useRef<TileBox[] | undefined>(undefined);
  useLayoutEffect(() => { tilesRef.current = layout.tiles; }, [layout.tiles]);
  const stickText = useCallback((text: string, tile: TileBox, point: { x: number; y: number }) => {
    if (!latest.current.note) return;
    if (lockedLayer("sticky")) { setNotice("Notes & stickers layer is locked."); return; }
    const block = blocks.current.find(item => item.line === tile.line), at = block?.element?.getBoundingClientRect();
    if (!block || !at) return;
    const rtl = getComputedStyle(root).direction === "rtl", shift = tileShift.current.get(block.line) ?? { dx: 0, dy: 0 };
    const stickie: StickyNote = {
      id: newStickyId(), text: text.slice(0, 4_000), color: stickyColors[0], anchor: anchorOf(block),
      x: Math.round(rtl ? at.right + shift.dx - point.x : point.x - at.left - shift.dx), y: Math.round(point.y - at.top - shift.dy),
      w: stickyDefaults.w, h: stickyDefaults.h, folded: false,
    };
    setMagnets(current => [...current, stickie]);
    setSelected(stickie.id);
    setNotice("Stuck to the tile.");
    void send({ action: "add", magnet: stickie.id, fields: stickyFields(stickie) });
  }, [root, send]);

  // OM-169: a board card pinned to the note lands as a sticky on its line, linked back to the card. Glass Undo takes it off.
  useEffect(() => {
    let frame = 0;
    const pin = () => {
      cancelAnimationFrame(frame);
      if (!pinWaiting(note)) return;
      if (!loaded.current || !blocks.current.length) { frame = requestAnimationFrame(pin); return; }
      const request = takePin(note);
      if (!request) return;
      if (lockedLayer("sticky")) { setNotice("Notes & stickers layer is locked."); return; }
      const block = blocks.current.find(item => item.line === request.line) ?? blocks.current.findLast(item => item.line <= request.line) ?? blocks.current[0]!;
      const stickie: StickyNote = {
        id: newStickyId(), text: request.text.slice(0, stickyDefaults.textLimit), color: stickyColors[0], anchor: anchorOf(block),
        x: 24, y: 0, w: stickyDefaults.w, h: stickyDefaults.h, folded: false, board: { file: request.board, card: request.card },
      };
      if (request.text.length > stickyDefaults.textLimit) holdText(stickie.id, request.text);
      setMagnets(current => [...current, stickie]);
      setSelected(stickie.id);
      setNotice("Pinned to the note. Undo takes it off.");
      void send({ action: "add", magnet: stickie.id, fields: stickyFields(stickie) });
      requestAnimationFrame(() => scroller.querySelector<HTMLElement>(`[data-magnet="${CSS.escape(stickie.id)}"]`)?.scrollIntoView({ block: "center" }));
    };
    pin();
    window.addEventListener(glassPinEvent, pin);
    return () => { cancelAnimationFrame(frame); window.removeEventListener(glassPinEvent, pin); };
  }, [note, scroller, send]);

  const dropLostPlay = useEffectEvent(() => {
    const request = playWaiting(note);
    if (!request || !note || loadedNote.current !== note) return;
    if (timelines.some(item => item.id === request.timeline) && layout.places[request.timeline]?.status !== "orphan") return;
    if (takePlay(note, request.timeline)) setNotice("The recording is not on the page.");
  });
  useEffect(() => { const frame = requestAnimationFrame(() => dropLostPlay()); return () => cancelAnimationFrame(frame); }, [note, timelines, layout.places]);
  useEffect(() => {
    const asked = () => dropLostPlay();
    window.addEventListener(timelinePlayEvent, asked);
    return () => window.removeEventListener(timelinePlayEvent, asked);
  }, []);

  // G21: one recorder at a time, a pill that names the state, and audio that never leaves the vault.
  const setVoiceRun = (next: VoiceRun | undefined) => { runRef.current = next; setRun(next); };
  useEffect(() => {
    if (run?.mode !== "lecture" || run.phase !== "recording") return;
    setRecordingClock(() => lecture.current?.recorder.durationMs ?? 0);
    return () => setRecordingClock(undefined);
  }, [run?.mode, run?.phase, run?.id]);
  const leaveVoiceTool = () => { if (["voice", "memo", "lecture"].includes(latest.current.tool)) setTool("select"); };
  const clearVoiceTimers = () => {
    if (voiceTick.current) { clearInterval(voiceTick.current); voiceTick.current = undefined; }
  };
  const beginVoice = async (mode: VoiceRun["mode"], point: { x: number; y: number }) => {
    if (runRef.current || voiceStarting.current || !latest.current.note) return;
    if (!voice.configured) { setNotice(voiceSetupHint(voice)); return; }
    const block = nearestAt(point);
    if (!block) { setNotice("Click a paragraph to record there."); return; }
    if (mode === "memo" && lockedLayer("image")) { setNotice("Media layer is locked."); return; }
    if (mode === "dictation" && lockedLayer("sticky")) { setNotice("Notes & stickers layer is locked."); return; }
    const startNote = latest.current.note;
    const next: VoiceRun = { id: crypto.randomUUID(), mode, phase: "recording", block,
      offset: offsetOf(block, point, rtlNow()), segments: [], marks: [], pending: 0 };
    const kind = lectureKind;
    const capture = mode === "lecture" ? new LectureRecorder(utterance => queueUtterance(next.id, utterance), kind, () => {
      const current = runRef.current;
      if (current?.id === next.id) setVoiceRun({ ...current, noPicture: true });
    }) : new VoiceRecorder();
    voiceStarting.current = true;
    try { await capture.start(); }
    catch (failure) { capture.cancel(); if (alive.current) setNotice((failure as Error).message); return; }
    finally { voiceStarting.current = false; }
    if (!alive.current || runRef.current || latest.current.note !== startNote) { capture.cancel(); return; }
    if (capture instanceof LectureRecorder) lecture.current = { recorder: capture, chain: Promise.resolve(), kind };
    else recorder.current = capture;
    setVoiceRun(next);
    voiceTick.current = window.setInterval(() => {
      if (lecture.current && lecture.current.recorder.durationMs >= lectureDefaults.seconds * 1000) void saveLecture();
      const elapsed = (lecture.current?.recorder ?? recorder.current)?.durationMs ?? 0;
      const current = runRef.current;
      if (current) setVoiceRun({ ...current, elapsed });
    }, 500);
  };

  // Each utterance is transcribed in order while the lecture goes on; Save waits for the queue to drain.
  function queueUtterance(id: string, utterance: Utterance) {
    const current = lecture.current, run = runRef.current;
    if (!current || run?.id !== id) return;
    const wav = encodeVoiceWav(utterance.samples, voiceDefaults.rate);
    setVoiceRun({ ...run, pending: run.pending + 1 });
    current.chain = current.chain.then(async () => {
      if (runRef.current?.id !== id) return;
      const result = await transcribeCapture(wav, { mode: "lecture", language: voice.language, id })
        .catch((failure: Error) => ({ ok: false, code: "failed", text: null, message: failure.message }));
      const after = runRef.current;
      if (after?.id !== id) return;
      const heard = result.ok && result.text;
      if (!result.ok && result.code !== "no-speech" && result.code !== "cancelled") setNotice(result.message ?? "A lecture passage was not transcribed.");
      setVoiceRun({ ...after, pending: after.pending - 1,
        segments: heard ? [...after.segments, { startMs: utterance.startMs, endMs: utterance.endMs, text: result.text! }] : after.segments });
    });
  }

  async function finishVoice() {
    const current = runRef.current, capture = recorder.current;
    if (!current || current.phase !== "recording") return;
    clearVoiceTimers();
    if (current.mode === "lecture") { await saveLecture(); return; }
    if (!capture) return;
    setVoiceRun({ ...current, phase: "transcribing" });
    let part;
    try { part = await capture.stop(); }
    catch (failure) {
      if (recorder.current === capture) recorder.current = undefined;
      if (runRef.current?.id !== current.id) return;
      setVoiceRun(undefined); leaveVoiceTool(); setNotice((failure as Error).message); return;
    }
    if (recorder.current === capture) recorder.current = undefined;
    if (runRef.current?.id !== current.id) return;
    const result = await transcribeCapture(part.wav, { mode: current.mode, language: voice.language, id: current.id });
    if (runRef.current?.id !== current.id) return;
    if (current.mode === "dictation") {
      if (!result.ok || !result.text) { setVoiceRun(undefined); leaveVoiceTool(); setNotice(result.message ?? "No speech was heard."); return; }
      const stickie: StickyNote = { id: newStickyId(), text: result.text, color: stickyColors[0], anchor: anchorOf(current.block),
        x: current.offset.x, y: current.offset.y, w: stickyDefaults.w, h: stickyDefaults.h, folded: false };
      setMagnets(items => [...items, stickie]);
      setVoiceRun(undefined); leaveVoiceTool();
      void send({ action: "add", magnet: stickie.id, fields: stickyFields(stickie) });
      return;
    }
    if (!result.ok) { setVoiceRun(undefined); leaveVoiceTool(); setNotice(result.message ?? "The memo was not transcribed."); return; }
    const id = newVoiceId();
    const audio = { base64: await blobBase64(part.blob), mime: part.blob.type };
    if (runRef.current?.id !== current.id) return;
    setVoiceRun({ ...current, phase: "saving" });
    await send({ action: "voice-memo", magnet: id, text: result.text ?? "", durationMs: part.durationMs, lang: voice.language,
      audio, anchor: anchorOf(current.block), x: current.offset.x, y: current.offset.y,
      w: voiceMemoDefaults.w, h: voiceMemoDefaults.h });
    if (runRef.current?.id !== current.id) return;
    setVoiceRun(undefined); leaveVoiceTool();
    await load();
  }

  async function saveLecture() {
    const current = runRef.current, capture = lecture.current;
    if (!current || current.phase !== "recording" || !capture) return;
    clearVoiceTimers();
    setVoiceRun({ ...current, phase: "transcribing" });
    let audio = null;
    try { audio = await capture.recorder.stop(); } catch (failure) { if (runRef.current?.id === current.id) setNotice((failure as Error).message); }
    await capture.chain;
    const done = runRef.current;
    if (done?.id !== current.id) { capture.recorder.drop(); return; }
    if (lecture.current === capture) lecture.current = undefined;
    if (!done.segments.length) { capture.recorder.drop(); setVoiceRun(undefined); leaveVoiceTool(); setNotice(t("Nothing was transcribed.")); return; }
    setVoiceRun({ ...done, phase: "saving" });
    // Times move onto the archive's clock, so every stamp and section seeks to its own words.
    const offset = audio ? audio.offsetMs : 0, onArchive = (ms: number) => Math.max(0, ms - offset);
    const value = await send({ action: "voice-lecture",
      transcript: done.segments.map(segment => ({ ...segment, startMs: onArchive(segment.startMs), endMs: onArchive(segment.endMs) })),
      marks: done.marks.map(mark => ({ atMs: onArchive(mark.atMs) })), audio: audio && { stream: audio.stream, mime: audio.mime }, language: voice.language });
    capture.recorder.drop();
    if (runRef.current?.id !== current.id) return;
    setVoiceRun(undefined); leaveVoiceTool();
    const saved = !audio ? "Saved {{note}} with the words only: no recording could be kept."
      : capture.recorder.soundOnly ? "Saved {{note}} with sound only: no picture arrived." : "Saved {{note}}";
    setNotice(value?.note ? t(saved, { note: String(value.note) }) : t("The lecture was not saved."));
    // OM-164: the recording also lands as a Timeline at the paragraph it started on, its sections read from the new note
    // saved beside this one.
    if (!value?.audio || !documentId) return;
    const src = `omarkie-asset://local/${encodeURIComponent(documentId)}/${encodeURIComponent(String(value.audio))}`;
    const found = await mediaCues(src);
    // The same paragraph by element, not by line: lines above it may have moved while recording.
    const block = blocks.current.find(item => !!item.element && item.element === done.block.element) ?? done.block;
    await addTimeline({ src, title: String(value.title ?? "Lecture"), media: capture.kind === "audio" || capture.recorder.soundOnly ? "audio" : "video", duration: 0,
      transcript: found?.transcript ?? [], sections: found?.sections ?? [] }, block);
  }

  function markMoment() {
    const current = runRef.current;
    if (!current || current.mode !== "lecture" || !lecture.current) return;
    setVoiceRun({ ...current, marks: [...current.marks, { atMs: lecture.current.recorder.durationMs }] });
  }

  function cancelVoice() {
    const current = runRef.current;
    clearVoiceTimers();
    recorder.current?.cancel();
    recorder.current = undefined;
    lecture.current?.recorder.cancel();
    lecture.current = undefined;
    if (current) cancelTranscribe(current.id);
    setVoiceRun(undefined); leaveVoiceTool();
  }

  const blockSource = useCallback((block: GlassBlock, path: string) => ({
    element: block.element?.dataset.cid ?? `block-${block.line}`, line: block.line, path,
    ...(block.kind ? { kind: block.kind } : {}),
  }), []);

  // G13: a paper clip holds its own mini-page; a blank extra sheet sits beside a paragraph.
  const createSheet = useCallback((kind: "clip" | "extra-page", point: { x: number; y: number }) => {
    if (!latest.current.note) { setNotice("Save this note first"); return; }
    if (lockedLayer(kind)) { setNotice("Notes & stickers layer is locked."); return; }
    const block = nearestAt(point);
    if (!block) return;
    const offset = offsetOf(block, point);
    const id = newClipId();
    if (kind === "clip") {
      const clip: ClipPage = { id, text: "", title: "", anchor: anchorOf(block), x: offset.x + 12, y: offset.y + 12,
        w: clipDefaults.w, h: clipDefaults.h, folded: false, strokes: [], notePath: null, savedAt: "",
        source: blockSource(block, latest.current.note) };
      setClips(current => [...current, clip]);
      setSelected(id);
      setSelectedArrow(undefined);
      setTool("select");
      void send({ action: "add", magnet: id, fields: clipFields(clip) });
      return;
    }
    const page: ExtraPage = { id, text: "", title: t("Extra page"), paper: pagePaper, anchor: anchorOf(block),
      x: offset.x + 12, y: offset.y + 12, w: extraPageDefaults.w, h: extraPageDefaults.h, strokes: [] };
    setExtraPages(current => [...current, page]);
    setSelected(id);
    setSelectedArrow(undefined);
    setTool("select");
    void send({ action: "add", magnet: id, fields: extraPageFields(page) });
  }, [blockSource, pagePaper, send]);

  const patchClip = useCallback((id: string, patch: Partial<ClipPage>, persist = true) => {
    setClips(current => current.map(item => item.id === id ? { ...item, ...patch } : item));
    if (!persist) return;
    const fields: Record<string, unknown> = {};
    for (const key of ["text", "title", "folded", "strokes", "cover", "x", "y"] as const)
      if (patch[key] !== undefined) fields[key] = patch[key];
    if (Object.keys(fields).length) void send({ action: "set", magnet: id, fields });
  }, [send]);
  // OM-202: Snap home = zero offset; the words decide where home is.
  const homePin = useCallback((id: string) => patchClip(id, { x: 0, y: 0 }), [patchClip]);

  const patchPage = useCallback((id: string, patch: Partial<ExtraPage>, persist = true) => {
    setExtraPages(current => current.map(item => item.id === id ? { ...item, ...patch } : item));
    if (!persist) return;
    const fields: Record<string, unknown> = {};
    for (const key of ["text", "title", "paper", "strokes"] as const)
      if (patch[key] !== undefined) fields[key] = patch[key];
    if (Object.keys(fields).length) void send({ action: "set", magnet: id, fields });
  }, [send]);

  const editSheetInk = useCallback((sheet: HTMLElement, group: string, edit: (strokes: SheetStroke[], box: DOMRect) => SheetStroke[] | undefined) => {
    const id = sheet.dataset.magnet, box = sheet.querySelector(".glass-sheet-ink")?.getBoundingClientRect();
    const { clips, extraPages } = latest.current;
    const clip = clips.find(item => item.id === id), page = clip ?? extraPages.find(item => item.id === id);
    if (!id || !box || !page) return;
    const strokes = edit(page.strokes, box);
    if (!strokes) return;
    if (!validSheetStrokes(strokes)) { refuse("This page has no room for more ink. That stroke was not kept."); return; }
    // An eraser moves several times before the next render: each move starts from what the last one left.
    if (clip) latest.current.clips = clips.map(item => item.id === id ? { ...item, strokes } : item);
    else latest.current.extraPages = extraPages.map(item => item.id === id ? { ...item, strokes } : item);
    grouped(() => clip ? patchClip(id, { strokes }) : patchPage(id, { strokes }), group);
  }, [grouped, patchClip, patchPage, refuse]);
  const drawOnSheet = useCallback<NonNullable<GlassInkProps["onSheetStroke"]>>((sheet, stroke, points, group) => editSheetInk(sheet, group, (strokes, box) => {
    const drawn = sheetStrokeOf(box, stroke, points);
    return drawn && [...strokes, drawn];
  }), [editSheetInk]);
  const eraseOnSheet = useCallback<NonNullable<GlassInkProps["onSheetErase"]>>((sheet, point, radius, mode, group) =>
    editSheetInk(sheet, group, (strokes, box) => eraseSheetInk(strokes, box, point, radius, mode)), [editSheetInk]);

  // One new note per clip; a second press returns the same file, never a duplicate.
  const saveClip = useCallback(async (id: string) => {
    const path = latest.current.note;
    if (!path || !scope) return;
    try {
      const value = await stepComing("glass", queueGlassWrite(scope, () => glassCall({ note: path, action: "clip-save", magnet: id })));
      const saved = typeof value.path === "string" ? value.path : "";
      const savedAt = value.magnet?.fields?.savedAt;
      setClips(current => current.map(item => item.id === id
        ? { ...item, notePath: saved || item.notePath, savedAt: typeof savedAt === "string" ? savedAt : item.savedAt } : item));
      setNotice(saved ? t("Saved as {{note}}", { note: saved }) : "Saved as a note.");
    } catch (error) { setNotice(message(error)); }
  }, [glassCall, scope, setNotice]);

  const anchorLine = (anchor: ClipPage["anchor"]) => {
    for (const landmark of anchor.landmarks) if (landmark.kind === "block" && landmark.line) return landmark.line;
    return 1;
  };

  const jumpWithBack = useCallback((id: string, line: number, label: string) => {
    setBackTo({ top: scroller.scrollTop, id, label });
    editor()?.jump(line);
  }, [editor, scroller]);

  // Scissors: rectangle or freehand lasso. Image sources keep fractions; page regions use a small snapshot.
  // Answers the stored cutout, or nothing when none was made.
  const cutoutAt = useCallback(async (rawBox: { x: number; y: number; width: number; height: number }, rawLasso: [number, number][], place: HistoryPlace) => {
    if (!latest.current.note) { setNotice("Save this note first"); return; }
    if (lockedLayer("cutout")) { setNotice("Media layer is locked."); return; }
    const left = Math.max(0, Math.min(innerWidth, rawBox.x));
    const top = Math.max(0, Math.min(innerHeight, rawBox.y));
    const right = Math.max(left, Math.min(innerWidth, rawBox.x + rawBox.width));
    const bottom = Math.max(top, Math.min(innerHeight, rawBox.y + rawBox.height));
    const box = { x: left, y: top, width: right - left, height: bottom - top };
    if (box.width < cutoutDefaults.minCropPx || box.height < cutoutDefaults.minCropPx) { setNotice("Cut at least 10 px."); return; }
    const lasso = rawLasso.length >= 3 ? (lassoOf(rawLasso, box) ?? []) : [];
    const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const block = nearestAt(point);
    if (!block?.element) { setNotice("Cut over a paragraph or a picture."); return; }
    const elementBox = block.element.getBoundingClientRect();
    const candidate = block.element.tagName === "IMG" ? block.element as HTMLImageElement : block.element.querySelector("img");
    const candidateBox = candidate?.getBoundingClientRect();
    const picture = candidate && candidateBox && candidateBox.width > 0 && candidateBox.height > 0
      && box.x + box.width > candidateBox.left && box.x < candidateBox.right
      && box.y + box.height > candidateBox.top && box.y < candidateBox.bottom
      ? candidate : null;
    const sourceBox = picture && candidateBox ? candidateBox : elementBox;
    const region = regionOf({ x: sourceBox.left, y: sourceBox.top, width: sourceBox.width, height: sourceBox.height }, box);
    const offset = offsetOf(block, { x: box.x + 12, y: box.y + 12 });
    const w = Math.round(Math.min(360, Math.max(cutoutDefaults.minW, box.width)));
    const aspect = Math.min(20, Math.max(0.1, box.width / Math.max(1, box.height)));
    const id = newClipId();
    const draft: Cutout = { id, name: t(picture ? "Cutout" : "Page cutout"), asset: null, display: null,
      sourceKind: picture ? "image" : "region", bytes: 0, aspect, w, h: Math.max(cutoutDefaults.minH, Math.round(w / aspect)),
      x: offset.x, y: offset.y, anchor: anchorOf(block), source: blockSource(block, latest.current.note),
      region, lasso: lasso.length >= 3 ? lasso : null, locked: false };
    setCutouts(current => [...current, draft]);
    setSelected(id);
    setSelectedArrow(undefined);
    const fields = cutoutFields(draft);
    try {
      if (picture) {
        const value = await send({ action: "add", magnet: id, fields }, place);
        if (!value) { setCutouts(current => current.filter(item => item.id !== id)); return; }
        const stored = value.magnet && cutoutFromMagnet(value.magnet);
        if (stored) setCutouts(current => current.map(item => item.id === id ? stored : item));
        setTool(current => current === "cutout" ? "select" : current);
        return value;
      }
      setCapturing(true);
      document.documentElement.classList.add("glass-capturing");
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      // capturePage reads the compositor's last frame; give the hidden overlay one frame to settle.
      await new Promise(resolve => setTimeout(resolve, 120));
      let snapshot = "";
      try {
        const reply = await window.desktop?.captureRegion<{ ok?: boolean; value?: { base64?: string }; error?: string }>({ x: Math.round(box.x), y: Math.round(box.y),
          width: Math.round(box.width), height: Math.round(box.height) });
        if (!reply?.ok || !reply.value?.base64) throw new Error(reply?.error ?? "The cutout could not be captured.");
        snapshot = reply.value.base64;
      } finally {
        document.documentElement.classList.remove("glass-capturing");
        setCapturing(false);
      }
      const value = await send({ action: "add", magnet: id, fields,
        image: { base64: snapshot, name: `${draft.name}.png`, width: w } }, place);
      if (!value) { setCutouts(current => current.filter(item => item.id !== id)); return; }
      const stored = value.magnet && cutoutFromMagnet(value.magnet);
      if (stored) setCutouts(current => current.map(item => item.id === id ? stored : item));
      else setNotice("The cutout was saved without its picture.");
      setTool(current => current === "cutout" ? "select" : current);
      return value;
    } catch (error) {
      setCutouts(current => current.filter(item => item.id !== id));
      setNotice(message(error));
    }
  }, [blockSource, send]);

  // A pin only lands on a picture: a placed image magnet or an image in the page.
  const labelTargetAt = useCallback((point: { x: number; y: number }) => {
    const places = placesRef.current;
    for (const image of latest.current.images) {
      const place = places[image.id];
      if (place?.status !== "resolved") continue;
      if (point.x < place.x || point.y < place.y || point.x > place.x + place.width || point.y > place.y + place.height) continue;
      return { target: { kind: "magnet" as const, magnet: image.id }, box: { x: place.x, y: place.y, width: place.width, height: place.height } };
    }
    for (const [id, box] of Object.entries(elementBoxes.current)) {
      if (point.x < box.x || point.y < box.y || point.x > box.x + box.width || point.y > box.y + box.height) continue;
      const element = elements.current.list.find(item => item.id === id);
      if (!element || !["image", "embed"].includes(element.kind)) continue;
      return { target: { kind: "element" as const, element: id, anchor: element.landmarks as GlassAnchor }, box };
    }
    return undefined;
  }, []);

  const createLabel = useCallback((point: { x: number; y: number }) => {
    if (!latest.current.note) return;
    const found = labelTargetAt(point);
    if (!found) { setNotice("Click on a picture to pin a label."); return; }
    const { box, target } = found;
    const label: GlassLabel = {
      id: newLabelId(), target, text: t("Label"),
      nx: Math.min(1, Math.max(0, (point.x - box.x) / Math.max(1, box.width))),
      ny: Math.min(1, Math.max(0, (point.y - box.y) / Math.max(1, box.height))),
      dx: 20, dy: -16, hidden: false, marked: false,
    };
    setLabels(current => [...current, label]);
    setLabelEditing(label.id);
    setTool("select");
    // A page-image target carries its own anchor; the host refuses a label-level one ("Unknown label field: anchor.").
    void send({ action: "add", magnet: label.id, fields: labelFieldsOf(label) });
  }, [labelTargetAt, send, setNotice]);

  const patchLabel = useCallback((id: string, patch: Partial<GlassLabel>, persist = true) => {
    setLabels(current => current.map(item => item.id === id ? { ...item, ...patch } : item));
    if (persist) void send({ action: "set", magnet: id, fields: patch });
  }, [send]);

  const labelContext = useCallback((label: GlassLabel) => {
    const target = label.target;
    if (target.kind === "magnet") return latest.current.images.find(image => image.id === target.magnet)?.name ?? "";
    const element = elements.current.list.find(item => item.id === target.element);
    return element?.text.trim().slice(0, 80) || "";
  }, []);

  const gradeLabel = useCallback((label: GlassLabel, grade: "again" | "good") => {
    if (!latest.current.note) return;
    setRevealed(values => new Set(values).add(label.id));
    const picture = labelContext(label);
    const front = picture ? t("Name the pinned structure on {{picture}}", { picture }) : t("Name the pinned structure");
    const back = label.text || t("No label text");
    // A miss makes the card due now; the review itself is the first grade, so it is not recorded twice.
    void send(grade === "again"
      ? { action: "srs-card", magnet: label.id, front, back, source: "label" }
      : { action: "srs-answer", magnet: label.id, front, back, grade, create: false, source: "label" })
      .then(() => window.dispatchEvent(new CustomEvent("omarkie:study-changed")));
  }, [labelContext, send, setRevealed]);

  const setStudyMode = useCallback((patch: Partial<StudyState>) => {
    setStudy(current => ({ ...current, ...patch }));
    if (patch.labelsHidden !== undefined) setRevealed(new Set());
    void send({ action: "study-set", ...patch });
  }, [send, setRevealed]);

  const gradePrompt = useCallback(async (id: string, grade: SrsGrade) => {
    const value = await send({ action: "card", mode: "review", magnet: id, grade });
    if (typeof value?.due !== "number") return;
    const due = value.due;
    setPromptDue(current => ({ ...current, [id]: due }));
    if (value.graded) window.dispatchEvent(new CustomEvent("omarkie:study-changed"));
    return { due, graded: value.graded === true };
  }, [send]);

  const revealItem = useCallback((id: string) => setRevealed(values => new Set(values).add(id)), [setRevealed]);

  // Exam mode hides the facts the page turns on (definitions, key terms, numbers, list items), picked from the
  // note's markdown so the same page always hides the same spans; chips sit only on the blocks mounted now.
  const examSource = useMemo(() => study.exam && layout.loaded
    ? (layout.blocks ?? []).map(block => `${block.line}\u0000${block.kind ?? ""}\u0000${block.block}`).join("\u0001") : "", [study.exam, layout]);
  const [examCache, setExamCache] = useState<{ source: string; blanks: ReturnType<typeof examBlanks> }>({ source: "", blanks: [] });
  let examBlankList = examCache.blanks;
  if (examCache.source !== examSource) {
    examBlankList = examSource ? examBlanks(examUnits(layout.blocks ?? [])) : [];
    setExamCache({ source: examSource, blanks: examBlankList });
  }
  const examPlaceMap = useMemo(() => study.exam && layout.loaded ? examPlaces(layout.blocks ?? []) : undefined, [study.exam, layout]);

  const examItems = useMemo<ExamItem[]>(() => {
    const items: ExamItem[] = examBlankList.map(blank => ({ id: blank.id, kind: "blank", cue: blank.cue, answer: blank.answer, marked: false }));
    items.push(...labels.map((label, position) => ({
      id: label.id, kind: "label" as const, cue: labelCue(position), answer: label.text || "No label text", marked: label.marked,
    })));
    for (const card of cards) {
      if (card.card === "prompt") continue;
      const answer = card.card === "menu" ? card.choices.map(choice => `${choice.label}: ${choice.body}`.trim()).join(" · ")
        : card.card === "ai" || card.card === "fold" ? card.answer : card.link;
      items.push({ id: card.id, kind: "card", cue: card.title || card.question || "Card", answer, marked: card.marked });
    }
    for (const magnet of comments) {
      const fields = magnet.fields ?? {};
      const thread = Array.isArray(fields.thread) ? fields.thread : [];
      const said = thread.filter(entry => entry && typeof entry === "object" && "role" in entry && entry.role === "agent"
        && "text" in entry && typeof entry.text === "string").at(-1);
      const headings = Array.isArray(fields.headings) ? fields.headings.filter(heading => typeof heading === "string") : [];
      const text = typeof fields.text === "string" ? fields.text : "";
      const answer = said && typeof said === "object" && "text" in said ? String(said.text) : text;
      items.push({ id: magnet.id, kind: "bubble", cue: text || headings.at(-1) || "Comment", answer, marked: fields.marked === true });
    }
    return items;
  }, [examBlankList, labels, cards, comments]);
  const examQueue = examShown(examItems, examMarkedOnly);
  const examCurrent = examOpen ? examQueue[examPosition(examQueue, examIndex)]?.id : undefined;

  const toggleExam = () => {
    if (latest.current.study.exam) { setStudyMode({ exam: false }); setExamOpen(false); setRevealed(new Set()); return; }
    if (examItems.length > 0 && !examItems.some(item => item.marked)) setExamMarkedOnly(false);
    setStudyMode({ exam: true }); setExamIndex(0); setRevealed(new Set()); setExamOpen(true);
  };
  const toggleExamRef = useRef(toggleExam);
  useLayoutEffect(() => { toggleExamRef.current = toggleExam; });
  // Landmarks hide per note on this computer; Exam blanks keep their own per-note study state.
  const landmarksKey = `omarkie:landmarks-hidden:${vault ?? ""}:${note ?? ""}`;
  const [landmarksHidden, setLandmarksHidden] = useState<Record<string, boolean>>({});
  const landmarksShown = !(landmarksHidden[landmarksKey] ?? readHidden(landmarksKey));
  const toggleLandmarks = useCallback(() => {
    setLandmarksHidden(current => {
      const hidden = !(current[landmarksKey] ?? readHidden(landmarksKey));
      try { if (hidden) localStorage.setItem(landmarksKey, "1"); else localStorage.removeItem(landmarksKey); } catch { /* storage unavailable */ }
      return { ...current, [landmarksKey]: hidden };
    });
  }, [landmarksKey]);
  useEffect(() => registerLayerRow("exam", context => <OverlayRow id="exam" scope={scope} name={t("Exam blanks")} shown={study.exam} count={examItems.length}
    hint={t("Hide the key facts on the page and fold every bubble, card and label to a cue.")} shortcut={context.shortcut} help="exam-blanks" toggle={() => toggleExamRef.current()} />),
  [scope, study.exam, examItems.length]);
  useEffect(() => registerLayerRow("landmarks", context => <OverlayRow id="landmarks" scope={scope} name={t("Landmarks")} shown={landmarksShown} count={landmarks.length}
    hint={t("Pins that mark where you are in a long note.")} shortcut={context.shortcut} toggle={toggleLandmarks} />),
  [scope, landmarksShown, landmarks.length, toggleLandmarks]);
  const { solo } = useGlassLayerSnapshot(scope);

  // Exam grades are previews only: no review record, so due dates do not move.
  const previewGrade = useCallback((grade: SrsGrade, item: ExamItem) => {
    const path = latest.current.note;
    if (!path || !scope || item.kind === "blank") return;
    void queueGlassWrite(scope, () => glassCall({ note: path, action: "srs-answer", magnet: item.id, grade, preview: true, create: false })).catch(() => undefined);
  }, [glassCall, scope]);

  // OM-163: the passage in view is the paragraph crossing 40% of the visible page.
  const passageInView = () => {
    const surface = scroller.getBoundingClientRect();
    return nearestAt({ x: surface.left + surface.width / 2, y: surface.top + surface.height * 0.4 });
  };

  const addTimeline = async (input: Omit<TimelineMark, "id" | "kind" | "anchor" | "x" | "y" | "w" | "h">, block: GlassBlock) => {
    if (lockedLayer("timeline")) { setNotice("Media layer is locked."); return; }
    const id = newVisualId("tl");
    const timeline: TimelineMark = { ...input, id, kind: "timeline", anchor: anchorOf(block), x: 32, y: 32, w: 380, h: 320 };
    setTimelines(current => [...current, timeline]);
    setSelected(id);
    setSelectedArrow(undefined);
    try {
      // The card's own id groups the add with the duration its player reports, so one undo takes the attach away.
      const value = await send({ action: "add", magnet: id, historyGroup: historyGroup.current ?? id, fields: {
        kind: "timeline", src: portableSrc(timeline.src), title: timeline.title, media: timeline.media, duration: timeline.duration,
        transcript: timeline.transcript, sections: timeline.sections, anchor: timeline.anchor, x: timeline.x, y: timeline.y, w: timeline.w, h: timeline.h,
      } });
      if (!value) { setTimelines(current => current.filter(item => item.id !== id)); return; }
      const stored = value.magnet && timelineFromMagnet(value.magnet, documentId);
      // The reply is the card as it was added: what changed on it while the add was on its way (duration, transcript) stays.
      if (stored) setTimelines(current => current.map(item => {
        if (item.id !== id) return item;
        const changed = Object.fromEntries(Object.entries(item).filter(([key, field]) => field !== timeline[key as keyof TimelineMark]));
        return { ...stored, ...changed };
      }));
    } catch (error) {
      setTimelines(current => current.filter(item => item.id !== id));
      setNotice(message(error));
    }
  };

  // OM-162: a picked file becomes a Timeline at the passage in view; the note text is not touched.
  const attachTimeline = async () => {
    if (!latest.current.note) { setNotice("Save this note first"); return; }
    if (lockedLayer("timeline")) { setNotice("Media layer is locked."); return; }
    let picked: AttachedMedia | null;
    try { picked = await attachMedia(); } catch (error) { setNotice(message(error)); return; }
    if (!picked) return;
    const block = passageInView();
    if (!block) { setNotice("Put the audio or video in a paragraph."); return; }
    await addTimeline({ src: picked.src, title: picked.title, media: picked.media, duration: 0, transcript: picked.transcript, sections: picked.sections }, block);
  };

  // Timeline: attach to the audio or video on the page, keep the transcript lines that follow it.
  // No media on the page picks a file; two or more ask which one.
  const createTimeline = async (chosen?: HTMLElement) => {
    if (!latest.current.note) { setNotice("Save this note first"); return; }
    setMediaChoice(undefined);
    // OM-165: a YouTube embed on the page counts too, also as the placeholder Learning mode leaves for it.
    const all = [...root.querySelectorAll<HTMLElement>("audio, video, iframe, [data-remote-embed]")]
      .filter(item => !isEmbed(item) || youtubeId(mediaSource(item)));
    if (!chosen && !all.length) { await attachTimeline(); return; }
    if (!chosen && all.length > 1) { setMediaChoice(all.slice(0, 12)); return; }
    const media = chosen ?? all[0];
    const src = mediaSource(media);
    if (!src) { setNotice("That audio or video has no source."); return; }
    const element = media.closest<HTMLElement>("[data-cid]");
    const block = blocks.current.find(item => item.element === element) ?? blocks.current.find(item => item.element?.contains(media)) ?? blocks.current[0];
    if (!block) { setNotice("Put the audio or video in a paragraph."); return; }
    const cues: ReturnType<typeof transcriptLine>[] = [];
    for (let next = element?.nextElementSibling; next && cues.length < timelineDefaults.maxTranscript; next = next.nextElementSibling) {
      if (next.matches("h1, h2, h3, h4, h5, h6")) continue;
      const direct = transcriptLine((next.textContent ?? "").trim());
      if (direct) cues.push(direct);
      else {
        const nested = [...next.querySelectorAll("li, p")].map(item => transcriptLine((item.textContent ?? "").trim())).filter(Boolean);
        if (!nested.length) break;
        cues.push(...nested);
      }
    }
    let transcript = cues.filter((cue): cue is NonNullable<typeof cue> => !!cue), sections: TimelineMark["sections"] = [];
    // OM-165: no stamped lines under the media; captions or a lecture note beside the file count too.
    if (!transcript.length) {
      const found = await mediaCues(src);
      if (found) ({ transcript, sections } = found);
    }
    const name = latest.current.note.split(/[\\/]/u).at(-1)?.replace(/\.[^.]+$/u, "") || "Lecture";
    await addTimeline({ src, title: name, media: isEmbed(media) ? "youtube" : media.tagName === "VIDEO" ? "video" : "audio",
      duration: media instanceof HTMLMediaElement && Number.isFinite(media.duration) ? media.duration : 0, transcript, sections }, block);
  };

  // OM-162: Transcribe a Timeline's file; the cues replace an empty transcript, one undo step.
  const startTranscribe = (timeline: TimelineMark) => {
    if (transcribing[timeline.id]) return;
    if (lockedLayer("timeline")) { setNotice("Media layer is locked."); return; }
    // A YouTube video brings its own captions; speech is only its fallback, decided in the main process.
    if (timeline.media === "youtube" ? !remoteMedia : !voice.configured) { setNotice(timelineHint(timeline)); return; }
    const run = `media-${crypto.randomUUID()}`;
    setTranscribing(current => ({ ...current, [timeline.id]: run }));
    void transcribeMedia(timeline.src, run, voice.language).then(result => {
      if (result.ok && result.cues.length) {
        setTimelines(current => current.map(item => item.id === timeline.id ? { ...item, transcript: result.cues } : item));
        void send({ action: "set", magnet: timeline.id, fields: { transcript: result.cues } });
      } else if (result.code !== "cancelled") setNotice(result.message || "Nothing was transcribed.");
    }).catch(error => setNotice(message(error)))
      .finally(() => setTranscribing(current => { const next = { ...current }; delete next[timeline.id]; return next; }));
  };
  const timelineHint = (timeline: TimelineMark) => timeline.media === "youtube"
    ? remoteMedia ? "" : t("Turn on Show remote images in Preferences to get a YouTube transcript.")
    : voice.configured ? "" : voiceSetupHint(voice);
  const stopTranscribe = (id: string) => { const run = transcribing[id]; if (run) cancelTranscribe(run); };

  const pinTimestamp = useCallback((timeline: TimelineMark, source: number, label: string, anchor?: GlassAnchor) => {
    const layerId = glassLayerOf("timestamp");
    if (layerId && layersRef.current[layerId].locked) { setNotice("Media layer is locked."); return; }
    const id = `ts-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const fields = { kind: "timestamp", timeline: timeline.id, t: source, label: label.slice(0, 500), ...(anchor && { anchor }) };
    const stamp = timestampFromMagnet({ id, fields });
    if (!stamp) return;
    setTimestamps(current => [...current, stamp]);
    void send({ action: "add", magnet: id, fields }).then(value => {
      if (!value) { setTimestamps(current => current.filter(item => item.id !== id)); return; }
      const stored = value.magnet && timestampFromMagnet(value.magnet);
      if (stored) setTimestamps(current => current.map(item => item.id === id ? stored : item));
    }).catch(error => {
      setTimestamps(current => current.filter(item => item.id !== id));
      setNotice(message(error));
    });
  }, [send, setNotice]);

  const setTimelineDuration = useCallback((id: string, duration: number) => {
    if (!(duration > 0)) return;
    setTimelines(current => current.map(item => item.id === id ? { ...item, duration } : item));
    void send({ action: "set", magnet: id, historyGroup: id, historyFold: true, fields: { duration } });
  }, [send]);

  const removeTimeline = useCallback((id: string) => {
    if (lockedLayer("timeline")) { setNotice("Media layer is locked."); return; }
    takeOff(id);
  }, [takeOff]);

  const chooseInk = useCallback((next: DrawTool) => {
    setOpenTrash(false);
    setNotice("");
    setTool({ change: state => pickDraw(state, next) });
  }, [setNotice]);


  const stickyCascade = useRef(0);
  useEffect(() => { stickyCascade.current = 0; }, [note, vault]);
  const createAtCenter = useCallback(() => {
    const surface = layer.current;
    if (!surface) return;
    const rect = surface.getBoundingClientRect();
    const cascade = stickyCascade.current++ * 16;
    create({ x: rect.left + rect.width / 2 - stickyDefaults.w / 2 + cascade, y: rect.top + Math.min(rect.height / 2, 320) + cascade });
  }, [create]);

  // Drop, paste or choose a file: the original is kept and a light copy is made for big photos.
  // Answers whether any was stored.
  const storeImages = useCallback(async (files: File[], point: { x: number; y: number }, place: HistoryPlace) => {
    if (lockedLayer("image")) { setNotice("Media layer is locked."); return; }
    if (!latest.current.note) { setNotice("Save this note first"); return; }
    // Pictures that arrive together are one step: one Undo takes all of them back.
    const historyGroup = crypto.randomUUID();
    let landed = false;
    for (const file of files) {
      if (file.size > imageDefaults.maxBytes) { setNotice(t("{{name}} is larger than {{size}} MB.", { name: file.name, size: Math.round(imageDefaults.maxBytes / 1024 / 1024) })); continue; }
      const block = nearestAt(point) ?? blocks.current[0];
      if (!block) { setNotice("Put the picture on a paragraph."); continue; }
      const tileAt = tileShift.current.get(block.line) ?? { dx: 0, dy: 0 }, box = block.element ? (r => new DOMRect(r.x + tileAt.dx, r.y + tileAt.dy, r.width, r.height))(block.element.getBoundingClientRect()) : undefined;
      const width = Math.round(Math.max(180, Math.min(360, (box?.width ?? 640) / 2)));
      const type = imageTypeOf(new Uint8Array(await file.slice(0, 32).arrayBuffer()));
      if (!type) { setNotice(t("{{name}} is not an image Omarkie can store.", { name: file.name })); continue; }
      const size = await imageCopy(file, dimensions => displayNeeded({ ...dimensions, bytes: file.size, type }));
      const display = size?.base64;
      const aspect = size && size.width > 0 && size.height > 0 ? size.width / size.height : 4 / 3;
      const id = newStickyId();
      let base64: string;
      try { base64 = await fileBase64(file); } catch (error) { setNotice(message(error)); continue; }
      const wrap = point.x < (box?.left ?? 0) + (box?.width ?? 0) / 2 ? "left" : "right";
      const draft: GlassImage = { id, name: file.name || t("Image"), asset: "", display: null, bytes: file.size, w: width,
        h: Math.max(imageDefaults.minH, Math.round(width / aspect)), aspect, rot: 0, wrap, tape: false, locked: false,
        anchor: anchorOf(block), x: 0, y: 0, sheets: [], activeSheet: null, scale: null };
      setImages(current => [...current, draft]);
      setSelected(id);
      setSelectedArrow(undefined);
      // The add is queued in the same tick as the draft: a list read already in flight goes stale instead of dropping the draft.
      try {
        const value = await send({ action: "add", magnet: id, historyGroup, fields: { anchor: draft.anchor, w: width, aspect },
          image: { base64, name: file.name, displayBase64: display, wrap } }, place);
        if (!value) { setImages(current => current.filter(item => item.id !== id)); continue; }
        landed = true;
        const stored = value.magnet && imageFromMagnet(value.magnet);
        // Edits made while the picture was storing (a sheet, a size) are queued behind this add: keep them over its echo.
        if (stored) setImages(current => current.map(item => item.id === id
          ? { ...stored, ...Object.fromEntries(Object.entries(item).filter(([key, field]) => field !== draft[key as keyof GlassImage])) }
          : item));
      } catch (error) {
        setImages(current => current.filter(item => item.id !== id));
        setNotice(message(error));
      }
    }
    return landed;
  }, [send]);
  const addImages = useCallback((files: File[], point: { x: number; y: number }) => {
    const place = historyPlace();
    void stepComing(undefined, storeImages(files, point, place), place);
  }, [storeImages]);

  useEffect(() => {
    if (!note || view) return;
    const images = (data: DataTransfer | null) => imageFiles(data);
    // Text, code or a link dragged in from outside sticks to the tile it lands on; page drags stay page drags.
    let inside = false;
    const lift = () => { inside = true; }, landed = () => { inside = false; };
    const tileText = (event: DragEvent) => {
      const data = event.dataTransfer;
      if (inside || !latest.current.tilesOn || !data || data.types.includes("Files")) return undefined;
      if (!data.types.includes("text/plain") && !data.types.includes("text/uri-list")) return undefined;
      if (data.types.some(type => type.startsWith("application/x-omarkie"))) return undefined;
      const frame = layer.current?.getBoundingClientRect();
      return frame ? tileAt(tilesRef.current ?? [], { x: event.clientX - frame.left, y: event.clientY - frame.top }) : undefined;
    };
    const over = (event: DragEvent) => {
      if (!event.dataTransfer || event.dataTransfer.types.includes("application/x-omarkie-scrap")) return;
      if (!images(event.dataTransfer).length && !tileText(event)) return;
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = "copy";
    };
    const drop = (event: DragEvent) => {
      if (!event.dataTransfer || event.dataTransfer.types.includes("application/x-omarkie-scrap")) return;
      const files = images(event.dataTransfer);
      const tile = files.length ? undefined : tileText(event);
      if (tile) {
        const text = (event.dataTransfer.getData("text/uri-list").split(/\r?\n/u).find(line => line && !line.startsWith("#")) || event.dataTransfer.getData("text/plain")).trim();
        if (!text) return;
        event.preventDefault();
        event.stopPropagation();
        stickText(text, tile, { x: event.clientX, y: event.clientY });
        return;
      }
      if (!files.length) return;
      event.preventDefault();
      event.stopPropagation();
      addImages(files, { x: event.clientX, y: event.clientY });
    };
    const paste = (event: ClipboardEvent) => {
      const files = images(event.clipboardData);
      if (!files.length) return;
      event.preventDefault();
      event.stopPropagation();
      const box = (layer.current?.getBoundingClientRect() ?? { left: 0, top: 0 });
      addImages(files, { x: box.left + 120, y: box.top + 160 });
    };
    scroller.addEventListener("dragover", over, true);
    scroller.addEventListener("drop", drop, true);
    window.addEventListener("paste", paste, true);
    document.addEventListener("dragstart", lift, true);
    document.addEventListener("dragend", landed, true);
    document.addEventListener("drop", landed);
    return () => {
      scroller.removeEventListener("dragover", over, true);
      scroller.removeEventListener("drop", drop, true);
      window.removeEventListener("paste", paste, true);
      document.removeEventListener("dragstart", lift, true);
      document.removeEventListener("dragend", landed, true);
      document.removeEventListener("drop", landed);
    };
  }, [addImages, note, scroller, stickText, view]);

  const imageDrop = useCallback((image: GlassImage, drop: { dx: number; dy: number; clientX: number; clientY: number }) => {
    if (image.wrap === "left" || image.wrap === "right") {
      const block = nearestAt({ x: drop.clientX, y: drop.clientY });
      if (!block) return;
      patchImage(image.id, { anchor: anchorOf(block), x: 0, y: 0 }, true);
      return;
    }
    const step = gridRef.current.on ? gridRef.current.size : 1;
    patchImage(image.id, { x: Math.round((image.x + drop.dx) / step) * step, y: Math.round((image.y + drop.dy) / step) * step }, true);
    paintGuides([], 0);
  }, [patchImage, paintGuides]);

  // Pictures follow the same guides as paper: a floating photo aligns and glues while it moves.
  const imageSnap = useCallback((image: GlassImage, dx: number, dy: number, alt: boolean) => {
    const place = placesRef.current[image.id];
    if (!place || place.status !== "resolved" || image.wrap === "left" || image.wrap === "right") { paintGuides([], 0); return { dx, dy }; }
    if (snapCache.current?.id !== image.id) snapCache.current = { id: image.id, context: snapContext(image.id) };
    const proposal = { x: place.x + dx, y: place.y + dy, w: place.width, h: place.height };
    const result = resolveSnap(proposal, snapCache.current.context, alt);
    return { dx: dx + result.x - proposal.x, dy: dy + result.y - proposal.y };
  }, [paintGuides, resolveSnap, snapContext]);

  const liveImageSize = useCallback((id: string, width: number, height: number) => {
    const spacer = spacers.current.get(id);
    if (spacer) { spacer.style.width = `${width}px`; spacer.style.height = `${height}px`; }
  }, []);

  // A sticker lands on the Notes & stickers layer: built-in sheet art or one custom image.
  const placeSticker = useCallback((point: { x: number; y: number }) => {
    if (!latest.current.note) return;
    const block = nearestAt(point);
    if (!block) return;
    const offset = offsetOf(block, point);
    const mark = stickerAt(block, offset);
    if (stickerChoice === "custom") {
      if (!customImage) { setNotice("Choose a custom image first."); fileInput.current?.click(); return; }
      mark.image = customImage;
      delete mark.sticker;
    } else mark.sticker = stickerChoice;
    setStickers(current => [...current, mark]);
    setStickersTucked(false);
    setSelected(mark.id);
    setSelectedArrow(undefined);
    void send({ action: "add", magnet: mark.id, fields: stickerFields(mark) });
  }, [customImage, send, stickerChoice]);

  const pickSticker = useCallback((event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!/^image\/(?:png|jpeg|webp|gif)$/.test(file.type)) { setNotice("Sticker images must be PNG, JPEG, WebP or GIF."); return; }
    if (file.size > customStickerBytes) { setNotice("Sticker image is too large (max 300 KB)."); return; }
    const reader = new FileReader();
    reader.onload = () => {
      const image = typeof reader.result === "string" ? reader.result : "";
      if (!image.startsWith("data:image/") || image.length > customStickerBytes) { setNotice("That image could not be used as a sticker."); return; }
      setCustomImage(image);
      setStickerChoice("custom");
    };
    reader.onerror = () => setNotice("That image could not be read.");
    reader.readAsDataURL(file);
  }, [setNotice]);

  // An arrow joins two marks or page elements; both ends stay anchored.
  const createArrow = useCallback((from: ArrowMark["from"], to: ArrowMark["to"]) => {
    if (!latest.current.note || arrowEndKey(from) === arrowEndKey(to)) return undefined;
    if (lockedLayer("arrow")) { setNotice("Notes & stickers layer is locked."); return undefined; }
    const arrow: ArrowMark = { id: `m-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      from, to, style: arrowStyle, color: arrowColor, head: arrowHead, label: "" };
    setArrows(current => [...current, arrow]);
    setSelectedArrow(arrow.id);
    setSelected(undefined);
    void send({ action: "add", magnet: arrow.id, fields: arrowFields(arrow) });
    return arrow.id;
  }, [arrowColor, arrowHead, arrowStyle, send]);

  const updateArrow = useCallback((id: string, patch: Partial<ArrowMark>) => {
    setArrows(current => current.map(item => item.id === id ? { ...item, ...patch } : item));
    const fields: Record<string, unknown> = {};
    for (const key of ["style", "color", "head", "label", "from", "to", "bends", "depth"] as const)
      if (patch[key] !== undefined) fields[key] = patch[key];
    if (Object.keys(fields).length) void send({ action: "set", magnet: id, fields });
  }, [send]);

  const hitTest = useCallback((clientX: number, clientY: number, known?: DOMRect): Hit | undefined => {
    const surface = layer.current;
    if (!surface) return;
    // A drag frame already read this rect; the second read would force another layout.
    const frame = known ?? surface.getBoundingClientRect();
    const x = clientX - frame.left, y = clientY - frame.top;
    let best: { hit: Hit; area: number } | undefined;
    const inside = (box: { x: number; y: number; width: number; height: number }) =>
      x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height;
    // No per-frame allocation: this runs inside every drag frame over the whole page.
    for (const id in placesRef.current) {
      const mark = placesRef.current[id];
      if (!mark || mark.status !== "resolved" || !inside(mark)) continue;
      const sticky = latest.current.magnets.find(item => item.id === id);
      const sticker = latest.current.stickers.find(item => item.id === id);
      const area = mark.width * mark.height;
      if (!best || area < best.area) best = { area, hit: { end: { kind: "magnet", magnet: id }, box: mark,
        name: sticky ? (sticky.text.trim() ? snippet(sticky.text.trim()) : "Sticky note") : sticker ? stickerName(sticker) : "Glass mark" } };
    }
    for (const id in elementBoxes.current) {
      const box = elementBoxes.current[id];
      if (!box || !inside(box)) continue;
      const area = box.width * box.height;
      if (best && area >= best.area) continue;
      const element = elements.current.list.find(item => item.id === id);
      if (!element) continue;
      const block = blocks.current.find(item => item.element?.dataset.cid === id) ?? blocks.current.find(item => item.line === element.blockLine);
      const anchor = block ? anchorOf(block) : { landmarks: [{ kind: "block" as const, block: element.text, headings: element.headings, line: element.line }] };
      best = { area, hit: { end: { kind: "element", element: id, anchor }, box, name: `${t(elementKindName(element.kind))}: ${snippet(element.text)}` } };
    }
    if (!best) return undefined;
    // The end lands where the pointer is: a corner or edge midpoint within reach, else the word under it, else the spot.
    const hit = best.hit, at = { x, y };
    const edge = snapSpot(hit.box, at, 8, false);
    if (edge.snap !== "free") return { ...hit, end: { ...hit.end, at: edge.at }, point: edge.point, snap: edge.snap };
    const node = hit.end.kind === "element" ? elementNodes.current[hit.end.element] : undefined;
    const found = node ? wordAt(node, clientX, clientY) : undefined;
    if (found && hit.end.kind === "element") {
      const rect = { x: found.rect.left - frame.left, y: found.rect.top - frame.top, width: found.rect.width, height: found.rect.height };
      return { ...hit, end: { ...hit.end, word: found.word, at: fractionIn(rect, at) }, point: at, word: rect, snap: "word" };
    }
    const spot = snapSpot(hit.box, at, 8, true);
    return { ...hit, end: { ...hit.end, at: spot.at }, point: spot.point, snap: spot.snap };
  }, []);

  // A removed mark that held focus hands it to the pencil case, not to the page body.
  const removeMark = useCallback((id: string) => {
    const kind = magnets.some(item => item.id === id) ? "sticky" : stickers.some(item => item.id === id) ? "sticker"
      : arrows.some(item => item.id === id) ? "arrow" : cards.some(item => item.id === id) ? "card"
      : images.some(item => item.id === id) ? "image" : clips.some(item => item.id === id) ? "clip"
      : extraPages.some(item => item.id === id) ? "extra-page" : cutouts.some(item => item.id === id) ? "cutout"
      : voices.some(item => item.id === id) ? "voice" : comments.some(item => item.id === id) ? "comment"
      : compares.some(item => item.id === id) ? "image" : quotes.find(item => item.id === id)?.kind;
    if (kind && lockedLayer(kind)) { setNotice("That layer is locked."); return; }
    // A label goes with its picture, so it is locked whenever that picture's layer is.
    const label = labels.find(item => item.id === id);
    if (label?.target.kind === "magnet") {
      const { members, layers: states } = readGlassLayers();
      const moved = states[members[label.target.magnet]];
      if (moved ? moved.locked : lockedLayer("image")) { setNotice("That layer is locked."); return; }
    }
    if (images.find(item => item.id === id)?.locked) { setNotice("That picture is locked. Unlock it to delete it."); return; }
    const key = CSS.escape(id);
    const held = document.activeElement?.closest(`[data-magnet="${key}"], [data-arrow="${key}"], [data-bubble="${key}"], [data-bubble-panel="${key}"], [data-glass-orphan="${key}"], [data-glass-orphan-arrow="${key}"]`);
    takeOff(id);
    if (held) focusTray();
  }, [arrows, cards, clips, comments, compares, cutouts, extraPages, images, labels, magnets, quotes, stickers, takeOff, voices]);
  const toggleCover = useCallback((id: string, revealed: boolean) => {
    if (lockedLayer("cover")) { setNotice("That layer is locked."); return; }
    setQuotes(current => current.map(item => item.id === id ? { ...item, revealed } : item));
    void send({ action: "set", magnet: id, fields: { revealed } });
  }, [send]);

  // Draft review: a batch is one undo step, whether it is one mark, a layer or a whole run.
  const acceptDrafts = useCallback((ids: string[]) => {
    if (!ids.length) return;
    const chosen = new Set(ids), historyGroup = crypto.randomUUID();
    setDrafts(current => current.filter(row => !chosen.has(row.id)));
    setCards(current => current.map(card => chosen.has(card.id) ? { ...card, proposed: false } : card));
    for (const id of ids) void send({ action: "set", magnet: id, fields: { proposed: false }, historyGroup });
  }, [send]);
  const rejectDrafts = useCallback((ids: string[]) => {
    const historyGroup = crypto.randomUUID();
    for (const id of ids) takeOff(id, historyGroup);
  }, [takeOff]);
  const [trayAt, setTrayAt] = useState<number>();
  useEffect(() => registerLayerRow("drafts", () => <DraftTray rows={drafts} onAccept={acceptDrafts} onReject={rejectDrafts} openAt={trayAt} />),
  [acceptDrafts, drafts, rejectDrafts, trayAt]);
  // One click on a gap: a draft AI card asking what the term is, beside the gap, in the gap's run. No answer is made up.
  const fixGap = useCallback(async (row: GapRow) => {
    await send({ action: "add", fields: { kind: "card", card: "ai", title: "", question: t("What is {{term}}?", { term: row.term }), answer: "",
      anchor: row.anchor, x: 0, y: 0, w: 300, folded: false, proposed: true, by: "local", gap: row.term, ...(row.run ? { run: row.run } : {}) } });
    await reloadAfterMutation();
  }, [reloadAfterMutation, send]);
  useEffect(() => registerLayerRow("gaps", () => <GapSheet rows={gaps} onFix={row => void fixGap(row)} />), [fixGap, gaps]);

  // Every page line in view, so a flat underline knows whether it sits under words.
  const lineRects = useCallback((points: readonly (readonly [number, number])[]) => {
    if (!points.length) return [];
    let top = Infinity, bottom = -Infinity;
    for (const [, y] of points) { top = Math.min(top, y); bottom = Math.max(bottom, y); }
    const lines: { top: number; bottom: number; left: number; right: number }[] = [];
    for (const block of blocks.current) {
      const element = block.element;
      if (!element) continue;
      const box = element.getBoundingClientRect();
      if (box.bottom < top - 80 || box.top > bottom + 80) continue;
      const range = document.createRange();
      range.selectNodeContents(element);
      for (const line of range.getClientRects()) if (line.width > 8 && line.height > 0)
        lines.push({ top: line.top, bottom: line.bottom, left: line.left, right: line.right });
      if (lines.length > 240) break;
    }
    return lines;
  }, []);

  // The words inside a drawn loop: per-character hit test against the loop's ellipse, so a
  // sloppy circle still catches its sentence and an empty circle catches nothing.
  const enclosedText = useCallback((points: readonly (readonly [number, number])[]) => {
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    for (const [x, y] of points) { left = Math.min(left, x); top = Math.min(top, y); right = Math.max(right, x); bottom = Math.max(bottom, y); }
    const cx = (left + right) / 2, cy = (top + bottom) / 2;
    const rx = Math.max(8, (right - left) / 2), ry = Math.max(8, (bottom - top) / 2);
    if (right - left < 12 || bottom - top < 12) return "";
    const chars: string[] = [];
    let lastTop: number | undefined, lastRight: number | undefined;
    for (const block of blocks.current) {
      const element = block.element;
      if (!element) continue;
      const box = element.getBoundingClientRect();
      if (box.right < left || box.left > right || box.bottom < top || box.top > bottom) continue;
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      for (let node = walker.nextNode(); node && chars.length < 400; node = walker.nextNode()) {
        const data = node.textContent ?? "";
        for (let index = 0; index < data.length && chars.length < 400; index++) {
          const character = data[index];
          if (!character.trim()) {
            if (!/[\r\n]/.test(character) && chars.at(-1) !== " ") chars.push(" ");
            continue;
          }
          range.setStart(node, index); range.setEnd(node, index + 1);
          const rect = range.getBoundingClientRect();
          if (!rect.width) continue;
          const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
          if (((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 > 1) continue;
          // Word spans in the rich page carry no literal space between them; a pixel gap is the space.
          if ((lastTop !== undefined && Math.abs(rect.top - lastTop) > rect.height * 0.6) ||
              (lastRight !== undefined && rect.left - lastRight > 1)) {
            if (chars.at(-1) !== " ") chars.push(" ");
          }
          chars.push(character); lastTop = rect.top; lastRight = rect.right;
        }
      }
    }
    return chars.join("").replace(/\s+/g, " ").trim().slice(0, 240);
  }, []);

  // An arrow gesture lands on marks and page elements only; a stroke into blank paper stays ink.
  const arrowEndAt = useCallback((clientX: number, clientY: number): ArrowMark["from"] | undefined => {
    const surface = layer.current;
    if (!surface) return undefined;
    if (!Object.keys(elementBoxes.current).length) {
      measureArrowsNow.current = true;
      try { measure(); } finally { measureArrowsNow.current = false; }
    }
    const frame = surface.getBoundingClientRect();
    // The Arrow tool's own end first, so a drawn arrow lands where the Arrow tool would put it.
    const hit = hitTest(clientX, clientY, frame);
    if (hit) return hit.end;
    const x = clientX - frame.left, y = clientY - frame.top;
    let best: { area: number; end: ArrowMark["from"] } | undefined;
    let near: { dist: number; area: number; end: ArrowMark["from"] } | undefined;
    const distanceTo = (px: number, py: number, left: number, top: number, right: number, bottom: number) =>
      Math.hypot(Math.max(left - px, 0, px - right), Math.max(top - py, 0, py - bottom));
    const consider = (dist: number, area: number, end: ArrowMark["from"]) => {
      if (dist === 0) {
        if (!best || area < best.area) best = { area, end };
      } else if (dist <= 12 && (!near || dist < near.dist || (dist === near.dist && area < near.area))) {
        near = { dist, area, end };
      }
    };
    for (const [id, mark] of Object.entries(placesRef.current)) {
      if (mark.status !== "resolved") continue;
      consider(distanceTo(x, y, mark.x, mark.y, mark.x + mark.width, mark.y + mark.height),
        mark.width * mark.height, { kind: "magnet", magnet: id });
    }
    for (const block of blocks.current) {
      const node = block.element, id = node?.dataset.cid;
      if (!node || !id) continue;
      const box = node.getBoundingClientRect();
      const dist = distanceTo(clientX, clientY, box.left, box.top, box.right, box.bottom);
      if (dist > 12) continue;
      consider(dist, box.width * box.height, { kind: "element", element: id, anchor: anchorOf(block) });
    }
    return best?.end ?? near?.end;
  }, [hitTest, measure]);

  // Circle = bubble on the enclosed words; underline = highlight; stroke between marks = connector.
  // Ask first, and any weak guess, leave the stroke as drawn until the person takes the offer.
  const onInkStroke = useCallback((stroke: InkStroke, samples: readonly InkSample[], strokeGroup: string) => {
    setChip(null);
    const smart = smartInkFor(toolsRef.current, stroke.tool);
    if (smart === "off") return;
    const points = samples.map(sample => [sample.x, sample.y] as [number, number]);
    if (points.length < 3) return;
    const result = classifyGesture(points, { lines: lineRects(points) });
    if (result.kind === "none") return;
    const at = { x: points.at(-1)![0], y: points.at(-1)![1] };
    const low = smart === "ask" || result.confidence < 0.8;
    const chipKind = result.kind === "circle" ? "bubble" : result.kind === "underline" ? "highlight" : "connector";
    const startChip = (make: () => { apply: () => void; revert: () => void }) => {
      const actions = make();
      const apply = () => grouped(actions.apply, low ? undefined : strokeGroup);
      const revert = () => grouped(actions.revert);
      chipGroup.current = low ? undefined : strokeGroup;
      if (low) setChip({ kind: chipKind, low: true, at, apply, revert: () => {} });
      else { apply(); setChip({ kind: chipKind, low: false, at, revert }); }
    };
    if (result.kind === "underline") {
      // A highlighter stroke along a line already is the highlight.
      if (stroke.tool === "highlighter") return;
      startChip(() => {
        const apply = () => inkApi.current?.setFields(stroke.id, {
          tool: "highlighter", size: inkWidths.highlighter[0], color: inkColors.highlighter[0] });
        const revert = () => inkApi.current?.setFields(stroke.id, { tool: stroke.tool, size: stroke.size, color: stroke.color });
        return { apply, revert };
      });
      return;
    }
    if (result.kind === "circle") {
      const center = centroid(points);
      const block = nearestAt(center);
      const id = block?.element?.dataset.cid;
      const quote = enclosedText(points);
      // A circle around nothing keeps its ink: a stray loop must not open an empty bubble.
      if (!block || !id || !quote) return;
      startChip(() => ({
        apply: () => window.dispatchEvent(new CustomEvent("omarkie:comment-request", { detail: { id, line: block.line, quote } })),
        revert: () => window.dispatchEvent(new CustomEvent("omarkie:comment-cancel")),
      }));
      return;
    }
    if (result.kind === "arrow") {
      const tip = result.head?.tip ?? [at.x, at.y];
      const from = arrowEndAt(points[0][0], points[0][1]);
      const to = arrowEndAt(tip[0], tip[1]);
      if (!from || !to || arrowEndKey(from) === arrowEndKey(to)) return;
      startChip(() => {
        let arrow: string | undefined;
        return {
          // A refused arrow (locked layer) keeps the ink.
          apply: () => { arrow = createArrow(from, to); if (arrow) inkApi.current?.remove(stroke.id); },
          revert: () => { if (arrow) removeMark(arrow); inkApi.current?.restore(stroke); },
        };
      });
    }
  }, [arrowEndAt, createArrow, enclosedText, grouped, lineRects, removeMark]);

  // Alt+? asks about the paragraph under the pointer; the page supplies the anchor, no HWR.
  const askHere = useCallback((point?: { x: number; y: number }) => {
    const surface = layer.current;
    if (!surface) return;
    const frame = surface.getBoundingClientRect();
    const at = point ?? { x: frame.left + Math.min(frame.width / 2, 320), y: frame.top + 160 };
    const block = nearestAt(at);
    const id = block?.element?.dataset.cid;
    if (!block || !id) { setNotice("Point at the page, then Alt+? or Ask here."); return; }
    window.dispatchEvent(new CustomEvent("omarkie:comment-request", { detail: { id, line: block.line } }));
  }, []);

  // Ask AI: the connected local agent summarizes the selection, or the whole note after a yes, into an AI card.
  const aiReady = !!live?.owner;
  const aiSetup = t(live ? "Connect an AI agent first: Ask opens its settings." : "Save the note first.");
  const [summaryAsk, setSummaryAsk] = useState<string>();
  const [summaryCut, setSummaryCut] = useState(false);
  const [summarizing, setSummarizing] = useState(false);
  const summaryBox = useRef<HTMLDivElement>(null);
  useDialogFocus(summaryBox, !!summaryAsk, () => setSummaryAsk(undefined), { modal: true, fallback: () => document.querySelector<HTMLElement>("[data-glass-ask]") });
  const summarize = async (target: ReadingTarget, beside: { block: string; headings: readonly string[]; line: number }, title: string, question: string) => {
    const note = latest.current.note;
    if (!live || !note) return;
    setSummarizing(true);
    setNotice(t("Asking {{agent}} for a summary…", { agent: live.owner ?? "" }));
    const reply = await live.send({ anchor: target, verb: "summarize" }, t("Summarize"), "bubble", true).catch(() => undefined);
    if (!alive.current) return;
    setSummarizing(false);
    if (latest.current.note !== note) return;
    if (!reply?.body.trim()) { setNotice(t("The AI did not answer. Check the agent in the Tutor panel.")); return; }
    if ((await createCard(aiCard(title, question, reply.body, beside)))?.magnet) setNotice(t("Added the summary as an AI card."));
  };
  const askAi = () => {
    // A second press while the agent works says so instead of doing nothing.
    if (summarizing) { setNotice(t("Asking {{agent}} for a summary…", { agent: live?.owner ?? "" })); return; }
    if (!live?.owner) { setNotice(aiSetup); setupAi?.(); return; }
    const refused = cardRefusal(); if (refused) { setNotice(refused); return; }
    const current = editor(), picked = current && readingSelection(current, root);
    if (picked) {
      const quote = noteHead(picked.target.quote);
      const title = quote.length < picked.target.quote.length ? t("Summary of the start of the selection") : t("Summary of the selection");
      void summarize({ ...picked.target, quote }, picked.target, title, `${t("Summarize")}: ${quote.slice(0, 240)}`);
      return;
    }
    const text = editor()?.readingContext()?.text ?? "";
    if (!text.trim() || !note) { setNotice(t("This note has no text to summarize yet.")); return; }
    setSummaryCut(noteHead(text).length < text.length);
    setSummaryAsk(note);
  };
  const summarizeNote = () => {
    const ask = summaryAsk, text = editor()?.readingContext()?.text ?? "", top = blocks.current[0];
    setSummaryAsk(undefined);
    if (!ask || ask !== latest.current.note || !top || !text.trim()) return;
    const name = ask.replace(/\.md$/i, "").split("/").at(-1) ?? ask;
    const head = noteHead(text);
    const title = head.length < text.length ? t("Summary of the start of the note") : t("Summary of the whole note");
    // The whole-note summary pins to the first block: it reads at the top of the page.
    void summarize({ block: head, headings: [], line: 1, quote: name }, top, title, `${t("Summarize")}: ${name}`);
  };

  const pageElements = useCallback(() => {
    const text = editor()?.readingContext()?.text;
    if (text === undefined) return elements.current.list;
    if (elements.current.text !== text) elements.current = { text, list: markdownElements(text) };
    return elements.current.list;
  }, [editor]);

  const openXray = useCallback((id: string) => {
    const sticky = magnets.find(item => item.id === id);
    const sticker = stickers.find(item => item.id === id);
    const card = cards.find(item => item.id === id);
    const image = images.find(item => item.id === id);
    const arrow = arrows.find(item => item.id === id);
    if (!sticky && !sticker && !card && !image && !arrow) return;
    const marks = [...magnets, ...stickers, ...cards, ...images];
    const from = arrow?.from;
    let anchor: GlassAnchor | undefined;
    if (from?.kind === "element") anchor = from.anchor;
    else if (from?.kind === "magnet") anchor = marks.find(item => item.id === from.magnet)?.anchor;
    else if (!arrow) anchor = (sticky ?? sticker ?? card ?? image)?.anchor;
    if (!anchor) { setNotice("That mark has no page anchor to inspect."); return; }
    const context = editor()?.readingContext();
    if (!context) { setNotice("Open a note to inspect what an agent sees."); return; }
    const list = pageElements();
    const line = matchIndexed(index.current, anchor) ?? anchor.landmarks.find(landmark => landmark.kind === "block")?.line;
    const element = (line !== undefined ? list.find(item => item.blockLine === line || item.line === line) : undefined) ?? list[0];
    if (!element) { setNotice("The page has no readable element there."); return; }
    const text = sticky ? sticky.text : arrow ? arrow.label || t("Connector")
      : card ? card.question || card.title || t("Card") : sticker ? t(stickerName(sticker)) : image ? image.name : t("Glass mark");
    const bundle = bubbleBundle(list, element, { note: note ?? "", quote: element.markdown ?? element.text });
    const payload = bundle ? bubblePayload(bundle, text) : undefined;
    if (!bundle || !payload) { setNotice("That mark's paragraph is gone."); return; }
    setXray({ id, label: text, kind: element.kind, bundle, payload, flags: findIdentifiers(payloadText(payload), { limit: Infinity }) });
  }, [arrows, cards, editor, images, magnets, note, pageElements, stickers]);

  // Send to board: a live card on this note's board that jumps back here. Deleting either side keeps the other.
  // Every send leaves an Undo that takes exactly the added cards back off the board.
  const [boardSent, setBoardSent] = useState<string[]>();
  useEffect(() => {
    if (!boardSent) return;
    const timer = setTimeout(() => setBoardSent(undefined), 8_000);
    return () => clearTimeout(timer);
  }, [boardSent]);
  const sendElement = useCallback((element: { id: string; kind: string; text?: string; line?: number; layer?: BoardLayerId; time?: number; timeline?: string }, label: string) => {
    if (!note || !host.canvas) return;
    void sendToBoard(vault, note, elementCard({ ...element, file: note, line: element.line ?? 1 }, t(label)))
      .then(ids => { setNotice(ids.length ? "" : "Already on this note's board."); setBoardSent(ids.length ? ids : undefined); }, (failure: Error) => setNotice(failure.message));
  }, [note, setNotice, vault]);
  const undoSend = useCallback(() => {
    if (!note || !boardSent) return;
    setBoardSent(undefined);
    void unsendFromBoard(note, boardSent).then(() => setNotice("Took the card off the board."), (failure: Error) => setNotice(failure.message));
  }, [boardSent, note, setNotice]);
  useOneStep("send-glass", boardSent, undoSend);
  const boardLine = (anchor?: GlassAnchor) => anchor && (matchIndexed(index.current, anchor) ?? anchor.landmarks.find(landmark => landmark.kind === "block")?.line);
  const sendMark = useCallback((id: string) => {
    const sticky = magnets.find(item => item.id === id), sticker = stickers.find(item => item.id === id);
    const card = cards.find(item => item.id === id), image = images.find(item => item.id === id), memo = voices.find(item => item.id === id);
    const piece = clips.find(item => item.id === id && item.pin);
    const mark = sticky ?? sticker ?? card ?? image ?? memo ?? piece;
    if (!mark) return;
    if (drafts.some(row => row.id === id)) { setNotice("Accept the draft first."); return; }
    const kind = sticky ? "sticky" : sticker ? "sticker" : card ? "card" : image ? "image" : memo ? "voice" : "clip";
    const text = sticky ? sticky.text : card ? [card.title, card.question].filter(Boolean).join("\n") : sticker ? t(stickerName(sticker)) : image ? image.name : memo ? memo.text : piece?.text;
    const label = sticky ? "Sticky note" : sticker ? "Sticker" : card ? "Card" : image ? "Image" : memo ? "Voice memo" : "Excerpt";
    sendElement({ id, kind, text, line: boardLine(mark.anchor) }, label);
  }, [cards, clips, drafts, images, magnets, sendElement, stickers, voices]);
  const sendComment = useCallback((comment: { id: string; line: number; text: string }) => sendElement({ ...comment, kind: "comment" }, "Comment"), [sendElement]);
  const sendTile = useCallback((box: TileBox) => {
    const text = box.lines.map(line => blocks.current.find(block => block.line === line)?.block ?? "").filter(Boolean).join("\n\n");
    sendElement({ id: box.id ?? "", kind: "tile", text, line: box.line, layer: "text" }, "Tile");
  }, [sendElement]);
  const sendPin = useCallback((pin: TimestampMark) => {
    const timeline = timelines.find(item => item.id === pin.timeline);
    const text = `▶ ${formatTime(pin.t)}${pin.label ? ` · ${pin.label}` : ""}${timeline?.title ? `\n${timeline.title}` : ""}`;
    sendElement({ id: pin.id, kind: "timestamp", text, line: boardLine(timeline?.anchor), time: pin.t, timeline: pin.timeline }, "Timestamp");
  }, [sendElement, timelines]);
  // Ink has no words: the card names the passage the stroke sits beside, and Jump to source lands on it.
  const sendInk = useCallback((pick: InkPick) => {
    const block = nearestAt({ x: pick.rect.x + pick.rect.width / 2, y: pick.rect.y + pick.rect.height / 2 });
    setTool("select");
    sendElement({ id: pick.stroke.id, kind: "ink", text: block ? t("Ink beside: {{text}}", { text: block.block.slice(0, 280) }) : "", line: block?.line }, "Ink");
  }, [sendElement]);
  useEffect(() => {
    const focus = (event: Event) => {
      const detail = (event as CustomEvent<{ note?: string; id?: string }>).detail;
      if (!detail?.id || detail.note !== note) return;
      setSelected(detail.id);
      requestAnimationFrame(() => scroller.querySelector<HTMLElement>(`[data-magnet="${CSS.escape(detail.id!)}"]`)?.scrollIntoView({ block: "center" }));
    };
    window.addEventListener("omarkie:glass-focus", focus);
    return () => window.removeEventListener("omarkie:glass-focus", focus);
  }, [note, scroller]);

  const ocrPick = useCallback(async (pick: InkPick) => {
    const png = inkApi.current?.pngOf(pick.stroke.id);
    if (!png) { setNotice("That stroke is not on screen to read."); return; }
    try {
      const reply = await window.desktop?.glassOcr?.<{ ok?: boolean; value?: { text?: string }; error?: string } | null>({ png });
      const failed = reply && "ok" in reply && reply.ok === false;
      if (failed) throw new Error(reply.error || "The OCR hook failed.");
      const text = reply && "value" in reply ? reply.value?.text : undefined;
      if (!text) throw new Error("The OCR hook found no text in that ink.");
      const point = { x: pick.rect.x + pick.rect.width / 2, y: pick.rect.y + pick.rect.height / 2 };
      const block = nearestAt(point) ?? blocks.current[0];
      if (!block) { setNotice("Type a line in the note first: a sticky note needs a paragraph."); return; }
      const offset = offsetOf(block, point);
      const note: StickyNote = { id: newStickyId(), text, color: stickyColors[0], anchor: anchorOf(block),
        x: offset.x, y: offset.y, w: 264, h: 168, folded: false };
      setMagnets(current => [...current, note]);
      setSelected(note.id); setEditing(note.id);
      const value = await send({ action: "add", magnet: note.id, fields: stickyFields(note) });
      if (!value) { setMagnets(current => current.filter(item => item.id !== note.id)); setSelected(undefined); setEditing(undefined); return; }
      setNotice("Read the ink into a sticky note.");
      setTool("select");
    } catch (error) { setNotice(message(error)); }
  }, [send]);

  useEffect(() => {
    let live = true;
    const check = async () => {
      try {
        const reply = await window.desktop?.ocrAvailable?.<{ value?: { available: boolean; reason?: string }; available?: boolean; reason?: string } | null>();
        if (!live || !reply) return;
        const value = "value" in reply ? reply.value : reply;
        if (value?.available) setOcrSetup(undefined); else if (value?.reason) setOcrSetup(value.reason);
      } catch { /* no hook means no button */ }
    };
    void check();
    return () => { live = false; };
  }, []);

  // Time scrub: the journal's HLC order replayed as glass states, read-only until "return to now".
  const showScrub = useCallback((session: ScrubSession, index: number, magnets: readonly GlassMagnet[]) => {
    // The next key press lands on a neighbour: replay it while the reader looks at this one.
    if (session.journalLines) requestIdleCallback(() => {
      for (const near of [index - 1, index + 1]) {
        if (scrubSession.current === session && near >= 0 && near < session.points.length) preparedScrub(session, near);
      }
    });
    const counts = applyMagnets(magnets);
    setScrubAim(null);
    setScrub({ points: session.points, index, at: session.points[index].at, marks: counts.marks, bubbles: counts.bubbles });
  }, [applyMagnets]);

  // Study it up: one run of drafts, one history group, one Undo. Local tier from the note; agent tier from the Tutor's pieces.
  const studyUp = useCallback(async (request: StudyUpRequest = {}) => {
    const note = latest.current.note;
    if (!note) return undefined;
    const run = request.run ?? newStudyRun();
    const value = await send({ action: "study-up", tier: request.tier ?? "local", run, historyGroup: run,
      ...(request.sentence?.trim() ? { sentence: request.sentence.trim() } : {}), ...(request.pieces ? { pieces: request.pieces } : {}), ...(request.by ? { by: request.by } : {}),
      labels: { gap: t("Not defined in this note: {{term}}. What is it?"), outline: t("Outline"), traps: t("Never do"), placeholder: "[…]" } }) as StudyUpResult | undefined;
    if (!value || latest.current.note !== note) return value;
    await reloadAfterMutation();
    setNotice(value.added ? t("Study it up added {{n}} drafts. Accept or reject them in the drafts tray.", { n: value.added }) : t("Nothing to study in this note yet."));
    if (value.added) setTrayAt(Date.now());
    return value;
  }, [reloadAfterMutation, send, setNotice]);
  useEffect(() => registerStudyUp(studyUp), [studyUp]);
  // Online tier: the search words (headings only) show first; only "Search online" mints the one-shot consent.
  const [findAsk, setFindAsk] = useState<{ note: string; queries: string[] }>();
  const findBox = useRef<HTMLDivElement>(null);
  useDialogFocus(findBox, !!findAsk, () => setFindAsk(undefined), { modal: true, fallback: () => document.querySelector<HTMLElement>("[data-glass-study-find]") });
  const askFind = useCallback(async () => {
    const note = latest.current.note;
    if (!note) return;
    const value = await glassCall({ note, action: "study-find", preview: true }).catch((error: Error) => { setNotice(error.message); return undefined; }) as { queries?: string[] } | undefined;
    if (!value || latest.current.note !== note) return;
    if (!value.queries?.length) { setNotice(t("Nothing to search for: this note has no headings or text yet.")); return; }
    setFindAsk({ note, queries: value.queries });
  }, [glassCall, setNotice, setFindAsk]);
  const goFind = useCallback(async () => {
    const ask = findAsk;
    setFindAsk(undefined);
    if (!ask || latest.current.note !== ask.note) return;
    const granted = await window.desktop?.glassConsent?.({ note: ask.note, vault, element: "study-find" }) as { token?: string; value?: { token?: string } } | undefined;
    const consent = granted?.value?.token ?? granted?.token;
    if (!consent) { setNotice(t("Online search needs your click in this window.")); return; }
    const run = newStudyRun();
    setNotice(t("Searching online for {{n}} topics…", { n: ask.queries.length }));
    const value = await send({ action: "study-find", consent, run, historyGroup: run }) as { added?: number; warnings?: string[] } | undefined;
    if (!value || latest.current.note !== ask.note) return;
    await reloadAfterMutation();
    setNotice(value.added ? t("Found {{n}} videos and pictures as drafts, each with its source.", { n: value.added })
      : value.warnings?.[0] ?? t("Nothing found online for this note."));
    if (value.added) setTrayAt(Date.now());
  }, [findAsk, reloadAfterMutation, send, vault, setFindAsk, setNotice]);

  const openScrub = useCallback(async () => {
    const note = latest.current.note;
    if (!note || scrubSession.current) return;
    const mine = ++scrubRequest.current;
    const current = () => mine === scrubRequest.current && owner.current === scope && latest.current.note === note;
    try {
      const value = await glassCall({ note, action: "timeline", previews: true });
      if (!current()) return;
      const points = value.points ?? [];
      if (!points.length) { setNotice("No glass history to replay yet."); return; }
      const index = points.length - 1;
      const session: ScrubSession = { note, points, previews: value.previews, journalLines: value.journalLines, replayed: new Map() };
      const magnets = preparedScrub(session, index) ??
        (await glassCall({ note, action: "scrub", at: points[index].at })).magnets ?? [];
      if (!current()) return;
      scrubSession.current = session;
      setSelected(undefined); setSelectedArrow(undefined); setEditing(undefined); setChip(null); setTool("select");
      showScrub(session, index, magnets);
    } catch (error) { if (current()) setNotice(message(error)); }
  }, [glassCall, scope, showScrub, setNotice, setSelected, setSelectedArrow, setChip]);

  const scrubTo = useCallback((index: number) => {
    const session = scrubSession.current;
    if (!session) return;
    const mine = ++scrubRequest.current;
    const magnets = preparedScrub(session, index);
    if (magnets) { showScrub(session, index, magnets); return; }
    setScrubAim(index);
    void glassCall({ note: session.note, action: "scrub", at: session.points[index].at }).then(value => {
      if (mine === scrubRequest.current) showScrub(session, index, value.magnets ?? []);
    }, error => {
      if (mine === scrubRequest.current) { setScrubAim(null); setNotice(message(error)); }
    });
  }, [glassCall, showScrub, setNotice]);

  const returnToNow = useCallback(() => {
    scrubRequest.current += 1;
    scrubSession.current = null;
    setScrub(null);
    setPlaying(false);
    setSelected(undefined); setSelectedArrow(undefined); setEditing(undefined);
    void load();
  }, [load, setPlaying, setSelected, setSelectedArrow]);

  useEffect(() => {
    if (!playing || !scrub) return;
    const timer = setTimeout(() => scrubTo(scrub.index + 1), 450);
    return () => clearTimeout(timer);
  }, [playing, scrub, scrubTo]);

  useEffect(() => { try { localStorage.setItem(glassMagicKey, tools.smart); } catch { /* private mode */ } }, [tools.smart]);
  useEffect(() => { try { localStorage.setItem(highlighterWayKey, tools.highlighter.way); } catch { /* private mode */ } }, [tools.highlighter.way]);

  // A tool whose page or ink is gone has nothing left to act on.
  if ((tool === "page-pen" && ![...clips, ...extraPages].some(page => page.id === tools.page))
    || ((tool === "read" || tool === "board") && !ink.length)) setTool("select");

  if (!atRest(tool) && (lensOn || lens)) { setLensOn(false); setLens(null); }

  // Hold Alt: a clear circle follows the pointer and hides the glass inside it. Alt while
  // dragging still means "no snap", so the lens waits for a free pointer.
  useEffect(() => {
    if (view) return;
    const down = (event: KeyboardEvent) => {
      if (event.key !== "Alt" || event.repeat || !atRest(latest.current.tool) || dragging.current) return;
      // Fold view hides the page; its own Rayos X lens owns Alt there.
      if (!root.getClientRects().length) return;
      // Over a floating block or its grip, Alt means "drag a copy" (modifier map), not the lens.
      if (document.querySelector(".floating-grip:hover, .floating-block:hover")) return;
      const target = event.target instanceof Element ? event.target : null;
      setLensOn(true);
      if (pointer.current) setLens(pointer.current);
      // Alt in a text field may be an input chord (AltGr); peek without swallowing it.
      if (target?.closest("input, textarea, [contenteditable='true'], .cm-content")) return;
      event.preventDefault();
    };
    const up = (event: KeyboardEvent) => { if (event.key === "Alt") setLensOn(false); };
    const blur = () => setLensOn(false);
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up, true);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keyup", up, true);
      window.removeEventListener("blur", blur);
    };
  }, [root, view]);

  useEffect(() => {
    const onMove = (event: PointerEvent) => {
      pointer.current = { x: event.clientX, y: event.clientY };
      // The menu bar or the compositor can swallow Alt's keyup: the pointer says whether Alt is still held.
      if (lensOn && !event.altKey) { setLensOn(false); return; }
      if (!lensOn || !atRest(latest.current.tool) || dragging.current || lensFrame.current) return;
      lensFrame.current = requestAnimationFrame(() => {
        lensFrame.current = 0;
        setLens(pointer.current ?? null);
      });
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    const onScroll = () => { if (lensOn) setLens(pointer.current ?? null); };
    scroller.addEventListener("scroll", onScroll, { passive: true, capture: true });
    return () => {
      window.removeEventListener("pointermove", onMove);
      scroller.removeEventListener("scroll", onScroll, true);
      if (lensFrame.current) cancelAnimationFrame(lensFrame.current);
    };
  }, [lensOn, scroller]);

  // Even-odd path cuts one transparent hole: the page shows through, no overlay copies it.
  useLayoutEffect(() => {
    const surface = layer.current;
    if (!surface) return;
    if (!lensOn || !lens || !atRest(tool)) {
      surface.style.removeProperty("clip-path");
      delete surface.dataset.glassLens;
      return;
    }
    const frame = surface.getBoundingClientRect();
    const x = lens.x - frame.left, y = lens.y - frame.top;
    const width = Math.max(scroller.clientWidth, frame.width, 1), height = Math.max(scroller.scrollHeight, frame.height, 1);
    surface.style.clipPath = `path(evenodd, "M0 0H${width}V${height}H0Z M${x + lensRadius} ${y}A${lensRadius} ${lensRadius} 0 1 0 ${x - lensRadius} ${y}A${lensRadius} ${lensRadius} 0 1 0 ${x + lensRadius} ${y}Z")`;
    surface.dataset.glassLens = "on";
  }, [lens, lensOn, scroller, tool]);

  // Alt+? anywhere on the page asks about that spot; the pencil-case button asks at the pointer.
  useEffect(() => {
    if (view) return;
    const onKey = (event: KeyboardEvent) => {
      if (!event.altKey || event.defaultPrevented) return;
      const question = event.key === "?" || (event.code === "Slash" && event.shiftKey);
      if (!question) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest("input, textarea")) return;
      event.preventDefault();
      usedTool("ask-here");
      askHere(pointer.current);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [askHere, usedTool, view]);

  if (!note && chip) setChip(null);

  const restore = useCallback(async (magnet: GlassMagnet) => {
    const value = await send({ action: "restore", magnet: magnet.id });
    if (!value?.magnet) return;
    const restored = value.magnet;
    if (restored.kind === "sticky") {
      const note = stickyFromMagnet(restored);
      if (note) setMagnets(current => [...current, note]);
    } else if (restored.kind === "image") {
      const picture = imageFromMagnet(restored);
      if (picture) setImages(current => [...current, picture]);
    } else if (restored.kind === "sticker") {
      const mark = stickerFromMagnet(restored);
      if (mark) setStickers(current => [...current, mark]);
    } else if (restored.kind === "arrow") {
      const arrow = arrowFromMagnet(restored);
      if (arrow) setArrows(current => [...current, arrow]);
    } else if (restored.kind === "card") {
      const card = cardFromMagnet(restored);
      if (card?.card === "prompt") await load();
      else if (card) setCards(current => [...current, card]);
    } else if (restored.kind === "timeline") {
      const timeline = timelineFromMagnet(restored, documentId);
      if (timeline) setTimelines(current => [...current, timeline]);
    } else if (restored.kind === "timestamp") {
      const stamp = timestampFromMagnet(restored);
      if (stamp) setTimestamps(current => [...current, stamp]);
    } else if (restored.kind === "label") {
      const label = labelFromMagnet(restored);
      if (label) setLabels(current => [...current, label]);
    } else if (restored.kind === "trace") {
      const trace = traceFromMagnet(restored);
      if (trace) setTraces(current => [...current, trace]);
    } else if (restored.kind === "sheet-label") {
      const label = sheetLabelFromMagnet(restored);
      if (label) setSheetLabels(current => [...current, label]);
    } else if (restored.kind === "measure") {
      const measure = measureFromMagnet(restored);
      if (measure) setMeasures(current => [...current, measure]);
    } else if (restored.kind === "compare") {
      const compare = compareFromMagnet(restored);
      if (compare) setCompares(current => [...current, compare]);
    } else void load();
    setOpenTrash(false);
  }, [documentId, load, send]);

  // Merge down is the only path into the page: preview first, the user presses Accept, the page is reloaded.
  const openMerge = useCallback(async (magnet: string) => {
    if (!latest.current.note) return;
    if (!documentSaved) { setNotice("Save the note before merging down."); return; }
    setMergeBusy(true);
    try {
      const value = await glassCall({ note: latest.current.note, action: "merge-preview", magnet });
      if (value?.merge) { setMergeOpen(value.merge); setMergeStale(undefined); setMergeDone(false); }
    } catch (error) { setNotice(message(error)); }
    finally { setMergeBusy(false); }
  }, [documentSaved, glassCall, setNotice]);

  const acceptMerge = useCallback(async (preview: MergePreview) => {
    const path = latest.current.note;
    if (!path || !scope) return;
    setMergeBusy(true);
    try {
      const value = await queueGlassWrite(scope, () => glassCall({ note: path, action: "merge-accept", magnet: preview.magnet,
        expectedHash: preview.baseHash, approved: true }));
      if (value?.merged) await reloadNote?.();
      if (owner.current !== scope) return;
      if (value?.stale && value.preview) { setMergeStale(value.preview); return; }
      if (!value?.merged) return;
      setMergeOpen(undefined);
      setMergeStale(undefined);
      setMergeDone(true);
      await load();
    } catch (error) { setNotice(message(error)); }
    finally { setMergeBusy(false); }
  }, [glassCall, load, reloadNote, scope, setNotice]);


  const jumpToSource = useCallback((source: { line: number }) => {
    editor()?.jump(source.line);
  }, [editor]);

  const liftUp = useCallback(async (detail: { id?: string }) => {
    const path = latest.current.note;
    if (!path || !scope || !detail.id) return;
    if (!documentSaved) { setNotice("Save the note before lifting an element."); return; }
    try {
      const value = await stepComing("glass", queueGlassWrite(scope, () => glassCall({ note: path, action: "lift-up", element: detail.id })));
      if (!value?.magnet) return;
      await load();
      setNotice("Lifted onto the glass. The page is unchanged.");
      return value.magnet.id;
    } catch (error) { setNotice(message(error)); }
    finally { performance.mark("omarkie:glass-lift-settled"); }
  }, [documentSaved, glassCall, load, scope, setNotice]);

  useEffect(() => {
    const onAction = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (detail?.action === "lift") void liftUp(detail);
      // Comment replaces an open Change panel: two dialogs would split Escape and block the element walk.
      if (detail?.action === "comment") setSwapTarget(undefined);
      if (detail?.action === "change") {
        if (!documentSaved) { setNotice("Save the note before changing an element."); return; }
        setSwapTarget({ id: detail.id, kind: detail.kind, line: detail.line });
        setSwapOpen(value => value + 1);
      }
    };
    window.addEventListener("omarkie:element-action", onAction);
    return () => window.removeEventListener("omarkie:element-action", onAction);
  }, [documentSaved, liftUp]);

  // Until a mode is picked, a picture without a scale asks for one and a scaled picture measures.
  const measuringMode: MeasureMode = measureMode ?? ((images.find(item => item.id === selected) ?? images[0])?.scale ? "line" : "scale");
  // Rulers draw on pictures that sit on the Glass: a press on a note picture brings a copy up, a press on text says so.
  const liftingPicture = useRef(false);
  const measurePress = useEffectEvent((event: PointerEvent) => {
    const target = event.target instanceof Element ? event.target : null;
    if (event.button !== 0 || !target || !root.contains(target) || target.closest("[data-magnet]")) return;
    const picture = target.closest("img");
    const text = editor()?.readingContext()?.text;
    const list = picture && text !== undefined ? markdownElements(text) : [];
    const element = list.find(item => (item.kind === "image" || item.kind === "embed") && elementNode(root, item, list) === picture);
    if (!element) { setNotice("Rulers work on pictures. Click a picture in the note, or add one."); return; }
    event.preventDefault();
    event.stopPropagation();
    const copy = images.find(item => item.source?.element === element.id);
    if (copy) { setSelected(copy.id); setNotice("This picture is already on the Glass. Measure on that copy."); return; }
    if (liftingPicture.current) return;
    liftingPicture.current = true;
    void liftUp({ id: element.id }).then(id => { if (id) setSelected(id); }).finally(() => { liftingPicture.current = false; });
  });
  useEffect(() => {
    if (tool !== "measure") return;
    const press = (event: PointerEvent) => measurePress(event);
    // The page's own click would also select the picture and open its action bar over the ruler.
    const click = (event: MouseEvent) => {
      if (event.target instanceof HTMLImageElement && root.contains(event.target) && !event.target.closest("[data-magnet]")) event.stopPropagation();
    };
    window.addEventListener("pointerdown", press, true);
    window.addEventListener("click", click, true);
    return () => {
      window.removeEventListener("pointerdown", press, true);
      window.removeEventListener("click", click, true);
    };
  }, [root, tool]);

  if (!documentSaved && mergeOpen) {
    setMergeOpen(undefined);
    setMergeStale(undefined);
    setNotice("Save the note before merging down.");
  }

  useEffect(() => {
    if (!mergeDone) return;
    const timer = setTimeout(() => setMergeDone(false), 8_000);
    return () => clearTimeout(timer);
  }, [mergeDone]);

  useEffect(() => {
    if (view) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const target = event.target instanceof Element ? event.target : null;
      // An open dialog or a focused select owns the keyboard: no mark may appear behind an overlay,
      // and a select must keep its type-ahead. Escape still releases the selection.
      if (target?.closest("select")) return;
      if (event.key !== "Escape" && document.querySelector('[role="dialog"], dialog[open], .explode-view, .layers-cards')) return;
      if ((event.metaKey || event.ctrlKey) && !event.altKey && !target?.closest("input, textarea, [contenteditable='true'], .cm-content")
        && (event.key.toLowerCase() === "z" || event.key.toLowerCase() === "y")) {
        event.preventDefault();
        void stepHistory(event.shiftKey || event.key.toLowerCase() === "y" ? "redo" : "undo");
        return;
      }
      if ((event.metaKey || event.ctrlKey) && event.shiftKey && (event.key === "k" || event.key === "K")
        && !target?.closest("input, textarea, [contenteditable='true'], .cm-content")) {
        event.preventDefault();
        const view = editor()?.view();
        const line = view ? view.state.doc.lineAt(view.state.selection.main.head).number : -1;
        const block = blocks.current.find(item => item.line === line && item.element)
          ?? nearestAt({ x: scroller.getBoundingClientRect().left + 120, y: scroller.getBoundingClientRect().top + 120 });
        const rect = block?.element?.getBoundingClientRect();
        usedTool("clip");
        if (rect) createSheet("clip", { x: rect.left + rect.width / 2, y: rect.top + Math.min(rect.height / 2, 24) });
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (target?.closest("input:not([type='range'], [type='checkbox'], [type='radio']), textarea, [contenteditable='true'], .cm-content")) return;
      if (event.key === "?") { event.preventDefault(); window.dispatchEvent(new CustomEvent(helpOpenEvent, { detail: glassToolTopic(toolRef.current) })); }
      else if (event.key === "n" || event.key === "N") { event.preventDefault(); usedTool("sticky"); createAtCenter(); }
      else if (event.key === "p" || event.key === "P") { event.preventDefault(); chooseInk("pen"); }
      else if (event.key === "h" || event.key === "H") { event.preventDefault(); chooseInk("highlighter"); }
      else if (event.key === "e" || event.key === "E") { event.preventDefault(); chooseInk("eraser"); }
      else if (event.key === "Escape") {
        cutDraftRef.current = undefined;
        setCutDrag(undefined);
        const hadSelection = Boolean(selected || selectedArrow || editing || openTrash);
        setSelected(undefined);
        setSelectedArrow(undefined);
        setEditing(undefined);
        setOpenTrash(false);
        setChip(null);
        setNotice("");
        setTool(current => ["ink", "read", "board", "page-pen", "cutout"].includes(current) || !hadSelection ? "select" : current);
      }
      else if ((event.key === "Delete" || event.key === "Backspace") && selectedArrow) { event.preventDefault(); removeMark(selectedArrow); }
      else if ((event.key === "Delete" || event.key === "Backspace") && selected && stickers.some(item => item.id === selected)) {
        event.preventDefault();
        removeMark(selected);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [stepHistory, chooseInk, createAtCenter, createSheet, editing, editor, openTrash, removeMark, scroller, selected, selectedArrow, stickers, usedTool, view]);

  // A check row that leaves passes focus to the next row, else back to the pencil case.
  const focusAfter = useCallback((from: Element) => {
    const row = from.closest("li, [data-glass-orphan]");
    for (const next of [row?.nextElementSibling, row?.previousElementSibling]) {
      const button = next?.querySelector<HTMLButtonElement>("button:not(:disabled)");
      if (button) { button.focus(); return; }
    }
    focusTray();
  }, []);
  const keepPlacement = useCallback((id: string, button: HTMLElement) => {
    const anchor = anchorFrom(journalMagnets.current.find(mark => mark.id === id)?.fields.anchor);
    if (!anchor) return;
    const acceptedFor = textHash(layout.checks[id]?.candidate?.quote ?? "");
    void send({ action: "set", magnet: id, fields: { anchor: { ...anchor, acceptedFor } } }).then(value => {
      if (!value) return;
      if (document.activeElement === button) focusAfter(button);
      return load();
    });
  }, [focusAfter, layout.checks, load, send]);
  // Accepting writes the new landmark stack; the old one stays in the journal. The row leaves only once the host took it.
  const placeHere = useCallback((id: string, line: number | null, button: HTMLElement) => {
    const block = line === null ? undefined : blocks.current.find(item => item.line === line);
    if (!block) { setNotice("That paragraph is no longer available."); return; }
    // Sticky notes, stickers and voice memos are stored on one block anchor, as when they were made.
    const held = latest.current;
    const blockOnly = [...held.magnets, ...held.stickers, ...held.voices].some(item => item.id === id);
    const anchor = blockOnly ? anchorOf(block) : captureAnchor(block, blocks.current);
    void send({ action: "set", magnet: id, fields: { anchor } }).then(value => {
      if (!value) return;
      if (document.activeElement === button) focusAfter(button);
      setMagnets(current => current.map(item => item.id === id ? { ...item, anchor } : item));
      return load();
    });
  }, [focusAfter, load, send]);

  // Glass dialogs keep their markup; focus moves in, the two modals hold Tab, and focus comes back on close.
  const xrayBox = useRef<HTMLDivElement>(null), mergeBox = useRef<HTMLDivElement>(null), trashBox = useRef<HTMLDivElement>(null);
  useDialogFocus(xrayBox, !!xray, () => setXray(undefined), { modal: true, fallback: heldButton });
  useDialogFocus(mergeBox, !!mergeOpen, () => { setMergeOpen(undefined); setMergeStale(undefined); },
    { modal: true, fallback: heldButton });
  useDialogFocus(trashBox, openTrash, () => setOpenTrash(false), { fallback: () => document.querySelector<HTMLElement>("[data-glass-trash]") });
  useEffect(() => {
    if (!openTrash) return;
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Element && !trashBox.current?.contains(event.target) && !event.target.closest("[data-glass-trash]")) setOpenTrash(false);
    };
    window.addEventListener("pointerdown", outside, true);
    return () => window.removeEventListener("pointerdown", outside, true);
  }, [openTrash]);
  const scrubBox = useRef<HTMLDivElement>(null), boardBox = useRef<HTMLElement>(null);
  useDialogFocus(scrubBox, !!scrub, returnToNow,
    { fallback: () => document.querySelector<HTMLElement>("[data-glass-page]") });
  useDialogFocus(boardBox, boardPicker, () => setBoardPicker(false), { modal: true,
    fallback: () => document.querySelector<HTMLElement>("[data-glass-board]") ?? document.querySelector<HTMLElement>('[data-glass-more="picture"]') });

  // The orphan tray sits on the document pane's start edge, clear of the rails beside it.
  useLayoutEffect(() => {
    const style = document.documentElement.style;
    const publish = () => {
      const box = scroller.getBoundingClientRect();
      const [start, end] = getComputedStyle(document.body).direction === "rtl" ? [window.innerWidth - box.right, window.innerWidth - box.left] : [box.left, box.right];
      style.setProperty("--glass-pane-start", `${Math.max(0, Math.round(start))}px`);
      style.setProperty("--glass-pane-end", `${Math.max(0, Math.round(end))}px`);
      style.setProperty("--glass-pane-middle", `${Math.round((box.left + box.right) / 2)}px`);
      style.setProperty("--glass-pane-width", `${Math.round(box.width)}px`);
      style.setProperty("--glass-pane-height", `${Math.max(0, Math.round(box.height))}px`);
      document.documentElement.toggleAttribute("data-glass-short-pane", box.height < 300);
      document.documentElement.toggleAttribute("data-glass-narrow-pane", box.width < 820);
    };
    publish();
    const sizes = new ResizeObserver(publish);
    sizes.observe(scroller);
    const shell = scroller.closest(".app-shell");
    const layoutClasses = shell ? new MutationObserver(publish) : null;
    if (shell && layoutClasses) layoutClasses.observe(shell, { attributes: true, attributeFilter: ["class"] });
    window.addEventListener("resize", publish);
    return () => {
      sizes.disconnect(); layoutClasses?.disconnect(); window.removeEventListener("resize", publish);
      style.removeProperty("--glass-pane-start"); style.removeProperty("--glass-pane-end"); style.removeProperty("--glass-pane-height");
      style.removeProperty("--glass-pane-middle"); style.removeProperty("--glass-pane-width");
      document.documentElement.removeAttribute("data-glass-short-pane"); document.documentElement.removeAttribute("data-glass-narrow-pane");
    };
  }, [scroller]);

  const checkRows = Object.entries(layout.checks).filter(([id, check]) => !!check.candidate && !kept.has(id) && layout.places[id]?.status !== "orphan")
    .sort(([a], [b]) => Number(layout.places[b]?.status === "resolved") - Number(layout.places[a]?.status === "resolved"));
  const orphans = [...magnets, ...images, ...stickers, ...cards, ...voices, ...clips, ...extraPages, ...cutouts, ...compares, ...timelines]
    .filter(mark => layout.places[mark.id]?.status === "orphan");
  // Only what the viewport can show is mounted; everything else stays one keyboard step away.
  const glassMounts = useMemo(() => {
    const items = [];
    for (const mark of [...magnets, ...images, ...stickers, ...cards, ...timelines]) {
      const place = layout.places[mark.id];
      if (place?.status === "resolved") items.push({ id: mark.id, y: place.y, height: Math.max(24, place.height) });
    }
    // Real notes run tens, not hundreds: mounting all of them keeps small scenes simple, and the
    // window only earns its keep past a hundred and fifty marks.
    if (items.length <= 150) return { mounted: new Set(items.map(item => item.id)), total: items.length, inView: items.length, culled: 0, forced: [] };
    const force = [selected, editing, focusedMagnet].filter((id): id is string => !!id);
    return glassWindow(items, { top: viewport.top, height: viewport.height }, { force });
  }, [magnets, images, stickers, cards, timelines, layout.places, selected, editing, focusedMagnet, viewport.top, viewport.height]);
  const offscreen = useMemo(() => [...magnets, ...images, ...stickers, ...cards, ...timelines]
    .filter(mark => layout.places[mark.id]?.status === "resolved" && !glassMounts.mounted.has(mark.id)), [magnets, images, stickers, cards, timelines, layout.places, glassMounts]);
  const plainMarkName = (mark: StickyNote | GlassImage | StickerMark | GlassCard | TimelineMark) =>
    "text" in mark ? (mark.text.trim() ? snippet(mark.text.trim()) : t("Sticky note"))
      : "name" in mark ? mark.name : "title" in mark ? mark.title || t("Card") : t(stickerName(mark));
  const visible = magnets.filter(stickie => layout.places[stickie.id]?.status === "resolved" && glassMounts.mounted.has(stickie.id));
  const shown = images.filter(image => layout.places[image.id]?.status === "resolved" && glassMounts.mounted.has(image.id));
  const shownCards = cards.filter(card => layout.places[card.id]?.status === "resolved" && glassMounts.mounted.has(card.id));
  const promptGroups = useMemo(() => {
    if (!note || !layers.cards.visible) return groups;
    const byLine = new Map<number, GlassCard[]>();
    for (const card of cards) {
      const line = layout.promptLines[card.id];
      if (line === undefined) continue;
      const prompts = byLine.get(line);
      if (prompts) prompts.push(card);
      else byLine.set(line, [card]);
    }
    if (!byLine.size) return groups;
    const result = new Map(groups.map(group => [group.line, group]));
    for (const [line, prompts] of byLine) {
      const group = result.get(line);
      result.set(line, { line, tabs: group?.tabs, marks: group?.marks ?? [], tucks: <>
        {group?.tucks}
        {prompts.map(card => <GlassPrompt key={`${scrub ? "past" : "live"}:${study.exam}:${card.id}`} card={card}
          due={promptDue?.[card.id]} preview={!!scrub || study.exam} locked={layers.cards.locked}
          onGrade={gradePrompt} onDelete={removeMark} />)}
      </> });
    }
    return [...result.values()].sort((a, b) => a.line - b.line);
  }, [cards, gradePrompt, groups, layers, layout.promptLines, note, promptDue, removeMark, scrub, study.exam]);
  const under = shown.filter(image => image.wrap === "behind");
  const above = shown.filter(image => image.wrap !== "behind");
  const visibleStickers = stickers.filter(mark => layout.places[mark.id]?.status === "resolved");
  const orphanArrows = arrows.filter(arrow => layout.orphanArrows.includes(arrow.id));
  const statusLabel = t(!note ? "Save this note first" : saved === "saving" ? "Saving" : saved === "error" ? "Not saved" : saved === "saved" ? "Saved" : "Glass");

  useEffect(() => {
    if (!under.length) return;
    root.classList.add("glass-above");
    return () => root.classList.remove("glass-above");
  }, [under.length, root]);

  const frame = (image: GlassImage) => {
    const place = layout.places[image.id];
    if (place?.status !== "resolved") return null;
    const line = layout.index ? matchIndexed(layout.index, image.anchor) : null;
    const column = image.wrap === "behind" || image.wrap === "front" ? 0 : layout.blocks?.find(block => block.line === line)?.element?.clientWidth ?? 0;
    const maxWidth = column ? Math.max(imageDefaults.minW, Math.round(column * 0.6)) : undefined;
    return <GlassImageFrame key={image.id} image={image} place={place} selected={selected === image.id} note={note} vault={vault} scroller={scroller}
      paintHost={underHost} maxWidth={maxWidth} onSelect={() => { setSelected(image.id); setSelectedArrow(undefined); setEditing(undefined); }}
      onPatch={(patch, persist) => patchImage(image.id, patch, persist)}
      onDrop={drop => imageDrop(image, drop)}
      onSnap={(dx, dy, alt) => imageSnap(image, dx, dy, alt)}
      onSnapEnd={() => { snapCache.current = undefined; paintGuides([], 0); }}
      onSettle={settle}
      onLiveSize={(width, height) => liveImageSize(image.id, width, height)}
      onMerge={() => void openMerge(image.id)}
      {...(image.source ? { onJump: () => jumpToSource(image.source!) } : {})}
      visual={{
        sheets: image.sheets, activeSheet: image.activeSheet,
        traces: traces.filter(trace => trace.image === image.id), labels: sheetLabels.filter(label => label.image === image.id),
        measures: measures.filter(measure => measure.image === image.id), scale: image.scale,
        sheetsOpen: !!sheetsOpen[image.id], tracing: tool === "trace", traceTool, traceColor, traceSize, labelMode, labelText: (labelText.length <= labelDefaults.textLimit && labelText.trim()) || t("Label"),
        measuring: tool === "measure" ? measuringMode : null,
        onActiveSheet: id => patchImage(image.id, { activeSheet: id }, true),
        onTrace: fields => addTrace(fields), onLabel: fields => addSheetLabel(fields),
        onMeasure: (type, points) => addMeasure(image.id, type, points),
        onCalibration: line => setCalibration({ image: image.id, line, frame: [place.width, place.height] }),
        onDraw: () => { setTool("trace"); setMeasureMode(undefined); setSelected(image.id); },
        onRemoveSheet: sheetId => {
          for (const mark of [...traces, ...sheetLabels]) if (mark.image === image.id && mark.sheet === sheetId) removeMark(mark.id);
        },
        onToggleSheets: () => setSheetsOpen(previous => ({ ...previous, [image.id]: !previous[image.id] })),
        onSheetsOpen: open => setSheetsOpen(previous => ({ ...previous, [image.id]: open })),
      }}
      onDelete={() => removeMark(image.id)} />;
  };

  const cardPoint = useCallback(() => {
    const surface = scroller.getBoundingClientRect();
    const view = editor()?.view();
    const line = view ? view.state.doc.lineAt(view.state.selection.main.head).number : -1;
    const block = blocks.current.find(item => item.line === line && item.element)
      ?? nearestAt({ x: surface.left + 160, y: surface.top + 140 });
    const rect = block?.element?.getBoundingClientRect();
    return rect ? { x: rect.left + Math.min(rect.width / 2, 120), y: rect.top + 4 } : { x: surface.left + 160, y: surface.top + 140 };
  }, [editor, scroller]);

  // A new card's corner lands on the page point it was made at, offset from the paragraph under it.
  const cardSpotAt = useCallback((point: { x: number; y: number }, near?: GlassBlock) => {
    setTool(current => current === "card" ? "select" : current);
    setNotice("");
    const picked = near?.element ? near : nearestAt(point);
    // Offsets are kept from the element the layout pass will measure: the line its anchor resolves to,
    // last block on that line (a table's anchor can resolve to a row, not the cell that was clicked).
    const line = picked ? matchIndexed(index.current, anchorOf(picked)) ?? picked.line : undefined;
    const block = picked && (blocks.current.findLast(item => item.line === line && item.element) ?? picked);
    const at = block?.element?.getBoundingClientRect();
    if (!block || !at) { setNotice("Click on a paragraph to place the card."); return; }
    // A new card opens unfolded: clear the page element selection, as opening a card does, so its pill never covers it.
    window.dispatchEvent(new CustomEvent("omarkie:element-dismiss"));
    // Near the far edge the card starts narrower, so its corner still lands on the click.
    const frame = layer.current?.getBoundingClientRect();
    const room = frame ? Math.floor(rtlNow() ? point.x - frame.left : frame.right - point.x) - 4 : cardDefaults.w;
    setCardSpot({ block, x: Math.round(rtlNow() ? at.right - point.x : point.x - at.left), y: Math.round(point.y - at.top),
      w: Math.max(cardMinWidth, Math.min(cardDefaults.w, room)) });
  }, [rtlNow]);

  // Card: selected text puts it beside the selection; the keyboard puts it beside the paragraph being read;
  // a click arms the page so the next click (or a drag from the button) says where it goes.
  const startCard = useCallback((keyboard: boolean) => {
    const refused = cardRefusal(); if (refused) { setNotice(refused); return; }
    const selection = window.getSelection();
    const range = selection && !selection.isCollapsed && selection.rangeCount && root.contains(selection.anchorNode) ? selection.getRangeAt(0) : undefined;
    const picked = range?.getBoundingClientRect();
    if (range && picked && picked.width + picked.height > 0) {
      const element = (range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement)?.closest<HTMLElement>("[data-cid]");
      cardSpotAt({ x: picked.right + cardGap, y: picked.top }, blocks.current.find(block => block.element === element));
      return;
    }
    if (keyboard) {
      const view = editor()?.view();
      const line = view ? view.state.doc.lineAt(view.state.selection.main.head).number : -1;
      const block = (lastPassage.current ? blocks.current.find(item => item.element === lastPassage.current) : undefined)
        ?? blocks.current.find(item => item.line === line && item.element) ?? nearestAt(cardPoint());
      const rect = block?.element?.getBoundingClientRect();
      if (!block || !rect) return;
      // Several cards made beside one passage line up below each other (and below an open card) instead of stacking on one spot.
      const x = rtlNow() ? rect.left - cardGap : rect.right + cardGap;
      const pills = [...(layer.current?.querySelectorAll<HTMLElement>(".glass-card [data-card-pill], .glass-card [data-card-panel]") ?? [])].map(pill => pill.getBoundingClientRect());
      let y = rect.top;
      for (let hit = pills.find(pill => x >= pill.left - 4 && x <= pill.right + 4 && y >= pill.top - 4 && y < pill.bottom + 4); hit;
        hit = pills.find(pill => x >= pill.left - 4 && x <= pill.right + 4 && y >= pill.top - 4 && y < pill.bottom + 4)) y = hit.bottom + 6;
      cardSpotAt({ x, y }, block);
      return;
    }
    setOpenTrash(false);
    setTool(current => current === "card" ? "select" : "card");
    setNotice(latest.current.tool === "card" ? "" : "Click on the page where the card goes. Esc cancels.");
  }, [cardPoint, cardRefusal, cardSpotAt, editor, root, rtlNow]);

  // One resolver decides the engine; with none the voice items stay drawn, disabled, with the setup hint.
  useEffect(() => {
    let live = true;
    void voiceInfo().then(info => {
      if (live) setVoice({ configured: info.configured, valid: info.valid, key: info.key, language: info.language, notes: info.notes });
    });
    return () => { live = false; };
  }, []);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      const current = runRef.current;
      clearVoiceTimers();
      recorder.current?.cancel();
      recorder.current = undefined;
      lecture.current?.recorder.cancel();
      lecture.current = undefined;
      if (current) cancelTranscribe(current.id);
      runRef.current = undefined;
    };
  }, []);

  const startVoiceShortcut = useEffectEvent(() => beginVoice("dictation", cardPoint()));
  const stopVoiceShortcut = useEffectEvent(finishVoice);
  const cancelVoiceShortcut = useEffectEvent(cancelVoice);

  // Hold the configured key to talk; a quick tap keeps recording until the next tap.
  useEffect(() => {
    if (view || !voice.configured) return;
    let downAt = 0, holding = false;
    const down = (event: KeyboardEvent) => {
      if (!voiceKeyMatches(event, voice.key) || event.repeat || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      if (runRef.current) { void stopVoiceShortcut(); return; }
      downAt = Date.now();
      holding = true;
      void startVoiceShortcut();
    };
    const up = (event: KeyboardEvent) => {
      if (!voiceKeyMatches(event, voice.key) || !holding) return;
      event.preventDefault();
      holding = false;
      if (Date.now() - downAt >= 250) void stopVoiceShortcut();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !runRef.current) return;
      event.preventDefault();
      event.stopPropagation();
      cancelVoiceShortcut();
    };
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up, true);
    window.addEventListener("keydown", escape, true);
    return () => {
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keyup", up, true);
      window.removeEventListener("keydown", escape, true);
    };
  }, [voice.configured, voice.key, voice.language, view]);

  const createBoard = useCallback(async () => {
    if (!latest.current.note) { setNotice("Save this note first"); return; }
    if (lockedLayer("board")) { setNotice("Media layer is locked."); return; }
    const point = cardPoint();
    const block = nearestAt(point);
    const id = `b${crypto.randomUUID().replaceAll("-", "").slice(0, 10)}`;
    const request: Record<string, unknown> = { action: "board", mode: "add", magnet: id, name: "Board" };
    if (block) {
      const offset = offsetOf(block, point);
      request.anchor = anchorOf(block);
      request.x = offset.x + 12;
      request.y = offset.y + 12;
      request.w = 280;
      request.h = 190;
    }
    const value = await send(request);
    if (!value) return;
    const asset = (value as { asset?: unknown }).asset;
    const board = { id, name: "Board", asset: typeof asset === "string" ? asset : "" };
    setBoards(current => [...current, board]);
    setBoardPicker(false);
    setBoardOpen({ id, name: board.name });
  }, [cardPoint, send]);

  // Clicking empty document area in select mode clears mark selection without spawning anything.
  useEffect(() => {
    const clearSelection = (event: PointerEvent) => {
      if (event.button !== 0 || !atRest(latest.current.tool)) return;
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;
      // The path is fixed at dispatch: a mark's own handler may re-render first and detach the target (an image's placeholder swapping for its loaded picture).
      const marks = "[data-magnet], .glass-note, .glass-sticker, .glass-image, .glass-clip, .glass-extra-page, .glass-cutout, .glass-label, .glass-card, .glass-timeline, .glass-voice, .glass-arrow, .glass-arrow-handle, .glass-arrow-jump, .glass-tile, .glass-bubble, .bubble-chip, [role='dialog']";
      if (event.composedPath().some(node => node instanceof Element && node.matches(marks))) return;
      setSelected(undefined);
      setSelectedArrow(undefined);
      setEditing(undefined);
      setLabelEditing(undefined);
    };
    scroller.addEventListener("pointerdown", clearSelection);
    return () => scroller.removeEventListener("pointerdown", clearSelection);
  }, [scroller]);

  // The bottom panels sit above the pencil case. The case wraps to a second row on narrow windows,
  // so its size and any active bottom popover size are published for CSS instead of guessing heights.
  const trayObserver = useRef<ResizeObserver | null>(null);
  const popoverObserver = useRef<ResizeObserver | null>(null);
  const popoverElement = useRef<HTMLDivElement | null>(null);
  const publishBottomLayout = useCallback(() => {
    const style = document.documentElement.style;
    const trayEl = trayElement.current;
    const popEl = popoverElement.current;
    const held = trayEl?.querySelector("[data-in-hand], [data-row-owner]");
    if (popEl && held) {
      const row = popEl.getBoundingClientRect(), button = held.getBoundingClientRect();
      popEl.style.setProperty("--glass-row-caret", `${Math.round(Math.max(16, Math.min(row.width - 16, button.left + button.width / 2 - row.left)))}px`);
    } else popEl?.style.removeProperty("--glass-row-caret");
    let trayW = 0;
    if (trayEl) {
      const box = trayEl.getBoundingClientRect();
      trayW = Math.round(box.width);
      style.setProperty("--glass-tray-height", `${Math.round(box.height)}px`);
      style.setProperty("--glass-tray-width", `${trayW}px`);
      // The character count and the corner buttons share the bottom edge: where the case would reach them it rides above.
      let bottom = 14;
      for (const element of document.querySelectorAll(".statusbar, .quick-actions .quick-group")) {
        const side = element.getBoundingClientRect();
        if (side.width && side.left < box.right + 4 && side.right > box.left - 4) bottom = Math.max(bottom, Math.ceil(window.innerHeight - side.top) + 4);
      }
      style.setProperty("--glass-tray-bottom", `${bottom}px`);
    } else {
      style.removeProperty("--glass-tray-bottom");
      style.removeProperty("--glass-tray-height");
      style.removeProperty("--glass-tray-width");
    }
    if (popEl) {
      const box = popEl.getBoundingClientRect();
      const popH = Math.round(box.height);
      const popW = Math.round(box.width);
      style.setProperty("--glass-popover-height", `${popH}px`);
      style.setProperty("--glass-check-lift", popEl.classList.contains("glass-tool-row") ? `${popH + 6}px` : "0px");
      const clearsSide = trayW > 0 && (trayW - popW) / 2 >= 116;
      style.setProperty("--glass-selection-bottom-offset", clearsSide ? "6px" : `${popH + 12}px`);
    } else {
      style.setProperty("--glass-popover-height", "0px");
      style.setProperty("--glass-check-lift", "0px");
      style.setProperty("--glass-selection-bottom-offset", "6px");
    }
  }, []);
  const measureTray = useCallback((element: HTMLDivElement | null) => {
    trayElement.current = element;
    trayObserver.current?.disconnect();
    trayObserver.current = null;
    if (element) {
      toolbarStop(element);
      trayObserver.current = new ResizeObserver(publishBottomLayout);
      trayObserver.current.observe(element);
    }
    publishBottomLayout();
  }, [publishBottomLayout]);
  const measurePopover = useCallback((element: HTMLDivElement | null) => {
    popoverElement.current = element;
    popoverObserver.current?.disconnect();
    popoverObserver.current = null;
    if (element) {
      popoverObserver.current = new ResizeObserver(publishBottomLayout);
      popoverObserver.current.observe(element);
    }
    publishBottomLayout();
  }, [publishBottomLayout]);
  // The case can move onto them, or they onto it, without the case itself changing size.
  useLayoutEffect(() => {
    const seen = new ResizeObserver(publishBottomLayout);
    for (const element of [scroller, ...document.querySelectorAll(".statusbar, .quick-actions")]) seen.observe(element);
    window.addEventListener("resize", publishBottomLayout);
    return () => { seen.disconnect(); window.removeEventListener("resize", publishBottomLayout); };
  }, [scroller, publishBottomLayout]);
  const measureTrash = useCallback((element: HTMLDivElement | null) => {
    trashBox.current = element;
    measurePopover(element);
  }, [measurePopover]);
  useEffect(() => () => {
    trayObserver.current?.disconnect();
    trayObserver.current = null;
    popoverObserver.current?.disconnect();
    popoverObserver.current = null;
    document.documentElement.style.removeProperty("--glass-tray-height");
    document.documentElement.style.removeProperty("--glass-tray-width");
    document.documentElement.style.removeProperty("--glass-tray-bottom");
    document.documentElement.style.removeProperty("--glass-popover-height");
    document.documentElement.style.removeProperty("--glass-check-lift");
    document.documentElement.style.removeProperty("--glass-selection-bottom-offset");
  }, []);
  useLayoutEffect(publishBottomLayout, [tools, selectedArrow, publishBottomLayout]);
  useLayoutEffect(() => { if (trayElement.current) toolbarStop(trayElement.current); },
    [canUndo, canRedo]);

  // Dragging the Card button onto the page drops the new card's corner where the pointer is let go.
  const dragCardTool = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0 || event.pointerType === "touch") return;
    const from = { x: event.clientX, y: event.clientY };
    const up = (release: PointerEvent) => {
      window.removeEventListener("pointerup", up, true);
      if (Math.hypot(release.clientX - from.x, release.clientY - from.y) < 8) return;
      const target = document.elementFromPoint(release.clientX, release.clientY);
      if (!target || !scroller.contains(target) || target.closest("[data-glass-tray], [role='dialog']")) return;
      cardSpotAt({ x: release.clientX, y: release.clientY });
    };
    window.addEventListener("pointerup", up, true);
  };
  // A second press on the tool in hand puts it down.
  const pickTool = (pressed: typeof tool, toggle = true) => {
    const next = toggle && pressed === tool ? "select" : pressed;
    setTool(next); setOpenTrash(false); setNotice(""); if (next !== "ink") setChip(null);
  };
  const pickVoice = (next: "voice" | "memo" | "lecture", kind: LectureSource = "audio") => {
    if (!voice.configured) { setNotice(voiceSetupHint(voice)); return; }
    setLectureKind(kind);
    pickTool(next, next !== "lecture" || kind === lectureKind);
  };
  const voiceTitle = (title: string) => voice.configured ? title : `${title}. ${voiceSetupHint(voice)}`;
  const transcriptTarget = timelines.find(item => item.id === selected) ?? (timelines.length === 1 ? timelines[0] : undefined);
  const mediaItem = (id: string, label: string, title: string, icon: ToolItem["icon"]): ToolItem => ({ id, label, title, icon, hook: { "data-glass-tool": id } });
  const recording = (kind: LectureSource) => ({ picked: tool === "lecture" && lectureKind === kind, disabled: !voice.configured });
  const mediaItems: ToolItem[] = [
    { ...mediaItem("lecture", t("Record lecture"), voiceTitle(t("Lecture: transcribe a long session, save it as a new note")), <FileAudio size={14} aria-hidden="true" />),
      ...recording("audio"), run: () => pickVoice("lecture") },
    { ...mediaItem("lecture-camera", t("Record lecture with camera"), voiceTitle(t("Lecture with camera: microphone and camera, saved as a video beside a new note")), <Video size={14} aria-hidden="true" />),
      ...recording("camera"), run: () => pickVoice("lecture", "camera") },
    { ...mediaItem("lecture-screen", t("Record lecture with screen"), voiceTitle(t("Lecture with screen: microphone and a screen or window you pick, saved as a video beside a new note")), <MonitorUp size={14} aria-hidden="true" />),
      ...recording("screen"), run: () => pickVoice("lecture", "screen") },
    { ...mediaItem("memo", t("Voice memo"), voiceTitle(t("Voice memo: audio plus transcript on the Media layer")), <AudioLines size={14} aria-hidden="true" />),
      picked: tool === "memo", disabled: !voice.configured, run: () => pickVoice("memo") },
    { ...mediaItem("voice", t("Voice to sticky"), voiceTitle(t("Voice: hold {{key}}, or click a paragraph", { key: voice.key })), <Mic size={14} aria-hidden="true" />),
      picked: tool === "voice", disabled: !voice.configured, run: () => pickVoice("voice") },
    { ...mediaItem("timeline", t("Timeline"), t("Timeline: pin audio or video, link the transcript"), <ListVideo size={14} aria-hidden="true" />),
      divider: true, run: () => void createTimeline() },
    { ...mediaItem("attach", t("Attach audio or video"), t("Attach a recording from this computer as a Timeline; the note text stays as it is"), <FileVideo size={14} aria-hidden="true" />),
      run: () => void attachTimeline() },
    { ...mediaItem("transcript", t("Get transcript"), transcriptTarget ? voiceTitle(t("Get transcript: turn the selected Timeline's speech into timed text")) : t("Get transcript: select a Timeline first"), <Captions size={14} aria-hidden="true" />),
      disabled: !voice.configured || !transcriptTarget, run: () => { if (transcriptTarget) startTranscribe(transcriptTarget); else setNotice("Select a Timeline first."); } },
  ];
  // Pressing a button again puts its tool down; choosing a tool from a list always takes it.
  const handItem = (id: "sticky" | "clip" | "extra-page" | "cutout" | "label" | "trace" | "measure", label: string, word: string, title: string, icon: ToolItem["icon"], keys?: string): ToolItem =>
    ({ id, label, word, title, icon, keys, hook: { "data-glass-tool": id }, picked: tool === id });
  const doItem = (id: string, label: string, word: string, title: string, icon: ToolItem["icon"], keys?: string): ToolItem =>
    ({ id, label, word, title, icon, keys, hook: { [`data-glass-${id}`]: true } });
  const startTrace = (again: boolean) => {
    pickTool("trace", again);
    if (tool === "trace") return;
    setMeasureMode(undefined);
    setTraceColor(inkDefaults(traceTool).color);
    setTraceSize(inkDefaults(traceTool).size);
    const target = latest.current.images.find(item => item.id === selected) ?? latest.current.images[0];
    if (!target) { setNotice("Add an image to the glass first to draw on a tracing sheet."); return; }
    setSelected(target.id);
    setSelectedArrow(undefined);
    if (target.sheets.length === 0) {
      const id = `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      patchImage(target.id, { sheets: [{ id, name: "Muscles", opacity: 100, visible: true, locked: false }], activeSheet: id }, true);
    }
  };
  const familyItems: Record<Family, ToolItem[]> = {
    sticky: [
      { ...handItem("sticky", t("Sticky note"), t("Sticky"), t("Sticky note"), <StickyIcon size={15} />, "N"), run: again => pickTool("sticky", again) },
      { ...handItem("clip", t("Paper clip"), t("Clip", { context: "tool" }), t("Paper clip: a mini-page pinned to a paragraph"), <Paperclip size={15} />, shortcutLabel("Mod-Shift-K")), run: again => pickTool("clip", again) },
      { ...handItem("extra-page", t("Extra page"), t("Extra", { context: "tool" }), t("Extra page: a blank sheet beside a paragraph"), <FileText size={15} />), run: again => pickTool("extra-page", again) },
      { ...handItem("cutout", t("Scissors"), t("Cut"), t("Scissors: cut a rectangle or lasso from the page"), <Scissors size={15} />), run: again => pickTool("cutout", again) },
    ],
    picture: [
      { ...doItem("image", t("Image"), t("Image"), t("Image: drop, paste or choose a file"), <ImageIcon size={15} />), hook: { "data-glass-tool": "image" }, run: () => { usedTool("image"); picker.current?.click(); } },
      { ...doItem("sketch", t("Sketch"), t("Sketch"), t("Sketch: Excalidraw drawings kept with this note"), <LayoutGrid size={15} />),
        hook: { "data-glass-board": true }, count: boards.length, run: () => { usedTool("sketch"); if (boards.length) setBoardPicker(true); else void createBoard(); } },
      { ...handItem("label", t("Label"), t("Label"), t("Label: pin a name on a picture"), <Tag size={15} />), run: again => pickTool("label", again) },
      { ...handItem("trace", t("Tracing sheet"), t("Trace"), t("Tracing sheets: draw over a picture"), <SheetsIcon size={15} />), run: startTrace },
      { ...handItem("measure", t("Ruler and angle"), t("Ruler", { context: "tool" }), t("Measure: set scale, then line or angle"), <Ruler size={15} />),
        run: again => { setMeasureMode(undefined); pickTool("measure", again); } },
      { ...doItem("compare", t("Compare images"), t("Compare"), t("Compare two images"), <Columns2 size={15} />), dialog: true, run: () => { usedTool("compare"); setCompareOpen(true); } },
    ],
    ask: [
      { ...doItem("ask", t("Ask AI"), t("Ask"), aiReady ? t("Ask AI: summarize the selection, or the whole note") : `${t("Ask AI")}: ${aiSetup}`, <MessageSquarePlus size={15} />),
        hook: { "data-glass-ask": true, "data-glass-ask-setup": !aiReady || undefined }, busy: summarizing, note: aiReady ? undefined : aiSetup, keepsSelection: true, run: () => { usedTool("ask"); askAi(); } },
      { ...doItem("ask-here", t("Ask here"), t("Ask here"), t("Ask here"), <MessageCircle size={15} />, "Alt+?"), run: () => { usedTool("ask-here"); askHere(pointer.current); } },
      { ...doItem("study-up", t("Study it up"), t("Study"), t("Study it up: questions, highlights, takeaways and gaps from this note, as drafts (works offline)"), <BookOpenCheck size={15} />), run: () => { usedTool("study-up"); void studyUp(); } },
      { ...doItem("study-find", t("Find videos and pictures online"), t("Find"),
        t("Find videos and pictures online for this note. Shows the search words first; nothing leaves this computer until you say yes."), <Globe size={15} />), dialog: true, run: () => { usedTool("study-find"); void askFind(); } },
    ],
  };
  const onInPage = [grid.on && t("Grid"), tilesOn && t("Glass tiles"), study.labelsHidden && t("Hide labels")].filter((name): name is string => !!name);
  const pageItems: (ToolItem | false)[] = [
    { id: "grid", label: t("Grid"), title: t("Magnets line up with the grid, each other and the text column. Hold Alt to move free."), icon: <Grid3x3 size={15} />, hook: { "data-glass-grid": true },
      sizes: [{ id: "off", name: t("Off"), label: t("Grid off"), on: !grid.on },
        ...snapDefaults.sizes.map(size => ({ id: String(size), name: String(size), label: t("Grid {{size}}", { size }), on: grid.on && grid.size === size }))],
      pickSize: id => setGrid(current => ({ on: id !== "off", size: snapDefaults.sizes.find(size => String(size) === id) ?? current.size })) },
    { id: "tiles", label: t("Glass tiles"), title: t("Glass tiles: a clear square of ice over every block"), icon: <Gem size={15} />, hook: { "data-glass-tiles": true }, on: tilesOn,
      run: () => { const next = !tilesOn; setTilesOn(next); writeGlassTiles(next); setSelectedTile(undefined); if (!next && tool === "tile") setTool("select"); } },
    { id: "labels", label: t("Hide labels"), title: t("Hide labels: quiz yourself on the pinned names"), icon: <EyeOff size={15} />, hook: { "data-labels-hide": true }, on: study.labelsHidden,
      run: () => setStudyMode({ labelsHidden: !study.labelsHidden }) },
    tilesOn && { id: "tile", label: t("Move tiles"), title: t("Move tiles: drag, size, turn and fuse the ice"), icon: <Move size={15} />, hook: { "data-glass-tool": "tile" }, picked: tool === "tile", divider: true,
      run: () => { setSelectedTile(undefined); pickTool("tile"); } },
    floatingCount > 0 && { id: "gather", label: t("Gather floating blocks"), title: t("Gather: every floating block flies home (one undo)"), icon: <Magnet size={15} />, hook: { "data-glass-gather": true },
      count: floatingCount, divider: !tilesOn, run: gather },
    { id: "scrub", label: t("Time scrub"), title: t("Time scrub: replay how the glass grew"), icon: <History size={15} />, hook: { "data-glass-scrub-open": true }, divider: !tilesOn && floatingCount === 0, run: () => void openScrub() },
  ];
  // The arrow just drawn or picked, else the next one the Arrow tool will draw.
  const arrowRow = tool === "arrow" || (atRest(tool) && !!selectedArrow && arrows.some(item => item.id === selectedArrow));
  const pickInkMode = (mode: "read" | "board") => {
    if (mode === "read" && ocrSetup) { setNotice(ocrSetup); return; }
    setOpenTrash(false); setNotice(""); setChip(null);
    setTool({ change: state => pickMode(state, mode) });
  };
  const changeInk = (edit: (state: InkTools) => InkTools) => {
    setTool({ change: edit });
    if (edit(tools).smart === "off") setChip(null);
  };
  const picked = pickedButton(tool, tools.draw);
  const highlighterShade = tools.highlighter.way === "words" ? highlightHex(tools.highlighter.words) : tools.highlighter.color;
  const tray = <div className="glass-tray" ref={measureTray} role="toolbar" aria-label={t("Pencil case")} aria-orientation="horizontal" data-glass-tray onPointerEnter={() => setStickersTucked(false)}
    onKeyDown={toolbarKey} onFocusCapture={event => { if (event.target instanceof HTMLButtonElement && event.currentTarget.contains(event.target)) toolbarStop(event.currentTarget, event.target); }}>
    <button type="button" data-glass-tool="select" aria-pressed={tool === "select"} aria-label={t("Select")} title={t("Select, move, resize")} onClick={() => pickTool("select")}><MousePointer2 size={15} /><span className="glass-tray-label" aria-hidden="true">{t("Select")}</span></button>
    <GlassFamilyButton id="sticky" name={t("Sticky")} items={familyItems.sticky} shown={shownTool("sticky", tool, lastUsed)} picked={picked === "sticky"} />
    <GlassFamilyButton id="picture" name={t("Picture")} items={familyItems.picture} shown={shownTool("picture", tool, lastUsed)} picked={picked === "picture"} />
    <GlassMediaButton items={mediaItems} hint={voiceSetupHint(voice)} picked={picked === "media"} />
    <input ref={picker} type="file" accept="image/*,.heic,.heif,.tif,.tiff" multiple hidden data-glass-file
      onChange={event => {
        const files = [...(event.target.files ?? [])];
        event.target.value = "";
        const surface = layer.current?.getBoundingClientRect();
        if (files.length) addImages(files, { x: (surface?.left ?? 0) + 120, y: (surface?.top ?? 0) + 160 });
      }} />
    <span className="glass-tray-rule" aria-hidden="true" />
    <button type="button" data-glass-tool="ink" data-in-hand={picked === "pen" || undefined} aria-pressed={isOn(tools, "pen")} aria-label={t("Pen")} title={`${t("Pen")} (P)`} onClick={() => chooseInk("pen")}><PenLine size={15} /><span className="glass-tray-label" aria-hidden="true">{t("Pen")}</span><span className="glass-ink-bar" data-ink-bar={tools.pen.color} style={{ "--ink-c": tools.pen.color } as React.CSSProperties} aria-hidden="true" /></button>
    <button type="button" data-glass-tool="highlighter" data-in-hand={picked === "highlighter" || undefined} aria-pressed={isOn(tools, "highlighter")} aria-label={t("Highlighter")} title={`${t("Highlighter")} (H)${tools.highlighter.way === "freehand" ? ` · ${t("{{keys}}: straight line", { keys: modifierFor("highlighter", "constrain")?.keys })}` : ""}`} onClick={() => chooseInk("highlighter")}><Highlighter size={15} /><span className="glass-tray-label" aria-hidden="true">{t("Highlight")}</span><span className="glass-ink-bar" data-ink-bar={highlighterShade} style={{ "--ink-c": highlighterShade } as React.CSSProperties} aria-hidden="true" /></button>
    <button type="button" data-glass-tool="eraser" data-in-hand={picked === "eraser" || undefined} aria-pressed={isOn(tools, "eraser")} aria-label={t("Eraser")} title={t("Eraser (E)")} onClick={() => chooseInk("eraser")}><Eraser size={15} /><span className="glass-tray-label" aria-hidden="true">{t("Eraser")}</span></button>
    <button type="button" data-glass-tool="arrow" data-row-owner={arrowRow || undefined} aria-pressed={tool === "arrow"} aria-label={t("Arrow")} title={t("Arrow: drag from a word, corner or edge to another")} onClick={() => pickTool("arrow")}><ArrowUpRight size={15} /><span className="glass-tray-label" aria-hidden="true">{t("Arrow")}</span></button>
    <button type="button" data-glass-tool="sticker" aria-pressed={tool === "sticker"} aria-label={t("Sticker")} title={t("Stickers")} onClick={() => pickTool("sticker")}><Star size={15} /><span className="glass-tray-label" aria-hidden="true">{t("Sticker")}</span></button>
    <span className="glass-tray-rule glass-tray-break" aria-hidden="true" />
    <button type="button" data-glass-tool="card" aria-haspopup="dialog" aria-pressed={tool === "card"} aria-label={t("Card")}
      title={t("Card: click, then click the page where it goes. Or drag this button onto the page.")}
      onPointerDown={dragCardTool} onClick={event => startCard(event.detail === 0)}><SquareStack size={15} /><span className="glass-tray-label" aria-hidden="true">{t("Card")}</span></button>
    <button type="button" data-exam-toggle aria-pressed={study.exam} data-dot={study.exam || undefined} aria-label={t("Exam mode")} title={t("Exam mode: hide the key facts on the page and fold every bubble, card and label to a cue")}
      onClick={toggleExam}><GraduationCap size={15} /><span className="glass-tray-label" aria-hidden="true">{t("Exam")}</span></button>
    <GlassFamilyButton id="ask" name={t("Ask")} items={familyItems.ask} shown={shownTool("ask", tool, lastUsed)} picked={picked === "ask"} />
    <GlassListButton name={t("Page", { context: "tool" })} title={t("Work with every tool")} lead={t("Work with every tool")} icon={<AppWindow size={15} />} items={pageItems} picked={picked === "page"}
      dot={pageDot({ grid: grid.on, tiles: tilesOn, labelsHidden: study.labelsHidden })} on={onInPage.join(", ")} spare={tilesOn ? 0 : 28}
      hook={{ "data-glass-page": true }} listHook={{ "data-glass-page-menu": true }} />
    <span className="glass-tray-rule" aria-hidden="true" />
    <button type="button" data-glass-undo aria-label={t("Undo Glass change")} title={t("Undo Glass change")} disabled={!canUndo}
      onClick={() => void stepHistory("undo")}><Undo2 size={15} /></button>
    <button type="button" data-glass-redo aria-label={t("Redo Glass change")} title={t("Redo Glass change")} disabled={!canRedo}
      onClick={() => void stepHistory("redo")}><Redo2 size={15} /></button>
    <button type="button" data-glass-trash aria-expanded={openTrash} aria-haspopup="dialog" aria-label={`${t("Glass trash")}, ${trash.length}`}
      title={t("Glass trash")} onClick={() => setOpenTrash(open => !open)}><Trash2 size={15} /><span className="glass-tray-label" aria-hidden="true">{t("Trash")}</span><span className="glass-tray-count" data-glass-trash-count data-empty={trash.length === 0 || undefined}>{trash.length}</span></button>
    <HelpButton topic={glassToolTopic(tool)} />
    <span className="glass-tray-status" data-glass-saved={saved} role="status">{statusLabel}</span>
  </div>;
  const marksPalette = tool === "sticker" ? <div className="glass-palette glass-palette-stickers" ref={measurePopover} role="group" aria-label={t("Stickers")} data-glass-palette="sticker" data-tucked={stickersTucked || undefined}>
    <p className="glass-palette-title">{t("Stickers")}</p>
    <div className="glass-palette-row glass-sticker-grid">
      {stickerIds.map(id => <button type="button" key={id} data-sticker={id} aria-pressed={stickerChoice === id}
        aria-label={t(stickerName({ sticker: id }))} title={t(stickerName({ sticker: id }))}
        onClick={event => { setStickerChoice(id); setCustomImage(undefined); setStickersTucked(event.detail > 0); }}>
        <StickerArt id={id} label={t(stickerName({ sticker: id }))} />
      </button>)}
    </div>
    <div className="glass-palette-row">
      <button type="button" className="glass-palette-custom" data-sticker-custom aria-pressed={stickerChoice === "custom"}
        onClick={() => fileInput.current?.click()}>{t("Custom image…")}</button>
      <input ref={fileInput} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden data-sticker-file onChange={pickSticker} />
      {customImage && <span className="glass-palette-hint">{t("Custom sticker ready")}</span>}
    </div>
    <p className="glass-palette-hint">{t("Pick a sticker, then click a paragraph.")}</p>
  </div> : arrowRow ? <ArrowRow arrow={arrows.find(item => item.id === selectedArrow)} next={{ style: arrowStyle, color: arrowColor, head: arrowHead }} box={measurePopover}
    onNext={look => { if (look.style) setArrowStyle(look.style); if (look.color) setArrowColor(look.color); if (look.head) setArrowHead(look.head); }}
    onUpdate={updateArrow} onDelete={removeMark} onClose={() => setSelectedArrow(undefined)} onXray={openXray} /> : null;
  const onForPage = study.exam ? [...onInPage, t("Exam")] : onInPage;
  const inkPalette = rowOf(tools) ? <GlassInkRow tools={tools} change={changeInk} box={measurePopover} page={onForPage} ink={ink.length} board={!!(note && host.canvas)}
    readSetup={ocrSetup} onMode={pickInkMode} onMerge={() => void openMerge(ink[ink.length - 1].id)} /> : null;
  const cutoutPalette = tool === "cutout" ? <div className="glass-palette" ref={measurePopover} role="group" aria-label={t("Cut shape")} data-glass-palette="cutout">
    <p className="glass-palette-title">{t("Scissors")}</p>
    <div className="glass-palette-row">
      <button type="button" data-cutout-mode="rect" aria-pressed={cutMode === "rect"} onClick={() => setCutMode("rect")}>{t("Rectangle")}</button>
      <button type="button" data-cutout-mode="lasso" aria-pressed={cutMode === "lasso"} onClick={() => setCutMode("lasso")}>{t("Lasso")}</button>
    </div>
    <p className="glass-palette-hint">{t("Drag over a paragraph or picture. Images keep a lossless crop; Esc cancels tool.")}</p>
    <button type="button" data-cutout-cancel onClick={() => setTool("select")}>{t("Done")}</button>
  </div> : null;
  const pagePalette = tool === "extra-page" ? <div className="glass-palette" ref={measurePopover} role="group" aria-label={t("Extra page paper")} data-glass-palette="extra-page">
    <p className="glass-palette-title">{t("Extra page")}</p>
    <div className="glass-palette-row">
      {extraPagePapers.map(paper => <button type="button" key={paper} data-page-paper={paper}
        aria-pressed={pagePaper === paper} onClick={() => setPagePaper(paper)}>{t(paper[0]!.toUpperCase() + paper.slice(1))}</button>)}
    </div>
    <p className="glass-palette-hint">{t("Pick paper, then click a paragraph. The sheet never pushes text.")}</p>
  </div> : null;
  const visualPalette = tool === "trace" ? <div className="glass-palette" ref={measurePopover} role="group" aria-label={t("Tracing sheet pen")} data-glass-palette="trace">
    <p className="glass-palette-title">{t("Tracing sheet")}</p>
    <div className="glass-palette-row">
      {(["pen", "highlighter"] as const).map(kind => <button type="button" key={kind} data-trace-tool={kind} aria-pressed={traceTool === kind}
        aria-label={t(kind === "pen" ? "Tracing pen" : "Tracing highlighter")} title={t(kind === "pen" ? "Pen" : "Highlighter")}
        onClick={() => { setTraceTool(kind); setTraceColor(inkDefaults(kind).color); setTraceSize(inkDefaults(kind).size); }}>{t(kind === "pen" ? "Pen" : "Highlighter")}</button>)}
      <span className="glass-tray-rule" aria-hidden="true" />
      <button type="button" data-trace-label-mode aria-pressed={labelMode} title={t("Click the picture to pin a label")}
        onClick={() => setLabelMode(current => !current)}>{t("Label")}</button>
      <input className="glass-label-input" data-trace-label-text aria-label={t("Sheet label text")} placeholder={t("Label")} value={labelText}
        onChange={event => setLabelText(event.target.value)} />
    </div>
    <OverLimit text={labelText} limit={labelDefaults.textLimit} />
    <div className="glass-palette-row">
      {inkColors[traceTool].map(colour => <button type="button" key={colour} className="glass-palette-colour" data-trace-colour={colour}
        aria-label={t("Tracing ink {{color}}", { color: t(inkColourNames[colour]) })} title={t(inkColourNames[colour])} aria-pressed={traceColor === colour} style={{ background: colour }} onClick={() => setTraceColor(colour)} />)}
      {inkWidths[traceTool].map(width => <button type="button" key={width} data-trace-width={width} aria-label={t("Tracing width {{width}}", { width })}
        aria-pressed={traceSize === width} onClick={() => setTraceSize(width)}><span className="glass-palette-tip" style={{ height: `${Math.min(width, 14)}px` }} /></button>)}
    </div>
    <p className="glass-palette-hint">{t("Open the picture's sheets, pick Muscles, Nerves or Vessels, then draw. Each sheet flips on its own.")}</p>
  </div> : tool === "measure" ? <div className="glass-palette" ref={measurePopover} role="group" aria-label={t("Ruler and angle")} data-glass-palette="measure">
    <p className="glass-palette-title">{t("Measure")}</p>
    <div className="glass-palette-row">
      <button type="button" data-measure-mode="scale" aria-pressed={measuringMode === "scale"} title={t("Draw a known length and type its real value")}
        onClick={() => setMeasureMode("scale")}>{t("Set scale")}</button>
      <button type="button" data-measure-mode="line" aria-pressed={measuringMode === "line"} onClick={() => setMeasureMode("line")}>{t("Line")}</button>
      <button type="button" data-measure-mode="angle" aria-pressed={measuringMode === "angle"} onClick={() => setMeasureMode("angle")}>{t("Angle")}</button>
    </div>
    <p className="glass-palette-hint" data-measure-hint>{t(!images.length ? "Rulers work on pictures. Click a picture in the note, or add one."
      : measuringMode === "scale" ? "Drag along a length you know on the picture, then type its real value."
        : measuringMode === "line" ? "Drag across the picture to measure. Hold Shift to keep the line straight."
          : "Click the corner on the picture, then one point on each side.")}</p>
    {!images.length && <div className="glass-palette-row"><button type="button" data-measure-add onClick={() => picker.current?.click()}>{t("Add picture")}</button></div>}
    <p className="glass-palette-hint">{t("Set the scale once per picture, then measure. Units are never converted behind your back.")}</p>
  </div> : null;
  const voicePalette = (tool === "voice" || tool === "memo" || tool === "lecture") ? <div className="glass-palette glass-palette-voice" ref={measurePopover} data-voice-palette={tool} role="group" aria-label={t("Voice")}>
    <strong>{t(tool === "memo" ? "Voice memo" : tool === "lecture" ? "Lecture" : "Voice to sticky")}</strong>
    <p className="glass-palette-hint">{t(tool === "memo"
      ? "Click a paragraph: audio stays on this machine in .omarkie/assets, its transcript is searchable."
      : tool === "lecture"
        ? "Start once. Every pause closes a sentence that is transcribed locally; Save writes one note with its audio and the marked moments."
        : "Click a paragraph, or hold {{key}}. A quick tap keeps recording until the next tap.", { key: voice.key })}</p>
    <p className="glass-palette-hint" data-voice-language>{t("Language: {{language}}", { language: voice.language === "auto" ? t("auto (ES/EN)") : voice.language })}</p>
    {!voice.valid && <p className="glass-palette-hint" role="alert">{t("Your own speech program cannot be read. Check how it was set up.")}</p>}
  </div> : null;
  const voicePill = run ? <div className="voice-pill" data-voice-pill={run.phase} data-voice-mode={run.mode} role="status">
    <Mic size={13} aria-hidden="true" />
    <span className="voice-pill-state">{t(run.phase === "recording" ? run.mode === "memo" ? "Memo" : run.mode === "lecture" ? "Lecture" : "Dictation" : run.phase === "saving" ? "Saving" : "Transcribing")}</span>
    {run.phase === "recording" && <time data-voice-clock>{timestampLabel(run.elapsed ?? 0)}</time>}
    {run.noPicture && <span className="voice-pill-warning" role="alert">{t("No picture is arriving. Recording sound only.")}</span>}
    {run.mode === "lecture" && run.pending > 0 && <span className="voice-pill-pending" data-voice-pending={run.pending}
      title={t("Sentences still being transcribed")}>{run.pending}</span>}
    {run.mode === "lecture" && run.phase === "recording" && <button type="button" data-voice-mark onClick={markMoment}>{t("Mark")}{run.marks.length ? ` (${run.marks.length})` : ""}</button>}
    {run.phase === "recording" && <button type="button" data-voice-stop={run.mode === "lecture" ? "save" : "stop"}
      onClick={() => void (run.mode === "lecture" ? saveLecture() : finishVoice())}>{t(run.mode === "lecture" ? "Save" : "Stop")}</button>}
    <button type="button" data-voice-cancel onClick={cancelVoice}>{t("Cancel")}</button>
  </div> : null;
  const next = nextStroke(tools);
  const panel = <>{tray}{!openTrash && voicePalette}{voicePill}{!openTrash && (inkPalette ?? marksPalette)}{!openTrash && (cutoutPalette ?? pagePalette ?? visualPalette)}{(selected || (selectedArrow && !arrowRow)) && <div className="glass-selection-actions" role="group" aria-label={t("Selected mark")} data-glass-selection>
    <button type="button" data-glass-xray-open={selected ?? selectedArrow} aria-haspopup="dialog" title={t("X-ray: exactly what the agent will see")}
      onClick={() => { const id = selected ?? selectedArrow; if (id) openXray(id); }}><ScanEye size={14} /> {t("X-ray")}</button>
    {selected && note && host.canvas && [...magnets, ...stickers, ...cards, ...images, ...voices, ...clips.filter(item => item.pin)].some(item => item.id === selected) && <button type="button" data-glass-send-board={selected}
      title={t("Put this mark on this note's board as a card that links back here")} onClick={() => sendMark(selected)}><LayoutDashboard size={14} aria-hidden="true" /> {t("Send to board")}</button>}
  </div>}{openTrash && <div className="glass-trash" ref={measureTrash} tabIndex={-1} role="dialog" aria-label={t("Glass trash")}>
    <strong>{t("Glass trash")}</strong>
    {trash.length ? <ul>{trash.map(magnet => <li key={magnet.id}>
      <span>{magnetLabel(magnet)}</span>
      <button type="button" data-glass-restore={magnet.id} onClick={() => void restore(magnet)}>{t("Restore")}</button>
    </li>)}</ul> : <p>{t("Nothing deleted.")}</p>}
    <button type="button" data-glass-trash-close aria-label={t("Close")} title={t("Close")} onClick={() => setOpenTrash(false)}>×</button>
  </div>}{checkRows.length > 0 && <div className="glass-check" role="group" aria-label={t("Check placement")}>
    <header><strong>{t("{{count}} marks need a look", { count: checkRows.length })}</strong>
      <button type="button" data-glass-check-toggle aria-expanded={!checksCollapsed}
        aria-label={t(checksCollapsed ? "Expand placement tray" : "Collapse placement tray")}
        onClick={() => setChecksCollapsed(value => !value)}><ChevronDown size={14} aria-hidden="true" /></button>
    </header>
    <ul hidden={checksCollapsed}>{checkRows.slice(0, 20).map(([id, check]) => {
      const mark = [...magnets, ...images, ...stickers, ...cards, ...timelines, ...voices, ...clips, ...extraPages, ...cutouts, ...labels, ...compares, ...measures].find(item => item.id === id);
      return <li key={id} data-glass-check={id} data-glass-confidence={check.confidence.toFixed(2)}>
        <span className="glass-check-name">{"text" in (mark ?? {}) ? ((mark as StickyNote).text.trim().slice(0, 40) || t("Sticky note"))
          : mark && "name" in mark ? mark.name.slice(0, 40) : mark && "title" in mark ? mark.title.slice(0, 40) : t("Glass mark")}</span>
        <div className="glass-check-context">
          <div className="glass-check-side glass-check-old"><small>{t("Old")}</small><q dir="auto">{check.old.quote.slice(0, 160)}</q><small>{check.old.heading}</small></div>
          <div className="glass-check-side glass-check-new"><small>{t("New")}</small><q dir="auto">{check.candidate?.quote.slice(0, 160) ?? t("No matching paragraph")}</q><small>{check.candidate?.heading ?? ""}</small></div>
        </div>
        <span className="glass-check-score">{Math.round(check.confidence * 100)}%</span>
        <span className="glass-check-actions">
          <button type="button" data-glass-place={id} disabled={!check.candidate} onClick={event => placeHere(id, check.line, event.currentTarget)}>{t("Place here")}</button>
          <button type="button" data-glass-keep={id} onClick={event => keepPlacement(id, event.currentTarget)}>{t("Keep old spot")}</button>
        </span>
      </li>;
    })}</ul>
    {checkRows.length > 20 && !checksCollapsed && <p>{t("{{count}} more below.", { count: checkRows.length - 20 })}</p>}
  </div>}{(orphans.length > 0 || orphanArrows.length > 0) && <div className="glass-orphans" role="group" aria-label={t("Marks whose paragraph is gone")}>
    <strong>{t("Anchor lost")}</strong>
    {orphans.map(mark => <span key={mark.id} data-glass-orphan={mark.id}>
      <span>{"text" in mark ? mark.text.trim().slice(0, 32) || t("Sticky note") : "name" in mark ? mark.name.slice(0, 32) : "title" in mark ? mark.title.slice(0, 32) || t("Card") : t("Glass")}</span>
      {layout.checks[mark.id]?.candidate && <button type="button" data-glass-place={mark.id} onClick={event => placeHere(mark.id, layout.checks[mark.id].line, event.currentTarget)}>{t("Place here")}</button>}
      <button type="button" data-glass-keep={mark.id} aria-pressed={kept.has(mark.id)} onClick={event => keepPlacement(mark.id, event.currentTarget)}>{t("Keep")}</button>
      <button type="button" aria-label={t("Move orphan to trash")} onClick={() => removeMark(mark.id)}>×</button>
    </span>)}
    {orphanArrows.map(arrow => <span key={arrow.id} data-glass-orphan-arrow={arrow.id}>
      <span>{arrow.label.trim() ? t("Arrow: {{label}}", { label: snippet(arrow.label.trim()) }) : t("Arrow with a lost end")}</span>
      <button type="button" aria-label={t("Move orphan arrow to trash")} onClick={() => removeMark(arrow.id)}>×</button>
    </span>)}
  </div>}{cardSpot && note && <NewCardDialog blocks={() => blocks.current} block={cardSpot.block} note={note}
    markdown={() => editor()?.markdown() ?? ""}
    close={() => setCardSpot(undefined)} create={card => {
      // A locked layer refuses in the dialog with its own reason, not the generic save failure.
      if (card.card === "prompt") { const refused = cardRefusal(); return refused ? Promise.reject(new Error(refused)) : createCard(card).then(value => !!value?.magnet); }
      // The new card opens where it was put, its title ready to type over.
      setFreshCard(card.id);
      void createCard({ ...card, free: true, x: cardSpot.x, y: cardSpot.y, w: cardSpot.w, folded: false });
    }} />}
  {compareOpen && <CompareDialog images={images} selected={selected} close={() => setCompareOpen(false)}
    create={(left, right) => { createCompare(left, right); setCompareOpen(false); }} />}
  {calibration && <ScaleDialog line={calibration.line} frame={calibration.frame} close={() => setCalibration(undefined)}
    apply={(length, unit, precision) => {
      patchImage(calibration.image, { scale: scaleFromLine(calibration.line, length, unit, precision, calibration.frame) }, true);
      setMeasureMode("line");
      setCalibration(undefined);
    }} />}
  
<div className="glass-bottom-stack">{backTo && <div className="glass-back" role="status" data-glass-back>
    <button type="button" data-glass-back-skip onClick={() => {
      scroller.scrollTo({ top: backTo.top });
      setSelected(backTo.id);
      setBackTo(undefined);
    }}>{t("Back to {{label}}", { label: backTo.label })}</button>
  </div>}
  {notice && <p className="glass-notice" role="status">{t(notice)}</p>}
  {boardSent && <div className="glass-merge-done" role="status" data-glass-board-sent>
    <span>{t("Sent to this note's board.")}</span>
    <button type="button" data-glass-board-undo title={t("Take the card back off the board")} onClick={undoSend}><Undo2 size={13} aria-hidden="true" /> {t("Undo")}</button>
  </div>}
  {mergeDone && <div className="glass-merge-done" role="status" data-glass-merge-done>
    <span>{t("Merged into the page.")}</span>
  </div>}</div></>;
  const mergeDialog = mergeOpen && <div className="glass-merge-dialog" ref={mergeBox} role="dialog" aria-modal="true" aria-label={t("Merge down preview")} data-glass-merge-dialog>
    <header role="none">
      <div><strong>{t(mergeOpen.label)}</strong><HelpButton topic="merge" /><span>{t("{{kind}} · line {{line}}", { kind: t(elementKindName(mergeOpen.element.kind)), line: mergeOpen.element.line })}</span></div>
      <button type="button" className="glass-merge-close" aria-label={t("Cancel merge")} data-glass-merge-cancel
        onClick={() => { setMergeOpen(undefined); setMergeStale(undefined); }}>×</button>
    </header>
    <p className="glass-merge-meta">
      {["image", "ink"].includes(mergeOpen.kind) ? `${t(mergeOpen.linkStyle === "wikilink" ? "Vault links use ![[…]]" : "Vault links use ![](…)")} · ${t("Attachment folder")}: ${mergeOpen.attachmentFolder || t("next to the note")} · ` : ""}{t("{{count}}% match", { count: Math.round(mergeOpen.confidence <= 1 ? mergeOpen.confidence * 100 : mergeOpen.confidence) })}
    </p>
    <p className="glass-merge-counts">{t("{{added}} lines added, {{removed}} removed, everything else stays byte-identical.", { added: mergeOpen.added.length, removed: mergeOpen.removed.length })}</p>
    <MergeDiff rows={mergeOpen.diff} stamp="preview" />
    {mergeStale ? <section className="glass-merge-stale" data-glass-merge-stale>
      <p role="alert">{t("The note changed since this preview. Nothing has been written. Choose which version to merge into.")}</p>
      <p className="glass-merge-counts">{t("Your preview was based on {{before}} bytes; the note now has {{after}} bytes.", { before: mergeOpen.baseSize, after: mergeStale.baseSize })}</p>
      <h4>{t("Your preview")}</h4>
      <MergeDiff rows={mergeOpen.diff} stamp="old" />
      <h4>{t("The note now")}</h4>
      <MergeDiff rows={mergeStale.diff} stamp="current" />
      <div className="glass-merge-actions">
        <button type="button" className="glass-merge-accept" disabled={mergeBusy} data-glass-merge-accept={mergeStale.magnet}
          onClick={() => void acceptMerge(mergeStale)}>{t("Merge into the updated note")}</button>
        <button type="button" data-glass-merge-cancel onClick={() => { setMergeOpen(undefined); setMergeStale(undefined); }}>{t("Cancel")}</button>
      </div>
    </section> : <div className="glass-merge-actions">
      <button type="button" className="glass-merge-accept" disabled={mergeBusy} data-glass-merge-accept={mergeOpen.magnet}
        onClick={() => void acceptMerge(mergeOpen)}>{t("Accept")}</button>
      <button type="button" data-glass-merge-cancel onClick={() => { setMergeOpen(undefined); setMergeStale(undefined); }}>{t("Cancel")}</button>
    </div>}
  </div>;

  return <>
    {landmarksShown && (!solo || solo === "landmarks") && <GlassLandmarks editor={editor} root={root} nodes={nodes} groups={promptGroups} note={note} vault={vault}
      saved={documentSaved} magnets={landmarks} seeds={seeds} />}
    {note && !scrub && <BubbleLayer editor={editor} root={root} note={note} vault={vault} live={live} pin={pinCard} magnets={comments} reload={reloadAfterMutation}
      onDelete={removeMark} onSendBoard={host.canvas ? sendComment : undefined} exam={study.exam} reveal={revealItem} />}
    {createPortal(<>
    {tool === "cutout" && !capturing && <div className={`glass-scissors-overlay ${cutMode}`} role="region" aria-label={t("Cut a selection")}
      onPointerDown={event => {
        if (event.button !== 0) return;
        try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* synthetic pointers have no capture */ }
        const point: [number, number] = [event.clientX, event.clientY];
        const draft = { start: point, end: point, points: [point], model: cutMode };
        cutDraftRef.current = draft;
        setCutDrag(draft);
      }}
      onPointerMove={event => {
        const current = cutDraftRef.current;
        if (!current) return;
        const point: [number, number] = [event.clientX, event.clientY];
        const last = current.points.at(-1);
        const points = current.model === "lasso" && (!last || Math.hypot(point[0] - last[0], point[1] - last[1]) >= 4)
          ? [...current.points, point] : current.points;
        const next = { ...current, end: point, points };
        cutDraftRef.current = next;
        setCutDrag(next);
      }}
      onPointerUp={event => {
        const current = cutDraftRef.current;
        if (!current) return;
        cutDraftRef.current = undefined;
        const end: [number, number] = [event.clientX, event.clientY];
        const last = current.points.at(-1);
        const points = current.model === "lasso" && (!last || Math.hypot(end[0] - last[0], end[1] - last[1]) >= 1)
          ? [...current.points, end] : current.points;
        const bounds = current.model === "lasso" && points.length >= 3 ? points : [current.start, end];
        const left = Math.min(...bounds.map(point => point[0])), right = Math.max(...bounds.map(point => point[0]));
        const top = Math.min(...bounds.map(point => point[1])), bottom = Math.max(...bounds.map(point => point[1]));
        const box = { x: left, y: top, width: right - left, height: bottom - top };
        const rawLasso = current.model === "lasso" && points.length >= 3 ? points : [];
        setCutDrag(undefined);
        const place = historyPlace();
        void stepComing(undefined, cutoutAt(box, rawLasso, place), place);
      }}
      onPointerCancel={() => { cutDraftRef.current = undefined; setCutDrag(undefined); }}>
      {cutDrag && cutDrag.model === "rect"
        ? <div className="glass-scissors-rect" style={{ left: Math.min(cutDrag.start[0], cutDrag.end[0]),
            top: Math.min(cutDrag.start[1], cutDrag.end[1]), width: Math.abs(cutDrag.end[0] - cutDrag.start[0]),
            height: Math.abs(cutDrag.end[1] - cutDrag.start[1]) }} />
        : cutDrag ? <svg className="glass-scissors-lasso" aria-hidden="true">
            {cutDrag.points.length >= 3
              ? <polygon points={cutDrag.points.map(([x, y]) => `${x},${y}`).join(" ")} />
              : <polyline points={cutDrag.points.map(([x, y]) => `${x},${y}`).join(" ")} />}
          </svg> : null}
    </div>}
    {note && !view && offscreen.length > 0 && <nav className="glass-sr-marks" aria-label={t("Glass magnets off screen")} data-glass-offscreen-list>
      <button type="button" data-glass-offscreen-toggle aria-expanded={offscreenOpen}
        aria-label={t(offscreenOpen ? "{{count}} magnets off screen" : "{{count}} magnets off screen; open the list", { count: offscreen.length })}
        onClick={() => setOffscreenOpen(open => !open)}>{offscreenOpen ? t("Hide") : t("{{count}} off screen", { count: offscreen.length })}</button>
      {offscreenOpen && offscreen.map(mark => <button key={mark.id} type="button" data-glass-offscreen={mark.id}
        onClick={() => { setSelected(mark.id); setFocusedMagnet(mark.id); }}>{plainMarkName(mark)}</button>)}
    </nav>}
    <div className="glass-layer" ref={attachLayer} role="region" aria-label={t("Glass")} data-glass={view ? "view" : "on"} inert={view} data-grid={grid.on ? grid.size : "off"}
      data-mounted={glassMounts.mounted.size} data-glass-total={glassMounts.total} data-glass-culled={glassMounts.culled}
      onFocusCapture={event => {
        const id = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-magnet]")?.dataset.magnet : undefined;
        setFocusedMagnet(id);
      }}
      onBlurCapture={() => setFocusedMagnet(undefined)}
      data-glass-scrub={scrub ? "on" : undefined} data-glass-lens={lensOn && lens ? "on" : undefined}>
      {examPlaceMap && !examMarkedOnly && <GlassExamBlanks blanks={examBlankList} places={examPlaceMap} layer={layerElement} tick={layout}
        revealed={revealed} current={examCurrent} onReveal={revealItem} />}
      {tilesOn && !study.exam && layout.tiles && <GlassTiles boxes={layout.tiles} band={tileBand(viewport)} scroller={scroller} editing={tool === "tile" && !scrub} selected={selectedTile}
        onSelect={setSelectedTile} onShape={shapeTile} onReset={resetTile} onSend={note && host.canvas ? sendTile : undefined} />}
      {note && !study.exam && <FloatingBlocks boxes={layout.tiles ?? []} blocks={() => blocks.current} root={root} layer={layerElement} scroller={scroller}
        enabled={atRest(tool) && !scrub} onShape={shapeTile} onHome={resetTile} />}
      {grid.on && <div className="glass-grid" aria-hidden="true" data-glass-grid={grid.size} />}
      <div className="glass-guides" ref={guidesEl} aria-hidden="true" data-snap="off">
        <span className="glass-guide" data-guide="x" hidden />
        <span className="glass-guide" data-guide="y" hidden />
        <span className="glass-guide" data-guide="spacing" hidden />
      </div>
      {(ink.length > 0 || tool === "ink" || (!!note && inkNote === note)) && <GlassInk
        editor={editor} root={root} note={note} tool={scrub ? null : next.tool} color={next.color} size={next.size} straight={next.straight} words={next.words} onWords={onWords}
        magnets={ink} send={send} deleteMark={deleteMark} reloadInk={load} saved={saved} eraser={next.eraser} api={inkApi} onNotice={refuse}
        onStroke={onInkStroke} ocr={(tool === "read" || tool === "board") && !scrub} ocrMiss={tool === "board" ? "Click an ink stroke to send it to the board." : undefined} onOcrPick={tool === "board" ? sendInk : ocrPick}
        onSheetStroke={drawOnSheet} onSheetErase={eraseOnSheet} locked={layers.ink.locked}
        onStart={group => revealLayer("ink", group)} />}
      {(tool === "sticky" || tool === "card" || tool === "sticker" || tool === "clip" || tool === "extra-page" || tool === "label" || tool === "voice" || tool === "memo" || tool === "lecture") && note && <div className="glass-surface" data-glass-surface data-placement={tool} data-glass-layer="notes"
        onPointerDown={event => {
          if (event.button !== 0 || event.target !== event.currentTarget || dragging.current) return;
          event.preventDefault();
          surfaceDown.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, tool };
        }}
        onPointerUp={event => {
          const down = surfaceDown.current;
          surfaceDown.current = undefined;
          if (!down || down.pointerId !== event.pointerId || down.tool !== tool || dragging.current) return;
          if (Math.hypot(event.clientX - down.x, event.clientY - down.y) > 5) return;
          const point = { x: event.clientX, y: event.clientY };
          if (tool === "sticker") placeSticker(point);
          else if (tool === "card") cardSpotAt(point);
          else if (tool === "clip" || tool === "extra-page") createSheet(tool, point);
          else if (tool === "label") {
            const frame = layer.current?.getBoundingClientRect();
            createLabel({ x: point.x - (frame?.left ?? 0), y: point.y - (frame?.top ?? 0) });
          } else if (tool === "voice" || tool === "memo" || tool === "lecture") {
            if (runRef.current) { if (tool !== "lecture") void finishVoice(); }
            else void beginVoice(tool === "voice" ? "dictation" : tool, point);
          } else create(point);
        }}
        onPointerCancel={() => { surfaceDown.current = undefined; }} />}
      {clips.map(clip => { const place = layout.places[clip.id]; if (place?.status !== "resolved") return null;
        const pin = layout.pins?.[clip.id];
        if (pin) return <PinView key={clip.id} clip={clip} geometry={pin} selected={selected === clip.id}
          onSelect={() => { setSelected(clip.id); setSelectedArrow(undefined); }}
          onHome={() => homePin(clip.id)} onCover={cover => patchClip(clip.id, { cover })} onDelete={() => removeMark(clip.id)}
          onNudge={(dx, dy) => patchClip(clip.id, { x: clip.x + dx, y: clip.y + dy })} />;
        return <ClipView key={clip.id} clip={clip} place={place} selected={selected === clip.id} savedNote={clip.notePath}
          inkColor={sheetInkColors[0]} inkSize={pagePenSize} ink={isOn(tools, { page: clip.id })} onInk={on => setTool({ change: state => pickPagePen(state, clip.id, on) })}
          onSelect={() => { setSelected(clip.id); setSelectedArrow(undefined); }}
          onText={text => patchClip(clip.id, { text })}
          onFold={() => patchClip(clip.id, { folded: !clip.folded })}
          onStrokes={strokes => patchClip(clip.id, { strokes })} onInkFull={() => refuse("This page has no room for more ink. That stroke was not kept.")}
          onSave={() => void saveClip(clip.id)}
          onJump={() => jumpWithBack(clip.id, anchorLine(clip.anchor), clip.title || t("Clip"))}
          onDelete={() => removeMark(clip.id)} />; })}
      {extraPages.map(page => { const place = layout.places[page.id]; return place?.status !== "resolved" ? null :
        <ExtraPageView key={page.id} page={page} place={place} selected={selected === page.id}
          inkColor={sheetInkColors[1]} inkSize={pagePenSize} ink={isOn(tools, { page: page.id })} onInk={on => setTool({ change: state => pickPagePen(state, page.id, on) })}
          onSelect={() => { setSelected(page.id); setSelectedArrow(undefined); }}
          onText={text => patchPage(page.id, { text })}
          onStrokes={strokes => patchPage(page.id, { strokes })} onInkFull={() => refuse("This page has no room for more ink. That stroke was not kept.")}
          onJump={() => jumpWithBack(page.id, anchorLine(page.anchor), page.title || t("Extra page"))}
          onDelete={() => removeMark(page.id)} />; })}
      {cutouts.map(cutout => { const place = layout.places[cutout.id]; if (place?.status !== "resolved") return null;
        const block = layout.blocks?.find(item => (item.element?.dataset.cid ?? `block-${item.line}`) === cutout.source.element);
        const picture = block?.element?.tagName === "IMG" ? block.element as HTMLImageElement : block?.element?.querySelector("img");
        return <CutoutView key={cutout.id} cutout={cutout} place={place} selected={selected === cutout.id} note={note}
          sourceImage={picture?.currentSrc || picture?.src || undefined}
          onSelect={() => { setSelected(cutout.id); setSelectedArrow(undefined); }}
          onJump={() => jumpWithBack(cutout.id, cutout.source.line, cutout.name)}
          onDelete={() => removeMark(cutout.id)} />; })}
      {layout.fixture && (layout.fixture.status === "resolved"
        ? <div className="glass-debug" data-glass-object="fixture" data-glass-status="resolved"
            style={{ left: `${layout.fixture.x}px`, top: `${layout.fixture.y}px`, width: `${layout.fixture.width}px`, height: `${layout.fixture.height}px` }} />
        : <div className="glass-debug" data-glass-object="fixture" data-glass-status="orphan" />)}
      {visible.map(stickie => <StickyView key={stickie.id} note={stickie} place={layout.places[stickie.id]} selected={selected === stickie.id}
        editing={editing === stickie.id} onSelect={() => { setSelected(stickie.id); setSelectedArrow(undefined); setEditing(undefined); }}
        onEdit={editingNow => {
          if (editingNow && lockedLayer("sticky")) { setNotice("Notes & stickers layer is locked."); return; }
          setEditing(editingNow ? stickie.id : undefined);
        }}
        onText={text => { setMagnets(current => current.map(item => item.id === stickie.id ? { ...item, text } : item)); void send({ action: "set", magnet: stickie.id, fields: { text } }); }}
        onFold={folded => { setMagnets(current => current.map(item => item.id === stickie.id ? { ...item, folded } : item)); void send({ action: "set", magnet: stickie.id, fields: { folded } }); }}
        onColor={color => { setMagnets(current => current.map(item => item.id === stickie.id ? { ...item, color } : item)); void send({ action: "set", magnet: stickie.id, fields: { color } }); }}
        onNudge={(dx, dy) => {
          if (lockedLayer("sticky")) { setNotice("Notes & stickers layer is locked."); return; }
          const off = spread.current.get(stickie.id);
          const { x, y } = nudged({ x: stickie.x + (off?.x ?? 0), y: stickie.y + (off?.y ?? 0) }, dx, dy);
          setMagnets(current => current.map(item => item.id === stickie.id ? { ...item, x, y } : item));
          void send({ action: "set", magnet: stickie.id, fields: { x, y } });
        }}
        onLayer={layer => void send({ action: "set", magnet: stickie.id, fields: { layer } })}
        onMerge={() => void openMerge(stickie.id)}
        {...(stickie.source ? { onJump: () => jumpToSource(stickie.source!) } : {})}
        {...(stickie.board && note ? { onBoard: () => window.dispatchEvent(new CustomEvent(openBoardCardEvent, { detail: { note, card: stickie.board!.card } })) } : {})}
        onDelete={() => removeMark(stickie.id)} />)}
      {timelines.map(timeline => {
        const place = layout.places[timeline.id];
        if (place?.status !== "resolved") return null;
        const view = <GlassTimeline key={timeline.id} mark={timeline} timestamps={timestamps} note={note} onSendPin={note && host.canvas ? sendPin : undefined} place={{ x: place.x, y: place.y, width: place.width, height: place.height }}
          selected={selected === timeline.id} onSelect={() => { setSelected(timeline.id); setSelectedArrow(undefined); }}
          remote={remoteMedia}
          transcribe={{ running: !!transcribing[timeline.id], hint: timelineHint(timeline) }}
          onTranscribe={() => startTranscribe(timeline)} onCancelTranscribe={() => stopTranscribe(timeline.id)}
          {...(timelineSeek[timeline.id] ? { seekTo: timelineSeek[timeline.id] } : {})}
          onPin={(time, label) => { const block = passageInView(); pinTimestamp(timeline, time, label, block && anchorOf(block)); }}
          onPinSections={() => grouped(() => {
            for (const section of timeline.sections)
              if (!timestamps.some(pin => pin.timeline === timeline.id && Math.abs(pin.t - section.t) < 0.5)) pinTimestamp(timeline, section.t, section.label);
          })}
          onActivePin={(pin, playing) => setFollowing(current => playing ? pin
            : current && timestamps.some(stamp => stamp.id === current && stamp.timeline === timeline.id) ? undefined : current)}
          onDuration={duration => setTimelineDuration(timeline.id, duration)}
          onDelete={() => removeTimeline(timeline.id)} />;
        return timelineDock && timeline === timelines.find(item => layout.places[item.id]?.status === "resolved") ? createPortal(view, timelineDock, timeline.id) : view;
      })}
      {timestamps.map(stamp => {
        const place = layout.places[stamp.id];
        if (!stamp.anchor || place?.status !== "resolved" || !timelines.some(item => item.id === stamp.timeline)) return null;
        const label = stamp.label ? `${formatTime(stamp.t)} ${stamp.label}` : formatTime(stamp.t);
        return <div key={stamp.id} className="glass-passage-pin" data-glass-passage-pin={stamp.id} data-following={following === stamp.id || undefined}
          style={{ left: `${place.x}px`, top: `${place.y}px`, width: `${place.width}px`, height: `${place.height}px` }}>
          <button type="button" aria-label={t("Play from {{time}}", { time: label })} title={t("Play the recording from this moment: {{time}}", { time: label })}
            onClick={() => setTimelineSeek(current => ({ ...current, [stamp.timeline]: { t: stamp.t, at: Date.now() } }))}>{formatTime(stamp.t)}</button>
        </div>;
      })}
      {/* On the body, like the other Glass dialogs: the page's cards must never cover the choice. */}
      {mediaChoice && createPortal(<div className="glass-media-choice" role="dialog" aria-label={t("Which audio or video?")} data-glass-media-choice
        onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); setMediaChoice(undefined); } }}>
        <p>{t("Which audio or video?")}</p>
        {mediaChoice.map((media, index) => {
          const src = mediaSource(media) ?? "";
          const name = (isEmbed(media) ? media.getAttribute("title") || "YouTube" : decodeURIComponent(src.split(/[\\/]/u).at(-1) ?? "")) || t("Item {{n}}", { n: index + 1 });
          return <button type="button" key={`${index}-${src}`} data-glass-media-option={index} autoFocus={index === 0}
            title={t("Make a Timeline for {{name}}", { name })} onClick={() => void createTimeline(media)}>
            {media.tagName !== "AUDIO" ? <FileVideo size={14} aria-hidden="true" /> : <FileAudio size={14} aria-hidden="true" />}<span>{name}</span>
          </button>;
        })}
        <button type="button" data-glass-media-option="cancel" title={t("Close without a Timeline")} onClick={() => setMediaChoice(undefined)}>{t("Cancel")}</button>
      </div>, document.body)}
      {labels.map(label => {
        const box = labelBox(label, layout.places, layout.boxes ?? {});
        if (!box) return null;
        const hidden = label.hidden || study.labelsHidden || study.exam;
        return <GlassLabelView key={label.id} label={label} box={box} hidden={hidden} revealed={revealed.has(label.id)}
          exam={study.exam} editing={labelEditing === label.id} selected={selected === label.id}
          onSelect={() => { setSelected(label.id); setSelectedArrow(undefined); }}
          onReveal={() => revealItem(label.id)}
          onEdit={value => setLabelEditing(value ? label.id : undefined)}
          onText={text => patchLabel(label.id, { text })}
          onMove={(dx, dy) => patchLabel(label.id, { dx, dy })}
          onMark={marked => patchLabel(label.id, { marked })}
          onGrade={grade => { if (!latest.current.study.exam) gradeLabel(label, grade); }}
          onDelete={() => { setLabelEditing(undefined); removeMark(label.id); }} />;
      })}
      {shownCards.map(card => { const place = layout.places[card.id]; return place?.status !== "resolved" ? null :
        <GlassCardView key={card.id} card={study.exam ? { ...card, folded: true } : card} place={{ x: place.x, y: place.y, width: place.width }} note={note!} vault={vault} live={live}
          onToggle={() => { if (!latest.current.study.exam) toggleCard(card.id); }}
          onCached={(answer, answerAt) => patchCard(card.id, { answer, answerAt })}
          onMark={marked => patchCard(card.id, { marked })}
          onAccept={() => patchCard(card.id, { proposed: false })}
          onLayer={layer => void send({ action: "set", magnet: card.id, fields: { layer } })}
          fresh={freshCard === card.id} locked={layers.cards.locked}
          onTitle={title => { setFreshCard(undefined); if (title !== card.title) void patchCard(card.id, { title }); }}
          onMove={(left, top) => moveCard(card.id, left, top)}
          onResize={w => void patchCard(card.id, { w })}
          onDelete={() => removeMark(card.id)} onMerge={() => void openMerge(card.id)} />; })}
      {compares.map(compare => { const place = layout.places[compare.id];
        if (place?.status !== "resolved" || !note) return null;
        return <GlassCompareCard key={compare.id} compare={compare} place={place} note={note} vault={vault} images={images}
          onChange={value => patchCompare(compare.id, { value }, false)}
          onCommit={value => patchCompare(compare.id, { value })}
          onSwap={() => patchCompare(compare.id, { left: compare.right, right: compare.left })}
          onDelete={() => removeMark(compare.id)} />; })}
      {voices.map(memo => { const place = layout.places[memo.id];
        return place?.status !== "resolved" ? null :
          <GlassVoice key={memo.id} memo={memo} place={place} note={note!} vault={vault} selected={selected === memo.id}
            onSelect={() => { setSelected(memo.id); setSelectedArrow(undefined); }}
            onDelete={() => removeMark(memo.id)} />; })}
      {above.map(frame)}
      {under.map(frame)}
      {visibleStickers.map(sticker => <StickerView key={sticker.id} sticker={sticker} place={layout.places[sticker.id]} selected={selected === sticker.id}
        onSelect={() => { setSelected(sticker.id); setSelectedArrow(undefined); }}
        onRotate={rotate => { setStickers(current => current.map(item => item.id === sticker.id ? { ...item, rotate } : item)); void send({ action: "set", magnet: sticker.id, fields: { rotate } }); }}
        onNudge={(dx, dy) => {
          const { x, y } = nudged(sticker, dx, dy);
          setStickers(current => current.map(item => item.id === sticker.id ? { ...item, x, y } : item));
          void send({ action: "set", magnet: sticker.id, fields: { x, y } });
        }}
        onDelete={() => removeMark(sticker.id)} />)}
      {note && (arrows.length > 0 || tool === "arrow") && <ArrowOverlay routes={layout.routes} arrows={arrows} selected={selectedArrow} view={viewport} names={layout.names}
        tool={tool === "arrow"} style={arrowStyle} color={arrowColor} scroller={scroller} hitTest={hitTest}
        onCreate={createArrow} onSelect={id => { setSelectedArrow(id); if (id) setSelected(undefined); }}
        onDelete={removeMark} onUpdate={updateArrow} onMissing={() => setNotice("Start on a paragraph or a sticker.")} />}
      {quotes.length > 0 && layout.quotes && <GlassQuoteMarks marks={quotes} boxes={layout.quotes} onToggle={toggleCover} onDelete={removeMark} />}
      {drafts.length > 0 && <DraftMarks rows={drafts} places={layout.places} routes={layout.routes} onAccept={acceptDrafts} onReject={rejectDrafts} />}
    </div></>, scroller)}
    {mergeDialog && createPortal(mergeDialog, document.body)}
    {createPortal(<div className="glass-under" data-glass-under><div className="glass-under-host" ref={setUnderHost} /></div>, scroller)}
    {study.exam && examOpen && <ExamPanel items={examItems} revealed={revealed} index={examIndex} markedOnly={examMarkedOnly}
      onIndex={setExamIndex} onReveal={revealItem} onMarkedOnly={setExamMarkedOnly} onGrade={previewGrade}
      onClose={() => { setStudyMode({ exam: false }); setExamOpen(false); setRevealed(new Set()); }} />}
    {!scrub && !view && note && createPortal(<div role="complementary" aria-label={t("Pencil case")}>{panel}</div>, document.body)}
    {swapTarget && note && vault && <GlassSwapPanel key={`${swapTarget.id}:${swapOpen}`} note={note} vault={vault} element={swapTarget} live={live}
      onClose={() => setSwapTarget(undefined)}
      onApplied={async markdownChanged => { if (markdownChanged) await reloadNote?.(); await reloadAfterMutation(); }} />}
    {chip && createPortal(<div className="glass-chip" role="status" data-glass-gesture={chip.kind} data-glass-low={chip.low || undefined}
      style={{ left: `${chip.at.x}px`, top: `${chip.at.y}px` }}>
      <span>{t(chip.low ? chip.kind === "bubble" ? "Comment on these words?" : chip.kind === "highlight" ? "Highlight these words?" : "Make this an arrow?"
        : chip.kind === "bubble" ? "Bubble on the circled words" : chip.kind === "highlight" ? "Underline became a highlight" : "Connector made")}</span>
      {chip.low && chip.apply && <button type="button" data-gesture-use onClick={() => { chip.apply?.(); setChip(null); }}>{t(chip.kind === "bubble" ? "Comment" : chip.kind === "highlight" ? "Highlight" : "Make arrow")}</button>}
      <button type="button" data-gesture-keep onClick={() => { chip.revert(); setChip(null); }}>{t("Keep as ink")}</button>
      {!chip.low && <button type="button" data-gesture-undo onClick={() => void changeHistory("undo")}>{t("Undo gesture")}</button>}
      <button type="button" data-gesture-dismiss aria-label={t("Dismiss gesture chip")} title={t("Dismiss")} onClick={() => setChip(null)}>×</button>
    </div>, document.body)}
    {lensOn && lens && createPortal(<div className="glass-lens" data-glass-lens-ring aria-hidden="true"
      style={{ left: `${lens.x - lensRadius}px`, top: `${lens.y - lensRadius}px`, width: `${lensRadius * 2}px`, height: `${lensRadius * 2}px` }} />, document.body)}
    {scrub && createPortal(<div className="glass-scrub" ref={scrubBox} tabIndex={-1} role="dialog" aria-label={t("Time scrub")} data-glass-scrub>
      <History size={15} aria-hidden="true" />
      <span data-glass-scrub-count>{t("{{marks}} marks · {{bubbles}} bubbles", { marks: scrub.marks, bubbles: scrub.bubbles })}</span>
      <input type="range" min={0} max={scrub.points.length - 1} value={scrubAim ?? scrub.index} aria-label={t("Glass history")}
        data-glass-scrub-range onChange={event => { setPlaying(false); scrubTo(Number(event.target.value)); }} />
      <output data-glass-scrub-at={`${scrub.index + 1}/${scrub.points.length}`}>{new Date(scrub.at).toLocaleTimeString()}</output>
      <button type="button" data-glass-scrub-play aria-pressed={playing} disabled={scrub.index >= scrub.points.length - 1}
        onClick={() => setPlaying(value => !value)}>{t(playing ? "Pause" : "Play")}</button>
      <button type="button" data-glass-scrub-now onClick={returnToNow}>{t("Return to now")}</button>
    </div>, document.body)}
    {summaryAsk && createPortal(<div className="glass-xray glass-study-find" ref={summaryBox} role="dialog" aria-modal="true" aria-label={t("Summarize the whole note?")} data-glass-summary-ask>
      <header role="none">
        <div><strong>{t("Summarize the whole note?")}</strong><span>{t("Nothing is selected. The note's text goes to {{agent}}, the AI agent you connected.", { agent: live?.owner ?? "" })}</span>
          {summaryCut && <span data-glass-summary-cut>{t("The note is too long for one ask: only its start goes to the AI.")}</span>}</div>
      </header>
      <footer>
        <button type="button" data-glass-summary-go title={t("The summary lands as an AI card at the top of the note. One Undo removes it.")} onClick={summarizeNote}>{t("Summarize note")}</button>
        <button type="button" data-glass-summary-cancel onClick={() => setSummaryAsk(undefined)}>{t("Cancel")}</button>
      </footer>
    </div>, document.body)}
    {findAsk && createPortal(<div className="glass-xray glass-study-find" ref={findBox} role="dialog" aria-modal="true" aria-label={t("Find videos and pictures online")} data-study-find>
      <header role="none">
        <div><strong>{t("Search online for these words?")}</strong><span>{t("Only these words leave this computer, never your note's sentences.")}</span></div>
      </header>
      <ul data-study-find-queries>{findAsk.queries.map(query => <li key={query}>{query}</li>)}</ul>
      <p className="glass-xray-meta">{t("Videos: YouTube search through yt-dlp. Pictures: Wikimedia Commons and Openverse.")}</p>
      <footer>
        <button type="button" data-study-find-go title={t("Search now; every find arrives as a draft with its source. One Undo removes them.")} onClick={() => void goFind()}>{t("Search online")}</button>
        <button type="button" data-study-find-cancel title={t("Close without going online")} onClick={() => setFindAsk(undefined)}>{t("Cancel")}</button>
      </footer>
    </div>, document.body)}
    {xray && createPortal(<div className="glass-xray" ref={xrayBox} role="dialog" aria-modal="true" aria-label={t("What the agent sees")} data-glass-xray>
      <header role="none">
        <div><strong>{xray.label}</strong><span>{t("{{kind}} · line {{line}}", { kind: t(elementKindName(xray.kind)), line: xray.bundle.element.line })}</span></div>
        <HelpButton topic="xray" />
        <button type="button" className="glass-xray-close" aria-label={t("Close X-ray")} data-glass-xray-close onClick={() => setXray(undefined)}>×</button>
      </header>
      <p className="glass-xray-meta" data-glass-xray-flags={xray.flags.length}>
        {xray.flags.length ? t("{{n}} identifiers redacted before any model call.", { n: xray.flags.length }) : t("No identifiers found.")}
      </p>
      <div className="glass-xray-body">
        <section><h2>{t("Page context")}</h2><pre>{xray.payload.text}</pre></section>
        <section data-glass-xray-payload><h2>{t("Sends to the agent")}</h2><pre>{payloadText(xray.payload)}</pre></section>
      </div>
    </div>, document.body)}
    {boardPicker && createPortal(<div className="board-picker-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setBoardPicker(false); }}>
      <section className="board-picker" ref={boardBox} tabIndex={-1} role="dialog" aria-modal="true" aria-label={t("Sketch")}>
        <header role="none"><h2>{t("Sketch")}</h2><button type="button" aria-label={t("Close Sketch")} title={t("Close Sketch")} onClick={() => setBoardPicker(false)}>×</button></header>
        <ul>{boards.map(board => <li key={board.id}><button type="button" data-board-open={board.id}
          onClick={() => { setBoardPicker(false); setBoardOpen({ id: board.id, name: board.name }); }}>{board.name}</button></li>)}</ul>
        <button type="button" className="board-picker-new" data-board-new onClick={() => void createBoard()}>{t("New sketch")}</button>
      </section>
    </div>, document.body)}
    {boardOpen && note && <Suspense fallback={<div className="board-loading board-loading-fixed" role="status">{t("Loading board…")}</div>}>
      <BoardView note={note} vault={vault} magnet={boardOpen.id} name={boardOpen.name} close={() => setBoardOpen(null)} />
    </Suspense>}
  </>;
}

// The calibration dialog: one drawn line, its real length, and the unit, which is never converted.
function ScaleDialog({ line, frame, close, apply }: {
  line: [Point2, Point2]; frame: [number, number]; close(): void;
  apply(length: number, unit: MeasureUnit, precision: MeasurePrecision): void;
}) {
  const [length, setLength] = useState("10");
  const [unit, setUnit] = useState<MeasureUnit>("mm");
  const [precision, setPrecision] = useState<MeasurePrecision>(1);
  const dialog = useRef<HTMLDivElement>(null);
  useDialogFocus(dialog, true, close, { modal: true });
  const pixels = Math.round(Math.hypot((line[1][0] - line[0][0]) * frame[0], (line[1][1] - line[0][1]) * frame[1]));
  const value = Number(length);
  const valid = Number.isFinite(value) && value > 0;
  return <div className="glass-dialog glass-scale-dialog" ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-label={t("Set image scale")} data-scale-dialog>
    <strong>{t("Set scale")}</strong>
    <p className="glass-dialog-hint">{t("Your line is {{pixels}}px on the glass. Type the real length it represents.", { pixels })}</p>
    <label>{t("Real length")}<input data-scale-length type="number" min="0.0001" step="any" value={length}
      onChange={event => setLength(event.target.value)} /></label>
    <label>{t("Unit")}<select data-scale-unit value={unit} onChange={event => setUnit(event.target.value as MeasureUnit)}>
      {measureUnits.map(name => <option key={name} value={name}>{name}</option>)}
    </select></label>
    <label>{t("Decimals")}<select data-scale-precision value={precision} onChange={event => setPrecision(Number(event.target.value) as MeasurePrecision)}>
      {measurePrecisions.map(count => <option key={count} value={count}>{count}</option>)}
    </select></label>
    <p className="glass-dialog-hint">{t("Changing the unit keeps the number: nothing is converted silently.")}</p>
    <div className="glass-dialog-row">
      <button type="button" data-scale-apply disabled={!valid} onClick={() => apply(value, unit, precision)}>{t("Use scale")}</button>
      <button type="button" data-scale-cancel onClick={close}>{t("Cancel")}</button>
    </div>
  </div>;
}

// Pick the two pictures for one compare card; swap lives on the card itself.
function CompareDialog({ images, selected, close, create }: {
  images: GlassImage[]; selected?: string; close(): void; create(left: string, right: string): void;
}) {
  const preferred = images.find(image => image.id === selected)?.id ?? images[0]?.id ?? "";
  const [left, setLeft] = useState(preferred);
  const [right, setRight] = useState(images.find(image => image.id !== preferred)?.id ?? "");
  const valid = images.length > 1 && !!left && !!right && left !== right;
  const dialog = useRef<HTMLDivElement>(null);
  useDialogFocus(dialog, true, close, { modal: true });
  return <div className="glass-dialog glass-compare-dialog" ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-label={t("Compare two images")} data-compare-dialog>
    <strong>{t("Compare")}</strong>
    <p className="glass-dialog-hint">{images.length < 2 ? t("Add at least two images to Glass before comparing (drop, paste, or use the Image tool).") : t("Both pictures stay local on the glass.")}</p>
    {images.length >= 2 && <>
      <label>{t("Before")}<select data-compare-left value={left} onChange={event => setLeft(event.target.value)}>
        {images.map(image => <option key={image.id} value={image.id}>{image.name}</option>)}
      </select></label>
      <label>{t("After")}<select data-compare-right value={right} onChange={event => setRight(event.target.value)}>
        {images.map(image => <option key={image.id} value={image.id}>{image.name}</option>)}
      </select></label>
    </>}
    <div className="glass-dialog-row">
      <button type="button" data-compare-create disabled={!valid} onClick={() => create(left, right)}>{t("Add compare")}</button>
      <button type="button" data-compare-cancel onClick={close}>{t("Cancel")}</button>
    </div>
  </div>;
}

// The jump chip names the far end: a page element's kind and words, or the mark itself.
function endName(end: ArrowMark["from"], list: readonly PageElement[], ends: ArrowEndContext,
  latest: { magnets: StickyNote[]; stickers: StickerMark[] }) {
  if (end.kind === "magnet") {
    const sticky = latest.magnets.find(item => item.id === end.magnet);
    if (sticky) return sticky.text.trim() ? snippet(sticky.text.trim()) : t("Sticky note");
    const sticker = latest.stickers.find(item => item.id === end.magnet);
    return sticker ? t(stickerName(sticker)) : t("Glass mark");
  }
  const line = ends.line(end.anchor);
  const candidates = line === null ? [] : list.filter(element => element.blockLine === line);
  const element = candidates.find(item => item.id === end.element) ?? candidates[0];
  return element ? `${elementKindName(element.kind)}: ${snippet(element.text)}` : t("Page element");
}
