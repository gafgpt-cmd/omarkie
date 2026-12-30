import { existsSync, mkdtempSync, rmSync } from "node:fs";
import test, { beforeEach, afterEach } from "node:test";
// Shell regressions from the UI audit: rich and source find, menus, sidebar footer, file context menu, dialogs, theme contrast, tables, Learning selection.
import { expect } from "playwright/test";
import { desktopElectron as electron } from "./desktop-launch.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { closeElectron, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";
import { menuCommand } from "./menu-command.mjs";
import { appReady } from "./app-readiness.mjs";
import { createTranslator } from "../shared/i18n.mjs";
import { displayItem, openView, viewWord } from "./shell-views.mjs";
import { graphNames } from "./graph-names.mjs";

const scratch = mkdtempSync(path.join(os.tmpdir(), "omarkie-shell-regressions-desktop-"));
process.once("exit", () => rmSync(scratch, { recursive: true, force: true }));

const t = createTranslator("en");
const es = JSON.parse(await readFile(new URL("../shared/locales/es/shell.json", import.meta.url), "utf8"));
const pass = label => console.log("PASS:", label);
const filler = Array.from({ length: 14 }, (_, index) => `Paragraph ${index + 1} keeps the page long enough to select words near the bottom edge of the window.`).join("\n\n");
const notes = {
  "find.md": `# Find\n\nPlain one and Plain two and Plain three.\n\n- [ ] Buy milk\n- [x] Water plants\n\n$$\nx^2+y^2=z^2\n$$\n\n${filler}\n`,
  "tables.md": "# Table\n\n| Drug | Starting dose | Maximum dose | Monitoring | Notes |\n|---|---|---|---|---|\n| Furosemide | 20 mg | 600 mg | Potassium | Give in the morning so night-time diuresis does not wake the patient |\n| Spironolactone | 12.5 mg | 50 mg | Potassium and creatinine | Hold when potassium rises above five or creatinine keeps climbing |\n",
  "contrast.md": "---\ntitle: Example\n---\n# Contrast\n\n[A reference](https://example.test/reference) and an inline `code sample`.\n\n```js\n// A source comment\nconst total = 3;\nconsole.log(\"sample\");\n```\n",
  "study.md": "# Study\n\n[toc]\n\n## Review plan\n\nThe **review target** is a worked example.\n",
  "a-very-long-file-name-that-keeps-going-well-past-the-sidebar-width-for-the-tree.md": "# Long\n",
  ...Object.fromEntries(Array.from({ length: 10 }, (_, index) => [`graph-note-${index}-with-a-long-name-that-must-not-cover-its-neighbours.md`, `# Graph note ${index}\n`])),
};
const themes = ["light", "paper", "mist", "dark", "midnight", "forest", "toypora", "toypora-night", "toypora-omarchy", "toyzetlr", "toyzetlr-night", "omarchy", "omarchy-toypora", "omarchy-dark", "omarchy-light", "omarchy-rose-pine", "omarchy-rose-pine-dawn"];

// Paints the element's background stack on a 1×1 canvas, then its text colour, and returns the WCAG ratio of the two pixels.
const contrastScript = () => {
  const canvas = document.createElement("canvas"); canvas.width = canvas.height = 1;
  const g = canvas.getContext("2d", { willReadFrequently: true });
  const paint = colours => { g.globalCompositeOperation = "copy"; g.fillStyle = "#fff"; g.fillRect(0, 0, 1, 1); g.globalCompositeOperation = "source-over"; for (const colour of colours) { g.fillStyle = colour; g.fillRect(0, 0, 1, 1); } return [...g.getImageData(0, 0, 1, 1).data].slice(0, 3); };
  const luminance = rgb => rgb.reduce((sum, value, index) => { value /= 255; return sum + [0.2126, 0.7152, 0.0722][index] * (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4); }, 0);
  const backgrounds = element => { const list = []; for (let node = element; node; node = node.parentElement) { const colour = getComputedStyle(node).backgroundColor; list.unshift(colour); if (!colour.startsWith("rgba") && !colour.includes("/")) break; } return list; };
  window.__contrast = (element, colour) => { const stack = backgrounds(element), a = luminance(paint(stack)), b = luminance(paint([...stack, colour ?? getComputedStyle(element).color])); return +((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)).toFixed(2); };
  // Each control is hit-tested at five points along its middle row, so a narrow overlay cannot slip between samples.
  // Controls whose middle lies outside the viewport cannot be hit-tested and are skipped.
  window.__covered = selector => [...document.querySelectorAll(selector)].filter(element => element.getClientRects().length).flatMap(element => { const box = element.getBoundingClientRect(), y = box.y + box.height / 2; if (y > innerHeight || box.x + box.width / 2 > innerWidth) return []; const hits = [0.1, 0.3, 0.5, 0.7, 0.9].map(share => document.elementFromPoint(box.x + box.width * share, y)), hit = hits.find(node => !node || (node !== element && !element.contains(node))); return hits.includes(hit) ? [`${element.getAttribute("aria-label") || element.textContent.trim()} -> ${hit?.closest("[aria-label]")?.getAttribute("aria-label") || hit?.className}`] : []; });
};

let application, page, folder, findFile, findBytes;
const errors = [];
async function launch(language, width = 1440, height = 900) {
  const home = await realpath(await mkdtemp(path.join(scratch, `omarkie-shell-${language}-`))), folder = path.join(home, "vault");
  await mkdir(folder, { recursive: true });
  const documents = [];
  for (const [name, content] of Object.entries(notes)) {
    const file = path.join(folder, name); await writeFile(file, content);
    documents.push({ id: name, path: file, name, content, savedContent: content, diskHash: createHash("sha256").update(content).digest("hex"), lineEnding: "\n" });
  }
  await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, activeId: "find.md", folder, documents: documents.slice(0, 2) }));
  const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: language });
  delete env.ELECTRON_RUN_AS_NODE; delete env.OMARKIE_DEV_URL;
  if (process.env.OMARKIE_SHELL_DEV_URL) env.OMARKIE_DEV_URL = process.env.OMARKIE_SHELL_DEV_URL;
  application = await electron.launch({ args: [process.cwd(), ...headlessArguments], env });
  page = await application.firstWindow(); page.setDefaultTimeout(15000);
  page.on("pageerror", error => errors.push(error.message));
  await page.addInitScript(contrastScript);
  await resize(width, height); await page.reload(); await appReady(application, page);
  return folder;
}
const resize = async (width, height) => {
  await application.evaluate(({ BrowserWindow }, [width, height]) => BrowserWindow.getAllWindows()[0].setContentSize(width, height), [width, height]);
  // A key pressed before the page has its new width is answered at the old one, and the size change then closes the drawer.
  await page.waitForFunction(([width, height]) => innerWidth === width && innerHeight === height, [width, height]);
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
};
const rich = () => page.locator(".document-editor:not([hidden]) .rich-document");
const focused = selector => page.evaluate(selector => !!document.activeElement?.matches(selector), selector);
const openNote = async name => { if (!await page.locator(".sidebar .file-select").first().isVisible() || await page.locator(".sidebar .tree-entry").count()) await page.keyboard.press("Control+Shift+2"); await page.locator(".sidebar .file-select").filter({ hasText: name }).first().click(); await expect(page.locator(".document-title")).toContainText(name.replace(/\.md$/, "")); };
async function theme(id) {
  await page.evaluate(id => { localStorage.setItem("omarkie-theme", id); localStorage.setItem("omarkie-theme-chosen", "true"); }, id);
  await page.reload(); await page.waitForFunction(id => document.documentElement.dataset.theme === id && performance.getEntriesByName("omarkie:first-document-painted").length > 0, id);
}
// Every Navigate and quick-action control is clickable at its centre, none overlaps another, and the bottom row shares one baseline.
// Quick actions are View/Study/Sync groups of one-job buttons (no menus); the sidebar footer is one Navigate row.
async function footerClear(label) {
  const result = await page.evaluate(() => {
    const groups = [...document.querySelectorAll(".quick-actions > *")].map(group => group.matches('[role="group"].quick-group') ? group.getAttribute("aria-label") : `stray ${group.tagName}`);
    const menus = document.querySelectorAll('.quick-actions button[aria-haspopup="menu"]').length;
    const navigate = document.querySelector('.sidebar-footer[role="group"]')?.getAttribute("aria-label") ?? null;
    const quick = [...document.querySelectorAll(".quick-actions button")].map(element => element.getBoundingClientRect());
    const footer = [...document.querySelectorAll(".sidebar-footer button")].map(element => element.getBoundingClientRect());
    const footerRows = new Set(footer.map(box => Math.round(box.top))).size;
    const overlaps = quick.flatMap(a => footer.filter(b => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom)).length;
    // Footer buttons beside the quick actions share their baseline; the ones that no longer fit sit in a row above.
    const misaligned = footer.filter(box => box.top < quick[0].bottom && quick[0].top < box.bottom).concat(quick).filter(box => Math.abs(box.bottom - quick[0].bottom) > 1).length;
    return { groups, menus, navigate, footerRows, overlaps, misaligned, covered: window.__covered(".quick-actions button, .sidebar-footer button") };
  });
  assert.ok(result.groups.length > 0 && result.groups.every(name => [t("View"), t("Study"), t("Sync")].includes(name)) && result.groups[0] === t("View"), `${label}: quick-action groups ${JSON.stringify(result.groups)}`);
  assert.deepEqual({ ...result, groups: undefined }, { groups: undefined, menus: 0, navigate: t("Navigate"), footerRows: 1, overlaps: 0, misaligned: 0, covered: [] }, label);
}

