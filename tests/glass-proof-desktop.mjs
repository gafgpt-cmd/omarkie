import assert from "node:assert/strict";
import { mkdir, open, readdir, rename, stat } from "node:fs/promises";
import path from "node:path";
import { expect } from "playwright/test";
import { rich, theme } from "./fold-desktop.mjs";
import * as glass from "./glass-proof.mjs";
import { closeElectron } from "./desktop-window.mjs";
import { closeView, openView, viewWord } from "./shell-views.mjs";

// Proof for the Glass moments (glass-fold-magic.md "Magic quality bar": "screen recording of the moment
// (light + dark, ES + EN) + keyboard-only path + reduced-motion variant"). Six moments, four variants, one
// recording each in test-results/glass-proof/<flow>-<variant>.webm, the built app, synthetic notes, no model.
const suite = "glass-proof", g = glass.gates(suite);
// Scrub targets "60 fps on scrub"; the 100 ms ceiling keeps a loaded runner from failing it, and step-p95 is logged.
const FRAME = 100, TOLERANCE = 1;
const out = path.resolve(process.env.OMARKIE_EVIDENCE ?? "test-results/glass-proof");
const variants = [
  { name: "en-light", language: "en", theme: "omarchy-light", appearance: "light", reduced: false },
  { name: "es-dark", language: "es", theme: "omarchy-dark", appearance: "dark", reduced: false },
  { name: "en-dark-reduced", language: "en", theme: "omarchy-dark", appearance: "dark", reduced: true },
  { name: "es-light-reduced", language: "es", theme: "omarchy-light", appearance: "light", reduced: true },
];
// The English name of every control a flow touches, read in the English variants: a Spanish variant that
// shows the same words has not translated that control.
const english = new Map();
const objectsOnPage = page => page.locator(".glass-sticker[data-magnet], .glass-note[data-magnet], .glass-card[data-card], .glass-ink path[data-ink], .glass-clip[data-magnet], .glass-image[data-magnet]")
  .evaluateAll(nodes => nodes.filter(node => node.getClientRects().length).length);
const gap = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y), Math.abs(a.width - b.width), Math.abs(a.height - b.height));
const p95 = values => { const sorted = [...values].sort((a, b) => a - b); return sorted[Math.max(0, Math.ceil(sorted.length * 0.95) - 1)] ?? NaN; };
const journal = async folder => {
  const dir = path.join(folder, ".omarkie", "glass"), files = (await readdir(dir).catch(() => [])).filter(name => name.endsWith(".jsonl")).sort();
  return Promise.all(files.map(name => glass.sha(path.join(dir, name))));
};

