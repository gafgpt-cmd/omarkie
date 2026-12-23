import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect } from "playwright/test";
import { desktopElectron as launch } from "./desktop-launch.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";

// Arrow ends land where the pointer pressed and released: a word, a corner, an edge, a free spot.
// Every cell is a real mouse drag on the built app; the matrix prints pass/fail per cell.
const home = await mkdtemp(path.join(os.tmpdir(), "omarkie-arrow-ends-"));
const vault = path.join(home, "vault"), doc = "trigeminal.md", file = path.join(vault, doc);
const heading = "Trigeminal nerve";
const wrapped = [
  "The trigeminal nerve carries sensation from the face",
  "and motor fibres to the muscles of mastication;",
  "its three branches are ophthalmic, maxillary",
  "and mandibular, each leaving the skull through",
  "its own foramen at the base.",
].join("\n");
const second = "Ganglion blocks relieve tic douloureux when carbamazepine fails or causes ataxia.";
const short = "Short line.";
const filler = Array.from({ length: 40 }, (_, index) => `Filler ${index + 1}: review dose, route and timing before moving on.`);
const far = "Microvascular decompression remains the durable surgical option.";
const source = `# ${heading}\n\n${wrapped}\n\n${second}\n\n## Branches\n\n- Ophthalmic division\n- Maxillary division\n- Mandibular division\n\n| Branch | Exit |\n| --- | --- |\n| V2 | rotundum |\n| V3 | ovale |\n\n${short}\n\n${filler.slice(0, 20).join("\n\n")}\n\n${far}\n\n${filler.slice(20).join("\n\n")}\n`;
await mkdir(vault);
await writeFile(file, source, "utf8");
const record = { id: "fixture", path: file, name: doc, content: source, savedContent: source, diskHash: createHash("sha256").update(source).digest("hex"), lineEnding: "\n" };
await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, activeId: record.id, folder: vault, documents: [record] }), "utf8");
const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: "en", OMARKIE_TEST_HIDDEN: "0" });
delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;
const evidence = process.env.OMARKIE_QA_DIR ?? path.join(home, "shots");
await mkdir(evidence, { recursive: true });
const tolerance = 6;
const styles = ["straight", "curved", "u", "c"];
// What each style's path must contain: a curve command for curved and U, the margin corners (Q) for C.
const shapeOf = { straight: / L /, curved: / [CQ] /, u: / C /, c: / Q .* Q / };

async function launchApp() {
  const app = await launch.launch({ args: [process.cwd(), ...headlessArguments], env });
  const page = await app.firstWindow(), errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(1440);
  await expect(rich(page).getByRole("heading", { name: heading, exact: true })).toBeVisible();
  return { app, page, errors };
}
const rich = page => page.locator(".document-editor:not([hidden]) .rich-document");
async function flip(page, label, settled) {
  const item = page.getByRole("menuitemcheckbox", { name: label, exact: true });
  for (let attempt = 0; attempt < 5; attempt++) {
    if (await settled()) return;
    if (!(await item.isVisible().catch(() => false))) await page.getByRole("button", { name: "Display", exact: true }).click();
    await item.click();
    await page.waitForTimeout(150);
  }
  throw new Error(`The ${label} switch would not settle`);
}
async function glassOn(page) {
  if (process.platform === "linux") {
    await flip(page, "Layers", async () => (await rich(page).getAttribute("contenteditable")) === "false");
    await flip(page, "Draw", async () => (await page.locator(".glass-layer[data-glass='on']").count()) > 0);
  } else {
    const button = page.getByRole("button", { name: "Layers" });
    if ((await button.getAttribute("aria-pressed")) !== "true") await button.click();
    if (!(await page.locator(".glass-layer[data-glass='on']").count())) await rich(page).click({ position: { x: 4, y: 4 } }), await page.keyboard.press("g");
  }
  await expect(page.locator(".glass-layer[data-glass='on']")).toHaveCount(1);
}
async function scroller(page, top) {
  return page.evaluate(top => {
    let node = document.querySelector(".rich-document");
    while (node && node !== document.body) {
      if (/(auto|scroll)/.test(getComputedStyle(node).overflowY) && node.scrollHeight > node.clientHeight) break;
      node = node.parentElement;
    }
    if (node && top !== undefined) node.scrollTop = top;
    return node?.scrollTop ?? 0;
  }, top);
}

