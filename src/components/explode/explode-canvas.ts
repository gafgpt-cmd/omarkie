// OM-154: fills a note's board (a standard JSON Canvas `.canvas` file) with the note's parts and marks.
// A fill adds what is missing and never moves, resizes or drops a card.
import {
  addEdge, addNode, updateNode, canvasIds, canvasLimits, canvasNodes, emptyCanvas, newCanvasId, nodeBounds, snapToGrid,
  type CanvasNode, type CanvasRect, type JsonCanvas,
} from "../../../shared/json-canvas.mjs";
import { closedNote, isOpenNote, isScrap, noteBox, noteOf, noteOwners, overlaps, settleBoard, tuckIn, withNotesOpen, wrapNote } from "../../../shared/board-notes.mjs";
import { goneKey, partIdKey, partKeys, partStrokesKey, takenOff, takenOffKey, type TakenOff } from "../../../shared/board-off.mjs";
import { cardLink, linkKey, sentWords } from "../../../shared/board-links.mjs";
import { kindKey } from "../../../shared/board-powers.mjs";
import { clipKey } from "../../../shared/papercut.mjs";
import type { ExplodeLayout } from "./explode-model";

/** Every part and mark a board holds a card for, in a closed note too, or had taken off it, each stroke of a drawing included. */
export const boardMarks = (canvas: JsonCanvas): ReadonlySet<unknown> =>
  new Set([...canvasNodes(canvas), ...takenOff(canvas).map(entry => entry.node)].flatMap(node => [node, ...closedNote(node)?.nodes ?? []]).flatMap(partKeys));
/** A mark whose strokes are partly on the board brings only the ones that are not. */
export function withNewInk(layout: ExplodeLayout, held: ReadonlySet<unknown>): ExplodeLayout {
  return { ...layout, artefacts: layout.artefacts.flatMap(item => {
    const fresh = (item.strokes ?? []).filter(stroke => !held.has(`a:${stroke.id}`));
    if (!fresh.length || fresh.length === item.strokes!.length) return [item];
    return held.has(item.id) ? [item, { ...item, id: `a:${fresh[0].id}`, y: item.y + item.h + 16, strokes: fresh }] : [{ ...item, strokes: fresh }];
  }) };
}
const noteExtension = /\.(md|markdown|mdown)$/i;

/** Canonical vault-relative `.canvas` path paired 1:1 with a Markdown note. */
export function boardFileForNote(note: string): string {
  const clean = note.replace(/\\/g, "/").replace(/^\/+/, "");
  return noteExtension.test(clean) ? clean.replace(noteExtension, ".canvas") : `${clean}.canvas`;
}

function textKey(source: string): string {
  const normal = source.trim().replace(/\s+/gu, " ");
  let hash = 0x811c9dc5;
  for (let i = 0; i < normal.length; i++) hash = Math.imul(hash ^ normal.charCodeAt(i), 0x01000193);
  return `t:${(hash >>> 0).toString(36)}:${normal.length}`;
}

function partKey(source: string, seen: Map<string, number>): string {
  const base = textKey(source);
  const occurrence = seen.get(base) ?? 0;
  seen.set(base, occurrence + 1);
  return `${base}:${occurrence}`;
}

const clipOf = (node: CanvasNode, note: string) => {
  const clip = node[clipKey] as { file?: unknown; line?: unknown } | undefined;
  return clip?.file === note && typeof clip.line === "number" ? clip.line : undefined;
};
/** What a part's card says: its source, up to what a card holds. */
const partText = (source: string) => source.trim().slice(0, 4000);
/** A block sent from the page: its part's words, then a line naming the note. */
const isSent = (node: CanvasNode) => node.type === "text" && cardLink(node)?.kind === "tile";
const cardText = (node: CanvasNode) => isSent(node) ? sentWords(node) : String(node.text);
const wordsOf = (text: string) => new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu));
const shared = (left: string, right: string) => { const words = wordsOf(right); return [...wordsOf(left)].filter(word => words.has(word)).length; };

