// Its own file so regression proofs can carry it into pre-fix snapshots, whose desktop-window.mjs predates it.
// Runs a command from the in-window menu bar: opens each menu in turn until one has the item (exact name or RegExp).
export async function menuCommand(page, name) {
  const menus = page.locator(".menu-bar > .menu-bar-item");
  for (let index = 0, count = await menus.count(); index < count; index++) {
    const menu = menus.nth(index), trigger = menu.locator(":scope > button");
    await trigger.click();
    const panel = menu.locator(".menu-bar-panel");
    const item = panel.getByRole("menuitem", { name, exact: true }).or(panel.getByRole("menuitemcheckbox", { name, exact: true }));
    if (await item.count()) { await item.first().click(); return; }
    await trigger.click();
  }
  throw new Error(`menuCommand: no menu-bar entry ${name}`);
}
