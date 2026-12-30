// Note tabs on the built app, with real keys and pointer: every way to close a tab, unsaved text on close, reopen,
// the open-notes list behind the strip's list button, in both sidebar views and in Learning mode.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect } from "playwright/test";
import { desktopElectron as launch } from "./desktop-launch.mjs";
import { fullSize, headlessArguments, isolatedEnvironment, menuCommand } from "./desktop-window.mjs";

if (process.platform !== "linux") process.exit(0);
const home = await mkdtemp(path.join(os.tmpdir(), "omarkie-note-tabs-"));
process.once("exit", () => rmSync(home, { recursive: true, force: true }));
const vault = path.join(home, "vault");
await mkdir(vault);
// A name made from a list line, and its " (2)" twin with the same bytes: dash-first, commas, "---", a one-character ellipsis.
const twin = "- --First, check--- notes or items ….md", copy = "- --First, check--- notes or items … (2).md";
const shared = "# - First, check: notes or items …\n\n- **First:** ordinary filler words about lists and items.\n";
const plain = ["alpha.md", "beta.md", "gamma.md", "delta.md"];
const files = [...plain, twin, copy];
for (const name of files) await writeFile(path.join(vault, name), name === twin || name === copy ? shared : `# ${name}\n\nBody of ${name}.\n`, "utf8");
const record = name => {
  const content = name === twin || name === copy ? shared : `# ${name}\n\nBody of ${name}.\n`;
  return { id: name, path: path.join(vault, name), name, content, savedContent: content, diskHash: "0".repeat(64), lineEnding: "\n" };
};
const sessionFile = path.join(home, "session.json");
// A name opens that file of the vault; a record object opens as given (a subfolder note, a draft with no file).
const session = names => {
  const documents = names.map(item => typeof item === "string" ? record(item) : item);
  return writeFile(sessionFile, JSON.stringify({ version: 1, activeId: documents[0].id, folder: vault, documents }), "utf8");
};
await session(files);
const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: "en" });
delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;

const passed = [];
let app = await launch.launch({ args: [process.cwd(), ...headlessArguments], env });
let page = await app.firstWindow();
const errors = [];
async function attach() {
  page.setDefaultTimeout(10_000);
  page.on("pageerror", error => errors.push(error.message));
  await fullSize(app, page);
  // Native dialogs never open headless: a close that asks is recorded and answered "Cancel".
  await app.evaluate(({ dialog }) => {
    globalThis.asked = [];
    dialog.showMessageBox = async (_, options) => { globalThis.asked.push((options ?? _).message); return { response: 1 }; };
  });
}
await attach();
const tabs = () => page.locator(".note-tabs [data-note-tab]");
const tab = name => page.locator(`.note-tabs [data-note-tab][title="${name}"]`);
const tabNames = () => tabs().evaluateAll(list => list.map(element => element.getAttribute("title")));
const openRows = () => page.locator(".sidebar .file-row:has(.file-close) .file-select").evaluateAll(list => list.map(element => element.textContent.trim()));
const asked = () => app.evaluate(() => globalThis.asked.splice(0));
// Ctrl+W and Ctrl+Shift+T as the window gets them: the menu accelerator, never a page-only key event.
async function key(code, shift = false) {
  await app.evaluate(({ BrowserWindow }, { code, shift }) => {
    const contents = BrowserWindow.getAllWindows()[0].webContents, modifiers = ["control", ...(shift ? ["shift"] : [])];
    contents.focus();
    contents.sendInputEvent({ type: "keyDown", keyCode: code, modifiers });
    contents.sendInputEvent({ type: "keyUp", keyCode: code, modifiers });
  }, { code, shift });
}
async function restart(names) {
  await app.close();
  await session(names);
  app = await launch.launch({ args: [process.cwd(), ...headlessArguments], env });
  page = await app.firstWindow();
  await attach();
  // Until the first paint the Layers button reads off, even when Learning mode was saved on.
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
}

