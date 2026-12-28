// The browser page's own startup: a stricter network policy than the desktop's, and updates that wait for a fresh start.

// index.html's policy serves the desktop too, which may show remote pictures and videos. A second policy only narrows:
// here nothing in a note can make the page contact another site.
export function keepToThisSite() {
  const policy = document.createElement("meta");
  policy.httpEquiv = "Content-Security-Policy";
  policy.content = "img-src 'self' data: blob:; media-src 'self' data: blob:; frame-src 'self'; connect-src 'self'; form-action 'none'";
  document.head.append(policy);
}

const answerTime = 2000, switchTime = 5000;
// Resolves true when a newer build took over and the page must reload. Call it before drawing: nothing is typed yet.
export async function takeWaitingUpdate() {
  const waiting = (await navigator.serviceWorker.getRegistration().catch(() => undefined))?.waiting;
  if (!waiting) return false;
  const switched = new Promise<true>(resolve => navigator.serviceWorker.addEventListener("controllerchange", () => resolve(true), { once: true }));
  const within = (time: number) => new Promise<false>(resolve => setTimeout(() => resolve(false), time));
  const channel = new MessageChannel(), answer = new Promise<boolean>(resolve => { channel.port1.onmessage = event => resolve(event.data === true); });
  waiting.postMessage({ type: "omarkie-update", deadline: Date.now() + answerTime }, [channel.port2]);
  // The worker answers no when another tab is open: that one may hold unsaved text of the older build.
  return await Promise.race([answer, within(answerTime + 500)]) && Promise.race([switched, within(switchTime)]);
}
export async function keepOffline(script: string) {
  await navigator.serviceWorker.register("./sw.js");
  navigator.serviceWorker.controller?.postMessage({ type: "omarkie-started", script });
}
