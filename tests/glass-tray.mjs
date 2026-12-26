import { expect } from "playwright/test";
import { families } from "../src/glass/tool-menu.ts";

const hooks = { sketch: "data-glass-board", compare: "data-glass-compare", ask: "data-glass-ask", "ask-here": "data-glass-ask-here", "study-up": "data-glass-study-up", "study-find": "data-glass-study-find" };
export const toolSelector = tool => hooks[tool] ? `[${hooks[tool]}]` : `[data-glass-tool="${tool}"]`;
export const familyTools = Object.entries(families).flatMap(([family, tools]) => tools.map(tool => ({ family, tool, selector: toolSelector(tool) })));
export const pageTools = ["[data-glass-grid]", "[data-glass-tiles]", "[data-labels-hide]", toolSelector("tile"), "[data-glass-gather]", "[data-glass-scrub-open]"];
export const mediaTools = ["lecture", "lecture-camera", "lecture-screen", "memo", "voice", "timeline", "attach", "transcript"].map(toolSelector);

export const toolList = page => page.locator("[data-glass-tool-list]");
// The button that opens the list a tool is in, or null for a tool with a button of its own.
export const openerOf = (page, selector) => {
  const family = familyTools.find(item => item.selector === selector)?.family;
  if (family) return page.locator(`[data-glass-more="${family}"]`);
  return pageTools.includes(selector) ? page.locator("[data-glass-page]") : mediaTools.includes(selector) ? page.locator("[data-glass-media]") : null;
};
export async function closeList(page) {
  if (await toolList(page).count()) await page.keyboard.press("Escape");
  await expect(toolList(page)).toHaveCount(0);
}
// The control for a tool where a person finds it: on the tool menu, or in the list behind a small arrow, Media or Page.
export async function findTool(page, selector) {
  const face = page.locator(`.glass-tray ${selector}`), row = toolList(page).locator(selector), opener = openerOf(page, selector);
  if (!opener) return face;
  await expect(opener).toBeVisible();
  if (await face.count()) return face;
  if (!await row.count()) { await closeList(page); await opener.click(); }
  await expect(row).toBeVisible();
  return row;
}
export async function useTool(page, selector) {
  await (await findTool(page, selector)).click();
  // A switch leaves the Page list open.
  await closeList(page);
}
export async function pickGrid(page, size) {
  await (await findTool(page, "[data-glass-grid]")).locator(`[data-grid-size="${size}"]`).click();
  await closeList(page);
}
export async function expectSwitch(page, selector, on) {
  await expect(await findTool(page, selector)).toHaveAttribute("aria-checked", String(on));
  await closeList(page);
}
