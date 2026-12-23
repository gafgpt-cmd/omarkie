import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { expect } from "playwright/test";
import { closeFold, openFold, resize, rich } from "./fold-desktop.mjs";
import { assertWorkBudget, readWork, realCompositor, stableHost, watchWork } from "./frame-cadence.mjs";
import * as glass from "./glass-proof.mjs";
import { closeElectron } from "./desktop-window.mjs";
import { studyHistory } from "./shell-views.mjs";

// The Glass side of the cross-cutting rules (docs/fold-eval.md "Cross-cutting rules", quality bar in
// glass-fold-magic.md): never writes the note, never loses, reversible, pinned, feels physical, offline first.
// One section per rule, an English and a Spanish note, the built app, no network, no model.
const suite = "glass-rules", g = glass.gates(suite), strict = stableHost();
// Pinned: docs/glass-storage.md says "x and y are offsets from that paragraph, so the magnet follows it through
// edits and reflow" and ink is "percent of the anchored element box": the offset is a constant, so the allowed
// drift is 0 plus one CSS px for device-pixel snapping of the two boxes compared (dpr 1 to 4, half a pixel each).
const TOLERANCE = 1;
// Feels physical (glass-fold-magic.md "Magic quality bar"): 60 fps is one 16.7 ms frame, commit ≤ 50 ms.
// CI asserts ceilings well above those targets (100 ms, 250 ms) so a loaded runner never fails them; every measure is logged.
// A loaded dev host asserts a looser bound (500 ms).
const FRAME = 100, COMMIT = strict ? 250 : 500, LONGEST = strict ? 250 : 500;

const { corpus, source, readingLines } = glass;
// The edit another editor makes while the note is open: the last section moves first (e, f, then a, d move with
// their sections), c splits into two paragraphs, b is deleted.
const edited = n => `# ${n.title}\n\n## ${n.heads[2]}\n\n${n.e}\n\n${n.f}\n\n## ${n.heads[0]}\n\n${n.a}\n\n## ${n.heads[1]}\n\n${n.c1}\n\n${n.c2}\n\n${n.d}\n`;

const p95 = values => { const sorted = [...values].sort((a, b) => a - b); return sorted[Math.max(0, Math.ceil(sorted.length * 0.95) - 1)] ?? NaN; };
// A list that must be empty, printed in full when it is not.
const none = (list, message) => assert.ok(Array.isArray(list) && list.length === 0, `${message}: ${JSON.stringify(list)}`);
const changed = (before, now, { stamps = true } = {}) => [...new Set([...Object.keys(before), ...Object.keys(now)])]
  .filter(name => stamps ? before[name] !== now[name] : before[name]?.split(" ")[0] !== now[name]?.split(" ")[0]);

// Where each object sits against the text it is anchored to, in CSS px, read from the laid-out page.
const measure = (page, specs) => page.evaluate(async specs => {
  const frame = () => new Promise(resolve => { requestAnimationFrame(() => resolve()); setTimeout(resolve, 120); });
  const blocks = () => [...document.querySelectorAll(".document-editor:not([hidden]) .rich-document > [data-cid]")];
  const blockOf = text => blocks().find(node => node.textContent.startsWith(text)) ?? blocks().find(node => node.textContent.includes(text));
  const rect = node => { const box = node.getBoundingClientRect(); return { left: box.left, top: box.top, bottom: box.bottom, width: box.width, height: box.height }; };
  const wordsOf = (root, text) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT), nodes = [];
    let all = "";
    for (let node = walker.nextNode(); node; node = walker.nextNode()) { nodes.push([node, all.length]); all += node.nodeValue; }
    const at = all.indexOf(text), spot = offset => { const [node, start] = nodes.findLast(([, start]) => start <= offset); return [node, offset - start]; };
    const range = document.createRange(), end = spot(at + text.length - 1);
    range.setStart(...spot(at)); range.setEnd(end[0], end[1] + 1);
    return rect(range);
  };
  const anchorOf = spec => spec.mode === "image" ? document.querySelector(".glass-image [data-glass-image-body]") : blockOf(spec.text);
  const read = spec => {
    const anchor = anchorOf(spec);
    if (!anchor) return { missing: "its text" };
    let object;
    if (spec.mode === "text") {
      const range = [...(CSS.highlights.get(`study-${spec.colour}`) ?? [])].find(range => range.toString() === spec.text);
      object = range && rect(range);
    } else {
      const node = document.querySelector(spec.selector);
      object = node && node.getClientRects().length ? rect(node) : null;
    }
    if (!object) return { missing: "the object" };
    const a = rect(anchor);
    if (spec.mode === "px") return { v: [object.left - a.left, object.top - a.top], scale: [1, 1] };
    if (spec.mode === "pct" || spec.mode === "image") return { v: [(object.left - a.left) / a.width, (object.top - a.top) / a.height], scale: [a.width, a.height] };
    if (spec.mode === "y") return { v: [object.top - a.top], scale: [1] };
    if (spec.mode === "arrow") {
      // "Both ends stay anchored" (docs/glass-storage.md): the line runs from one paragraph's box to the other's.
      const to = blockOf(spec.to);
      if (!to) return { missing: "its text" };
      const b = rect(to), upper = a.top <= b.top ? a : b, lower = upper === a ? b : a, outside = (value, box) => Math.max(0, box.top - value, value - box.bottom);
      return { v: [(object.left - a.left) / a.width, object.top - a.bottom, object.bottom - b.top], scale: [a.width, 1, 1], off: Math.max(outside(object.top, upper), outside(object.bottom, lower)) };
    }
    const words = wordsOf(anchor, spec.text);
    // A highlight is its words: any offset from them is drift. A landmark badge "sits below its paragraph
    // without covering its text" (docs/glass-anchors.md): covering the words or leaving its block is drift.
    if (spec.mode === "text") return { v: [object.left - words.left, object.top - words.top, object.width - words.width], scale: [1, 1, 1],
      off: Math.max(Math.abs(object.left - words.left), Math.abs(object.top - words.top), Math.abs(object.width - words.width)) };
    return { v: [object.left - a.left, object.top - words.bottom], scale: [1, 1], off: Math.max(0, words.bottom - object.top, object.bottom - a.bottom) };
  };
  const out = [];
  for (const spec of specs) {
    anchorOf(spec)?.scrollIntoView({ block: "center" });
    let last = "", now;
    for (let turn = 0; turn < 12; turn++) { await frame(); now = read(spec); const text = JSON.stringify(now); if (text === last) break; last = text; }
    out.push(now);
  }
  return out;
}, specs);
const drift = (base, now) => base.missing || now.missing ? Infinity : Math.max(...now.v.map((value, index) => Math.abs(value - base.v[index]) * now.scale[index]));
const away = (base, now) => base.missing || now.missing ? Infinity : Math.max(drift(base, now), now.off ?? 0, base.off ?? 0);
// Placement may trail a resize, a zoom or a reload by some frames: objects still off are measured again for up
// to 3 s, and the last reading is the one judged.
async function settled(page, specs, base, judge = away) {
  const values = await measure(page, specs);
  for (const until = Date.now() + 3_000; Date.now() < until;) {
    const late = specs.flatMap((_, index) => judge(base[index], values[index]) > TOLERANCE ? [index] : []);
    if (!late.length) break;
    const again = await measure(page, late.map(index => specs[index]));
    late.forEach((index, at) => { values[index] = again[at]; });
  }
  return values;
}

