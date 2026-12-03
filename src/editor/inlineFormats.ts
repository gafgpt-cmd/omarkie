export interface InlineFormat { from: number; to: number; open: string; close: string }
export function clearInlineFormats(text: string, from: number, to: number, formats: InlineFormat[]) {
  const edits: { from: number; to: number; text: string; order: number }[] = [];
  // Inner formats first: once their markers go, an outer format with nothing else outside the selection goes whole.
  const removed: [number, number][] = [];
  const bare = (at: number, to: number) => {
    while (at < to) { const marker = removed.find(range => range[0] <= at && at < range[1]); if (!marker) return false; at = marker[1]; }
    return true;
  };
  for (const format of formats.toSorted((a, b) => a.to - a.from - (b.to - b.from))) {
    const start = format.from + format.open.length, end = format.to - format.close.length;
    const left = Math.max(start, from), right = Math.min(end, to);
    if (left >= right) continue;
    if (bare(start, left)) { edits.push({ from: format.from, to: start, text: "", order: 0 }); removed.push([format.from, start]); }
    else edits.push({ from: left, to: left, text: format.close, order: format.to - format.from });
    if (bare(right, end)) { edits.push({ from: end, to: format.to, text: "", order: 0 }); removed.push([end, format.to]); }
    else edits.push({ from: right, to: right, text: format.open, order: format.from - format.to });
  }
  edits.sort((a, b) => a.from - b.from || a.order - b.order);
  let result = "", at = 0;
  for (const edit of edits) {
    // A marker inserted where a removed marker starts still belongs in the text.
    if (edit.from < at) { if (edit.from === edit.to) result += edit.text; continue; }
    result += text.slice(at, edit.from) + edit.text; at = edit.to;
  }
  result += text.slice(at);
  // The selection ends before a marker reopened at its end and starts after one closed at its start.
  const map = (position: number, end: boolean) => position + edits.reduce((delta, edit) => edit.from === edit.to
    ? edit.from < position || (edit.from === position && !end) ? delta + edit.text.length : delta
    : edit.from < position ? delta - (Math.min(position, edit.to) - edit.from) : delta, 0);
  return { text: result, from: map(from, false), to: map(to, true) };
}
