// Guards an open comment bubble against the pencil case: every button in it takes a real press at any window size.
import assert from "node:assert/strict";
import path from "node:path";
import { expect as playwrightExpect } from "playwright/test";
import { ceiling } from "./app-readiness.mjs";
import { closeElectron } from "./desktop-window.mjs";
import { launch, rich, settle } from "./fold-desktop.mjs";
import { openView } from "./shell-views.mjs";

const expect = playwrightExpect.configure({ timeout: ceiling });
// The last is the smallest window the app allows.
const sizes = [[1440, 900], [1000, 620], [1440, 500], [660, 500]];
const line = index => `Paragraph ${index} takes a comment while the pencil case is out.`;
// Every paragraph used has enough others above and below it to be scrolled to any height of the page.
const note = `# Ward comments\n\n${Array.from({ length: 70 }, (_, index) => line(index + 1)).join("\n\n")}\n`;
// A comment with a long talk in it. Only an agent's entry has a button of its own, so the last one is an agent's.
const talked = 20, thread = Array.from({ length: 9 }, (_, index) => ({ role: index === 8 ? "agent" : "you", at: "", text: index === 8 ? "Start with the airway." : `Question ${index + 1}. ${"What should the ward round check here? ".repeat(4)}` }));
const { app, page, errors } = await launch("en", { "ward.md": note });
const shot = async name => { if (process.env.OMARKIE_QA_DIR) { await settle(page); await page.screenshot({ path: path.join(process.env.OMARKIE_QA_DIR, `${name}.png`) }); } };

try {
  assert.deepEqual(await page.evaluate(async ({ block, line, thread }) => {
    const anchor = { version: 2, landmarks: [{ kind: "block", block, headings: ["Ward comments"] }] };
    return (await window.desktop.glass({ action: "add", note: "ward.md", magnet: "talked", fields: { kind: "comment", text: block, element: "talked", elementKind: "paragraph", line, headings: ["Ward comments"], thread, anchor } })).ok;
  }, { block: line(talked), line: talked * 2 + 1, thread }), true);
  await openView(page, "draw");
  await expect(page.locator(".glass-layer")).toHaveAttribute("data-glass", "on");
  const bubble = page.locator(".glass-bubble"), tray = page.locator("[data-glass-tray]");
  const paragraph = index => rich(page).locator("p[data-cid]", { hasText: line(index) });
  // The buttons a press at their middle does not reach: out of the window, under the case, or scrolled out of the bubble.
  const unreachable = () => bubble.locator("button").evaluateAll(buttons => buttons.flatMap(button => {
    const { left, top, width, height } = button.getBoundingClientRect(), hit = document.elementFromPoint(left + width / 2, top + height / 2);
    return button.contains(hit) ? [] : [`${button.getAttribute("aria-label") ?? button.textContent.trim()} is under ${hit?.closest("[data-glass-tray]") ? "the pencil case" : hit?.className || "nothing"}`];
  }));
  const reachable = where => expect.poll(unreachable, { message: `every button of the bubble takes a press, ${where}`, timeout: 10_000 }).toEqual([]);
  const press = async locator => { const box = await locator.boundingBox(); await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2); };
  await page.evaluate(() => {
    window.pillSpot = pill => { const { left, top } = pill.getBoundingClientRect(); return [Math.round(left), Math.round(top)]; };
    new MutationObserver(records => {
      const pill = records.flatMap(record => [...record.addedNodes]).find(node => node.classList?.contains("element-halo-pill"));
      if (pill) window.firstPillSpot = window.pillSpot(pill);
    }).observe(document.body, { childList: true, subtree: true });
  });
  const comment = async (index, bottom) => {
    await paragraph(index).evaluate((element, bottom) => { const scroller = element.closest(".rich-scroller"); scroller.scrollTop += element.getBoundingClientRect().bottom - bottom; }, bottom);
    await settle(page);
    await press(paragraph(index));
    await expect(page.locator(".element-halo-pill")).toBeVisible();
    const spots = await page.evaluate(async () => {
      await new Promise(resolve => { requestAnimationFrame(() => requestAnimationFrame(resolve)); setTimeout(resolve, 200); });
      return { first: window.firstPillSpot, final: window.pillSpot(document.querySelector(".element-halo-pill")) };
    });
    assert.deepEqual(spots.first, spots.final, `the block's buttons show in their place at once, so a quick press lands on them: paragraph ${index}`);
    await press(page.locator('[data-element-action="comment"]'));
    await expect(bubble.getByRole("textbox", { name: "Question" })).toBeFocused();
  };

  let index = 24;
  for (const [width, height] of sizes) {
    await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(...size), [width, height]);
    await expect.poll(() => page.evaluate(() => [innerWidth, innerHeight])).toEqual([width, height]);
    await settle(page);
    const limit = (await tray.boundingBox()).y;
    for (const [spot, bottom] of [["just over the case", limit - 24], ["high enough for the bubble to end at the window", Math.max(height - 268, 120)], ["in the middle", Math.round(limit / 2)]]) {
      const where = `${width} by ${height}, paragraph ${spot}`;
      await comment(index, bottom);
      await reachable(where);
      await shot(`bubble-${width}x${height}-${spot.replaceAll(" ", "-")}`);
      // The preview makes the bubble as tall as it gets; the buttons keep their place over it.
      await press(bubble.locator(".bubble-xray-toggle"));
      await expect(bubble.locator(".bubble-xray-toggle")).toHaveAttribute("aria-expanded", "true");
      await reachable(`${where}, with the X-ray open`);
      await shot(`xray-${width}x${height}-${spot.replaceAll(" ", "-")}`);
      await page.keyboard.press("Escape");
      await expect(bubble).toHaveCount(0);
      index += 1;
    }
  }

  // A thread longer than the room there is, in the smallest window: its newest entry shows and the buttons stay under it.
  await paragraph(talked).evaluate((element, bottom) => { const scroller = element.closest(".rich-scroller"); scroller.scrollTop += element.getBoundingClientRect().bottom - bottom; }, (await tray.boundingBox()).y - 24);
  const chip = page.locator('.bubble-chip[data-bubble="talked"]');
  await settle(page);
  await press(chip);
  await expect(bubble.getByRole("button", { name: "Pin as cue card" })).toHaveCount(1);
  await reachable("with a thread longer than the bubble");
  await shot("thread-660x500");
  await bubble.getByRole("textbox", { name: "Question" }).fill("Which one goes first?");
  await reachable("with a question typed under a long thread");
  await press(bubble.locator('button[type="submit"]'));
  await expect(chip.locator("small")).toHaveText(String(thread.length + 1));

  assert.deepEqual(errors, []);
  console.log("PASS: every button of an open comment bubble takes a real press above the pencil case, at tall, usual and very short windows, with the X-ray open and with a long thread");
} finally {
  await closeElectron(app);
}
