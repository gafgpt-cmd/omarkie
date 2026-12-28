// Source of `sw.js`, the phone companion's service worker: one cache per build, filled whole before it is used.
//
// - Install checks index.html against this build, so a half-published site never becomes the offline copy.
// - A new build waits while an older one is open. The page asks for it at startup, before it draws anything:
//   an open page is never reloaded and never loses unsaved text.
// - Older caches go only when the single open page runs this build: a page still on the older one keeps loading its
//   own late files.
const worker = ({ version, indexHash, entry, fresh, hashed }) => {
  const cache = `omarkie-${version}`;
  const windows = () => self.clients.matchAll({ type: "window", includeUncontrolled: true });
  const older = async () => (await caches.keys()).filter(key => key.startsWith("omarkie-") && key !== cache);
  const inOlder = async url => {
    for (const key of await older()) { const hit = await (await caches.open(key)).match(url, { ignoreVary: true }); if (hit) return hit; }
  };
  async function install() {
    const store = await caches.open(cache);
    // These names stay the same between builds: a copy in the browser's own HTTP cache may be an older build's.
    await store.addAll(fresh.map(url => new Request(url, { cache: "reload" })));
    for (const page of ["./", "./index.html"]) {
      const bytes = await (await store.match(page)).arrayBuffer();
      const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map(byte => byte.toString(16).padStart(2, "0")).join("");
      if (hash !== indexHash) { await caches.delete(cache); throw new Error("The site is being published; the offline copy waits for the next visit."); }
    }
    const missing = [];
    for (const url of hashed) { const hit = await inOlder(url); if (hit) await store.put(url, hit); else missing.push(url); }
    await store.addAll(missing);
  }
  self.addEventListener("install", event => event.waitUntil(install()));
  self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));
  self.addEventListener("message", event => event.waitUntil((async () => {
    const { type, deadline, script } = event.data ?? {}, port = event.ports[0];
    if (type === "omarkie-update") {
      // Past the deadline the page has drawn the older build, so switching would come too late.
      const alone = (await windows()).length === 1 && Date.now() < deadline;
      port?.postMessage(alone);
      if (alone) await self.skipWaiting();
    }
    if (type === "omarkie-started" && new URL(script).pathname === new URL(entry, location.href).pathname && (await windows()).length === 1)
      for (const key of await older()) await caches.delete(key);
  })()));
  self.addEventListener("fetch", event => {
    const request = event.request, url = new URL(request.url);
    if (request.method !== "GET" || url.origin !== location.origin) return;
    event.respondWith((async () => {
      const store = await caches.open(cache);
      const hit = await store.match(request, { ignoreSearch: true, ignoreVary: true }) ?? (request.mode === "navigate" ? await store.match("./index.html") : await inOlder(request.url));
      if (hit) return hit;
      const response = await fetch(request);
      // Files left out of the first download join the cache the first time they load.
      if (response.ok && response.type === "basic") await store.put(request, response.clone());
      return response;
    })());
  });
};
export const companionWorkerSource = build => `(${worker})(${JSON.stringify(build)});\n`;
