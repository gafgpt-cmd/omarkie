import assert from "node:assert/strict";
import { expect } from "playwright/test";
import { closeFold, fold, launch, learning, openFold, rich, settle, stop, watchMotion } from "./fold-desktop.mjs";
import { closeElectron } from "./desktop-window.mjs";

// Fold modes: a range collapse folds what lies between two picked passages (R, Shift+click, two-finger pinch) under a
// seam that tells its Takeaway or Key lines and opens on Enter, click or pinch apart; Marks keeps only marked passages,
// Hits only the passages with the search, and pinching one apart brings back its neighbours alone.
const subjects = ["the interscalene block", "the phrenic nerve sparing approach", "the supraclavicular block", "the infraclavicular block",
  "the axillary block", "the phrenic palsy after a block", "the local anaesthetic dose", "the follow-up on the ward"];
const paragraph = (subject, n) => `Paragraph ${n} is about ${subject}. It names the landmarks and the needle path in plain words. It gives the volume, the dose and the usual risk. It tells what to watch after the block, and when to call for help.`;
const note = `# Brachial plexus blocks\n\n${subjects.map((subject, at) => paragraph(subject, at + 1)).join("\n\n")}\n`;
// Paragraph n sits on line 1 + 2n, under the title on line 1.
const line = n => 1 + 2 * n;
const unit = (page, n) => page.locator(`.fold-unit[data-line="${line(n)}"]`);
const seams = page => page.locator(".fold-seam");
// Paragraph numbers the page shows (the title is 0).
const shown = page => page.evaluate(() => [...document.querySelectorAll(".fold-document > .fold-unit:not(.fold-off, .fold-squeezed)")]
  .map(root => (Number(root.dataset.line) - 1) / 2));
const all = [0, 1, 2, 3, 4, 5, 6, 7, 8];

async function touch(page, cdp, type, points) {
  await cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
}
// Two fingers from `from` to `to` (pairs of points), in steps, then lifted.
async function pinch(page, cdp, from, to) {
  await touch(page, cdp, "touchStart", from);
  for (let step = 1; step <= 4; step++) {
    const at = step / 4;
    await touch(page, cdp, "touchMove", from.map(([x, y], k) => [x + (to[k][0] - x) * at, y + (to[k][1] - y) * at]));
  }
  await touch(page, cdp, "touchEnd", []);
  await settle(page);
}
const centre = async locator => { const box = await locator.boundingBox(); return [box.x + box.width / 2, box.y + box.height / 2]; };

async function collapseWithR(page, t, a, b) {
  await unit(page, a).focus();
  await page.keyboard.press("r");
  await expect(unit(page, a)).toHaveAttribute("data-fold-picked", "");
  await expect(page.getByRole("status").filter({ hasText: t("Passage picked · pick another with R or Shift+click to fold what lies between · Esc cancels") })).toBeVisible();
  await unit(page, b).focus();
  await page.keyboard.press("r");
  await expect(unit(page, a)).not.toHaveAttribute("data-fold-picked", "");
}