const flows = {
  // A highlight, made and taken back from the keyboard.
  async mark(c) {
    const { page, t, n } = c, words = n.b;
    await glass.paragraph(page, words).scrollIntoViewIfNeeded();
    // Learning mode has no caret, so words are chosen with a pointer; the test selects them for the reader.
    await rich(page).getByText(words, { exact: true }).selectText();
    const yellow = glass.selectionActions(page, t).getByRole("button", { name: t("Highlight: {{colour}}", { colour: t("yellow") }), exact: true });
    await glass.keyboardOnly(page, "highlight", async () => {
      await page.keyboard.press("Alt+Enter");
      await expect(yellow).toBeVisible();
      await glass.tabTo(page, yellow);
      await c.control("highlight-yellow", yellow);
      await page.keyboard.press("Enter");
      await expect.poll(() => glass.highlightTexts(page, "yellow")).toContain(words);
    });
    // The highlight paints exactly its words.
    const off = await page.evaluate(words => {
      const range = [...(CSS.highlights.get("study-yellow") ?? [])].find(range => range.toString() === words);
      const block = [...document.querySelectorAll(".document-editor:not([hidden]) .rich-document > [data-cid]")].find(node => node.textContent.trim() === words);
      if (!range || !block) return Infinity;
      const own = document.createRange();
      own.selectNodeContents(block);
      const a = range.getBoundingClientRect(), b = own.getBoundingClientRect();
      return Math.max(Math.abs(a.left - b.left), Math.abs(a.top - b.top), Math.abs(a.width - b.width), Math.abs(a.height - b.height));
    }, words);
    c.value("highlight-offset", off.toFixed(2), "px");
    assert.ok(off <= TOLERANCE, `the highlight covers its words (${off} px off)`);
    await openView(page, "study");
    const more = page.locator("[data-study-more]"), undo = page.locator("[data-study-more-panel]").getByRole("button", { name: t("撤销"), exact: true });
    await viewWord(page, "study").focus(); // where opening Study by keyboard leaves it
    await glass.keyboardOnly(page, "undo the highlight", async () => {
      await glass.tabTo(page, more);
      await page.keyboard.press("Enter");
      await glass.tabTo(page, undo);
      await c.control("highlight-undo", undo);
      await page.keyboard.press("Enter");
      await expect.poll(() => glass.highlightTexts(page, "yellow")).not.toContain(words);
    });
    await closeView(page, "study");
  },

  // Ink: tools from the keyboard, a stroke with the pointer, undo and redo from the keyboard.
  async ink(c) {
    const { page, n } = c, surface = page.locator("[data-ink-surface]");
    await glass.blur(page);
    await glass.keyboardOnly(page, "pick the ink tools", async () => {
      await page.keyboard.press("p");
      await expect(surface).toHaveAttribute("data-ink-tool", "pen");
      await page.keyboard.press("h");
      await expect(surface).toHaveAttribute("data-ink-tool", "highlighter");
      await page.keyboard.press("Escape");
      await expect(page.locator('[data-ink-surface][data-ink-tool="highlighter"]')).toHaveCount(0);
    });
    await c.control("pen", page.locator('[data-glass-tool="ink"]'));
    await c.control("highlighter", page.locator('[data-glass-tool="highlighter"]'));
    // The stroke itself is drawn: the one step of this moment that no keyboard can take.
    const id = await glass.inkStroke(page, n.e, "pen");
    const stroke = page.locator(`.glass-ink path[data-ink="${id}"]`).first(), drawn = await stroke.boundingBox(), block = await glass.blockBox(page, n.e);
    // The stroke lies on the paragraph it was drawn over (half a 16 px pen width of overhang).
    const overhang = Math.max(block.x - drawn.x, block.y - drawn.y, drawn.x + drawn.width - block.x - block.width, drawn.y + drawn.height - block.y - block.height);
    c.value("stroke-overhang", Math.max(0, overhang).toFixed(1), "px");
    assert.ok(overhang <= 8, `the stroke stays on its paragraph (${overhang.toFixed(1)} px outside)`);
    const undo = page.locator("[data-glass-undo]"), redo = page.locator("[data-glass-redo]");
    await glass.blur(page);
    await glass.keyboardOnly(page, "undo and redo ink", async () => {
      await glass.tabTo(page, undo);
      await c.control("ink-undo", undo);
      await page.keyboard.press("Enter");
      await expect(stroke).toHaveCount(0);
      // Undo disables itself once history is empty; Redo is reachable once it is enabled.
      await expect(redo).toBeEnabled();
      await glass.tabTo(page, redo);
      await c.control("ink-redo", redo);
      await page.keyboard.press("Enter");
      await expect(stroke).toHaveCount(1);
    });
    const back = gap(await stroke.boundingBox(), drawn);
    c.value("redo-drift", back.toFixed(2), "px");
    assert.ok(back <= TOLERANCE, `redo draws the stroke where it was (${back.toFixed(2)} px away)`);
  },

  // A sticky note: made, trashed and restored from the keyboard, then dragged.
  async sticky(c) {
    const { page, n } = c, notes = page.locator(".glass-note[data-magnet]");
    const before = await notes.evaluateAll(nodes => nodes.map(node => node.dataset.magnet));
    await glass.blur(page);
    await glass.keyboardOnly(page, "new sticky note", async () => {
      await page.keyboard.press("n");
      await expect(page.locator(".glass-note[data-editing] .glass-note-text")).toBeFocused();
      await page.keyboard.type(n.sticky);
      await page.keyboard.press("Escape");
    });
    const id = (await notes.evaluateAll(nodes => nodes.map(node => node.dataset.magnet))).find(id => !before.includes(id));
    assert.ok(id, "N makes a sticky note");
    const note = page.locator(`.glass-note[data-magnet="${id}"]`);
    await expect(note.locator(".glass-note-text")).toHaveValue(n.sticky);
    await glass.glassSaved(page);
    await c.control("sticky-tool", page.locator('[data-glass-tool="sticky"]'));
    const placed = await note.boundingBox();
    await glass.blur(page);
    await glass.keyboardOnly(page, "trash and restore the note", async () => {
      await glass.tabTo(page, note);
      await page.keyboard.press("Delete");
      await expect(note).toHaveCount(0);
      await c.control("trash", page.locator("[data-glass-trash]"));
      await glass.restore(page, id, { keyboard: true });
      await expect(note).toHaveCount(1);
    });
    const back = gap(await note.boundingBox(), placed);
    c.value("restore-drift", back.toFixed(2), "px");
    assert.ok(back <= TOLERANCE, `the restored note is where it was (${back.toFixed(2)} px away)`);
    // The pointer gesture of this moment: lift, carry, settle. It lands where the pointer let go.
    const head = await note.locator(".glass-note-head").boundingBox(), travel = [64, 32];
    await page.mouse.move(head.x + head.width / 2, head.y + head.height / 2);
    await page.mouse.down();
    await page.mouse.move(head.x + head.width / 2 + travel[0], head.y + head.height / 2 + travel[1], { steps: 12 });
    await page.mouse.up();
    await glass.calm(page);
    const moved = await note.boundingBox(), miss = Math.max(Math.abs(moved.x - placed.x - travel[0]), Math.abs(moved.y - placed.y - travel[1]));
    c.value("drop-offset", miss.toFixed(1), "px");
    assert.ok(miss <= 16, `the note lands where it was dropped (${miss.toFixed(1)} px off, one 16 px grid cell allowed)`);
    await glass.glassSaved(page);
  },

  // Layers: hiding one layer hides its objects and nothing else, from the keyboard.
  async layers(c) {
    const { page, t, n } = c;
    const sticker = await glass.placeSticker(page, n.b, "star", { x: 440 });
    await page.keyboard.press("Escape");
    const ink = await glass.inkStroke(page, n.f, "pen");
    const star = page.locator(`.glass-sticker[data-magnet="${sticker}"]`), stroke = page.locator(`.glass-ink path[data-ink="${ink}"]`).first();
    const hide = glass.layerEye(page, t, "Notes & stickers", true), show = glass.layerEye(page, t, "Notes & stickers", false);
    const count = await objectsOnPage(page);
    await glass.blur(page);
    await glass.keyboardOnly(page, "hide and show a layer", async () => {
      await glass.tabTo(page, hide);
      await c.control("layer-hide", hide);
      await page.keyboard.press("Enter");
      await expect(star).toBeHidden();
      await expect(stroke, "the ink layer is untouched").toBeVisible();
      await glass.tabTo(page, show);
      await c.control("layer-show", show);
      await page.keyboard.press("Enter");
      await expect(star).toBeVisible();
    });
    await c.control("layers-rail", glass.layersRail(page, t));
    assert.equal(await objectsOnPage(page), count, "hiding and showing a layer loses nothing");
  },

  // Time scrub: the glass history, replayed from the keyboard, then back to now.
  async timeline(c) {
    const { page, n, folder } = c;
    // The timed run follows the recorded one on the same note: its stickers go beside, not on, the earlier ones.
    const shift = c.recording ? 0 : 100;
    const older = await glass.placeSticker(page, n.a, "check", { x: 380 + shift });
    await page.keyboard.press("Escape");
    // On the Treatment paragraph, which no earlier flow covers (the sticky note N parks over d to f).
    const newer = await glass.placeSticker(page, `${n.c1} ${n.c2}`, "warning", { x: 560 + shift });
    await page.keyboard.press("Escape");
    await glass.glassSaved(page);
    const live = await objectsOnPage(page), written = await journal(folder);
    const first = page.locator(`.glass-sticker[data-magnet="${older}"]`), last = page.locator(`.glass-sticker[data-magnet="${newer}"]`);
    const opener = page.locator("[data-glass-page]"), range = page.locator("[data-glass-scrub-range]"), now = page.locator("[data-glass-scrub-now]");
    const dialog = page.locator(".glass-scrub[role=dialog]");
    let steps = [], earliest = NaN, back = 0;
    await glass.blur(page);
    await glass.keyboardOnly(page, "scrub the glass history", async () => {
      await glass.tabTo(page, opener);
      await c.control("scrub-open", opener);
      await page.keyboard.press("Enter");
      // Time scrub is the last row of the Page list.
      await page.keyboard.press("End");
      await expect(page.locator("[data-glass-scrub-open]")).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(dialog).toBeVisible();
      await c.control("scrub-dialog", dialog);
      await glass.tabTo(page, range);
      await c.control("scrub-range", range);
      const max = await range.getAttribute("max");
      // The slider moves on the key; a long history replays in the service, so the moment shown is the proof.
      const shown = index => expect(page.locator("[data-glass-scrub-at]")).toHaveAttribute("data-glass-scrub-at", `${index + 1}/${Number(max) + 1}`);
      await page.keyboard.press("Home");
      await expect(range).toHaveValue("0");
      await shown(0);
      earliest = await objectsOnPage(page);
      await page.keyboard.press("End");
      await expect(range).toHaveValue(max);
      await expect.poll(() => objectsOnPage(page), "the end of history is the glass as it is now").toBe(live);
      // Reversing direction immediately must not leave a late historical result on screen.
      await page.keyboard.press("Home");
      await page.keyboard.press("End");
      await expect.poll(() => objectsOnPage(page)).toBe(live);
      // Step back until the newest sticker leaves: the older one is still there at that moment.
      await page.evaluate(() => {
        const log = window.__scrub = { pressed: [], shown: [] };
        window.addEventListener("keydown", event => { if (window.__scrub === log) log.pressed.push(event.timeStamp); }, true);
        new MutationObserver(() => { if (window.__scrub === log) log.shown.push(performance.now()); })
          .observe(document.querySelector("[data-glass-scrub-at]"), { attributes: true, attributeFilter: ["data-glass-scrub-at"] });
      });
      while (await last.count() && back < Number(max)) {
        await page.keyboard.press("ArrowLeft");
        back += 1;
        await expect(range).toHaveValue(String(Number(max) - back));
        await shown(Number(max) - back);
      }
      const timing = await page.evaluate(() => { const log = window.__scrub; window.__scrub = null; return log; });
      steps = timing.pressed.map((at, index) => timing.shown[index] - at).filter(Number.isFinite);
      await expect(last, "stepping back takes the newest mark away first").toHaveCount(0);
      await expect(first, "the older mark is still there when the newer one leaves").toHaveCount(1);
      await glass.tabTo(page, now);
      await c.control("scrub-now", now);
      await page.keyboard.press("Enter");
      await expect(dialog).toHaveCount(0);
    });
    c.value("objects-at-start", earliest, "objects");
    c.value("objects-now", live, "objects");
    c.value("steps-back", back, "steps");
    c.value("step-p95", p95(steps).toFixed(1), "ms");
    assert.ok(earliest < live, `the start of history shows less than now (${earliest} vs ${live})`);
    assert.equal(steps.length, back, "every step back showed a new moment");
    const budget = FRAME;
    assert.ok(p95(steps) <= budget, `each scrub step shows within ${budget} ms (p95 ${p95(steps).toFixed(1)} ms)`);
    await expect.poll(() => objectsOnPage(page), "Return to now shows the glass as it is").toBe(live);
    // Replaying history writes nothing: the journal is as it was.
    assert.deepEqual(await journal(folder), written, "scrubbing leaves the glass journal unchanged");
  },

  // A card that embeds a section of another note, made and taken back from the keyboard.
  async card(c) {
    const { page, t, n, folder } = c, other = path.join(folder, n.other);
    const lines = await glass.readingLines(page), otherBytes = await glass.sha(other);
    let id;
    await glass.blur(page);
    await glass.keyboardOnly(page, "make a card", async () => { id = await glass.card(page, t, "static", n.card, n.link, { keyboard: true }); });
    await c.control("card-tool", page.locator('[data-glass-tool="card"]'));
    const panel = page.locator(`.glass-card[data-card="${id}"]`);
    // The card shows the section it embeds (fixture text), the page text does not move, the other note is not copied into.
    await expect(panel.locator("[data-card-content]")).toContainText(n.reference.trim().split("\n").at(-1));
    await glass.calm(page);
    const after = await glass.readingLines(page);
    const moved = after.length === lines.length ? Math.max(...after.map((value, index) => Math.abs(value - lines[index]))) : Infinity;
    c.value("text-moved", moved.toFixed(3), "px");
    assert.ok(moved <= 1 / 64, `the page text never moves for a card (${moved} px)`);
    assert.equal(await glass.sha(other), otherBytes, "the embedded note is untouched");
    const remove = panel.locator("[data-card-delete]");
    await glass.blur(page);
    await glass.keyboardOnly(page, "trash and restore the card", async () => {
      await glass.tabTo(page, remove);
      await c.control("card-delete", remove);
      await page.keyboard.press("Enter");
      await expect(panel).toHaveCount(0);
      await glass.restore(page, id, { keyboard: true });
      await expect(panel).toHaveCount(1);
    });
    // The card sits on the page beside its passage; fold it so later flows click the text, not the card.
    if (await panel.getAttribute("data-folded") !== "true") await panel.locator("[data-card-pill]").press("Enter");
    await expect(panel).toHaveAttribute("data-folded", "true");
    await glass.glassSaved(page);
  },
};

