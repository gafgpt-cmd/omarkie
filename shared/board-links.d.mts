import type { CanvasNode, CanvasTextNode, JsonCanvas } from "./json-canvas.mjs";
import type { GlassLayerId } from "./glass-layers.mjs";

export type BoardLayerId = "text" | GlassLayerId;
export interface CardLink { file: string; line: number; layer: BoardLayerId; kind: string; id?: string; time?: number; timeline?: string }
export const linkKey: "x-omarkie-link";
export const boardLayerIds: readonly BoardLayerId[];
export function cardLink(node: CanvasNode | undefined): CardLink | null;
export function cardLayer(node: CanvasNode | undefined): BoardLayerId | null;
export function selectionCard(clip: { file: string; quote: string; line?: number; headings?: readonly string[] }, label?: string): CanvasTextNode;
export function elementCard(element: { file: string; id?: string; kind: string; text?: string; line?: number; layer?: BoardLayerId; time?: number; timeline?: string }, label: string): CanvasTextNode;
export function sentWords(node: CanvasNode): string;
export function sendCard(canvas: JsonCanvas, node: CanvasNode): { canvas: JsonCanvas; id: string };
export function relinkCard(canvas: JsonCanvas, id: string, line: number): JsonCanvas;