// The client box of the n-th occurrence of a word in the rendered page.
async function word(page, text, occurrence = 0) {
  return page.evaluate(([text, occurrence]) => {
    const root = document.querySelector(".document-editor:not([hidden]) .rich-document");
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let seen = 0;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      let at = -1;
      while ((at = node.data.indexOf(text, at + 1)) >= 0) {
        if (seen++ !== occurrence) continue;
        const range = document.createRange();
        range.setStart(node, at); range.setEnd(node, at + text.length);
        const rect = range.getClientRects()[0];
        return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, left: rect.left, top: rect.top, width: rect.width, height: rect.height };
      }
    }
    return null;
  }, [text, occurrence]);
}
async function blockOf(page, text) {
  return page.evaluate(text => {
    const nodes = [...document.querySelectorAll(".document-editor:not([hidden]) .rich-document [data-cid], .document-editor:not([hidden]) .rich-document li, .document-editor:not([hidden]) .rich-document td")];
    const node = nodes.filter(item => item.textContent?.includes(text)).at(-1);
    if (!node) return null;
    const rect = node.getBoundingClientRect();
    return { left: rect.left, top: rect.top, width: rect.width, height: rect.height, right: rect.right, bottom: rect.bottom };
  }, text);
}
// Both ends of an arrow path, in client coordinates.
async function ends(page, id) {
  return page.evaluate(id => {
    const path = document.querySelector(`[data-arrow-path="${id}"]`);
    if (!path) return null;
    const matrix = path.getScreenCTM(), length = path.getTotalLength();
    const at = point => ({ x: matrix.a * point.x + matrix.c * point.y + matrix.e, y: matrix.b * point.x + matrix.d * point.y + matrix.f });
    return { from: at(path.getPointAtLength(0)), to: at(path.getPointAtLength(length)), d: path.getAttribute("d") };
  }, id);
}
const ids = page => page.locator(".glass-arrow").evaluateAll(nodes => nodes.map(node => node.dataset.arrow));
const near = (point, target) => point && target && Math.hypot(point.x - target.x, point.y - target.y) <= tolerance;
const show = point => point ? `${Math.round(point.x)},${Math.round(point.y)}` : "none";

async function pickStyle(page, style) {
  const tool = page.locator('.glass-tray [data-glass-tool="arrow"]');
  if ((await tool.getAttribute("aria-pressed")) !== "true") await tool.click();
  await page.locator(`[data-glass-palette="arrow"] [data-arrow-style="${style}"]`).click();
}
async function drawFrom(page, from, to) {
  const before = new Set(await ids(page));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 6 });
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(120);
  const id = (await ids(page)).find(item => !before.has(item));
  await page.keyboard.press("Escape");
  return id;
}

