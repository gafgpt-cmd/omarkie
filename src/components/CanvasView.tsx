import { RenderedHtml } from "./RenderedHtml";
import { createContext, lazy, memo, Suspense, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent as ReactDragEvent, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type RefObject } from "react";
import {
  Background, BaseEdge, ConnectionMode, Controls, Handle, MarkerType, MiniMap, NodeResizer, Panel, Position, ReactFlow, ReactFlowProvider,
  getBezierPath, useReactFlow,
  type Connection, type Edge, type EdgeProps, type EdgeChangeset, type FinalConnectionState, type Node, type NodeChange, type NodeChangeset, type NodeProps, type OnSelectionChangeParams, type Viewport,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { ArrowUpRight, BookOpen, CornerUpLeft, Eye, EyeOff, ExternalLink, FilePlus2, FileText, FolderOpen, Footprints, GitFork, Group, Image as ImageIcon, Link2, ListTree, Loader2, Minus, Network, PenLine, Pin, Play, Printer, Redo2, Save, Scale, Search, Shapes, Sparkles, SquareDashed, StickyNote, Trash2, Undo2, X } from "lucide-react";
import { boardChangedEvent, cardWords } from "../board/note-board";
import { pinInNote, playInNote } from "../board/note-requests";
import { answered, boardsChanged, guardBoard } from "../board/leave";
import { BoardModes } from "../board/BoardModes";
import { AddNotes } from "../board/AddNotes";
import { labelSpots, yarnPath } from "../board/edge-labels";
import { BoardStudyPlan, type StudyPlanTools } from "../board/BoardStudyPlan";
import { addNotes, noteElsewhere, notesOnBoard, readyToOpen, refreshNotes, type NoteText } from "../board/board-notes";
import { ChainPlace, NoteHead, noteTitle, NoteToggle } from "../board/NoteHead";
import { overScraps, ScrapsPanel } from "../board/ScrapsPanel";
import {
  addScrap, allOpen, boardLedger, boardMatches, canScrap, chainOrder, closedNote, closedSize, closeNote, fromScraps, isOpenNote, isScrap, linkParts, moveCards, nearestSides, noteOf, openNote as openHere, readScraps, resizeCard,
  scrapCards, settleBoard, settleInNote, shownCard, tidyBoard, toScraps, travellers, withoutScraps,
} from "../../shared/board-notes.mjs";
import { bringBack, partKeys, takenOff, takeOff } from "../../shared/board-off.mjs";
import { boardFileForNote } from "./explode/explode-canvas";
import type { SketchHandle } from "./SketchCard";
import { formatTime } from "../glass/timeline-model";
import {
  addNode, canvasEdges, canvasHistory, canvasIds, canvasLimits, canvasNodes, canvasSubpath, commitCanvas, groupNodes,
  locateSubpath, newCanvasId, parseCanvas, redoCanvas, serializeCanvas, snapToGrid, undoCanvas, updateEdge, updateNode,
  type CanvasInspection, type CanvasEdge, type CanvasIssue, type CanvasNode, type CanvasSide, type JsonCanvas,
} from "../../shared/json-canvas.mjs";
import { clipSource, quoteLine, type ClipSource } from "../../shared/papercut.mjs";
import { boardLayerIds, cardLayer, cardLink } from "../../shared/board-links.mjs";
import { boardOutline } from "../../shared/board-outline.mjs";
import {
  captionKey, cardKind, edgeRelation, edgeWeight, followString, imageFile, inkSvg, kindKey, pinKey, pinned, relationKey, weightKey,
  type BoardRelation, type StringDirection,
} from "../../shared/board-powers.mjs";
import { glassLayerNames } from "../../shared/glass-layers.mjs";
import { findBlock } from "../../shared/block-ids.mjs";
import { blockNotice } from "../editor/blockNotice";
import { host } from "../host";
import { fromPromise } from "xstate";
import { busyTaskMachine } from "../machines/busy-task";
import { useMachineActor } from "../machines/use-actor";
import { t } from "../i18n";
import { renderMarkdown } from "../editor/markdown";
import type { CanvasBoard, CanvasNote } from "../types";
import { openSpot, placeStudySheet, studySource, type Rect, type StudySnapshot } from "./study-canvas";
import "./board.css";
import "./canvas.css";
import "../board/board-chain.css";
import { HelpButton } from "./HelpButton";

type Card = Node<{ node: CanvasNode; place?: string }>;
type NoteState = { loading?: boolean; text?: string; missing?: boolean; error?: string };
type ParsedBoard = CanvasInspection & { canvas: JsonCanvas };
type Status = "loading" | "ready" | "saving" | "saved" | "error";
// note: open that note's own board (made on first use). last: reopen the board used last in this folder;
// without note, file or last the picker opens.
export interface CanvasRequest { note?: string; file?: string; last?: boolean; clips?: CanvasNode[]; study?: StudySnapshot; focusId?: string; trigger?: HTMLButtonElement; at: number;
  // filling: the note's page is putting its parts on the board, which waits; line is where in the note to look.
  // problem: why the board opened as it was saved.
  filling?: true; line?: number; problem?: string }
export interface CanvasViewProps {
  vault: string;
  request: CanvasRequest;
  close(): void;
  // focus: the Glass element to select once the note is open.
  openNote(file: string, line: number, focus?: string): void;
  askTutor?(text: string): void;
  studyPlan?: StudyPlanTools;
  // The folder's notes, by path in it, for Add notes.
  folderNotes: string[];
  // The note being read, its own board, and its board pulled apart to read.
  note?: string; openNoteBoard?(): void; read?(): void;
}
const layerName = (layer: string) => t(layer === "text" ? "Note text" : glassLayerNames[layer] ?? layer);
const hiddenKey = (vault: string, file: string) => `omarkie-canvas-hidden:${vault}:${file}`;
// The Corcho skin and follow mode are how this device shows boards; the files never change with them.
const skinKey = "omarkie-canvas-skin", followKey = "omarkie-canvas-follow";
const SketchCard = lazy(() => import("./SketchCard"));
// Paper on cork sits a little crooked, the same way every time for the same card.
const tilt = (id: string) => { let hash = 0; for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) | 0; return `${((Math.abs(hash) % 5) - 2) * 0.7}deg`; };
interface Look { dim?: ReadonlySet<string> | null; playing?: string; corcho?: boolean; places?: ReadonlyMap<string, string>; linking?: string }
const arrowKeys: Record<string, StringDirection> = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" };
const relationName = (relation: BoardRelation) => t(relation === "supports" ? "Supports" : "Contradicts");

const known = new Set(["text", "file", "link", "group"]);
const presets: Record<string, string> = { "1": "var(--canvas-red)", "2": "var(--canvas-orange)", "3": "var(--canvas-yellow)", "4": "var(--canvas-green)", "5": "var(--canvas-cyan)", "6": "var(--canvas-purple)" };
const tint = (color: unknown) => typeof color === "string" ? presets[color] ?? color : undefined;
const sides: [CanvasSide, Position][] = [["top", Position.Top], ["right", Position.Right], ["bottom", Position.Bottom], ["left", Position.Left]];
const noteFile = /\.(md|markdown|mdown)$/i;
const editable = (target: EventTarget | null) => target instanceof HTMLElement && !!target.closest("input,textarea,select,[contenteditable='true']");
const viewportKey = (vault: string, file: string) => `omarkie-canvas-viewport:${vault}:${file}`;
// A group's title sits above its box, outside the bounds React Flow fits.
const groupTitle = 24;
const fitPadding = { top: 36, right: 24, bottom: 64, left: 24 };
export const lastBoardKey = (vault: string) => `omarkie-canvas-last:${vault}`;
const compactHeight = 100;
// Card text stays readable when a board opens; Fit still shows the whole board.
const readableZoom = 0.75;
const finite = (node: CanvasNode) => [node.x, node.y, node.width, node.height].every(Number.isFinite);

const localImage = "omarkie-asset://local/board/";
const noPictures: Record<string, string> = {};

// Card bodies render through the note renderer, then lose every media element: a board never fetches. Pictures of
// the notes folder come back as the data URLs the host read; until then, and for any other, their words stand in.
function cardHtml(markdown: string, pictures = noPictures, wanted?: Set<string>) {
  const body = new DOMParser().parseFromString(renderMarkdown(markdown, "board"), "text/html").body;
  for (const element of body.querySelectorAll("img")) {
    const src = element.getAttribute("src") ?? "";
    let source = "";
    try { if (src.startsWith(localImage)) source = decodeURIComponent(decodeURIComponent(src.slice(localImage.length))); } catch { source = ""; }
    if (source) wanted?.add(source);
    // The note renderer gives a JPEG a srcset of asset URLs, which wins over src and names no file for a board.
    if (source && pictures[source]) {
      element.removeAttribute("srcset");
      element.removeAttribute("sizes");
      element.setAttribute("src", pictures[source]);
    } else element.replaceWith(document.createTextNode(element.getAttribute("alt") || ""));
  }
  for (const element of body.querySelectorAll("iframe,video,audio,source,object,embed,link,style,script")) element.remove();
  return body.innerHTML;
}

// hidden: the layers filtered off the board; their cards and connections stay in the file.
// look: search dims the cards that do not match; Play marks the card on stage. A pinned card does not move.
function flowNodes(canvas: JsonCanvas, selected: Set<string>, readOnly: boolean, hidden: ReadonlySet<string> = new Set(), look: Look = {}): Card[] {
  return canvasNodes(canvas).filter(node => finite(node) && !isScrap(node)).map(node => {
    const kind = cardKind(node), held = pinned(node), place = look.places?.get(node.id);
    const classes = [node.type === "group" ? "canvas-flow-group" : "", kind ? `canvas-kind-${kind}` : "", held ? "canvas-pinned" : "",
      look.dim && !look.dim.has(node.id) ? "canvas-dim" : "", look.playing === node.id ? "canvas-on-stage" : "",
      isOpenNote(node) ? "board-open-note" : closedNote(node) ? "board-closed-note" : "", look.linking === node.id ? "board-link-from" : ""].filter(Boolean).join(" ");
    return {
      id: node.id, type: !known.has(node.type) ? "unknown" : node.type === "file" && imageFile.test(String(node.file)) ? "picture" : node.type,
      position: { x: node.x, y: node.y }, width: node.width, height: node.height,
      hidden: hidden.has(cardLayer(node) ?? ""),
      data: { node, place }, selected: selected.has(node.id), draggable: !readOnly && !held, connectable: !readOnly, deletable: !readOnly,
      className: classes || undefined, ariaLabel: cardLabel(node), style: node.type === "group" ? undefined : { "--tilt": tilt(node.id) } as React.CSSProperties,
      // Groups paint beneath every card, as in Obsidian, so a new group never covers a card outside it.
      zIndex: node.type === "group" ? -1 : undefined,
    };
  });
}

function cardLabel(node: CanvasNode) {
  if (node.type === "text") return t("Text card: {{text}}", { text: String(node.text ?? "").replace(/\s+/g, " ").slice(0, 80) });
  if (node.type === "file" && imageFile.test(String(node.file))) {
    const kind = cardKind(node);
    return t(kind === "ink" ? "Ink: {{file}}" : kind === "sketch" ? "Sketch card: {{file}}" : "Photo card: {{file}}", { file: String(node[captionKey] || node.file) });
  }
  if (node.type === "file") return t("Note card: {{file}}", { file: `${node.file}${node.subpath ?? ""}` });
  if (node.type === "link") return t("Link card: {{url}}", { url: String(node.url) });
  if (isOpenNote(node)) return t("Open note: {{file}}", { file: noteOf(node)! });
  if (node.type === "group") return t("Group: {{label}}", { label: String(node.label ?? "") });
  return t("Card Omarkie cannot show: {{type}}", { type: String(node.type) });
}

// A typed string says how two cards relate; its weight is how strongly, drawn as thickness. Corcho draws yarn.
function flowEdges(canvas: JsonCanvas, selected: Set<string>, corcho = false): Edge[] {
  const byId = new Map(canvasNodes(canvas).filter(node => !isScrap(node)).map(node => [node.id, node]));
  const labelOf = (edge: CanvasEdge) => { const relation = edgeRelation(edge); return typeof edge.label === "string" ? edge.label : relation ? relationName(relation) : undefined; };
  const spots = labelSpots(canvas, labelOf, corcho);
  return canvasEdges(canvas).flatMap(edge => {
    const from = byId.get(edge.fromNode), to = byId.get(edge.toNode);
    if (!from || !to || !finite(from) || !finite(to)) return [];
    const [fromSide, toSide] = nearestSides(from, to);
    const relation = edgeRelation(edge), weight = edgeWeight(edge);
    const color = tint(edge.color) ?? (relation === "contradicts" ? "var(--canvas-red)" : relation === "supports" ? "var(--canvas-green)" : corcho ? "var(--canvas-yarn)" : undefined);
    const marker = { type: MarkerType.ArrowClosed, width: 18, height: 18, ...(color ? { color } : {}) };
    return [{
      id: edge.id, source: edge.fromNode, target: edge.toNode, sourceHandle: edge.fromSide ?? fromSide, targetHandle: edge.toSide ?? toSide,
      label: labelOf(edge), selected: selected.has(edge.id),
      markerEnd: edge.toEnd === "none" ? undefined : marker, markerStart: edge.fromEnd === "arrow" ? marker : undefined,
      type: corcho ? "yarn" : undefined, className: relation ? `canvas-edge-${relation}` : undefined,
      style: color || weight > 1 ? { ...(color ? { stroke: color } : {}), ...(weight > 1 ? { strokeWidth: 1 + weight } : {}) } : undefined,
      data: { weight, lift: spots.get(edge.id)?.lift ?? 0 },
    }];
  });
}

function YarnEdge({ id, sourceX, sourceY, targetX, targetY, markerEnd, markerStart, style, label, selected, data }: EdgeProps) {
  const [path, x, y] = yarnPath({ x: sourceX, y: sourceY }, { x: targetX, y: targetY });
  return <BaseEdge id={id} path={path} markerEnd={markerEnd} markerStart={markerStart}
    style={style} className={`canvas-yarn${selected ? " selected" : ""}`} label={label} labelX={x} labelY={y + Number(data?.lift ?? 0)} />;
}
function PlainEdge({ id, sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition, markerEnd, markerStart, style, label, data }: EdgeProps) {
  const [path, x, y] = getBezierPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition });
  return <BaseEdge id={id} path={path} markerEnd={markerEnd} markerStart={markerStart} style={style} label={label} labelX={x} labelY={y + Number(data?.lift ?? 0)} />;
}
const edgeTypes = { default: PlainEdge, yarn: YarnEdge };
const noneUnsourced: ReadonlySet<string> = new Set();

interface CardContext {
  readOnly: boolean;
  editing: string | null;
  notes: Record<string, NoteState>;
  edit(id: string | null): void;
  commitText(id: string, key: "text" | "label" | "caption", value: string): void;
  // Picture previews by vault path, read once through the host as data URLs.
  pictures: Record<string, { url?: string; missing?: boolean; error?: string }>;
  editSketch(id: string): void;
  relink(id: string): void;
  openOutside(file: string): void;
  togglePin(id: string): void;
  // Claim cards with nothing to back them, while the ledger is open.
  unsourced: ReadonlySet<string>;
  leave(id: string, text: string): void;
  resizeStart(): void;
  resized(id: string, rect: { x: number; y: number; width: number; height: number }): void;
  openFile(file: string, subpath?: string): void;
  openSource(node: CanvasNode): void;
  openStudySource(file: string): void;
  openLink(node: CanvasNode): void;
  playLink(node: CanvasNode): void;
  pinLink(node: CanvasNode): void;
  // Opens a note into its parts where it sits, or closes it.
  toggleNote(id: string): void;
  // Cards whose Glass element was deleted in the note.
  gone: ReadonlySet<string>;
}
const Cards = createContext<CardContext | null>(null);
const useCards = () => useContext(Cards)!;

