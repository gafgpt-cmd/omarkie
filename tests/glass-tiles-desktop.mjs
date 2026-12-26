import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect } from "playwright/test";
import { fold, launch, learning, openFold, settle, stop, theme } from "./fold-desktop.mjs";
import { readWork, stableHost, watchWork } from "./frame-cadence.mjs";
import { closeElectron } from "./desktop-window.mjs";
import { useTool } from "./glass-tray.mjs";

// Glass tiles: clear panes over every block, shaped in place, riding Fold's levels.
const ward = await readFile(fileURLToPath(new URL("./fixtures/fold/01-adhf-ward-guide/input.md", import.meta.url)), "utf8");
const lines = ward.split("\n"), lineOf = start => lines.findIndex(line => line.startsWith(start)) + 1;
const DEFINITION = lineOf("Acute decompensated heart failure is"), ASSESSMENT = lineOf("Assess perfusion");
const COMMIT_BUDGET = 250;
const evidence = process.env.OMARKIE_QA_DIR ?? await mkdtemp(path.join(os.tmpdir(), "omarkie-glass-tiles-shots-"));
await mkdir(evidence, { recursive: true });

const scroller = ".writing-area > .document-editor:not([hidden]) .rich-scroller:not([hidden])";
const tile = (page, line) => page.locator(`.glass-tile[data-tile="${line}"]`);
const headings = line => {
  const path = [];
  for (const text of lines.slice(0, line - 1)) {
    const match = /^(#+)\s+(.*)$/.exec(text);
    if (match) { path.length = match[1].length - 1; path.push(match[2]); }
  }
  return path.filter(Boolean);
};
const anchor = line => ({ version: 2, landmarks: [{ kind: "block", block: lines[line - 1], headings: headings(line), line }] });
const magnets = page => page.evaluate(async () => (await window.desktop.glass({ note: "ward.md", action: "list" })).value?.magnets ?? []);
const tileMagnet = async page => (await magnets(page)).find(magnet => !magnet.deleted && magnet.fields?.kind === "tile")?.fields;
const shot = async (locator, name) => { await settle(locator.page()); await locator.screenshot({ path: path.join(evidence, `${name}.png`) }); };

// Renderer CPU while the page scrolls down and back: the cost tiles add, against the same page with Glass off.
async function scrollWork(page) {
  await page.locator(scroller).evaluate(element => { element.scrollTop = 0; });
  await page.locator(scroller).hover({ position: { x: 300, y: 300 } });
  await settle(page);
  await watchWork(page);
  for (const delta of [...Array(14).fill(140), ...Array(14).fill(-140)]) {
    await page.mouse.wheel(0, delta);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve())));
  }
  await settle(page);
  const { longTasks } = await readWork(page);
  return { total: longTasks.reduce((sum, task) => sum + task.cpu, 0), longest: Math.max(...longTasks.map(task => task.cpu)) };
}

