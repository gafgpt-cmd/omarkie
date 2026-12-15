import type { CanvasNode, CanvasRect, JsonCanvas } from "./json-canvas.mjs";

export interface RecallTarget { note?: string; magnet?: string }
export interface RecallScene { target: CanvasNode; neighbours: CanvasNode[]; frame: CanvasRect }
export function recallCard(canvas: JsonCanvas, review: RecallTarget): CanvasNode | null;
export function recallScene(canvas: JsonCanvas, review: RecallTarget, neighbours?: number): RecallScene | null;