let { app, page, errors, t } = await launch("en", { "plexus.md": note });
try {
  // Glass on, so a passage can be highlighted from the keyboard.
  await page.evaluate(() => window.desktop.glassState({ action: "write", visible: true }));
  await page.reload();
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
  await learning(page, t);
  // The editor's search is the Hits mode's first query.
  await rich(page).focus();
  await page.keyboard.press("Control+f");
  await page.getByRole("textbox", { name: t("查找内容"), exact: true }).fill("phrenic");
  await page.keyboard.press("Escape");
  await openFold(page, t);
  await stop(page, "1", "full");
  await settle(page);
  assert.deepEqual(await shown(page), all);

  // Range collapse from the keyboard: R on two passages folds what lies between under one seam.
  await collapseWithR(page, t, 2, 5);
  await expect(seams(page)).toHaveCount(1);
  assert.deepEqual(await shown(page), [0, 1, 2, 5, 6, 7, 8]);
  const seam = seams(page).first();
  await expect(seam.locator(".fold-seam-count")).toHaveText(t("~{{n}} ¶ folded", { n: 2 }));
  await expect(seam.locator(".fold-seam-level")).toHaveText(new RegExp(`^(${t("Takeaway")}|${t("Key")})$`));
  await expect(seam.locator(".fold-seam-text")).toContainText(/supraclavicular|infraclavicular/);
  await expect(seam).toHaveAttribute("title", t("Unfold these passages · Enter"));
  // Arrow keys walk the seam like a line; Enter opens it and lands on the first passage it held.
  await unit(page, 2).focus();
  await page.keyboard.press("ArrowDown");
  await expect(seam).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(seams(page)).toHaveCount(0);
  assert.deepEqual(await shown(page), all);
  await expect(unit(page, 3)).toBeFocused();

  // Neighbours have nothing between them: a notice, nothing folds.
  await collapseWithR(page, t, 3, 4);
  await expect(page.getByText(t("Nothing lies between these passages"))).toBeVisible();
  await expect(seams(page)).toHaveCount(0);
  // Esc lets go of a picked passage first; the fold stays open.
  await unit(page, 1).focus();
  await page.keyboard.press("r");
  await expect(unit(page, 1)).toHaveAttribute("data-fold-picked", "");
  await page.keyboard.press("Escape");
  await expect(unit(page, 1)).not.toHaveAttribute("data-fold-picked", "");
  await expect(fold(page, t)).toBeVisible();

  // Mouse: Shift+click two passages; a click on the seam opens it.
  await unit(page, 1).click({ modifiers: ["Shift"] });
  await unit(page, 4).click({ modifiers: ["Shift"] });
  await expect(seams(page)).toHaveCount(1);
  assert.deepEqual(await shown(page), [0, 1, 4, 5, 6, 7, 8]);
  await seams(page).first().click();
  await expect(seams(page)).toHaveCount(0);

  // Touch: two fingers on two passages pinching in fold what lies between; spreading on the seam opens it.
  const cdp = await page.context().newCDPSession(page);
  await page.evaluate(() => { document.querySelector(".fold-scroller").scrollTop = 0; });
  const [one, four] = [await centre(unit(page, 1)), await centre(unit(page, 4))];
  const middle = (one[1] + four[1]) / 2;
  await pinch(page, cdp, [one, four], [[one[0], middle - 20], [four[0], middle + 20]]);
  await expect(seams(page)).toHaveCount(1);
  assert.deepEqual(await shown(page), [0, 1, 4, 5, 6, 7, 8]);
  const [x, y] = await centre(seams(page).first());
  await pinch(page, cdp, [[x - 10, y], [x + 10, y]], [[x - 60, y], [x + 60, y]]);
  await expect(seams(page)).toHaveCount(0);
  assert.deepEqual(await shown(page), all);

  // Reduced motion: a collapse crossfades the page, no word glides.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await unit(page, 1).focus();
  await page.keyboard.press("r");
  await unit(page, 3).focus();
  const calm = watchMotion(page);
  await page.keyboard.press("r");
  assert.equal((await calm).words, 0, "no word glides under reduced motion");
  await expect(seams(page)).toHaveCount(1);
  await page.emulateMedia({ reducedMotion: null });
  await seams(page).first().focus();
  await page.keyboard.press("Enter");
  await expect(seams(page)).toHaveCount(0);

  // Marks: nothing marked, nothing to keep. Highlight one passage, then M keeps it alone.
  const marks = page.locator('.fold-mode[data-mode="marks"]'), hits = page.locator('.fold-mode[data-mode="hits"]');
  await expect(marks).toBeDisabled();
  await expect(marks).toHaveAttribute("title", t("Keep only marked passages · M"));
  await unit(page, 4).focus();
  await page.keyboard.press("h");
  await expect(page.getByRole("button", { name: t("Highlight: {{colour}}", { colour: t("yellow") }), exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("status").filter({ hasText: t("Highlight added") })).toBeVisible();
  await expect(marks).toBeEnabled();
  await unit(page, 4).focus();
  await page.keyboard.press("m");
  await expect(marks).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("status").filter({ hasText: t("{{n}} marked passages", { n: 1 }) })).toBeVisible();
  await expect.poll(() => shown(page)).toEqual([4]);
  await expect(seams(page)).toHaveCount(2);
  // + on the kept passage brings back only its neighbours.
  await unit(page, 4).focus();
  await page.keyboard.press("+");
  await expect.poll(() => shown(page)).toEqual([3, 4, 5]);
  await expect(seams(page)).toHaveCount(2);
  // Esc leaves the mode, not the fold.
  await page.keyboard.press("Escape");
  await expect(marks).toHaveAttribute("aria-pressed", "false");
  await expect.poll(() => shown(page)).toEqual(all);
  await expect(fold(page, t)).toBeVisible();

  // Squeezing away a unit with an open peek drops the peek and keeps focus inside FoldView across a paint frame so Esc leaves the mode directly.
  await page.mouse.move(0, 0);
  await unit(page, 2).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".fold-peek")).toHaveCount(1);
  await expect(page.locator(".fold-grip")).toHaveCount(1);
  await page.keyboard.press("m");
  await expect(marks).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".fold-peek")).toHaveCount(0);
  await expect(page.locator(".fold-grip")).toHaveCount(0);
  await settle(page);
  await page.keyboard.press("Escape");
  await expect(marks).toHaveAttribute("aria-pressed", "false");
  await expect.poll(() => shown(page)).toEqual(all);
  // Leaving a mode while a seam is focused keeps focus inside FoldView so shortcuts keep working; M also toggles from a seam.
  await page.keyboard.press("m");
  await expect(seams(page)).toHaveCount(2);
  await seams(page).first().focus();
  await page.keyboard.press("Escape");
  await settle(page);
  await expect(marks).toHaveAttribute("aria-pressed", "false");
  assert.equal(await page.evaluate(() => !!document.querySelector(".fold-view")?.contains(document.activeElement)), true);
  await page.keyboard.press("m");
  await expect(seams(page)).toHaveCount(2);
  await seams(page).first().focus();
  await page.keyboard.press("m");
  await settle(page);
  await expect(marks).toHaveAttribute("aria-pressed", "false");
  await expect.poll(() => shown(page)).toEqual(all);
  assert.equal(await page.evaluate(() => !!document.querySelector(".fold-view")?.contains(document.activeElement)), true);

  // Entering Marks or Hits drops a pending range pick so mode status and the Hits input show immediately.
  await unit(page, 2).focus();
  await page.keyboard.press("r");
  await expect(unit(page, 2)).toHaveAttribute("data-fold-picked", "");
  await page.keyboard.press("m");
  await expect(unit(page, 2)).not.toHaveAttribute("data-fold-picked", "");
  await expect(marks).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("status").filter({ hasText: t("{{n}} marked passages", { n: 1 }) })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(marks).toHaveAttribute("aria-pressed", "false");

  // Hits: / opens the mode with the editor's search; only passages with it stay, the hits highlighted on the page.
  await unit(page, 2).focus();
  await page.keyboard.press("r");
  await expect(unit(page, 2)).toHaveAttribute("data-fold-picked", "");
  await page.keyboard.press("/");
  await expect(unit(page, 2)).not.toHaveAttribute("data-fold-picked", "");
  await expect(hits).toHaveAttribute("aria-pressed", "true");
  const query = page.getByRole("searchbox", { name: t("Keep passages with"), exact: true });
  await expect(query).toBeFocused();
  await expect(query).toHaveValue("phrenic");
  await expect(page.getByRole("status").filter({ hasText: t("{{n}} passages with hits", { n: 2 }) })).toBeVisible();
  await expect.poll(() => shown(page)).toEqual([2, 6]);
  await expect.poll(() => page.evaluate(() => CSS.highlights.get("fold-hit")?.size ?? 0)).toBe(2);
  await query.fill("nothing like this");
  await expect(page.getByRole("status").filter({ hasText: t("No hits") })).toBeVisible();
  await expect.poll(() => shown(page)).toEqual(all);
  await query.fill("axillary");
  await expect.poll(() => shown(page)).toEqual([5]);
  await query.fill("PHRÉNIC");
  await expect.poll(() => shown(page)).toEqual([2, 6]);
  // Enter lands on the first hit.
  await page.keyboard.press("Enter");
  await expect(unit(page, 2)).toBeFocused();
  // Pinching one hit apart brings back its neighbours only.
  await settle(page);
  const [hx, hy] = await centre(unit(page, 2));
  await pinch(page, cdp, [[hx, hy - 8], [hx, hy + 8]], [[hx, hy - 60], [hx, hy + 60]]);
  await expect.poll(() => shown(page)).toEqual([1, 2, 3, 6]);
  // A seam in the mode opens its run and keeps it shown.
  await seams(page).last().focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => shown(page)).toEqual([1, 2, 3, 6, 7, 8]);
  // / again leaves the mode.
  await unit(page, 2).focus();
  await page.keyboard.press("/");
  await expect(hits).toHaveAttribute("aria-pressed", "false");
  await expect.poll(() => shown(page)).toEqual(all);
  await expect(seams(page)).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => CSS.highlights.has("fold-hit"))).toBe(false);

  // Corte blocks Shift+click range picks; Cómo creció disables Marks/Hits and /.
  await stop(page, "3", "key");
  await settle(page);
  await page.keyboard.press("c");
  await expect(page.locator(".fold-view")).toHaveAttribute("data-cut", "true");
  await unit(page, 1).click({ modifiers: ["Shift"] });
  await expect(unit(page, 1)).not.toHaveAttribute("data-fold-picked", "");
  await page.keyboard.press("Escape");
  await expect(page.locator(".fold-view")).not.toHaveAttribute("data-cut", "true");
  await page.keyboard.press("t");
  await expect(page.locator(".fold-growth-back")).toBeVisible();
  await expect(marks).toBeDisabled();
  await expect(hits).toBeDisabled();
  await page.keyboard.press("/");
  await expect(hits).toHaveAttribute("aria-pressed", "false");
  await page.locator(".fold-growth").press("Escape");
  await expect(hits).toBeEnabled();

  // At Key stop, searching a word Key drops on unmarked passages then expanding to Full refreshes CSS highlights.
  await stop(page, "3", "key");
  await settle(page);
  await page.keyboard.press("/");
  await query.fill("volume");
  await expect.poll(() => page.evaluate(() => CSS.highlights.get("fold-hit")?.size ?? 0)).toBe(1);
  await page.keyboard.press("Enter");
  await stop(page, "1", "full");
  await expect.poll(() => page.evaluate(() => CSS.highlights.get("fold-hit")?.size ?? 0)).toBe(8);
  await page.keyboard.press("Escape");
  await expect(hits).toHaveAttribute("aria-pressed", "false");

  // Switching stops clears a pending range pick; at Takeaway stop, Hits and + override .fold-off on kept hits and opened neighbours; Topic leaves to Key on /.
  await unit(page, 2).focus();
  await page.keyboard.press("r");
  await expect(unit(page, 2)).toHaveAttribute("data-fold-picked", "");
  await stop(page, "4", "takeaway");
  await expect(unit(page, 2)).not.toHaveAttribute("data-fold-picked", "");
  await settle(page);
  await page.keyboard.press("/");
  await query.fill("phrenic");
  await expect.poll(() => shown(page)).toEqual([2, 6]);
  await expect.poll(() => page.evaluate(() => CSS.highlights.get("fold-hit")?.size ?? 0)).toBe(2);
  await page.keyboard.press("Enter");
  await expect(unit(page, 2)).toBeFocused();
  await page.keyboard.press("+");
  await expect.poll(() => shown(page)).toEqual([1, 2, 3, 6]);
  const visibleWords = () => unit(page, 2).locator(".fold-w:not(.fold-off)").count();
  const fullWords = await visibleWords();
  const wheelUnit = async delta => { const [x, y] = await centre(unit(page, 2)); await page.mouse.move(x, y); await page.mouse.wheel(0, delta); };
  await page.keyboard.down("Control");
  await wheelUnit(60);
  await wheelUnit(60);
  await settle(page);
  const tightWords = await visibleWords();
  assert.ok(tightWords > 0 && tightWords < fullWords);
  await wheelUnit(60);
  await wheelUnit(60);
  await settle(page);
  assert.equal(await visibleWords(), tightWords);
  await expect.poll(() => shown(page)).toEqual([1, 2, 3, 6]);
  await wheelUnit(-60);
  await wheelUnit(-60);
  await page.keyboard.up("Control");
  await expect.poll(visibleWords).toBe(fullWords);
  await page.keyboard.press("Escape");
  await expect(hits).toHaveAttribute("aria-pressed", "false");
  await stop(page, "5", "topic");
  await expect(page.locator(".fold-topic")).toBeVisible();
  await page.keyboard.press("/");
  await expect(page.locator(".fold-topic")).toHaveCount(0);
  await expect(fold(page, t)).toHaveAttribute("data-stop", "key");
  await expect(hits).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => shown(page)).toEqual([2, 6]);
  await page.keyboard.press("Escape");

  await closeFold(page);
  await expect(fold(page, t)).toHaveCount(0);
  assert.deepEqual(errors, []);
} finally { await closeElectron(app); }