const matrix = [];
function cell(row, column, ok, detail = "") {
  matrix.push({ row, column, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${row} | ${column}${detail ? ` | ${detail}` : ""}`);
}
// A drawn arrow passes when it exists and both path ends sit on the pressed and released points.
async function judge(page, row, column, id, from, to, style) {
  if (!id) { cell(row, column, false, "no arrow created"); return; }
  const got = await ends(page, id);
  const shaped = shapeOf[style].test(got?.d ?? "");
  cell(row, column, near(got?.from, from) && near(got?.to, to) && shaped,
    `from ${show(got?.from)} want ${show(from)}; to ${show(got?.to)} want ${show(to)}${shaped ? "" : `; not ${style}: ${got?.d}`}`);
}
// Samples the drawn path in client coordinates: its extremes and how close it passes to a point.
async function trace(page, id) {
  return page.evaluate(id => {
    const path = document.querySelector(`[data-arrow-path="${id}"]`);
    if (!path) return null;
    const matrix = path.getScreenCTM(), length = path.getTotalLength(), points = [];
    for (let step = 0; step <= 400; step++) {
      const point = path.getPointAtLength(length * step / 400);
      points.push({ x: matrix.a * point.x + matrix.c * point.y + matrix.e, y: matrix.b * point.x + matrix.d * point.y + matrix.f });
    }
    return points;
  }, id);
}
const gap = (points, target) => Math.min(...(points ?? []).map(point => Math.hypot(point.x - target.x, point.y - target.y)));
async function select(page, id) {
  const pathNode = page.locator(`[data-arrow-path="${id}"]`);
  await pathNode.focus();
  await pathNode.press("Enter");
  await expect(page.locator(`[data-arrow-tools="${id}"]`)).toBeVisible();
}
// Drags a shape handle (bend, insert or depth) with the real mouse; returns where it was released.
async function pull(page, shape, index, delta, target) {
  const handle = page.locator(`[data-arrow-shape-handle="${shape}"][data-arrow-shape-index="${index}"]`);
  const box = await handle.boundingBox();
  if (!box) return null;
  const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const end = target ? { x: target.x ?? start.x, y: target.y ?? start.y } : { x: start.x + delta.x, y: start.y + delta.y };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(200);
  return end;
}

const targets = {
  "phrase to phrase, same paragraph (hard-wrapped)": async page => [await word(page, "trigeminal"), await word(page, "mandibular")],
  "phrase to phrase, next paragraph, down": async page => [await word(page, "mastication"), await word(page, "douloureux")],
  "phrase to phrase, up": async page => [await word(page, "carbamazepine"), await word(page, "sensation")],
  "right to left": async page => [await word(page, "ataxia"), await word(page, "Ganglion")],
  "into a list item": async page => [await word(page, "foramen"), await word(page, "Maxillary")],
  "into a heading": async page => [await word(page, "Mandibular"), await word(page, "Branches")],
  "into a table cell": async page => [await word(page, "ophthalmic"), await word(page, "rotundum")],
  "box corner to edge midpoint": async page => {
    const a = await blockOf(page, "Ganglion blocks"), b = await blockOf(page, short);
    return [{ x: a.left, y: a.top }, { x: b.right, y: b.top + b.height / 2 }];
  },
  "free spot to a word": async page => {
    const box = await blockOf(page, short);
    return [{ x: box.left + box.width * 0.7, y: box.top + box.height / 2 }, await word(page, "skull")];
  },
};

let { app, page, errors } = await launchApp();
const drawn = [];
try {
  await glassOn(page);
  const scene = async name => page.screenshot({ path: path.join(evidence, `${name}.png`) });
  for (const style of styles) {
    for (const [row, locate] of Object.entries(targets)) {
      await scroller(page, 0);
      await pickStyle(page, style);
      const [from, to] = await locate(page);
      const id = await drawFrom(page, from, to);
      await judge(page, row, style, id, from, to, style);
      if (id) drawn.push({ id, row, style });
    }
  }
  await pickStyle(page, "straight");
  await scene("arrow-ends-drawn");

  // Scrolled page: the far paragraph is only on screen after a scroll.
  for (const style of styles) {
    await scroller(page, 0);
    await pickStyle(page, style);
    const farBox = await blockOf(page, far);
    await scroller(page, Math.max(0, (await scroller(page)) + farBox.top - 300));
    const from = await word(page, "Microvascular"), to = await word(page, "durable");
    const id = await drawFrom(page, from, to);
    await judge(page, "page scrolled", style, id, from, to, style);
    if (id) drawn.push({ id, row: "page scrolled", style, words: ["Microvascular", "durable"] });
  }
  await scroller(page, 0);

  const wordsOf = {
    "phrase to phrase, same paragraph (hard-wrapped)": ["trigeminal", "mandibular"],
    "phrase to phrase, next paragraph, down": ["mastication", "douloureux"],
    "phrase to phrase, up": ["carbamazepine", "sensation"],
    "right to left": ["ataxia", "Ganglion"],
    "into a list item": ["foramen", "Maxillary"],
    "into a heading": ["Mandibular", "Branches"],
    "into a table cell": ["ophthalmic", "rotundum"],
  };
  // Reflow: each word-anchored arrow still starts and ends on its words.
  async function anchored(column) {
    for (const style of styles) {
      const misses = [];
      let checked = 0;
      for (const item of drawn.filter(entry => entry.style === style && (wordsOf[entry.row] || entry.words))) {
        const [a, b] = item.words ?? wordsOf[item.row];
        if (item.row === "page scrolled") {
          const box = await blockOf(page, far);
          await scroller(page, Math.max(0, (await scroller(page)) + box.top - 300));
        } else await scroller(page, 0);
        await page.waitForTimeout(150);
        const got = await ends(page, item.id), from = await word(page, a), to = await word(page, b);
        checked += 1;
        if (!near(got?.from, from) || !near(got?.to, to)) misses.push(`${item.row}: ${show(got?.from)}→${show(got?.to)} want ${show(from)}→${show(to)}`);
      }
      await scroller(page, 0);
      cell(column, style, checked > 0 && misses.length === 0, misses.length ? misses.join("; ") : `${checked} arrows on their words`);
    }
  }
  await anchored("baseline re-measure");

  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(980, 900));
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(980);
  await page.waitForTimeout(300);
  await anchored("window resized (text reflows)");
  await scene("arrow-ends-narrow");

  const sidebar = page.getByRole("button", { name: "Show/hide sidebar", exact: true });
  if (await sidebar.count()) {
    await sidebar.first().click();
    await page.waitForTimeout(300);
    await anchored("sidebar panel toggled");
    await sidebar.first().click();
    await page.waitForTimeout(300);
  } else cell("sidebar panel toggled", "straight", false, "no sidebar toggle found");
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(1440);

  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(1.25));
  await page.waitForTimeout(400);
  await anchored("zoomed 125%");
  // Drawing while zoomed lands on the words too.
  await pickStyle(page, "straight");
  {
    const from = await word(page, "sensation"), to = await word(page, "Ophthalmic");
    const id = await drawFrom(page, from, to);
    await judge(page, "draw while zoomed 125%", "straight", id, from, to, "straight");
  }
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(1));
  await page.waitForTimeout(400);

  // Select, move one end onto another word, delete.
  const target = drawn.find(item => item.row === "phrase to phrase, next paragraph, down" && item.style === "straight");
  if (target) {
    const pathNode = page.locator(`[data-arrow-path="${target.id}"]`);
    await pathNode.focus();
    await pathNode.press("Enter");
    const selectedOk = await page.locator(`[data-arrow-tools="${target.id}"]`).isVisible();
    cell("select arrow", "straight", selectedOk);
    const handle = page.locator('[data-arrow-handle="to"]');
    const grip = await handle.boundingBox(), dest = await word(page, "relieve");
    if (grip && dest) {
      await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
      await page.mouse.down();
      await page.mouse.move(dest.x, dest.y, { steps: 10 });
      await page.mouse.up();
      await page.waitForTimeout(200);
      const got = await ends(page, target.id);
      cell("move end onto another word", "straight", near(got?.to, dest), `to ${show(got?.to)} want ${show(dest)}`);
      target.words = ["mastication", "relieve"];
    } else cell("move end onto another word", "straight", false, "no handle");
    await page.keyboard.press("Escape");
  }
  const doomed = drawn.find(item => item.row === "right to left" && item.style === "curved");
  if (doomed) {
    const pathNode = page.locator(`[data-arrow-path="${doomed.id}"]`);
    await pathNode.focus();
    await pathNode.press("Enter");
    await page.locator(`[data-arrow-tools="${doomed.id}"] [data-arrow-delete]`).click();
    const gone = await page.locator(`[data-arrow="${doomed.id}"]`).count() === 0;
    cell("delete arrow", "curved", gone);
    drawn.splice(drawn.indexOf(doomed), 1);
  }
  // Shapes: Excalidraw-style bend handles, a U under words on one row and across rows, a C in the margin.
  const shapedIds = [];
  const segments = async id => ((await ends(page, id))?.d.match(/ L /g) ?? []).length;
  const passes = async (id, point) => point ? gap(await trace(page, id), point) : Infinity;
  await scroller(page, 0);
  const bent = drawn.find(item => item.row === "into a list item" && item.style === "straight");
  if (bent) {
    await select(page, bent.id);
    const drop = await pull(page, "insert", 0, { x: 70, y: -40 });
    let miss = await passes(bent.id, drop);
    cell("bend: drag the middle handle adds a corner", "straight", miss <= tolerance && await segments(bent.id) === 2, `passes ${miss.toFixed(1)}px from release`);
    const moved = await pull(page, "bend", 0, { x: -30, y: 24 });
    miss = await passes(bent.id, moved);
    cell("bend: drag a corner moves it", "straight", miss <= tolerance && await segments(bent.id) === 2, `passes ${miss.toFixed(1)}px from release`);
    const extra = await pull(page, "insert", 1, { x: 36, y: 30 });
    miss = await passes(bent.id, extra);
    cell("bend: a second corner on a segment", "straight", miss <= tolerance && await segments(bent.id) === 3, `passes ${miss.toFixed(1)}px from release`);
    await page.locator('[data-arrow-shape-handle="bend"][data-arrow-shape-index="1"]').dblclick();
    await page.waitForTimeout(200);
    cell("bend: double-click removes a corner", "straight", await segments(bent.id) === 2);
    shapedIds.push(bent.id);
    await page.keyboard.press("Escape");
  } else cell("bend: drag the middle handle adds a corner", "straight", false, "no straight list arrow");
  const curve = drawn.find(item => item.row === "into a heading" && item.style === "curved");
  if (curve) {
    await select(page, curve.id);
    const drop = await pull(page, "insert", 0, { x: 80, y: 10 });
    let miss = await passes(curve.id, drop);
    cell("bend: curved passes through its handle", "curved", miss <= tolerance && / Q /.test((await ends(page, curve.id))?.d ?? ""), `passes ${miss.toFixed(1)}px from release`);
    const extra = await pull(page, "insert", 1, { x: 40, y: 24 });
    miss = Math.max(miss, await passes(curve.id, extra));
    const d = (await ends(page, curve.id))?.d ?? "";
    cell("bend: two points make one smooth curve", "curved", miss <= tolerance && / C /.test(d) && !/ L /.test(d), `passes ${miss.toFixed(1)}px from releases`);
    shapedIds.push(curve.id);
    await page.keyboard.press("Escape");
  } else cell("bend: curved passes through its handle", "curved", false, "no curved heading arrow");

  await pickStyle(page, "u");
  {
    const from = await word(page, "trigeminal"), to = await word(page, "carries");
    const id = await drawFrom(page, from, to);
    await judge(page, "U: two words on one row", "u", id, from, to, "u");
    if (id) {
      const lowest = Math.max(...(await trace(page, id)).map(point => point.y));
      cell("U dips under the row", "u", lowest > Math.max(from.y, to.y) + 8, `lowest ${lowest.toFixed(0)} row ${from.y.toFixed(0)}`);
      await select(page, id);
      const deeper = await pull(page, "depth", 0, { x: 0, y: 25 });
      let miss = await passes(id, deeper);
      cell("U: drag the handle sets the depth", "u", miss <= tolerance, `passes ${miss.toFixed(1)}px from release`);
      const over = await pull(page, "depth", 0, undefined, { y: Math.min(from.top, to.top) - 10 });
      miss = await passes(id, over);
      const highest = Math.min(...(await trace(page, id)).map(point => point.y));
      cell("U: drag above flips it over the row", "u", miss <= tolerance && highest < Math.min(from.top, to.top), `passes ${miss.toFixed(1)}px; highest ${highest.toFixed(0)}`);
      drawn.push({ id, row: "U on one row", style: "u", words: ["trigeminal", "carries"] });
      shapedIds.push(id);
      await page.keyboard.press("Escape");
    }
    const a = await word(page, "sensation"), b = await word(page, "mastication");
    const across = await drawFrom(page, a, b);
    await judge(page, "U: words on different rows", "u", across, a, b, "u");
    if (across) drawn.push({ id: across, row: "U across rows", style: "u", words: ["sensation", "mastication"] });
  }
  await pickStyle(page, "c");
  {
    const from = await word(page, "Ganglion"), to = await word(page, "Short");
    const id = await drawFrom(page, from, to);
    await judge(page, "C: paragraph to paragraph", "c", id, from, to, "c");
    if (id) {
      const left = Math.min((await blockOf(page, "Ganglion blocks")).left, (await blockOf(page, short)).left);
      const leftmost = Math.min(...(await trace(page, id)).map(point => point.x));
      cell("C runs down the left margin", "c", leftmost < left - 4, `leftmost ${leftmost.toFixed(0)} text ${left.toFixed(0)}`);
      await select(page, id);
      const wider = await pull(page, "depth", 0, { x: -20, y: 0 });
      let miss = await passes(id, wider);
      cell("C: drag the handle sets the margin", "c", miss <= tolerance, `passes ${miss.toFixed(1)}px from release`);
      const right = Math.max((await blockOf(page, "Ganglion blocks")).right, (await blockOf(page, short)).right) + 30;
      const flipped = await pull(page, "depth", 0, undefined, { x: right });
      miss = await passes(id, flipped);
      const rightmost = Math.max(...(await trace(page, id)).map(point => point.x));
      cell("C: drag right flips it to the right margin", "c", miss <= tolerance && rightmost >= right - tolerance, `passes ${miss.toFixed(1)}px; rightmost ${rightmost.toFixed(0)}`);
      shapedIds.push(id);
      await page.keyboard.press("Escape");
    }
    const a = await word(page, "trigeminal"), b = await word(page, "foramen");
    const rows = await drawFrom(page, a, b);
    await judge(page, "C: rows of one paragraph", "c", rows, a, b, "c");
    if (rows) drawn.push({ id: rows, row: "C across rows", style: "c", words: ["trigeminal", "foramen"] });
  }
  await pickStyle(page, "straight");
  await scene("arrow-shapes");
  const shapedPaths = {};
  for (const id of shapedIds) shapedPaths[id] = (await ends(page, id))?.d;
  assert.deepEqual(errors, []);
  await closeElectron(app);

  ({ app, page, errors } = await launchApp());
  await expect(page.locator(".glass-layer")).toHaveAttribute("data-glass", "on");
  await expect.poll(() => page.locator(".glass-arrow").count()).toBeGreaterThan(0);
  await page.waitForTimeout(300);
  await anchored("after restart");
  {
    const changed = [];
    for (const [id, d] of Object.entries(shapedPaths)) if ((await ends(page, id))?.d !== d) changed.push(id);
    cell("bends, U depth and C side after restart", "all", Object.keys(shapedPaths).length === 4 && changed.length === 0,
      changed.length ? `changed: ${changed.join(", ")}` : `${Object.keys(shapedPaths).length} shaped arrows unchanged`);
  }
  await scene("arrow-ends-reloaded");
  assert.deepEqual(errors, []);
} finally {
  await closeElectron(app).catch(() => {});
  const lines = ["| case | style | result | detail |", "| --- | --- | --- | --- |",
    ...matrix.map(item => `| ${item.row} | ${item.column} | ${item.ok ? "pass" : "FAIL"} | ${item.detail.replaceAll("|", "/")} |`)];
  await writeFile(path.join(evidence, "arrow-ends-matrix.md"), lines.join("\n") + "\n", "utf8");
  console.log(`matrix: ${matrix.filter(item => item.ok).length}/${matrix.length} pass; ${path.join(evidence, "arrow-ends-matrix.md")}`);
}
const failed = matrix.filter(item => !item.ok);
assert.equal(failed.length, 0, `arrow ends: ${failed.length} failing cells\n${failed.map(item => `${item.row} | ${item.column} | ${item.detail}`).join("\n")}`);