beforeEach(async context => {
  errors.length = 0;
  folder = await launch(context.name.startsWith("ES ") ? "es" : "en");
  findFile = path.join(folder, "find.md"); findBytes = await readFile(findFile);
});
afterEach(async () => {
  try { assert.deepEqual(errors, [], "no renderer errors"); } finally { if (application) await closeElectron(application); application = null; }
});

test("D1 rich find Enter cycles matches without editing or moving focus", async () => {
  // D1: Enter steps through matches with focus kept in the find field; the document is never edited; Esc closes the bar.
  await rich().getByText("Plain one", { exact: false }).click(); await page.keyboard.press("Control+Home");
  const before = await rich().textContent();
  await page.keyboard.press("Control+f"); await expect(page.locator(".rich-search input").first()).toBeFocused();
  await page.keyboard.type("Plain");
  for (const status of ["1 / 3", "2 / 3", "3 / 3", "1 / 3"]) {
    await page.keyboard.press("Enter");
    await expect(page.locator(".rich-search [role=status]")).toHaveText(status);
    assert.equal(await focused(".rich-search input"), true, `focus stays in the find field at ${status}`);
  }
  assert.equal(await rich().textContent(), before); assert.ok((await readFile(findFile)).equals(findBytes));
  pass("D1 rich find: Enter ×4 steps 1/3→2/3→3/3→1/3, focus stays in the field, text and file bytes unchanged");
});


test("T5 rich find tabs through Replace before Close", async () => {
  await page.keyboard.press("Control+f");
  const bar = page.getByRole("search");
  const find = bar.getByRole("textbox", { name: t("查找内容") });
  const replace = bar.getByRole("textbox", { name: t("替换内容") });
  const close = bar.getByRole("button", { name: t("关闭查找") });
  await expect(find).toBeFocused();
  const visited = [];
  for (let count = 0; count < 12; count++) {
    await page.keyboard.press("Tab");
    if (await replace.evaluate(element => document.activeElement === element)) visited.push("replace");
    if (await close.evaluate(element => document.activeElement === element)) { visited.push("close"); break; }
  }
  assert.deepEqual(visited, ["replace", "close"]);
});

test("T5 Table size Escape returns to the button without changing the table", async () => {
  await openNote("tables.md");
  await rich().locator("td").nth(1).click();
  const trigger = page.locator(".table-tools").getByRole("button", { name: t("Table size"), exact: true });
  await trigger.press("Enter");
  const picker = page.getByRole("dialog", { name: t("Table size"), exact: true });
  await picker.getByRole("spinbutton").press("ArrowDown");
  await page.keyboard.press("Escape");
  await expect(picker).toBeHidden();
  await expect(trigger).toBeFocused({ timeout: 2_000 });
  await expect(rich().locator("table tr")).toHaveCount(3);
});

test("T5 generated TOC hides its source marker in Learning", async () => {
  await openNote("study.md");
  await page.keyboard.press("Control+Shift+Y");
  const toc = rich().getByRole("navigation", { name: t("正文目录") });
  await expect(toc.getByRole("link", { name: "Review plan" })).toBeVisible();
  await expect(rich().getByText("[toc]", { exact: true })).toBeHidden({ timeout: 2_000 });
  assert.match(await readFile(path.join(folder, "study.md"), "utf8"), /^\[toc\]$/m);
});

test("T5 Learning has one Layers title and its rows share one icon and one label line", async () => {
  await page.keyboard.press("Control+Shift+Y");
  const sidebar = page.locator(".sidebar");
  await expect(sidebar.locator(".sidebar-switcher")).toHaveText(t("Layers"));
  const rail = sidebar.getByRole("region", { name: t("Layers") });
  await expect(rail.getByRole("heading", { name: t("Layers"), exact: true })).toHaveCount(0);
  await expect.poll(() => rail.locator("[data-glass-layer-row]").count()).toBeGreaterThan(1);
  const lines = await rail.locator("[data-glass-layer-row]").evaluateAll(rows => rows.map(row =>
    [row.querySelector("svg"), row.querySelector(".glass-layer-name")].map(part => Math.round(part.getBoundingClientRect().left))));
  assert.ok(lines.length > 1);
  for (const line of lines) assert.deepEqual(line, lines[0]);
});

test("T5 Reader slides both columns away without Learning mode and brings them back", async () => {
  const shell = page.locator(".app-shell"), sidebar = page.locator(".sidebar"), toggle = page.getByTestId("page-only-toggle"), history = page.getByTestId("history-button");
  // A hidden window starts a slide only when a frame is asked for, so every reading asks for one and lets the slide end.
  const width = () => page.locator(".writing-area").evaluate(async element => {
    await new Promise(requestAnimationFrame);
    await Promise.allSettled(document.getAnimations().filter(animation => animation instanceof CSSTransition).map(animation => animation.finished));
    return Math.round(element.getBoundingClientRect().width);
  });
  await expect(page.getByTestId("learning-mode-toggle")).toHaveAttribute("aria-pressed", "false");
  await history.click();
  await expect(page.locator(".payload-panel")).toBeVisible();
  const before = await width();
  // The preset key works without Learning mode too, both ways, and does not switch it on.
  for (const on of ["true", "false"]) {
    await page.keyboard.press("Control+Alt+1");
    await page.waitForTimeout(600);
    await expect(toggle).toHaveAttribute("aria-pressed", on);
    await expect(shell).not.toHaveClass(/learning-mode/);
  }
  for (const leave of [() => toggle.click(), () => page.keyboard.press("Escape"), () => page.keyboard.press("F10")]) {
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await expect(sidebar).toBeHidden(); await expect(page.locator(".payload-panel")).toBeHidden();
    await expect.poll(async () => await width() === await page.evaluate(() => innerWidth)).toBe(true);
    await leave();
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await expect(shell).not.toHaveClass(/page-sliding/);
    await expect(sidebar).toBeVisible(); await expect(page.locator(".payload-panel")).toBeVisible();
    assert.equal(await width(), before);
  }
  await history.click();
});

test("T5 Tutor renders markdown emphasis in its source quote", async () => {
  await openNote("study.md");
  await page.keyboard.press("Control+Shift+Y");
  await rich().locator("strong").filter({ hasText: "review target" }).click();
  await page.getByRole("button", { name: t("Tutor"), exact: true }).click();
  const tutor = page.getByRole("complementary", { name: t("Tutor"), exact: true });
  await expect(tutor.locator("summary strong")).toHaveText("review target", { timeout: 2_000 });
  await tutor.locator("summary").click();
  await expect(tutor.locator("details p strong")).toHaveText("review target");
});

test("D17 rich find has the accent focus ring", async () => {
  await page.keyboard.press("Control+f"); await expect(page.locator(".rich-search input").first()).toBeFocused();
  // D17: the find field shows the app's 2 px accent ring, not the UA ring.
  assert.deepEqual(await page.locator(".rich-search input").first().evaluate(input => [getComputedStyle(input).outlineStyle, getComputedStyle(input).outlineWidth]), ["solid", "2px"]);
  pass("D17 rich find field focus ring is 2px solid accent");
});

test("D1 rich find stays open after Enter and closes on Escape", async () => {
  await page.keyboard.press("Control+f"); await page.keyboard.type("Plain"); await page.keyboard.press("Enter");
  await expect(page.locator(".rich-search"), "find remains open after stepping through a match").toBeVisible();
  await page.keyboard.press("Escape"); await expect(page.locator(".rich-search")).toHaveCount(0);
});

test("D25 task checkboxes expose their item text", async () => {
  // D25: task checkboxes are named by their item text.
  await expect(rich().getByRole("checkbox", { name: "Buy milk", exact: true })).toHaveCount(1);
  await expect(rich().getByRole("checkbox", { name: "Water plants", exact: true })).toHaveCount(1);
  pass("D25 task checkboxes carry their item text as accessible name");
});

