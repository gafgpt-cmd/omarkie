import { chromium } from "playwright/test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { companionWorkerSource } from "../scripts/companion-worker.mjs";
import { bundleForPage } from "./companion-bundle.mjs";

// Updates of the public page, on the real worker and startup code over a site of two small builds.
// Intent: the ask that the page updates by itself and that an open page never loses unsaved text to an update.
// Rule: whatever the order of opening, closing, reloading and publishing, a started page is never reloaded, keeps its
// own build's files, and a page opened alone after the new build arrived runs that build.
const longest = 4, startup = await bundleForPage(["src/webPage.ts"]);
const site = build => {
  const page = `<!doctype html><title>${build}</title><script type="module" src="./assets/main-${build}.js"></script>`;
  const worker = companionWorkerSource({ version: build, indexHash: createHash("sha256").update(page).digest("hex"), entry: `assets/main-${build}.js`, fresh: ["./", "./index.html"], hashed: [`./assets/main-${build}.js`, "./assets/startup.js", `./assets/late-${build}.js`] });
  return {
    "/": page, "/index.html": page, "/sw.js": worker, "/assets/startup.js": startup, [`/assets/late-${build}.js`]: build,
    [`/assets/main-${build}.js`]: `import { takeWaitingUpdate, keepOffline } from "./startup.js";
if (await takeWaitingUpdate().catch(() => false)) location.reload();
else { window.started = ${JSON.stringify(build)}; window.late = () => fetch("./assets/late-${build}.js", { cache: "no-store" }).then(file => file.ok ? file.text() : "missing"); await keepOffline(import.meta.url); }`,
  };
};
const builds = { one: site("one"), two: site("two") };
async function serve() {
  const live = { files: builds.one };
  // `late` reads a file no page asked for before, past the browser's own cache: only the worker's copy can answer.
  // Publishing removes the older build's files, as the public host does.
  const server = createServer((request, response) => {
    const body = live.files[new URL(request.url, "http://localhost").pathname];
    response.writeHead(body === undefined ? 404 : 200, { "Content-Type": request.url.endsWith(".js") ? "text/javascript" : "text/html", "Cache-Control": "max-age=600" }).end(body ?? "");
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  return { live, url: `http://127.0.0.1:${server.address().port}/`, close: () => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }) };
}
const waitingBuild = page => page.evaluate(async () => {
  const registration = await navigator.serviceWorker.ready;
  await registration.update();
  const installing = registration.installing;
  if (installing) await new Promise(resolve => { installing.addEventListener("statechange", () => { if (installing.state !== "installing") resolve(); }); if (installing.state !== "installing") resolve(); });
  return !!registration.waiting;
});

const browser = await chromium.launch({ executablePath: process.env.OMARKIE_BROWSER_EXECUTABLE });
async function run(events) {
  const site = await serve(), context = await browser.newContext(), tabs = [], told = events.join(" > ");
  let published = false;
  const start = async tab => {
    await tab.page.waitForFunction(() => window.started);
    tab.build = await tab.page.evaluate(() => window.started);
    await tab.page.evaluate(() => { window.unsaved = "typed"; });
  };
  const open = async () => { const tab = { page: await context.newPage() }; await tab.page.goto(site.url); await start(tab); tabs.push(tab); return tab; };
  try {
    await open();
    await tabs[0].page.waitForFunction(() => navigator.serviceWorker.controller);
    for (const event of events) {
      let fresh;
      if (event === "publish") { published = true; site.live.files = builds.two; if (tabs[0]) assert.ok(await waitingBuild(tabs[0].page), `${told}: the new build waits`); }
      if (event === "open") fresh = await open();
      if (event === "close") await tabs.shift().page.close();
      if (event === "reload") { fresh = tabs[0]; await fresh.page.reload(); await start(fresh); }
      if (fresh && published && tabs.length === 1) assert.equal(fresh.build, "two", `${told}: a page opened alone runs the new build`);
      for (const tab of tabs) assert.deepEqual(await tab.page.evaluate(async () => [window.unsaved, window.started, await window.late()]), ["typed", tab.build, tab.build], `${told}: after ${event}, an open page keeps its text and its files`);
    }
  } finally { await context.close(); await site.close(); }
}
// Every order up to `longest` events with one publish and at most two pages open.
const orders = [];
const grow = (events, tabs, published) => {
  if (published) orders.push(events);
  if (events.length === longest) return;
  if (!published && tabs) grow([...events, "publish"], tabs, true);
  if (tabs < 2) grow([...events, "open"], tabs + 1, published);
  if (tabs) { grow([...events, "close"], tabs - 1, published); grow([...events, "reload"], tabs, published); }
};
grow([], 1, false);
try {
  const queue = [...orders];
  await Promise.all(Array.from({ length: 6 }, async () => { for (let events = queue.shift(); events; events = queue.shift()) await run(events); }));

  // Half-published site: the new worker is up while index.html is still the older one. The offline copy stays whole.
  const half = await serve(), context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.goto(half.url);
    await page.waitForFunction(() => window.started && navigator.serviceWorker.controller);
    half.live.files = { ...builds.two, "/": builds.one["/"], "/index.html": builds.one["/index.html"] };
    assert.equal(await waitingBuild(page), false);
    await context.setOffline(true);
    await page.reload();
    await page.waitForFunction(() => window.started === "one");
    assert.equal(await page.evaluate(() => window.late()), "one");
  } finally { await context.close(); await half.close(); }
  console.log(`Companion updates: ${orders.length} orders of up to ${longest} events; no open page was reloaded or lost a file`);
} finally { await browser.close(); }
