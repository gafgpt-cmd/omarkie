import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { expect } from "playwright/test";
import { fold, laidOut, learning, openFold, settle, stop } from "./fold-desktop.mjs";
import { arrowToLine, assertVariant, motionDuring, runProof, shownOn, subsequence, tabTo, wordsOf } from "./fold-proof.mjs";

// §9.6 Proof, v1 moments (glass-fold-magic §"The three moments"): La Condensación, Tu pliegue, Pliegue de memoria.
// Each is filmed in light + dark, ES + EN, with its keyboard-only path and a reduced-motion variant, and its spec
// invariant is asserted in all four. Oracles: the fixture's own source text, the design key table, the catalog copy.
const SUITE = "fold-proof-core-desktop";
const fixture = name => readFile(new URL(`./fixtures/fold/${name}/input.md`, import.meta.url), "utf8");
const NOTE = { en: await fixture("01-adhf-ward-guide"), es: await fixture("03-hipertermia-maligna") };
const linesOf = note => note.split("\n");
const lineOf = (note, start) => { const at = linesOf(note).findIndex(line => line.startsWith(start)) + 1; assert.ok(at, `fixture has a line starting "${start}"`); return at; };
const tokens = (note, line) => linesOf(note)[line - 1].split(/\s+/).filter(Boolean);
// Prose paragraphs: one source line each, no Markdown markers, so the page's words are exactly the line's words.
const paragraphs = note => linesOf(note).map((text, at) => [text, at + 1]).filter(([text]) => text && !/^(#|\||-|\d+\.|>)/.test(text)).map(([, line]) => line);
const sentenceFrom = (note, start) => { const text = linesOf(note).find(line => line.includes(start)), at = text.indexOf(start), end = text.indexOf(". ", at); return text.slice(at, end < 0 ? undefined : end + 1); };
const run = (list, part) => list.some((_, at) => part.every((token, k) => list[at + k] === token));
const stage = variant => ({ notes: { "note.md": NOTE[variant.language] } });
// Catalog copy (shared/locales): the Spanish variant reads in Spanish, not in translated-looking English.
const COPY = {
  en: { level: /^Key, \d+% of words/, added: "Highlight added", pinned: "Pinned: kept in the author's words", recall: "Memory fold", answer: "Your answer", covered: "Answer covered",
    pass: "✓ Correct", partial: "◐ Partial", miss: "✗ Missed", missing: "Missing: ", unknown: "I don’t know", card: "Make card", accepted: "Accepted", rounds: ["Topic", "Takeaway"], next: ["Next", "Next round", "Finish"] },
  es: { level: /^Clave, \d+ % de las palabras/, added: "Resaltado añadido", pinned: "Fijada: se conserva con las palabras del autor", recall: "Pliegue de memoria", answer: "Tu respuesta", covered: "Respuesta oculta",
    pass: "✓ Correcto", partial: "◐ Parcial", miss: "✗ Fallo", missing: "Omisiones: ", unknown: "No sé", card: "Crear tarjeta", accepted: "Aceptada", rounds: ["Tema", "Idea final"], next: ["Siguiente", "Siguiente ronda", "Terminar"] },
};
// Design §2 Keys: `1`-`5` are Full, Brief, Key, Takeaway, Topic.
const STOPS = ["full", "brief", "key", "takeaway", "topic"];
const view = page => page.locator(".fold-view"), track = page => page.locator(".fold-track");
const unit = (page, line) => page.locator(`.fold-unit[data-line="${line}"]`);
const onDisk = folder => readFile(path.join(folder, "note.md"), "utf8");
const moving = page => page.evaluate(() => {
  const words = [...document.querySelectorAll(".fold-scroller .fold-w")].filter(word => word.getClientRects().length).map(word => getComputedStyle(word));
  return { moved: words.filter(style => style.transform !== "none" || style.translate !== "none").length, faded: words.filter(style => Number(style.opacity) < 1).length };
});
const byLine = words => Object.fromEntries([...new Set(words.map(word => word.line))].map(line => [line, shownOn(words, line).join(" ")]));
const lineTexts = async page => byLine(await wordsOf(page));

// 1 · La Condensación: slider, keys, Ctrl+scroll and pinch condense the page continuously, in the author's words.
async function condensacion({ page, t, folder, variant, keyboardOnly, check, measure }) {
  const note = NOTE[variant.language], copy = COPY[variant.language], prose = paragraphs(note), probe = prose[0];
  const at = {};
  await learning(page, t);
  await keyboardOnly(async () => {
    // Design §2 Keys: Mod-Shift-H opens the Fold view from the keyboard.
    await openFold(page, t);
    await laidOut(page);
    await check("variant is what is on screen", () => assertVariant(page, variant));
    for (const [index, name] of STOPS.entries()) {
      // Design §2 Keys: digit keys pick the stop; the slider reports it.
      await check(`key ${index + 1} is ${name}`, async () => {
        await page.keyboard.press(String(index + 1));
        await expect(view(page)).toHaveAttribute("data-stop", name);
        await expect(track(page)).toHaveAttribute("aria-valuenow", String(index + 1));
      });
      await settle(page);
      if (name !== "topic") at[name] = await wordsOf(page);
    }
    await check("Full shows the author's text, every stop a subsequence of it", () => {
      for (const line of prose) {
        const source = tokens(note, line);
        // Full is the note: no word missing, none invented.
        assert.deepEqual(shownOn(at.full, line), source, `Full shows source line ${line} whole`);
        // Word identity: a folded line reuses the author's words in the author's order.
        for (const name of ["brief", "key", "takeaway"]) assert.ok(subsequence(shownOn(at[name], line), source), `${name} line ${line} is made of the author's words in order: ${shownOn(at[name], line).join(" ")}`);
      }
    });
    await check("each stop is no longer than the one before, and the page does condense", () => {
      const count = name => prose.reduce((sum, line) => sum + shownOn(at[name], line).length, 0);
      for (const line of prose) for (const [wider, narrower] of [["full", "brief"], ["brief", "key"], ["key", "takeaway"]])
        assert.ok(shownOn(at[narrower], line).length <= shownOn(at[wider], line).length, `line ${line}: ${narrower} is not longer than ${wider}`);
      assert.ok(count("takeaway") < count("key") || count("key") < count("brief"), "the ladder has more than two distinct lengths");
      assert.ok(count("key") < count("full") * 0.8, `Key condenses the prose: ${count("key")} of ${count("full")} words`);
      measure("words_full", count("full")); measure("words_brief", count("brief")); measure("words_key", count("key")); measure("words_takeaway", count("takeaway"));
    });
    await page.keyboard.press("3");
    await expect(view(page)).toHaveAttribute("data-stop", "key");
    await settle(page);
    await check("source-ink underline marks the author's words and only them", async () => {
      await page.locator(".fold-scroller .fold-unit:not(.fold-off):has(.fold-w:not(.fold-added))").first().hover();
      const ink = await page.evaluate(() => [...document.querySelectorAll(".fold-scroller .fold-unit:hover .fold-w")].filter(word => word.getClientRects().length)
        .map(word => ({ added: word.classList.contains("fold-added"), underline: getComputedStyle(word).textDecorationLine.includes("underline"), text: word.textContent })));
      await page.mouse.move(0, 0);
      const author = ink.filter(word => !word.added), added = ink.filter(word => word.added);
      // glass-fold-magic §1: "Author words keep a faint source-ink underline".
      assert.ok(author.length > 0 && author.every(word => word.underline), `author words without the underline: ${author.filter(word => !word.underline).map(word => word.text).slice(0, 8).join(" ")}`);
      // ...so that what the fold wrote itself reads differently.
      assert.deepEqual(added.filter(word => word.underline).map(word => word.text), [], "words the fold added carry no source ink");
      measure("author_words_underlined", author.length); measure("added_marks_plain", added.length);
    });
    // Catalog copy: the level reads in the variant's language.
    await check("slider value text is in the variant's language", () => expect(track(page)).toHaveAttribute("aria-valuetext", copy.level));
    await check("[ steps one stop down, ] one stop up", async () => {
      // Design §2 Keys `[` / `]`; "one stop down" is towards Full (glass-fold-magic §3: Takeaway → Key → Brief).
      await page.keyboard.press("[");
      await expect(view(page)).toHaveAttribute("data-stop", "brief");
      await page.keyboard.press("]");
      await page.keyboard.press("]");
      await expect(view(page)).toHaveAttribute("data-stop", "takeaway");
      await page.keyboard.press("[");
      await expect(view(page)).toHaveAttribute("data-stop", "key");
    });
    await settle(page);
    await check("stop switch glides 180 ms, reduced motion only crossfades", async () => {
      const motion = await motionDuring(page, async () => { await page.keyboard.press("1"); await expect(view(page)).toHaveAttribute("data-stop", "full"); });
      measure("switch_glides", motion.glides); measure("switch_glide", motion.glideMs, "ms"); measure("switch_fades", motion.fades);
      // Design §2 Transitions: "glide 180 ms ease-out"; "Reduced motion | crossfade only, 0 ms glide".
      if (variant.reducedMotion) { assert.equal(motion.glides, 0, `nothing glides under reduced motion: ${JSON.stringify(motion)}`); assert.ok(motion.fades > 0, "the page crossfades"); }
      else { assert.ok(motion.glides > 0, "surviving words glide"); assert.equal(motion.glideMs, 180, "glide lasts 180 ms"); }
    });
    await settle(page);
    await check("the slider is a keyboard slider", async () => {
      // Design §2 Keys: "slider is a role=slider", reached with Tab.
      await tabTo(page, focused => focused.role === "slider" && focused.label === t("Fold level"), "the level slider");
      await page.keyboard.press("Home");
      await expect(track(page)).toHaveAttribute("aria-valuenow", "1");
      await expect(view(page)).toHaveAttribute("data-stop", "full");
      await page.keyboard.press("ArrowRight");
      await expect(view(page)).toHaveAttribute("data-stop", "brief");
      await page.keyboard.press("End");
      await expect(track(page)).toHaveAttribute("aria-valuenow", await track(page).getAttribute("aria-valuemax"));
      await expect(view(page)).toHaveAttribute("data-stop", "topic");
      await page.keyboard.press("ArrowLeft");
      await expect(view(page)).toHaveAttribute("data-stop", "takeaway");
    });
  });

  // Pointer paths the spec names: drag the slider, Ctrl+scroll on one paragraph, pinch.
  await page.locator(".fold-document").focus();
  await stop(page, "3", "key", 3);
  await settle(page);
  const centre = async name => { const box = await page.locator(`.fold-stop[data-stop="${name}"]`).boundingBox(); return [box.x + box.width / 2, box.y + box.height / 2]; };
  await check("dragging the slider condenses continuously and lands on the stop", async () => {
    const [from, y] = await centre("key"), [brief] = await centre("brief"), [full] = await centre("full");
    await page.mouse.move(from, y);
    await page.mouse.down();
    try {
      await page.mouse.move((from + brief) / 2, y, { steps: 6 });
      // The engine may need three frames to lay out both ends of a new segment before painting it.
      if (!variant.reducedMotion) {
        await expect.poll(async () => {
          const { moved, faded } = await moving(page);
          return moved > 0 && faded > 0;
        }, { message: "mid-scrub words glide and dissolve between the two stops" }).toBe(true);
      }
      const mid = await moving(page);
      measure("scrub_words_moving", mid.moved); measure("scrub_words_dissolving", mid.faded);
      if (variant.reducedMotion) assert.equal(mid.moved, 0, "no word is displaced mid-scrub under reduced motion");
      await page.mouse.move(full, y, { steps: 10 });
    } finally {
      await page.mouse.up();
    }
    await expect(view(page)).toHaveAttribute("data-stop", "full");
    await expect(track(page)).toHaveAttribute("aria-valuenow", "1");
    await settle(page);
    // At rest nothing is left displaced or half dissolved.
    assert.deepEqual(await moving(page), { moved: 0, faded: 0 }, "the page rests on the stop");
    assert.deepEqual(await lineTexts(page), byLine(at.full), "the dragged-to stop shows what key 1 shows");
  });
  await page.locator(".fold-document").focus();
  await stop(page, "3", "key", 3);
  await settle(page);
  const atKey = byLine(at.key), atBrief = byLine(at.brief), only = { ...atKey, [probe]: atBrief[probe] };
  // The probe paragraph must differ between Key and Brief, or "only this paragraph changed" proves nothing.
  assert.notEqual(atKey[probe], atBrief[probe], "fixture paragraph differs between Key and Brief");
  const over = async line => {
    const paragraph = unit(page, line);
    await paragraph.scrollIntoViewIfNeeded();
    const box = await paragraph.boundingBox(), point = [box.x + Math.min(100, box.width / 2), box.y + Math.min(10, box.height / 2)];
    const hit = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest(".fold-unit")?.dataset.line, point);
    assert.equal(hit, String(line), "the gesture lands on the exposed paragraph");
    return point;
  };
  const controlScroll = async delta => {
    await page.keyboard.down("Control");
    try { await page.mouse.wheel(0, delta); } finally { await page.keyboard.up("Control"); }
  };
  await check("Ctrl+scroll on one paragraph folds only that paragraph", async () => {
    await page.mouse.move(...await over(probe));
    await controlScroll(-120);
    // glass-fold-magic §1: "`Ctrl`+scroll on one paragraph"; zooming in shows more of that paragraph, like a map.
    await expect.poll(() => lineTexts(page)).toEqual(only);
    // ...and the page's own level did not move.
    await expect(view(page)).toHaveAttribute("data-stop", "key");
    await expect(track(page)).toHaveAttribute("aria-valuenow", "3");
    await controlScroll(120);
    await expect.poll(() => lineTexts(page)).toEqual(atKey);
  });
  const session = await page.context().newCDPSession(page);
  // A trackpad pinch reaches the page as trusted ctrl+wheel steps; Chromium's own gesture synthesiser produces them.
  const pinch = (x, y, scaleFactor, relativeSpeed = 300) => session.send("Input.synthesizePinchGesture", { x: Math.round(x), y: Math.round(y), scaleFactor, relativeSpeed, gestureSourceType: "mouse" });
  // Chromium turns a touchpad pinch into ctrl+wheel deltas summing to 100·ln(scale) px; the page slider moves one stop
  // per 120 px and settles on the nearest stop after 160 ms without wheel. A one-stop pinch lands on a stop, not near
  // the half-way line, so a host stall that splits the gesture cannot round it back; a fast pinch spans fewer frames.
  const ONE_STOP = Math.exp(1.2);
  await check("pinch on one paragraph folds only that paragraph", async () => {
    await settle(page);
    const [x, y] = await over(probe);
    await pinch(x, y, 2);
    // glass-fold-magic §1: "Pinch on one paragraph = fold only that paragraph (semantic zoom, like a map)".
    await expect.poll(() => lineTexts(page)).toEqual(only);
    await expect(view(page)).toHaveAttribute("data-stop", "key");
    await pinch(x, y, 0.5);
    await expect.poll(() => lineTexts(page)).toEqual(atKey);
  });
  await check("pinch on the page moves the whole slider", async () => {
    await settle(page);
    const box = await page.locator(".fold-scroller").boundingBox(), margin = [box.x + 20, box.y + 300];
    // The point is page margin, not a paragraph.
    assert.equal(await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest(".fold-unit") === null, margin), true, "the pinch point is page margin");
    await pinch(...margin, ONE_STOP, 1200);
    // glass-fold-magic §1: "pinch on the page = whole slider".
    await expect(view(page)).toHaveAttribute("data-stop", "brief");
    await expect(track(page)).toHaveAttribute("aria-valuenow", "2");
    await settle(page);
    assert.deepEqual(await lineTexts(page), atBrief, "every paragraph is at Brief");
    await pinch(...margin, 1 / ONE_STOP, 1200);
    await expect(view(page)).toHaveAttribute("data-stop", "key");
    await page.mouse.move(...margin);
    await controlScroll(120);
    // Ctrl+scroll away from any paragraph is the same whole-page gesture.
    await expect(view(page)).toHaveAttribute("data-stop", "takeaway");
  });
  await session.detach();
  // Fold view writes nothing to the note (design §1: the fold is a view).
  await check("the note on disk is untouched", async () => assert.equal(await onDisk(folder), note));
}