function Handles() {
  return <>{sides.map(([side, position]) => <Handle key={side} id={side} type="source" position={position} className="canvas-handle" />)}</>;
}

function Resizer({ id, selected }: { id: string; selected: boolean }) {
  const cards = useCards();
  if (cards.readOnly) return null;
  return <NodeResizer isVisible={selected} minWidth={canvasLimits.minSize} minHeight={canvasLimits.minSize} onResizeStart={cards.resizeStart}
    onResizeEnd={(_, rect) => cards.resized(id, rect)} lineClassName="canvas-resize-line" handleClassName="canvas-resize-handle" />;
}

// Text edits happen in place; Escape restores the card, leaving the textarea commits one change.
function Editor({ id, value, field, multiline }: { id: string; value: string; field: "text" | "label" | "caption"; multiline: boolean }) {
  const cards = useCards();
  const cancelled = useRef(false);
  const finish = (text: string) => {
    cards.edit(null);
    if (!cancelled.current && text !== value) cards.commitText(id, field, text);
    cards.leave(id, cancelled.current ? value : text);
  };
  const props = {
    className: "canvas-editor nodrag nowheel nopan", defaultValue: value, autoFocus: true, "aria-label": field === "text" ? t("Card text") : field === "caption" ? t("Caption") : t("Group name"),
    onBlur: (event: { currentTarget: { value: string } }) => finish(event.currentTarget.value),
    onKeyDown: (event: ReactKeyboardEvent<HTMLTextAreaElement | HTMLInputElement>) => {
      event.stopPropagation();
      if (event.key === "Escape") { cancelled.current = true; event.currentTarget.blur(); }
      else if (event.key === "Enter" && (!multiline || event.metaKey || event.ctrlKey)) { event.preventDefault(); event.currentTarget.blur(); }
    },
  };
  return multiline ? <textarea {...props} /> : <input {...props} />;
}

const inert = (event: ReactMouseEvent) => { if ((event.target as HTMLElement).closest("a")) event.preventDefault(); };

// The host finds a picture named in note text the way the editor does.
async function notePicture(reference: string, note: string | undefined) {
  return (await host.canvas!({ action: "embed", reference, note }).catch(() => undefined))?.url;
}

function Markdown({ text, note, study }: { text: string; note?: string; study?: boolean }) {
  const [pictures, setPictures] = useState(noPictures);
  const { html, wanted } = useMemo(() => {
    const found = new Set<string>();
    return { html: cardHtml(text, pictures, found), wanted: [...found].join("\n") };
  }, [text, pictures]);
  useEffect(() => {
    for (const source of wanted ? wanted.split("\n") : [])
      void notePicture(source, note).then(url => { if (url) setPictures(current => ({ ...current, [source]: url })); });
  }, [wanted, note]);
  // Only a body that scrolls keeps the wheel; over any other card the wheel zooms the board.
  const body = useRef<HTMLElement>(null), [scrolls, setScrolls] = useState(false);
  useLayoutEffect(() => {
    const element = body.current;
    if (!element) return;
    // Measured only by the observer, which first runs once every card is in place: measured here, each card of an
    // opening board made the browser lay out the whole page again.
    const observer = new ResizeObserver(() => setScrolls(element.scrollHeight > element.clientHeight + 1 || element.scrollWidth > element.clientWidth + 1));
    observer.observe(element);
    return () => observer.disconnect();
  }, [html]);
  return <RenderedHtml ref={body} className={`canvas-markdown${scrolls ? " nowheel" : ""}${study ? " canvas-study-body" : ""}`} tabIndex={0}
    aria-label={study ? t("Estudio") : undefined} role={study ? "region" : undefined}
    onKeyDown={event => {
      const body = event.currentTarget;
      if (/^(Arrow|Page|Home$|End$)/.test(event.key) && (study || body.scrollHeight > body.clientHeight || body.scrollWidth > body.clientWidth)) event.stopPropagation();
    }} onClick={inert} html={html} />;
}

const TextCard = memo(function TextCard({ id, data, selected }: NodeProps<Card>) {
  const cards = useCards();
  const node = data.node as CanvasNode & { text: string };
  const source = clipSource(node);
  const sheet = studySource(node), link = cardLink(node);
  const moved = source && sourceMoved(source, cards.notes[source.file]);
  // A short snapshot (Explode lays one out per paragraph) keeps its whole height for the text; its source button floats in the corner.
  const compact = !!source && node.height < compactHeight;
  const sticky = cardKind(node) === "sticky";
  return <div className={`canvas-card canvas-text${compact ? " canvas-compact" : ""}${source ? " canvas-clipping" : ""}`} style={{ "--card": tint(node.color) } as React.CSSProperties}
    onDoubleClick={event => { if (!cards.readOnly && !(sheet && (event.target as HTMLElement).closest("button"))) cards.edit(id); }}>
    {!sticky && <Resizer id={id} selected={selected} />}
    <PinHead node={node} /><ChainPlace place={data.place} />
    {cards.unsourced.has(id) && <span className="canvas-chip canvas-chip-warning canvas-no-source" role="status" title={t("This claim has no source: add a clip, a citation or a link.")}>{t("No source")}</span>}
    {source && <div className="canvas-card-kind">
      {!compact && <span className="canvas-chip">{t("Snapshot")}</span>}
      {moved && <span className="canvas-chip canvas-chip-warning" role="status">{t("Source moved")}</span>}
      <button type="button" className="canvas-card-action nodrag" onClick={() => cards.openSource(node)} aria-label={t("Jump to source")} title={t("Jump to source")}><BookOpen size={13} /></button>
    </div>}
    {!source && link && <div className="canvas-card-kind" data-canvas-link={link.kind}>
      <span className="canvas-chip" title={t("From the {{layer}} layer of {{note}}", { layer: layerName(link.layer), note: link.file })}>{layerName(link.layer)}</span>
      {cards.gone.has(id) && <span className="canvas-chip canvas-chip-warning" role="status" title={t("Deleted from the note. This card stays on the board until you delete it here.")}>{t("Gone from note")}</span>}
      {link.timeline && link.time !== undefined && <button type="button" className="canvas-chip canvas-chip-play nodrag" data-canvas-play={link.time} onClick={() => cards.playLink(node)}
        title={t("Play in the note from {{time}}", { time: formatTime(link.time) })}><Play size={11} aria-hidden="true" /> {formatTime(link.time)}</button>}
      {!cards.gone.has(id) && <button type="button" className="canvas-card-action nodrag" data-canvas-pin={id} onClick={() => cards.pinLink(node)} aria-label={t("Pin to note")}
        title={t("Pin to note: a sticky on its line in the note, linked back to this card")}><Pin size={13} /></button>}
      <button type="button" className="canvas-card-action nodrag" onClick={() => cards.openLink(node)} aria-label={t("Jump to source")} title={t("Jump to source")}><BookOpen size={13} /></button>
    </div>}
    {sheet && <div className="canvas-card-kind">
      <span className="canvas-chip">{t("Estudio")}</span>
      <span className="canvas-file-name" title={sheet}>{sheet.split("/").at(-1)}</span>
      <button type="button" className="canvas-card-action nodrag" aria-label={t("Open note")} title={t("Open note")}
        onClick={() => cards.openStudySource(sheet)}><BookOpen size={13} /></button>
    </div>}
    {cards.editing === id ? <Editor id={id} value={node.text} field="text" multiline /> : <Markdown text={node.text} note={link?.file ?? source?.file} study={!!sheet} />}
    <Handles />
  </div>;
});

function sourceMoved(source: ClipSource, note?: NoteState) {
  if (!note || note.loading) return false;
  if (note.missing || note.text === undefined) return true;
  return quoteLine(note.text, source) === null;
}

// Why a card's subpath shows or opens nothing.
function subpathNotice(file: string, text: string, subpath: string) {
  return subpath.startsWith("#^") ? blockNotice(subpath.slice(2), file.split("/").pop()!, findBlock(text, subpath.slice(1)).matches) : t("Heading not found in note");
}