test("D25 MathJax exposes the rendered equation by its TeX", async () => {
  const equation = rich().getByRole("img", { name: "x^2+y^2=z^2", exact: true });
  await expect(equation).toBeVisible();
  assert.equal(await equation.evaluate(node => node.tagName.toLowerCase()), "svg");
});

test("D8 menu items are not covered by quick actions", async () => {
  // D8: every enabled item of every menu-bar menu is clickable at its centre (quick actions no longer paint over them).
  const menuCount = await page.locator(".menu-bar-item > button").count();
  for (let index = 0; index < menuCount; index++) {
    await page.locator(".menu-bar-item > button").nth(index).click();
    await expect(page.locator(".menu-bar-panel")).toBeVisible();
    // A long panel scrolls: bring each item into the panel's scrollport before hit-testing it.
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll(".menu-bar-panel button:not([disabled])")].flatMap(item => {
      item.scrollIntoView({ block: "nearest" }); item.dataset.d8 = "";
      try { return window.__covered("[data-d8]"); } finally { delete item.dataset.d8; }
    })), [], `menu ${index}`);
    await page.keyboard.press("Escape"); await expect(page.locator(".menu-bar-panel")).toHaveCount(0);
  }
  pass(`D8 all ${menuCount} menu-bar panels take clicks at every item centre`);
});

test("D14a menu keyboard navigation returns focus to each opener", async () => {
  // D14a: Esc from inside a menu-bar menu or the sidebar switcher returns focus to its trigger; the bottom bar holds no menu to escape from.
  const fileMenu = page.locator(".menu-bar-item > button").nth(1);
  await fileMenu.focus(); await page.keyboard.press("Enter");
  await expect(page.locator(".menu-bar-panel button:not([disabled])").first()).toBeFocused();
  await page.keyboard.press("End");
  await expect(page.locator(".menu-bar-panel button:not([disabled])").last()).toBeFocused();
  await page.keyboard.press("Home");
  await expect(page.locator(".menu-bar-panel button:not([disabled])").first()).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(page.locator(".menu-bar-item > button").nth(2)).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator(".menu-bar-panel button:not([disabled])").first()).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(fileMenu).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator(".menu-bar-panel button:not([disabled])").first()).toBeFocused();
  await page.keyboard.press("Escape"); await expect(page.locator(".menu-bar-panel")).toHaveCount(0); await expect(fileMenu).toBeFocused();
  const switcher = page.locator(".sidebar-switcher");
  await switcher.focus(); await page.keyboard.press("Enter"); await page.keyboard.press("Tab");
  assert.equal(await focused(".sidebar-switcher-menu button"), true);
  await page.keyboard.press("Escape"); await expect(page.locator(".sidebar-switcher-menu")).toHaveCount(0); await expect(switcher).toBeFocused();
  await expect(page.locator('.quick-actions [aria-haspopup="menu"], .sidebar-footer [aria-haspopup="menu"]')).toHaveCount(0);
  pass("D14a Esc returns focus to the menu-bar trigger and the sidebar switcher; the bottom bar has no menus");
});

test("D7 About Escape returns focus to its opener", async () => {
  // D7: About closes on Esc and focus returns to the menu trigger that opened it.
  const appMenu = page.locator(".menu-bar-item > button").first();
  await appMenu.focus(); await page.keyboard.press("Enter");
  await expect(page.locator(".menu-bar-panel button").first()).toBeFocused(); await page.keyboard.press("Enter");
  const about = page.getByRole("dialog", { name: t("关于 Omarkie"), exact: true });
  await expect(about).toBeVisible(); await page.keyboard.press("Escape");
  await expect(about).toHaveCount(0); await expect(appMenu).toBeFocused();
  pass("D7 About closes on Esc and focus returns to its opener");
});

test("D14b word count Escape returns focus to its opener", async () => {
  // D14b: the word-count dialog returns focus to the status-bar button.
  const words = page.locator("#footer-word-count-label");
  await words.click(); await expect(page.getByRole("dialog", { name: t("字数统计"), exact: true })).toBeVisible();
  await page.keyboard.press("Escape"); await expect(page.getByRole("dialog", { name: t("字数统计"), exact: true })).toHaveCount(0); await expect(words).toBeFocused();
  pass("D14b word-count dialog Esc returns focus to the status-bar button");
});

test("D17 Insert Footnote has the accent focus ring", async () => {
  // D17: Insert Footnote textarea shows the accent ring.
  await page.locator(".menu-bar-item > button").filter({ hasText: t("段落") }).focus(); await page.keyboard.press("Enter");
  await page.locator(".menu-bar-panel").getByRole("menuitem", { name: t("脚注…"), exact: true }).focus(); await page.keyboard.press("Enter");
  const textarea = page.locator(".utility-dialog textarea").first(); await textarea.focus();
  assert.deepEqual(await textarea.evaluate(input => [getComputedStyle(input).outlineStyle, getComputedStyle(input).outlineWidth]), ["solid", "2px"]);
  await page.keyboard.press("Escape"); await expect(page.locator(".utility-dialog")).toHaveCount(0);
  pass("D17 Insert Footnote textarea focus ring is 2px solid accent");
});

test("D16 utility checkbox labels remain single-line", async () => {
  // D16: Search Folder and Text Encoding checkboxes sit on one line with their text.
  await page.keyboard.press("Control+Shift+F");
  const matchCase = page.locator(".utility-dialog label").filter({ has: page.locator("input[type=checkbox]") }).first();
  assert.deepEqual(await matchCase.evaluate(label => [getComputedStyle(label).flexDirection, label.getBoundingClientRect().height < 30]), ["row", true]);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: t("更改文本编码"), exact: true }).click();
  const bom = page.locator(".utility-dialog label").filter({ has: page.locator("input[type=checkbox]") }).first();
  assert.deepEqual(await bom.evaluate(label => [label.getBoundingClientRect().height < 30, label.querySelector("input").getBoundingClientRect().width < 30]), [true, true]);
  await page.keyboard.press("Escape"); await expect(page.locator(".utility-dialog")).toHaveCount(0);
  pass("D16 Match case and BOM checkboxes are single-line checkbox options");
});

test("D26 preference action buttons have matching borders", async () => {
  // D26: Manage Plugins… and Choose Pandoc… are bordered like their sibling buttons.
  await page.keyboard.press("Control+,");
  for (const name of [t("管理插件…"), t("选择 Pandoc…")]) assert.deepEqual(await page.getByRole("button", { name, exact: true }).evaluate(button => [getComputedStyle(button).borderTopStyle, getComputedStyle(button).borderTopWidth]), ["solid", "1px"], name);
  pass("D26 Manage Plugins… and Choose Pandoc… have the 1px button border");
});

test("Preferences opens on the dialog: Page Down scrolls it and keeps the interface language", async () => {
  // Seeded monkey run (focus mode, seed 1503951642): one arrow key in freshly opened Preferences changed the
  // focused Interface Language select, and the language switch reloaded the window under the run.
  // A hidden window scrolls without a frame that reports it: scrollTop stays 0 although the dialog moved.
  await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].showInactive());
  await page.keyboard.press("Control+,");
  const preferences = page.getByRole("dialog", { name: t("偏好设置"), exact: true }), language = preferences.getByLabel(t("界面语言"), { exact: true });
  await expect(language).toHaveValue("en");
  await expect(preferences, "Preferences takes the focus, not its first field").toBeFocused();
  await page.keyboard.press("PageDown");
  await expect.poll(() => preferences.evaluate(dialog => dialog.scrollTop), { message: "Page Down scrolls Preferences" }).toBeGreaterThan(0);
  await expect(language).toHaveValue("en");
  assert.equal(existsSync(path.join(path.dirname(folder), "language")), false, "no interface language was saved");
  pass("Page Down in freshly opened Preferences scrolls the dialog; the interface language stays English");
});

test("D19 theme previews start at the same height in each row", async () => {
  await page.keyboard.press("Control+,");
  const grid = page.getByRole("group", { name: t("内置主题"), exact: true });
  await expect(grid).toBeVisible();
  const rows = await grid.evaluate(group => {
    const rows = new Map();
    for (const card of group.querySelectorAll("button")) {
      const row = Math.round(card.getBoundingClientRect().top);
      if (!rows.has(row)) rows.set(row, []);
      rows.get(row).push(card.querySelector(".theme-preview").getBoundingClientRect().top);
    }
    return Array.from(rows.values()).filter(row => row.length > 1);
  });
  assert.ok(rows.length > 1, "the real theme grid spans multiple rows");
  for (const row of rows) assert.ok(Math.max(...row) - Math.min(...row) <= 1, `preview tops: ${row.join(", ")}`);
});