const { app, page, errors, t } = await launch("en", { "ward.md": ward });
try {
  await learning(page, t);
  const off = await scrollWork(page);

  await page.evaluate(async fields => {
    await window.desktop.glassState({ action: "write", visible: true });
    const reply = await window.desktop.glass({ note: "ward.md", action: "add", magnet: "sticky-1", fields });
    if (!reply?.ok) throw new Error(reply?.error ?? "seed failed");
  }, { kind: "sticky", text: "Weigh daily", color: "yellow", x: 40, y: 4, w: 160, h: 90, anchor: anchor(DEFINITION) });
  await page.reload();
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
  await learning(page, t);
  await expect(page.locator(".glass-layer")).toHaveAttribute("data-glass", "on");
  await expect(page.locator('.glass-note[data-magnet="sticky-1"]')).toBeVisible();

  await expect(page.locator(".glass-tiles")).toHaveCount(0);
  const plain = await scrollWork(page);
  await useTool(page, "[data-glass-tiles]");
  await expect(page.locator(".glass-tiles")).toHaveAttribute("data-glass-tiles", "on");
  await expect(tile(page, DEFINITION)).toBeVisible();
  const look = await page.evaluate(selector => {
    const view = document.querySelector(selector).getBoundingClientRect();
    const tiles = [...document.querySelectorAll(".glass-tile")];
    return {
      count: tiles.length,
      blur: tiles.some(element => getComputedStyle(element).backdropFilter !== "none"),
      far: tiles.filter(element => { const box = element.getBoundingClientRect(); return box.bottom < view.top - 1300 || box.top > view.bottom + 1300; }).length,
      blocks: document.querySelectorAll(`${selector} .rich-document > [data-cid]`).length,
    };
  }, scroller);
  assert.ok(look.count >= 4, `tiles drawn: ${look.count}`);
  assert.equal(look.blur, false, "no tile blurs what is behind it");
  assert.equal(look.far, 0, "tiles far off screen are not drawn");
  assert.ok(look.count <= look.blocks, `one tile per block at most (${look.count} of ${look.blocks})`);
  // Scrolled to the end, the last blocks wear their tiles too.
  await page.locator(scroller).evaluate(element => { element.scrollTop = element.scrollHeight; });
  await expect.poll(() => page.evaluate(selector => {
    const view = document.querySelector(selector).getBoundingClientRect();
    return [...document.querySelectorAll(".glass-tile")].some(element => element.getBoundingClientRect().bottom > view.bottom - 160);
  }, scroller)).toBe(true);
  await page.locator(scroller).evaluate(element => { element.scrollTop = 0; });

  // Hover shines the one tile under the pointer; the page itself does not rerender.
  const definition = await tile(page, DEFINITION).boundingBox();
  await page.mouse.move(definition.x + definition.width / 2, definition.y + definition.height / 2);
  await expect(tile(page, DEFINITION)).toHaveAttribute("data-hot", "");
  await expect(page.locator(".glass-tile[data-hot]")).toHaveCount(1);
  assert.notEqual(await tile(page, DEFINITION).locator(".glass-tile-sheen").evaluate(element => getComputedStyle(element, "::before").transitionDuration), "0s");
  await shot(page.locator(scroller), "tiles-page-light");

  const on = await scrollWork(page);
  console.log(`scroll CPU: Glass off ${off.total.toFixed(0)} ms (longest ${off.longest.toFixed(0)}), tiles off ${plain.total.toFixed(0)} ms, tiles on ${on.total.toFixed(0)} ms (longest ${on.longest.toFixed(0)})`);
  assert.ok(on.longest <= Math.max(COMMIT_BUDGET, off.longest * 1.5), `tiles add a ${on.longest.toFixed(0)} ms task while scrolling`);
  if (stableHost()) {
    assert.ok(on.total <= plain.total * 3 + 150, `tiles cost ${on.total.toFixed(0)} ms vs ${plain.total.toFixed(0)} ms with tiles off`);
    assert.ok(on.total <= off.total * 3 + 150, `tiles cost ${on.total.toFixed(0)} ms vs ${off.total.toFixed(0)} ms with Glass off`);
  }
  await page.locator(scroller).evaluate(element => { element.scrollTop = 0; });

  // Move tiles: drag, size, turn, fuse; the shape persists as a tile magnet and the sticky rides its tile.
  await useTool(page, '[data-glass-tool="tile"]');
  await expect(page.locator(".glass-tiles")).toHaveAttribute("data-glass-tiles", "edit");
  const before = await page.locator('.glass-note[data-magnet="sticky-1"]').boundingBox(), start = await tile(page, DEFINITION).boundingBox();
  await page.mouse.move(start.x + 30, start.y + 10);
  await page.mouse.down();
  await page.mouse.move(start.x + 50, start.y + 25, { steps: 4 });
  await page.mouse.move(start.x + 70, start.y + 40, { steps: 4 });
  await page.mouse.up();
  await expect(tile(page, DEFINITION)).toHaveAttribute("data-selected", "true");
  await expect.poll(async () => { const fields = await tileMagnet(page); return fields && [fields.dx, fields.dy]; }).toEqual([40, 30]);
  await expect.poll(async () => {
    const after = await page.locator('.glass-note[data-magnet="sticky-1"]').boundingBox();
    return [Math.round(after.x - before.x), Math.round(after.y - before.y)];
  }).toEqual([40, 30]);

  const size = await tile(page, DEFINITION).locator(".glass-tile-size").boundingBox();
  await page.mouse.move(size.x + size.width / 2, size.y + size.height / 2);
  await page.mouse.down();
  await page.mouse.move(size.x + size.width / 2 + 30, size.y + size.height / 2 + 20, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => { const fields = await tileMagnet(page); return fields && [fields.dw, fields.dh]; }).toEqual([30, 20]);

  await tile(page, DEFINITION).focus();
  await page.keyboard.press("]");
  await page.keyboard.press("]");
  await expect.poll(async () => (await tileMagnet(page))?.rotate).toBe(6);
  await page.keyboard.press("f");
  await expect.poll(async () => (await tileMagnet(page))?.fuse).toBe(true);
  await expect.poll(() => tile(page, DEFINITION).getAttribute("data-tile-lines").then(Number)).toBeGreaterThan(1);
  await shot(page.locator(scroller), "tiles-page-shaped");

  // Back to plain: the tile magnet goes, the pane returns to its block.
  await page.locator('[data-tile-action="reset"]').click();
  await expect.poll(() => tileMagnet(page)).toBeUndefined();
  await page.keyboard.press("Escape");

  // Text dragged in from outside sticks to the tile it lands on.
  const target = await tile(page, ASSESSMENT).boundingBox();
  await page.locator(scroller).evaluate((element, point) => {
    const dataTransfer = new DataTransfer();
    dataTransfer.setData("text/plain", "Check lactate at 2 h");
    const over = new DragEvent("dragover", { bubbles: true, cancelable: true, clientX: point.x, clientY: point.y, dataTransfer });
    element.dispatchEvent(over);
    if (!over.defaultPrevented) throw new Error("the tile refused the text");
    element.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, clientX: point.x, clientY: point.y, dataTransfer }));
  }, { x: target.x + 60, y: target.y + target.height / 2 });
  await expect(page.locator(".glass-notice")).toHaveText("Stuck to the tile.");
  await expect.poll(async () => (await magnets(page)).some(magnet => magnet.fields?.kind === "sticky" && magnet.fields.text === "Check lactate at 2 h")).toBe(true);

  // Reduced motion: the sheen still shows, without a glide.
  await page.emulateMedia({ reducedMotion: "reduce" });
  const lit = await tile(page, DEFINITION).boundingBox();
  await page.mouse.move(lit.x + lit.width / 2, lit.y + lit.height / 2);
  await expect(tile(page, DEFINITION)).toHaveAttribute("data-hot", "");
  const still = await tile(page, DEFINITION).locator(".glass-tile-sheen").evaluate(element => {
    const style = getComputedStyle(element, "::before");
    return [style.opacity, style.transitionDuration];
  });
  assert.deepEqual(still, ["1", "0s"]);
  await page.emulateMedia({ reducedMotion: "no-preference" });

  // Fold: every unit wears a pane; units a stop folds away leave a count on the nearest shown line.
  await openFold(page, t);
  await expect(page.locator(".fold-view")).toHaveAttribute("data-tiles", "on");
  await stop(page, "4", "takeaway");
  await expect.poll(() => page.locator(".fold-unit[data-tile-hidden]").count()).toBeGreaterThan(0);
  const marker = await page.locator(".fold-unit[data-tile-hidden]").first().evaluate(unit => ({
    hidden: unit.classList.contains("fold-off"), text: getComputedStyle(unit, "::before").content, blur: getComputedStyle(unit, "::before").backdropFilter,
  }));
  assert.equal(marker.hidden, false, "the count sits on a shown line");
  assert.match(marker.text, /▾/u);
  assert.equal(marker.blur, "none");
  // Panes never cover a control: the level bar still answers its own point.
  const covered = await page.evaluate(() => {
    const bar = document.querySelector(".fold-bar"), box = bar.getBoundingClientRect();
    return bar.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
  });
  assert.equal(covered, true, "the level bar is on top of the panes");
  await shot(page.locator(".fold-view"), "tiles-fold-takeaway-light");

  // Stop switches stay under the commit gate with tiles on.
  await page.evaluate(() => performance.clearMeasures("omarkie:fold-commit"));
  for (const [key, name] of [["3", "key"], ["4", "takeaway"], ["1", "full"], ["5", "topic"], ["1", "full"]]) await stop(page, key, name);
  const commits = await page.evaluate(() => performance.getEntriesByName("omarkie:fold-commit").map(entry => entry.duration));
  console.log(`fold commits with tiles: ${commits.map(value => value.toFixed(1)).join(", ")} ms`);
  assert.ok(commits.length >= 3, `only ${commits.length} fold commits timed`);
  assert.ok(Math.max(...commits) <= COMMIT_BUDGET, `a stop change took ${Math.max(...commits).toFixed(1)} ms`);
  await expect(page.locator(".fold-unit[data-tile-hidden]")).toHaveCount(0);

  // A fold line dropped on another unit's tile pins its card there.
  const unit = line => page.locator(`.fold-unit[data-line="${line}"]`);
  await unit(DEFINITION).hover({ position: { x: 40, y: 8 } });
  await expect(page.locator(".fold-grip")).toBeVisible();
  await page.locator(".fold-grip").evaluate(grip => {
    window.omarkieDrag = new DataTransfer();
    grip.dispatchEvent(new DragEvent("dragstart", { bubbles: true, cancelable: true, dataTransfer: window.omarkieDrag }));
  });
  await expect(page.locator(".fold-view")).toHaveAttribute("data-dragging", "true");
  await unit(ASSESSMENT).evaluate(zone => {
    const dataTransfer = window.omarkieDrag;
    const over = new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer });
    zone.dispatchEvent(over);
    if (!over.defaultPrevented) throw new Error("the tile refused the fold line");
    zone.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer }));
    document.querySelector(".fold-grip")?.dispatchEvent(new DragEvent("dragend", { bubbles: true, dataTransfer }));
  });
  await expect(page.locator(".fold-sent")).toContainText(t("Card pinned beside line {{line}}", { line: ASSESSMENT }));

  await theme(page, t, "dark");
  await expect(fold(page, t)).toBeVisible();
  await stop(page, "3", "key");
  await shot(page.locator(".fold-view"), "tiles-fold-key-dark");
  assert.deepEqual(errors, []);
} finally { await closeElectron(app); }
console.log(`glass tiles: ok (shots in ${evidence})`);