// Pinned, flagged "check me" on the page, in a re-anchor tray, or nowhere.
const classify = (page, specs) => page.evaluate(specs => specs.map(spec => {
  if (spec.mode === "text") return [...(CSS.highlights.get(`study-${spec.colour}`) ?? [])].some(range => range.toString() === spec.text) ? "pinned" : "none";
  if ([`[data-glass-check="${spec.id}"]`, `[data-glass-orphan="${spec.id}"]`, `[data-glass-tray-item="${spec.id}"]`].some(selector => document.querySelector(selector))) return "tray";
  const node = document.querySelector(spec.selector);
  if (!node || !node.getClientRects().length || getComputedStyle(node).visibility === "hidden") return "none";
  return node.dataset.glassConfidence === "check" ? "check" : "pinned";
}), specs);

// The block an object sits beside, read off the page instead of assumed: the block whose top is nearest its top.
const besideBlock = (page, selector) => page.evaluate(selector => {
  const top = document.querySelector(selector).getBoundingClientRect().top;
  return [...document.querySelectorAll(".document-editor:not([hidden]) .rich-document > [data-cid]")].filter(node => node.textContent.trim())
    .sort((a, b) => Math.abs(a.getBoundingClientRect().top - top) - Math.abs(b.getBoundingClientRect().top - top))[0].textContent.trim();
}, selector);
async function zoom(run, factor, width) {
  await run.app.evaluate(({ BrowserWindow }, factor) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(factor), factor);
  await expect.poll(() => run.page.evaluate(() => innerWidth)).toBe(width);
}

// page.evaluate and app.evaluate have no timeout: a renderer that stops answering would hold the suite until the CI
// job is cancelled. A step that overruns fails at once with its name and what the window and the renderer report.
const answer = (promise, ms = 2_000) => Promise.race([promise.catch(error => `error: ${error.message.split("\n")[0]}`),
  new Promise(resolve => setTimeout(resolve, ms, `no answer in ${ms} ms`).unref())]);
async function within(run, name, work, ms = 30_000) {
  let timer;
  const overrun = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`step "${name}" did not finish in ${ms / 1000} s`)), ms); });
  try { return await Promise.race([work(), overrun]); }
  catch (error) {
    if (!error.message.startsWith(`step "${name}"`)) throw error;
    const window = await answer(run.app.evaluate(({ BrowserWindow }) => {
      const shown = BrowserWindow.getAllWindows()[0];
      return shown ? { crashed: shown.webContents.isCrashed(), size: shown.getContentSize(), zoom: shown.webContents.getZoomFactor(), visible: shown.isVisible() } : "no window";
    }));
    const renderer = await answer(run.page.evaluate(() => new Promise(resolve => {
      const at = performance.now();
      requestAnimationFrame(() => resolve({ width: innerWidth, frame: Math.round(performance.now() - at) }));
      setTimeout(() => resolve({ width: innerWidth, frame: "none in 1 s" }), 1_000);
    })));
    error.message += `; window ${JSON.stringify(window)}; renderer ${JSON.stringify(renderer)}`;
    // Nothing held by the stuck call may keep the suite alive past the failure.
    run.app.process().kill("SIGKILL");
    throw error;
  } finally { clearTimeout(timer); }
}
// Closing waits on the renderer too; a failure already on record keeps its own message.
async function closeSession(run, name, failure) {
  try { await within(run, `${name}: close the app`, () => closeElectron(run.app), 30_000); }
  catch (error) { if (!failure) throw error; failure.message += `; then ${error.message}`; }
}

// Offline first: nothing reached the sink, the page asked for nothing remote, the main process dialled nothing.
async function offline(run, sink, subject) {
  const sockets = await run.sockets();
  await g.check("offline", subject, async () => {
    g.value("offline", subject, "proxied-requests", sink.attempts.length);
    g.value("offline", subject, "page-requests", run.requests.length);
    g.value("offline", subject, "main-sockets", sockets?.length ?? "unknown");
    none(sink.lines(), "no http, https or ws request left the app");
    none(run.requests, "the page attempted no remote request");
    none(sockets, "the main process opened no network socket");
  });
}

// What the window showed at a measured state, or when a session could not go on.
const shots = process.env.OMARKIE_EVIDENCE ?? "test-results/glass-rules";
const shot = (run, name) => mkdir(shots, { recursive: true })
  .then(() => run.page.screenshot({ path: path.join(shots, `${name}.png`) })).catch(() => {});