test("D4 sidebar footer remains clear with Payload and Learning", async () => {
  // D4: quick actions and the sidebar footer never overlap; Payload adds a quick action.
  await page.keyboard.press("Escape"); await expect(page.locator(".utility-dialog")).toHaveCount(0);
  await footerClear("1440 normal");
  await page.keyboard.press("Escape"); await expect(page.locator(".utility-dialog")).toHaveCount(0);
  await expect(page.getByRole("button", { name: t("Payload"), exact: true }).first()).toBeVisible();
  await footerClear("1440 Payload");
  await page.keyboard.press("Control+Shift+Y"); await expect(page.locator(".app-shell.learning-mode")).toHaveCount(1);
  await footerClear("1440 Learning Payload");
  await page.keyboard.press("Control+Shift+Y"); await expect(page.locator(".app-shell.learning-mode")).toHaveCount(0);
  pass("D4 quick actions and sidebar footer: no overlap, aligned, all clickable (1440: normal, Payload, Learning)");
});

test("D9 file context menu keeps roving focus and valid roles", async () => {
  // D9: Shift+F10 focuses the first menu item, arrows rove, Esc returns to the row; axe finds no required-children violation.
  const row = page.locator(".sidebar .file-select").filter({ hasText: "find" }).first();
  await row.focus();
  await page.evaluate(() => new Promise(requestAnimationFrame));
  await expect(row).toBeFocused();
  await page.keyboard.press("Shift+F10");
  const items = page.locator(".file-context-menu [role=menuitem]");
  await expect(items.first()).toBeFocused(); await page.keyboard.press("ArrowDown"); await expect(items.nth(1)).toBeFocused();
  await page.keyboard.press("End"); await expect(items.last()).toBeFocused(); await page.keyboard.press("ArrowDown"); await expect(items.first()).toBeFocused();
  await page.evaluate(await readFile(new URL("../node_modules/axe-core/axe.min.js", import.meta.url), "utf8") + "\n;undefined");
  assert.deepEqual(await page.evaluate(async () => (await window.axe.run(document.querySelector(".file-context-menu"), { runOnly: ["aria-required-children", "aria-required-parent"] })).violations.map(violation => `${violation.id}: ${violation.nodes.map(node => node.failureSummary).join(" | ")}`)), []);
  await page.keyboard.press("Escape"); await expect(page.locator(".file-context-menu")).toHaveCount(0); await expect(row).toBeFocused();
  pass("D9 file context menu: first item focused, arrow/End roving, Esc returns to the row, axe clean");
});

test("D2 D5 D17 source find remains legible and focused", async () => {
  // D2 + D5 + D17: the source find panel reads in dark themes at 12 px with the accent ring.
  await theme("omarchy-dark");
  await rich().getByText("Plain one", { exact: false }).click(); await page.keyboard.press("Control+/");
  await page.locator(".document-editor:not([hidden]) .cm-content").click(); await page.keyboard.press("Control+f");
  const panel = page.locator(".cm-search"); await expect(panel).toBeVisible();
  const sizes = await panel.evaluate(root => [...root.querySelectorAll(".cm-textfield, .cm-button, label")].map(element => getComputedStyle(element).fontSize));
  assert.deepEqual([...new Set(sizes)], ["12px"]);
  const labels = await panel.evaluate(root => [...root.querySelectorAll("label")].map(label => window.__contrast(label)));
  assert.ok(labels.length && labels.every(ratio => ratio >= 4.5), `source find labels ${labels}`);
  assert.deepEqual(await page.locator(".cm-search .cm-textfield").first().evaluate(input => [document.activeElement === input, getComputedStyle(input).outlineStyle, getComputedStyle(input).outlineWidth]), [true, "solid", "2px"]);
  pass(`D2/D5/D17 source find: labels ${Math.min(...labels)}:1 in omarchy-dark, controls 12px, 2px accent ring`);
  await page.keyboard.press("Escape"); await page.keyboard.press("Control+/");
});

test("D3 D23 selected file tree rows remain readable and bounded", async () => {
  await theme("omarchy-dark");
  // D3 + D23: File Tree selection uses the theme's selected token and long names ellipsize instead of scrolling.
  await page.keyboard.press("Control+Shift+3");
  const selected = page.locator(".tree-entry.selected");
  await expect(selected).toHaveCount(1);
  const tree = await selected.evaluate(button => ({ ratio: window.__contrast(button.querySelector("span:last-child")), full: Math.abs(button.getBoundingClientRect().width - button.parentElement.getBoundingClientRect().width) < 1 }));
  assert.ok(tree.ratio >= 4.5 && tree.full, JSON.stringify(tree));
  const body = await page.locator(".sidebar-body").evaluate(element => [element.scrollWidth, element.clientWidth]);
  assert.ok(body[0] <= body[1] + 1, `tree scroll ${body}`);
  const long = page.locator(".tree-entry").filter({ hasText: "a-very-long-file-name" });
  assert.deepEqual(await long.evaluate(button => [getComputedStyle(button.querySelector("span:last-child")).textOverflow, button.title.startsWith("a-very-long-file-name")]), ["ellipsis", true]);
  pass(`D3/D23 File Tree: selected row ${tree.ratio}:1 full width in omarchy-dark; long name ellipsized, no horizontal scroll`);
  await page.keyboard.press("Control+Shift+2");
});

test("D11 D15 muted and selected UI text meets contrast", async () => {
  const report = {};
  for (const id of themes) {
    await theme(id);
    await page.keyboard.press("Control+p"); await expect(page.locator(".quick-open-results button[aria-selected=true]")).toHaveCount(1);
    const ratios = await page.evaluate(() => {
      const probe = background => { const element = document.createElement("div"); element.style.cssText = `color:var(--muted);background:${background}`; element.textContent = "x"; document.body.append(element); const ratio = window.__contrast(element); element.remove(); return ratio; };
      const selected = document.querySelector(".quick-open-results button[aria-selected=true] small");
      return { paper: probe("var(--paper)"), sidebar: probe("var(--sidebar)"), selected: selected ? window.__contrast(selected) : null };
    });
    await page.keyboard.press("Escape");
    await page.keyboard.press("Control+,");
    const selectedTheme = page.locator(".theme-choice[aria-pressed=true] .theme-choice-note");
    await expect(selectedTheme).toBeVisible();
    ratios.themeNote = await selectedTheme.evaluate(note => window.__contrast(note));
    await page.keyboard.press("Escape");
    report[id] = ratios;
    assert.ok(ratios.paper >= 4.5 && ratios.sidebar >= 4.5, `${id} muted ${JSON.stringify(ratios)}`);
    assert.ok(ratios.selected >= 4.5 && ratios.themeNote >= 4.5, `${id} selected rows ${JSON.stringify(ratios)}`);
  }
  console.log("muted contrast", JSON.stringify(report));
  pass(`D11/D15 muted and selected rows ≥4.5:1 in all ${themes.length} themes`);
});

test("D24 Compare versions headers and changed-line numbers meet contrast", async () => {
  await writeFile(path.join(folder, "find.sync-conflict-20200101-000000-OTHER01.md"), "# Find\n\nAn incoming change.\n");
  await page.locator(".sync-banner").getByRole("button", { name: t("Compare versions"), exact: true }).click();
  const dialog = page.getByRole("dialog", { name: t("Compare versions"), exact: true });
  await expect(dialog.getByText("An incoming change.", { exact: true })).toBeVisible();
  for (const selector of [".version-pane header span", "[data-changed] .version-number"]) {
    const ratios = await dialog.locator(selector).evaluateAll(nodes => nodes.map(node => window.__contrast(node)));
    assert.ok(ratios.length >= 2 && ratios.every(ratio => ratio >= 4.5), `${selector}: ${ratios.join(", ")}`);
  }
});

test("D11 D25 rendered document tokens meet contrast", async () => {
  await openNote("contrast.md");
  await expect.poll(async () => {
    const session = JSON.parse(await readFile(path.join(path.dirname(folder), "session.json"), "utf8"));
    return session.documents.find(document => document.id === session.activeId)?.name;
  }).toBe("contrast.md");
  const unreadable = [];
  for (const id of themes) {
    await theme(id);
    await expect(rich().locator(".hljs-keyword")).toBeVisible();
    const text = rich().locator("a, :not(pre) > code, .hljs-comment, .hljs-keyword, .hljs-string, .hljs-number, .hljs-title");
    const ratios = await text.evaluateAll(elements => elements.filter(element => element.getClientRects().length).map(element => ({ text: element.textContent, ratio: window.__contrast(element) })));
    assert.ok(ratios.length >= 6, `${id}: link, inline code and syntax colours rendered`);
    unreadable.push(...ratios.filter(value => value.ratio < 4.5).map(value => ({ theme: id, ...value })));
  }
  assert.deepEqual(unreadable, [], "document text contrast");
  pass(`D11/D25 links, inline code, comments and syntax text ≥4.5:1 in all ${themes.length} themes`);
});

