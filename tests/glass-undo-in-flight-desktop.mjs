// Undo and Redo pressed while a page's ink loads, a page cutout is captured or a mark is still being saved keep the order the steps were made in.
import assert from "node:assert/strict";
import { expect as playwrightExpect } from "playwright/test";
import { ceiling } from "./app-readiness.mjs";
import { closeElectron } from "./desktop-window.mjs";
import { launch, rich, settle } from "./fold-desktop.mjs";
import { useTool } from "./glass-tray.mjs";
import { closeView, openView, viewWord } from "./shell-views.mjs";

const expect = playwrightExpect.configure({ timeout: ceiling });
const first = "Recall the answer before looking it up", second = "Leave a day before the next review";
const doc = "slow ward.md";
const lines = ["The first stroke goes under this line.", "The second stroke goes under this line.", "The third stroke goes under this line."];
const { app, page, errors } = await launch("en", { [doc]: `# Undo in flight\n\n${first}, then check it.\n\n${second} of the same page.\n\n${lines.join("\n\n")}\n\nThe scissors cut this paragraph out of the page.\n` });

// Holds every matching call to the main process until `release`, as a slow disk or a busy compositor would.
async function hold(name, action, fail = false) {
  await app.evaluate(({ ipcMain }, { name, action, fail }) => {
    const channel = `document:${name}`, original = ipcMain._invokeHandlers.get(channel);
    const gate = Promise.withResolvers();
    globalThis.heldCalls = 0;
    globalThis.releaseCalls = () => { ipcMain._invokeHandlers.set(channel, original); gate.resolve(); };
    ipcMain._invokeHandlers.set(channel, async (event, ...args) => {
      if (action && !args.some(value => value?.action === action)) return original(event, ...args);
      globalThis.heldCalls += 1;
      await gate.promise;
      if (fail) throw new Error("The capture came back empty.");
      return original(event, ...args);
    });
  }, { name, action, fail });
  return {
    reached: () => expect.poll(() => app.evaluate(() => globalThis.heldCalls), { message: `${name} is on its way` }).toBeGreaterThan(0),
    release: () => app.evaluate(() => globalThis.releaseCalls()),
  };
}

const highlights = () => page.evaluate(async doc => (await window.desktop.readingStore(doc, { action: "list", types: ["mark"] })).value
  .filter(item => item.type === "mark" && !item.deleted).map(item => item.anchor.quote), doc);
// What the note's Glass journal holds; with Draw open the page has to show the same.
const screen = async () => {
  const { kept, drawn } = await page.evaluate(async note => {
    const { magnets } = (await window.desktop.glass({ note, action: "list" })).value;
    const kept = { ink: magnets.filter(item => item.fields.kind === "ink").length, cutouts: magnets.filter(item => item.fields.kind === "cutout").length };
    const drawn = document.querySelector('.glass-layer[data-glass="on"]') ? {
      ink: new Set([...document.querySelectorAll(".glass-ink path[data-ink]")].map(node => node.dataset.ink)).size,
      cutouts: document.querySelectorAll(".glass-cutout").length,
    } : kept;
    return { kept, drawn };
  }, doc);
  return { ...drawn, highlights: await highlights(), ...(JSON.stringify(kept) === JSON.stringify(drawn) ? {} : { kept }) };
};
const shows = (want, message) => expect.poll(screen, { message }).toEqual({ cutouts: 0, ...want });
const undo = () => page.keyboard.press("ControlOrMeta+z"), redo = () => page.keyboard.press("ControlOrMeta+Shift+z");
const closeViews = async () => {
  for (const id of ["draw", "study", "layers"]) if (await viewWord(page, id).getAttribute("aria-pressed") === "true") await closeView(page, id);
  await expect(rich(page)).toHaveAttribute("contenteditable", "true");
};
async function draw(line) {
  await expect(page.locator(".glass-layer")).toHaveAttribute("data-glass", "on");
  const box = await rich(page).getByText(line).boundingBox();
  // P puts a pen that is already in the hand away.
  if (await page.locator('[data-glass-tool="ink"]').getAttribute("aria-pressed") !== "true") await page.keyboard.press("p");
  await page.mouse.move(box.x + 20, box.y + 6);
  await page.mouse.down();
  await page.mouse.move(box.x + 220, box.y + 12, { steps: 8 });
  await page.mouse.up();
}
async function highlight(phrase) {
  const box = await rich(page).evaluate((root, phrase) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const at = node.data.indexOf(phrase);
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(node, at); range.setEnd(node, at + phrase.length);
      const { left, top, width, height } = range.getBoundingClientRect();
      return { left, y: top + height / 2, right: left + width };
    }
    throw new Error(`no ${phrase}`);
  }, phrase);
  await page.mouse.move(box.left + 0.5, box.y);
  await page.mouse.down();
  await page.mouse.move(box.right - 0.5, box.y, { steps: 6 });
  await page.mouse.up();
  await expect(page.locator(".layers-selection")).toBeVisible();
  await page.keyboard.press("1");
}
async function cut() {
  const box = await rich(page).getByText("The scissors cut this paragraph").boundingBox();
  await useTool(page, '[data-glass-tool="cutout"]');
  await page.mouse.move(box.x + 4, box.y + 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 260, box.y + box.height - 2, { steps: 8 });
  await page.mouse.up();
}
// Presses land while the held call has not answered: nothing older may move meanwhile.
async function pressed(press, times = 1) {
  for (let count = 0; count < times; count += 1) await press();
  await settle(page);
}

