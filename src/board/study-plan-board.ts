// Accepted pieces of an AI study plan: what each one puts on the board, and the queue card it becomes.
import { allOpen, isScrap, linkParts, noteOf, withNotesOpen } from "../../shared/board-notes.mjs";
import { markdownElements } from "../../shared/element-model.mjs";
import { canvasEdges, canvasNodes, updateEdge, type CanvasNode, type JsonCanvas } from "../../shared/json-canvas.mjs";
import { clipSource } from "../../shared/papercut.mjs";
import { quotedLine, type PlanCard, type PlanItem, type PlanLink, type PlanOrder } from "../../shared/study-plan.mjs";
import { estudioSources, foldStudyCard, type FoldStudyCard } from "../components/fold/estudio-study.ts";
import { addNotes, type NoteText } from "./board-notes.ts";

export const isOrder = (item: PlanItem): item is PlanOrder => "notes" in item;
export const isLink = (item: PlanItem): item is PlanLink => "why" in item;
export const isCard = (item: PlanItem): item is PlanCard => "fields" in item;

// A symbol travels with every copy of the board that Undo and Redo keep, and is never written to the file.
const acceptsKey: unique symbol = Symbol("study plan accepts");
type Marked = JsonCanvas & { [acceptsKey]?: readonly string[] };
/** The accepts this state of the board holds. Undo goes back to a state without the last one. */
export const acceptsOn = (canvas: JsonCanvas): readonly string[] => (canvas as Marked)[acceptsKey] ?? [];

/** The notes whose text an accept needs. */
export const notesOf = (items: readonly PlanItem[]) => [...new Set(items.flatMap(item => isOrder(item) ? item.notes.map(({ note }) => note)
  : isLink(item) ? [item.from.note, item.to.note] : [item.note]))];

/** The first quote that no longer stands in its note, word for word. */
export function lostQuote(items: readonly PlanItem[], texts: ReadonlyMap<string, string>) {
  return items.flatMap(item => isLink(item) ? [item.from, item.to] : isCard(item) ? [{ note: item.note, quote: item.quote, anchor: item.fields.anchor }] : [])
    .find(({ note, quote, anchor }) => quotedLine(texts.get(note) ?? "", quote, anchor) === null);
}

const wholeNote = (node: CanvasNode, note: string) => noteOf(node) === note || node.type === "file" && node.file === note && node.subpath === undefined;
/** The part of a note that holds a quote, or the nearest above it; without a quote, the note's own card or its first part. */
function cardOf(canvas: JsonCanvas, note: string, quote?: { text: string; line: number }) {
  const nodes = canvasNodes(allOpen(canvas)).filter(node => !isScrap(node)), whole = nodes.find(node => wholeNote(node, note));
  const parts = nodes.flatMap(node => { const clip = clipSource(node); return clip?.file === note ? [{ node, line: clip.line }] : []; }).sort((a, b) => a.line - b.line);
  if (!quote) return (whole ?? parts[0]?.node)?.id;
  const above = parts.filter(part => part.line <= quote.line);
  return ((above.findLast(part => String(part.node.text ?? "").includes(quote.text)) ?? above.at(-1))?.node ?? whole ?? parts[0]?.node)?.id;
}

/** The cards on the board that hold the notes an accept chained or linked. */
export function noteCards(canvas: JsonCanvas, items: readonly PlanItem[]) {
  const notes = notesOf(items.filter(item => !isCard(item)));
  return canvasNodes(canvas).filter(node => !isScrap(node) && notes.some(note => wholeNote(node, note) || clipSource(node)?.file === note));
}

const columnOf = 6, below = 60, beside = 320;
// A link's reason is one line of text at the middle of its line, behind the cards. Side by side it has only the gap between
// two cards to be read in; one above the other it has the free width at both sides.
function inColumns(canvas: JsonCanvas, before: JsonCanvas, order: readonly string[]): JsonCanvas {
  const old = new Set(canvasNodes(before).map(node => node.id)), turn = (node: CanvasNode) => order.indexOf(noteOf(node) ?? "");
  const added = canvasNodes(canvas).filter(node => !old.has(node.id)).sort((a, b) => turn(a) - turn(b));
  if (added.length < 2) return canvas;
  const left = Math.min(...added.map(node => node.x)), top = Math.min(...added.map(node => node.y));
  const wide = Math.max(...added.map(node => node.width)) + beside, high = Math.max(...added.map(node => node.height)) + below;
  const placed = new Map(added.map((node, at) => [node.id, { ...node, x: left + Math.floor(at / columnOf) * wide, y: top + at % columnOf * high }]));
  return { ...canvas, nodes: canvasNodes(canvas).map(node => placed.get(node.id) ?? node) };
}

/** One accept on the board: the notes it names, the reading order as a chain and each link between the parts it quotes. */
export function putOnBoard(canvas: JsonCanvas, id: string, items: readonly PlanItem[], notes: readonly NoteText[]): JsonCanvas {
  const texts = new Map(notes.map(({ file, text }) => [file, text])), textOf = (note: string) => texts.get(note) ?? "";
  const files = notesOf(items.filter(item => !isCard(item)));
  let next = inColumns(addNotes(canvas, files.map(file => ({ file, text: textOf(file) }))), canvas, files);
  const link = (from: string | undefined, to: string | undefined, label?: string) => {
    if (!from || !to) return;
    const linked = linkParts(next, { from, to, ...(label ? { label } : {}) });
    // Two cards hold one link each way round, so the reason joins the words that link already has.
    next = linked !== next || !label ? linked : withNotesOpen(next, open => {
      const there = canvasEdges(open).find(edge => edge.fromNode === from && edge.toNode === to), words = String(there?.label ?? "");
      return !there || words.includes(label) ? open : updateEdge(open, there.id, { label: words ? `${words}; ${label}` : label });
    });
  };
  for (const item of items) {
    if (isOrder(item)) item.notes.slice(1).forEach(({ note }, at) => link(cardOf(next, item.notes[at].note), cardOf(next, note)));
    else if (isLink(item)) {
      const [from, to] = [item.from, item.to].map(({ note, quote, anchor }) => cardOf(next, note, { text: quote, line: quotedLine(textOf(note), quote, anchor) ?? 1 }));
      link(from, to, item.why);
    }
  }
  return { ...next, [acceptsKey]: [...acceptsOn(canvas), id] } as Marked;
}

/** The review card an accepted draft becomes, tied to the smallest part of the note that holds its quote. */
export function queueCard({ quote, fields }: PlanCard, text: string): FoldStudyCard | null {
  const content = text.replace(/\r\n?/g, "\n"), line = quotedLine(content, quote, fields.anchor);
  if (line === null) return null;
  const elements = markdownElements(content), find = estudioSources(content);
  const cards = elements.filter(element => element.line <= line && element.endLine >= line)
    .sort((a, b) => Number(b.text.includes(quote)) - Number(a.text.includes(quote)) || a.text.length - b.text.length)
    .flatMap(element => foldStudyCard("plan", element.id, { text: element.text, headings: element.headings, column: element.column,
      row: element.kind === "table-cell" ? elements.filter(other => other.kind === "table-cell" && other.line === element.line).map(other => other.text) : undefined },
    fields.question, fields.answer) ?? []);
  return cards.find(card => find(card.source)) ?? cards[0] ?? null;
}
