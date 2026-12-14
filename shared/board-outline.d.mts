import type { CanvasNode, JsonCanvas } from "./json-canvas.mjs";

export interface OutlineWords { connections?: string; group?: string; empty?: string }
export function cardTitle(node: CanvasNode, words?: OutlineWords): string;
export function boardOutline(canvas: JsonCanvas, name?: string, words?: OutlineWords): string;
