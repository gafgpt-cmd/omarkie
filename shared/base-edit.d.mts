import type { BaseSettings } from "./bases.mjs";
// "changed": the file no longer says what the person saw. "unsafe": the write would change more than was asked.
export class EditRefused extends Error {}
export function setCell(text: string, property: string, expected: unknown, value: unknown): string;
export function noteHead(text: string): string;
export function swapHead(text: string, from: string, to: string): string | null;
export function setBaseView(source: string, at: number, patch: BaseSettings & { groupOrder?: unknown }, name?: string): string;
export function newBase(folder: string, name?: string): string;
