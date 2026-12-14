// A tool picked outside Glass (the Simple level's big buttons): presses the same pencil-case button a reader would.
// The tray may still be mounting, so the press waits a few frames for it.
export type GlassToolRequest = "ink" | "sticker" | "sticky" | "undo";
const buttons: Record<GlassToolRequest, string> = {
  ink: '[data-glass-tool="ink"]', sticker: '[data-glass-tool="sticker"]', sticky: '[data-glass-tool="sticky"]', undo: "[data-glass-undo]",
};
let waiting = 0;

export function requestGlassTool(tool: GlassToolRequest, frames = 120) {
  const turn = ++waiting;
  const press = (left: number) => {
    if (turn !== waiting) return;
    const button = document.querySelector<HTMLButtonElement>(buttons[tool]);
    if (button && !button.disabled) {
      if (button.getAttribute("aria-pressed") !== "true") button.click();
      return;
    }
    if (left > 0) requestAnimationFrame(() => press(left - 1));
  };
  press(frames);
}
