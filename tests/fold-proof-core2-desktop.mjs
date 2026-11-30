import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { expect } from "playwright/test";
import { laidOut, learning, openFold, settle, stop } from "./fold-desktop.mjs";
import { arrowToLine, assertVariant, layoutOf, motionDuring, runProof, shownOn, tabTo, wordsOf } from "./fold-proof.mjs";

// §9.6 Proof, second group (glass-fold-magic §"More magic"): Rayos X, Corte, Glass se pliega.
// Each is filmed in light + dark, ES + EN, with its keyboard-only path and a reduced-motion variant, and its spec
// invariant is asserted in all four. Oracles: the fixture's own source text, page geometry, the seeded marks.
const SUITE = "fold-proof-core2-desktop";
const read = file => readFile(new URL(file, import.meta.url), "utf8");
const NOTE = { en: await read("./fixtures/fold/01-adhf-ward-guide/input.md"), es: await read("./fixtures/fold/03-hipertermia-maligna/input.md") };
// The Glass moment needs a list the fold drops at Takeaway in both languages: the Spanish twin of the ward guide.
const WARD = { en: NOTE.en, es: await read("./fixtures/fold-proof/guia-ica.md") };
const linesOf = note => note.split("\n");
const lineOf = (note, start) => { const at = linesOf(note).findIndex(line => line.startsWith(start)) + 1; assert.ok(at, `fixture has a line starting "${start}"`); return at; };
const stage = variant => ({ notes: { "note.md": NOTE[variant.language] } });
const squash = text => text.replace(/\s+/g, " ").trim();
const view = page => page.locator(".fold-view"), unit = (page, line) => page.locator(`.fold-unit[data-line="${line}"]`);
const onDisk = folder => readFile(path.join(folder, "note.md"), "utf8");
const luminance = colour => {
  const [red, green, blue] = (colour.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number).map(value => colour.startsWith("color(") ? value : value / 255)
    .map(value => value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
};

// Rayos X: hold Alt (or press-hold the pen) over a folded line; a lens shows the full source paragraph; nothing moves.
const RAYOS = {
  en: { keys: lineOf(NOTE.en, "Intravenous furosemide"), pen: lineOf(NOTE.en, "Acute decompensated") },
  es: { keys: lineOf(NOTE.es, "No administrar bloqueantes"), pen: lineOf(NOTE.es, "La hipertermia maligna es") },
};
const lensOf = page => page.evaluate(() => {
  const lens = document.querySelector("[data-fold-lens]"), sheet = lens?.querySelector(".fold-lens-page"), ring = document.querySelector(".fold-lens-ring")?.getBoundingClientRect();
  if (!lens || !sheet) return null;
  // The reader's marks inside the lens, however they are painted: marked elements or CSS highlight ranges.
  const marks = [...sheet.querySelectorAll("[data-mark], mark")].map(element => element.textContent);
  for (const [, highlight] of CSS.highlights) for (const range of highlight) if (sheet.contains(range.startContainer)) marks.push(range.toString());
  return { text: sheet.innerText, paper: getComputedStyle(sheet).backgroundColor, ink: getComputedStyle(sheet).color, marks, ring: ring && [ring.left, ring.top, ring.right, ring.bottom] };
});
async function rayosX({ page, t, folder, variant, keyboardOnly, check, measure }) {
  const note = NOTE[variant.language], { keys, pen } = RAYOS[variant.language], dark = variant.theme.endsWith("dark");
  const lens = page.locator("[data-fold-lens]");
  const sees = async (line, still) => {
    // glass-fold-magic "Rayos X": "a lens shows the full source paragraph underneath" (once its page has rendered).
    await expect.poll(async () => squash((await lensOf(page))?.text ?? ""), { message: "the lens shows the source paragraph whole" }).toBe(linesOf(note)[line - 1]);
    const shown = await lensOf(page), box = await unit(page, line).boundingBox();
    // The lens is over the line it explains.
    assert.ok(shown.ring && shown.ring[0] < box.x + box.width && shown.ring[2] > box.x && shown.ring[1] < box.y + box.height && shown.ring[3] > box.y, `the lens sits on the line: ${JSON.stringify(shown.ring)} vs ${JSON.stringify(box)}`);
    // Theme-true inside the lens too: dark paper in dark, light in light.
    assert.ok(dark ? luminance(shown.paper) < 0.1 && luminance(shown.ink) > 0.3 : luminance(shown.paper) > 0.8 && luminance(shown.ink) < 0.2, `lens page is painted with the theme: ${shown.paper} / ${shown.ink}`);
    // "no layout change": every unit and word box is where it was, to a tenth of a pixel.
    assert.deepEqual(await layoutOf(page), still, "the page under the lens did not move");
    return shown;
  };
  await learning(page, t);
  await keyboardOnly(async () => {
    await openFold(page, t);
    await laidOut(page);
    await check("variant is what is on screen", () => assertVariant(page, variant));
    await expect(view(page)).toHaveAttribute("data-stop", "key");
    let marked = "";
    await check("the line is folded and carries a mark", async () => {
      await arrowToLine(page, keys);
      // Precondition: Key hides part of this paragraph, or the lens would add nothing.
      assert.ok(shownOn(await wordsOf(page), keys).length < linesOf(note)[keys - 1].split(/\s+/).length, "Key folds the paragraph");
      await page.keyboard.press("h");
      await page.keyboard.press("Enter");
      await expect.poll(async () => (await wordsOf(page)).filter(word => word.line === keys && word.mark).length).toBeGreaterThan(0);
      marked = (await wordsOf(page)).filter(word => word.line === keys && word.mark).map(word => word.text).join(" ");
      // Let the "Highlight added" toast leave before measuring layout.
      await expect(page.getByRole("status").filter({ hasText: t("Highlight added") })).toHaveCount(0, { timeout: 15_000 });
      await settle(page);
    });
    await check("holding Alt on the focused line opens the lens, releasing closes it, nothing moves", async () => {
      const still = await layoutOf(page);
      const motion = await motionDuring(page, async () => { await page.keyboard.down("Alt"); await expect(lens).toBeAttached(); });
      measure("lens_glides", motion.glides);
      // Design §2 Transitions: reduced motion never moves anything.
      if (variant.reducedMotion) assert.equal(motion.glides, 0, "the lens does not animate into place under reduced motion");
      const shown = await sees(keys, still);
      // "...with your marks": the highlight made on the folded line is on the same words inside the lens.
      assert.ok(marked && shown.marks.some(text => squash(text).includes(marked) || marked.includes(squash(text)) && squash(text).length > 0), `the lens carries the reader's highlight "${marked}": ${JSON.stringify(shown.marks)}`);
      await page.keyboard.up("Alt");
      // "release = back".
      await expect(lens).toHaveCount(0);
      assert.deepEqual(await layoutOf(page), still, "the page is where it was after release");
    });
  });

  // Pen path: press and hold on a folded line.
  const session = await page.context().newCDPSession(page);
  await check("press-holding the pen on a line opens the lens, lifting closes it, nothing moves", async () => {
    await unit(page, pen).scrollIntoViewIfNeeded();
    await settle(page);
    const still = await layoutOf(page), box = await unit(page, pen).boundingBox(), x = Math.round(box.x + 60), y = Math.round(box.y + 12);
    await session.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, pointerType: "pen" });
    await session.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1, pointerType: "pen", force: 0.5 });
    const pressed = Date.now();
    await expect(lens).toBeAttached();
    measure("pen_hold_to_lens", Date.now() - pressed, "ms");
    await sees(pen, still);
    await session.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1, pointerType: "pen" });
    await expect(lens).toHaveCount(0);
    assert.deepEqual(await layoutOf(page), still, "the page is where it was after the pen lifts");
  });
  await session.detach();
  // The lens reads; it writes nothing to the note.
  await check("the note on disk is untouched", async () => assert.equal(await onDisk(folder), note));
}