type Moved = { was: number; now: number };
/** The lines a part may be on now: as far from the unchanged part above or below it as it was. */
function placesOf(line: number, anchors: Moved[]) {
  const sorted = [...anchors].sort((a, b) => a.was - b.was);
  const near = [sorted.findLast(anchor => anchor.was < line), sorted.find(anchor => anchor.was > line)];
  const places = near.flatMap(anchor => anchor ? [line + anchor.now - anchor.was] : []);
  return new Set(places.length ? places : [line]);
}
// A paragraph edited in the note has a new key. Its card, on the board or taken off it, is found by its place.
// Where both places hold a new part, the more alike one is it.
function editedParts<T extends { line: number; text: string }>(cards: T[], anchors: Moved[], parts: { line: number; source: string }[]) {
  const open = new Map(parts.map(part => [part.line, part])), pairs = new Map<number, T>();
  for (const card of cards) {
    const found = [...placesOf(card.line, anchors)].flatMap(line => open.get(line) ?? [])
      .sort((a, b) => shared(card.text, b.source) - shared(card.text, a.source))[0];
    if (!found) continue;
    open.delete(found.line);
    pairs.set(found.line, card);
  }
  return pairs;
}

const aside = 80, between = 40;
/** Where new cards go: where the layout puts them beside their neighbour's card, else in a free column right of the board. */
function placer(held: CanvasRect[]) {
  const boxes = [...held], bounds = nodeBounds(held);
  const column = bounds ? snapToGrid(bounds.x + bounds.width + aside) : 0;
  return (item: CanvasRect, neighbour?: { was: { x: number; y: number }; card: CanvasRect }): CanvasRect => {
    const delta = neighbour ? { x: neighbour.card.x - neighbour.was.x, y: neighbour.card.y - neighbour.was.y } : { x: 0, y: 0 };
    let box = { ...item, x: snapToGrid(item.x + delta.x), y: snapToGrid(item.y + delta.y) };
    if (bounds && boxes.some(other => overlaps(box, other))) {
      box = { ...box, x: column };
      for (let hit; (hit = boxes.find(other => overlaps(box, other)));) box = { ...box, y: snapToGrid(hit.y + hit.height + between) };
    }
    boxes.push(box);
    return box;
  };
}

