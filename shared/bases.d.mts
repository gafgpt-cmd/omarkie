export interface BaseDiagnostic { code: string; view?: string; where?: string; detail?: string; reason?: string }
export interface BaseRecord { path: string; name: string; basename: string; folder: string; ext: string; size: number; ctime: Date | null; mtime: Date | null; properties: Record<string, unknown>; tags: string[]; broken: boolean }
// As the file writes them, so a setting this app does not read is written back unchanged.
export interface BaseSettings { order?: unknown; groupBy?: unknown; summaries?: unknown }
export type ValueKind = "any" | "list" | "boolean" | "number" | "date" | "datetime" | "text" | "other";
export interface BaseField { id: string; kind: ValueKind; label?: string }
export interface BaseTotal { name: string; value: number | Date; text: string; days?: boolean }
// `drawn` of the group's `count` notes are in `rows`, which lists every group's notes one after another.
export interface BaseGroup { value: unknown; text: string; count: number; drawn: number; totals?: (BaseTotal | null)[] }
export interface BaseView { name: string; type: "table" | "cards"; declaredType: string; settings: BaseSettings; limit: number | null; image: string | null }
export interface ParsedBase { error?: "too-large" | "yaml" | "shape"; message?: string; views: BaseView[]; diagnostics: BaseDiagnostic[] }
export interface BaseCell { value: unknown; text: string }
export interface BaseResult {
  view: string | null;
  type?: "table" | "cards";
  columns: { id: string; label?: string }[];
  kinds: ValueKind[];
  rows: { path: string; name: string; broken?: boolean; values: BaseCell[] }[];
  groups?: BaseGroup[];
  totals?: (BaseTotal | null)[];
  total: number;
  limited?: boolean;
  incomplete: boolean;
}
export interface BaseIndex { update(notes: { relative: string; content: string; modified?: string; created?: string }[]): string[]; records(): BaseRecord[] }
export const baseLimits: { bytes: number; expression: number; depth: number; filters: number; views: number; rows: number };
export const summaryNames: string[];
export function cellText(value: unknown): string;
export function propertyKey(id: string): string;
export function editableProperty(id: string): string | null;
export function summarize(name: string, values: unknown[]): { value: number | Date; days?: boolean } | null;
export function valueKind(value: unknown): ValueKind;
export function columnKind(values: unknown[]): ValueKind;
export function baseFields(base: ParsedBase, viewName: string, records: BaseRecord[]): BaseField[];
export function parseExpression(source: string): unknown;
export function propertyGetter(id: string): ((record: BaseRecord) => unknown) | null;
export function parseBase(source: string): ParsedBase;
export function noteRecord(note: { relative: string; content: string; modified?: string; created?: string }): BaseRecord;
export function createBaseIndex(): BaseIndex;
export function evaluateBase(base: ParsedBase, viewName: string, records: BaseRecord[]): BaseResult;
export function baseFile(relative: string): boolean;
