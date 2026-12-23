/** Keeps each scrolled box's --bar-at at its scrolled fraction. Not a scroll-driven animation: those never finish, so
 * anything waiting for the page to stop moving would wait forever. */
export function installScrollbars(doc: Document) {
  const place = (box: HTMLElement) => {
    const room = box.scrollHeight - box.clientHeight;
    box.style.setProperty("--bar-at", (room > 0 ? Math.min(1, Math.max(0, box.scrollTop / room)) : 0).toFixed(4));
  };
  const seen = new WeakSet<HTMLElement>();
  const resized = new ResizeObserver(entries => {
    for (const box of new Set(entries.map(({ target }) => seen.has(target as HTMLElement) ? target : target.parentElement)))
      if (box instanceof HTMLElement && seen.has(box)) place(box);
  });
  doc.addEventListener("scroll", event => {
    const box = event.target;
    if (!(box instanceof HTMLElement) || box.parentElement?.isContentEditable) return;
    if (!seen.has(box)) {
      seen.add(box);
      for (const part of [box, ...box.children]) resized.observe(part);
    }
    place(box);
  }, { capture: true, passive: true });
}