// The variant really applied: palette, language and motion as the reader gets them.
async function variantApplied(c, motion) {
  const { page, variant } = c;
  const seen = await page.evaluate(() => ({ appearance: document.documentElement.dataset.appearance, lang: document.documentElement.lang,
    reduced: matchMedia("(prefers-reduced-motion: reduce)").matches }));
  const column = await page.locator(".document-editor:not([hidden]) .rich-scroller").boundingBox();
  await openView(page, "draw"); // the marks flow ends in Study, which puts Draw away
  const tray = await page.locator(".glass-tray").first().boundingBox();
  // Mean WCAG luminance of the note's title band and of the pencil case: a dark palette is dark where the reader looks.
  const page_ = await glass.luminance(page, { x: column.x, y: column.y, width: column.width, height: 96 });
  const chrome = await glass.luminance(page, { x: tray.x + 4, y: tray.y + 4, width: Math.max(8, tray.width - 8), height: Math.max(8, tray.height - 8) });
  c.value("page-luminance", page_.toFixed(3));
  c.value("tray-luminance", chrome.toFixed(3));
  c.value("moving-animations", motion.length, "animations");
  assert.equal(seen.appearance, variant.appearance, "the theme's appearance is applied");
  if (variant.appearance === "dark") assert.ok(page_ < 0.2 && chrome < 0.2, `dark palette on page and glass (${page_.toFixed(3)}, ${chrome.toFixed(3)})`);
  else assert.ok(page_ > 0.6 && chrome > 0.6, `light palette on page and glass (${page_.toFixed(3)}, ${chrome.toFixed(3)})`);
  assert.equal(seen.lang, variant.language, "the page language is the variant's");
  assert.equal(seen.reduced, variant.reduced, "the page sees the motion setting");
  // Reduced motion: nothing slides, scales or turns ("Reduced motion = crossfade").
  if (variant.reduced) assert.ok(motion.length === 0, `no moving animation under reduced motion: ${JSON.stringify(motion)}`);
}

