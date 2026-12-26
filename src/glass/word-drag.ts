// Whole words under a drag, as a DOM range inside one block of the note: a saved highlight holds one block's words.
export interface WordDrag { to(x: number, y: number): void; range(): Range | undefined }
interface Piece { node: Text; at: number }
interface Words { block: HTMLElement; text: string; pieces: Piece[]; list: { from: number; to: number }[] }

// The parts learning-overlays never paints, and drawn objects, which hold no words of the note.
const notWords = '[aria-hidden="true"],.md-meta,.md-object-source,.study-floats,.md-view,.md-ui';
// A press that slips a little is still a press.
const pressSlip = 3;

function wordsOf(block: HTMLElement): Words {
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, { acceptNode: node =>
    node instanceof Element && node.matches(notWords) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT });
  const pieces: Piece[] = [];
  let text = "", leaf: Element | null | undefined;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node instanceof Element) { if (node.tagName === "BR") text += "\n"; continue; }
    const own = node.parentElement!.closest("[data-leaf]");
    // Two list items or cells touch in the DOM; without a break their last and first words would read as one.
    if (leaf !== undefined && own !== leaf) text += "\n";
    leaf = own;
    pieces.push({ node: node as Text, at: text.length });
    text += node.textContent;
  }
  const list = [...new Intl.Segmenter(undefined, { granularity: "word" }).segment(text)]
    .filter(part => part.isWordLike).map(part => ({ from: part.index, to: part.index + part.segment.length }));
  return { block, text, pieces, list };
}

function rangeOf({ pieces }: Words, from: number, to: number) {
  const first = pieces.findLast(piece => piece.at <= from)!, last = pieces.findLast(piece => piece.at < to)!;
  const range = document.createRange();
  range.setStart(first.node, from - first.at);
  range.setEnd(last.node, to - last.at);
  return range;
}

function offsetOf({ pieces, text }: Words, node: Node, offset: number) {
  const own = pieces.find(piece => piece.node === node);
  if (own) return own.at + offset;
  const caret = document.createRange();
  caret.setStart(node, offset);
  return pieces.find(piece => caret.comparePoint(piece.node, 0) >= 0)?.at ?? text.length;
}

// A line's leading belongs to its words, so a drag between two close lines does not fall through.
function touches(range: Range, x: number, y: number) {
  const height = parseFloat(getComputedStyle(range.startContainer.parentElement!).lineHeight) || 0;
  return [...range.getClientRects()].some(rect => {
    const lead = Math.max(0, height - rect.height) / 2;
    return x >= rect.left && x <= rect.right && y >= rect.top - lead && y <= rect.bottom + lead;
  });
}

export function dragWords(root: HTMLElement, surface: HTMLElement, startX: number, startY: number): WordDrag {
  let words: Words | undefined, seen: Words | undefined, anchor = { from: 0, to: 0 }, head: number | undefined, moved = false;
  let lastX = startX, lastY = startY;
  // The drawing surface covers the page, so it steps aside while the page is asked what lies under the pointer.
  const under = <T,>(ask: () => T) => {
    const was = surface.style.pointerEvents;
    surface.style.pointerEvents = "none";
    try { return ask(); } finally { surface.style.pointerEvents = was; }
  };
  const find = (x: number, y: number) => {
    const caret = document.caretPositionFromPoint(x, y), node = caret?.offsetNode;
    if (!caret || !(node instanceof Text) || !root.contains(node) || node.parentElement!.closest(notWords)) return false;
    let block = node.parentElement!;
    while (block !== root && block.parentElement !== root) block = block.parentElement!;
    if (block === root || !block.dataset.cid) return false;
    if (seen?.block !== block) seen = wordsOf(block);
    const at = offsetOf(seen, node, caret.offset);
    const word = seen.list.find(({ from, to }) => from <= at && at <= to && touches(rangeOf(seen!, from, to), x, y));
    if (!word) return false;
    words = seen; anchor = word;
    return true;
  };
  const reach = (x: number, y: number) => {
    const { block, text } = words!, box = block.getBoundingClientRect();
    const next = block.nextElementSibling?.getBoundingClientRect(), previous = block.previousElementSibling?.getBoundingClientRect();
    if (next && y >= next.top) return text.length;
    if (previous && y <= previous.bottom) return 0;
    const caret = document.caretPositionFromPoint(Math.min(Math.max(x, box.left + 1), box.right - 1), Math.min(Math.max(y, box.top + 1), box.bottom - 1));
    // Something lies over the words there: the highlight keeps the reach it had.
    return caret && block.contains(caret.offsetNode) ? offsetOf(words!, caret.offsetNode, caret.offset) : head;
  };
  return {
    to(x, y) {
      if (words && !words.block.isConnected) return;
      moved ||= Math.hypot(x - startX, y - startY) > pressSlip;
      if (!moved) return;
      under(() => {
        // A fast drag reports points far apart: the first word it crossed lies between them.
        const steps = Math.max(1, Math.ceil(Math.hypot(x - lastX, y - lastY) / 4));
        for (let step = 0; !words && step <= steps; step++) find(lastX + (x - lastX) * step / steps, lastY + (y - lastY) * step / steps);
        if (words) head = reach(x, y);
      });
      lastX = x; lastY = y;
    },
    range() {
      if (!words?.block.isConnected) return;
      const at = head ?? anchor.to;
      return at < anchor.from ? rangeOf(words, words.list.find(word => word.to > at)!.from, anchor.to)
        : rangeOf(words, anchor.from, Math.max(anchor.to, words.list.findLast(word => word.from < at)?.to ?? 0));
    },
  };
}