/** Fill a note's board from its layout. The same canvas comes back when nothing is missing. */
export function explodeToCanvas(layout: ExplodeLayout, note: string, existing?: JsonCanvas,
  drawings: ReadonlyMap<string, { file: string; width: number; height: number }> = new Map()): {
  canvas: JsonCanvas;
  focusMap: Record<string, string>;
} {
  let canvas: JsonCanvas = existing ?? emptyCanvas();
  const taken = canvasIds(canvas), off = takenOff(canvas).map(entry => ({ ...entry }));
  const byKey = new Map<string, string>(), offByKey = new Map<string, TakenOff>();
  const cards = new Map(canvasNodes(canvas).map(node => [node.id, node]));
  // A part is named by its words, and two notes on the board can hold the same ones: another note's parts are its own.
  const notes = new Set([...cards.values(), ...off.map(entry => entry.node)].map(noteOf));
  const foreign = (node: CanvasNode) => { const file = (node[clipKey] as { file?: string } | undefined)?.file; return file !== undefined && file !== note && notes.has(file); };
  const near = [...cards.values()].filter(node => !foreign(node));
  // A card's own mark counts before a stroke inside another drawing.
  for (const node of near) { const own = node[partIdKey]; if (typeof own === "string" && own) byKey.set(own, node.id); }
  for (const node of near) for (const key of partKeys(node)) if (!byKey.has(key)) byKey.set(key, node.id);
  for (const entry of off) if (!foreign(entry.node)) for (const key of partKeys(entry.node)) if (!byKey.has(key)) offByKey.set(key, entry);
  const focusMap: Record<string, string> = {};
  // A taken-off card keeps its place free, for Bring back.
  const place = placer([...cards.values(), ...off.map(entry => entry.node)]);
  const add = (key: string, node: CanvasNode) => { taken.add(node.id); canvas = addNode(canvas, node); cards.set(node.id, node); byKey.set(key, node.id); };
  const change = (id: string, patch: Record<string, unknown>) => { canvas = updateNode(canvas, id, patch); cards.set(id, { ...cards.get(id)!, ...patch } as CanvasNode); };

  const rekey = (key: string, id?: string, entry?: TakenOff) => {
    byKey.delete(key);
    offByKey.delete(key);
    if (id) { change(id, { [partIdKey]: key }); byKey.set(key, id); }
    else if (entry) { entry.node = { ...entry.node, [partIdKey]: key }; offByKey.set(key, entry); }
  };
  const swap = (one: string, two: string) => {
    const [id, entry, otherId, otherEntry] = [byKey.get(one), offByKey.get(one), byKey.get(two), offByKey.get(two)];
    rekey(one, otherId, otherEntry);
    rekey(two, id, entry);
  };

  const seen = new Map<string, number>();
  const keyed = layout.parts.map(part => ({ part, key: partKey(part.source, seen) }));
  const holderOf = (key: string) => byKey.has(key) ? cards.get(byKey.get(key)!) : offByKey.get(key)?.node;
  const moved = (list: typeof keyed) => list.flatMap(({ part, key }): Moved[] => {
    const holder = holderOf(key), was = holder && clipOf(holder, note);
    return was === undefined ? [] : [{ was, now: part.line }];
  });
  // Paragraphs with the same words differ only by their count, so once one of them is edited, added or removed the count
  // names the wrong card. Where a board and the note hold a different number of them, each takes the card in its place.
  const baseOf = (key: string) => key.slice(0, key.lastIndexOf(":"));
  const same = new Map<string, string[]>();
  for (const key of [...byKey.keys(), ...offByKey.keys()]) if (key.startsWith("t:")) same.set(baseOf(key), [...same.get(baseOf(key)) ?? [], key]);
  const uneven = ({ key }: { key: string }) => same.has(baseOf(key)) && same.get(baseOf(key))!.length !== seen.get(baseOf(key));
  const steady = moved(keyed.filter(item => !uneven(item)));
  for (const { part, key } of keyed.filter(uneven)) {
    const there = (name: string) => { const holder = holderOf(name), line = holder && !holder[goneKey] ? clipOf(holder, note) : undefined; return line !== undefined && placesOf(line, steady).has(part.line); };
    const other = there(key) ? undefined : same.get(baseOf(key))!.find(there);
    if (other) swap(key, other);
  }
  // Words that left the note and are back: a card counted past the note's own paragraphs is theirs.
  const counted = new Set(keyed.map(({ key }) => key));
  for (const key of counted) if (!holderOf(key)) {
    const spare = same.get(baseOf(key))?.find(name => !counted.has(name) && holderOf(name));
    if (spare) swap(key, spare);
  }
  const anchors = moved(keyed), used = new Set<unknown>(keyed.flatMap(({ key }) => byKey.get(key) ?? offByKey.get(key) ?? []));
  // A block sent since the last fill is the card of the part with its words, of equal ones the part on its line. It comes
  // after the anchors: its line is today's, and theirs are the last fill's.
  for (const node of [...cards.values()]) {
    const link = cardLink(node);
    if (!isSent(node) || link!.file !== note || node[partIdKey] !== undefined) continue;
    const words = textKey(sentWords(node)), free = keyed.filter(({ part, key }) => !byKey.has(key) && textKey(partText(part.source)) === words);
    const own = free.find(({ part }) => part.line === link!.line) ?? free[0];
    if (!own) continue;
    rekey(own.key, node.id);
    change(node.id, { [clipKey]: { file: note, line: own.part.line } });
    used.add(node.id);
  }
  const isPart = (node: CanvasNode) => String(node[partIdKey]).startsWith("t:");
  const isOwn = (node: CanvasNode) => node.type !== "text" || !String(node[partIdKey]).startsWith(`${textKey(cardText(node))}:`);
  const loose: { line: number; text: string; id?: string; entry?: TakenOff }[] = [];
  const look = (node: CanvasNode, holder: { id?: string; entry?: TakenOff }) => {
    const line = isPart(node) && !used.has(holder.id ?? holder.entry) ? clipOf(node, note) : undefined;
    // Only a card still holding its paragraph follows the note: one rewritten on the board is the writer's own and stays.
    if (line === undefined || node[goneKey] || holder.id && isOwn(node)) return;
    loose.push({ line, text: String(isOwn(node) ? (node[clipKey] as { quote?: unknown }).quote ?? "" : cardText(node)), ...holder });
  };
  // What a part writes on its card. A sent block keeps the line naming the note and holds no quote, which would make it a
  // snapshot; its link follows the part until the reader re-anchors it.
  const written = (node: CanvasNode, clip: { file: string; quote: string; line: number }, text?: string) => {
    if (!isSent(node)) return { ...(text === undefined ? {} : { text }), [clipKey]: clip };
    return {
      ...(text === undefined ? {} : { text: text + String(node.text).slice(sentWords(node).length) }), [clipKey]: { file: note, line: clip.line },
      ...(cardLink(node)!.line === clipOf(node, note) ? { [linkKey]: { ...node[linkKey] as object, line: clip.line } } : {}),
    };
  };
  for (const node of cards.values()) look(node, { id: node.id });
  for (const entry of off) look(entry.node, { entry });
  const edited = editedParts(loose, anchors, keyed.filter(({ key }) => !byKey.has(key) && !offByKey.has(key)).map(({ part }) => part));

  const partCards = new Map<string, string>(), found = new Set<unknown>();
  let above: { was: { x: number; y: number }; card: CanvasRect } | undefined;
  for (const { part, key } of keyed) {
    const text = partText(part.source), clip = { file: note, quote: text.slice(0, 240), line: part.line };
    const match = edited.get(part.line);
    let id: string | undefined = byKey.get(key);
    const entry = id ? undefined : offByKey.get(key) ?? match?.entry;
    if (entry) {
      // Off the board it still follows the note, so Bring back returns today's words, unless the card had its own.
      entry.node = { ...entry.node, ...written(entry.node, clip, isOwn(entry.node) ? undefined : text), [partIdKey]: key, [goneKey]: undefined } as CanvasNode;
      found.add(entry);
      continue;
    }
    if (id) change(id, { ...written(cards.get(id)!, clip), [goneKey]: undefined });
    else if (match?.id) change(id = match.id, { ...written(cards.get(match.id)!, clip, text), [partIdKey]: key });
    else {
      const box = place({ x: part.x, y: part.y, width: Math.max(canvasLimits.minSize, snapToGrid(part.w)), height: Math.max(canvasLimits.minSize, snapToGrid(part.h)) }, above);
      id = newCanvasId(taken);
      add(key, { id, type: "text", text, ...box, [partIdKey]: key, [clipKey]: clip });
    }
    found.add(id);
    focusMap[part.id] = id;
    partCards.set(part.id, id);
    above = { was: part, card: cards.get(id)! };
  }

  const partById = new Map(layout.parts.map(part => [part.id, part]));
  for (const artefact of layout.artefacts) {
    const held = byKey.get(artefact.id);
    if (held) { focusMap[artefact.id] = held; continue; }
    if (offByKey.has(artefact.id)) continue;
    const words = [artefact.text, artefact.question, artefact.answer].filter(Boolean).join("\n\n").trim().slice(0, 4000);
    const text = words || (artefact.kind === "question" ? "?" : ""), drawing = drawings.get(artefact.id);
    // A mark with no words and no drawing gets no card: its kind's name is not something the writer wrote.
    if (!text && !drawing) continue;
    const part = partById.get(artefact.part), partCard = partCards.get(artefact.part), id = newCanvasId(taken);
    const box = place({ x: artefact.x, y: artefact.y, width: Math.max(canvasLimits.minSize, snapToGrid(drawing?.width ?? artefact.w)),
      height: Math.max(canvasLimits.minSize, snapToGrid(drawing?.height ?? artefact.h)) }, part && partCard ? { was: part, card: cards.get(partCard)! } : above);
    add(artefact.id, {
      id,
      ...(drawing ? { type: "file" as const, file: drawing.file, [kindKey]: "ink", ...(artefact.strokes && artefact.strokes.length > 1 ? { [partStrokesKey]: artefact.strokes.map(stroke => `a:${stroke.id}`) } : {}) } : { type: "text" as const, text }),
      ...box,
      color: artefact.side === "right" ? "4" : "3",
      [partIdKey]: artefact.id,
      [clipKey]: { file: note, quote: (part?.source.trim() || text).slice(0, 240), line: artefact.line },
    });
    focusMap[artefact.id] = id;
    if (!partCard) continue;
    const edge = newCanvasId(taken);
    taken.add(edge);
    canvas = addEdge(canvas, { id: edge, fromNode: partCard, fromSide: artefact.side, toNode: id, toSide: artefact.side === "right" ? "left" : "right" });
  }

  // Its paragraph left the note: a new one written in that place is another part, on the board or off it.
  const left = (node: CanvasNode, holder: unknown) => isPart(node) && !node[goneKey] && !found.has(holder) && clipOf(node, note) !== undefined;
  for (const [id, node] of cards) if (left(node, id)) change(id, { [goneKey]: true });
  for (const entry of off) if (left(entry.node, entry)) entry.node = { ...entry.node, [goneKey]: true };
  if (off.length && JSON.stringify(off) !== JSON.stringify(takenOff(canvas))) canvas = { ...canvas, [takenOffKey]: off };
  return { canvas, focusMap };
}

