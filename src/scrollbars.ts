/** Marks each box the first time it scrolls, so only boxes that scroll carry the scroll-driven bar. */
export function installScrollbars(doc: Document) {
  doc.addEventListener("scroll", event => {
    const box = event.target;
    if (box instanceof HTMLElement && !("scrolled" in box.dataset) && !box.parentElement?.isContentEditable) box.dataset.scrolled = "";
  }, { capture: true, passive: true });
}