// Corte: the compare divider. Left of it Full, right of it the current stop; what folding removed is tinted.
const DIVIDER = { en: { name: "Divider between Full and Key", half: "50% shows Full" }, es: { name: "Divisor entre Completo y Clave", half: "50 % muestra Completo" } };
async function corte({ page, t, folder, variant, keyboardOnly, check, measure }) {
  const note = NOTE[variant.language], copy = DIVIDER[variant.language];
  const handle = page.getByRole("slider", { name: copy.name, exact: true });
  const key = word => `${word.line}:${word.i}`;
  let kept, atKey;
  // The divider line and the words on the screen around it.
  const cut = async () => {
    const box = await handle.boundingBox(), frame = await page.locator(".fold-scroller").boundingBox();
    const words = (await wordsOf(page)).filter(word => word.right > word.left && word.bottom > frame.y && word.top < frame.y + frame.height);
    return { x: box.x + box.width / 2, value: Number(await handle.getAttribute("aria-valuenow")), words };
  };
  const obeys = (state, where) => {
    const left = state.words.filter(word => word.right <= state.x - 1), right = state.words.filter(word => word.left >= state.x + 1);
    // "left = Full": every source word is there, and "what folding removed is tinted" - those words and only those.
    assert.deepEqual(left.filter(word => !word.shown).map(word => word.text), [], `${where}: left of the divider shows Full`);
    assert.deepEqual(left.filter(word => (word.tint > 0) === kept.has(key(word))).map(word => word.text), [], `${where}: left of the divider exactly the folded-away words are tinted`);
    // "right = current stop": only the words the stop keeps.
    assert.deepEqual(right.filter(word => word.shown !== kept.has(key(word))).map(word => word.text), [], `${where}: right of the divider shows the stop`);
    return { left, right };
  };
  await learning(page, t);
  await keyboardOnly(async () => {
    await openFold(page, t);
    await laidOut(page);
    await check("variant is what is on screen", () => assertVariant(page, variant));
    await expect(view(page)).toHaveAttribute("data-stop", "key");
    await settle(page);
    atKey = await wordsOf(page);
    kept = new Set(atKey.filter(word => word.shown).map(key));
    await check("C opens the divider at the middle, focused, in the variant's language", async () => {
      const motion = await motionDuring(page, async () => { await page.keyboard.press("c"); await expect(view(page)).toHaveAttribute("data-cut", "true"); });
      measure("open_glides", motion.glides); measure("open_glide", motion.glideMs, "ms");
      // Design §2 Transitions: 180 ms glide; reduced motion never glides.
      if (variant.reducedMotion) assert.equal(motion.glides, 0, `nothing glides under reduced motion: ${JSON.stringify(motion)}`);
      else if (motion.glides) assert.equal(motion.glideMs, 180, "the page opens with the 180 ms glide");
      await expect(handle).toBeFocused();
      await expect(handle).toHaveAttribute("aria-valuenow", "50");
      await expect(handle).toHaveAttribute("aria-valuetext", copy.half);
    });
    await settle(page);
    let still;
    await check("at the middle: Full on the left with the removed words tinted, the stop on the right", async () => {
      still = await layoutOf(page);
      const { left, right } = obeys(await cut(), "50%");
      const tinted = left.filter(word => word.tint > 0).length, gone = right.filter(word => !word.shown).length;
      // Both sides have something to show, or the comparison above is empty.
      assert.ok(tinted > 0 && gone > 0, `both sides differ from each other: ${tinted} tinted, ${gone} folded away`);
      measure("tinted_words_left", tinted); measure("folded_words_right", gone);
    });
    await check("arrow keys move the divider, Home is the stop, End is Full", async () => {
      const before = await cut();
      await page.keyboard.press("ArrowRight");
      const after = await cut();
      // A slider: the value and the line on the page move together, to the right.
      assert.ok(after.value > before.value && after.x > before.x, `ArrowRight moves the divider right: ${before.value}@${before.x} → ${after.value}@${after.x}`);
      await page.keyboard.press("ArrowLeft");
      assert.equal((await cut()).value, before.value, "ArrowLeft steps back");
      await page.keyboard.press("Home");
      const none = await cut();
      assert.equal(none.value, 0);
      // Nothing is left of the divider: the page is the stop.
      assert.deepEqual(none.words.filter(word => word.shown !== kept.has(key(word))).map(word => word.text), [], "at 0% the page shows the stop");
      // "no layout jump": moving the divider reflows nothing.
      assert.deepEqual(await layoutOf(page), still, "words keep their boxes at 0%");
      await page.keyboard.press("End");
      const all = await cut();
      assert.equal(all.value, 100);
      // Everything is left of the divider: the page is Full, with the removed words tinted.
      assert.deepEqual(all.words.filter(word => !word.shown || (word.tint > 0) === kept.has(key(word))).map(word => word.text), [], "at 100% the page shows Full with the removed words tinted");
      assert.deepEqual(await layoutOf(page), still, "words keep their boxes at 100%");
    });
    await check("Escape closes Corte back to the stop", async () => {
      await page.keyboard.press("Escape");
      await expect(view(page)).not.toHaveAttribute("data-cut", "true");
      await expect(view(page)).toHaveAttribute("data-stop", "key");
      await settle(page);
      const back = await wordsOf(page);
      assert.deepEqual(back.filter(word => word.shown).map(key), [...kept], "the stop reads as before Corte");
      // No tint outlives the comparison.
      assert.equal(back.filter(word => word.shown && word.tint > 0).length, 0, "no word stays tinted");
      assert.equal(await page.evaluate(() => !!document.activeElement?.closest(".fold-view")), true, "focus stays in the Fold view");
    });
  });

  // Pointer path: "drag the compare divider across the page".
  await check("dragging the divider with the mouse moves the cut with the pointer", async () => {
    await page.locator(".fold-actions-toggle").click();
    await page.locator(".fold-cut-toggle").first().click();
    await expect(view(page)).toHaveAttribute("data-cut", "true");
    await settle(page);
    const box = await handle.boundingBox(), frame = await page.locator(".fold-scroller").boundingBox();
    const y = box.y + box.height / 2, target = Math.round(frame.x + frame.width * 0.3);
    // Corte reopens where it was left (100%, the page edge): grab the handle where it is on screen.
    const grab = Math.min(box.x + box.width / 2, frame.x + frame.width - 4), slack = box.x + box.width / 2 - grab + 2;
    await page.mouse.move(grab, y);
    await page.mouse.down();
    await page.mouse.move(target, y, { steps: 12 });
    const during = await cut();
    await page.mouse.up();
    const dropped = await cut();
    measure("drag_divider_offset", Math.round(Math.abs(dropped.x - target) * 10) / 10, "px");
    // The divider is under the pointer while dragging and stays where it was dropped.
    assert.ok(Math.abs(during.x - target) <= slack && Math.abs(dropped.x - target) <= slack, `divider follows the pointer to x=${target}: ${during.x}, ${dropped.x}`);
    assert.ok(dropped.value < 50, `the value follows: ${dropped.value}`);
    obeys(dropped, "after the drag");
    await page.locator(".fold-actions-toggle").click();
    await page.locator(".fold-cut-toggle").first().click();
    await expect(view(page)).not.toHaveAttribute("data-cut", "true");
  });
  // Corte compares; it writes nothing to the note.
  await check("the note on disk is untouched", async () => assert.equal(await onDisk(folder), note));
}

