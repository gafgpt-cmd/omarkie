import { parseCanvas, serializeCanvas } from "../../shared/json-canvas.mjs";
import { boardMarks, explodeToCanvas, withNewInk } from "../components/explode/explode-canvas";
import { inkShape, type ExplodeLayout } from "../components/explode/explode-model";
import { host } from "../host";
import type { CanvasBoard } from "../types";
import { boardChangedEvent } from "./note-board";

/** The board's file never answered, so there is no board to show. */
export class BoardSilent extends Error {}
const openDeadline = 10_000;
function pairBoard(note: string) {
  return new Promise<CanvasBoard>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new BoardSilent("Opening the board took too long. Try again.")), openDeadline);
    void host.canvas!({ action: "pair", note }).then(resolve, reject).finally(() => window.clearTimeout(timer));
  });
}

/** Fills a note's saved board with the parts and marks it lacks. Returns the card of each part and mark on it. */
export async function fillNoteBoard(note: string, pages: ExplodeLayout, retry = true): Promise<Record<string, string>> {
  const board = await pairBoard(note), where = board.home ? { home: true } : {};
  const parsed = parseCanvas(board.text);
  // A board with cards this app cannot edit opens as it is, read-only.
  if (!parsed.editable) return {};
  const held = boardMarks(parsed.canvas), layout = withNewInk(pages, held), parts = new Map(layout.parts.map(part => [part.id, part]));
  const drawings = new Map<string, { file: string; width: number; height: number }>();
  for (const artefact of layout.artefacts) {
    const shape = held.has(artefact.id) ? null : inkShape(artefact, parts.get(artefact.part)!);
    if (!shape) continue;
    const saved = await host.canvas!({ action: "asset", ...where, board: board.file, name: "ink", extension: "svg", text: shape.svg });
    drawings.set(artefact.id, { file: saved.file, width: shape.width, height: shape.height });
  }
  const { canvas, focusMap } = explodeToCanvas(layout, note, parsed.canvas, drawings);
  if (canvas === parsed.canvas) return focusMap;
  try { await host.canvas!({ action: "save", ...where, file: board.file, text: serializeCanvas(canvas), base: board.hash }); }
  catch (failure) {
    // Another app wrote the board since it was read: fill what it holds now, never write over it.
    if (retry && (failure as { code?: string }).code === "EXTERNAL_CHANGE") return fillNoteBoard(note, pages, false);
    throw failure;
  }
  window.dispatchEvent(new CustomEvent(boardChangedEvent, { detail: { note } }));
  return focusMap;
}