try {
  await openView(page, "draw");
  await draw(lines[0]);
  await shows({ ink: 1, highlights: [] }, "the first stroke");
  await openView(page, "study");
  await page.waitForFunction(() => document.documentElement.dataset.studySelection === "ready");
  await highlight(first);
  await shows({ ink: 1, highlights: [first] }, "then a highlight");
  await openView(page, "draw");
  await draw(lines[1]);
  await shows({ ink: 2, highlights: [first] }, "then the second stroke");

  // Undo while the ink loads.
  await closeViews();
  let slow = await hold("glass", "list");
  await openView(page, "draw");
  await slow.reached();
  await pressed(undo);
  assert.deepEqual(await highlights(), [first], "Undo waits for the ink instead of taking the highlight behind it");
  await slow.release();
  await shows({ ink: 1, highlights: [first] }, "Undo took the second stroke");

  // Redo while the ink loads.
  await pressed(undo, 2);
  await shows({ ink: 0, highlights: [] }, "every step is taken back");
  await closeViews();
  slow = await hold("glass", "list");
  await openView(page, "draw");
  await slow.reached();
  await pressed(redo);
  assert.deepEqual(await highlights(), [], "Redo waits for the ink instead of putting the highlight back first");
  await slow.release();
  await shows({ ink: 1, highlights: [] }, "Redo put the first stroke back");
  await redo();
  await shows({ ink: 1, highlights: [first] }, "then the highlight");

  // A mark made while the ink loads.
  await closeViews();
  slow = await hold("glass", "list");
  await openView(page, "draw");
  await slow.reached();
  await draw(lines[2]);
  await settle(page);
  await slow.release();
  await shows({ ink: 2, highlights: [first] }, "the stroke is drawn");
  await undo();
  await shows({ ink: 1, highlights: [first] }, "Undo takes that stroke, not the highlight before it");
  await redo();
  await shows({ ink: 2, highlights: [first] }, "and Redo puts it back");
  await undo();
  await shows({ ink: 1, highlights: [first] }, "one step per press");

  // Undo while a cutout is captured.
  slow = await hold("captureRegion");
  await cut();
  await slow.reached();
  await pressed(undo);
  assert.deepEqual(await highlights(), [first], "Undo waits for the cutout instead of taking the highlight behind it");
  await slow.release();
  await shows({ ink: 1, highlights: [first] }, "Undo took the cutout");
  await redo();
  await shows({ ink: 1, cutouts: 1, highlights: [first] }, "Redo puts the cutout back");
  await undo();
  await shows({ ink: 1, highlights: [first] }, "one step per press");

  // Undo of a cutout whose capture fails.
  slow = await hold("captureRegion", undefined, true);
  await cut();
  await slow.reached();
  await pressed(undo);
  await slow.release();
  await expect(page.locator(".glass-cutout")).toHaveCount(0);
  await settle(page);
  await shows({ ink: 1, highlights: [first] }, "nothing older goes");

  // Undo while a stroke is saved.
  slow = await hold("glass", "add");
  await draw(lines[2]);
  await slow.reached();
  await pressed(undo);
  assert.deepEqual(await highlights(), [first], "Undo waits for the stroke");
  await slow.release();
  await shows({ ink: 1, highlights: [first] }, "Undo took the stroke");

  // Draw closed while a stroke is saved.
  slow = await hold("glass", "add");
  await draw(lines[2]);
  await slow.reached();
  await closeView(page, "draw");
  await slow.release();
  await shows({ ink: 2, highlights: [first] }, "the stroke lands after Draw closed");
  await openView(page, "draw");
  await shows({ ink: 2, highlights: [first] }, "Draw shows it again");
  await undo();
  await shows({ ink: 1, highlights: [first] }, "Undo takes that stroke, not the highlight before it");

  // Undo while a picture is read.
  await page.evaluate(() => {
    const original = Blob.prototype.arrayBuffer, gate = Promise.withResolvers();
    globalThis.readPicture = () => { Blob.prototype.arrayBuffer = original; gate.resolve(); };
    Blob.prototype.arrayBuffer = async function () { await gate.promise; return original.call(this); };
  });
  await page.locator("[data-glass-file]").setInputFiles({ name: "ward.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64") });
  await pressed(undo);
  assert.deepEqual(await highlights(), [first], "Undo waits for the picture");
  await page.evaluate(() => globalThis.readPicture());
  await shows({ ink: 1, highlights: [first] }, "Undo took the picture");
  await redo();
  await expect(page.locator(".glass-image")).toHaveCount(1);
  await undo();
  await expect(page.locator(".glass-image")).toHaveCount(0);

  // Undo while a highlight is saved.
  await draw(lines[2]);
  await shows({ ink: 2, highlights: [first] }, "a stroke is the newest step");
  await openView(page, "study");
  await page.waitForFunction(() => document.documentElement.dataset.studySelection === "ready");
  slow = await hold("readingStore", "put");
  await highlight(second);
  await slow.reached();
  await pressed(undo);
  await slow.release();
  await shows({ ink: 2, highlights: [first] }, "Undo took the new highlight, not the stroke");

  // Cutout with nothing recorded.
  await page.reload();
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
  await openView(page, "draw");
  await shows({ ink: 2, highlights: [first] }, "the note opens again with its marks");
  slow = await hold("captureRegion");
  await cut();
  await slow.reached();
  await pressed(undo);
  await slow.release();
  await shows({ ink: 2, highlights: [first] }, "Undo took the cutout, not the ink from before");
  await redo();
  await shows({ ink: 2, cutouts: 1, highlights: [first] }, "Redo puts it back");

  assert.deepEqual(errors, []);
  console.log("PASS: Undo and Redo keep the order the steps were made in while ink loads, a cutout is captured and marks are saved");
} finally {
  await app.evaluate(() => globalThis.releaseCalls?.()).catch(() => {});
  await closeElectron(app);
}