try {
  await expect(tabs()).toHaveCount(files.length);

  // Readable tabs: a short name shows whole, a long one keeps ten characters and its full name as a tooltip.
  for (const name of files) await expect(tab(name)).toHaveAttribute("title", name);
  const widths = await tabs().evaluateAll(list => list.map(element => element.getBoundingClientRect().width));
  const tenCh = await tabs().first().evaluate(element => { const probe = document.createElement("span"); probe.style.cssText = "position:absolute;width:10ch"; element.append(probe); const width = probe.getBoundingClientRect().width; probe.remove(); return width; });
  for (const width of widths) assert.ok(width >= tenCh, `tab is ${width}px, under 10ch (${tenCh}px)`);
  passed.push("every tab is at least ten characters wide and names the note in full on hover");

  // x on an inactive tab: shown on hover, closes that tab only, the active one stays.
  const beta = tab("beta.md").locator("xpath=..");
  const betaClose = page.getByTitle("Close tab beta.md", { exact: true });
  await expect(betaClose).toBeHidden();
  await beta.hover();
  await expect(betaClose).toBeVisible();
  await expect(page.getByTitle("Close tab alpha.md", { exact: true })).toBeVisible();
  await betaClose.click();
  await expect(tab("beta.md")).toHaveCount(0);
  await expect(tab("alpha.md")).toHaveAttribute("aria-selected", "true");
  passed.push("the x on a tab shows on hover and on the active tab, and closes just that tab");

  // Middle click closes.
  await tab("gamma.md").click({ button: "middle" });
  await expect(tab("gamma.md")).toHaveCount(0);
  await expect(tab("alpha.md")).toHaveAttribute("aria-selected", "true");
  passed.push("a middle click closes a tab");

  // Ctrl+W closes the current note, its right-hand neighbour takes over, and the window stays.
  await key("W");
  await expect(tab("alpha.md")).toHaveCount(0);
  await expect(tab("delta.md")).toHaveAttribute("aria-selected", "true");
  assert.equal((await app.windows()).length, 1);
  passed.push("Ctrl+W closes the current tab, activates its neighbour and never the window");

  // Ctrl+Shift+T brings the last closed note back.
  await key("T", true);
  await expect(tab("alpha.md")).toHaveCount(1);
  await expect(tab("alpha.md")).toHaveAttribute("aria-selected", "true");
  passed.push("Ctrl+Shift+T reopens the last closed tab");

  // The tab menu by keyboard: the menu key opens it on the tab, arrows move, Enter runs.
  const menu = page.getByRole("menu", { name: "Tab actions", exact: true });
  await tab("delta.md").focus();
  await page.keyboard.press("ContextMenu");
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "Close", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(tab("delta.md")).toBeFocused();
  assert.deepEqual(await tabNames(), ["delta.md", twin, copy, "alpha.md"]);
  await page.keyboard.press("ContextMenu");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(menu.getByRole("menuitem", { name: "Close to the right", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  // One note left: the strip gives way to its name.
  await expect(page.locator(".note-tabs")).toHaveCount(0);
  await expect(page.locator(".document-title")).toContainText("delta.md");
  passed.push("the tab menu opens from the keyboard; Close to the right closes every tab after it");

  // Close others and Close all by pointer; the last close leaves the empty page.
  for (const name of ["alpha.md", "beta.md"]) {
    await page.keyboard.press("Control+p");
    const quick = page.getByRole("dialog", { name: "Quick Open", exact: true });
    await quick.getByRole("combobox").fill(name.replace(".md", ""));
    await expect(quick.getByRole("option").first()).toContainText(name);
    await quick.getByRole("combobox").press("Enter");
    await expect(tab(name)).toHaveCount(1);
  }
  await tab("alpha.md").click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Close others", exact: true }).click();
  await expect(page.locator(".note-tabs")).toHaveCount(0);
  await expect(page.locator(".document-title")).toContainText("alpha.md");
  await page.keyboard.press("Control+p");
  await page.getByRole("dialog", { name: "Quick Open", exact: true }).getByRole("combobox").fill("beta");
  await page.getByRole("dialog", { name: "Quick Open", exact: true }).getByRole("combobox").press("Enter");
  await expect(tabs()).toHaveCount(2);
  await tab("beta.md").click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Close all", exact: true }).click();
  await expect(page.locator(".note-tabs")).toHaveCount(0);
  await expect(page.locator(".sidebar .file-row:has(.file-close)")).toHaveCount(0);
  assert.deepEqual(await asked(), []);
  passed.push("Close others and Close all; closing the last tab leaves the empty page");

  // Unsaved text: with autosave on, the close writes it to disk first; nothing asks.
  await restart(["alpha.md", "beta.md"]);
  const rich = page.locator(".document-editor:not([hidden]) .rich-document");
  await rich.click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type(" Kept on close.");
  await key("W");
  await expect(tab("alpha.md")).toHaveCount(0);
  await expect.poll(() => readFile(path.join(vault, "alpha.md"), "utf8")).toContain("Kept on close.");
  assert.deepEqual(await asked(), []);
  passed.push("closing a tab with unsaved text saves it first (autosave); nothing is lost");

  // A new draft has no file: closing it asks, and Cancel keeps the tab and its text.
  await menuCommand(page, "New");
  await expect(tabs()).toHaveCount(2);
  await rich.click();
  await page.keyboard.type("Draft words stay.");
  await page.locator(".note-tab[data-active] .note-tab-close").click();
  await expect.poll(() => app.evaluate(() => globalThis.asked.length)).toBe(1);
  await expect(tabs()).toHaveCount(2);
  await expect(rich).toContainText("Draft words stay.");
  passed.push("closing an unsaved draft asks; Cancel keeps the tab and its text");

  // The list button, Learning off and on: it opens the open-notes list, and its x really closes.
  await restart(files);
  for (const learning of [false, true]) {
    const toggle = page.getByTestId("learning-mode-toggle");
    if ((await toggle.getAttribute("aria-pressed") === "true") !== learning) await toggle.click();
    await expect(page.locator(".app-shell.learning-mode")).toHaveCount(learning ? 1 : 0);
    const list = page.getByRole("button", { name: "Show open notes", exact: true });
    await expect(list).toHaveAttribute("title", "Show open notes");
    const items = page.getByRole("menu", { name: "Open notes" }).getByRole("menuitem");
    await list.click();
    await expect(items).toHaveText(await tabNames());
    await list.click();
    await expect(items).toHaveCount(0);
    await list.click();
    await page.keyboard.press("Escape");
    await expect(items).toHaveCount(0);
    await list.click();
    const other = (await tabNames()).at(-1);
    await items.filter({ hasText: other }).click();
    await expect(tab(other)).toHaveAttribute("aria-selected", "true");
    if (!await page.locator(".sidebar .file-row.selected .file-select").isVisible()) await menuCommand(page, "Files", app);
    await expect(page.locator(".sidebar .file-row.selected .file-select")).toBeVisible();
    const before = await openRows();
    const name = before.at(-1);
    await page.getByRole("button", { name: `Close ${name}`, exact: true }).click();
    await expect.poll(openRows).toEqual(before.slice(0, -1));
    await expect(tab(name)).toHaveCount(0);
    if (await page.locator(".sidebar .file-row:not(:has(.file-close))").count())
      await expect(page.locator(".sidebar [data-file-group='folder'] ~ .file-row", { hasText: name })).toHaveCount(1);
    // A tab's x in this mode too.
    const last = (await tabNames()).at(-1);
    await tab(last).locator("xpath=..").hover();
    await page.getByTitle(`Close tab ${last}`, { exact: true }).click();
    await expect(tab(last)).toHaveCount(0);
    passed.push(`${learning ? "Learning" : "plain"}: the list button opens the open notes; a row's x and a tab's x close`);
  }

  // The File tree view: a draft closes from the open group, each in-folder note (a subfolder one included) from its tree entry, never listed twice.
  await mkdir(path.join(vault, "sub"));
  await writeFile(path.join(vault, "sub", "nested.md"), "# Nested\n", "utf8");
  const nested = { ...record("nested.md"), id: "nested", path: path.join(vault, "sub", "nested.md"), content: "# Nested\n", savedContent: "# Nested\n" };
  const draft = { id: "draft", path: null, name: "Untitled.md", content: "# Draft\n", savedContent: "# Draft\n", diskHash: null, lineEnding: "\n" };
  const treeNotes = ["alpha.md", "beta.md", nested, draft];
  for (const learning of [false, true]) {
    await restart(treeNotes);
    const toggle = page.getByTestId("learning-mode-toggle");
    if ((await toggle.getAttribute("aria-pressed") === "true") !== learning) await toggle.click();
    await expect(page.locator(".app-shell.learning-mode")).toHaveCount(learning ? 1 : 0);
    if (!await page.locator(".sidebar .file-row.selected .file-select").isVisible()) await menuCommand(page, "Files", app);
    await page.locator(".sidebar-switcher").click();
    await page.locator(".sidebar-switcher-menu").getByRole("menuitemradio", { name: "File tree", exact: true }).click();
    await expect(page.locator(".sidebar .tree-entry").first()).toBeVisible();
    await expect.poll(openRows).toEqual(["nested.md", "alpha.md", "beta.md"]);
    const elsewhere = page.locator('[data-file-group="elsewhere"]');
    await expect(elsewhere.locator(".sidebar-elsewhere-count")).toHaveText("1");
    await expect(elsewhere.locator("[data-elsewhere-unsaved]")).toHaveText("1 unsaved");
    await elsewhere.locator(".sidebar-elsewhere-toggle").click();
    await expect(page.locator("#sidebar-elsewhere-list .elsewhere-name")).toHaveText(["Untitled.md"]);
    await expect(page.locator(".sidebar").getByRole("button", { name: "alpha.md", exact: true })).toHaveCount(1);
    for (const name of ["beta.md", "nested.md", "Untitled.md", "alpha.md"]) {
      await page.getByRole("button", { name: `Close ${name}`, exact: true }).click();
      await expect.poll(openRows).not.toContain(name);
      await expect(page.getByRole("button", { name: `Close ${name}`, exact: true })).toHaveCount(0);
      await expect(tab(name)).toHaveCount(0);
    }
    await expect(tabs()).toHaveCount(0);
    passed.push(`${learning ? "Learning" : "plain"}: in the File tree view every open note closes from its row`);
  }

  assert.deepEqual(errors, []);
  console.log(`PASS note tabs:\n- ${passed.join("\n- ")}`);
} finally {
  await app.close().catch(() => {});
}