const FileCard = memo(function FileCard({ id, data, selected }: NodeProps<Card>) {
  const cards = useCards();
  const node = data.node as CanvasNode & { file: string; subpath?: string };
  const note = cards.notes[node.file];
  const markdown = noteFile.test(node.file), closed = closedNote(node);
  if (closed) return <div className="canvas-card canvas-file" style={{ "--card": tint(node.color) } as React.CSSProperties}>
    <PinHead node={node} /><ChainPlace place={data.place} />
    <NoteHead file={node.file} open={false} toggle={cards.readOnly ? undefined : () => cards.toggleNote(id)} page={() => cards.openFile(node.file)} />
    {note?.text !== undefined && Number(node.height) > closedSize.height ? <Markdown text={note.text} note={node.file} />
      : <p className="board-note-parts">{t("{{count}} parts", { count: closed.nodes.length })}</p>}
    <Handles />
  </div>;
  const section = note?.text !== undefined ? canvasSubpath(note.text, node.subpath) : undefined;
  const name = node.file.split("/").pop()!.replace(noteFile, "");
  return <div className="canvas-card canvas-file" style={{ "--card": tint(node.color) } as React.CSSProperties}>
    <Resizer id={id} selected={selected} /><PinHead node={node} /><ChainPlace place={data.place} />
    <div className="canvas-card-kind">
      {!cards.readOnly && markdown && node.subpath === undefined && note?.text !== undefined ? <NoteToggle open={false} press={() => cards.toggleNote(id)} /> : <FileText size={13} aria-hidden="true" />}
      <span className="canvas-file-name" title={node.file}>{name}{node.subpath && <em>{node.subpath.replace(/^#\^?/, " › ").replaceAll("#", " › ")}</em>}</span>
      <span className="canvas-chip">{t("Live")}</span>
      {markdown && !note?.missing && <button type="button" className="canvas-card-action nodrag" onClick={() => cards.openFile(node.file, node.subpath)} aria-label={t("Open note")} title={t("Open note")}><ExternalLink size={13} /></button>}
    </div>
    {!markdown ? <div className="canvas-card-state">{t("Preview not available for this file.")}
        {/\.pdf$/i.test(node.file) && <button type="button" className="canvas-card-button nodrag" onClick={() => cards.openOutside(node.file)}>{t("Open file")}</button>}</div>
      : !note || note.loading ? <p className="canvas-card-state"><Loader2 size={13} className="board-spin" /> {t("Loading note…")}</p>
      : note.missing ? <div className="canvas-card-state canvas-card-warning" role="status">{t("Note not found")}<Relink id={id} /></div>
      : note.error ? <p className="canvas-card-state canvas-card-warning">{t(note.error)}</p>
      : section === null ? <p className="canvas-card-state canvas-card-warning" role="status">{subpathNotice(node.file, note.text!, node.subpath!)}</p>
      : <Markdown text={section ?? ""} note={node.file} />}
    <Handles />
  </div>;
});

const LinkCard = memo(function LinkCard({ id, data, selected }: NodeProps<Card>) {
  const node = data.node as CanvasNode & { url: string };
  let label = node.url;
  if (URL.canParse(node.url)) label = new URL(node.url).host || node.url;
  return <div className="canvas-card canvas-link" style={{ "--card": tint(node.color) } as React.CSSProperties}>
    <Resizer id={id} selected={selected} /><PinHead node={node} /><ChainPlace place={data.place} />
    <div className="canvas-card-kind"><Link2 size={13} aria-hidden="true" /><span className="canvas-file-name">{label}</span>
      <button type="button" className="canvas-card-action nodrag" onClick={() => void host.openLink(node.url)} aria-label={t("Open link")} title={t("Open link")}><ExternalLink size={13} /></button>
    </div>
    <p className="canvas-url">{node.url}</p>
    <Handles />
  </div>;
});

function Relink({ id }: { id: string }) {
  const cards = useCards();
  return cards.readOnly ? null : <button type="button" className="canvas-card-button nodrag" onClick={() => cards.relink(id)}>{t("Choose file")}</button>;
}

// A pinned card shows its pin; pressing the pin lets the card go again.
function PinHead({ node }: { node: CanvasNode }) {
  const cards = useCards();
  if (!pinned(node)) return null;
  return <button type="button" className="canvas-pin nodrag" aria-label={t("Unpin card")} title={t("Pinned: it stays put. Press to unpin.")}
    disabled={cards.readOnly} onClick={() => cards.togglePin(node.id)}><Pin size={13} aria-hidden="true" /></button>;
}

// Ink, sketch and photo cards are file cards pointing at a picture beside the board, as Obsidian shows them.
const PictureCard = memo(function PictureCard({ id, data, selected }: NodeProps<Card>) {
  const cards = useCards();
  const node = data.node as CanvasNode & { file: string };
  const kind = cardKind(node) ?? "photo", picture = cards.pictures[node.file];
  const caption = typeof node[captionKey] === "string" ? node[captionKey] as string : "";
  return <div className={`canvas-card canvas-picture canvas-picture-${kind}`} data-canvas-picture={kind}
    onDoubleClick={() => { if (cards.readOnly) return; if (kind === "sketch") cards.editSketch(id); else if (kind === "photo") cards.edit(id); }}>
    <Resizer id={id} selected={selected} />
    <PinHead node={node} /><ChainPlace place={data.place} />
    <div className="canvas-picture-frame">
      {picture?.url ? <img src={picture.url} alt={caption || node.file.split("/").pop()} draggable={false} />
        : picture?.missing ? <div className="canvas-card-state canvas-card-warning" role="status">{t("Picture not found")}<Relink id={id} /></div>
        : picture?.error ? <p className="canvas-card-state canvas-card-warning">{t(picture.error)}</p>
        : <p className="canvas-card-state"><Loader2 size={13} className="board-spin" /></p>}
    </div>
    {kind === "photo" && (cards.editing === id ? <Editor id={id} value={caption} field="caption" multiline={false} />
      : <p className={`canvas-caption${caption ? "" : " canvas-muted"}`}>{caption || t("Double-click to add a caption")}</p>)}
    <Handles />
  </div>;
});

const GroupCard = memo(function GroupCard({ id, data, selected }: NodeProps<Card>) {
  const cards = useCards();
  const node = data.node as CanvasNode & { label?: string }, note = isOpenNote(node) ? noteOf(node) : undefined;
  if (note) return <div className="canvas-group board-note" style={{ "--card": tint(node.color) } as React.CSSProperties}>
    <Resizer id={id} selected={selected} /><ChainPlace place={data.place} />
    <NoteHead file={note} open toggle={cards.readOnly ? undefined : () => cards.toggleNote(id)} page={() => cards.openFile(note)} />
    <Handles />
  </div>;
  return <div className="canvas-group" style={{ "--card": tint(node.color) } as React.CSSProperties}>
    <Resizer id={id} selected={selected} />
    <div className="canvas-group-label" onDoubleClick={() => !cards.readOnly && cards.edit(id)}>
      {cards.editing === id ? <Editor id={id} value={node.label ?? ""} field="label" multiline={false} /> : node.label || <span className="canvas-muted">{t("Group")}</span>}
    </div>
    <Handles />
  </div>;
});

function UnknownCard({ data }: NodeProps<Card>) {
  return <div className="canvas-card canvas-unknown"><p className="canvas-card-state canvas-card-warning">{t("Omarkie cannot show “{{type}}” cards yet. It is kept as is.", { type: String(data.node.type) })}</p></div>;
}

const nodeTypes = { text: TextCard, file: FileCard, picture: PictureCard, link: LinkCard, group: GroupCard, unknown: UnknownCard };

const boardOpenDeadline = 10_000;
function errorText(error: unknown) { return t((error as Error)?.message || "Not saved"); }

function studyOpening(parsed: ParsedBoard, study?: StudySnapshot) {
  const canvas = readScraps(parsed.canvas), history = canvasHistory(canvas);
  if (!study) return { history };
  if (!parsed.editable) return { history, error: t("This board is read-only; the study sheet was not added.") };
  try {
    const placed = placeStudySheet(canvas, study);
    return { history: commitCanvas(history, placed.canvas), id: placed.id };
  } catch (error) { return { history, error: errorText(error) }; }
}

const tabbable = 'input:not([disabled]),textarea:not([disabled]),select:not([disabled]),button:not([disabled]),summary,a[href],[tabindex]';
// The picker and the board are modal: Tab and Shift+Tab wrap inside them, as in Dialog.tsx.
function useTabTrap(root: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const keyboard = (event: KeyboardEvent) => {
      const element = root.current;
      if (event.key !== "Tab" || !element) return;
      const controls = [...element.querySelectorAll<HTMLElement>(tabbable)].filter(control => control.tabIndex >= 0 && control.getClientRects().length > 0 && getComputedStyle(control).visibility === "visible");
      const first = controls[0] ?? element, last = controls.at(-1) ?? element, outside = !element.contains(document.activeElement);
      if (event.shiftKey && (outside || document.activeElement === first)) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && (outside || document.activeElement === last)) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", keyboard, true);
    return () => document.removeEventListener("keydown", keyboard, true);
  }, [root]);
}

// Taken off, these are kept for Bring back; an open note leaves as the closed one it would be.
const staysOff = (node: CanvasNode) => isOpenNote(node) || partKeys(node).length > 0;

// While a link waits for its second card, a card's own buttons still work: a note opens to reach the part inside it.
const onControl = (target: EventTarget | null) => target instanceof Element && !!target.closest("button,input,textarea");

// The board as Play shows it: a closed note opens for the step on one of its parts. The board itself is unchanged.
function staged(canvas: JsonCanvas, id: string | undefined) {
  const holder = id === undefined ? undefined : shownCard(canvas, id);
  return holder && holder.id !== id ? openHere(canvas, holder.id, { reading: true }) : canvas;
}

// Each linked card's number; a closed note carries the numbers of the parts inside it.
function chainPlaces(canvas: JsonCanvas, order: string[]) {
  const at = new Map(order.map((id, index) => [id, String(index + 1)]));
  for (const node of canvasNodes(canvas)) {
    const inside = closedNote(node)?.nodes.flatMap(part => at.has(part.id) ? [Number(at.get(part.id))] : []).sort((a, b) => a - b);
    if (inside?.length) at.set(node.id, [...(at.has(node.id) ? [Number(at.get(node.id))] : []), ...inside].join(", "));
  }
  return at;
}

// The pen over the board: each stroke is drawn live on screen, then handed over in board units.
function InkOverlay({ arrow, toFlow, done }: { arrow: boolean; toFlow(point: { x: number; y: number }): { x: number; y: number }; done(points: number[][], arrow: boolean): void }) {
  const [line, setLine] = useState<number[][]>([]);
  const stroke = useRef<{ screen: number[][]; board: number[][]; pointer: number } | null>(null);
  const local = (event: React.PointerEvent<HTMLDivElement>) => { const box = event.currentTarget.getBoundingClientRect(); return [event.clientX - box.left, event.clientY - box.top]; };
  const add = (event: React.PointerEvent<HTMLDivElement>) => {
    const current = stroke.current;
    if (!current || current.pointer !== event.pointerId) return;
    const at = toFlow({ x: event.clientX, y: event.clientY }), pressure = event.pointerType === "mouse" ? 0.5 : event.pressure || 0.5;
    current.screen.push(local(event));
    current.board.push([at.x, at.y, pressure]);
    setLine([...current.screen]);
  };
  return <div className="canvas-ink-overlay" data-ink-tool={arrow ? "arrow" : "pen"} role="application" aria-label={t(arrow ? "Drawing a free arrow. Escape stops." : "Drawing with the pen. Escape stops.")}
    onPointerDown={event => { if (event.button !== 0) return; event.currentTarget.setPointerCapture(event.pointerId); stroke.current = { screen: [], board: [], pointer: event.pointerId }; add(event); }}
    onPointerMove={add}
    onPointerUp={event => {
      const current = stroke.current;
      if (!current || current.pointer !== event.pointerId) return;
      add(event);
      stroke.current = null;
      setLine([]);
      const [first] = current.board, last = current.board.at(-1)!;
      if (current.board.length > 1 && Math.hypot(last[0] - first[0], last[1] - first[1]) + current.board.length > 3) done(current.board, arrow);
    }}
    onPointerCancel={() => { stroke.current = null; setLine([]); }}>
    {line.length > 1 && <svg aria-hidden="true"><polyline points={(arrow ? [line[0], line.at(-1)!] : line).map(point => point.join(",")).join(" ")} /></svg>}
  </div>;
}

function Board({board: initial, parsed, vault, folderNotes, clips, study, focusId, problem = "", close, showAll, read, openNote, askTutor, studyPlan }: { studyPlan?: StudyPlanTools; board: CanvasBoard; parsed: ParsedBoard; vault: string; folderNotes: string[]; clips?: CanvasNode[]; study?: StudySnapshot; focusId?: string; problem?: string; close(): void; showAll(): void; read?(): void; openNote(file: string, line: number, focus?: string): void; askTutor?(text: string): void }) {
  // A note board in the store home is read and saved there; a copy of it lands there too.
  const where = useMemo(() => initial.home ? { home: true } : {}, [initial.home]);
  const flow = useReactFlow(), backdrop = useRef<HTMLDivElement>(null), shell = useRef<HTMLElement>(null);
  useTabTrap(backdrop);
  // Focus starts on the board, so Escape closes it and Tab walks its controls.
  useLayoutEffect(() => { if (!shell.current?.contains(document.activeElement)) shell.current?.focus({ preventScroll: true }); }, []);
  const [meta, setMeta] = useState({ file: initial.file, name: initial.name, hash: initial.hash });
  const [issues, setIssues] = useState<CanvasIssue[]>(parsed.issues);
  const readOnly = !parsed.editable || issues.some(issue => issue.kind !== "dangling-edge");
  const [opening] = useState(() => studyOpening(parsed, study));
  const explicitFocus = focusId ? shownCard(opening.history.canvas, focusId)?.id : undefined;
  const focusTarget = explicitFocus ?? opening.id;
  const [history, setHistory] = useState(opening.history);
  const historyRef = useRef(history), metaRef = useRef(meta);
  const [planning, setPlanning] = useState(false);
  const [lastSaved, setLastSaved] = useState(parsed.canvas);
  const saved = useRef<JsonCanvas>(parsed.canvas);
  const selection = useRef<string[]>(explicitFocus ? [explicitFocus] : []);
  const [selected, setSelected] = useState<string[]>(() => explicitFocus ? [explicitFocus] : []);
  const [selectedEdges, setSelectedEdges] = useState<string[]>([]);
  // Layers filtered off this board, kept per board on this device.
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => {
    try { const value = JSON.parse(localStorage.getItem(hiddenKey(vault, initial.file)) || "[]"); return new Set(Array.isArray(value) ? value.filter(layer => boardLayerIds.includes(layer)) : []); }
    catch { return new Set(); }
  });
  const hiddenRef = useRef(hidden);
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const [corcho, setCorcho] = useState(() => localStorage.getItem(skinKey) === "corcho");
  const [follow, setFollow] = useState(() => localStorage.getItem(followKey) === "on");
  const [query, setQuery] = useState("");
  const [drawing, setDrawing] = useState<"pen" | "arrow" | null>(null);
  const [sketch, setSketch] = useState<{ id?: string; svg?: string } | null>(null);
  const [playing, setPlaying] = useState<{ order: string[]; index: number } | null>(null);
  const [ledgerOpen, setLedgerOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  // The card a link starts from, until the reader presses the one it leads to.
  const [linking, setLinking] = useState<string | null>(null);
  const [toCorner, setToCorner] = useState(false);
  const [pictures, setPictures] = useState<CardContext["pictures"]>({});
  const picturesRef = useRef(pictures);
  const stage = playing?.order[playing.index], frozen = readOnly || !!playing;
  const shown = useMemo(() => staged(history.canvas, stage), [history.canvas, stage]);
  const order = useMemo(() => playing?.order ?? chainOrder(history.canvas), [playing?.order, history.canvas]);
  const places = useMemo(() => chainPlaces(shown, order), [shown, order]);
  const matches = useMemo(() => boardMatches(shown, query), [shown, query]);
  const look = useMemo<Look>(() => ({ dim: matches, corcho, playing: stage, places, linking: linking ?? undefined }), [matches, corcho, stage, places, linking]);
  const lookRef = useRef(look);
  const [nodes, setNodes] = useState<Card[]>(() => flowNodes(opening.history.canvas, new Set(explicitFocus ? [explicitFocus] : []), readOnly, hidden, look));
  const [edges, setEdges] = useState<Edge[]>(() => flowEdges(opening.history.canvas, new Set(), corcho));
  const [editing, setEditing] = useState<string | null>(null);
  const [status, setStatus] = useState<Status>("ready");
  const [error, setError] = useState(opening.error ?? "");
  const [notice, setNotice] = useState("");
  const [conflict, setConflict] = useState(false);
  const [notes, setNotes] = useState<Record<string, NoteState>>({});
  const [preview, setPreview] = useState<string | null>(null);
  const [outline, setOutline] = useState(false);
  const fresh = useRef<string | null>(null);
  const drag = useRef<{ start: Map<string, { x: number; y: number }>; followers: Map<string, string[]> } | null>(null);
  const resizing = useRef(false);
  const saving = useRef<Promise<void> | null>(null), timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const failed = useRef(false), leaving = useRef<Promise<boolean> | null>(null), inking = useRef<Promise<void> | null>(null);
  const sketchHandle = useRef<SketchHandle | null>(null);
  // Set when leaving was refused: the changes are still only here.
  const [held, setHeld] = useState(false);
  const conflictRef = useRef(false);
  useLayoutEffect(() => { conflictRef.current = conflict; }, [conflict]);
  const closed = useRef(false);
  const dirty = () => historyRef.current.canvas !== saved.current;
  const canvas = history.canvas;

  useEffect(() => () => {
    clearTimeout(timer.current);
    timer.current = undefined;
    closed.current = true;
  }, []);

  const hasStudy = useMemo(() => canvasNodes(canvas).some(studySource), [canvas]);
  useEffect(() => {
    const present = new Set(canvasNodes(shown).map(node => node.id));
    const pruned = selection.current.filter(id => present.has(id));
    if (pruned.length !== selection.current.length) {
      selection.current = pruned;
      setSelected(pruned);
    }
    setLinking(from => from && present.has(from) ? from : null);
    const chosen = new Set(selection.current);
    hiddenRef.current = hidden;
    lookRef.current = look;
    setNodes(flowNodes(shown, chosen, frozen, hidden, look));
    setEdges(current => flowEdges(shown, new Set(current.filter(edge => edge.selected).map(edge => edge.id)), look.corcho));
  }, [shown, frozen, hidden, look]);
  const layers = useMemo(() => {
    const counts = new Map<string, number>();
    for (const node of canvasNodes(withoutScraps(canvas))) { const layer = cardLayer(node); if (layer) counts.set(layer, (counts.get(layer) ?? 0) + 1); }
    return boardLayerIds.filter(layer => counts.has(layer)).map(layer => ({ layer, count: counts.get(layer)! }));
  }, [canvas]);
  const toggleLayer = (layer: string) => {
    const next = new Set(hidden);
    if (!next.delete(layer)) next.add(layer);
    setHidden(next);
    localStorage.setItem(hiddenKey(vault, metaRef.current.file), JSON.stringify([...next]));
    // A hidden card is let go, so Delete never removes what the reader cannot see.
    if (next.has(layer)) {
      const byId = new Map(canvasNodes(historyRef.current.canvas).map(node => [node.id, node]));
      selection.current = selection.current.filter(id => cardLayer(byId.get(id)) !== layer);
      setSelected(selection.current);
    }
  };

  const whole = useMemo(() => allOpen(canvas), [canvas]);
  // Glass elements deleted in the note stay on the board, marked, until the reader deletes them here.
  const linkedFiles = useMemo(() => [...new Set(canvasNodes(whole).flatMap(node => {
    const link = cardLink(node);
    return link?.id && link.kind !== "study" ? [link.file] : [];
  }))].sort().join("\n"), [whole]);
  const checkGone = useCallback(async () => {
    if (!host.glass || !linkedFiles) return;
    const live = new Map<string, Set<string>>();
    for (const file of linkedFiles.split("\n")) {
      const reply = await host.glass<{ magnets?: { id: string; deleted?: boolean }[] }>({ action: "list", note: file, vault }).catch(() => undefined);
      if (Array.isArray(reply?.magnets)) live.set(file, new Set(reply.magnets.filter(magnet => !magnet.deleted).map(magnet => magnet.id)));
    }
    if (closed.current) return;
    setGone(new Set(canvasNodes(allOpen(historyRef.current.canvas)).flatMap(node => {
      const link = cardLink(node), ids = link?.id && link.kind !== "study" ? live.get(link.file) : undefined;
      return ids && !ids.has(link!.id!) ? [node.id] : [];
    })));
  }, [linkedFiles, vault]);
  useEffect(() => { void checkGone(); }, [checkGone]);
  const goneNow = useMemo<ReadonlySet<string>>(() => linkedFiles ? gone : new Set(), [gone, linkedFiles]);

  const loadNotes = useCallback((files: string[], refresh = false) => {
    const wanted = [...new Set(files)].filter(file => noteFile.test(file));
    setNotes(current => {
      const next = { ...current };
      for (const file of wanted) if (refresh || !next[file]) {
        if (!next[file]) next[file] = { loading: true };
        void host.canvas!({ action: "note", file }).then((note: CanvasNote) => {
          if (!closed.current) setNotes(latest => ({ ...latest, [file]: note.missing ? { missing: true } : { text: note.text } }));
        }).catch(error => { if (!closed.current) setNotes(latest => ({ ...latest, [file]: { error: (error as Error).message } })); });
      }
      return next;
    });
  }, []);
  const noteFiles = useMemo(() => canvasNodes(shown).flatMap(node => {
    const source = clipSource(node), note = noteOf(node);
    return note ? [note] : node.type === "file" && typeof node.file === "string" ? [node.file] : source ? [source.file] : [];
  }), [shown]);
  useEffect(() => { loadNotes(noteFiles); }, [noteFiles, loadNotes]);
  const pictureFiles = useMemo(() => [...new Set(canvasNodes(shown).flatMap(node => node.type === "file" && imageFile.test(String(node.file)) ? [String(node.file)] : []))].sort().join("\n"), [shown]);
  const loadPictures = useCallback((files: string[], refresh = false) => {
    const wanted = files.filter(file => refresh || !picturesRef.current[file]);
    if (!wanted.length) return;
    picturesRef.current = { ...picturesRef.current, ...Object.fromEntries(wanted.map(file => [file, picturesRef.current[file] ?? {}])) };
    for (const file of wanted)
      void host.canvas!({ action: "picture", ...where, file }).then(reply => {
        if (!closed.current) setPictures(latest => picturesRef.current = { ...latest, [file]: reply.missing ? { missing: true } : { url: reply.url } });
      }).catch(failure => { if (!closed.current) setPictures(latest => picturesRef.current = { ...latest, [file]: { error: (failure as Error).message } }); });
  }, [where]);
  useEffect(() => { if (pictureFiles) loadPictures(pictureFiles.split("\n")); }, [pictureFiles, loadPictures]);

  const save = useCallback(async function saveBoard() {
    clearTimeout(timer.current); timer.current = undefined;
    while (saving.current) await saving.current;
    if (readOnly || conflictRef.current) return;
    const target = historyRef.current.canvas;
    if (target === saved.current) { setStatus("saved"); return; }
    failed.current = false;
    setStatus("saving");
    const job = (async () => {
      try {
        const result = await host.canvas!({ action: "save", ...where, file: metaRef.current.file, text: serializeCanvas(target), base: metaRef.current.hash });
        saved.current = target;
        metaRef.current = { ...metaRef.current, hash: result.hash };
        if (initial.note && metaRef.current.file === initial.file) window.dispatchEvent(new CustomEvent(boardChangedEvent, { detail: { note: initial.note } }));
        if (!closed.current) { setLastSaved(target); setMeta(metaRef.current); setError(""); setHeld(false); setStatus(historyRef.current.canvas === target ? "saved" : "ready"); }
      } catch (failure) {
        failed.current = true;
        if ((failure as { code?: string }).code === "EXTERNAL_CHANGE") { conflictRef.current = true; setConflict(true); }
        else setError(errorText(failure));
        setStatus("error");
      }
    })().finally(() => { saving.current = null; });
    saving.current = job;
    await job;
  }, [readOnly, where, initial.note, initial.file]);

  const schedule = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void save(), 600);
  }, [save]);

  useEffect(() => { if (opening.history.canvas !== parsed.canvas) schedule(); }, [opening, parsed, schedule]);

  const commit = useCallback((next: JsonCanvas | ((current: JsonCanvas) => JsonCanvas)) => {
    if (readOnly) return;
    const current = historyRef.current.canvas;
    let value: JsonCanvas;
    try { value = settleBoard(typeof next === "function" ? next(current) : next); }
    catch (failure) { setNotice(t((failure as Error).message)); return; }
    if (value === current) { setNodes(flowNodes(current, new Set(selection.current), readOnly, hiddenRef.current, lookRef.current)); return; }
    const updated = commitCanvas(historyRef.current, value);
    historyRef.current = updated;
    setHistory(updated);
    setStatus("ready");
    schedule();
  }, [readOnly, schedule]);

  // Parts the reader left alone follow their note. That is the note's change, so it is saved but is no step to undo.
  const texts = useRef(new Map<string, string>());
  const travel = useCallback((next: typeof historyRef.current) => {
    if (next === historyRef.current) return;
    const canvas = refreshNotes(next.canvas, [...texts.current].map(([file, text]) => ({ file, text })));
    historyRef.current = canvas === next.canvas ? next : { ...next, canvas };
    setHistory(historyRef.current);
    setStatus("ready");
    schedule();
  }, [schedule]);
  const undo = useCallback(() => travel(undoCanvas(historyRef.current)), [travel]);
  const redo = useCallback(() => travel(redoCanvas(historyRef.current)), [travel]);
  // A change can remake or remove the card or scrap that held the keyboard: the board takes it, so the next Ctrl+Z still arrives.
  useEffect(() => {
    const frame = requestAnimationFrame(() => { if (document.activeElement === document.body) shell.current?.focus({ preventScroll: true }); });
    return () => cancelAnimationFrame(frame);
  }, [canvas]);
  useEffect(() => {
    if (readOnly) return;
    const changed = Object.entries(notes).flatMap(([file, note]): NoteText[] => note.text === undefined || texts.current.get(file) === note.text ? [] : [{ file, text: note.text }]);
    if (!changed.length) return;
    for (const { file, text } of changed) texts.current.set(file, text);
    const current = historyRef.current, canvas = refreshNotes(current.canvas, changed);
    if (canvas !== current.canvas) travel({ ...current, canvas });
  }, [notes, readOnly, travel]);

  // The part of the board on screen, in board units, and the board tools floating over it: new cards land inside, clear of the tools.
  const inView = useCallback(() => {
    const pane = shell.current?.querySelector(".react-flow")?.getBoundingClientRect();
    if (!pane?.width) return undefined;
    const rect = (box: DOMRect, inset = 0) => {
      const start = flow.screenToFlowPosition({ x: box.left + inset, y: box.top + inset }), end = flow.screenToFlowPosition({ x: box.right - inset, y: box.bottom - inset });
      return { x: start.x, y: start.y, width: end.x - start.x, height: end.y - start.y };
    };
    const tools = [...shell.current!.querySelectorAll(".canvas-toolbar,.react-flow__controls,.react-flow__minimap,.board-scraps")].map(element => rect(element.getBoundingClientRect()));
    const within = rect(pane, 12), middle = within.y + within.height / 2;
    // The band between the tools along the top edge and those along the bottom edge.
    const top = Math.max(within.y, ...tools.filter(tool => tool.y < middle).map(tool => tool.y + tool.height + canvasLimits.grid));
    const bottom = Math.min(within.y + within.height, ...tools.filter(tool => tool.y >= middle).map(tool => tool.y - canvasLimits.grid));
    return { within, avoid: tools, clear: { x: within.x, y: top, width: within.width, height: Math.max(0, bottom - top) } };
  }, [flow]);
  // A full view has no room left: the card goes to the nearest free spot outside it, and the view pans just enough to show it clear of the tools.
  const reveal = useCallback((card: Rect, view?: { within: Rect; avoid: Rect[]; clear: Rect }) => {
    const box = view?.clear;
    const over = (a: Rect, b: Rect) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
    if (!view || !box || (card.x >= view.within.x && card.y >= view.within.y && card.x + card.width <= view.within.x + view.within.width
      && card.y + card.height <= view.within.y + view.within.height && !view.avoid.some(tool => over(card, tool)))) return;
    const shift = (start: number, size: number, from: number, room: number) => start < from || size > room ? start - from : Math.max(0, start + size - from - room);
    const dx = shift(card.x, card.width, box.x, box.width), dy = shift(card.y, card.height, box.y, box.height);
    if (!dx && !dy) return;
    const { x, y, zoom } = flow.getViewport();
    void flow.setViewport({ x: x - dx * zoom, y: y - dy * zoom, zoom });
  }, [flow]);

  // Clips from Learning arrive as one gesture, placed beside whatever is in view.
  const placed = useRef<CanvasNode[] | undefined>(undefined);
  useEffect(() => {
    if (!clips?.length || placed.current === clips) return;
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      placed.current = clips;
      if (readOnly) { setNotice(t("This board is read-only; the clip was not added.")); return; }
      const view = inView(), center = view ? { x: view.within.x + view.within.width / 2, y: view.within.y + view.within.height / 2 } : { x: 0, y: 0 };
      let last: CanvasNode | undefined;
      commit(current => {
        const taken = canvasIds(current);
        let next = current;
        for (const clip of clips) {
          const id = newCanvasId(taken); taken.add(id);
          last = { ...clip, id, ...openSpot(next, { x: snapToGrid(center.x - clip.width / 2), y: snapToGrid(center.y - clip.height / 2), width: clip.width, height: clip.height }, view) };
          next = addNode(next, last);
        }
        return next;
      });
      if (last) reveal(last, view);
      setNotice(t("Clip added to the board."));
    });
    return () => { active = false; };
  }, [clips, commit, inView, readOnly, reveal]);

  const reload = useCallback((board: CanvasBoard) => {
    const next = parseCanvas(board.text);
    saved.current = next.canvas;
    setLastSaved(next.canvas);
    const fresh = canvasHistory(readScraps(next.canvas));
    if (fresh.canvas !== next.canvas) schedule();
    historyRef.current = fresh;
    setHistory(fresh);
    setIssues(next.issues);
    metaRef.current = { file: board.file, name: board.name, hash: board.hash };
    setMeta(metaRef.current);
    failed.current = false;
    setHeld(false);
    setConflict(false);
    setStatus("saved");
  }, [schedule]);

  // Undefined when the answer is out of date: a save, reload or copy ended since the read began, or a save is still running.
  // Compared by identity, not hash: undoing back to the first text gives the same hash again. Dropping the answer hides no
  // outside change, since every save checks the disk itself.
  const reread = useCallback(async (): Promise<CanvasBoard | undefined> => {
    const from = metaRef.current;
    const board: CanvasBoard = await host.canvas!({ action: "read", ...where, file: from.file });
    return closed.current || saving.current || metaRef.current !== from ? undefined : board;
  }, [where]);

  // Another app may edit the board: a clean board follows the disk, a dirty one asks first.
  useEffect(() => {
    const check = () => {
      if (closed.current || saving.current || conflictRef.current) return;
      void reread().then(board => {
        if (!board || board.hash === metaRef.current.hash) return;
        if (dirty()) { setConflict(true); return; }
        reload(board);
        setNotice(t("Reloaded the board from disk."));
      }).catch(() => {});
      loadNotes(noteFiles, true);
      void checkGone();
    };
    window.addEventListener("focus", check);
    return () => window.removeEventListener("focus", check);
  }, [loadNotes, noteFiles, reload, reread, checkGone]);

  const keepMine = async () => {
    try {
      const disk = await reread();
      if (!disk) return;
      metaRef.current = { ...metaRef.current, hash: disk.hash };
      conflictRef.current = false;
      setConflict(false);
      saved.current = {};
      await save();
    } catch (failure) { setError(errorText(failure)); }
  };
  const loadDisk = async () => {
    try {
      const disk = await reread();
      if (!disk) return;
      reload(disk);
      setNotice(t("Reloaded the board from disk."));
    }
    catch (failure) { setError(errorText(failure)); }
  };
  const saveCopy = async () => {
    try {
      const file = metaRef.current.file, slash = file.lastIndexOf("/");
      const copy: CanvasBoard = await host.canvas!({ action: "create", ...where, folder: slash < 0 ? "" : file.slice(0, slash), name: t("{{name}} copy", { name: metaRef.current.name.replace(/\.canvas$/i, "") }) });
      const text = serializeCanvas(historyRef.current.canvas);
      const result = await host.canvas!({ action: "save", ...where, file: copy.file, text, base: copy.hash });
      saved.current = historyRef.current.canvas;
      setLastSaved(saved.current);
      metaRef.current = { file: copy.file, name: copy.name, hash: result.hash };
      setMeta(metaRef.current);
      if (!initial.home) localStorage.setItem(lastBoardKey(vault), copy.file);
      failed.current = false;
      setHeld(false);
      setConflict(false);
      setStatus("saved");
      setNotice(t("Saved your edits as {{name}}.", { name: copy.name }));
    } catch (failure) { setError(errorText(failure)); }
  };

  // Commits the open text box, finishes a sketch and writes the board. False keeps the board on screen; once a save
  // has failed, the next try asks whether to discard.
  const leave = useCallback(() => leaving.current ??= (async () => {
    for (const field of shell.current?.querySelectorAll<HTMLElement>(".canvas-editor") ?? []) { field.focus(); field.blur(); }
    if (sketchHandle.current && !await sketchHandle.current.flush()) return false;
    await inking.current;
    const stuck = conflictRef.current || failed.current;
    const flush = async () => { do await save(); while (!conflictRef.current && !failed.current && dirty()); };
    if (!readOnly && !await answered(flush())) failed.current = true;
    if (readOnly || !dirty()) return true;
    if (stuck) return window.confirm(t("Close and discard your unsaved board edits?"));
    setHeld(true);
    return false;
  })().finally(() => { leaving.current = null; }), [readOnly, save]);
  const dismiss = useCallback(async () => {
    if (!await leave() || closed.current) return false;
    closed.current = true;
    close();
    return true;
  }, [close, leave]);
  const leaveFor = useCallback((then: () => void) => void dismiss().then(ok => { if (ok) then(); }), [dismiss]);

  const savedViewport = useMemo(() => {
    try {
      const value = JSON.parse(localStorage.getItem(viewportKey(vault, initial.file)) || "null");
      return value && [value.x, value.y, value.zoom].every(Number.isFinite) ? value as Viewport : undefined;
    } catch { return undefined; }
  }, [vault, initial.file]);

  // The outline, Add notes and Scraps stand open while the board is worked on, so they keep clear of the tools, however many rows those take.
  const hasPowers = nodes.length > 0;
  useEffect(() => {
    const board = shell.current, surface = board?.querySelector(".board-canvas"), tools = board?.querySelector(".canvas-toolbar"), powers = hasPowers && board?.querySelector(".canvas-powers");
    if (!board || !surface || !tools) return;
    const observer = new ResizeObserver(() => {
      board.style.setProperty("--board-tools", `${tools.getBoundingClientRect().bottom - board.getBoundingClientRect().top}px`);
      board.style.setProperty("--board-powers", `${powers ? surface.getBoundingClientRect().bottom - powers.getBoundingClientRect().top : 0}px`);
    });
    for (const element of [surface, tools, powers]) if (element) observer.observe(element);
    return () => observer.disconnect();
  }, [hasPowers]);

  // The room between the tools, whose rows wrap with the window, so Fit leaves no card under them. The tools keep at most a third of the board on each side.
  const fitRoom = useCallback(() => {
    const pane = shell.current?.querySelector(".react-flow")?.getBoundingClientRect();
    if (!pane?.height) return fitPadding;
    const edge = (selector: string, size: (box: DOMRect) => number, least: number) => {
      const box = shell.current!.querySelector(selector)?.getBoundingClientRect();
      return box ? Math.max(least, Math.min(pane.height / 3, size(box) + 16)) : least;
    };
    const room = { ...fitPadding, top: edge(".canvas-toolbar", box => box.bottom - pane.top + groupTitle, fitPadding.top), bottom: edge(".canvas-powers", box => pane.bottom - box.top, fitPadding.bottom) };
    const scraps = shell.current!.querySelector(".board-scraps")?.getBoundingClientRect();
    if (!scraps) return room;
    // Scraps stands in a corner: the cards keep to its right or above it, whichever leaves them more of the board.
    const beside = { ...room, left: Math.max(room.left, scraps.right - pane.left + 16) }, above = { ...room, bottom: Math.max(room.bottom, pane.bottom - scraps.top + 16) };
    const area = ({ left, right, top, bottom }: typeof room) => Math.max(0, pane.width - left - right) * Math.max(0, pane.height - top - bottom);
    return area(above) >= area(beside) ? above : beside;
  }, []);
  const fitBoard = useCallback((duration?: number) => void flow.fitView({ padding: fitRoom(), maxZoom: 1, duration }), [fitRoom, flow]);

  // React Flow copies these options over the ones of a fit still waiting for its cards whenever the object changes, so it stays one object.
  const focusFit = useMemo(() => focusTarget ? { padding: fitPadding, maxZoom: 1, minZoom: readableZoom, nodes: [{ id: focusTarget }], duration: 240 } : undefined, [focusTarget]);

  // The first look at a board fits it when its text stays readable, or starts at its top-left corner.
  const openView = () => {
    if (focusTarget) return;
    if (savedViewport) { if (savedViewport.zoom < readableZoom) void flow.zoomTo(readableZoom); return; }
    const pane = shell.current?.querySelector(".react-flow")?.getBoundingClientRect(), box = flow.getNodesBounds(nodes.filter(node => !node.hidden));
    if (!pane?.width || !box.width) return;
    const { left, right, top, bottom } = fitRoom();
    if (Math.min((pane.width - left - right) / box.width, (pane.height - top - bottom) / box.height) >= readableZoom) { fitBoard(); return; }
    void flow.setViewport({ x: fitPadding.left - box.x * readableZoom, y: top - box.y * readableZoom, zoom: readableZoom });
  };

  const onNodesChange = useCallback((changeset: NodeChangeset<Card>) => {
    const changes = changeset.toArray();
    const moving = drag.current;
    const extra: NodeChange<Card>[] = [];
    if (moving) for (const change of changes) {
      if (change.type !== "position" || !change.position || !moving.followers.has(change.id)) continue;
      const origin = moving.start.get(change.id)!;
      const dx = change.position.x - origin.x, dy = change.position.y - origin.y;
      for (const member of moving.followers.get(change.id)!) {
        if (changes.some(item => item.type === "position" && item.id === member)) continue;
        const start = moving.start.get(member);
        if (start) extra.push({ type: "position", id: member, position: { x: start.x + dx, y: start.y + dy } });
      }
    }
    // Arrow keys move selected cards; each press is one gesture so undo steps back one move.
    if (!moving && !resizing.current) {
      const keyed = changes.filter(change => change.type === "position" && change.dragging === false && change.position);
      if (keyed.length) {
        const first = keyed[0] as Extract<NodeChange<Card>, { type: "position" }>;
        const node = canvasNodes(historyRef.current.canvas).find(item => item.id === first.id);
        if (node) { commit(current => moveCards(current, keyed.map(change => (change as { id: string }).id), first.position!.x - node.x, first.position!.y - node.y)); return; }
      }
    }
    if (extra.length) changeset.add(extra);
    setNodes(current => changeset.applyTo(current));
  }, [commit]);

  const onEdgesChange = useCallback((changes: EdgeChangeset) => setEdges(current => changes.applyTo(current)), []);

  const onNodeDragStart = useCallback((_: unknown, __: Card, dragged: Card[]) => {
    const current = historyRef.current.canvas, byId = new Map(canvasNodes(current).map(node => [node.id, node]));
    const start = new Map<string, { x: number; y: number }>(), followers = new Map<string, string[]>();
    for (const node of dragged) {
      start.set(node.id, { ...node.position });
      if (node.type === "group") followers.set(node.id, travellers(current, node.id));
    }
    for (const members of followers.values()) for (const id of members) if (!start.has(id) && byId.has(id)) start.set(id, { x: byId.get(id)!.x, y: byId.get(id)!.y });
    drag.current = { start, followers };
  }, []);

  const atCorner = (event: unknown) => {
    const point = (event as TouchEvent).changedTouches?.[0] ?? event as MouseEvent;
    return overScraps({ x: point.clientX, y: point.clientY });
  };
  const intoScraps = useCallback((ids: string[]) => {
    const before = historyRef.current;
    commit(current => toScraps(current, ids));
    setNotice(historyRef.current === before ? t("Notes and groups stay on the board.") : t("Kept in Scraps. Play skips it."));
    return historyRef.current !== before;
  }, [commit]);
  const onNodeDragStop = useCallback((event: unknown, lead: Card, dragged: Card[]) => {
    const moving = drag.current;
    drag.current = null;
    setToCorner(false);
    if (!moving) return;
    const ids = dragged.map(node => node.id);
    if (atCorner(event)) { intoScraps(ids); return; }
    const origin = moving.start.get(lead.id) ?? lead.position;
    const dx = lead.position.x - origin.x, dy = lead.position.y - origin.y;
    commit(current => dx || dy ? settleInNote(moveCards(current, ids, dx, dy), ids) : current);
  }, [commit, intoScraps]);

  const onSelectionChange = useCallback(({ nodes: chosen, edges: lines }: OnSelectionChangeParams) => {
    const ids = new Set(chosen.map(node => node.id));
    selection.current = [...selection.current.filter(id => ids.has(id)), ...chosen.map(node => node.id).filter(id => !selection.current.includes(id))];
    setSelected(selection.current);
    setSelectedEdges(lines.map(edge => edge.id));
  }, []);

  const onConnect = useCallback((connection: Connection) => {
    commit(current => linkParts(current, {
      from: connection.source, to: connection.target,
      ...(connection.sourceHandle ? { fromSide: connection.sourceHandle as CanvasSide } : {}), ...(connection.targetHandle ? { toSide: connection.targetHandle as CanvasSide } : {}),
    }));
  }, [commit]);

  const remove = useCallback((nodeIds: string[], edgeIds: string[]) => {
    if (!nodeIds.length && !edgeIds.length) return;
    selection.current = selection.current.filter(id => !nodeIds.includes(id));
    const cards = canvasNodes(historyRef.current.canvas).filter(node => nodeIds.includes(node.id));
    commit(current => takeOff(current, nodeIds, edgeIds));
    // The focused card or Delete button is gone: the board keeps the keyboard, so Undo still works.
    shell.current?.focus({ preventScroll: true });
    if (cards.some(staysOff)) setNotice(t("Off the board, and it stays off. The note is unchanged."));
    else if (cards.some(node => cardLink(node)?.id)) setNotice(t("Removed from the board only. The note keeps it."));
  }, [commit]);

  const off = useMemo(() => takenOff(history.canvas).length, [history.canvas]);
  const returnParts = () => {
    const before = historyRef.current;
    commit(bringBack);
    if (historyRef.current === before) return;
    shell.current?.focus({ preventScroll: true });
    setNotice(t("Back on the board."));
  };

  const onBeforeDelete = useCallback(async ({ nodes: gone, edges: lines }: { nodes: Card[]; edges: Edge[] }) => {
    remove(gone.map(node => node.id), lines.map(edge => edge.id));
    return false;
  }, [remove]);

  // A new card opens at the pointer (double-click) or mid-view, on the nearest free spot.
  const addText = useCallback((at?: { x: number; y: number }) => {
    const view = inView();
    const center = at ?? (view ? { x: view.within.x + view.within.width / 2, y: view.within.y + view.within.height / 2 } : { x: 0, y: 0 });
    const id = newCanvasId(canvasIds(historyRef.current.canvas));
    selection.current = [id];
    fresh.current = id;
    let card: CanvasNode | undefined;
    commit(current => addNode(current, card = { id, type: "text", text: "", width: 260, height: 140, ...openSpot(current, { x: snapToGrid(center.x - 130), y: snapToGrid(center.y - 70), width: 260, height: 140 }, view) }));
    if (card) reveal(card, view);
    setEditing(id);
  }, [commit, inView, reveal]);

  const linkCards = useCallback((from: string, to: string) => {
    const before = historyRef.current;
    commit(current => linkParts(current, { from, to }));
    if (historyRef.current === before) setNotice(t("These two are already linked."));
  }, [commit]);
  const finishLink = useCallback((to: string) => {
    if (!linking || to === linking) return;
    linkCards(linking, to);
    setLinking(null);
  }, [linkCards, linking]);

  // A link dropped anywhere on a card connects to it, not only on its small connection points.
  const onConnectEnd = useCallback((event: MouseEvent | TouchEvent, state: FinalConnectionState) => {
    if (state.isValid || !state.fromNode) return;
    const point = "changedTouches" in event ? event.changedTouches[0] : event;
    const target = point && document.elementFromPoint(point.clientX, point.clientY)?.closest(".react-flow__node")?.getAttribute("data-id");
    const from = state.fromNode.id;
    if (target && target !== from) linkCards(from, target);
  }, [linkCards]);

  // Connection labels edit in place, at the click or at the middle of the line.
  const [labeling, setLabeling] = useState<{ id: string; x: number; y: number } | null>(null);
  const labelingRef = useRef(labeling);
  const labelEdge = useCallback((id: string, clientX: number, clientY: number) => {
    const box = shell.current?.getBoundingClientRect();
    if (!box) return;
    labelingRef.current = { id, x: clientX - box.left, y: clientY - box.top };
    setLabeling(labelingRef.current);
  }, []);
  useEffect(() => guardBoard({
    unsaved: () => !readOnly && (dirty() || !!inking.current || !!editing || !!labeling || !!sketch),
    leave,
  }), [leave, readOnly, editing, labeling, sketch]);
  useEffect(boardsChanged, [history.canvas, lastSaved]);
  // Enter or Escape ends the edit once; the blur that follows finds nothing left to finish.
  const finishLabel = (text: string | null) => {
    const target = labelingRef.current;
    labelingRef.current = null;
    if (!target) return;
    setLabeling(null);
    shell.current?.focus({ preventScroll: true });
    if (text === null) return;
    commit(current => updateEdge(current, target.id, { label: text.trim() ? text.trim() : undefined }));
  };

  const clearSelection = useCallback(() => {
    selection.current = [];
    setSelected([]);
    setSelectedEdges([]);
    setNodes(current => current.map(node => node.selected ? { ...node, selected: false } : node));
    setEdges(current => current.map(edge => edge.selected ? { ...edge, selected: false } : edge));
  }, []);

  const group = useCallback(() => {
    if (!selection.current.length) return;
    let created = "";
    commit(current => { const result = groupNodes(current, selection.current, { id: newCanvasId(canvasIds(current)), label: t("Group") }); created = result.group.id; return result.canvas; });
    if (created) { selection.current = [created]; setEditing(created); }
  }, [commit]);

  const connect = useCallback(() => {
    const [from, to] = selection.current;
    if (from && to) linkCards(from, to); else if (from) setLinking(from);
  }, [linkCards]);

  // One new card mid-view (or at a point), selected; the same path for stickies, pictures and ink.
  const place = useCallback((make: (id: string, spot: Rect) => CanvasNode, size: { width: number; height: number }, at?: { x: number; y: number }, exact = false) => {
    const view = inView();
    const center = at ?? (view ? { x: view.within.x + view.within.width / 2, y: view.within.y + view.within.height / 2 } : { x: 0, y: 0 });
    const id = newCanvasId(canvasIds(historyRef.current.canvas));
    let card: CanvasNode | undefined;
    commit(current => {
      const want = { x: snapToGrid(center.x - size.width / 2), y: snapToGrid(center.y - size.height / 2), ...size };
      return addNode(current, card = make(id, exact && at ? { x: Math.round(at.x), y: Math.round(at.y), ...size } : { ...size, ...openSpot(current, want, view) }));
    });
    if (!card) return undefined;
    selection.current = [id];
    setSelected([id]);
    if (!exact) reveal(card, view);
    return id;
  }, [commit, inView, reveal]);

  const addSticky = useCallback(() => {
    const id = place((id, spot) => ({ id, type: "text", text: "", color: "3", [kindKey]: "sticky", ...spot }), { width: 180, height: 180 });
    if (id) { fresh.current = id; setEditing(id); }
  }, [place]);

  const addPicture = useCallback(async () => {
    try {
      const picked = await host.canvas!({ action: "photo", ...where, board: metaRef.current.file });
      if (picked) place((id, spot) => ({ id, type: "file", file: picked.file, [kindKey]: "photo", ...spot }), { width: 260, height: 260 });
    } catch (failure) { setNotice(errorText(failure)); }
  }, [place, where]);

  // Dropped files become cards at the drop point, as one step to undo. The host checks all of them first.
  const dropCards = useCallback((files: File[], paths: string[], at: { x: number; y: number }, scrap = false) => {
    const before = inking.current;
    inking.current = (async () => {
      await before;
      try {
        const reply = await host.canvasDrop!({ ...where, board: metaRef.current.file, paths }, files);
        const columns = Math.ceil(Math.sqrt(reply.files.length)), added: string[] = [];
        commit(current => reply.files.reduce((board, { file, picture }, index) => {
          const id = newCanvasId(canvasIds(board));
          added.push(id);
          return (scrap ? addScrap : addNode)(board, { id, type: "file", file, ...(picture ? { [kindKey]: "photo" } : {}),
            x: snapToGrid(at.x - 130 + (index % columns) * 340), y: snapToGrid(at.y - 130 + Math.floor(index / columns) * 300),
            width: picture ? 260 : 320, height: picture ? 260 : 240 });
        }, current));
        if (scrap) return;
        selection.current = added;
        setSelected(added);
      } catch (failure) { setNotice(errorText(failure)); }
    })();
    boardsChanged();
  }, [commit, where]);
  const treeFile = (event: ReactDragEvent) => { const file = event.dataTransfer.getData("application/x-omarkie-file"); return file ? [file] : []; };
  const fileDrag = (event: ReactDragEvent) => event.dataTransfer.types.includes("Files") || event.dataTransfer.types.includes("application/x-omarkie-file");

  // A card whose note or picture is gone is pointed at the file the reader chooses.
  const relink = useCallback(async (id: string) => {
    const node = canvasNodes(historyRef.current.canvas).find(item => item.id === id);
    if (node?.type !== "file") return;
    try {
      const picked = await host.canvas!({ action: "relink", ...where, board: metaRef.current.file });
      if (!picked) return;
      const picture = imageFile.test(picked.file);
      // A drawing stays a drawing only on an SVG; any other picture is a photo, and a note has no picture kind.
      const kind = picture ? { [kindKey]: cardKind(node) && /\.svg$/i.test(picked.file) ? node[kindKey] : "photo" }
        : imageFile.test(String(node.file)) ? { [kindKey]: undefined } : {};
      commit(current => updateNode(current, id, { file: picked.file, subpath: undefined, ...kind }));
      if (picture) loadPictures([picked.file], true); else loadNotes([picked.file], true);
    } catch (failure) { setNotice(errorText(failure)); }
  }, [commit, loadNotes, loadPictures, where]);

  // A stroke is saved as its own small SVG beside the board and drawn as a file card where the pen went.
  const saveInk = useCallback((points: number[][], arrow: boolean) => {
    const shape = inkSvg(points, { arrow, size: 4 });
    if (!shape) return;
    const before = inking.current;
    inking.current = (async () => {
      await before;
      try {
        const saved = await host.canvas!({ action: "asset", ...where, board: metaRef.current.file, name: arrow ? "arrow" : "ink", extension: "svg", text: shape.svg });
        place((id, spot) => ({ id, type: "file", file: saved.file, [kindKey]: "ink", ...spot }), { width: shape.width, height: shape.height }, { x: shape.x, y: shape.y }, true);
      } catch (failure) { setNotice(errorText(failure)); }
    })();
    boardsChanged();
  }, [place, where]);

  // The sketch stays open until its picture is on disk; a failure is shown inside it.
  const saveSketch = useCallback(async (svg: string) => {
    const target = sketch;
    if (!target) return;
    const node = target.id ? canvasNodes(historyRef.current.canvas).find(item => item.id === target.id) : undefined;
    const saved = await host.canvas!({ action: "asset", ...where, board: metaRef.current.file, name: "sketch", extension: "svg", text: svg, ...(node ? { replace: String(node.file) } : {}) });
    if (node) {
      // A picture another copy of the notes already holds is not replaced: the new drawing comes under its own name.
      if (saved.file !== node.file) commit(current => updateNode(current, node.id, { file: saved.file }));
      loadPictures([saved.file], true);
    } else {
      const size = /viewBox="[\d.-]+ [\d.-]+ ([\d.]+) ([\d.]+)"/.exec(svg);
      const width = Math.min(600, Math.max(120, Math.round(Number(size?.[1]) || 320))), height = Math.min(600, Math.max(80, Math.round(Number(size?.[2]) || 240)));
      place((id, spot) => ({ id, type: "file", file: saved.file, [kindKey]: "sketch", ...spot }), { width, height });
    }
    setSketch(null);
    shell.current?.focus({ preventScroll: true });
  }, [commit, loadPictures, place, sketch, where]);

  const editSketch = useCallback((id: string) => {
    const node = canvasNodes(historyRef.current.canvas).find(item => item.id === id), url = node && picturesRef.current[String(node.file)]?.url;
    let svg: string | undefined;
    try { svg = url?.startsWith("data:image/svg+xml;base64,") ? new TextDecoder().decode(Uint8Array.from(atob(url.split(",")[1]), char => char.charCodeAt(0))) : undefined; }
    catch { svg = undefined; }
    setSketch({ id, svg });
  }, []);

  const togglePin = useCallback((id?: string) => {
    const ids = id ? [id] : selection.current;
    if (!ids.length) return;
    commit(current => {
      const byId = new Map(canvasNodes(current).map(node => [node.id, node]));
      const pin = !ids.every(item => pinned(byId.get(item)));
      return ids.reduce((next, item) => byId.has(item) ? updateNode(next, item, { [pinKey]: pin ? true : undefined }) : next, current);
    });
  }, [commit]);

  // Focus and show one card, as if the reader had clicked it.
  const visit = useCallback((id: string, board = historyRef.current.canvas, zoom = flow.getZoom()) => {
    selection.current = [id];
    setSelected([id]);
    setNodes(current => current.map(node => node.selected === (node.id === id) ? node : { ...node, selected: node.id === id }));
    const node = canvasNodes(board).find(item => item.id === id);
    if (node) void flow.setCenter(node.x + node.width / 2, node.y + node.height / 2, { zoom, duration: 200 });
    requestAnimationFrame(() => shell.current?.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true }));
  }, [flow]);

  // The board remakes a card when its note opens or closes; the keyboard stays on the button that did it.
  const toggleNote = useCallback((id: string) => {
    const card = canvasNodes(historyRef.current.canvas).find(node => node.id === id);
    if (!card) return;
    const already = noteElsewhere(historyRef.current.canvas, id);
    if (already) { visit(already.id); return; }
    const view = inView();
    if (isOpenNote(card)) commit(current => closeNote(current, id));
    else commit(current => { const text = texts.current.get(String(card.file)); return openHere(text === undefined ? current : readyToOpen(current, id, text), id); });
    const now = canvasNodes(historyRef.current.canvas).find(node => node.id === id);
    if (now) reveal(now, view);
    requestAnimationFrame(() => shell.current?.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(id)}"] [data-note-toggle]`)?.focus({ preventScroll: true }));
  }, [commit, inView, reveal, visit]);

  // A part inside a closed note is reached by opening the note.
  const reach = (id: string) => {
    const holder = shownCard(historyRef.current.canvas, id);
    if (!holder) return;
    if (holder.id !== id && !readOnly) toggleNote(holder.id);
    visit(readOnly ? holder.id : id);
  };

  const offBoard = useMemo(() => { const there = notesOnBoard(canvas); return folderNotes.filter(file => !there.has(file)); }, [canvas, folderNotes]);
  const putNotes = useCallback(async (files: string[]) => {
    const read: NoteText[] = [], lost: string[] = [];
    await Promise.all(files.map(async file => {
      const note: CanvasNote | undefined = await host.canvas!({ action: "note", file }).catch(() => undefined);
      if (note?.text === undefined) lost.push(noteTitle(file)); else read.push({ file, text: note.text });
    }));
    if (closed.current) return;
    read.sort((a, b) => files.indexOf(a.file) - files.indexOf(b.file));
    const view = inView(), before = new Set(canvasNodes(historyRef.current.canvas).map(node => node.id));
    if (read.length) commit(current => addNotes(current, read));
    const added = canvasNodes(historyRef.current.canvas).filter(node => !before.has(node.id));
    setAdding(false);
    shell.current?.focus({ preventScroll: true });
    if (added.length) {
      selection.current = added.map(node => node.id);
      setSelected(selection.current);
      const x = Math.min(...added.map(node => node.x)), y = Math.min(...added.map(node => node.y));
      reveal({ x, y, width: Math.max(...added.map(node => node.x + node.width)) - x, height: Math.max(...added.map(node => node.y + node.height)) - y }, view);
    }
    if (lost.length) setNotice(t("Could not read {{names}}.", { names: lost.join(", ") }));
  }, [commit, inView, reveal]);

  const scraps = useMemo(() => scrapCards(canvas), [canvas]);
  const keepScrap = useCallback((card: { type: string; width: number; height: number; [key: string]: unknown }) =>
    commit(current => addScrap(current, { id: newCanvasId(canvasIds(current)), x: 0, y: 0, ...card })), [commit]);
  const scrapPicture = useCallback(async () => {
    try {
      const picked = await host.canvas!({ action: "photo", ...where, board: metaRef.current.file });
      if (picked) keepScrap({ type: "file", file: picked.file, [kindKey]: "photo", width: 260, height: 260 });
    } catch (failure) { setNotice(errorText(failure)); }
  }, [keepScrap, where]);
  const putScrap = (id: string, at?: { x: number; y: number }) => {
    const node = scraps.find(item => item.id === id);
    if (!node) return;
    const view = inView(), { width, height } = node;
    const middle = at ? flow.screenToFlowPosition(at) : view ? { x: view.within.x + view.within.width / 2, y: view.within.y + view.within.height / 2 } : { x: 0, y: 0 };
    const want = { x: snapToGrid(middle.x - width / 2), y: snapToGrid(middle.y - height / 2), width, height };
    selection.current = [id];
    commit(current => at ? settleInNote(fromScraps(current, id, want), [id]) : fromScraps(current, id, openSpot(current, want, view)));
    setSelected([id]);
    const card = canvasNodes(historyRef.current.canvas).find(item => item.id === id);
    if (card && !at) reveal(card, view);
  };

  const walk = useCallback((direction: StringDirection) => {
    const from = selection.current[0];
    const next = from ? followString(withoutScraps(historyRef.current.canvas), from, direction) : null;
    if (next) visit(next); else setNotice(t("No string goes that way."));
  }, [visit]);

  const tidy = useCallback((mode: "tree" | "radial") => {
    const root = selection.current[0];
    commit(current => tidyBoard(current, { root, mode }));
    requestAnimationFrame(() => fitBoard(200));
  }, [commit, fitBoard]);

  const play = useCallback(() => {
    const order = chainOrder(historyRef.current.canvas, selection.current[0]);
    if (!order.length) { setNotice(t("No connected cards to play.")); return; }
    setDrawing(null);
    setLinking(null);
    setAdding(false);
    setPlaying({ order, index: 0 });
    visit(order[0], staged(historyRef.current.canvas, order[0]), Math.max(readableZoom, flow.getZoom()));
  }, [flow, visit]);
  const step = useCallback((by: number) => setPlaying(current => {
    if (!current) return current;
    const index = Math.max(0, Math.min(current.order.length - 1, current.index + by));
    visit(current.order[index], staged(historyRef.current.canvas, current.order[index]));
    return { ...current, index };
  }), [visit]);
  const stop = useCallback(() => { setPlaying(null); shell.current?.focus({ preventScroll: true }); }, []);

  const capture = useCallback(async (action: "png" | "print") => {
    const box = shell.current?.querySelector(".board-canvas")?.getBoundingClientRect();
    if (!box) return;
    try {
      const done = await host.canvas!({ action, name: metaRef.current.name, rect: { x: box.left, y: box.top, width: box.width, height: box.height } });
      if (done) setNotice(t("Saved {{file}}", { file: done.file.split(/[\\/]/).pop()! }));
    } catch (failure) { setNotice(errorText(failure)); }
  }, []);

  // Typed strings: supports, contradicts, and how strongly (1-3).
  const relate = useCallback((relation: BoardRelation) => {
    const ids = selectedEdges;
    if (!ids.length) return;
    commit(current => {
      const all = ids.every(id => edgeRelation(canvasEdges(current).find(edge => edge.id === id)) === relation);
      return ids.reduce((next, id) => updateEdge(next, id, { [relationKey]: all ? undefined : relation }), current);
    });
  }, [commit, selectedEdges]);
  const weigh = useCallback(() => {
    if (!selectedEdges.length) return;
    commit(current => selectedEdges.reduce((next, id) => {
      const weight = edgeWeight(canvasEdges(next).find(edge => edge.id === id)) % 3 + 1;
      return updateEdge(next, id, { [weightKey]: weight === 1 ? undefined : weight });
    }, current));
  }, [commit, selectedEdges]);
  const ledger = useMemo(() => boardLedger(canvas), [canvas]);
  const unsourced = useMemo<ReadonlySet<string>>(() => new Set(ledger.unsourced), [ledger]);
  const search = useRef<HTMLInputElement>(null);
  const flip = (key: string, on: boolean, set: (value: boolean) => void, value: string) => { set(on); localStorage.setItem(key, on ? value : "off"); };
  const cardName = (id: string) => { const node = canvasNodes(whole).find(item => item.id === id); return node ? cardLabel(node).replace(/^[^:]+:\s*/, "").replace(/^#+\s+/, "") || id : id; };

  const cards = useMemo<CardContext>(() => ({
    readOnly: frozen, editing, notes, edit: setEditing, toggleNote,
    commitText: (id, key, value) => commit(current => updateNode(current, id, { [key === "caption" ? captionKey : key]: key === "caption" && !value.trim() ? undefined : value })),
    pictures, editSketch, togglePin, unsourced: ledgerOpen ? unsourced : noneUnsourced,
    // A new card left without text is not kept: its creation step leaves the history too.
    leave: (id, text) => {
      if (fresh.current !== id) return;
      fresh.current = null;
      if (!text) selection.current = selection.current.filter(item => item !== id);
      const current = historyRef.current, before = current.past.at(-1);
      if (text || !before || canvasNodes(before).some(node => node.id === id) || !canvasNodes(current.canvas).some(node => node.id === id)) return;
      const next = { canvas: before, past: current.past.slice(0, -1), future: current.future };
      historyRef.current = next;
      setHistory(next);
      setStatus("ready");
      schedule();
    },
    resizeStart: () => { resizing.current = true; },
    resized: (id, rect) => {
      resizing.current = false;
      commit(current => resizeCard(current, id, { x: Math.round(rect.x), y: Math.round(rect.y), width: snapToGrid(rect.width), height: snapToGrid(rect.height) }));
    },
    relink: id => void relink(id),
    openOutside: file => void host.canvas!({ action: "open", file }).catch(failure => setNotice(errorText(failure))),
    openFile: (file, subpath) => {
      const text = notes[file]?.text;
      const found = text === undefined ? null : locateSubpath(text, subpath);
      if (subpath && !found) { setNotice(text === undefined ? t("Heading not found in note") : subpathNotice(file, text, subpath)); return; }
      leaveFor(() => openNote(file, (found?.start ?? 0) + 1));
    },
    openStudySource: file => leaveFor(() => openNote(file, 1)),
    openSource: node => {
      const source = clipSource(node);
      if (!source) return;
      const text = notes[source.file]?.text;
      const line = text === undefined ? null : quoteLine(text, source);
      if (line === null) { setNotice(t("The source passage moved or changed. The snapshot is kept as clipped.")); return; }
      leaveFor(() => openNote(source.file, line));
    },
    openLink: node => {
      const link = cardLink(node);
      if (link) leaveFor(() => openNote(link.file, link.line, goneNow.has(node.id) ? undefined : link.id));
    },
    playLink: node => {
      const link = cardLink(node);
      if (link?.timeline && link.time !== undefined) leaveFor(() => {
        openNote(link.file, link.line);
        playInNote({ note: link.file, timeline: link.timeline!, time: link.time! });
      });
    },
    pinLink: node => {
      const link = cardLink(node);
      if (link) leaveFor(() => {
        openNote(link.file, link.line);
        pinInNote({ note: link.file, line: link.line, text: cardWords({ node, link }), board: meta.file, card: node.id });
      });
    },
    gone: goneNow,
  }), [frozen, toggleNote, editing, notes, commit, leaveFor, openNote, schedule, goneNow, pictures, editSketch, togglePin, ledgerOpen, unsourced, meta.file, relink]);

  const clipText = useMemo(() => {
    const byId = new Map(canvasNodes(canvas).map(node => [node.id, node]));
    return selected.map(id => byId.get(id)).filter((node): node is CanvasNode & { text: string } => !!node && node.type === "text" && !!clipSource(node))
      .map(node => String(node.text)).join("\n\n---\n\n");
  }, [canvas, selected]);

  // Before the cards see them: Play steps, the pen lets go, and arrows follow the string instead of moving a card.
  const onKeyDownCapture = (event: ReactKeyboardEvent) => {
    if (editable(event.target) || sketch || preview !== null) return;
    const take = () => { event.preventDefault(); event.stopPropagation(); };
    if (playing) {
      if (event.key === " " || event.key === "ArrowRight" || event.key === "ArrowDown" || event.key === "PageDown") { take(); step(1); }
      else if (event.key === "ArrowLeft" || event.key === "ArrowUp" || event.key === "PageUp") { take(); step(-1); }
      else if (event.key === "Escape") { take(); stop(); }
      return;
    }
    if (linking) {
      const card = (event.target as HTMLElement).closest(".react-flow__node")?.getAttribute("data-id");
      if (event.key === "Escape") { take(); setLinking(null); return; }
      if (card && !onControl(event.target) && (event.key === "Enter" || event.key === " ")) { take(); finishLink(card); return; }
    }
    if (drawing && event.key === "Escape") { take(); setDrawing(null); return; }
    const direction = arrowKeys[event.key];
    if (direction && !event.ctrlKey && !event.metaKey && !event.shiftKey && (event.altKey || follow) && selection.current.length) { take(); walk(direction); }
  };

  const onKeyDown = (event: ReactKeyboardEvent) => {
    if (editable(event.target) || sketch) return;
    const mod = event.metaKey || event.ctrlKey, key = event.key.toLowerCase(), plain = !mod && !event.altKey;
    // Play shows the board; the keys that change it wait for Stop.
    if (playing && !(plain && ["+", "=", "-", "0"].includes(key))) return;
    if (mod && key === "f") { event.preventDefault(); search.current?.focus(); search.current?.select(); }
    else if (plain && key === "p" && !readOnly && selection.current.length) { event.preventDefault(); togglePin(); }
    else if (plain && !readOnly && selectedEdges.length && (key === "s" || key === "c")) { event.preventDefault(); relate(key === "s" ? "supports" : "contradicts"); }
    else if (plain && !readOnly && selectedEdges.length && key === "w") { event.preventDefault(); weigh(); }
    else if (mod && key === "z") { event.preventDefault(); if (event.shiftKey) redo(); else undo(); }
    else if (mod && key === "y") { event.preventDefault(); redo(); }
    else if (mod && key === "a") {
      event.preventDefault();
      const allIds = canvasNodes(withoutScraps(canvas)).map(n => n.id);
      selection.current = allIds;
      setSelected(allIds);
      setNodes(current => current.map(n => ({ ...n, selected: true })));
    }
    else if ((event.key === "Delete" || event.key === "Backspace") && !readOnly && (selection.current.length || selectedEdges.length)) {
      event.preventDefault();
      remove(selection.current, selectedEdges);
    }
    else if (mod && key === "g" && !readOnly) { event.preventDefault(); group(); }
    else if (mod && key === "l" && !readOnly) { event.preventDefault(); connect(); }
    else if (mod && key === "enter" && !readOnly) { event.preventDefault(); addText(); }
    else if (!mod && !event.altKey && (event.key === "+" || event.key === "=")) { event.preventDefault(); void flow.zoomIn(); }
    else if (!mod && !event.altKey && event.key === "-") { event.preventDefault(); void flow.zoomOut(); }
    else if (!mod && !event.altKey && event.key === "0") { event.preventDefault(); fitBoard(); }
    else if ((event.key === "Enter" || event.key === "F2") && !readOnly && selection.current.length === 1 && !(event.target as HTMLElement).closest("button")) {
      // Enter on another focused card selects that card; it must not edit the one selected before.
      const focused = (event.target as HTMLElement).closest?.(".react-flow__node")?.getAttribute("data-id");
      if (focused && focused !== selection.current[0]) return;
      const node = canvasNodes(canvas).find(item => item.id === selection.current[0]);
      if (node && (node.type === "text" || node.type === "group")) { event.preventDefault(); setEditing(node.id); }
    }
    else if ((event.key === "Enter" || event.key === "F2") && !readOnly && !selection.current.length && selectedEdges.length === 1) {
      const path = shell.current?.querySelector(`.react-flow__edge[data-id="${CSS.escape(selectedEdges[0])}"] .react-flow__edge-path`)?.getBoundingClientRect();
      if (path) { event.preventDefault(); labelEdge(selectedEdges[0], path.left + path.width / 2, path.top + path.height / 2); }
    }
    else if (event.key === "Escape" && outline && !preview) { event.preventDefault(); setOutline(false); shell.current?.focus({ preventScroll: true }); }
    else if (event.key === "Escape" && !preview) {
      // Escape first lets go of the selection and keeps focus on the board; with nothing selected it closes the board.
      event.preventDefault();
      if ((event.target as HTMLElement).closest(".react-flow__node,.react-flow__edge") || selection.current.length || selectedEdges.length) {
        clearSelection();
        shell.current?.focus({ preventScroll: true });
      } else dismiss();
    }
  };

  const partPicked = canvasNodes(canvas).some(node => selected.includes(node.id) && staysOff(node));
  const dangling = issues.some(issue => issue.kind === "dangling-edge");
  const outlineHtml = useMemo(() => outline ? cardHtml(boardOutline(withoutScraps(whole), meta.name.replace(/\.canvas$/i, ""), { connections: t("Connections"), group: t("Group"), empty: t("(empty card)") })) : "", [outline, whole, meta.name]);
  const colorMode = document.documentElement.dataset.theme === "dark" ? "dark" : "light";
  const aria = useMemo(() => ({
    "node.a11yDescription.default": t("Press Enter or Space to select a card. Arrow keys move it, Delete removes it, Enter edits text."),
    "node.a11yDescription.keyboardDisabled": t("Press Enter or Space to select a card."),
    "node.a11yDescription.ariaLiveMessage": ({ x, y }: { x: number; y: number }) => t("Moved card to {{x}}, {{y}}", { x, y }),
    "edge.a11yDescription.default": t("Press Enter or Space to select a connection. Delete removes it."),
    "controls.ariaLabel": t("Board view controls"), "controls.zoomIn.ariaLabel": t("Zoom in"), "controls.zoomOut.ariaLabel": t("Zoom out"),
    "controls.fitView.ariaLabel": t("Fit board to view"), "controls.interactive.ariaLabel": t("Lock board"), "minimap.ariaLabel": t("Board overview"),
    "handle.ariaLabel": t("Connection point"),
  }), []);

  return <div ref={backdrop} className="board-backdrop canvas-backdrop" role="dialog" aria-modal="true" aria-label={meta.name} onKeyDown={onKeyDown} onKeyDownCapture={onKeyDownCapture}>
    <section ref={shell} className={`board-shell canvas-shell${corcho ? " canvas-corcho" : ""}`} tabIndex={-1} data-focus-card={focusTarget}>
      <header className="board-heading">
        <div><span className="board-title-row"><strong>{initial.note && meta.file === initial.file ? initial.note.split("/").pop()!.replace(noteFile, "") : meta.name.replace(/\.canvas$/i, "")}</strong><HelpButton topic={initial.note ? "note-board" : "canvas"} /></span>
          <span className="board-hint">{initial.home ? t("Kept with this note's layers in app data") : meta.file} · {t("JSON Canvas · opens in Obsidian")}</span></div>
        {read && <BoardModes mode="arrange" press={read} />}
        <div className="board-status" role="status" aria-live="polite">
          {status === "saving" && <Loader2 size={14} className="board-spin" />}
          {status === "saved" && <Save size={14} />}
          <span>{readOnly ? t("Read-only") : status === "saving" ? t("Saving…") : status === "error" ? t("Not saved") : status !== "saved" && canvas !== lastSaved ? t("Unsaved changes") : t("Saved")}</span>
        </div>
        <button type="button" className="board-all" onClick={() => void leave().then(ok => { if (ok) showAll(); })}><FolderOpen size={14} aria-hidden="true" />{t("All boards")}</button>
        <button type="button" className="board-close" aria-label={t("Close board")} onClick={dismiss} autoFocus={!!study}><X size={18} /></button>
      </header>
      {readOnly && <p className="board-warning" role="alert">{t("This board has cards Omarkie cannot edit. It is open read-only so nothing is lost.")}</p>}
      {dangling && !readOnly && <p className="board-warning">{t("Some connections point to missing cards and are hidden.")}</p>}
      {conflict && <div className="board-warning canvas-conflict" role="alert">
        <span>{t("The board changed on disk. Your edits are kept.")}</span>
        <button type="button" onClick={() => void keepMine()}>{t("Keep my version")}</button>
        <button type="button" onClick={() => void loadDisk()}>{t("Load disk version")}</button>
        <button type="button" onClick={() => void saveCopy()}>{t("Save mine as a copy")}</button>
      </div>}
      {problem && <p className="board-warning" role="alert" data-board-unfilled>{problem}</p>}
      {error && <p className="board-warning" role="alert">{error}</p>}
      {held && <p className="board-warning" role="alert" data-board-held>{t("Your board changes are not saved yet. Close again to discard them.")}</p>}
      {notice && <p className="canvas-notice" role="status" onAnimationEnd={() => setNotice("")}>{notice}</p>}
      <Cards.Provider value={cards}>
        <div className="board-canvas canvas-flow"
          onDragOver={event => {
            if (!fileDrag(event)) return;
            event.preventDefault();
            event.stopPropagation();
            event.dataTransfer.dropEffect = readOnly || !host.canvasDrop ? "none" : "copy";
          }}
          onDrop={event => {
            if (!fileDrag(event)) return;
            event.preventDefault();
            event.stopPropagation();
            if (!readOnly && host.canvasDrop) dropCards([...event.dataTransfer.files], treeFile(event), flow.screenToFlowPosition({ x: event.clientX, y: event.clientY }));
          }}>
          <ReactFlow<Card> nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes} onNodesChange={onNodesChange} onEdgesChange={onEdgesChange}
            onNodeDrag={event => setToCorner(atCorner(event))} onNodeClick={(event, node) => { if (!onControl(event.target)) finishLink(node.id); }}
            onInit={openView} onNodeDragStart={onNodeDragStart} onNodeDragStop={onNodeDragStop} onSelectionDragStart={(event, dragged) => onNodeDragStart(event, dragged[0], dragged)}
            onSelectionDragStop={(event, dragged) => dragged[0] && onNodeDragStop(event, dragged[0], dragged)}
            onDoubleClick={event => { if (!frozen && (event.target as HTMLElement).classList.contains("react-flow__pane")) addText(flow.screenToFlowPosition({ x: event.clientX, y: event.clientY })); }}
            onEdgeDoubleClick={(event, edge) => { if (!frozen) labelEdge(edge.id, event.clientX, event.clientY); }} onConnectEnd={onConnectEnd}
            onSelectionChange={onSelectionChange} onConnect={onConnect} onBeforeDelete={onBeforeDelete} isValidConnection={connection => connection.source !== connection.target}
            connectionMode={ConnectionMode.Loose} snapToGrid snapGrid={[canvasLimits.grid, canvasLimits.grid]} elevateNodesOnSelect={false} elevateEdgesOnSelect
            nodesDraggable={!frozen} nodesConnectable={!frozen} edgesReconnectable={false} deleteKeyCode={frozen || sketch ? null : ["Backspace", "Delete"]}
            multiSelectionKeyCode={["Shift", "Meta", "Control"]} zoomOnDoubleClick={false} minZoom={0.02} maxZoom={4}
            defaultViewport={focusTarget ? undefined : savedViewport} fitView={!!focusTarget} fitViewOptions={focusFit}
            onlyRenderVisibleElements={hasStudy}
            onMoveEnd={(_, viewport) => localStorage.setItem(viewportKey(vault, meta.file), JSON.stringify(viewport))}
            forceColorMode={colorMode} ariaLabelConfig={aria} proOptions={{ hideAttribution: true }} aria-label={t("Board cards")}>
            <Background gap={canvasLimits.grid} />
            <Controls showInteractive={false} onFitView={() => fitBoard()} />
            {nodes.length > 0 && <MiniMap pannable zoomable />}
            {!nodes.length && !readOnly && <p className="canvas-empty">{t("Double-click the board or press Ctrl+Enter to add a card.")}</p>}
            <Panel position="top-left" className="canvas-toolbar" aria-label={t("Board tools")}>
              {!frozen && <>
                {folderNotes.length > 0 && <button type="button" data-board-tool="notes" aria-expanded={adding} onClick={() => setAdding(!adding)} title={t("Put notes from this folder on the board")}><FilePlus2 size={15} />{t("Add notes")}</button>}
                <button type="button" onClick={() => addText()} title={`${t("Add text card")} (Ctrl+Enter)`}><StickyNote size={15} />{t("Text card")}</button>
                <button type="button" onClick={addSticky} title={t("Add a sticky note")} data-board-tool="sticky"><StickyNote size={15} className="canvas-sticky-icon" />{t("Sticky")}</button>
                <button type="button" onClick={() => void addPicture()} title={t("Add a photo card from a picture file")} data-board-tool="photo"><ImageIcon size={15} />{t("Picture")}</button>
                <button type="button" aria-pressed={drawing === "pen"} onClick={() => setDrawing(drawing === "pen" ? null : "pen")} title={t("Draw with the pen (Escape stops)")} data-board-tool="pen"><PenLine size={15} />{t("Pen")}</button>
                <button type="button" aria-pressed={drawing === "arrow"} onClick={() => setDrawing(drawing === "arrow" ? null : "arrow")} title={t("Draw a free arrow (Escape stops)")} data-board-tool="arrow"><ArrowUpRight size={15} />{t("Arrow")}</button>
                <button type="button" onClick={() => setSketch({})} title={t("Draw a sketch card")} data-board-tool="sketch"><Shapes size={15} />{t("Sketch")}</button>
                <button type="button" onClick={group} disabled={!selected.length} title={`${t("Group selected cards")} (Ctrl+G)`}><Group size={15} />{t("Group")}</button>
                <button type="button" onClick={connect} disabled={!selected.length} aria-pressed={!!linking} data-board-link title={`${t("Link the selected card to the next one you press")} (Ctrl+L)`}><Link2 size={15} />{t("Link")}</button>
                <button type="button" onClick={() => togglePin()} disabled={!selected.length} title={`${t("Pin or unpin the selected cards")} (P)`} aria-label={t("Pin")}><Pin size={15} /></button>
                <button type="button" onClick={() => remove(selection.current, selectedEdges)} disabled={!selected.length && !selectedEdges.length} title={`${t(partPicked ? "Take off" : "Delete")} (Delete)`} aria-label={t(partPicked ? "Take off" : "Delete")} data-board-take-off={partPicked || undefined}>{partPicked ? <><Minus size={15} />{t("Take off")}</> : <Trash2 size={15} />}</button>
                {off > 0 && <button type="button" data-board-bring-back onClick={returnParts} title={t("Return every part taken off this board to its place")}><CornerUpLeft size={15} />{t("Bring back {{count}}", { count: off })}</button>}
                <button type="button" onClick={undo} disabled={!history.past.length} title={`${t("Undo")} (Ctrl+Z)`} aria-label={t("Undo")}><Undo2 size={15} /></button>
                <button type="button" onClick={redo} disabled={!history.future.length} title={`${t("Redo")} (Ctrl+Shift+Z)`} aria-label={t("Redo")}><Redo2 size={15} /></button>
                {studyPlan && <button type="button" data-board-tool="plan" aria-pressed={planning} onClick={() => setPlanning(!planning)} title={t("Pick notes and get a reading order, links and cards to accept or reject")}><Sparkles size={15} />{t("AI study plan")}</button>}
              </>}
              <button type="button" data-canvas-fold aria-pressed={outline} onClick={() => setOutline(open => !open)}
                title={t("Fold the board into a read-only outline: groups become headings, cards bullets, connections arrows")}><ListTree size={15} />{t("Fold board")}</button>
              {askTutor && <button type="button" onClick={() => setPreview(clipText)} disabled={!clipText} title={t("Ask Tutor about the selected clips")}><Sparkles size={15} />{t("Ask Tutor")}</button>}
              {layers.length > 0 && <span className="canvas-layer-filter" role="group" aria-label={t("Show cards by layer")}>
                {layers.map(({ layer, count }) => <button type="button" key={layer} data-canvas-layer={layer} aria-pressed={!hidden.has(layer)}
                  title={t(hidden.has(layer) ? "Show cards from the {{layer}} layer" : "Hide cards from the {{layer}} layer", { layer: layerName(layer) })}
                  onClick={() => toggleLayer(layer)}>{hidden.has(layer) ? <EyeOff size={14} aria-hidden="true" /> : <Eye size={14} aria-hidden="true" />}{layerName(layer)}<small>{count}</small></button>)}
              </span>}
            </Panel>
            {nodes.length > 0 && <Panel position="bottom-center" className="canvas-toolbar canvas-powers" aria-label={t("Board powers")}>
              <label className="canvas-search"><Search size={14} aria-hidden="true" />
                <input ref={search} type="search" value={query} placeholder={t("Search the board")} aria-label={t("Search the board")}
                  onChange={event => setQuery(event.target.value)} onKeyDown={event => { if (event.key === "Escape" && query) { event.stopPropagation(); setQuery(""); } }} />
                {matches && <small aria-live="polite">{t("{{count}} found", { count: matches.size })}</small>}
              </label>
              <button type="button" aria-pressed={follow} onClick={() => flip(followKey, !follow, setFollow, "on")} title={t("Arrow keys walk along the strings (Alt+arrow always does)")}><Footprints size={15} />{t("Follow")}</button>
              <button type="button" aria-pressed={corcho} onClick={() => flip(skinKey, !corcho, setCorcho, "corcho")} title={t("Cork board look: paper, pins and yarn. The file does not change.")}><Pin size={15} />{t("Cork")}</button>
              {!frozen && <>
                <button type="button" onClick={() => tidy("tree")} disabled={!nodes.length} title={t("Lay out connected cards as a tree (Undo restores)")}><GitFork size={15} />{t("Tidy")}</button>
                <button type="button" onClick={() => tidy("radial")} disabled={!nodes.length} title={t("Lay out connected cards as a mind map (Undo restores)")}><Network size={15} />{t("Mind map")}</button>
              </>}
              <button type="button" onClick={play} disabled={!order.length} title={t("Play the story along the strings, from the selected card")}><Play size={15} />{t("Play")}</button>
              {host.native && <><button type="button" onClick={() => void capture("png")} title={t("Save the board as on screen as a PNG")} aria-label={t("Export PNG")}><ImageIcon size={15} />PNG</button>
              <button type="button" onClick={() => void capture("print")} title={t("Print the board as on screen to PDF")} aria-label={t("Print board")}><Printer size={15} />{t("Print")}</button></>}
              {<button type="button" aria-pressed={ledgerOpen} aria-controls={ledgerOpen ? "canvas-ledger" : undefined} onClick={() => setLedgerOpen(!ledgerOpen)}
                title={t("Claim ledger: contradictions and cards with no source")}><Scale size={15} />{t("Ledger")}<small>{ledger.contradictions.length + ledger.unsourced.length}</small></button>}
              {!frozen && selectedEdges.length > 0 && <span className="canvas-relations" role="group" aria-label={t("Connection type")}>
                {(["supports", "contradicts"] as const).map(relation => <button type="button" key={relation} data-relation={relation}
                  aria-pressed={selectedEdges.every(id => edgeRelation(canvasEdges(canvas).find(edge => edge.id === id)) === relation)}
                  onClick={() => relate(relation)} title={`${relationName(relation)} (${relation === "supports" ? "S" : "C"})`}>{relationName(relation)}</button>)}
                <button type="button" onClick={weigh} title={`${t("Weight: how strongly")} (W)`}>{t("Weight {{weight}}", { weight: edgeWeight(canvasEdges(canvas).find(edge => edge.id === selectedEdges[0])) })}</button>
              </span>}
              {linking && <div className="canvas-stage" role="status" data-board-linking>
                <span>{t("Press the card it leads to.")}</span>
                <button type="button" onClick={() => setLinking(null)}>{t("Cancel")}</button>
              </div>}
              {playing && <div className="canvas-stage" role="region" aria-label={t("Story play")}>
                <span aria-live="polite">{t("Card {{index}} of {{total}}", { index: playing.index + 1, total: playing.order.length })}<strong>{cardName(playing.order[playing.index])}</strong></span>
                <button type="button" onClick={() => step(-1)} disabled={!playing.index}>{t("Back")}</button>
                {playing.index < playing.order.length - 1 && <button type="button" className="canvas-primary" onClick={() => step(1)}>{t("Next")}</button>}
                <button type="button" className={playing.index < playing.order.length - 1 ? undefined : "canvas-primary"} onClick={stop}>{t("Stop")}</button>
              </div>}
            </Panel>}
          </ReactFlow>
          {!playing && (!readOnly || scraps.length > 0) && <ScrapsPanel scraps={scraps} pictures={pictures} target={toCorner} readOnly={readOnly} take={!readOnly && canvasNodes(canvas).some(node => selected.includes(node.id) && canScrap(node)) ? () => { if (intoScraps(selected)) shell.current?.focus({ preventScroll: true }); } : undefined} add={text => keepScrap({ type: "text", text, width: 260, height: 140 })}
            addPicture={() => void scrapPicture()} put={putScrap} remove={id => remove([id], [])} dropFiles={host.canvasDrop && (event => dropCards([...event.dataTransfer.files], treeFile(event), { x: 0, y: 0 }, true))} />}
          {studyPlan && !readOnly && <BoardStudyPlan vault={vault} folder={(initial.note ?? meta.file).split("/").slice(0, -1).join("/")} tools={studyPlan} history={history} board={historyRef} commit={commit} say={setNotice}
            open={planning} hidden={!!playing} close={() => { setPlanning(false); shell.current?.focus({ preventScroll: true }); }} leaveFor={leaveFor} />}
          {drawing && <InkOverlay arrow={drawing === "arrow"} toFlow={point => flow.screenToFlowPosition(point)} done={saveInk} />}
          {nodes.length === 0 && !readOnly && <div className="canvas-empty" data-canvas-empty>
            <div className="canvas-empty-card">
              <strong>{t("Blank canvas board")}</strong>
              <p>{t("Add a card or drag connection handles between ideas. To send selected words here, use Send to, then Note board or A board you pick. To send Glass notes, use Send to board.")}</p>
              <button type="button" onClick={() => addText()}><StickyNote size={14} aria-hidden="true" />{t("Add text card")}</button>
              {studyPlan && <button type="button" className="ai-plan-open" onClick={() => setPlanning(true)}><Sparkles size={14} aria-hidden="true" />{t("AI study plan")}</button>}
            </div>
          </div>}
        </div>
      </Cards.Provider>
      {labeling && <input className="canvas-editor canvas-edge-editor" style={{ left: labeling.x, top: labeling.y }} aria-label={t("Label text")} autoFocus
        defaultValue={String(canvasEdges(canvas).find(edge => edge.id === labeling.id)?.label ?? "")}
        onBlur={event => finishLabel(event.currentTarget.value)}
        onKeyDown={event => {
          event.stopPropagation();
          if (event.key === "Escape") { event.preventDefault(); finishLabel(null); }
          else if (event.key === "Enter") { event.preventDefault(); finishLabel(event.currentTarget.value); }
        }} />}
      {adding && <AddNotes notes={offBoard} add={putNotes} close={() => { setAdding(false); shell.current?.focus({ preventScroll: true }); }} />}
      {outline && <aside className="canvas-preview canvas-outline" data-canvas-outline aria-label={t("Board outline")}>
        <h3>{t("Board outline")}</h3>
        <p className="board-hint">{t("Read only. It is rebuilt from the board every time the board changes.")}</p>
        <RenderedHtml className="canvas-markdown canvas-outline-body" tabIndex={0} html={outlineHtml} />
        <div className="canvas-preview-actions">
          <button type="button" data-canvas-outline-close title={`${t("Close the outline and go back to the board")} (Esc)`} onClick={() => { setOutline(false); shell.current?.focus({ preventScroll: true }); }}>{t("Close")}</button>
        </div>
      </aside>}
      {ledgerOpen && <aside id="canvas-ledger" className="canvas-ledger" aria-label={t("Claim ledger")}>
        <header><h3>{t("Claim ledger")}</h3><button type="button" aria-label={t("Close ledger")} onClick={() => setLedgerOpen(false)}><X size={14} /></button></header>
        <h4>{t("Contradictions")} <small>{ledger.contradictions.length}</small></h4>
        {ledger.contradictions.length ? <ul>{ledger.contradictions.map(item => <li key={item.edge}><button type="button" data-ledger-contradiction={item.edge} onClick={() => reach(item.from)}>
          {t("{{from}} contradicts {{to}}", { from: cardName(item.from), to: cardName(item.to) })}</button></li>)}</ul> : <p className="board-hint">{t("None yet.")}</p>}
        <h4>{t("No source")} <small>{ledger.unsourced.length}</small></h4>
        {ledger.unsourced.length ? <ul>{ledger.unsourced.map(id => <li key={id}><button type="button" data-ledger-unsourced={id} onClick={() => reach(id)}>{cardName(id)}</button></li>)}</ul>
          : <p className="board-hint">{t("Every claim card cites a source.")}</p>}
      </aside>}
      {sketch && <Suspense fallback={<div className="canvas-sketch" role="status"><Loader2 size={22} className="board-spin" /></div>}>
        <SketchCard svg={sketch.svg} handle={sketchHandle} done={saveSketch} cancel={() => { setSketch(null); shell.current?.focus({ preventScroll: true }); }} />
      </Suspense>}
      {preview !== null && <div className="canvas-preview" role="dialog" aria-modal="true" aria-label={t("Context sent to Tutor")}>
        <h3>{t("Context sent to Tutor")}</h3>
        <p className="board-hint">{t("Only these selected clips are shared. Nothing else on the board is sent.")}</p>
        <pre>{preview}</pre>
        <div className="canvas-preview-actions">
          <button type="button" onClick={() => setPreview(null)}>{t("Cancel")}</button>
          <button type="button" className="canvas-primary" autoFocus onClick={() => { const text = preview; leaveFor(() => { setPreview(null); askTutor?.(text); }); }}>{t("Open in Tutor")}</button>
        </div>
      </div>}
    </section>
  </div>;
}