test("D28 source tokens meet contrast without treating YAML as a heading", async () => {
  await openNote("contrast.md");
  await rich().getByRole("heading", { name: "Contrast", exact: true }).click();
  await page.keyboard.press("Control+/");
  const code = page.locator(".document-editor:not([hidden]) .source-surface:not([hidden]) .cm-content");
  await expect(code).toBeVisible();
  const yaml = code.locator(".cm-line").nth(1);
  assert.equal(await yaml.textContent(), "title: Example");
  assert.deepEqual(await yaml.evaluate(line => [...line.querySelectorAll("span")].filter(span => +getComputedStyle(span).fontWeight >= 600
    || getComputedStyle(span).textDecorationLine.includes("underline")).map(span => span.textContent)), [], "frontmatter is not a Markdown heading");
  const sourceColours = [];
  for (const id of themes) {
    await theme(id);
    if (!await code.isVisible()) await page.keyboard.press("Control+/");
    await expect(code).toBeVisible();
    const ratios = await code.locator(".cm-line span").evaluateAll(spans => spans.filter(span => span.getClientRects().length)
      .map(span => ({ text: span.textContent, ratio: window.__contrast(span) })));
    sourceColours.push(...ratios.filter(value => value.ratio < 4.5).map(value => ({ theme: id, ...value })));
  }
  assert.deepEqual(sourceColours, [], "source tokens reach 4.5:1 across themes");
  await page.keyboard.press("Control+/");
  pass("D28 source syntax is readable across 17 themes; YAML frontmatter is not a setext heading");
});

test("D20 vault graph labels fit and nodes open by keyboard", async () => {
  await menuCommand(page, "Document tools…");
  const graphTools = page.getByRole("dialog", { name: "Document tools", exact: true });
  await graphTools.getByRole("button", { name: "Vault graph", exact: true }).click();
  await graphTools.getByRole("button", { name: "Refresh vault index", exact: true }).click();
  const graph = graphTools.getByRole("group", { name: "Vault graph", exact: true });
  await expect(graph).toBeVisible();
  await expect(graph).toHaveAttribute("aria-busy", "false");
  await page.evaluate(() => document.fonts.ready);
  const names = await graphNames(graph);
  assert.deepEqual(names.cut, [], "graph names stay inside the picture and clear of its buttons");
  assert.ok(names.drawn.some(text => text.endsWith("…")), "long names show an ellipsis");
  await page.evaluate(await readFile(new URL("../node_modules/axe-core/axe.min.js", import.meta.url), "utf8") + "\n;undefined");
  assert.deepEqual(await graph.evaluate(async section => (await window.axe.run(section, { runOnly: ["nested-interactive", "aria-allowed-role"] })).violations.map(value => value.id)), []);
  await page.screenshot({ path: path.join(process.env.OMARKIE_EVIDENCE || path.dirname(folder), "shell-graph.png") });
  await graph.getByRole("button", { name: "find.md", exact: true }).press("Enter");
  await expect(graphTools).toHaveCount(0);
  await expect(page.locator(".document-title")).toContainText("find");
  pass("D20 graph labels stay inside the diagram; node buttons are named, accessible and open by keyboard");
});

test("D21 rendered, source and Clean surfaces have landmarks and reachable scroll", async () => {
  await page.evaluate(await readFile(new URL("../node_modules/axe-core/axe.min.js", import.meta.url), "utf8") + "\n;undefined");
  const audit = () => page.evaluate(async () => (await window.axe.run({
    runOnly: ["region", "landmark-complementary-is-top-level", "page-has-heading-one", "scrollable-region-focusable"]
  })).violations.flatMap(finding => finding.nodes.map(node => `${finding.id}: ${node.target.join(" ")}`)));
  const findings = [];
  await page.keyboard.press("Control+Shift+Y");
  await expect(page.getByRole("region", { name: "Layers", exact: true })).toBeVisible();
  findings.push(...(await audit()).map(issue => `Learning: ${issue}`));
  await page.keyboard.press("Control+Shift+Y");
  await page.keyboard.press("Control+/");
  await expect(page.locator(".document-editor:not([hidden]) .source-surface .cm-content")).toBeVisible();
  findings.push(...(await audit()).map(issue => `Source: ${issue}`));
  await page.keyboard.press("Control+/");
  await expect(page.getByRole("navigation", { name: t("Quick actions"), exact: true })).toHaveClass("quick-actions");
  await menuCommand(page, "Clean converted text…");
  const cleanScroll = page.locator(".clean-layer-scroll");
  await expect(cleanScroll).toBeVisible();
  await cleanScroll.focus();
  await page.keyboard.press("End");
  await expect.poll(() => cleanScroll.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
  findings.push(...(await audit()).map(issue => `Clean: ${issue}`));
  await page.keyboard.press("Escape");
  await expect(cleanScroll).toHaveCount(0);
  pass("D21 quick actions have a landmark; Clean preview scrolls by keyboard");
  assert.deepEqual(findings, []);
});

test("T12 Layers in half a window opens whole beside a readable page and one press closes it", async () => {
  await resize(720, 900);
  const layers = page.getByRole("region", { name: "Layers", exact: true }), heading = rich().getByRole("heading", { name: "Find", exact: true });
  await page.keyboard.press("Control+Shift+Y");
  await expect(layers).toBeVisible({ timeout: 2_000 });
  const box = await layers.boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= 720 * 0.6, `the layer list spans ${box.x} to ${box.x + box.width}`);
  await expect(viewWord(page, "layers")).toBeInViewport({ ratio: 1 });
  await viewWord(page, "layers").click();
  await expect(layers).toHaveCount(0);
  await expect(heading).toBeInViewport({ ratio: 1 });
});

test("D10 tables avoid unnecessary word breaks", async () => {
  // D10: table cells only break words that cannot fit.
  await openNote("tables.md");
  const broken = await rich().evaluate(root => [...root.querySelectorAll("td, th")].flatMap(cell => cell.textContent.split(/\s+/).filter(Boolean).filter(word => { const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT); for (let node = walker.nextNode(); node; node = walker.nextNode()) { const at = node.data.indexOf(word); if (at < 0) continue; const range = document.createRange(); range.setStart(node, at); range.setEnd(node, at + word.length); return new Set([...range.getClientRects()].map(rect => Math.round(rect.top))).size > 1; } return false; })));
  assert.deepEqual(broken, []);
  pass("D10 table cells break no word while other columns have room");
});

test("D12 Learning hides table editing tools", async () => {
  await openNote("tables.md");
  // D12: entering Learning with the caret in a table hides the table tools.
  await rich().locator("td").nth(1).click(); await expect(page.locator(".document-editor:not([hidden]) .table-tools")).toBeVisible();
  await page.keyboard.press("Control+Shift+Y"); await expect(page.locator(".app-shell.learning-mode")).toHaveCount(1);
  await expect(page.locator(".document-editor:not([hidden]) .table-tools")).toBeHidden();
  pass("D12 table tools hidden when Learning makes the page read-only");
});

test("D6 narrow Learning selection actions remain on screen", async () => {
  // D6: the Learning selection actions stay on screen at 720 px wide, selection low on the page.
  await openNote("find.md");
  await page.keyboard.press("Control+Shift+Y"); await expect(page.locator(".app-shell.learning-mode")).toHaveCount(1);
  await resize(720, 900);
  const last = rich().locator("p").filter({ hasText: "Paragraph 14" });
  await last.evaluate(paragraph => paragraph.scrollIntoView({ block: "end" }));
  const box = await last.boundingBox();
  // The paragraph's last line sits under the status bar, so the drag runs along its first line.
  await page.mouse.move(box.x + 8, box.y + 10); await page.mouse.down(); await page.mouse.move(box.x + 160, box.y + 10, { steps: 6 }); await page.mouse.up();
  const popup = page.locator(".layers-selection"); await expect(popup).toBeVisible();
  const offscreen = await popup.evaluate(root => [...root.querySelectorAll("button")].filter(button => { const rect = button.getBoundingClientRect(); return rect.top < 0 || rect.bottom > innerHeight; }).map(button => button.textContent.trim()));
  assert.deepEqual(offscreen, []);
  pass(`D6 Learning selection popup keeps every button on screen at 720×900 (selection at y ${Math.round(box.y + 10)})`);
  await page.keyboard.press("Escape");
});

test("D4 narrow drawer footer remains clear with Payload", async () => {
  await resize(720, 900);
  await page.keyboard.press("Control+Shift+Y"); await expect(page.locator(".app-shell.learning-mode")).toHaveCount(1);
  // D4 at 720 (drawer): the footer stays clear of the quick actions with Payload enabled.
  await page.keyboard.press("Control+Shift+Y"); await expect(page.locator(".app-shell.learning-mode")).toHaveCount(0);
  if (await page.locator(".app-shell.sidebar-hidden").count()) await page.getByRole("button", { name: t("切换侧栏"), exact: true }).click();
  await expect(page.locator(".sidebar")).toBeVisible(); await footerClear("720 drawer Payload");
  pass("D4 quick actions and sidebar footer clear at 720 with Payload");
});

