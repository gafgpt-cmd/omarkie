import { defaultHighlightColour, highlightPresets, type HighlightPresetId } from "../../shared/highlight-colours.mjs";
import { inkColors, inkDefaults, inkWidths, type InkTool } from "../../shared/ink-core.mjs";

export type DrawTool = InkTool | "eraser";
export type SmartInk = "off" | "ask" | "auto";
// "words" colours the words themselves, as the menu for selected words does; the other two draw ink.
export type HighlighterWay = "straight" | "freehand" | "words";
export type EraserMode = "bite" | "stroke";
// What the hand holds, one thing at a time. "ink" is the drawing tool named by `draw`; "page-pen" is the pen of `page`.
export type Hand = "select" | "sticky" | "card" | "label" | "ink" | "read" | "board" | "page-pen" | "sticker" | "arrow" | "clip"
  | "extra-page" | "cutout" | "trace" | "measure" | "voice" | "memo" | "lecture" | "tile";

export interface InkTools {
  readonly hand: Hand;
  // Kept while another tool is in hand, so Read and To board stay in the row they were picked from.
  readonly draw: DrawTool;
  readonly page?: string;
  readonly pen: { readonly color: string; readonly size: number };
  readonly highlighter: { readonly color: string; readonly size: number; readonly way: HighlighterWay; readonly words: HighlightPresetId };
  readonly eraser: EraserMode;
  readonly smart: SmartInk;
}

// A saved "on" is from when Smart ink changed strokes unasked: it becomes Ask first, and off stays off.
export const smartInkFrom = (saved: string | null | undefined): SmartInk => saved === "off" || saved === "auto" ? saved : "ask";

export const startInkTools = (saved?: string | null, way?: string | null): InkTools => {
  const pen = inkDefaults("pen"), highlighter = inkDefaults("highlighter");
  return {
    hand: "select", draw: "pen", pen: { color: pen.color, size: pen.size },
    highlighter: { color: highlighter.color, size: highlighter.size, way: way === "freehand" || way === "words" ? way : "straight", words: defaultHighlightColour }, eraser: "bite", smart: smartInkFrom(saved),
  };
};

export const takeHand = (state: InkTools, hand: Hand): InkTools =>
  state.hand === hand ? state : { ...state, hand, page: undefined };

// Each of these buttons puts its own tool down on a second press.
export const pickDraw = (state: InkTools, draw: DrawTool): InkTools =>
  state.hand === "ink" && state.draw === draw ? takeHand(state, "select") : { ...state, hand: "ink", draw, page: undefined };
export const pickMode = (state: InkTools, mode: "read" | "board"): InkTools =>
  takeHand(state, state.hand === mode ? "select" : mode);
export const pickPagePen = (state: InkTools, page: string, on: boolean): InkTools =>
  on ? { ...state, hand: "page-pen", page } : state.hand === "page-pen" && state.page === page ? takeHand(state, "select") : state;

// The Pen, Highlighter, Eraser, Read and To board buttons and a page's own pen ask here whether they are on.
export const isOn = (state: InkTools, button: DrawTool | Exclude<Hand, "ink" | "page-pen"> | { page: string }): boolean =>
  typeof button === "object" ? state.hand === "page-pen" && state.page === button.page
    : button === "pen" || button === "highlighter" || button === "eraser" ? state.hand === "ink" && state.draw === button
      : state.hand === button;

export type InkAction = Hand | ((hand: Hand) => Hand) | { change(state: InkTools): InkTools };
export const inkToolsReducer = (state: InkTools, action: InkAction): InkTools =>
  typeof action === "object" ? action.change(state) : takeHand(state, typeof action === "function" ? action(state.hand) : action);

export const inkColour = (state: InkTools, tool: InkTool, color: string): InkTools =>
  inkColors[tool].includes(color) ? { ...state, [tool]: { ...state[tool], color } } : state;
