// Next / previous layer keys. Learning mode loads lazily, so a key pressed while it mounts has no listener yet:
// it waits here and replays in order once the first layer list attaches.
export type LayerStep = "layer-next" | "layer-previous";
type Listener = (event: Event) => void;
const event = "omarkie:layer-step";
let attached = 0;
let pending: LayerStep[] = [];

const dispatch = (step: LayerStep) => window.dispatchEvent(new CustomEvent(event, { detail: step, cancelable: true }));

// `mounting`: Learning mode is on, so a listener is coming; a key with Learning mode off is dropped as before.
export function stepLayer(step: LayerStep, mounting: boolean) {
  if (attached) dispatch(step);
  else if (mounting) pending.push(step);
  else pending = [];
}

export function onLayerStep(listener: Listener) {
  window.addEventListener(event, listener);
  if (!attached++ && pending.length) queueMicrotask(() => {
    const steps = pending;
    pending = [];
    if (attached) for (const step of steps) dispatch(step);
  });
  return () => { window.removeEventListener(event, listener); attached--; };
}