// 2 · Tu pliegue: what you highlight is pinned, survives to Takeaway in the author's words, and can be undone.
const PLIEGUE = {
  en: { whole: lineOf(NOTE.en, "Assess perfusion"), sentence: sentenceFrom(NOTE.en, "Reassess urine output"), line: lineOf(NOTE.en, "Intravenous furosemide") },
  es: { whole: lineOf(NOTE.es, "La hipertermia maligna es"), sentence: sentenceFrom(NOTE.es, "Tras controlar la crisis"), line: lineOf(NOTE.es, "No administrar bloqueantes") },
};
async function tuPliegue({ page, t, folder, variant, keyboardOnly, check, measure }) {
  const note = NOTE[variant.language], copy = COPY[variant.language], { whole, sentence, line } = PLIEGUE[variant.language];
  const source = tokens(note, whole), wanted = sentence.split(" ");
  const toast = page.getByRole("status").filter({ hasText: copy.added });
  const marked = async on => (await wordsOf(page)).filter(word => word.line === on && word.mark);
  const pin = on => unit(page, on).locator(".fold-pin");
  await learning(page, t);
  let control;
  await keyboardOnly(async () => {
    await openFold(page, t);
    await laidOut(page);
    await check("variant is what is on screen", () => assertVariant(page, variant));
    await stop(page, "4", "takeaway", 4);
    await settle(page);
    control = await wordsOf(page);
    // Control: without a mark Takeaway drops part of this paragraph and the chosen sentence, so a pin is observable.
    assert.ok(shownOn(control, whole).length < source.length, "control: Takeaway drops words of the keyboard paragraph");
    assert.equal(run(shownOn(control, line), wanted), false, "control: Takeaway drops the chosen sentence");
    measure("takeaway_words_before", shownOn(control, whole).length);
    await stop(page, "1", "full", 1);
    await settle(page);
    await check("keyboard highlight pins the line to Takeaway in the author's words", async () => {
      await arrowToLine(page, whole);
      await page.keyboard.press("h");
      // Keyboard path: the colour choice takes focus, Enter confirms it.
      await expect(page.getByRole("button", { name: t("Highlight: {{colour}}", { colour: t("amber") }), exact: true })).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(toast).toBeVisible();
      // The mark covers the line the reader chose, word for word.
      await expect.poll(async () => (await marked(whole)).map(word => word.text)).toEqual(source);
      await stop(page, "4", "takeaway", 4);
      await settle(page);
      const words = await wordsOf(page);
      // glass-fold-magic §2: "highlight ... pinned: survives to Takeaway, author words kept".
      assert.deepEqual(shownOn(words, whole), source, "Takeaway keeps the highlighted paragraph whole, in the author's words");
      // "your highlights ride on their words": the tint is painted on the surviving words.
      assert.ok(words.filter(word => word.line === whole).every(word => word.mark && word.tint > 0), "every kept word carries the highlight tint");
      measure("takeaway_words_pinned", shownOn(words, whole).length);
      // The pin is announced: ★ with its reason, in the variant's language.
      await expect(pin(whole)).toHaveText("★");
      await expect(pin(whole)).toHaveAttribute("aria-label", new RegExp(`^${copy.pinned}`));
    });
    await check("Ctrl+Z takes the keyboard highlight back", async () => {
      await page.keyboard.press("Control+z");
      await expect.poll(async () => (await marked(whole)).length).toBe(0);
      await expect(toast).toHaveCount(0);
      await settle(page);
      // Undo restores the fold exactly: the same words as before the mark, and no pin.
      assert.deepEqual(byLine(await wordsOf(page)), byLine(control), "Takeaway reads as before the highlight");
      await expect(pin(whole)).toHaveCount(0);
    });
  });

  // Pointer path: select one sentence on the page, pick a colour under it.
  await page.locator(".fold-document").focus();
  await stop(page, "1", "full", 1);
  await settle(page);
  await check("selecting a sentence with the mouse and picking a colour highlights exactly that sentence", async () => {
    const ends = await unit(page, line).evaluate((root, words) => {
      const all = [...root.querySelectorAll(".fold-w:not(.fold-added)")];
      const at = all.findIndex((_, from) => words.every((word, k) => all[from + k]?.textContent === word));
      all[at + (words.length >> 1)].scrollIntoView({ block: "center" });
      const first = all[at].getBoundingClientRect(), last = all[at + words.length - 1].getBoundingClientRect();
      return { from: [first.left + 1, first.top + first.height / 2], to: [last.right - 1, last.top + last.height / 2] };
    }, wanted);
    await page.mouse.move(...ends.from);
    await page.mouse.down();
    await page.mouse.move(...ends.to, { steps: 8 });
    await page.mouse.up();
    // The drag selected exactly the sentence.
    assert.equal(await page.evaluate(() => getSelection().toString().replace(/\s+/g, " ").trim()), sentence);
    const pick = page.getByRole("group", { name: t("选区操作"), exact: true });
    await pick.getByRole("button", { name: t("Highlight: {{colour}}", { colour: t("rose") }), exact: true }).click();
    await expect(toast).toBeVisible();
    await expect.poll(async () => (await marked(line)).map(word => word.text).join(" ")).toBe(sentence);
    const painted = await wordsOf(page), rest = painted.filter(word => word.line === line && !word.mark);
    // The highlight is visible ink on those words and on no other word of the line.
    assert.ok(painted.filter(word => word.line === line && word.mark).every(word => word.tint > 0), "marked words are tinted");
    assert.ok(rest.length > 0 && rest.every(word => word.tint === 0), "unmarked words of the line are not tinted");
  });
  await check("the mouse highlight is pinned: the sentence is whole at every stop down to Takeaway", async () => {
    await expect.poll(async () => (await marked(line)).length).toBeGreaterThan(0);
    for (const [key, name] of [["2", "brief"], ["3", "key"], ["4", "takeaway"]]) {
      await stop(page, key, name);
      await settle(page);
      const words = await wordsOf(page);
      // glass-fold-magic §2: pinned, author words kept, at every stop down to Takeaway.
      assert.ok(run(shownOn(words, line), wanted), `${name} shows the highlighted sentence whole: ${shownOn(words, line).join(" ")}`);
      assert.ok(words.filter(word => word.line === line && word.mark).every(word => word.shown), `${name} hides no highlighted word`);
    }
    await expect(pin(line)).toHaveText("★");
    await expect(pin(line)).toHaveAttribute("aria-label", new RegExp(`^${copy.pinned}`));
  });
  await check("Ctrl+Z takes the mouse highlight back", async () => {
    await stop(page, "4", "takeaway", 4);
    await page.keyboard.press("Control+z");
    await expect.poll(async () => (await marked(line)).length).toBe(0);
    await settle(page);
    assert.deepEqual(byLine(await wordsOf(page)), byLine(control), "Takeaway reads as before the highlight");
  });
  // Marks live in Glass, never in the Markdown.
  await check("the note on disk is untouched", async () => assert.equal(await onDisk(folder), note));
}

