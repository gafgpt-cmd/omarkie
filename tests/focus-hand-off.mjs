// Presses Escape on `target` to close the surface it sits in. Reports whether focus is on `handedTo` once React has
// committed the close, before any frame runs, and whether the status bar's word count, focused right after as the next
// key's target would be, still holds focus two frames later. A frame-late focus hand-off fails both.
export function escapeHandOff(target, handedTo) {
  return target.evaluate(async (element, selector) => {
    element.focus();
    element.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    // React commits a keydown's update in a microtask queued during dispatch; two awaits pass it, and no frame runs.
    await Promise.resolve(); await Promise.resolve();
    const handed = !!document.activeElement?.matches(selector), next = document.querySelector("#footer-word-count-label");
    next.focus();
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return { handed, kept: document.activeElement === next };
  }, handedTo);
}
