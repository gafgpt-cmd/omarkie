import { quoteRange } from "../components/learning-overlays";
import type { ClipPage } from "./clip-model";
import type { GlassAnchor } from "./anchor-map";

// OM-202: a pinned piece sits on its own words. Rows are the visual lines the words take now,
// so a sticker copies them with the same breaks; home follows the words after reflow and zoom.
export interface PinRow { x: number; y: number; w: number; h: number; text: string }
export interface PinFont { family: string; size: string; weight: string; style: string; line: string }
export interface PinGeometry { home: { x: number; y: number; w: number; h: number }; rows: PinRow[]; font: PinFont }

const blockOf = (anchor: GlassAnchor) => {
  const landmark = anchor.landmarks.find(item => item.kind === "block");
  return landmark && landmark.kind === "block" ? landmark.block : "";
};

const rowCache = new Map<string, { rows: PinRow[]; left: number; top: number }>();

// Rows relative to the block: the per-character walk runs once per width, then only translates.
function rowsOf(range: Range, element: HTMLElement, key: string) {
  const box = element.getBoundingClientRect();
  const cached = rowCache.get(key);
  if (cached) return cached.rows.map(row => ({ ...row, x: row.x + box.left, y: row.y + box.top }));
  const rows: PinRow[] = [];
  const part = document.createRange();
  // A walker never yields its own root: start from the parent when the words sit in one text node.
  const common = range.commonAncestorContainer;
  const walker = document.createTreeWalker(common.nodeType === Node.TEXT_NODE ? common.parentNode! : common, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    if (!range.intersectsNode(node)) continue;
    const from = node === range.startContainer ? range.startOffset : 0;
    const to = node === range.endContainer ? range.endOffset : node.data.length;
    for (let at = from; at < to; at += 1) {
      part.setStart(node, at);
      part.setEnd(node, at + 1);
      const rect = [...part.getClientRects()].find(item => item.width > 0 || item.height > 0);
      const char = node.data[at];
      const row = rows.at(-1);
      if (!rect) { if (row) row.text += char; continue; }
      if (row && Math.abs(rect.top - row.y) < Math.max(2, row.h / 2)) {
        row.text += char;
        row.w = Math.max(row.w, rect.right - row.x);
        row.h = Math.max(row.h, rect.bottom - row.y);
      } else rows.push({ x: rect.left, y: rect.top, w: rect.width, h: rect.height, text: char });
    }
  }
  const kept = rows.filter(row => row.text.trim()).map(row => ({ ...row, text: row.text.replace(/\s+$/u, "") }));
  rowCache.set(key, { rows: kept.map(row => ({ ...row, x: row.x - box.left, y: row.y - box.top })), left: box.left, top: box.top });
  if (rowCache.size > 400) rowCache.delete(rowCache.keys().next().value!);
  return kept;
}

export function pinGeometry(clip: ClipPage, element: HTMLElement, frame: { left: number; top: number }): PinGeometry | undefined {
  const quote = clip.text.trim();
  if (!clip.pin || !quote) return;
  const range = quoteRange(element, { anchor: { quote, block: blockOf(clip.anchor) }, start: clip.start ?? 0 } as Parameters<typeof quoteRange>[1]);
  if (!range) return;
  const style = getComputedStyle(element);
  // The block text is in the key: an edit before the words moves them without changing width or font.
  const rows = rowsOf(range, element, `${clip.id}|${quote}|${clip.start ?? 0}|${element.clientWidth}|${style.font}|${style.lineHeight}|${element.textContent}`);
  if (!rows.length) return;
  const left = Math.min(...rows.map(row => row.x)), top = Math.min(...rows.map(row => row.y));
  const right = Math.max(...rows.map(row => row.x + row.w)), bottom = Math.max(...rows.map(row => row.y + row.h));
  return {
    home: { x: left - frame.left, y: top - frame.top, w: right - left, h: bottom - top },
    rows: rows.map(row => ({ ...row, x: row.x - left, y: row.y - top })),
    font: { family: style.fontFamily, size: style.fontSize, weight: style.fontWeight, style: style.fontStyle, line: style.lineHeight },
  };
}

export const pinMoved = (clip: Pick<ClipPage, "x" | "y">) => clip.x !== 0 || clip.y !== 0;