function Picker({ vault, close, open, problem, study, note, openNoteBoard }: { note?: string; openNoteBoard?(): void; vault: string; close(): void; open(board: CanvasBoard): void; problem: string; study?: StudySnapshot }) {
  const [files, setFiles] = useState<{ file: string; name: string }[] | null>(null);
  const [name, setName] = useState(study ? t("Memory palace") : "");
  const [error, setError] = useState(problem);
  const [busy, setBusy] = useState(false), pending = useRef(false), picker = useRef<HTMLElement>(null);
  useTabTrap(picker);
  useEffect(() => {
    void host.canvas!({ action: "list" }).then(result => setFiles(result.files)).catch(failure => setError(errorText(failure)));
  }, [vault]);
  async function choose(request: { action: "read"; file: string } | { action: "create"; name: string }) {
    if (pending.current) return;
    pending.current = true; setBusy(true); setError("");
    try {
      const board: CanvasBoard = await host.canvas!(request);
      open(board);
    } catch (failure) { setError(errorText(failure)); }
    finally { pending.current = false; setBusy(false); }
  }
  const [naming, setNaming] = useState(!!study);
  const mine = study || !openNoteBoard ? undefined : note, others = files?.filter(file => !mine || file.file !== boardFileForNote(mine));
  const title = study ? t("Memory palace") : t("All boards");
  const dismiss = () => { if (!pending.current) close(); };
  return <div className="board-picker-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) dismiss(); }} onKeyDown={event => { if (event.key === "Escape") dismiss(); }}>
    <section ref={picker} className="board-picker canvas-picker" role="dialog" aria-modal="true" aria-label={title} aria-busy={busy}>
      <header role="none"><h2>{title}</h2><button type="button" aria-label={t("Close")} onClick={dismiss} autoFocus={!!study} disabled={busy}>×</button></header>
      {study && <p className="board-hint">{t("Choose a board or create one for this study sheet.")}</p>}
      {error && <p className="board-warning" role="alert">{error}</p>}
      {!files && !error && <p className="board-hint"><Loader2 size={13} className="board-spin" /> {t("Loading boards…")}</p>}
      {files && !files.length && !mine && <p className="board-hint">{t("No .canvas boards in this folder yet.")}</p>}
      {(mine || !!others?.length) && <ul>{mine && <li><button type="button" data-note-board disabled={busy} autoFocus onClick={openNoteBoard}>{mine.split("/").pop()!.replace(noteFile, "")}<span>{t("This note's board")}</span></button></li>}
        {others?.map(file => <li key={file.file}><button type="button" disabled={busy} onClick={() => void choose({ action: "read", file: file.file })}>{file.name.replace(/\.canvas$/i, "")}<span>{file.file}</span></button></li>)}</ul>}
      {!naming && <button type="button" className="canvas-new" autoFocus={!mine} disabled={busy} onClick={() => setNaming(true)}><SquareDashed size={14} aria-hidden="true" />{t("New empty board")}</button>}
      {naming && <form onSubmit={event => { event.preventDefault(); void choose({ action: "create", name: name.trim() || t(study ? "Memory palace" : "Untitled board") }); }}>
        <input value={name} onChange={event => setName(event.target.value)} placeholder={t("Untitled board")} aria-label={t("New board name")} autoFocus={!study} disabled={busy} />
        <div className="dialog-actions"><button type="submit" className="primary-button" disabled={busy}>{t("New board")}</button></div>
      </form>}
    </section>
  </div>;
}

