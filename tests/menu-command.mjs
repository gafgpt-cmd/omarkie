// Its own file so regression proofs can carry it into pre-fix snapshots, whose desktop-window.mjs predates it.
// Runs a command from the menu bar (exact name or RegExp). Linux renders an in-window menu bar; Windows and macOS
// keep the native application menu, so without the in-window bar the item is clicked there through `application`.
export async function menuCommand(page, name, application) {
  const menus = page.locator(".menu-bar > .menu-bar-item");
  const count = await menus.count();
  if (!count && application) return nativeMenuCommand(application, name);
  for (let index = 0; index < count; index++) {
    const menu = menus.nth(index), trigger = menu.locator(":scope > button");
    await trigger.click();
    const panel = menu.locator(".menu-bar-panel");
    const item = panel.getByRole("menuitem", { name, exact: true }).or(panel.getByRole("menuitemcheckbox", { name, exact: true }));
    if (await item.count()) { await item.first().click(); return; }
    await trigger.click();
  }
  throw new Error(count ? `menuCommand: no menu-bar entry ${name}` : `menuCommand: no in-window menu bar for ${name}; pass the ElectronApplication to use the native menu`);
}

// Like a user click: waits for the item to be enabled, then fires it against the app window.
async function nativeMenuCommand(application, name) {
  const pattern = name instanceof RegExp ? { source: name.source, flags: name.flags } : null;
  for (const deadline = Date.now() + 10_000; ;) {
    const state = await application.evaluate(({ Menu, BrowserWindow }, { name, pattern }) => {
      const matches = label => pattern ? new RegExp(pattern.source, pattern.flags).test(label ?? "") : label === name;
      const find = items => {
        for (const item of items) {
          if (item.type !== "separator" && matches(item.label)) return item;
          const nested = item.submenu && find(item.submenu.items);
          if (nested) return nested;
        }
        return null;
      };
      const item = find(Menu.getApplicationMenu()?.items ?? []);
      if (!item) return "missing";
      if (!item.enabled || !item.visible) return "disabled";
      const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
      item.click({}, window, window?.webContents);
      return "clicked";
    }, { name: pattern ? "" : name, pattern });
    if (state === "clicked") return;
    if (state === "missing") throw new Error(`menuCommand: no native menu entry ${name}`);
    if (Date.now() > deadline) throw new Error(`menuCommand: native menu entry ${name} stayed disabled`);
    await new Promise(resolve => setTimeout(resolve, 100));
  }
}
