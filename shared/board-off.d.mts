import type { CanvasEdge, CanvasNode, JsonCanvas } from "./json-canvas.mjs";
export const takenOffKey: string;
export const partIdKey: string;
export const partStrokesKey: string;
export const goneKey: string;
export interface TakenOff { node: CanvasNode; edges?: CanvasEdge[] }
export function partKeys(node: CanvasNode | undefined): string[];
export function heldCard(canvas: JsonCanvas, node: CanvasNode): CanvasNode | undefined;
export function takenOff(canvas: JsonCanvas): TakenOff[];
export function takeOff(canvas: JsonCanvas, nodeIds?: string[], edgeIds?: string[]): JsonCanvas;
export function bringBack(canvas: JsonCanvas, wanted?: (entry: TakenOff) => boolean): JsonCanvas;
