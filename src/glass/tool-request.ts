// A tool picked outside Glass (the Simple level's big buttons): kept until a Glass layer mounts, or sent to the one on screen.
export type GlassToolRequest = "ink" | "sticker" | "sticky" | "undo";
const event = "omarkie:glass-tool";
let pending: GlassToolRequest | null = null;

export function requestGlassTool(tool: GlassToolRequest) {
  pending = tool;
  window.dispatchEvent(new CustomEvent(event, { detail: tool }));
}

// The Glass layer takes the waiting request once, then every new one; the returned function stops listening.
export function takeGlassTools(apply: (tool: GlassToolRequest) => void) {
  const handle = (incoming: Event) => { pending = null; apply((incoming as CustomEvent<GlassToolRequest>).detail); };
  window.addEventListener(event, handle);
  if (pending) { const tool = pending; pending = null; apply(tool); }
  return () => window.removeEventListener(event, handle);
}
