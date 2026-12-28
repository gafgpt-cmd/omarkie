// Regression: the monkey closed the app's window through its own menu. With every tab closed it opened the Omarkie menu,
// ArrowUp focused the last item, Close window, and typed text starting with a space pressed it: only the monkey's picked
// clicks read its SKIP list. On the monkey's own harness, Close window must stay put however it is pressed.
// An item that acts closes its menu or dialog within the same key or click, so each check reads the page right after it.
import assert from "node:assert/strict";
import { desktopElectron as electron } from "./desktop-launch.mjs";
import { headlessArguments } from "./desktop-window.mjs";
import { blockedRequests, closeTrial, freshHome, stubMain, watch } from "./monkey-harness.mjs";

if (process.platform === "win32") process.exit(0);

const { env } = await freshHome();
const app = await electron.launch({ args: [process.cwd(), ...headlessArguments], env, timeout: 60_000, silentErrors: { allow: [blockedRequests] } });
const problems = [];
let closing = false;
try {
  const page = await app.firstWindow();
  watch(page, problems);
  page.on("close", () => { if (!closing) problems.push("main window closed"); });
  await stubMain(app);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0, null, { timeout: 30_000 });
  // The page learns its new size after setContentSize returns, and the tabs show with it.
  await page.waitForFunction(() => innerWidth === 1440 && innerHeight === 900, null, { timeout: 10_000 });
  const focused = () => page.evaluate(() => document.activeElement?.getAttribute("aria-label"));
  const openMenu = async item => {
    await page.locator(".menu-bar").getByRole("button", { name: "Omarkie", exact: true }).click();
    await page.keyboard.press("ArrowUp");
    assert.equal(await focused(), item, "ArrowUp did not reach the menu's last item");
  };

  const tabs = page.locator(".file-close");
  for (let left = await tabs.count(); left > 0; left--) {
    await tabs.first().click();
    await page.waitForFunction(count => document.querySelectorAll(".file-close").length < count, left, { timeout: 10_000 });
  }
  await openMenu("Close window");
  await page.keyboard.type(" `");
  assert.equal(await focused(), "Close window", "a typed space pressed Close window");
  console.log("PASS: a typed space does not press Close window");
  await page.keyboard.press("Enter");
  assert.equal(await focused(), "Close window", "Enter pressed Close window");
  console.log("PASS: Enter does not press Close window");
  const item = page.getByRole("menuitem", { name: "Close window" }), box = await item.boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  assert.equal(await item.count(), 1, "a click at its coordinates pressed Close window");
  console.log("PASS: a click at its coordinates does not press Close window");
  await page.keyboard.press("Escape");

  await page.keyboard.press("Control+p");
  const query = page.locator(".quick-open-query");
  await query.fill(">close window");
  await page.locator('[data-command="close-window"][aria-selected="true"]').waitFor({ timeout: 10_000 });
  await query.press("Enter");
  assert.equal(await query.count(), 1, "Enter in Quick Open ran Close window");
  console.log("PASS: Enter in Quick Open does not run Close window");
  await page.keyboard.press("Escape");

  // A language switch reloads the page and renames the item.
  for (const [language, name] of [["es", "Cerrar ventana"], ["ca", "Tancar la finestra"], ["ro", "Închide fereastra"], ["zh", "关闭窗口"]]) {
    // Not awaited in the page: the reload it starts can end the page before the reply arrives.
    await page.evaluate(choice => { void window.desktop.setLanguage(choice); }, language);
    await page.waitForFunction(lang => document.documentElement.lang === lang, language, { timeout: 30_000 });
    await openMenu(name);
    await page.keyboard.type(" ");
    assert.equal(await focused(), name, `a typed space pressed ${name}`);
    console.log(`PASS: after the switch to ${language}, a typed space does not press ${name}`);
  }

  problems.push(...await app.evaluate(() => globalThis.monkeyMainErrors.splice(0)));
} finally {
  closing = true;
  await closeTrial(app, problems);
}
assert.deepEqual(problems, []);
console.log("PASS: the window stays open with no error");