const isNote = (note: string) => (node: CanvasNode) => noteOf(node) === note;
export const noteTitle = (note: string) => note.split("/").pop()!.replace(noteExtension, "");

/** Fills a note where it stands among the others on a board: its new parts go inside it, open or closed, and a note
    whose parts all lie loose is put together when nothing else is in the way. */
export function fillBoard(layout: ExplodeLayout, note: string, existing: JsonCanvas, drawings?: ReadonlyMap<string, { file: string; width: number; height: number }>): {
  canvas: JsonCanvas;
  focusMap: Record<string, string>;
} {
  const entries = takenOff(existing), gone = entries.find(entry => isNote(note)(entry.node));
  if (gone && !canvasNodes(existing).some(isNote(note))) {
    // The whole note was taken off. It still follows its text, so Bring back returns today's words: it is filled far from
    // every card and put back in the list.
    const bounds = nodeBounds(canvasNodes(existing)), { x, y } = gone.node;
    const away = { ...gone.node, x: snapToGrid(bounds ? bounds.x + bounds.width + 4000 : 0) } as CanvasNode;
    const { canvas, focusMap } = fillBoard(layout, note, { ...addNode(existing, away), [takenOffKey]: entries.filter(entry => entry !== gone) }, drawings);
    const card = canvasNodes(canvas).find(node => node.id === gone.node.id)!, shown = new Set(canvasNodes(canvas).map(node => node.id));
    shown.delete(card.id);
    const next = { ...canvas, nodes: canvasNodes(canvas).filter(node => node !== card), [takenOffKey]: entries.map(entry => entry === gone ? { ...gone, node: { ...card, x, y } } : takenOff(canvas).find(other => other.node.id === entry.node.id) ?? entry) };
    return { canvas: JSON.stringify(next) === JSON.stringify(existing) ? existing : next, focusMap: Object.fromEntries(Object.entries(focusMap).filter(([, id]) => shown.has(id))) };
  }
  let focusMap: Record<string, string> = {};
  const shut = canvasNodes(existing).some(node => closedNote(node) && node.file === note);
  const filled = withNotesOpen(existing, canvas => {
    const was = canvasIds(canvas), result = explodeToCanvas(layout, note, canvas, drawings), nodes = canvasNodes(result.canvas);
    focusMap = result.focusMap;
    const holder = nodes.find(node => isOpenNote(node) && noteOf(node) === note);
    if (holder) {
      // A mark whose part was moved out of the note stays beside that part.
      const owners = noteOwners(result.canvas), outside = new Set((result.canvas.edges ?? []).flatMap(edge => was.has(edge.fromNode) && owners.get(edge.fromNode) !== holder.id ? [edge.toNode] : []));
      return tuckIn(result.canvas, holder.id, nodes.filter(node => !was.has(node.id) && !outside.has(node.id)).map(node => node.id), !shut);
    }
    const mine = new Set(Object.values(focusMap)), parts = nodes.filter(node => !isScrap(node) && (mine.has(node.id) || typeof node[partIdKey] === "string" && (node[clipKey] as { file?: unknown } | undefined)?.file === note));
    const ids = new Set(parts.map(node => node.id));
    if (!parts.length || nodes.some(node => !ids.has(node.id) && overlaps(node, noteBox(parts)))) return result.canvas;
    return wrapNote(result.canvas, ids, { file: note, label: noteTitle(note) });
  }, isNote(note));
  return { canvas: filled === existing ? existing : settleBoard(filled), focusMap };
}
