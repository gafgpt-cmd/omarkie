// Guards the highlights' Undo steps when every study view is closed: the newest step still goes first once a view opens again.
import assert from "node:assert/strict";
import path from "node:path";
import { expect as playwrightExpect } from "playwright/test";
import { ceiling } from "./app-readiness.mjs";
import { closeElectron } from "./desktop-window.mjs";
import { launch, rich, settle } from "./fold-desktop.mjs";
import { closeView, openView, viewWord } from "./shell-views.mjs";

const expect = playwrightExpect.configure({ timeout: ceiling });
const first = "Recall the answer before looking it up", second = "Leave a day before the next review";
const note = `# Undo after closing\n\n${first}, then check it.\n\n${second} of the same page.\n\nThe last paragraph takes the ink stroke.\n`;
const { app, page, errors } = await launch("en", { "ward.md": note });
const shot = async name => { if (process.env.OMARKIE_QA_DIR) { await settle(page); await page.screenshot({ path: path.join(process.env.OMARKIE_QA_DIR, `${name}.png`) }); } };

try {
  const screen = () => page.evaluate(async () => ({
    ink: new Set([...document.querySelectorAll(".glass-ink path[data-ink]")].map(node => node.dataset.ink)).size,
    highlights: (await window.desktop.readingStore("ward.md", { action: "list", types: ["mark"] })).value.filter(item => item.type === "mark" && !item.deleted).map(item => item.anchor.quote),
  }));
  const shows = (want, message) => expect.poll(screen, { message }).toEqual(want);
  const closeViews = async () => { for (const id of ["draw", "study", "layers"]) if (await viewWord(page, id).getAttribute("aria-pressed") === "true") await closeView(page, id); await expect(rich(page)).toHaveAttribute("contenteditable", "true"); };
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
    await expect(page.locator(".layers-selection")).toHaveCount(0);
  }

  // Ink first, then two highlights: the order Undo has to follow back.
  await openView(page, "draw");
  await expect(page.locator(".glass-layer")).toHaveAttribute("data-glass", "on");
  const line = await rich(page).getByText("The last paragraph takes the ink stroke.").boundingBox();
  await page.keyboard.press("p");
  await page.mouse.move(line.x + 20, line.y + 6);
  await page.mouse.down();
  await page.mouse.move(line.x + 220, line.y + 12, { steps: 8 });
  await page.mouse.up();
  await shows({ ink: 1, highlights: [] }, "the stroke is drawn");
  await openView(page, "study");
  await page.waitForFunction(() => document.documentElement.dataset.studySelection === "ready");
  await highlight(first);
  await expect.poll(async () => (await screen()).highlights).toEqual([first]);
  await highlight(second);
  await expect.poll(async () => (await screen()).highlights).toEqual([first, second]);

  await closeViews();
  await shot("views-closed");
  await openView(page, "draw");
  await shows({ ink: 1, highlights: [first, second] }, "the page is as it was left");
  await page.keyboard.press("ControlOrMeta+z");
  await shows({ ink: 1, highlights: [first] }, "Undo takes back the newest highlight, not the ink");
  await shot("undo-after-closing");
  await page.keyboard.press("ControlOrMeta+z");
  await shows({ ink: 1, highlights: [] }, "then the highlight before it");
  await page.keyboard.press("ControlOrMeta+z");
  await shows({ ink: 0, highlights: [] }, "and the ink last");
  // The steps taken back wait for Redo in the same way.
  await closeViews();
  await openView(page, "draw");
  for (const want of [{ ink: 1, highlights: [] }, { ink: 1, highlights: [first] }, { ink: 1, highlights: [first, second] }]) {
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await shows(want, "Redo puts them back in the order they were made");
  }
  assert.deepEqual(errors, []);
  console.log("PASS: closing every study view keeps each highlight's Undo and Redo in its place");
} finally {
  await closeElectron(app);
}
