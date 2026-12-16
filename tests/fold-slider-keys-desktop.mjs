import assert from "node:assert/strict";
import { expect } from "playwright/test";
import { launch, learning, openFold, slider } from "./fold-desktop.mjs";
import { closeElectron } from "./desktop-window.mjs";

// Q18: arrow keys move the fold level from the slider and from the page, and the slider keeps focus while it moves.
// Q3: on a note of short paragraphs Brief keeps every word of Full, so it is hidden and every way of moving steps over it.
async function withFold(note, check) {
  const { app, page, errors, t } = await launch("en", { "plexus.md": note });
  try {
    await learning(page, t);
    await openFold(page, t);
    await check(page, page.locator(".fold-view"), slider(page, t));
    assert.deepEqual(errors, []);
  } finally {
    await closeElectron(app);
  }
}
async function clickFirst(page, level) {
  const box = await level.boundingBox();
  await page.mouse.click(box.x + 2, box.y + box.height / 2);
  await expect(level).toHaveAttribute("aria-valuenow", "1");
  await expect(level).toBeFocused();
}
const long = n => `Paragraph ${n} explains the block in plain words. It names the nerve, the dose and the risk. It tells what to watch after the block, and when to call for help. It closes with the follow-up plan for the ward team.`;
const short = n => `Short paragraph ${n} names the nerve, the dose, the volume and the usual risk of the block in plain clinical words for the ward team. It says when to call for help.`;
const note = paragraph => `# Brachial plexus\n\n${[1, 2, 3, 4, 5, 6].map(paragraph).join("\n\n")}\n`;

await withFold(note(long), async (page, view, level) => {
  await expect(page.locator('.fold-stop[data-stop="brief"]')).toBeVisible();
  await clickFirst(page, level);
  for (const [key, value] of [["ArrowRight", 2], ["ArrowRight", 3], ["ArrowLeft", 2]]) {
    await page.keyboard.press(key);
    await expect(level).toHaveAttribute("aria-valuenow", String(value));
    await expect(level).toBeFocused();
  }
  // From the page: left and right step the level like [ and ].
  await page.locator(".fold-document").focus();
  const before = await view.getAttribute("data-stop");
  await page.keyboard.press("ArrowRight");
  await expect(view).not.toHaveAttribute("data-stop", before);
  await page.keyboard.press("ArrowLeft");
  await expect(view).toHaveAttribute("data-stop", before);
});

await withFold(note(short), async (page, view, level) => {
  await expect(page.locator('.fold-stop[data-stop="brief"]')).toBeHidden();
  await clickFirst(page, level);
  await page.keyboard.press("ArrowRight");
  await expect(view).toHaveAttribute("data-stop", "key");
  await page.keyboard.press("ArrowLeft");
  await expect(view).toHaveAttribute("data-stop", "full");
  await page.locator(".fold-document").focus();
  await page.keyboard.press("]");
  await expect(view).toHaveAttribute("data-stop", "key");
  await page.keyboard.press("[");
  await expect(view).toHaveAttribute("data-stop", "full");
  await page.keyboard.press("2");
  await expect(view).toHaveAttribute("data-stop", "full");
});
console.log("fold slider keys ok");