// Glass se pliega: decks, "tus palabras", ink glyphs; every mark is somewhere at every stop (count + jump).
const GLASS = {
  en: { definition: "Acute decompensated", assessment: "Assess perfusion", section: "## Pitfalls", pitfalls: "Do not give fluids", list: "- Nitrates",
    clips: ["Diuretic titration card", "Loop diuretic doses", "Nitrate dosing"], sticky: "Weigh before the ward round",
    deck: "Magnets in this section · 2", words: "Your words · 1", region: "Your words", glyph: "Ink: show at full size", out: n => `Out of fold · ${n}`, marks: /(\d+)\/(\d+) marks$/, groups: [/magnets/, /red flags/] },
  es: { definition: "La insuficiencia cardiaca aguda", assessment: "Valorar la perfusión", section: "## Errores frecuentes", pitfalls: "No dar líquidos", list: "- Los nitratos",
    clips: ["Tarjeta de ajuste de diuréticos", "Dosis de diuréticos de asa", "Dosis de nitratos"], sticky: "Pesar antes del pase de visita",
    deck: "Imanes de esta sección · 2", words: "tus palabras · 1", region: "Tus palabras", glyph: "Tinta: ver a tamaño completo", out: n => `fuera del pliegue · ${n}`, marks: /(\d+)\/(\d+) marcas$/, groups: [/imanes/, /banderas? rojas?/] },
};
const SEEDED = 5;
const journal = async folder => {
  const root = path.join(folder, ".omarkie"), names = await readdir(root, { recursive: true, withFileTypes: true }).catch(() => []);
  return Buffer.concat(await Promise.all(names.filter(entry => entry.isFile()).map(entry => readFile(path.join(entry.parentPath, entry.name)))));
};
// What the reader can see of their marks right now, counted from the page itself, beside what the slider claims.
const census = page => page.evaluate(() => {
  const seen = element => !element.closest("[inert], [hidden]") && element.getClientRects().length > 0 && getComputedStyle(element).visibility !== "hidden";
  const last = text => Number(/(\d+)\s*$/.exec(text ?? "")?.[1] ?? 0);
  const stop = document.querySelector(".fold-view").dataset.stop, riders = [...document.querySelectorAll(".fold-scroller .fold-unit .fold-rider, .fold-scroller .fold-unit .fold-ink")].filter(seen);
  const out = [...document.querySelectorAll(".fold-out")].filter(seen);
  const count = name => riders.filter(rider => rider.classList.contains(name));
  const tick = /(\d+)\/(\d+)/.exec(document.querySelector(`.fold-stop[data-stop="${stop}"] .fold-ticks`)?.textContent ?? "");
  return {
    stop, shown: Number(tick?.[1]), total: Number(tick?.[2]),
    decks: count("fold-deck").reduce((sum, chip) => sum + last(chip.getAttribute("aria-label")), 0), words: count("fold-words").reduce((sum, chip) => sum + last(chip.getAttribute("aria-label")), 0),
    ink: count("fold-glyph").length + count("fold-ink").length, tints: new Set([...document.querySelectorAll(".fold-scroller .fold-w[data-mark]")].filter(seen).map(word => word.closest(".fold-unit").dataset.line)).size,
    out: out.reduce((sum, chip) => sum + (chip.dataset.marks?.split(" ").filter(Boolean).length ?? 0), 0),
    valuetext: document.querySelector(".fold-track").getAttribute("aria-valuetext"),
  };
});
async function glass({ page, t, folder, variant, keyboardOnly, check, measure }) {
  const note = WARD[variant.language], copy = GLASS[variant.language], lines = linesOf(note);
  const at = Object.fromEntries(["definition", "assessment", "section", "pitfalls", "list"].map(name => [name, lineOf(note, copy[name])]));
  const headings = line => { const trail = []; for (const text of lines.slice(0, line - 1)) { const match = /^(#+)\s+(.*)$/.exec(text); if (match) { trail.length = match[1].length - 1; trail.push(match[2]); } } return trail.filter(Boolean); };
  const anchor = line => ({ version: 2, landmarks: [{ kind: "block", block: lines[line - 1], headings: headings(line), line }] });
  // Synthetic Glass, as fold-glass-desktop seeds it: two clips on Pitfalls, one on the list, a sticky, one pen stroke.
  await page.evaluate(() => window.desktop.glassState({ action: "write", visible: true }));
  await page.reload();
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
  await learning(page, t);
  await expect(page.locator(".glass-layer")).toHaveAttribute("data-glass", "on");
  await page.evaluate(async magnets => {
    for (const { magnet, fields } of magnets) { const reply = await window.desktop.glass({ note: "note.md", action: "add", magnet, fields }); if (!reply?.ok) throw new Error(reply?.error ?? "seed failed"); }
  }, [
    { magnet: "clip-1", fields: { kind: "clip", title: copy.clips[0], text: "", anchor: anchor(at.pitfalls) } },
    { magnet: "clip-2", fields: { kind: "clip", title: copy.clips[1], text: "", anchor: anchor(at.pitfalls) } },
    { magnet: "clip-3", fields: { kind: "clip", title: copy.clips[2], text: "", anchor: anchor(at.list) } },
    { magnet: "sticky-1", fields: { kind: "sticky", text: copy.sticky, color: "yellow", x: 8, y: 12, w: 180, h: 120, anchor: anchor(at.assessment) } },
    { magnet: "ink-1", fields: { kind: "ink", layer: "ink", tool: "pen", color: "#1d4ed8", size: 4,
      parts: [{ box: { kind: "block" }, anchor: anchor(at.definition), points: [[0.04, 0.3, 0.5], [0.18, 0.42, 0.6], [0.34, 0.28, 0.6], [0.52, 0.46, 0.5]] }] } },
  ]);
  const focusedLine = () => page.evaluate(() => Number(document.activeElement?.closest(".fold-unit")?.dataset.line ?? 0));
  // "Never loses": the slider's count is what is on the page, and shown + out of fold is every mark the reader made.
  const nothingLost = async (total, where) => {
    const now = await census(page);
    assert.equal(now.total, total, `${where}: the slider counts all ${total} marks: ${JSON.stringify(now)}`);
    assert.equal(now.shown + now.out, total, `${where}: shown + out of fold = every mark: ${JSON.stringify(now)}`);
    assert.equal(now.decks + now.words + now.ink + now.tints, now.shown, `${where}: the marks on the page are the ones the slider counts: ${JSON.stringify(now)}`);
    assert.match(now.valuetext, copy.marks, `${where}: the slider says it in the variant's language`);
    return now;
  };
  await keyboardOnly(async () => {
    await openFold(page, t);
    await laidOut(page);
    await check("variant is what is on screen", () => assertVariant(page, variant));
    await expect(view(page)).toHaveAttribute("data-stop", "key");
    await check("ink compresses to a glyph and re-expands to the very same stroke", async () => {
      const glyph = unit(page, at.definition).getByRole("button", { name: copy.glyph, exact: true });
      const folded = await glyph.locator("path").getAttribute("d"), small = await glyph.boundingBox();
      // The glyph draws the stroke, not a generic icon.
      assert.ok(folded && folded.length > 20, "the glyph draws the stroke");
      await stop(page, "1", "full", 1);
      await settle(page);
      const stroke = unit(page, at.definition).locator(".fold-ink path");
      // glass-fold-magic "Glass se pliega": ink "re-expand[s] exactly on unfold".
      await expect(stroke).toHaveAttribute("d", folded);
      await expect(glyph).toHaveCount(0);
      const large = await unit(page, at.definition).locator(".fold-ink").boundingBox();
      // "compress into a glyph": folded, the stroke takes less room than at full size.
      assert.ok(small.width * small.height < large.width * large.height, `the glyph is smaller than the stroke: ${JSON.stringify(small)} vs ${JSON.stringify(large)}`);
      measure("ink_glyph_area", Math.round(small.width * small.height), "px2"); measure("ink_full_area", Math.round(large.width * large.height), "px2");
      await stop(page, "3", "key", 3);
      await settle(page);
      await expect(glyph.locator("path")).toHaveAttribute("d", folded);
      // Keyboard: the glyph opens in place, on the same path.
      await tabTo(page, focused => focused.label === copy.glyph, "the ink glyph", 80);
      assert.equal(await focusedLine(), at.definition, "the glyph rides the line the stroke was drawn on");
      await page.keyboard.press("Enter");
      await expect(stroke).toHaveAttribute("d", folded);
    });
    await check("a sticky folds to \"tus palabras\" and opens from the keyboard", async () => {
      await tabTo(page, focused => focused.label === copy.words, "the your-words chip", 80);
      assert.equal(await focusedLine(), at.assessment, "the chip rides the line the sticky is anchored to");
      await page.keyboard.press("Enter");
      const chip = unit(page, at.assessment).getByRole("button", { name: copy.words, exact: true });
      await expect(chip).toHaveAttribute("aria-expanded", "true");
      // The reader's own words, verbatim, labelled as theirs.
      await expect(unit(page, at.assessment).getByRole("region", { name: copy.region, exact: true })).toHaveText(copy.sticky);
      await page.keyboard.press("Enter");
      await expect(chip).toHaveAttribute("aria-expanded", "false");
    });
    await check("the section's magnets stack into one deck of clip titles", async () => {
      await tabTo(page, focused => focused.label === copy.deck, "the deck chip", 80);
      // "magnets stack into a deck chip per section": the chip sits on the section heading.
      assert.equal(await focusedLine(), at.section, "the deck rides its section heading");
      await page.keyboard.press("Enter");
      const deck = page.getByRole("dialog", { name: copy.deck, exact: true });
      // "clips fold to their title".
      for (const title of copy.clips.slice(0, 2)) await expect(deck).toContainText(title);
      await expect(deck).not.toContainText(copy.clips[2]);
      await page.keyboard.press("Escape");
      await expect(deck).toHaveCount(0);
      await expect(unit(page, at.section).getByRole("button", { name: copy.deck, exact: true })).toBeFocused();
    });
    await check("every seeded mark is shown or counted out of fold at every stop", async () => {
      for (const [index, name] of ["full", "brief", "key", "takeaway", "topic"].entries()) {
        await stop(page, String(index + 1), name, index + 1);
        await settle(page);
        const now = await nothingLost(SEEDED, name);
        measure(`marks_shown_${name}`, now.shown); measure(`marks_out_of_fold_${name}`, now.out);
      }
      // Topic folds the clips away: the count is on the page, in the variant's language.
      const now = await census(page);
      assert.ok(now.out > 0, "Topic puts marks out of fold");
      await expect(page.locator(".fold-topic .fold-out")).toContainText(copy.out(now.out));
    });
    // glass-fold-magic quality bar "Never loses": "every mark visible somewhere on every stop (out-of-fold count + jump)".
    await check("at Topic the out-of-fold chip is reachable from the keyboard and jumps to the marks", async () => {
      const label = await page.locator(".fold-topic .fold-out").getAttribute("aria-label");
      await tabTo(page, focused => focused.label === label, `the "${label}" chip`, 120);
      await page.keyboard.press("Enter");
      await settle(page);
      const now = await census(page);
      assert.equal(now.shown, SEEDED, `after the jump every mark is on the page: ${JSON.stringify(now)}`);
    });
  });
  await check("at Topic the out-of-fold chip jumps to the marks on click", async () => {
    if ((await census(page)).stop !== "topic") { await page.locator(".fold-stop[data-stop='topic']").click(); await expect(view(page)).toHaveAttribute("data-stop", "topic"); await settle(page); }
    const box = await page.locator(".fold-topic .fold-out").boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect.poll(async () => (await census(page)).shown, { timeout: 3000 }).toBe(SEEDED);
  });

  // The reader lets magnets and red flags fold: the list's clip goes out of fold at Takeaway, with its count and jump.
  await page.locator(".fold-stop[data-stop='takeaway']").click();
  await expect(view(page)).toHaveAttribute("data-stop", "takeaway");
  await page.locator(".fold-document").focus();
  await settle(page);
  await keyboardOnly(async () => {
    await check("an out-of-fold mark shows its count and jumps to its line from the keyboard", async () => {
      await tabTo(page, focused => focused.text === t("Adjust"), "the Adjust button", 80);
      if (await page.evaluate(() => document.activeElement.getAttribute("aria-expanded")) !== "true") await page.keyboard.press("Enter");
      const pending = [...copy.groups];
      for (let presses = 0; presses < 12 && pending.length; presses++) {
        await page.keyboard.press("Tab");
        const group = await page.evaluate(() => document.activeElement?.closest("label")?.textContent ?? "");
        const found = pending.findIndex(pattern => pattern.test(group));
        if (found >= 0) { await page.keyboard.press("Space"); pending.splice(found, 1); }
      }
      assert.deepEqual(pending.map(String), [], "the magnets and red-flags groups were reached and unticked");
      await settle(page);
      const chip = page.locator(".fold-out");
      // Design §2 States "Out-of-fold margin": `fuera del pliegue · N` + jump.
      await expect(chip).toHaveCount(1);
      await expect(chip).toContainText(copy.out(1));
      await nothingLost(SEEDED, "takeaway, magnets unpinned");
      const label = await chip.getAttribute("aria-label");
      await tabTo(page, focused => focused.label === label, `the "${label}" chip`, 80);
      await page.keyboard.press("Enter");
      // The jump lands on the mark's own line, shown, with every mark on the page again.
      await expect.poll(focusedLine).toBe(at.list);
      await settle(page);
      assert.ok(shownOn(await wordsOf(page), at.list).length > 0, "the list the clip is anchored to is shown");
      const landed = await nothingLost(SEEDED, "after the jump");
      assert.equal(landed.out, 0, "nothing is out of fold where the jump lands");
      measure("jump_landed_stop", landed.stop);
    });
    await check("a keyboard highlight is one more mark; Ctrl+Z takes it back and nothing else", async () => {
      await arrowToLine(page, at.assessment);
      await page.keyboard.press("h");
      await page.keyboard.press("Enter");
      await expect.poll(async () => (await census(page)).total).toBe(SEEDED + 1);
      await nothingLost(SEEDED + 1, "with the highlight");
      await page.keyboard.press("Control+z");
      await expect.poll(async () => (await census(page)).total).toBe(SEEDED);
      await nothingLost(SEEDED, "after undo");
    });
  });
  // design §1: marks live in Glass; "no note write".
  await check("marks are in the Glass journal, the note on disk is untouched", async () => {
    assert.equal(await onDisk(folder), note);
    const stored = await journal(folder);
    for (const text of [copy.sticky, ...copy.clips]) assert.ok(stored.includes(Buffer.from(text, "utf8")), `the Glass journal holds "${text}"`);
  });
}

await runProof(SUITE, [
  { id: "rayos-x", stage, drive: rayosX },
  { id: "corte", stage, drive: corte },
  { id: "glass-se-pliega", stage: variant => ({ notes: { "note.md": WARD[variant.language] } }), drive: glass },
]);