// Spanish: the modes and the seam speak Spanish.
({ app, page, errors, t } = await launch("es", { "plexus.md": note }));
try {
  await learning(page, t);
  await openFold(page, t);
  await stop(page, "1", "full");
  await expect(page.locator('.fold-mode[data-mode="marks"]')).toHaveText("MarcasM");
  await expect(page.locator('.fold-mode[data-mode="hits"]')).toHaveAttribute("title", "Conservar solo las coincidencias · /");
  await collapseWithR(page, t, 1, 4);
  await expect(seams(page).first().locator(".fold-seam-count")).toHaveText("~2 ¶ plegados");
  await page.locator(".fold-document").focus();
  await page.keyboard.press("/");
  await expect(page.getByRole("searchbox", { name: "Conservar pasajes con", exact: true })).toBeFocused();
  await expect(page.getByRole("status").filter({ hasText: "Escribe para conservar solo los pasajes con coincidencias" })).toBeVisible();
  assert.deepEqual(errors, []);
} finally { await closeElectron(app); }
console.log("PASS: Fold modes: range collapse by R, Shift+click and pinch, seam with Takeaway/Key text opening on Enter, click and pinch apart, reduced motion, Marks and Hits keep only their passages, a hit's neighbours on + and pinch apart, editor search seeds Hits, EN/ES.");
