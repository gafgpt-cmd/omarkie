import { expect } from "playwright/test";

// The words at the top right (Files, Layers, Study, Draw…) are the one place that opens and closes each part of the window.
export const viewWord = (page, id) => page.locator(`[data-view="${id}"]`);
export async function openView(page, id) {
  const word = viewWord(page, id);
  if (await word.getAttribute("aria-pressed") !== "true") await word.click();
  await expect(word).toHaveAttribute("aria-pressed", "true");
}
export async function closeView(page, id) {
  const word = viewWord(page, id);
  if (await word.getAttribute("aria-pressed") === "true") await word.click();
  await expect(word).toHaveAttribute("aria-pressed", "false");
}
export const studyBar = page => page.locator("[data-study-bar]");
export async function openCards(page) {
  await openView(page, "study");
  await page.locator("[data-open-cards]").click();
}
export async function openLayerMore(row) {
  const more = row.locator("[data-layer-more]");
  if (await more.getAttribute("aria-expanded") !== "true") await more.click();
  await expect(more).toHaveAttribute("aria-expanded", "true");
}
/** Opens the Display menu and returns one of its items: a saved workspace shows there under its name. */
export async function displayItem(page, t, name) {
  const menu = page.locator(".menu-bar").getByRole("button", { name: t("显示"), exact: true });
  if (await menu.getAttribute("aria-expanded") !== "true") await menu.click();
  return page.locator(".menu-bar-panel").getByRole("menuitem", { name, exact: true });
}
/** Undo or Redo for study marks sits in the Study bar's More list; Study, and Draw if it had to give way, end as they were. */
export async function studyHistory(page, name) {
  const wasOpen = await viewWord(page, "study").getAttribute("aria-pressed") === "true", drawing = await viewWord(page, "draw").getAttribute("aria-pressed") === "true";
  await openView(page, "study");
  const more = page.locator("[data-study-more]");
  if (await more.getAttribute("aria-expanded") !== "true") await more.click();
  await page.locator("[data-study-more-panel]").getByRole("button", { name, exact: true }).click();
  if (!wasOpen) await closeView(page, "study");
  if (drawing) await openView(page, "draw");
}