// Every control a Spanish variant touched shows Spanish words, not the English ones.
function spanishCopy(c) {
  const same = [...c.names].filter(([key, name]) => english.has(key) && english.get(key) === name).map(([key, name]) => `${key}: "${name}"`);
  c.value("controls-checked", [...c.names].filter(([key]) => english.has(key)).length, "controls");
  c.value("controls-in-english", same.length, "controls");
  assert.ok(same.length === 0, `controls still in English: ${same.join(", ")}`);
}

async function video(file, target) {
  assert.ok(file, "the run was recorded");
  await rename(file, target);
  const size = (await stat(target)).size, handle = await open(target, "r"), head = Buffer.alloc(4);
  await handle.read(head, 0, 4, 0);
  await handle.close();
  return { size, webm: head.equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])) };
}

const onlyFlow = process.env.OMARKIE_GLASS_PROOF_FLOW;
if (onlyFlow && !Object.hasOwn(flows, onlyFlow)) throw new Error(`Unknown Glass proof flow: ${onlyFlow}`);
await mkdir(out, { recursive: true });
const started = Date.now();
for (const variant of variants) {
  const n = glass.corpus[variant.language];
  const { home, folder } = await glass.makeHome(variant.language, { [n.note]: glass.source(n), [n.other]: n.reference });
  const file = path.join(folder, n.note), motion = [];
  // The recorder's frame capture shares the CPU with the app: recorded runs prove the moments,
  // one unrecorded scrub per variant is held to the frame budget.
  const runs = onlyFlow ? [[onlyFlow, false]] : [...Object.keys(flows).map(flow => [flow, true]), ["timeline", false]];
  for (const [flow, recording] of runs) {
    const run = flows[flow];
    const subject = `${flow}${recording || onlyFlow ? "" : "-timed"}-${variant.name}`, from = Date.now();
    const value = (name, value, unit) => g.value("proof", subject, name, value, unit);
    let app, recorded, names = new Map(), seen = [];
    try {
      app = await glass.launchApp({ language: variant.language, home, folder, video: recording ? path.join(out, ".raw") : undefined, reducedMotion: variant.reduced });
      if (onlyFlow) await app.app.context().tracing.start({ screenshots: true, snapshots: true });
      const { page, t } = app;
      if (await page.evaluate(() => document.documentElement.dataset.theme) !== variant.theme) await theme(page, t, variant.theme);
      await glass.glassOn(page, t);
      await glass.watchMotion(page);
      const c = { ...app, n, variant, folder, names, value, recording,
        control: async (key, locator) => names.set(key, await locator.first().evaluate(node => (node.getAttribute("aria-label") ?? node.textContent ?? "").replace(/\d+/g, "").trim())) };
      const bytes = await glass.sha(file);
      // The moment itself, and its key invariant.
      if (!await g.check("proof", `${subject} flow`, () => run(c))) await page.screenshot({ path: path.join(out, `${subject}-failure.png`) }).catch(() => {});
      seen = await glass.motionSeen(page);
      motion.push(...seen);
      // Glass never writes the note, in any moment.
      await g.check("proof", `${subject} note-untouched`, async () => assert.equal(await glass.sha(file), bytes, "the note's bytes are unchanged"));
      await g.check("proof", `${subject} variant`, () => variantApplied(c, seen));
      if (variant.language === "en") for (const [key, name] of names) english.set(key, name);
      else await g.check("proof", `${subject} spanish`, () => spanishCopy(c));
      await g.check("proof", `${subject} no-page-errors`, async () => assert.ok(app.errors.length === 0, `page errors: ${app.errors.join("; ")}`));
      recorded = page.video();
    } catch (error) {
      await g.check("harness", subject, () => { throw error; });
      recorded = app?.page.video();
    } finally {
      if (onlyFlow && app) await g.check("proof", `${subject} trace`, async () => {
        const file = path.join(out, `${subject}.zip`);
        await app.app.context().tracing.stop({ path: file });
        value("trace-size", Math.round((await stat(file)).size / 1024), "KiB");
      });
      if (app) await closeElectron(app.app);
    }
    if (recording) await g.check("proof", `${subject} recording`, async () => {
      const { size, webm } = await video(await recorded?.path(), path.join(out, `${subject}.webm`));
      value("recording-size", Math.round(size / 1024), "KiB");
      assert.ok(webm && size > 20 * 1024, `test-results/glass-proof/${subject}.webm is a WebM recording (${size} bytes)`);
    });
    value("wall", ((Date.now() - from) / 1000).toFixed(1), "s");
  }
  // Control for the motion gate: without reduced motion the same moments do move something.
  if (!variant.reduced && !onlyFlow) await g.check("proof", `motion-control-${variant.name}`, async () => {
    g.value("proof", `motion-control-${variant.name}`, "moving-animations", new Set(motion).size, "kinds");
    assert.ok(motion.length > 0, "the moments animate when motion is not reduced");
  });
}
g.value("wall", "total", "time", ((Date.now() - started) / 1000).toFixed(1), "s");
g.finish();
