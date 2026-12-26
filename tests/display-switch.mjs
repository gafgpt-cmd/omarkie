import { expect } from "playwright/test";

// Turns a Display menu switch on or off with one press, then waits for what it changes. The menu's tick decides on the
// press, not the page: a busy computer shows the change late, and a second press there would flip the switch back.
export async function flip(page, label, on, settled, menu = "Display") {
  if (await settled()) return;
  const item = page.getByRole("menuitemcheckbox", { name: label, exact: true });
  if (!(await item.isVisible())) await page.getByRole("button", { name: menu, exact: true }).click();
  if ((await item.getAttribute("aria-checked")) !== String(on)) await item.click();
  else await page.keyboard.press("Escape");
  await expect.poll(settled, { message: `the ${label} switch settles` }).toBe(true);
}
