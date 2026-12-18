import { rmSync } from "node:fs";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, realpath, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { closeElectron } from "./desktop-window.mjs";

async function saveCoverage(entries, directory) {
  const result = [], cache = {}, unmapped = [];
  for (const entry of entries) {
    if (!entry.url.startsWith("file:")) continue;
    const filename = fileURLToPath(entry.url);
    const source = await readFile(filename, "utf8");
    // Chromium returns no source for a script it already let go of (a locale module across a reload); its offsets are the disk file's.
    if (entry.source !== undefined) assert.equal(entry.source, source, `Renderer source differs from disk: ${filename}`);
    const reference = /\/\/[#@]\s*sourceMappingURL=([^\s]+)/g;
    const mapping = [...source.matchAll(reference)].at(-1)?.[1];
    if (mapping) {
      const mapURL = new URL(mapping, entry.url);
      assert.equal(mapURL.protocol, "file:", "Renderer coverage requires a local build source map");
      const data = JSON.parse(await readFile(mapURL, "utf8"));
      assert.equal(data.version, 3);
      assert.ok(Array.isArray(data.sources), "Renderer source map has no sources list");
      // Locale JSON chunks and inlined-worker wrappers get a map with no sources: no project source to place.
      if (!data.sources.length && filename.includes(`${path.sep}dist${path.sep}`)) { unmapped.push(filename); continue; }
      assert.ok(data.sources.length, `Empty renderer source map: ${filename}`);
      cache[entry.url] = { data, url: mapURL.href };
    } else if (filename.includes(`${path.sep}dist${path.sep}`)) {
      // The bundler writes no map for chunks without project source (its runtime, preload helpers, re-export facades).
      unmapped.push(filename);
      continue;
    }
    assert.ok(Array.isArray(entry.functions), "Playwright must return raw V8 functions, not flattened ranges");
    result.push(entry);
  }
  // A build without --sourcemap maps nothing: every bundle it ran is unmapped.
  if (unmapped.length && !Object.keys(cache).length) throw new Error(`Missing renderer source map: ${unmapped[0]}; build with npm run build -- --sourcemap`);
  assert.ok(result.length, "No local renderer V8 scripts collected");
  await mkdir(directory, { recursive: true });
  await writeFile(path.join(directory, `renderer-${process.pid}-${randomUUID()}.json`), JSON.stringify({ result, "source-map-cache": cache }));
}

async function attach(page, directory, reload = false) {
  await page.coverage.startJSCoverage({ resetOnNavigation: false });
  // Start before the real reload so startup execution is measured.
  if (reload) await page.reload();
  let active = true;
  const flush = async () => {
    if (!active) return;
    await saveCoverage(await page.coverage.stopJSCoverage(), directory);
    active = false;
  };
  // Save each document before navigation: Chromium can discard coverage despite resetOnNavigation:false.
  for (const method of ["reload", "goto"]) {
    const navigate = page[method].bind(page);
    page[method] = async (...args) => {
      await flush();
      await page.coverage.startJSCoverage({ resetOnNavigation: false });
      active = true;
      return navigate(...args);
    };
  }
  const close = page.close.bind(page);
  page.close = async (...args) => { await flush(); return close(...args); };
  return flush;
}

async function install() {
  const directory = process.env.OMARKIE_RENDERER_COVERAGE;
  if (!directory) throw new Error("OMARKIE_RENDERER_COVERAGE must point outside the checkout");
  await mkdir(directory, { recursive: true });
  const root = fileURLToPath(new URL("../", import.meta.url));
  const relative = path.relative(await realpath(root), await realpath(directory));
  assert.ok(relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative), "Coverage artifacts must be outside the checkout");
  const { _electron } = await import("playwright/test");
  const launch = _electron.launch.bind(_electron);
  _electron.launch = async (...args) => {
    const app = await launch(...args), flushes = new Map(), pending = new Set();
    let failure;
    const prepare = page => {
      if (flushes.has(page)) return flushes.get(page);
      const task = attach(page, directory, true);
      flushes.set(page, task);
      pending.add(task);
      task.catch(error => { failure ??= error; }).finally(() => pending.delete(task));
      return task;
    };
    app.on("window", page => { prepare(page); });
    const firstWindow = app.firstWindow.bind(app);
    app.firstWindow = async (...options) => {
      const page = await firstWindow(...options);
      await prepare(page);
      return page;
    };
    const close = app.close.bind(app);
    app.close = async (...options) => {
      try {
        await Promise.all(pending);
        if (failure) throw failure;
        for (const [page, prepared] of flushes) {
          if (!page.isClosed()) await (await prepared)();
        }
      } finally { await close(...options); }
    };
    try {
      await app.firstWindow();
      return app;
    } catch (error) {
      await closeElectron(app).catch(() => {});
      throw error;
    }
  };
}

async function selfTest() {
  const directory = await mkdtemp(path.join(os.tmpdir(), "omarkie-coverage-hooks-"));
  process.once("exit", () => rmSync(directory, { recursive: true, force: true }));
  const script = path.join(directory, "bundle.js"), map = `${script}.map`;
  const source = "globalThis.startup = true;\n//# sourceMappingURL=bundle.js.map\n";
  await writeFile(script, source);
  await writeFile(map, JSON.stringify({ version: 3, sources: ["source.ts"], sourcesContent: ["globalThis.startup = true;"], names: [], mappings: "AAAA" }));
  const entry = { url: pathToFileURL(script).href, scriptId: "1", source, functions: [{ functionName: "", isBlockCoverage: true, ranges: [{ startOffset: 0, endOffset: source.length, count: 1 }] }] };
  const events = [];
  const page = { coverage: { startJSCoverage: async () => events.push("start"), stopJSCoverage: async () => { events.push("stop"); return [entry]; } }, reload: async () => events.push("reload"), goto: async () => events.push("goto"), close: async () => events.push("close") };
  const flush = await attach(page, directory, true);
  await page.reload();
  await page.goto("file:///next");
  await page.close();
  await flush();
  assert.deepEqual(events, ["start", "reload", "stop", "start", "reload", "stop", "start", "goto", "stop", "close"]);
  const reports = (await readdir(directory)).filter(name => name.startsWith("renderer-"));
  assert.equal(reports.length, 3);
  const report = JSON.parse(await readFile(path.join(directory, reports[0]), "utf8"));
  assert.deepEqual(report.result, [entry]);
  assert.deepEqual(report["source-map-cache"][entry.url].data.sources, ["source.ts"]);
  await assert.rejects(saveCoverage([{ ...entry, source: "wrong build" }], directory), /differs from disk/);
  await assert.rejects(saveCoverage([{ ...entry, functions: undefined }], directory), /raw V8/);
  const helper = path.join(directory, "dist", "preload-helper.js"), helperSource = "export const helper = 1;\n";
  await mkdir(path.dirname(helper));
  await writeFile(helper, helperSource);
  const helperEntry = { ...entry, url: pathToFileURL(helper).href, source: helperSource };
  await saveCoverage([entry, helperEntry], directory);
  const [added] = (await readdir(directory)).filter(name => name.startsWith("renderer-") && !reports.includes(name));
  assert.deepEqual(JSON.parse(await readFile(path.join(directory, added), "utf8")).result, [entry]);
  await assert.rejects(saveCoverage([helperEntry], directory), /Missing renderer source map/);
  console.log(`coverage hooks self-test passed`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url) && process.argv.includes("--self-test")) await selfTest();
else await install();