export const inkWidth = (state: InkTools, tool: InkTool, size: number): InkTools =>
  inkWidths[tool].includes(size) ? { ...state, [tool]: { ...state[tool], size } } : state;
export const wordColour = (state: InkTools, words: HighlightPresetId): InkTools =>
  highlightPresets.some(preset => preset.id === words) ? { ...state, highlighter: { ...state.highlighter, words } } : state;
export const highlighterWay = (state: InkTools, way: HighlighterWay): InkTools =>
  ({ ...state, highlighter: { ...state.highlighter, way } });
export const eraserWay = (state: InkTools, eraser: EraserMode): InkTools => ({ ...state, eraser });
export const smartWay = (state: InkTools, smart: SmartInk): InkTools => ({ ...state, smart });

// The tool whose row shows: the drawing tool in hand, or the last one while Read or To board is.
export const rowOf = (state: InkTools): DrawTool | undefined =>
  state.hand === "ink" || state.hand === "read" || state.hand === "board" ? state.draw : undefined;

export interface NextStroke { tool: DrawTool | null; color: string; size: number; straight: boolean; eraser: EraserMode; words?: HighlightPresetId }
// What the drawing surface is given. Holding Shift still makes a freehand highlight straight there.
export const nextStroke = (state: InkTools): NextStroke => {
  const ink = state[state.draw === "highlighter" ? "highlighter" : "pen"];
  return { tool: state.hand === "ink" ? state.draw : null, color: ink.color, size: ink.size,
    straight: state.draw === "highlighter" && state.highlighter.way === "straight", eraser: state.eraser,
    words: state.draw === "highlighter" && state.highlighter.way === "words" ? state.highlighter.words : undefined };
};

// A straight highlight already is the change Smart ink would make, and coloured words are not ink.
export const smartInkFor = (state: InkTools, tool: InkTool): SmartInk =>
  tool === "highlighter" && state.highlighter.way !== "freehand" ? "off" : state.smart;

export const inkColourNames: Record<string, string> = { "#24292f": "Black", "#1d4ed8": "Blue", "#b42318": "Red", "#f5d547": "Yellow", "#f39bb8": "Pink", "#7cc7f5": "Blue" };
// Black ink turns light on a dark page.
export const inkColourName = (color: string, dark: boolean) => dark && color === inkColors.pen[0] ? "White" : inkColourNames[color];

const penShapes: Record<number, string> = { 2: "thin", 4: "medium", 8: "thick" };
const smartWords: Record<SmartInk, string> = {
  off: "It stays as you draw it.", ask: "Smart ink asks before changing it.", auto: "Smart ink can change it by itself.",
};

export interface RowLine { key: string; tool: string; shape?: string; colour?: string; after?: string }
// The row's first line, as catalogue keys: what the next stroke or click does.
export function rowLine(state: InkTools, dark = false): RowLine | undefined {
  const row = rowOf(state);
  if (!row) return undefined;
  if (state.hand === "board") return { key: "{{tool}} copies the line you click to the board.", tool: "To board" };
  if (state.hand === "read") return { key: "{{tool}} turns the line you click into text.", tool: "Read" };
  const next = nextStroke(state);
  if (row === "eraser") return { key: next.eraser === "bite" ? "{{tool}} rubs out the part you touch." : "{{tool}} takes away the whole line you touch.", tool: "Eraser" };
  if (row === "highlighter" && next.words) return { key: "{{tool}} colours the words you drag over {{colour}}.", tool: "Highlighter", colour: next.words };
  return {
    key: "{{tool}} draws a {{shape}} {{colour}} line.", tool: row === "pen" ? "Pen" : "Highlighter",
    shape: row === "pen" ? penShapes[next.size] : next.straight ? "straight" : "freehand",
    colour: inkColourName(next.color, dark), after: next.straight ? undefined : smartWords[smartInkFor(state, row)],
  };
}
