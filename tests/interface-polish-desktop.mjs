import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { expect } from "playwright/test";
import { launch, learning, openFold, rich, theme } from "./fold-desktop.mjs";
import { closeElectron } from "./desktop-window.mjs";

// The small promises of the interface: one thin scroll bar, see-through toolbars, a second press or Escape that undoes
// the first, and controls that leave the reader where they were. Parts run alone: node tests/interface-polish-desktop.mjs [part].
const long = "# Protocol\n\n" + Array.from({ length: 24 }, (_, section) => `## Section ${section + 1}\n\n`
  + Array.from({ length: 5 }, (_, index) => `Paragraph ${section + 1}.${index + 1} ${"explains the step in full. ".repeat(3 + (section * 7 + index * 5) % 11)}\n\n`).join("")).join("");
const notes = { "protocol.md": long, "Beta.md": "# Beta\n\nShort.\n", "alpha.md": "# Alpha\n\nShort.\n" };
const box = locator => locator.evaluate(node => { const { left, right, top, bottom, width, height } = node.getBoundingClientRect(); return { left, right, top, bottom, width, height }; });
const preferences = (page, t) => page.getByRole("dialog", { name: t("偏好设置"), exact: true });
const shot = async (page, name) => {
  if (!process.env.OMARKIE_QA_DIR) return;
  await mkdir(process.env.OMARKIE_QA_DIR, { recursive: true });
  await page.screenshot({ path: path.join(process.env.OMARKIE_QA_DIR, `${name}.png`) });
};
const parts = {
  async bars({ page, t }) {
    const scroller = page.locator(".document-editor:not([hidden]) .rich-scroller");
    const at = () => scroller.evaluate(node => Number(getComputedStyle(node).getPropertyValue("--bar-at")));
    assert.equal(await scroller.evaluate(node => node.offsetWidth - node.clientWidth), 11, "the bar takes 3 mm");
    await shot(page, "bar-top");
    await scroller.evaluate(node => { node.scrollTop = node.scrollHeight; });
    await expect(scroller).toHaveAttribute("data-scrolled", "");
    // The note draws its hidden blocks as they come near, so the end moves until it is reached.
    await expect.poll(async () => { await scroller.evaluate(node => { node.scrollTop = node.scrollHeight; }); return at(); }).toBeGreaterThan(0.99);
    await shot(page, "bar-end");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect.poll(at).toBeGreaterThan(0.99);
    await page.emulateMedia({ reducedMotion: "no-preference" });

    await theme(page, t, "omarchy-dark");
    await shot(page, "bar-night");
    await page.keyboard.press("ControlOrMeta+,");
    const transparency = preferences(page, t).getByRole("slider", { name: t("Toolbar transparency"), exact: true });
    await expect(transparency).toHaveValue("8");
    const opacity = () => page.evaluate(() => document.documentElement.style.getPropertyValue("--toolbar-opacity"));
    assert.equal(await opacity(), "92%");
    await transparency.fill("30");
    await expect.poll(opacity).toBe("70%");
    await transparency.scrollIntoViewIfNeeded();
    await shot(page, "transparency-setting");
    await preferences(page, t).getByRole("button", { name: t("完成"), exact: true }).click();
    await page.reload();
    await expect(rich(page)).toBeVisible();
    await expect.poll(opacity).toBe("70%");
    await openFold(page, t);
    assert.match(await page.locator(".fold-bar").evaluate(node => getComputedStyle(node).backgroundColor), /0\.7\)?/);
    await shot(page, "fold-bar");
  },
  async place({ page, t }) {
    const scroller = page.locator(".document-editor:not([hidden]) .rich-scroller");
    const heading = () => scroller.evaluate(node => {
      const top = node.getBoundingClientRect().top;
      return [...node.querySelectorAll("h2")].filter(item => item.getBoundingClientRect().height && item.getBoundingClientRect().top < top + 60).at(-1)?.textContent ?? "";
    });
    await learning(page, t);
    await rich(page).getByRole("heading", { name: "Section 14", exact: true }).evaluate(node => node.scrollIntoView({ block: "start" }));
    await expect.poll(heading).toBe("Section 14");
    const toggle = page.locator(".fold-toggle:visible").first();
    await toggle.click();
    await expect(page.locator(".fold-view")).toHaveAttribute("data-ready", "true");
    await toggle.click();
    await expect(page.locator(".fold-view")).toHaveCount(0);
    await expect.poll(heading).toBe("Section 14");
  },
  async study({ page, t }) {
    await learning(page, t);
    const cards = page.locator("[data-open-cards]:visible").first(), panel = page.locator('[data-right-panel="study"]');
    await expect(cards).toHaveAttribute("aria-pressed", "false");
    await cards.click();
    await expect(cards).toHaveAttribute("aria-pressed", "true");
    await panel.getByRole("button", { name: t("Collapse panel"), exact: true }).click();
    await expect(cards).toHaveAttribute("aria-pressed", "false");
    await cards.click();
    await expect(cards).toHaveAttribute("aria-pressed", "true");
    await expect(panel.getByRole("button", { name: t("Collapse panel"), exact: true })).toBeVisible();
    await cards.click();
    await expect(cards).toHaveAttribute("aria-pressed", "false");

    // Escape closes the menu over selected words.
    const menu = page.locator(".layers-selection");
    await rich(page).locator("p").first().dblclick({ position: { x: 30, y: 10 } });
    await expect(menu).toBeVisible();
    await shot(page, "selection-menu");
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);

    // Layer names start on one line.
    const names = await page.locator(".glass-layer-row:visible > :nth-child(4)").evaluateAll(items => items.map(item => Math.round(item.getBoundingClientRect().left)));
    assert.equal(new Set(names).size, Math.min(1, names.length), `layer names line up: ${names}`);
    await shot(page, "study-column");
  },
  async glass({ page, t }) {
    await learning(page, t);
    await page.evaluate(() => window.desktop.glassState({ action: "write", visible: true }));
    await page.reload();
    const tray = page.locator("[data-glass-tray]");
    await expect(tray).toBeVisible();
    const pane = await box(page.locator(".document-editor:not([hidden])"));
    await expect.poll(async () => { const { left, right } = await box(tray); return left >= pane.left && right <= pane.right; }).toBe(true);
    await shot(page, "tray");
    await page.locator("[data-glass-board]").click();
    const board = page.locator(".board-shell"), canvas = board.locator(".excalidraw__canvas.interactive").first();
    await expect(canvas).toBeVisible();
    // Escape first puts a picked tool down, then leaves the board.
    await canvas.click();
    await page.keyboard.press("r");
    await expect(board.getByTestId("toolbar-rectangle")).toBeChecked();
    await page.keyboard.press("Escape");
    await expect(board.getByTestId("toolbar-selection")).toBeChecked();
    await expect(board).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(board).toHaveCount(0);
  },
  async settings({ page, t }) {
    await page.keyboard.press("ControlOrMeta+,");
    const size = preferences(page, t).getByRole("spinbutton", { name: t("正文字号"), exact: true });
    const applied = () => page.evaluate(() => document.documentElement.style.getPropertyValue("--editor-font-size"));
    await size.fill("");
    await expect(size).toHaveValue("");
    await size.pressSequentially("20");
    await expect(size).toHaveValue("20");
    await expect.poll(applied).toBe("20px");
    await size.fill("");
    await size.blur();
    await expect(size).toHaveValue("20");
    await preferences(page, t).getByRole("button", { name: t("完成"), exact: true }).click();

    // Words selected before a dialog are still selected after it.
    await rich(page).locator("p").first().dblclick({ position: { x: 30, y: 10 } });
    const selected = () => page.evaluate(() => getSelection().toString());
    const words = await selected();
    assert.ok(words);
    await page.keyboard.press("ControlOrMeta+,");
    await expect(preferences(page, t)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(preferences(page, t)).toHaveCount(0);
    await expect.poll(selected).toBe(words);

    // A new note is ready to type in.
    await page.keyboard.press("ControlOrMeta+n");
    await expect(page.locator(".document-editor:not([hidden])")).toContainText("Untitled");
    await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest(".document-editor:not([hidden])"))).toBe(true);
    await page.keyboard.type("Ready");
    await expect(page.locator(".document-editor:not([hidden])")).toContainText("Ready");
  },
};
const only = process.argv[2];
if (only && !parts[only]) throw new Error(`Unknown part ${only}: ${Object.keys(parts).join(", ")}`);
for (const [name, part] of Object.entries(parts)) {
  if (only && name !== only) continue;
  const run = await launch("en", notes);
  try {
    await part(run);
    assert.deepEqual(run.errors, []);
    console.log(`interface polish: ${name} ok`);
  } catch (error) { await shot(run.page, `${name}-failed`).catch(() => {}); throw error; }
  finally { await closeElectron(run.app); }
}