export default function CanvasView({ vault, folderNotes, request, close, openNote, askTutor, note, openNoteBoard, read, studyPlan }: CanvasViewProps) {
  // key: the file asked for, or the note whose own board is asked for (found or made by the host).
  const [opened, setOpened] = useState<{ key: string; board: CanvasBoard; parsed: ParsedBoard } | null>(null);
  const [error, setError] = useState("");
  const requested = request.filling ? undefined : request.note ? `\0note:${request.note}` : request.file;
  const wanted = requested ?? (request.last && !request.filling ? localStorage.getItem(lastBoardKey(vault)) ?? undefined : undefined);
  const [file, setFile] = useState(wanted);
  const [opening, setOpening] = useState({ at: request.at, wanted, requested, vault });
  if (opening.at !== request.at || opening.wanted !== wanted || opening.requested !== requested || opening.vault !== vault) {
    setOpening({ at: request.at, wanted, requested, vault });
    setFile(wanted);
    if (!wanted || requested || opening.vault !== vault) setOpened(null);
  }
  useEffect(() => {
    document.documentElement.classList.add("board-open");
    return () => { document.documentElement.classList.remove("board-open"); };
  }, []);
  // One open at a time: a new file cancels the old wait, and a host that never answers gets a message and the picker back.
  const [, boardActor] = useMachineActor(() => busyTaskMachine.provide({
    actors: {
      task: fromPromise<unknown, unknown>(async ({ input }) => {
        const { file } = input as { file: string };
        const note = file.startsWith("\0note:") ? file.slice(6) : undefined;
        return { key: file, value: await host.canvas!(note ? { action: "pair", note } : { action: "read", file }) as CanvasBoard };
      }),
    },
    actions: {
      finished: (_, output) => {
        const { key, value } = output as { key: string; value: CanvasBoard };
        setOpened({ key, board: value, parsed: parseCanvas(value.text) });
        // With no note open, Board returns to the board used last. One in app data is reached through its note.
        if (!value.home) localStorage.setItem(lastBoardKey(vault), value.file);
      },
      failed: ({ context }, problem) => {
        const { file, vault } = context.request as { file: string; vault: string };
        if (problem.reason === "timeout") setError(t("Opening the board took too long. Try again."));
        else {
          if (!file.startsWith("\0note:")) localStorage.removeItem(lastBoardKey(vault));
          setError(t(problem.message || "Not saved"));
        }
        setFile(undefined);
      },
    },
  }), { input: { timeout: boardOpenDeadline } });
  useEffect(() => {
    if (!file || opened?.key === file) return;
    boardActor.send({ type: "START", request: { file, vault } });
    return () => { boardActor.send({ type: "CANCEL" }); };
  }, [file, opened?.key, vault, boardActor]);
  const waiting = !!request.filling || !!file && opened?.key !== file;
  useEffect(() => {
    if (!waiting) return;
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") { event.preventDefault(); close(); } };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [waiting, close]);
  const open = (value: CanvasBoard) => {
    setOpened({ key: value.file, board: value, parsed: parseCanvas(value.text) });
    localStorage.setItem(lastBoardKey(vault), value.file); setError(""); setFile(value.file);
  };
  const showAll = () => { setOpened(null); setError(""); setFile(undefined); };
  if (!file && !request.filling) return <Picker note={note} openNoteBoard={openNoteBoard} vault={vault} close={close} open={open} problem={error || !request.note && request.problem || ""} study={request.study} />;
  if (waiting || !opened) return <div className="board-picker-backdrop" role="status" aria-label={t("Opening the board… Esc closes")} data-board-opening
    onClick={event => { if (event.target === event.currentTarget) close(); }}><Loader2 size={22} className="board-spin" /></div>;
  return <ReactFlowProvider>
    <Board key={`${opened.board.file}:${opened.board.hash}:${request.study ? request.at : ""}:${request.focusId ?? ""}`} board={opened.board} parsed={opened.parsed} vault={vault} folderNotes={folderNotes} clips={request.clips}
      study={request.study} focusId={request.focusId} problem={opened.key === requested ? request.problem : undefined} read={request.note && request.note === note && opened.key === requested ? read : undefined} close={close} showAll={showAll} openNote={openNote} askTutor={askTutor} studyPlan={studyPlan} />
  </ReactFlowProvider>;
}