test("S2 narrow Files drawer and Payload are mutually exclusive", async () => {
  // Builds before Payload was on by default gate it behind a preference; the fail-first proof runs one.
  await page.keyboard.press("Control+,"); await expect(page.locator(".utility-dialog")).toBeVisible();
  const enablePayload = page.getByLabel(t("Enable Payload"), { exact: true });
  if (await enablePayload.count()) await enablePayload.check();
  await page.keyboard.press("Escape"); await expect(page.locator(".utility-dialog")).toHaveCount(0);
  await resize(720, 900);
  // S2: at 720 a right panel and the Files drawer never share a half tile.
  if (await page.locator(".app-shell.sidebar-hidden").count()) await page.getByRole("button", { name: t("切换侧栏"), exact: true }).click();
  await page.getByRole("button", { name: t("Payload"), exact: true }).first().click();
  await expect(page.locator("aside.payload-panel")).toBeVisible(); await expect(page.locator(".app-shell.sidebar-hidden")).toHaveCount(1);
  await page.getByRole("button", { name: t("切换侧栏"), exact: true }).click();
  await expect(page.locator(".app-shell.sidebar-hidden")).toHaveCount(0); await expect(page.locator("aside.payload-panel")).toHaveCount(0);
  pass("S2 at 720 px: opening Payload closes the Files drawer and opening the drawer closes Payload");
});

test("ES D13 table tools fit above the text column", async () => {
  // D13: Spanish table tools wrap within the text column.
  await openNote("tables.md"); await rich().locator("td").nth(1).click();
  const tools = page.locator(".document-editor:not([hidden]) .table-tools"); await expect(tools).toBeVisible();
  const fit = await tools.evaluate(element => { const root = document.querySelector(".document-editor:not([hidden]) .rich-document"), right = root.getBoundingClientRect().right - parseFloat(getComputedStyle(root).paddingRight), table = root.querySelector("table").getBoundingClientRect(); return { tools: Math.round(element.getBoundingClientRect().right), column: Math.round(right), above: element.getBoundingClientRect().bottom <= table.top + 1 }; });
  assert.ok(fit.tools <= fit.column + 1 && fit.above, JSON.stringify(fit));
  pass(`D13 ES table tools end at ${fit.tools} within the column (${fit.column}) and stay above the table`);
});

test("ES D27 Glass and background preview use Spanish", async () => {
  // D27: Glass overlay and the background preview line are translated.
  const word = createTranslator("es"), draw = { name: word("Draw", { context: "view" }), exact: true }, menu = page.locator(".menu-bar-panel");
  assert.notEqual(draw.name, "Draw");
  await page.locator(".menu-bar").getByRole("button", { name: word("显示"), exact: true }).click();
  await expect(menu.getByRole("menuitem", draw).or(menu.getByRole("menuitemcheckbox", draw))).toHaveCount(1);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+,");
  await expect(page.locator(".background-preview-text strong")).toHaveText(es["A quieter place to write."]);
  pass("D27 ES: Glass overlay and the background preview line are translated");
});

test("ES D27 read-only plugin caption uses Spanish", async () => {
  await page.keyboard.press("Control+,");
  await page.getByRole("button", { name: createTranslator("es")("管理插件…"), exact: true }).click();
  const readonly = page.locator('[data-plugin-id="read_only"]');
  await readonly.locator("summary").click();
  assert.equal(JSON.parse(await readonly.locator("textarea").inputValue()).SHOW_TEXT, "Solo lectura");
  pass("D27 ES read-only plugin default caption is translated");
});

test("D27 read-only plugin caption uses English", async () => {
  await page.keyboard.press("Control+,");
  await page.getByRole("button", { name: t("管理插件…"), exact: true }).click();
  const readonly = page.locator('[data-plugin-id="read_only"]');
  await readonly.locator("summary").click();
  assert.equal(JSON.parse(await readonly.locator("textarea").inputValue()).SHOW_TEXT, "Read-only");
});

test("L1 one interface: no level dial, the full menu for everyone, and Undo reverts an edit", async () => {
  await expect(page.getByTestId("level-switch")).toHaveCount(0);
  for (const name of ["Simple", "Student", "Research"]) await expect(page.locator("header.toolbar").getByRole("radio", { name: t(name), exact: true })).toHaveCount(0);
  await expect(page.locator(".menu-bar")).toHaveCount(1);
  await rich().getByText("Plain one", { exact: false }).click(); await page.keyboard.press("End");
  await page.keyboard.insertText(" Level edit");
  await expect.poll(() => readFile(findFile, "utf8")).toContain("Level edit");
  await page.keyboard.press("Control+Z");
  await expect.poll(() => readFile(findFile)).toEqual(findBytes);
  pass("L1 one interface: no level dial, menu bar shown, Undo reverts the edit on disk");
});

test("L2 layer keys say how to show Glass, then step the front layer", async () => {
  // With neither Layers nor Draw open no layer shows, so the key says how to show them.
  await page.keyboard.press("Alt+BracketRight");
  await expect(page.getByRole("status").filter({ hasText: t("Glass is off. Press G to show glass, then its layers.") })).toBeVisible();
  // One press right as Layers opens, before its lazy list mounts: the key must wait, not drop.
  await page.keyboard.press("Control+Shift+Y");
  await page.keyboard.press("Alt+BracketRight");
  await expect(page.locator(".app-shell.learning-mode")).toHaveCount(1);
  await expect(page.locator("[data-front-layer]").first()).toBeVisible();
  await page.keyboard.press("Alt+BracketLeft");
  const rail = page.getByRole("region", { name: t("Layers"), exact: true }), tray = page.locator("[data-glass-tray]");
  await viewWord(page, "draw").click();
  await expect(page.locator(".glass-layer[data-glass='on']")).toHaveCount(1);
  await tray.locator('[data-glass-tool="sticker"]').click();
  await page.locator('[data-glass-palette="sticker"] [data-sticker="star"]').click();
  const box = await rich().getByText("Plain one", { exact: false }).boundingBox();
  await page.mouse.click(box.x + box.width * 0.9, box.y + box.height / 2);
  await tray.locator('[data-glass-tool="select"]').click();
  const rows = rail.locator("li.glass-layer-row");
  await expect.poll(() => rows.count()).toBeGreaterThan(0);
  await page.keyboard.press("Alt+BracketRight");
  const badge = page.locator("[data-front-layer]").first();
  await expect(badge).toContainText(t("Front layer: {{layer}}", { layer: "" }));
  await expect(rail.locator("li.glass-layer-row[data-front]")).toHaveCount(1);
  await page.keyboard.press("Alt+BracketLeft");
  await expect(badge).toHaveText(t("Front layer: {{layer}}", { layer: t("All layers") }));
  await expect(rail.locator("li.glass-layer-row[data-front]")).toHaveCount(0);
  pass("L2 Alt+] with Glass off names the fix; with a sticker layer Alt+] fronts it and Alt+[ returns to all layers");
});

test("L3 side tile swaps by key and closes back to the page", async () => {
  // Two notes open in a folder, no Tutor: the ring is second note, board, timeline, then no tile.
  const side = page.locator("aside[data-side-tile]");
  await page.keyboard.press("Control+Alt+s");
  await expect(side).toHaveAttribute("data-side-tile", "note");
  await expect(side.locator("[data-side-note]")).toContainText("Starting dose");
  await page.keyboard.press("Control+Alt+s");
  await expect(side).toHaveAttribute("data-side-tile", "board");
  await expect(page.locator(".app-shell[data-side-tile='board'] .board-shell")).toBeVisible();
  await page.keyboard.press("Control+Alt+s");
  await expect(side).toHaveAttribute("data-side-tile", "timeline");
  await expect(page.locator(".board-shell")).toHaveCount(0);
  await page.keyboard.press("Control+Alt+s");
  await expect(side).toHaveCount(0);
  await expect.poll(() => focused(".document-editor:not([hidden]) [contenteditable='true']")).toBe(true);
  pass("L3 Ctrl+Alt+S swaps second note → board → timeline → none and hands focus back to the page");
});

test("L4 Scratchpad key in Learning saves a doubt", async () => {
  await page.keyboard.press("Control+Shift+Y"); await expect(page.locator(".app-shell.learning-mode")).toHaveCount(1);
  await expect(page.getByRole("region", { name: t("Layers"), exact: true })).toBeVisible();
  await rich().getByText("Plain one", { exact: false }).click();
  await page.keyboard.press("Control+Shift+J");
  const pad = page.locator("[data-scratchpad]");
  await expect(pad.locator("input")).toBeFocused();
  await page.keyboard.type("Why three plains?");
  await page.keyboard.press("Enter");
  await expect(pad).toHaveCount(0);
  await expect(page.getByRole("article", { name: "Why three plains?" })).toBeVisible();
  pass("L4 Ctrl+Shift+J in Learning opens the scratchpad and saves the doubt as a note");
});

