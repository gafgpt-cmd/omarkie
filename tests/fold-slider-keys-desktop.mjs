import assert from "node:assert/strict";
import { expect } from "playwright/test";
import { fold, launch, learning, openFold, slider } from "./fold-desktop.mjs";

// Q18: arrow keys move the fold level from the slider and from the page, and the slider keeps focus while it moves.
const paragraph = n => `Paragraph ${n} explains the block in plain words. It names the nerve, the dose and the risk. It tells what to watch after the block, and when to call for help. It closes with the follow-up plan for the ward team.`;
const note = `# Brachial plexus\n\n${[1, 2, 3, 4, 5, 6].map(paragraph).join("\n\n")}\n`;
const { app, page, errors, t } = await launch("en", { "plexus.md": note });
try {
  await learning(page, t);
  await openFold(page, t);
  const view = page.locator(".fold-view"), level = slider(page, t);
  const box = await level.boundingBox();
  await page.mouse.click(box.x + 2, box.y + box.height / 2);
  await expect(level).toHaveAttribute("aria-valuenow", "1");
  await expect(level).toBeFocused();
  const clicked = 1;
  await page.keyboard.press("ArrowRight");
  await expect(level).toHaveAttribute("aria-valuenow", String(clicked + 1));
  await expect(level).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(level).toHaveAttribute("aria-valuenow", String(clicked + 2));
  await expect(level).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(level).toHaveAttribute("aria-valuenow", String(clicked + 1));
  await expect(level).toBeFocused();

  // From the page: left and right step the level like [ and ].
  await page.locator(".fold-document").focus();
  const before = await view.getAttribute("data-stop");
  await page.keyboard.press("ArrowRight");
  await expect(view).not.toHaveAttribute("data-stop", before);
  await page.keyboard.press("ArrowLeft");
  await expect(view).toHaveAttribute("data-stop", before);
  await expect(fold(page, t)).toBeVisible();
  assert.deepEqual(errors, []);
  console.log("fold slider keys ok");
} finally {
  await app.close();
}
