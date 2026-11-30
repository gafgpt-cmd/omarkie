import assert from "node:assert/strict";
import { expect } from "playwright/test";
import axe from "axe-core";

// Runs inside the real English sync/Board journey, after a rectangle is drawn at desktop width.
export async function assertNativeBoardWidgets(page) {
  const board = page.locator(".board-backdrop"), canvas = board.locator(".excalidraw__canvas.interactive").first();
  const properties = board.locator(".color-picker-container:visible");
  if (await properties.count() === 0) await board.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(properties).toHaveCount(2);
  for (const property of await properties.all()) await expect(property).toHaveAccessibleName(/\S/);
  const menu = board.getByTestId("main-menu-trigger");
  await expect(menu).toHaveAccessibleName("Canvas board menu");
  await menu.press("Enter");
  await expect(board.getByTestId("dropdown-menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(board.getByTestId("dropdown-menu")).toHaveCount(0);

  if (!await page.evaluate(() => Boolean(window.axe))) await page.addScriptTag({ content: axe.source });
  async function namedDialogsAndAxe(stage) {
    for (const dialog of await board.getByRole("dialog").all()) await expect(dialog).toHaveAccessibleName(/\S/);
    const violations = await page.evaluate(async () => (await window.axe.run(document.querySelector(".board-backdrop"))).violations);
    const severe = violations.filter(item => item.impact === "serious" || item.impact === "critical");
    assert.deepEqual(severe.map(item => ({ id: item.id, nodes: item.nodes.map(node => node.target) })), [], `${stage}: full axe run must have no serious/critical violations`);
  }
  await properties.first().locator("button.properties-trigger").click();
  await expect(board.locator(".color-picker-content")).toBeVisible();
  const placeholder = board.locator(".color-picker__button--no-focus-visible");
  await expect(placeholder).toHaveCount(1);
  const decoration = await placeholder.evaluate(element => ({ tag: element.tagName, role: element.getAttribute("role"), tabIndex: element.tabIndex }));
  assert.notEqual(decoration.tag, "BUTTON", "No-shades swatch is decoration, not a dead unnamed button");
  assert.equal(decoration.role, null); assert.ok(decoration.tabIndex < 0);
  await namedDialogsAndAxe("black/no available shades");
  await board.getByRole("button", { name: /^red(?:\s|—|$)/i }).click();
  const shades = board.locator(".color-picker-content--default.shades button");
  await expect(shades).toHaveCount(5);
  for (let index = 0; index < 5; index++) await expect(shades.nth(index)).toHaveAccessibleName(`Shade ${index + 1}`);
  await shades.last().click();
  await namedDialogsAndAxe("red shades");
  await page.keyboard.press("Escape");

  await canvas.click({ position: { x: 40, y: 40 } });
  await page.keyboard.press("t");
  await expect(board.locator(".FontPicker__container")).toHaveAccessibleName("Font picker");
  const font = board.getByTestId("font-family-show-fonts");
  await expect(font).toHaveJSProperty("tagName", "BUTTON");
  await expect(font).toHaveAttribute("aria-haspopup", "dialog");
  await expect(font).toHaveAttribute("aria-expanded", "false");
  await expect(board.locator('div[type="button"][aria-haspopup="dialog"]')).toHaveCount(0);
  await font.press("Enter");
  await expect(font).toHaveAttribute("aria-expanded", "true");
  await expect(board.locator(".properties-content")).toBeVisible();
  await namedDialogsAndAxe("font popup opened with Enter");
  await page.keyboard.press("Escape");
  await expect(font).toHaveAttribute("aria-expanded", "false");
  await font.press("Space");
  await expect(font).toHaveAttribute("aria-expanded", "true");
  await namedDialogsAndAxe("font popup opened with Space");
  await page.keyboard.press("Escape");
  await expect(font).toHaveAttribute("aria-expanded", "false");
  await page.keyboard.press("Escape");
}
