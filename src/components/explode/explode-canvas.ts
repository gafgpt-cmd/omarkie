// OM-154: Convert the 3-page Explode layout to/from a standard JSON Canvas (.canvas) file.
// Uses the same .canvas file both ways: preserves existing node positions and merges new parts/artefacts.
import {
  addEdge, addNode, updateNode, canvasEdges, canvasIds, canvasLimits, canvasNodes, emptyCanvas, newCanvasId, snapToGrid,
  type CanvasNode, type JsonCanvas,
} from "../../../shared/json-canvas.mjs";
import { kindKey } from "../../../shared/board-powers.mjs";
import { clipKey } from "../../../shared/papercut.mjs";
import type { ExplodeLayout } from "./explode-model";

export const explodeIdKey = "x-omarkie-explode-id";
// The ink strokes a drawing on the board holds.
const explodeStrokesKey = "x-omarkie-explode-strokes";
const strokeKeys = (node: CanvasNode) => { const held = node[explodeStrokesKey]; return Array.isArray(held) ? held.filter(key => typeof key === "string") : []; };
/** Every part and mark a board already holds a card for, each stroke of a drawing included. */
export const boardMarks = (canvas: JsonCanvas): ReadonlySet<unknown> => new Set(canvasNodes(canvas).flatMap(node => [node[explodeIdKey], ...strokeKeys(node)]));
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

/** Merge an ExplodeLayout into an existing (or fresh) JsonCanvas without duplicating nodes. */
export function explodeToCanvas(layout: ExplodeLayout, note: string, existing?: JsonCanvas,
  drawings: ReadonlyMap<string, { file: string; width: number; height: number }> = new Map()): {
  canvas: JsonCanvas;
  focusMap: Record<string, string>;
} {
  let canvas: JsonCanvas = existing ?? emptyCanvas();
  const taken = canvasIds(canvas);
  const byExplodeId = new Map<string, string>();
  for (const node of canvasNodes(canvas)) {
    const key = node[explodeIdKey];
    if (typeof key === "string" && key) byExplodeId.set(key, node.id);
  }
  for (const node of canvasNodes(canvas)) for (const key of strokeKeys(node)) if (!byExplodeId.has(key)) byExplodeId.set(key, node.id);
  const focusMap: Record<string, string> = {};

  const ensureNode = (key: string, focusId: string, place: { x: number; y: number; moved?: boolean }, make: (id: string) => CanvasNode): string => {
    const id = byExplodeId.get(key) ?? newCanvasId(taken);
    if (!byExplodeId.has(key)) {
      taken.add(id);
      canvas = addNode(canvas, make(id));
      byExplodeId.set(key, id);
    } else if (place.moved) canvas = updateNode(canvas, id, { x: snapToGrid(place.x), y: snapToGrid(place.y) });
    focusMap[focusId] = id;
    return id;
  };

  const seen = new Map<string, number>();
  const keyed = layout.parts.map(part => ({ part, key: partKey(part.source, seen) }));
  const consumed = new Set(keyed.map(({ key }) => byExplodeId.get(key)));
  const byLine = new Map<number, string>(), rewritten = new Set<number>();
  for (const node of canvasNodes(canvas)) {
    const key = node[explodeIdKey], clip = node[clipKey] as { file?: unknown; line?: unknown } | undefined;
    if (typeof key !== "string" || !key.startsWith("t:") || consumed.has(node.id)) continue;
    if (clip?.file !== note || typeof clip.line !== "number") continue;
    // Only a card still holding its paragraph follows the note: one rewritten on the board is the writer's own and stays.
    if (node.type !== "text" || !key.startsWith(`${textKey(String(node.text))}:`)) rewritten.add(clip.line);
    else if (!byLine.has(clip.line)) byLine.set(clip.line, node.id);
  }

  const partCanvasIds = new Map<string, string>();
  for (const { part, key } of keyed) {
    const text = part.source.trim().slice(0, 4000);
    const clip = { file: note, quote: text.slice(0, 240), line: part.line };
    const reused = byExplodeId.get(key), fallback = reused ? undefined : byLine.get(part.line);
    if (reused) canvas = updateNode(canvas, reused, { [clipKey]: clip });
    else if (fallback) {
      byLine.delete(part.line);
      canvas = updateNode(canvas, fallback, { text, [explodeIdKey]: key, [clipKey]: clip });
      byExplodeId.set(key, fallback);
    }
    // The new paragraph's card goes under everything, so it never covers the rewritten one.
    const under = !reused && !fallback && rewritten.has(part.line)
      ? Math.max(...canvasNodes(canvas).map(node => node.y + node.height)) + 40 : undefined;
    partCanvasIds.set(part.id, ensureNode(key, part.id, part, id => ({
      id,
      type: "text",
      text,
      x: snapToGrid(part.x),
      y: snapToGrid(under ?? part.y),
      width: Math.max(canvasLimits.minSize, snapToGrid(part.w)),
      height: Math.max(canvasLimits.minSize, snapToGrid(part.h)),
      [explodeIdKey]: key,
      [clipKey]: clip,
    })));
  }

  const partById = new Map(layout.parts.map(part => [part.id, part]));
  const linked = new Set(canvasEdges(canvas).map(edge => edge.toNode));
  for (const artefact of layout.artefacts) {
    const words = [artefact.text, artefact.question, artefact.answer].filter(Boolean).join("\n\n").trim().slice(0, 4000);
    const text = words || (artefact.kind === "question" ? "?" : ""), drawing = drawings.get(artefact.id);
    // A mark with no words and no drawing gets no card: its kind's name is not something the writer wrote.
    if (!text && !drawing && !byExplodeId.has(artefact.id)) continue;
    const sourceQuote = (partById.get(artefact.part)?.source.trim() || text).slice(0, 240);
    const artefactCanvasId = ensureNode(artefact.id, artefact.id, artefact, id => ({
      id,
      ...(drawing ? { type: "file" as const, file: drawing.file, [kindKey]: "ink", ...(artefact.strokes && artefact.strokes.length > 1 ? { [explodeStrokesKey]: artefact.strokes.map(stroke => `a:${stroke.id}`) } : {}) } : { type: "text" as const, text }),
      x: snapToGrid(artefact.x),
      y: snapToGrid(artefact.y),
      width: Math.max(canvasLimits.minSize, snapToGrid(drawing?.width ?? artefact.w)),
      height: Math.max(canvasLimits.minSize, snapToGrid(drawing?.height ?? artefact.h)),
      color: artefact.side === "right" ? "4" : "3",
      [explodeIdKey]: artefact.id,
      [clipKey]: { file: note, quote: sourceQuote, line: artefact.line },
    }));
    const partCanvasId = partCanvasIds.get(artefact.part);
    if (partCanvasId && !linked.has(artefactCanvasId)) {
      const edgeId = newCanvasId(taken);
      taken.add(edgeId);
      canvas = addEdge(canvas, {
        id: edgeId,
        fromNode: partCanvasId,
        fromSide: artefact.side,
        toNode: artefactCanvasId,
        toSide: artefact.side === "right" ? "left" : "right",
      });
      linked.add(artefactCanvasId);
    }
  }

  return { canvas, focusMap };
}
