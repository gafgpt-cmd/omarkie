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

  const ensureNode = (explodeId: string, make: (id: string) => CanvasNode): string => {
    const found = byExplodeId.get(explodeId);
    if (found) {
      focusMap[explodeId] = found;
      return found;
    }
    const id = newCanvasId(taken);
    taken.add(id);
    canvas = addNode(canvas, make(id));
    byExplodeId.set(explodeId, id);
    focusMap[explodeId] = id;
    return id;
  };

  for (const part of layout.parts) {
    const text = part.source.trim().slice(0, 4000);
    ensureNode(part.id, id => ({
      id,
      type: "text",
      text,
      x: snapToGrid(part.x),
      y: snapToGrid(part.y),
      width: Math.max(canvasLimits.minSize, snapToGrid(part.w)),
      height: Math.max(canvasLimits.minSize, snapToGrid(part.h)),
      [explodeIdKey]: part.id,
      [clipKey]: { file: note, quote: text.slice(0, 240), line: part.line },
    }));
  }

  const partById = new Map(layout.parts.map(part => [part.id, part]));
  const existingEdges = new Set(canvasEdges(canvas).map(edge => `${edge.fromNode}->${edge.toNode}`));
  for (const artefact of layout.artefacts) {
    const text = (artefact.text || artefact.kind).trim().slice(0, 4000);
    const sourceQuote = (partById.get(artefact.part)?.source.trim() || text).slice(0, 240);
    const artefactCanvasId = ensureNode(artefact.id, id => ({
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
    const partCanvasId = byExplodeId.get(artefact.part);
    if (partCanvasId && !existingEdges.has(`${partCanvasId}->${artefactCanvasId}`)) {
      const edgeId = newCanvasId(taken);
      taken.add(edgeId);
      canvas = addEdge(canvas, {
        id: edgeId,
        fromNode: partCanvasId,
        fromSide: artefact.side,
        toNode: artefactCanvasId,
        toSide: artefact.side === "right" ? "left" : "right",
      });
      existingEdges.add(`${partCanvasId}->${artefactCanvasId}`);
    }
  }

  return { canvas, focusMap };
}