// 3 · Pliegue de memoria: the fold hides, you type, it grades against the hidden line and unfolds what you missed.
const journal = async folder => {
  const root = path.join(folder, ".omarkie"), names = await readdir(root, { recursive: true, withFileTypes: true }).catch(() => []);
  const files = await Promise.all(names.filter(entry => entry.isFile()).map(entry => readFile(path.join(entry.parentPath, entry.name))));
  return Buffer.concat(files);
};
// How a grade tint departs from the paper behind it, per channel: a tint is a hue only relative to its paper (dark or light).
const channels = colour => (colour.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number).map(value => colour.startsWith("color(") ? value : value / 255);
const hue = ({ tint, paper }) => channels(tint).map((value, at) => value - channels(paper)[at]);
async function memoria({ page, t, folder, variant, keyboardOnly, check, measure }) {
  const note = NOTE[variant.language], copy = COPY[variant.language], source = linesOf(note);
  // Accepting a card needs Glass on for the note, as for any reader who studies.
  await page.evaluate(() => window.desktop.glassState({ action: "write", visible: true }));
  await page.reload();
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
  await learning(page, t);
  await expect(page.locator(".glass-layer")).toHaveAttribute("data-glass", "on");
  const dialog = page.getByRole("dialog", { name: copy.recall, exact: true }), grade = dialog.locator(".fold-recall-grade");
  const snap = () => dialog.evaluate(root => {
    const box = element => { const rect = element.getBoundingClientRect(); return [rect.x, rect.y, rect.width, rect.height].map(value => Math.round(value * 10) / 10); };
    const cue = root.querySelector(".exam-cue"), input = root.querySelector("textarea"), cover = root.querySelector(".fold-recall-cover"), answer = root.querySelector(".exam-answer"), frame = box(root);
    return {
      head: root.querySelector(".exam-head span")?.textContent ?? "", cue: cue?.textContent ?? "", answer: answer?.innerText ?? "",
      hidden: answer ? getComputedStyle(answer).visibility === "hidden" : null, mask: root.querySelector(".fold-recall-mask")?.getAttribute("aria-label") ?? null,
      rects: { origin: frame.slice(0, 3), cue: cue && box(cue), input: input && box(input), cover: cover && box(cover) }, height: frame[3],
      tint: answer ? getComputedStyle(answer).backgroundColor : "", paper: getComputedStyle(root).backgroundColor, typing: document.activeElement === input, label: input?.getAttribute("aria-label") ?? "",
    };
  });
  // The hidden half of a question, from the fixture alone: the cue is the kept part of one source block (a paragraph, or
  // a list whose kept items are joined by "…"); the answer is the rest of that block.
  const expected = cue => {
    const parts = cue.split("…").map(part => part.trim()).filter(Boolean), at = source.findIndex(text => parts.length && text.includes(parts[0]));
    assert.ok(at >= 0, `the cue is the author's own text: "${cue}"`);
    let from = at, to = at;
    while (from > 0 && source[from - 1].trim()) from -= 1;
    while (to < source.length - 1 && source[to + 1].trim()) to += 1;
    const block = source.slice(from, to + 1).map(text => text.replace(/^(\d+\.|-)\s+/, ""));
    let rest = block.join("\n");
    for (const part of parts) { assert.ok(rest.includes(part), `every part of the cue is the author's own text: "${part}"`); rest = rest.replace(part, ""); }
    rest = rest.split("\n").map(text => text.trim()).filter(Boolean).join(" ");
    assert.ok(rest, `the cue "${cue}" leaves something to recall`);
    return { rest, block };
  };
  const next = async () => { await tabTo(page, focused => copy.next.includes(focused.text), "Next"); await page.keyboard.press("Enter"); };
  const answered = async (before, expectGrade, word) => {
    await expect(grade).toBeVisible();
    await expect(grade).toHaveAttribute("data-grade", expectGrade);
    await expect(grade).toContainText(word);
    const after = await snap();
    // Reveal is layout-stable (quality bar: "no layout jump (reserved heights)"): nothing the reader was looking at moves.
    assert.deepEqual(after.rects, before.rects, "cue, answer field and covered answer keep their boxes on reveal");
    // The cover is lifted only now.
    assert.equal(after.hidden, false, "the reference answer is shown after grading");
    return after;
  };
  await keyboardOnly(async () => {
    await openFold(page, t);
    await laidOut(page);
    await check("variant is what is on screen", () => assertVariant(page, variant));
    await check("Memory fold opens from the keyboard, ready to type", async () => {
      await tabTo(page, focused => focused.label === t("更多操作"), "the Fold actions disclosure");
      await page.keyboard.press("Enter");
      await tabTo(page, focused => focused.label === copy.recall, "the Memory fold button");
      await page.keyboard.press("Enter");
      await expect(dialog).toBeVisible();
      const start = await snap();
      assert.ok(start.typing && start.label === copy.answer, `focus is in the answer field: ${JSON.stringify(start.label)}`);
      // docs/fold-eval.md moment 3: the ladder starts at Topic.
      assert.ok(start.head.startsWith(`${copy.rounds[0]} · 1/`), `first round is ${copy.rounds[0]}: ${start.head}`);
    });
    let partial = false, missed = false;
    await check("a correct typed answer is graded Correct, and only then revealed", async () => {
      const before = await snap(), { rest, block } = expected(before.cue);
      // The fold hides: the answer is covered (and says so) until the reader has answered.
      assert.equal(before.hidden, true, "the answer is covered before grading");
      assert.equal(before.mask, copy.covered);
      await page.keyboard.type(rest);
      await page.keyboard.press("Enter");
      const after = await answered(before, "pass", copy.pass);
      // What is unfolded is the author's text, not a paraphrase.
      for (const text of after.answer.split("\n").map(text => text.trim()).filter(Boolean)) assert.ok(block.some(line => line.includes(text)), `revealed line is source text: ${text}`);
      const [red, green, blue] = hue(after);
      // glass-fold-magic §3: "✓ ... (green glow)".
      assert.ok(green > red && green > blue, `a correct answer is tinted green: ${after.tint} on ${after.paper}`);
      measure("reveal_dialog_growth", Math.round((after.height - before.height) * 10) / 10, "px");
      await next();
      // docs/fold-eval.md moment 3: Topic → Takeaway.
      await expect.poll(async () => (await snap()).head).toMatch(new RegExp(`^${copy.rounds[1]} · 1/`));
    });
    for (let question = 0; question < 12 && !(partial && missed); question++) {
      const before = await snap(), { rest } = expected(before.cue), number = rest.split(/\s+/).find(token => /\d/.test(token));
      if (!partial && number) {
        partial = true;
        await check("an answer without the number is Partial and names what is missing", async () => {
          // The whole answer but one number: the spec's own example of a partial answer.
          const words = rest.split(/\s+/);
          await page.keyboard.type(words.filter((_, at) => at !== words.indexOf(number)).join(" "));
          await page.keyboard.press("Enter");
          // glass-fold-magic §3: `"6 h" missing → amber`.
          const after = await answered(before, "partial", copy.partial);
          const said = await grade.textContent();
          assert.ok(said.includes(copy.missing) && said.slice(said.indexOf(copy.missing)).includes(/\d+(?:[.,]\d+)?/.exec(number)[0]), `the missing number ${number} is named: ${said}`);
          const [red, green, blue] = hue(after);
          assert.ok(red > blue && green > blue && red >= green, `a partial answer is tinted amber: ${after.tint} on ${after.paper}`);
        });
        // The grade must be on screen before the reader can move on, whatever it was.
        await expect(grade).toBeVisible();
      } else if (!missed) {
        missed = true;
        await check("I don't know is Missed, and the miss becomes a card through Accept", async () => {
          await tabTo(page, focused => focused.text === copy.unknown, "I don't know");
          await page.keyboard.press("Enter");
          const after = await answered(before, "miss", copy.miss);
          const [red, green, blue] = hue(after);
          // glass-fold-magic §3: "missed → red tint → [Make card]".
          assert.ok(red > green && red > blue, `a missed answer is tinted red: ${after.tint} on ${after.paper}`);
          const needle = Buffer.from(rest.split(/\s+/).slice(0, 4).join(" "), "utf8");
          assert.equal((await journal(folder)).includes(needle), false, "no card exists before Accept");
          await tabTo(page, focused => focused.text === copy.card, "Make card");
          await page.keyboard.press("Enter");
          await tabTo(page, focused => focused.label.startsWith(t("Accept card: {{question}}", { question: "" })), "Accept");
          await page.keyboard.press("Enter");
          await expect(dialog.getByRole("status").filter({ hasText: copy.accepted })).toBeVisible();
          // "Missed units become Tarjetas through Accept": the card is in the vault's Glass journal, with the missed text.
          await expect.poll(async () => (await journal(folder)).includes(needle)).toBe(true);
        });
        await expect(grade).toBeVisible();
      } else {
        await page.keyboard.type(rest);
        await page.keyboard.press("Enter");
        await expect(grade).toBeVisible();
      }
      await next();
      await expect(grade).toHaveCount(0);
    }
    // Both grades were staged from the fixture, or the proof above did not run.
    await check("the ladder offered a numeric line and a second line", async () => assert.deepEqual({ partial, missed }, { partial: true, missed: true }));
    await check("Escape closes the dialog and returns focus to the Fold actions disclosure", async () => {
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await expect(page.locator(".fold-actions-toggle")).toBeFocused();
      await expect(fold(page, t)).toBeVisible();
    });
  });
  // Recall writes cards to Glass, never to the Markdown.
  await check("the note on disk is untouched", async () => assert.equal(await onDisk(folder), note));
}

await runProof(SUITE, [
  { id: "condensacion", stage, drive: condensacion },
  { id: "tu-pliegue", stage, drive: tuPliegue },
  { id: "pliegue-de-memoria", stage, drive: memoria },
]);
