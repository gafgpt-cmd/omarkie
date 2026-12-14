import type { GlassAnchor } from "../src/glass/anchor-map";

export const stickerIds: readonly string[];
export const stickerLayer: "notes";
export const customStickerBytes: number;
export const arrowStyles: readonly ["straight", "curved", "u", "c"];
export const arrowColors: readonly ["ink", "red", "blue", "green"];
export const arrowHeads: readonly ["solid", "open", "none"];
export type ArrowStyle = (typeof arrowStyles)[number];
export type ArrowColor = (typeof arrowColors)[number];
export type ArrowHead = (typeof arrowHeads)[number];
export interface ArrowSpot { x: number; y: number }
export interface ArrowWord { exact: string; prefix: string; index: number }
export type ArrowEnd =
  | { kind: "element"; element: string; anchor: GlassAnchor; at?: ArrowSpot; word?: ArrowWord }
  | { kind: "magnet"; magnet: string; at?: ArrowSpot };
export function validStickerImage(value: unknown): boolean;
export function validArrowEnd(value: unknown): boolean;
export function arrowEndKey(end: ArrowEnd): string;
export interface ArrowBend { t: number; n: number }
export const arrowBendLimit: number;
export const arrowDepthLimit: number;
export function validArrowBends(value: unknown): value is ArrowBend[];
export function validArrowDepth(value: unknown): value is number;