test("L5 workspace keys switch presets and bring back a saved Custom mix", async () => {
  await page.keyboard.press("Control+Shift+Y"); await expect(page.locator(".app-shell.learning-mode")).toHaveCount(1);
  const draw = viewWord(page, "draw"), fold = page.locator(".fold-document");
  const press = digit => page.keyboard.press(`Control+Alt+${digit}`);
  const shows = async ({ folded, drawing }) => {
    await expect(fold).toHaveCount(folded ? 1 : 0);
    await expect(draw).toHaveAttribute("aria-pressed", String(drawing));
  };
  const annotate = { folded: false, drawing: true }, study = { folded: true, drawing: false }, both = { folded: true, drawing: false }, plain = { folded: false, drawing: false };
  await expect(page.getByRole("region", { name: t("Layers"), exact: true })).toBeVisible();
  await press(3); await shows(annotate);
  await press(2); await shows(study);
  // Reader hides both bars and every layer; leaving it brings back exactly what was open.
  const pageOnly = page.locator(".app-shell.page-only"), sidebar = page.locator(".sidebar");
  const leaves = [() => page.keyboard.press("Escape"), () => page.getByTestId("page-only-toggle").click(), () => press(1)];
  for (const leave of leaves) {
    await press(1);
    await expect(pageOnly).toHaveCount(1); await expect(sidebar).toBeHidden(); await expect(fold).toHaveCount(0);
    await expect(page.locator(".document-editor:not([hidden]) .rich-document")).toBeFocused();
    await leave();
    await expect(pageOnly).toHaveCount(0); await expect(sidebar).toBeVisible();
    await shows(study); await expect(fold).toBeVisible();
  }
  // A second press takes a preset off and returns to the view before it.
  await press(2); await shows(plain);
  await press(3); await shows(annotate);
  await press(3); await shows(plain);
  // Fold covers Draw while it is open and hands it back when it closes: a mix keeps both.
  const foldKey = () => page.keyboard.press("Control+Shift+H");
  const byHand = async () => { await openView(page, "draw"); await foldKey(); await shows(both); };
  const drawWaits = async () => { await foldKey(); await shows(annotate); await foldKey(); await shows(both); };
  await byHand();
  await (await displayItem(page, t, t("Save workspace…"))).click();
  const dialog = page.getByRole("dialog", { name: t("Save workspace"), exact: true });
  await dialog.locator("[data-workspace-name]").fill("Fold and Glass");
  await expect(dialog.locator("[data-workspace-slot]")).toHaveValue("4");
  await dialog.getByRole("button", { name: t("Save"), exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(await displayItem(page, t, `${t("Workspace 4")}: Fold and Glass`)).toBeVisible();
  await page.keyboard.press("Escape");
  await press(1);
  await expect(pageOnly).toHaveCount(1);
  await press(4);
  await expect(pageOnly).toHaveCount(0); await shows(both); await drawWaits();
  // A second press takes the saved mix off, also when it was put together by hand and there is no view before it.
  await press(4);
  await shows(plain);
  await byHand();
  const visitNote = async name => { await openNote(name); await openView(page, "layers"); };
  // A preset pressed on top of the mix gives the mix back, also after a visit to another note.
  for (const visit of [false, true]) {
    await press(3); await shows(annotate);
    if (visit) { await visitNote("tables.md"); await visitNote("find.md"); await shows(annotate); }
    await press(3); await shows(both); await drawWaits();
  }
  await press(4); await shows(plain);
  // The mix also switches on and off on a note too short to fold, where its level cannot apply.
  await visitNote("study.md");
  await press(4); await shows(both); await drawWaits();
  await press(4); await shows(plain);
  // Saving over a taken slot says what it replaces.
  await draw.click();
  await (await displayItem(page, t, t("Save workspace…"))).click();
  await dialog.locator("[data-workspace-slot]").selectOption("4");
  await expect(dialog.getByRole("button", { name: t("Replace {{name}}", { name: "Fold and Glass" }), exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: t("取消"), exact: true }).click();
  pass("L5 Ctrl+Alt+1-3 pick Reader, Study, Annotate, each comes off again; a mix saved on 4 comes back on Ctrl+Alt+4");
});

test("Classic reading takes a second press back, and preference fields hold only what can be used", async () => {
  await theme("dark");
  await page.keyboard.press("Control+,");
  const preferences = page.getByRole("dialog", { name: t("偏好设置"), exact: true }), root = page.locator("html");
  await preferences.getByRole("button", { name: t("恢复 Toypora 经典阅读"), exact: true }).click();
  await expect(root).toHaveAttribute("data-theme", "toypora");
  await preferences.getByRole("button", { name: t("Back to my previous look"), exact: true }).click();
  await expect(root).toHaveAttribute("data-theme", "dark");
  await expect(preferences.getByRole("button", { name: t("恢复 Toypora 经典阅读"), exact: true })).toBeVisible();
  await expect(preferences.getByLabel(t("PDF 页眉"), { exact: true })).toHaveAttribute("maxlength", "500");
  const margin = preferences.getByLabel(t("PDF 页边距"), { exact: true });
  await margin.fill("5"); await margin.press("Enter");
  await expect(margin).toHaveValue("18");
  await preferences.getByLabel(t("PicGo Server 地址"), { exact: true }).fill("not a url");
  await expect(preferences.getByText(t("Use an address that starts with http:// or https://."), { exact: true })).toBeVisible();
  await application.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); }, findFile);
  await preferences.getByRole("button", { name: t("安装 CSS 主题…"), exact: true }).click();
  // The refusal shows beside the theme picker, not at the far end of the dialog.
  await expect(preferences.locator(".theme-settings + [role=alert]")).toContainText("CSS");
});

test("A dark custom theme prints in the Light theme's colours and a light one keeps its own", async () => {
  const themeFolder = path.join(path.dirname(folder), "themes");
  await mkdir(themeFolder, { recursive: true });
  // Neither file says whether it is dark: only its text and page colours do.
  await writeFile(path.join(themeFolder, "ember.css"), "#write{color:#e8dcd2;background:#221d1a}:root{--bg-color:#221d1a;--text-color:#e8dcd2}");
  await writeFile(path.join(themeFolder, "linen.css"), "#write{color:#3a2f22;background:#f4ead8}:root{--bg-color:#f4ead8;--text-color:#3a2f22}");
  await page.reload(); await appReady(application, page);
  await page.keyboard.press("Control+,");
  const choice = page.getByRole("dialog", { name: t("偏好设置"), exact: true }).getByRole("combobox", { name: t("主题"), exact: true });
  const paper = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const text = () => rich().evaluate(note => getComputedStyle(note).color);
  for (const [name, ink, printed] of [["ember", "rgb(232, 220, 210)", "rgb(255, 255, 255)"], ["linen", "rgb(58, 47, 34)", "rgb(244, 234, 216)"]]) {
    await choice.selectOption({ label: name });
    await expect.poll(text, { message: `${name}: its own text colour on screen` }).toBe(ink);
    await page.emulateMedia({ media: "print" });
    await expect.poll(paper, { message: `${name}: paper colour in print` }).toBe(printed);
    if (name === "ember") assert.notEqual(await text(), ink, "light text does not reach white paper");
    await page.emulateMedia({ media: null });
    await expect.poll(text, { message: `${name}: back on screen after printing` }).toBe(ink);
  }
});

test("Plugin settings refuse a wrong kind of value and reset both ways", async () => {
  await page.keyboard.press("Control+,");
  await page.getByRole("button", { name: t("管理插件…"), exact: true }).click();
  const readonly = page.locator('[data-plugin-id="read_only"]');
  await readonly.locator("summary").click();
  const field = readonly.locator("textarea"), apply = readonly.getByRole("button", { name: t("应用设置"), exact: true });
  await field.fill('{"SHOW_TEXT":5}'); await apply.click();
  await expect(readonly.getByRole("alert")).toHaveText(t("{{key}} has the wrong kind of value. Reset to defaults shows the expected one.", { key: "SHOW_TEXT" }));
  await field.fill("{"); await apply.click();
  await expect(readonly.getByRole("alert")).toHaveText(t("This is not valid JSON. Check the commas and quotes, or use Reset to defaults."));
  await readonly.getByRole("button", { name: t("Reset to defaults"), exact: true }).click();
  assert.equal(typeof JSON.parse(await field.inputValue()).SHOW_TEXT, "string");
  await readonly.getByRole("button", { name: t("Undo reset"), exact: true }).click();
  await expect(field).toHaveValue("{");
});

