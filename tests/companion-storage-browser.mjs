import { chromium } from "playwright/test";
import assert from "node:assert/strict";
import { strFromU8, unzipSync } from "fflate";
import { conflictCopy } from "../shared/sync-conflicts.mjs";
import { bundleForPage } from "./companion-bundle.mjs";

// The phone companion's storage rules on the real src/companion.ts and src/companionCanvas.ts in Chromium's IndexedDB.
// Intent: the ask that the phone brings its changes back without overwriting anything and keeps exactly what was saved.
const seed = 20260211, vaults = 60;
let state = seed;
const random = () => { state = Math.imul(state ^ state >>> 15, state | 1); state ^= state + Math.imul(state ^ state >>> 7, state | 61); return ((state ^ state >>> 14) >>> 0) / 4294967296; };
const pick = list => list[Math.floor(random() * list.length)], chance = share => random() < share;

const origin = "http://localhost:5999";
const browser = await chromium.launch({ executablePath: process.env.OMARKIE_BROWSER_EXECUTABLE });
try {
  const context = await browser.newContext(), code = await bundleForPage(["src/companion.ts", "src/companionCanvas.ts"]);
  await context.route(`${origin}/**`, route => route.fulfill(route.request().url().endsWith("/entry.js") ? { contentType: "text/javascript", body: code } : { contentType: "text/html", body: "<!doctype html><title>storage</title>" }));
  const open = async () => {
    const page = await context.newPage();
    await page.goto(origin);
    await page.evaluate(async () => {
      window.companion = await import(new URL("/entry.js", location.href).href);
      window.importVault = files => window.companion.importFolder(files.map(([path, text, bytes]) => {
        const file = new File([bytes ? new Uint8Array(bytes) : text], path.split("/").pop(), { lastModified: 1_700_000_000_000 });
        Object.defineProperty(file, "webkitRelativePath", { value: `vault/${path}` });
        return file;
      }));
      window.unpack = result => result && { name: result.name, bytes: [...result.bytes] };
      window.attempt = work => work.then(value => ({ value }), error => ({ code: error.code, message: error.message }));
    });
    return page;
  };
  const page = await open();
  const unzip = result => Object.fromEntries(Object.entries(unzipSync(new Uint8Array(result.bytes))));

  // Rule 1: a file read back or exported holds exactly the text saved last.
  // Rule 2: no exported file has the path of a file the desktop vault already holds, and every changed file leaves once.
  const folders = ["", "logs/", "2025 – trips/", "ñandú/día 1/"], stems = ["index", "Harbor log", "Plan (v2)", "夜の海", "a.b", "Émile's note", "50% done"];
  const lines = ["# Tides", "- [ ] buy rope", "Señal de niebla 🌫️", "", "\tindented", "{\"nodes\":[]}", "views: []", "a\r\nb", "\u0000 nul", "e\u0301 decomposed", "trailing  "];
  const words = () => Array.from({ length: Math.floor(random() * 6) }, () => pick(lines)).join(pick(["\n", "\r\n"])) + pick(["", "\n"]);
  let edits = 0;
  for (let round = 0; round < vaults; round++) {
    const desktop = new Map(), pictures = new Map();
    for (let count = 1 + Math.floor(random() * 7); count > 0; count--) desktop.set(pick(folders) + pick(stems) + pick([".md", ".canvas", ".base", ".markdown"]), words());
    if (chance(.5)) pictures.set("logs/pier.png", Array.from({ length: 40 }, () => Math.floor(random() * 256)));
    await page.evaluate(files => window.importVault(files), [...[...desktop].map(([path, text]) => [path, text]), ...[...pictures].map(([path, bytes]) => [path, "", bytes])]);
    const phone = new Map(desktop), sent = new Map(desktop);
    for (let export_ = 0; export_ < 2; export_++) {
      const added = new Map();
      for (let step = Math.floor(random() * 6); step > 0; step--) {
        edits++;
        const path = pick([...phone.keys()]), text = words();
        const kind = random();
        if (kind < .6) { await page.evaluate(([path, text, base]) => window.companion.saveText(path, text, base), [path, text, phone.get(path)]); phone.set(path, text); }
        else if (kind < .84) {
          const wanted = [path, `${pick(folders)}new ${step}.md`], made = await page.evaluate(([paths, text]) => window.companion.createText(paths, text), [wanted, text]);
          assert.equal(made, phone.has(wanted[1]) ? null : wanted[1], "a new file takes the first free name");
          if (made) phone.set(made, text);
        } else {
          const bytes = Array.from({ length: 24 }, () => Math.floor(random() * 256));
          added.set(await page.evaluate(([bytes]) => window.companion.addImage("logs/Board files", "sketch", "png", new Blob([new Uint8Array(bytes)])), [bytes]), bytes);
        }
      }
      const stored = await page.evaluate(async () => (await window.companion.texts()).map(row => [row.path, row.text]));
      assert.deepEqual(new Map(stored.sort()), new Map([...phone].sort()), `round ${round}: every file reads back as saved`);
      const changed = new Map([...phone].filter(([path, text]) => sent.get(path) !== text));
      const result = await page.evaluate(async () => window.unpack(await window.companion.exportChanges()));
      if (!changed.size && !added.size) { assert.equal(result, null); continue; }
      const files = unzip(result), left = new Map();
      for (const [entry, bytes] of Object.entries(files)) {
        assert.ok(!desktop.has(entry) && !pictures.has(entry), `round ${round}: ${entry} would overwrite a desktop file`);
        if (added.has(entry)) { assert.deepEqual([...bytes], added.get(entry)); continue; }
        const slash = entry.lastIndexOf("/") + 1, copy = conflictCopy(entry.slice(slash));
        assert.ok(copy, `${entry} is a copy beside its original`);
        left.set(entry.slice(0, slash) + copy.base, strFromU8(bytes));
      }
      assert.deepEqual(new Map([...left].sort()), new Map([...changed].sort()), `round ${round}: exactly the changed files leave, as saved`);
      assert.equal(Object.keys(files).length, changed.size + added.size);
      const again = await page.evaluate(async () => window.unpack(await window.companion.exportChanges(true)));
      assert.deepEqual(Object.values(unzip(again)).map(bytes => strFromU8(bytes, true)).sort(), Object.values(files).map(bytes => strFromU8(bytes, true)).sort(), "a lost download can be exported again whole");
      for (const [entry] of Object.entries(unzip(again))) if (!added.has(entry)) assert.ok(!(entry in files), "the second copy does not replace the first");
      for (const [path, text] of phone) sent.set(path, text);
    }
  }

  // Rule 3: of two tabs that edit from the same text, one save lands and the other is refused, whichever starts first.
  const other = await open();
  for (const order of [[page, other], [other, page]]) {
    await page.evaluate(() => window.importVault([["logs/Harbor log.md", "one\n"]]));
    const results = await Promise.all(order.map((tab, at) => tab.evaluate(text => window.attempt(window.companion.saveText("logs/Harbor log.md", text, "one\n")), `tab ${at}\n`)));
    const kept = await page.evaluate(async () => (await window.companion.text("logs/Harbor log.md")).text);
    assert.deepEqual(results.map(result => result.code ?? "saved").sort(), ["EXTERNAL_CHANGE", "saved"]);
    assert.equal(kept, `tab ${results.findIndex(result => !result.code)}\n`);
  }

  // Bug fixed here: a save that landed while the zip was being made was put back to the older text.
  const during = await page.evaluate(async () => {
    const { companion } = window;
    await window.importVault([["index.md", "start\n"]]);
    await companion.addImage("Board files", "sketch", "png", new Blob(["picture"]));
    await companion.saveText("index.md", "before the export\n");
    const read = Blob.prototype.arrayBuffer;
    Blob.prototype.arrayBuffer = async function () { Blob.prototype.arrayBuffer = read; await companion.saveText("index.md", "typed during the export\n"); return read.call(this); };
    const first = window.unpack(await companion.exportChanges());
    return { first, text: (await companion.text("index.md")).text, changed: (await companion.status()).changed, second: window.unpack(await companion.exportChanges()) };
  });
  assert.equal(during.text, "typed during the export\n");
  assert.equal(during.changed, 1, "the newer text still waits for an export");
  assert.deepEqual(Object.values(unzip(during.second)).map(bytes => strFromU8(bytes)), ["typed during the export\n"]);

  // Boards: the same promises through the board host the canvas uses.
  const board = await page.evaluate(async () => {
    const { companion } = window, call = companion.companionCanvas, empty = JSON.stringify({ nodes: [], edges: [] }), note = JSON.stringify({ nodes: [{ id: "a", type: "text", text: "Low tide", x: 0, y: 0, width: 200, height: 80 }], edges: [] });
    await window.importVault([["Trip.canvas", empty], ["Trip.md", "# Trip\n"]]);
    const read = await call({ action: "read", file: "Trip.canvas" }), saved = await call({ action: "save", file: "Trip.canvas", text: note, base: read.hash });
    const stale = await window.attempt(call({ action: "save", file: "Trip.canvas", text: empty, base: read.hash }));
    const created = (await call({ action: "create", name: "Trip" })).file, own = (await call({ action: "pair", note: "Trip.md" })).text;
    const sketch = { action: "asset", board: "Trip.canvas", name: "Sketch", extension: "png", base64: btoa("one") };
    const drawn = (await call(sketch)).file, redrawn = (await call({ ...sketch, replace: drawn, base64: btoa("two") })).file;
    await companion.exportChanges();
    const later = (await call({ ...sketch, replace: drawn, base64: btoa("three") })).file;
    return { stale: stale.code, text: (await call({ action: "read", file: "Trip.canvas" })).text === note, hash: saved.hash === (await call({ action: "read", file: "Trip.canvas" })).hash, created, own: own === note, redrawn: redrawn === drawn, later: later !== drawn, kept: await (await companion.image(drawn)).blob.text(), words: companion.boardWords(note) };
  });
  assert.deepEqual(board, { stale: "EXTERNAL_CHANGE", text: true, hash: true, created: "Trip 2.canvas", own: true, redrawn: true, later: true, kept: "two", words: "Low tide" });

  // Bug fixed here: once the browser dropped the storage connection, every read and save failed until a reload.
  // Clearing the origin's storage is the one way to make Chromium drop it on demand.
  await (await context.newCDPSession(page)).send("Storage.clearDataForOrigin", { origin, storageTypes: "indexeddb" });
  const reopened = await page.evaluate(() => window.attempt((async () => {
    await window.importVault([["index.md", "back\n"]]);
    await window.companion.saveText("index.md", "saved again\n", "back\n");
    return (await window.companion.text("index.md")).text;
  })()));
  assert.deepEqual(reopened, { value: "saved again\n" });
  console.log(`Companion storage: ${vaults} vaults and ${edits} edits (seed ${seed}) read back and exported as saved; two tabs and a save during an export lose nothing`);
} finally { await browser.close(); }
