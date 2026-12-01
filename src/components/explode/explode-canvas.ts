// OM-154: Convert the 3-page Explode layout to/from a standard JSON Canvas (.canvas) file.
// Uses the same .canvas file both ways: preserves existing node positions and merges new parts/artefacts.
import {
  addEdge, addNode, canvasEdges, canvasIds, canvasLimits, canvasNodes, emptyCanvas, newCanvasId, snapToGrid,
  type CanvasNode, type JsonCanvas,
} from "../../../shared/json-canvas.mjs";
import { clipKey } from "../../../shared/papercut.mjs";
import type { ExplodeLayout } from "./explode-model";

export const explodeIdKey = "x-omarkie-explode-id";
const noteExtension = /\.(md|markdown|mdown)$/i;

/** Canonical vault-relative `.canvas` path paired 1:1 with a Markdown note. */
export function boardFileForNote(note: string): string {
  const clean = note.replace(/\\/g, "/").replace(/^\/+/, "");
  return noteExtension.test(clean) ? clean.replace(noteExtension, ".canvas") : `${clean}.canvas`;
}

function partKey(source: string, seen: Map<string, number>): string {
  const normal = source.trim().replace(/\s+/gu, " ");
  let hash = 0x811c9dc5;
  for (let i = 0; i < normal.length; i++) hash = Math.imul(hash ^ normal.charCodeAt(i), 0x01000193);
  const base = `t:${(hash >>> 0).toString(36)}:${normal.length}`;
  const occurrence = seen.get(base) ?? 0;
  seen.set(base, occurrence + 1);
  return `${base}:${occurrence}`;
}

/** Merge an ExplodeLayout into an existing (or fresh) JsonCanvas without duplicating nodes. */
export function explodeToCanvas(layout: ExplodeLayout, note: string, existing?: JsonCanvas): {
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
  const focusMap: Record<string, string> = {};

  const ensureNode = (key: string, focusId: string, make: (id: string) => CanvasNode): string => {
    const id = byExplodeId.get(key) ?? newCanvasId(taken);
    if (!byExplodeId.has(key)) {
      taken.add(id);
      canvas = addNode(canvas, make(id));
      byExplodeId.set(key, id);
    }
    focusMap[focusId] = id;
    return id;
  };

  const partCanvasIds = new Map<string, string>();
  const seen = new Map<string, number>();
  for (const part of layout.parts) {
    const text = part.source.trim().slice(0, 4000);
    const key = partKey(part.source, seen);
    partCanvasIds.set(part.id, ensureNode(key, part.id, id => ({
      id,
      type: "text",
      text,
      x: snapToGrid(part.x),
      y: snapToGrid(part.y),
      width: Math.max(canvasLimits.minSize, snapToGrid(part.w)),
      height: Math.max(canvasLimits.minSize, snapToGrid(part.h)),
      [explodeIdKey]: key,
      [clipKey]: { file: note, quote: text.slice(0, 240), line: part.line },
    })));
  }

  const partById = new Map(layout.parts.map(part => [part.id, part]));
  const linked = new Set(canvasEdges(canvas).map(edge => edge.toNode));
  for (const artefact of layout.artefacts) {
    const text = (artefact.text || artefact.kind).trim().slice(0, 4000);
    const sourceQuote = (partById.get(artefact.part)?.source.trim() || text).slice(0, 240);
    const artefactCanvasId = ensureNode(artefact.id, artefact.id, id => ({
      id,
      type: "text",
      text,
      x: snapToGrid(artefact.x),
      y: snapToGrid(artefact.y),
      width: Math.max(canvasLimits.minSize, snapToGrid(artefact.w)),
      height: Math.max(canvasLimits.minSize, snapToGrid(artefact.h)),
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