async function language(lang, sink) {
  const n = corpus[lang], notes = { [n.note]: source(n), [n.other]: n.reference };
  const { home, folder } = await glass.makeHome(lang, notes), file = path.join(folder, n.note);
  const objects = [], undone = {};
  const add = (kind, mode, id, selector, extra) => { objects.push({ kind, mode, id, selector, ...extra }); return id; };
  let baseline = await glass.vaultState(folder), actions = 0, end;
  const writes = [];
  // Never writes the note: bytes and timestamps of every file outside .omarkie, read once the journal has the change.
  const stamp = async action => {
    const differs = changed(baseline, await glass.vaultState(folder));
    actions += 1;
    g.value("never-writes", `${lang}-${action}`, "files-changed", differs.length);
    if (differs.length) writes.push(`${action}: ${differs.join(", ")}`);
  };

  // ---- First session: every action, undone and redone, then geometry and timing ----
  let run = await glass.launchApp({ language: lang, home, folder, sink }), failure;
  try {
    const { page, t } = run;
    // Offline first: the block is proven live before anything is measured under it.
    await g.check("offline", `${lang}-block-is-live`, () => glass.sinkControl(run, sink));
    await glass.glassOn(page, t);
    await stamp("glass-on");

    // Trash and restore are the documented undo of every magnet (docs/glass-storage.md: "`op: delete` is a
    // tombstone with `op: restore` as its undo"): the object leaves the page, then returns where it was.
    // Measured on the page, not the window: an open palette gives the page more room to scroll.
    const onPage = async node => {
      const [box, sheet] = [await node.boundingBox(), await page.locator(".document-editor:not([hidden]) .rich-document").boundingBox()];
      return { x: box.x - sheet.x, y: box.y - sheet.y };
    };
    const trashCycle = async (kind, id, node, remove) => {
      await node.scrollIntoViewIfNeeded();
      const before = await onPage(node);
      await remove();
      // Reversible: an undone action is gone from the page and its way back is offered.
      await g.check("reversible", `${lang}-${kind}-undo`, async () => {
        await expect(node, "the undone object leaves the page").toHaveCount(0, { timeout: 3_000 });
        await glass.openTrash(page);
        await expect(page.locator(`.glass-trash [data-glass-restore="${id}"]`), "the trash offers the way back").toHaveCount(1);
      });
      // Reversible: redo brings back the same object at the same place.
      await g.check("reversible", `${lang}-${kind}-redo`, async () => {
        await glass.restore(page, id);
        await expect(node).toHaveCount(1);
        await node.scrollIntoViewIfNeeded();
        const after = await onPage(node), moved = Math.max(Math.abs(after.x - before.x), Math.abs(after.y - before.y));
        g.value("reversible", `${lang}-${kind}-redo`, "drift", moved.toFixed(2), "px");
        assert.ok(moved <= TOLERANCE, `redo puts the object back where it was (${moved.toFixed(2)} px away)`);
      });
      await page.keyboard.press("Escape");
      await glass.glassSaved(page);
      await stamp(`${kind}-undo-redo`);
    };
    const redoBy = async (scope, back) => {
      const returned = () => expect.poll(back, { timeout: 1_500 }).toBe(true).then(() => true, () => false);
      for (const name of new Set([t("重做"), t("Redo")])) {
        const button = scope.getByRole("button", { name, exact: true });
        if (await button.count() && await button.first().isEnabled()) { await button.first().click(); if (await returned()) return true; }
      }
      await glass.blur(page);
      for (const keys of ["Control+Shift+Z", "Control+Y"]) { await page.keyboard.press(keys); if (await returned()) return true; }
      return false;
    };

    // Highlights, one per colour (the mark kinds of Learning mode).
    for (const [colour, text] of [["blue", n.a], ["yellow", n.b], ["pink", n.d], ["green", n.f]]) {
      await glass.highlight(page, t, text, colour);
      add(`highlight-${colour}`, "text", `highlight-${colour}`, null, { colour, text });
      await stamp(`highlight-${colour}`);
    }
    {
      const there = async () => (await glass.highlightTexts(page, "green")).includes(n.f);
      // Reversible: Undo takes the newest highlight off its words.
      await g.check("reversible", `${lang}-highlight-undo`, async () => {
        await studyHistory(page, t("撤销"));
        await expect.poll(there, "the highlight leaves its words").toBe(false);
      });
      await stamp("highlight-undo");
      // Reversible: redo paints it again (a redo button, Ctrl+Shift+Z or Ctrl+Y).
      await g.check("reversible", `${lang}-highlight-redo`, async () => {
        await studyHistory(page, t("重做"));
        await expect.poll(there, "an undone highlight comes back by redo").toBe(true);
      });
      for (const object of objects.filter(object => object.mode === "text")) {
        if (!(await glass.highlightTexts(page, object.colour)).includes(object.text)) await glass.highlight(page, t, object.text, object.colour);
      }
      await stamp("highlight-redo");
    }

    // Stickers: one of each family on the sheet (shape, flag, number).
    // The second one is set left of the first so the click lands on the page, not on the sticker above it.
    for (const [sticker, text, x] of [["star", n.a], ["check", n.b, 440], ["warning", n.e]]) {
      const id = add(`sticker-${sticker}`, "px", await glass.placeSticker(page, text, sticker, { x }), null, { text });
      objects.at(-1).selector = `.glass-sticker[data-magnet="${id}"]`;
      await page.keyboard.press("Escape");
      await stamp(`sticker-${sticker}`);
      const node = page.locator(objects.at(-1).selector);
      await trashCycle(`sticker-${sticker}`, id, node, async () => { await node.focus(); await page.keyboard.press("Delete"); });
    }

    // Ink: a pen stroke and a highlighter stroke, each undone and redone from the pencil case.
    for (const [tool, text] of [["pen", n.e], ["highlighter", n.f]]) {
      const id = await glass.inkStroke(page, text, tool);
      const stroke = page.locator(`.glass-ink path[data-ink="${id}"]`).first();
      const before = await stroke.boundingBox();
      await stamp(`ink-${tool}`);
      // Reversible: ink undo removes the stroke.
      await g.check("reversible", `${lang}-ink-${tool}-undo`, async () => {
        await page.locator("[data-glass-undo]").click();
        await expect(page.locator(`.glass-ink path[data-ink-tool="${tool}"]`), "the stroke leaves the page").toHaveCount(0);
      });
      await glass.glassSaved(page);
      await stamp(`ink-${tool}-undo`);
      // Reversible: ink redo draws the same stroke on the same words.
      await g.check("reversible", `${lang}-ink-${tool}-redo`, async () => {
        await page.locator("[data-glass-redo]").click();
        const again = page.locator(`.glass-ink path[data-ink-tool="${tool}"]`).first();
        await expect(again).toHaveCount(1);
        const after = await again.boundingBox();
        const moved = Math.max(Math.abs(after.x - before.x), Math.abs(after.y - before.y), Math.abs(after.width - before.width), Math.abs(after.height - before.height));
        g.value("reversible", `${lang}-ink-${tool}-redo`, "drift", moved.toFixed(2), "px");
        assert.ok(moved <= TOLERANCE, `redo draws the stroke where it was (${moved.toFixed(2)} px away)`);
      });
      await glass.glassSaved(page);
      const now = await page.locator(`.glass-ink path[data-ink-tool="${tool}"]`).first().getAttribute("data-ink");
      add(`ink-${tool}`, "pct", now, `.glass-ink path[data-ink="${now}"]`, { text });
      await stamp(`ink-${tool}-redo`);
    }

    // Arrow between two paragraphs.
    {
      const id = add("arrow", "arrow", await glass.arrow(page, n.d, n.e), null, { text: n.d, to: n.e });
      objects.at(-1).selector = `[data-arrow-path="${id}"]`;
      await stamp("arrow");
      const line = page.locator(`[data-arrow-path="${id}"]`);
      await trashCycle("arrow", id, line, async () => {
        await line.focus();
        await page.keyboard.press("Enter");
        await page.locator(`[data-arrow-tools="${id}"] [data-arrow-delete]`).click();
      });
    }

    // Comment bubble on a paragraph.
    {
      const id = add("bubble", "y", await glass.bubble(page, t, n.d, n.question), null, { text: n.d, words: n.question });
      objects.at(-1).selector = `.bubble-chip[data-bubble="${id}"]`;
      await stamp("bubble");
      const chip = page.locator(`.bubble-chip[data-bubble="${id}"]`);
      // Reversible: a comment can be taken back (Delete on the chip, or a delete control in its panel).
      await g.check("reversible", `${lang}-bubble-undo`, async () => {
        await page.keyboard.press("Escape");
        await chip.focus();
        await page.keyboard.press("Delete");
        await expect(chip, "Delete moves the focused comment to Glass trash").toHaveCount(0);
      });
      await g.check("reversible", `${lang}-bubble-redo`, async () => {
        await glass.restore(page, id);
        await glass.paragraph(page, n.d).scrollIntoViewIfNeeded();
        await expect(chip).toBeVisible();
        await chip.focus();
        await expect(chip).toBeFocused();
        await page.keyboard.press("Enter");
        const panel = page.locator(`[data-bubble-panel="${id}"]`);
        await expect(panel).toContainText(n.question);
        await panel.getByRole("button", { name: t("Close comment"), exact: true }).click();
      });
      await stamp("bubble-undo");
    }

    // Paper clip.
    {
      const id = add("clip", "px", await glass.clip(page, n.f, n.clip), null, { text: n.f, words: n.clip });
      objects.at(-1).selector = `.glass-clip[data-magnet="${id}"]`;
      await stamp("clip");
      const sheet = page.locator(`.glass-clip[data-magnet="${id}"]`);
      await sheet.locator("[data-clip-pill]").click();
      await expect(sheet.locator("[data-clip-delete]")).toBeVisible();
      await trashCycle("clip", id, sheet, () => sheet.locator("[data-clip-delete]").click());
      if (await sheet.locator("[data-clip-fold]").count()) await sheet.locator("[data-clip-fold]").click();
    }

    // Card: a section of another note, embedded and never copied.
    {
      const id = await glass.card(page, t, "static", n.card, n.link);
      const pill = page.locator(`.glass-card[data-card="${id}"]`);
      await expect(pill.locator("[data-card-content]")).toContainText(n.reference.trim().split("\n").at(-1));
      add("card", "y", id, `.glass-card[data-card="${id}"]`, { text: await besideBlock(page, `.glass-card[data-card="${id}"]`), words: n.card });
      await stamp("card");
      await trashCycle("card", id, pill, () => pill.locator("[data-card-delete]").click());
    }

    // Sticky note.
    {
      const id = add("sticky", "px", await glass.sticky(page, `${n.c1} ${n.c2}`, n.sticky), null, { text: n.c1, words: n.sticky });
      objects.at(-1).selector = `.glass-note[data-magnet="${id}"]`;
      await stamp("sticky");
      const note = page.locator(`.glass-note[data-magnet="${id}"]`);
      await trashCycle("sticky", id, note, async () => { await note.focus(); await page.keyboard.press("Delete"); });
      await expect(note.locator(".glass-note-text")).toHaveValue(n.sticky);
    }
    // Merge down is the one Glass action whose purpose is to write the note: the preview must not write, and
    // its undo must give the bytes back.
    {
      const before = await glass.sha(file);
      const id = await glass.sticky(page, n.d, n.merge, { x: 120 });
      const note = page.locator(`.glass-note[data-magnet="${id}"]`);
      await stamp("sticky-2");
      await note.locator(".glass-note-head").click();
      await page.locator(`[data-glass-merge="${id}"]`).click();
      const dialog = page.locator("[data-glass-merge-dialog]");
      await expect(dialog).toBeVisible();
      await stamp("merge-preview");
      await dialog.locator(".glass-merge-accept").click();
      await expect.poll(() => readFile(file, "utf8"), "accepting the merge writes the words into the page").toContain(n.merge);
      const merged = await glass.sha(file);
      // Reversible: undoing a merge gives back the exact bytes and the sticky note.
      await g.check("reversible", `${lang}-merge-undo`, async () => {
        await page.locator("[data-glass-undo]").click();
        await expect.poll(() => glass.sha(file), "the page is byte-identical after the merge is undone").toBe(before);
        await expect(page.locator(".glass-note-text").filter({ hasText: n.merge }).or(page.locator(`.glass-note[data-magnet="${id}"]`)).first()).toBeVisible();
      });
      // Reversible: redo merges it again.
      await g.check("reversible", `${lang}-merge-redo`, async () => {
        await page.locator("[data-glass-redo]").click();
        await expect.poll(() => glass.sha(file), "shared Redo merges the same bytes again").toBe(merged);
        await page.locator("[data-glass-undo]").click();
        await expect.poll(() => glass.sha(file), "shared Undo restores the original bytes again").toBe(before);
      });
      const restored = page.locator(`.glass-note[data-magnet="${id}"]`);
      await expect(restored.locator(".glass-note-text"), "the merged sticky note is back on the glass").toHaveValue(n.merge);
      add("sticky-2", "px", id, `.glass-note[data-magnet="${id}"]`, { text: n.d, words: n.merge });
      await page.keyboard.press("Escape");
      await glass.glassSaved(page);
      // Never writes the note: after the round trip only the timestamp of the merged note may differ.
      const after = await glass.vaultState(folder), differs = changed(baseline, after, { stamps: false });
      g.value("never-writes", `${lang}-merge-undone`, "files-changed", differs.length);
      if (differs.length) writes.push(`merge-undone: ${differs.join(", ")}`);
      baseline = after;
    }


    // Layers: hide and show (the rail has no "add layer" or "merge layers"; the five layers are automatic).
    {
      const sticker = page.locator(objects.find(object => object.kind === "sticker-star").selector);
      // Reversible: hiding a layer hides its objects, showing it brings them back.
      await g.check("reversible", `${lang}-layer-hide`, async () => {
        await glass.layerEye(page, t, "Notes & stickers", true).click();
        await expect(sticker, "a hidden layer shows none of its objects").toBeHidden();
      });
      await stamp("layer-hide");
      await g.check("reversible", `${lang}-layer-show`, async () => {
        await glass.layerEye(page, t, "Notes & stickers", false).click();
        await expect(sticker, "showing the layer brings its objects back").toBeVisible();
      });
      await glass.glassSaved(page);
      await stamp("layer-show");
    }

    // Feels physical: turning Glass off and on leaves every reading line where it was. Measured with every
    // overlay object on the page and before the picture, whose "left" wrap is a documented text float.
    await g.check("feels-physical", `${lang}-toggle-layout`, async () => {
      await glass.calm(page);
      const on = await readingLines(page);
      await glass.blur(page);
      await page.keyboard.press("g");
      await expect(page.locator(".glass-layer[data-glass='on']")).toHaveCount(0);
      await glass.calm(page);
      const off = await readingLines(page);
      await page.keyboard.press("g");
      await expect(glass.glassLayer(page)).toBeVisible();
      await expect(page.locator(objects.find(object => object.kind === "sticky").selector)).toHaveCount(1);
      await glass.calm(page);
      const back = await readingLines(page);
      const delta = (a, b) => a.length === b.length ? Math.max(...a.map((value, index) => Math.abs(value - b[index]))) : Infinity;
      g.value("feels-physical", `${lang}-toggle-off`, "reading-line-delta", delta(on, off).toFixed(3), "px");
      g.value("feels-physical", `${lang}-toggle-on`, "reading-line-delta", delta(off, back).toFixed(3), "px");
      // "No layout jump": the spec value is 0; 1/64 px is one layout unit of float noise.
      assert.ok(delta(on, off) <= 1 / 64 && delta(off, back) <= 1 / 64, `Glass off/on moves the text by ${delta(on, off)} / ${delta(off, back)} px`);
    });
    await glass.glassSaved(page);
    await stamp("glass-toggle");

    // Picture and a label pinned on it.
    {
      const id = await glass.picture(page, home);
      add("picture", "px", id, `.glass-image[data-magnet="${id}"]`, { text: await besideBlock(page, `.glass-image[data-magnet="${id}"]`), words: "apex.png" });
      await stamp("picture");
      const pin = add("label", "image", await glass.label(page, n.label), null, { words: n.label });
      objects.at(-1).selector = `[data-label-pin="${pin}"]`;
      await stamp("label");
      const name = page.locator(`[data-label="${pin}"]`);
      await trashCycle("label", pin, page.locator(`[data-label-pin="${pin}"]`), async () => {
        await page.locator(`[data-label-text="${pin}"]`).hover();
        await page.locator(`[data-label-delete="${pin}"]`).click();
      });
      const frame = page.locator(`.glass-image[data-magnet="${id}"]`);
      await trashCycle("picture", id, frame, async () => { await frame.focus(); await page.keyboard.press("Delete"); });
      // Reversible: the label pinned on a picture comes back with it.
      await g.check("reversible", `${lang}-picture-keeps-label`, () => expect(name).toHaveCount(1));
    }

    // Landmark magnets, laid by the app's own test seeds on a deleted-to-be and a moved-to-be paragraph.
    {
      await page.evaluate(seeds => { localStorage.setItem("omarkie-glass-test", "1"); localStorage.setItem("omarkie-glass-magnets", JSON.stringify(seeds)); }, [n.b, n.e]);
      await page.reload();
      await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
      await expect(rich(page)).toHaveAttribute("contenteditable", "false");
      await expect(glass.glassLayer(page)).toBeVisible();
      await expect(page.locator(".glass-magnet")).toHaveCount(2);
      await page.waitForFunction(() => performance.getEntriesByName("omarkie:glass-ready").length > 0);
      // Reversible: what was undone and redone is still there once the page is read back from the journal.
      let states = [];
      await expect.poll(async () => (states = await classify(page, objects)).filter(state => state === "none").length, { timeout: 5_000 }).toBe(0).catch(() => {});
      const dropped = objects.filter((_, index) => states[index] === "none");
      await g.check("reversible", `${lang}-redo-survives-reload`, async () => {
        g.value("reversible", `${lang}-redo-survives-reload`, "objects-gone", dropped.length, "objects");
        none(dropped.map(object => object.kind), "every redone object is still on the page after a reload");
      });
      // What is gone cannot be pinned or re-anchored: the later gates measure the objects that are left.
      for (const object of dropped) objects.splice(objects.indexOf(object), 1);
      const ids = await page.locator(".glass-magnet").evaluateAll(nodes => nodes.map(node => [node.textContent.trim(), node.dataset.glassObject]));
      for (const [index, text] of [n.b, n.e].entries()) {
        const id = ids.find(([words]) => words === text)?.[1];
        assert.ok(id, "the landmark magnet is on its paragraph");
        add(`landmark-${index + 1}`, "badge", id, `.glass-magnet[data-glass-object="${id}"]`, { text });
      }
      await glass.glassSaved(page);
      await stamp("landmarks");
    }

    // ---- Pinned: 1440 -> 720 -> 1440, then 200% zoom ----
    {
      for (const object of objects) if (object.mode !== "text") await expect(page.locator(object.selector).first()).toBeAttached();
      const step = (name, work, ms = 60_000) => within(run, `${lang} pinned: ${name}`, work, ms);
      const base = await step("measure at 1440", () => measure(page, objects)), states = {};
      await step("resize to 720", () => resize(run.app, page, 720), 20_000);
      states["720"] = await step("settle at 720", () => settled(page, objects, base));
      await shot(run, `${lang}-pinned-720`);
      await step("resize to 1440", () => resize(run.app, page, 1440), 20_000);
      states["1440-again"] = await step("settle at 1440 again", () => settled(page, objects, base));
      await shot(run, `${lang}-pinned-1440-again`);
      await step("zoom to 200%", () => zoom(run, 2, 720), 20_000);
      states["zoom-200"] = await step("settle at 200% zoom", () => settled(page, objects, base));
      await shot(run, `${lang}-pinned-zoom-200`);
      await step("zoom back to 100%", () => zoom(run, 1, 1440), 20_000);
      for (const [index, object] of objects.entries()) {
        // Pinned: the object keeps its offset from the text it is anchored to at every width and zoom.
        await g.check("pinned", `${lang}-${object.kind}`, async () => {
          assert.ok(!base[index].missing, `at 1440 px ${base[index].missing} is not on the page`);
          const problems = [];
          for (const [state, values] of Object.entries(states)) {
            const off = away(base[index], values[index]);
            g.value("pinned", `${lang}-${object.kind}-${state}`, "drift", Number.isFinite(off) ? off.toFixed(2) : "lost", Number.isFinite(off) ? "px" : "");
            if (!(off <= TOLERANCE)) problems.push(`${state}: ${values[index].missing ? `${values[index].missing} is gone` : `${off.toFixed(2)} px`}`);
          }
          none(problems, `stays within ${TOLERANCE} px of its text`);
        });
      }
      await stamp("resize-zoom");
    }

    // ---- Feels physical: ink input to paint, ink commit, sticky drag commit ----
    await g.check("feels-physical", `${lang}-ink`, async () => {
      const box = await glass.blockBox(page, n.a);
      await glass.blur(page);
      await page.keyboard.press("p");
      await expect(page.locator("[data-ink-live]")).toBeAttached();
      const before = await page.locator(".glass-ink path[data-ink]").evaluateAll(nodes => nodes.map(node => node.dataset.ink));
      await page.evaluate(() => {
        const log = window.__inkTiming = { handler: [], mutate: [], dispatch: [], paint: [], up: null, commit: null };
        let waiting = [], at = 0;
        // Chromium holds pointer moves for the next frame before it dispatches them: the event's timeStamp is that wait
        // plus the page's work, and only the work after dispatch is the page's to keep within a frame.
        window.addEventListener("pointermove", event => { at = performance.now(); waiting.push({ stamp: event.timeStamp, at }); }, true);
        window.addEventListener("pointermove", () => log.handler.push(performance.now() - at));
        window.addEventListener("pointerup", event => { log.up = event.timeStamp; }, true);
        new MutationObserver(() => {
          const now = performance.now(), batch = waiting;
          waiting = [];
          for (const move of batch) { log.mutate.push(now - move.stamp); log.dispatch.push(now - move.at); }
          requestAnimationFrame(() => { const shown = performance.now(); for (const move of batch) log.paint.push(shown - move.stamp); });
        }).observe(document.querySelector("[data-ink-live]"), { attributes: true, attributeFilter: ["d"] });
        new MutationObserver(() => { if (log.up !== null && log.commit === null) log.commit = performance.now() - log.up; })
          .observe(document.querySelector(".glass-ink"), { attributes: true, attributeFilter: ["data-glass-ink"] });
      });
      // A square wave across the line: real pointer input, and no smart-ink gesture.
      const point = step => [box.x + 300 + step * 5, box.y + (step % 8 < 4 ? 3 : box.height - 3)];
      await page.mouse.move(...point(0));
      await page.mouse.down();
      for (let step = 1; step <= 8; step++) await page.mouse.move(...point(step));
      await watchWork(page);
      for (let step = 9; step <= 48; step++) await page.mouse.move(...point(step));
      const work = await readWork(page);
      await page.mouse.up();
      await page.waitForFunction(() => window.__inkTiming.commit !== null, null, { timeout: 30_000 });
      const timing = await page.evaluate(() => window.__inkTiming);
      await page.keyboard.press("Escape");
      await glass.glassSaved(page);
      undone.ink = (await page.locator(".glass-ink path[data-ink]").evaluateAll(nodes => nodes.map(node => node.dataset.ink))).find(id => !before.includes(id));
      g.value("feels-physical", `${lang}-ink`, "pointer-moves", timing.mutate.length);
      g.value("feels-physical", `${lang}-ink`, "handler-p95", p95(timing.handler).toFixed(1), "ms");
      g.value("feels-physical", `${lang}-ink`, "input-to-stroke-p95", p95(timing.mutate).toFixed(1), "ms");
      g.value("feels-physical", `${lang}-ink`, "dispatch-to-stroke-p95", p95(timing.dispatch).toFixed(1), "ms");
      g.value("feels-physical", `${lang}-ink`, "input-to-frame-p95", p95(timing.paint).toFixed(1), "ms");
      g.value("feels-physical", `${lang}-ink`, "commit", timing.commit.toFixed(1), "ms");
      assert.ok(timing.mutate.length >= 30, `the live stroke follows the pointer (${timing.mutate.length} of 48 moves reached it)`);
      assertWorkBudget({ work: timing.handler, longTasks: work.longTasks, gesture: `${suite}: feels-physical ${lang}-ink drawing`, longest: LONGEST });
      assert.ok(p95(timing.dispatch) <= FRAME, `the stroke follows the pointer within ${FRAME} ms of its dispatch (p95 ${p95(timing.dispatch).toFixed(1)} ms)`);
      // Display cadence is only meaningful on a real compositor (tests/frame-cadence.mjs).
      if (realCompositor()) assert.ok(p95(timing.paint) <= 2 * 16.7, `the stroke reaches a frame within two refreshes (p95 ${p95(timing.paint).toFixed(1)} ms)`);
      assert.ok(timing.commit <= COMMIT, `lifting the pen commits the stroke within ${COMMIT} ms (${timing.commit.toFixed(1)} ms)`);
    });
    // The timing stroke is undone and left undone: the second session checks an undo survives a reopen.
    if (undone.ink) {
      await page.locator("[data-glass-undo]").click();
      await expect(page.locator(`.glass-ink path[data-ink="${undone.ink}"]`)).toHaveCount(0);
      await glass.glassSaved(page);
      await stamp("ink-left-undone");
    }

    await g.check("feels-physical", `${lang}-drag`, async () => {
      const sticky = objects.find(object => object.kind === "sticky"), note = page.locator(sticky.selector);
      await note.scrollIntoViewIfNeeded();
      const from = await note.boundingBox(), head = await note.locator(".glass-note-head").boundingBox();
      const grab = [head.x + head.width / 2, head.y + head.height / 2], travel = [80, 32], steps = 16;
      await page.evaluate(selector => {
        const node = document.querySelector(selector), start = `${node.style.left}/${node.style.top}`, log = window.__dragTiming = { up: null, commit: null };
        window.addEventListener("pointerup", event => { log.up = event.timeStamp; }, true);
        new MutationObserver(() => { if (log.up !== null && log.commit === null && `${node.style.left}/${node.style.top}` !== start) log.commit = performance.now() - log.up; })
          .observe(node, { attributes: true, attributeFilter: ["style"] });
      }, sticky.selector);
      await watchWork(page);
      await page.mouse.move(...grab);
      await page.mouse.down();
      const frames = [];
      for (let step = 1; step <= steps; step++) {
        await page.mouse.move(grab[0] + travel[0] * step / steps, grab[1] + travel[1] * step / steps);
        frames.push(Number(await glass.glassLayer(page).getAttribute("data-drag-ms")));
      }
      const work = await readWork(page);
      await page.mouse.up();
      await page.waitForFunction(() => window.__dragTiming.commit !== null, null, { timeout: 30_000 });
      const commit = await page.evaluate(() => window.__dragTiming.commit);
      await glass.calm(page);
      const to = await note.boundingBox(), miss = Math.max(Math.abs(to.x - from.x - travel[0]), Math.abs(to.y - from.y - travel[1]));
      g.value("feels-physical", `${lang}-drag`, "commit", commit.toFixed(1), "ms");
      g.value("feels-physical", `${lang}-drag`, "drop-offset", miss.toFixed(1), "px");
      assertWorkBudget({ work: frames.filter(Number.isFinite), longTasks: work.longTasks, gesture: `${suite}: feels-physical ${lang}-drag dragging`, longest: LONGEST });
      assert.ok(commit <= COMMIT, `dropping the sticky commits its place within ${COMMIT} ms (${commit.toFixed(1)} ms)`);
      // The note lands where the pointer left it; a snap cannot pull farther than one 16 px grid cell.
      assert.ok(miss <= 16, `the sticky lands where it was dropped (${miss.toFixed(1)} px off)`);
    });
    await glass.blur(page);
    await glass.glassSaved(page);
    await stamp("sticky-drag");

    // One sticker is trashed and left there, and a fresh stroke's layer is left hidden, for the reopen.
    {
      const id = await glass.placeSticker(page, n.f, "number-1", { x: 420 });
      await page.keyboard.press("Escape");
      const node = page.locator(`.glass-sticker[data-magnet="${id}"]`);
      await node.focus();
      await page.keyboard.press("Delete");
      await expect(node).toHaveCount(0);
      undone.sticker = id;
      const kept = await glass.inkStroke(page, `${n.c1} ${n.c2}`, "pen");
      add("ink-kept", "pct", kept, `.glass-ink path[data-ink="${kept}"]`, { text: n.c1 });
      await glass.glassSaved(page);
      end = await measure(page, objects);
      await glass.layerEye(page, t, "Ink", true).click();
      await expect(page.locator(objects.find(object => object.kind === "ink-kept").selector)).toBeHidden();
      await glass.glassSaved(page);
      await stamp("left-undone");
    }

    // Never writes the note: no action above changed a byte or a timestamp of any file outside .omarkie.
    await g.check("never-writes", `${lang}-live`, async () => {
      g.value("never-writes", `${lang}-live`, "actions-checked", actions);
      none(writes, "no Glass action writes a note");
    });
    await offline(run, sink, `${lang}-session-1`);
    none(run.errors, "the page raised no error");
  } catch (error) { failure = error; await shot(run, `${lang}-session-1-failure`); throw error; } finally { await closeSession(run, `${lang} session 1`, failure); }

  // Never writes the note: closing the app flushes nothing into the notes.
  await g.check("never-writes", `${lang}-closed`, async () => {
    const differs = changed(baseline, await glass.vaultState(folder));
    g.value("never-writes", `${lang}-closed`, "files-changed", differs.length);
    none(differs, "closing the app leaves every note as it was");
  });

  // ---- Second session: reopen, then the source text changes under the glass ----
  run = await glass.launchApp({ language: lang, home, folder, sink }); failure = undefined;
  try {
    const { page, t } = run;
    await glass.glassOn(page, t);
    await expect(page.locator(objects.find(object => object.kind === "sticky").selector)).toHaveCount(1, { timeout: 20_000 });
    await expect(page.locator(".glass-magnet")).toHaveCount(2);
    // Never writes the note: reopening the vault with all its glass leaves the notes as they were.
    await g.check("never-writes", `${lang}-reopened`, async () => {
      const differs = changed(baseline, await glass.vaultState(folder));
      g.value("never-writes", `${lang}-reopened`, "files-changed", differs.length);
      none(differs, "reopening leaves every note as it was");
    });
    // Reversible: what was undone stays undone after a reopen, and its way back is still offered.
    await g.check("reversible", `${lang}-reopen-undone`, async () => {
      assert.ok(undone.ink, "the timing stroke was drawn and undone");
      await expect(page.locator(`.glass-ink path[data-ink="${undone.ink}"]`), "an undone stroke stays undone").toHaveCount(0);
      await expect(page.locator(`.glass-sticker[data-magnet="${undone.sticker}"]`), "a trashed sticker stays trashed").toHaveCount(0);
      await glass.openTrash(page);
      await expect(page.locator(`.glass-trash [data-glass-restore="${undone.sticker}"]`), "the trash still offers it").toHaveCount(1);
      await page.keyboard.press("Escape");
    });
    // Reversible: a hidden layer is still hidden, and showing it still works.
    await g.check("reversible", `${lang}-reopen-layer`, async () => {
      const pen = page.locator(objects.find(object => object.kind === "ink-kept").selector);
      await expect(pen, "the ink layer is still hidden").toBeHidden();
      await glass.layerEye(page, t, "Ink", false).click();
      await expect(pen, "showing the layer brings the ink back").toBeVisible();
    });
    // Reversible: everything redone is still there after a reopen, where it was.
    const reopened = await settled(page, objects, end, (base, now) => base.missing || now.missing ? Infinity : drift(base, now));
    await g.check("reversible", `${lang}-reopen-redone`, async () => {
      const problems = [];
      for (const [index, object] of objects.entries()) {
        const off = reopened[index].missing ? Infinity : drift(end[index], reopened[index]);
        if (!(off <= TOLERANCE)) problems.push(`${object.kind}: ${reopened[index].missing ? `${reopened[index].missing} is gone` : `${off.toFixed(2)} px`}`);
      }
      g.value("reversible", `${lang}-reopen-redone`, "objects-back", objects.length - problems.length);
      none(problems, `all ${objects.length} objects are back where they were`);
    });

    // Never loses: the note is rewritten by another program while it is open.
    await writeFile(file, edited(n), "utf8");
    await expect(rich(page).locator("> [data-cid]").filter({ hasText: n.c2 }).first()).not.toContainText(n.c1, { timeout: 20_000 });
    await expect.poll(() => rich(page).locator("> [data-cid]").evaluateAll((nodes, text) => nodes.some(node => node.textContent.startsWith(text)), n.b)).toBe(false);
    const inFold = new Set();
    let where = [], after = [];
    const locate = async () => { where = (await classify(page, objects)).map((state, index) => state === "none" && inFold.has(index) ? "tray" : state); };
    const count = (...states) => where.filter(value => states.includes(value)).length;
    await expect.poll(async () => { await locate(); return count("none"); }, { timeout: 8_000 }).toBe(0).catch(() => {});
    // A mark with no line left is listed in the Fold view's re-anchor tray.
    if (count("none")) {
      await openFold(page, t);
      const [head, tail] = t("Re-anchor tray · {{n}}", { n: "\u0000" }).split("\u0000").map(part => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
      const chip = page.getByRole("button", { name: new RegExp(`^${head}\\d+${tail}$`) });
      let listed = [];
      if (await chip.count()) {
        await chip.click();
        const tray = page.getByRole("dialog", { name: t("Re-anchor tray"), exact: true });
        await expect(tray).toBeVisible();
        listed = await tray.locator(".fold-pop-text").allTextContents();
        await chip.click();
        await expect(tray).toHaveCount(0);
      }
      for (const [index, object] of objects.entries()) {
        if (where[index] !== "none") continue;
        const at = listed.findIndex(text => text.trim() === (object.words ?? object.text));
        if (at >= 0) { listed.splice(at, 1); inFold.add(index); }
      }
      await closeFold(page);
      await expect(page.locator(".fold-view")).toHaveCount(0);
      await expect(glass.glassLayer(page)).toBeVisible();
    }
    // An object whose paragraph only moved must still be on its own words (docs/glass-anchors.md: a quote
    // survives "paragraph moved", a heading path "section reorder"). One whose paragraph is gone must say so:
    // a tray or a "check me" badge, never a silent place on other text ("a vanished paragraph opens the tray").
    const intact = objects.filter(object => [n.a, n.d, n.e, n.f, ...n.heads].includes(object.text) && (!object.to || object.to === n.e));
    const gone = objects.filter(object => object.text === n.b);
    const stray = () => intact.flatMap(object => {
      const index = objects.indexOf(object), off = after[index].missing ? Infinity : Math.max(object.mode === "arrow" ? 0 : drift(reopened[index], after[index]), after[index].off ?? 0);
      return where[index] === "pinned" && off <= TOLERANCE ? [] : [`${object.kind}: ${where[index] !== "pinned" ? `sent to ${where[index]}` : after[index].missing ? `${after[index].missing} is gone` : `${off.toFixed(2)} px off its words (before ${JSON.stringify(reopened[index])}; after ${JSON.stringify(after[index])})`}`];
    });
    const silent = () => gone.filter(object => where[objects.indexOf(object)] === "pinned").map(object => `${object.kind}: shown as placed`);
    await expect.poll(async () => { await locate(); after = await measure(page, objects); return stray().length + silent().length; }, { timeout: 10_000, intervals: [500, 2_000, 4_000] }).toBe(0).catch(() => {});
    // Never loses: every object made in the first session is pinned or waits in a re-anchor tray.
    await g.check("never-loses", `${lang}-edited`, async () => {
      g.value("never-loses", `${lang}-edited`, "created", objects.length, "objects");
      g.value("never-loses", `${lang}-edited`, "pinned", count("pinned", "check"), "objects");
      g.value("never-loses", `${lang}-edited`, "in-tray", count("tray"), "objects");
      g.value("never-loses", `${lang}-edited`, "lost", count("none"), "objects");
      none(objects.filter((_, index) => where[index] === "none").map(object => object.kind), "no object is lost");
      assert.equal(count("pinned", "check") + count("tray"), objects.length, "pinned + tray = created");
    });
    await g.check("never-loses", `${lang}-moved`, async () => {
      g.value("never-loses", `${lang}-moved`, "moved-objects", intact.length, "objects");
      g.value("never-loses", `${lang}-moved`, "on-their-words", intact.length - stray().length, "objects");
      none(stray(), "objects on moved paragraphs follow their words");
    });
    await g.check("never-loses", `${lang}-deleted`, async () => {
      g.value("never-loses", `${lang}-deleted`, "orphaned-objects", gone.length, "objects");
      g.value("never-loses", `${lang}-deleted`, "flagged", gone.length - silent().length, "objects");
      none(silent(), "objects on a deleted paragraph are flagged, not shown as placed");
    });
    // Never writes the note: the app leaves the other program's bytes alone.
    await glass.glassSaved(page).catch(() => {});
    await g.check("never-writes", `${lang}-external-edit`, async () => {
      assert.equal(await readFile(file, "utf8"), edited(n), "the edited note still holds exactly the bytes the other program wrote");
      assert.equal(await readFile(path.join(folder, n.other), "utf8"), n.reference, "the other note is untouched");
    });
    await offline(run, sink, `${lang}-session-2`);
    none(run.errors, "the page raised no error");
  } catch (error) { failure = error; await shot(run, `${lang}-session-2-failure`); throw error; } finally { await closeSession(run, `${lang} session 2`, failure); }
  // Never writes the note: closing after the external edit writes nothing back.
  await g.check("never-writes", `${lang}-closed-after-edit`, async () =>
    assert.equal(await readFile(file, "utf8"), edited(n), "closing keeps the other program's bytes"));
}

const started = Date.now();
for (const lang of ["en", "es"]) {
  const from = Date.now();
  const sink = await glass.networkSink();
  try { await language(lang, sink); }
  catch (error) { await g.check("harness", lang, () => { throw error; }); }
  finally { await sink.close(); }
  g.value("wall", lang, "time", ((Date.now() - from) / 1000).toFixed(1), "s");
}
g.value("wall", "total", "time", ((Date.now() - started) / 1000).toFixed(1), "s");
g.finish();