test("A file that cannot be read or written is said in one plain sentence", async () => {
  // A path below a file can be neither read nor created.
  const missing = path.join(findFile, "missing.docx");
  const run = id => application.evaluate(({ Menu, BrowserWindow }, id) => { const window = BrowserWindow.getAllWindows()[0]; Menu.getApplicationMenu().getMenuItemById(id).click({}, window, window.webContents); }, id);
  await application.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
  }, missing);
  await run("import");
  await expect(page.locator(".toast")).toHaveText(t("This file could not be read."));
  await run("html");
  await expect(page.locator(".toast")).toHaveText(t("This file could not be written."));
});

test("Night reading keeps links underlined and the dark plugin does not invert a dark theme", async () => {
  await theme("toypora-night");
  await openNote("contrast.md");
  await expect(rich().getByRole("link", { name: "A reference" })).toHaveCSS("text-decoration-line", "underline");
  await page.evaluate(() => document.documentElement.classList.add("plugin-dark"));
  await expect(page.locator("html")).toHaveCSS("filter", "none");
  await application.evaluate(({ Menu, BrowserWindow }) => { const window = BrowserWindow.getAllWindows()[0]; Menu.getApplicationMenu().getMenuItemById("keyboard-modifiers").click({}, window, window.webContents); });
  await expect(page.locator("[data-modifier]").first()).toBeVisible();
  await expect(page.locator("[data-modifier] .user-guide-open")).toHaveCount(0);
});

test("ES sync setup speaks the person's language and warns what the first upload takes", async () => {
  const spanish = createTranslator("es");
  execFileSync("git", ["init", "-q"], { cwd: folder });
  await page.locator(`.quick-actions [role="group"][aria-label="${spanish("Sync")}"] button`).first().click();
  const dialog = page.getByRole("dialog", { name: spanish("Sync"), exact: true });
  await expect(dialog).toContainText(spanish("The first sync uploads every file in this folder to the remote."));
  await dialog.getByLabel(spanish("HTTPS git remote"), { exact: true }).fill("git@example.invalid:me/notes.git");
  await dialog.getByRole("button", { name: spanish("Save remote"), exact: true }).click();
  await expect(dialog.getByRole("alert").filter({ hasText: spanish("Use the repository address that starts with https://.") })).toBeVisible();
  await dialog.getByLabel(spanish("HTTPS git remote"), { exact: true }).fill("https://example.invalid/me/notes.git");
  await dialog.getByRole("button", { name: spanish("Save remote"), exact: true }).click();
  await expect(dialog).toContainText(spanish("Remote saved."));
});

test("Document tools inspect properties, links, backlinks, OKF, writing and checks", async () => {
  await openNote("contrast.md");
  await menuCommand(page, t("文档工具…"));
  const dialog = page.getByRole("dialog", { name: t("文档工具"), exact: true });
  await expect(dialog).toBeVisible();

  await dialog.locator('[data-tab="properties"]').click();
  await dialog.getByRole("button", { name: t("编辑属性"), exact: true }).first().click();
  await dialog.getByLabel(t("JSON 值"), { exact: true }).fill('"Updated"');
  await dialog.getByRole("button", { name: t("预览属性修改"), exact: true }).click();
  await expect(dialog.getByRole("heading", { name: t("预览全部建议修改"), exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: t("取消预览"), exact: true }).click();
  await expect(dialog.getByRole("heading", { name: t("预览全部建议修改"), exact: true })).toHaveCount(0);

  await dialog.locator('[data-tab="references"]').click();
  const tagSearch = dialog.getByLabel(t("标签搜索"), { exact: true });
  await tagSearch.fill("#sample");
  await expect(tagSearch).toHaveValue("sample");
  await tagSearch.fill("");

  await dialog.locator('[data-tab="backlinks"]').click();
  await expect(dialog.getByRole("heading", { name: t("反向链接"), exact: true })).toBeVisible();

  await dialog.locator('[data-tab="okf"]').click();
  await dialog.getByRole("button", { name: t("预览笔记整理"), exact: true }).click();
  await expect(dialog.getByRole("heading", { name: t("预览全部建议修改"), exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: t("取消预览"), exact: true }).click();
  await dialog.getByRole("button", { name: t("校验笔记 OKF"), exact: true }).click();
  await expect(dialog).toContainText(t("校验完成。"));
  await dialog.getByRole("button", { name: t("校验文件夹 OKF"), exact: true }).click();
  await expect(dialog).toContainText("find.md:");

  await dialog.locator('[data-tab="writing"]').click();
  await dialog.getByLabel(t("模板名称"), { exact: true }).fill("Brief");
  await dialog.getByRole("button", { name: t("将当前笔记存为模板"), exact: true }).click();
  await expect(dialog.getByRole("button", { name: t("用 {{name}} 新建笔记", { name: "Brief" }), exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: t("删除模板"), exact: true }).click();
  await expect(dialog.getByRole("button", { name: t("用 {{name}} 新建笔记", { name: "Brief" }), exact: true })).toHaveCount(0);
  const citations = dialog.getByLabel(t("通过 Pandoc citeproc 生成 Vancouver 引用"), { exact: true });
  await citations.check();
  await citations.uncheck();
  const letter = dialog.getByLabel(t("信头名称"), { exact: true });
  await letter.fill("Clinic");
  await letter.fill("");

  await dialog.locator('[data-tab="checks"]').click();
  await dialog.getByRole("button", { name: t("检查失效链接与未使用图片"), exact: true }).click();
  await expect(dialog.getByRole("heading", { name: t("失效或有歧义的链接"), exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: t("检查当前 Markdown"), exact: true }).click();
  await expect(dialog).toContainText(t("校验完成。"));

  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
});

test("Sidebar folder menu, sort controls, file actions, outline and close work cleanly", async () => {
  const sidebar = page.locator(".sidebar");
  const folderMenu = sidebar.getByRole("button", { name: t("文件夹操作"), exact: true });
  await folderMenu.click();
  const menu = page.locator(".file-context-menu");
  await expect(menu).toBeVisible();
  await folderMenu.click();
  await expect(menu).toHaveCount(0);

  await folderMenu.click();
  await menu.getByLabel(t("文件排序"), { exact: true }).selectOption("name");
  await menu.getByLabel(t("降序"), { exact: true }).check();
  await menu.getByLabel(t("文件夹优先"), { exact: true }).uncheck();
  await menu.getByLabel(t("文件排序"), { exact: true }).selectOption("natural");
  await menu.getByLabel(t("降序"), { exact: true }).uncheck();
  await menu.getByLabel(t("文件夹优先"), { exact: true }).check();

  for (const label of [t("新建文件…"), t("新建文件夹…"), t("New Base…")]) {
    const item = menu.getByRole("menuitem", { name: label, exact: true });
    if (await item.count()) {
      await item.click();
      await expect(page.locator(".utility-dialog")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.locator(".utility-dialog")).toHaveCount(0);
      await folderMenu.click();
    }
  }
  await menu.getByRole("menuitem", { name: t("撤销上次文件操作"), exact: true }).click();
  await expect(menu).toHaveCount(0);

  const unopened = sidebar.locator(".file-select").filter({ hasText: "contrast.md" }).first();
  await unopened.focus();
  await page.keyboard.press("Shift+F10");
  await expect(menu).toBeVisible();
  await menu.getByRole("menuitem", { name: t("创建副本…"), exact: true }).click();
  await expect(page.locator(".utility-dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".utility-dialog")).toHaveCount(0);

  await unopened.focus();
  await page.keyboard.press("Shift+F10");
  await menu.getByRole("menuitem", { name: t("复制路径"), exact: true }).click();
  await expect(menu).toHaveCount(0);

  const switcher = sidebar.locator(".sidebar-switcher");
  await switcher.click();
  await expect(sidebar.locator(".sidebar-switcher-menu")).toBeVisible();
  await page.locator(".document-title").click();
  await expect(sidebar.locator(".sidebar-switcher-menu")).toHaveCount(0);

  await switcher.click();
  await sidebar.getByRole("menuitemradio", { name: t("大纲"), exact: true }).click();
  await sidebar.locator(".outline-item").first().click();
  await switcher.click();
  await sidebar.getByRole("menuitemradio", { name: t("文件树"), exact: true }).click();
  await switcher.click();
  await sidebar.getByRole("menuitemradio", { name: t("文件", { context: "sidebar" }), exact: true }).click();

  await sidebar.getByRole("button", { name: t("关闭 {{name}}", { name: "tables.md" }), exact: true }).click();
  await expect(sidebar.getByRole("button", { name: t("关闭 {{name}}", { name: "tables.md" }), exact: true })).toHaveCount(0);
});
