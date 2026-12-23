// Shared setup for the Linux in-window menu audit, split into menu-format, menu-table and menu-file suites.
import { expect } from "playwright/test";
import { desktopElectron as electron } from "./desktop-launch.mjs";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { closeElectron, fullSize, headlessArguments, isolatedEnvironment, menuCommand, withoutSystemVoice } from "./desktop-window.mjs";
import { appReady, saved } from "./app-readiness.mjs";
import groups from "../shared/commands.json" with { type: "json" };
import { createTranslator } from "../shared/i18n.mjs";
export const t = createTranslator("en");
if (process.platform !== "linux") {
  console.log("SKIP: the Linux in-window menu audit requires Linux; native macOS/Windows acceptance remains separate");
  process.exit(0);
}

const name = path.basename(process.argv[1], "-desktop.mjs");
// Native Trash may reject system-temporary mounts.
const fixtureRoot = process.env.OMARKIE_QA_DIR ? path.dirname(path.resolve(process.env.OMARKIE_QA_DIR)) : "test-results";
await mkdir(fixtureRoot, { recursive: true });
export const data = await mkdtemp(path.resolve(fixtureRoot, `omarkie-${name}-`));
const qa = process.env.OMARKIE_QA_DIR || path.join(data, "evidence");
const env = await withoutSystemVoice(await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: data, OMARKIE_TEST_HIDDEN: process.env.OMARKIE_TEST_HIDDEN ?? "1", OMARKIE_LANGUAGE: "en", XDG_STATE_HOME: path.join(data, "state"), XDG_CONFIG_HOME: path.join(data, "config"), XDG_DATA_HOME: path.join(data, "share") }));
delete env.ELECTRON_RUN_AS_NODE; delete env.OMARKIE_DEV_URL;
export const checks = [], errors = [], cleanups = [];
const invokedActions = new Set();
export let inventory = [];
export let application, page;
let completed = false;
export async function launch() {
  application = await electron.launch({ args: [process.cwd(), ...headlessArguments, "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows"], env, timeout: 30000 });
  page = await application.firstWindow(); page.setDefaultTimeout(15000); page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") console.error("Renderer console: " + message.text()); });
  await fullSize(application, page);
  await expect(page.locator(".document-editor:not([hidden]) .rich-document")).toBeVisible();
  // A suite's first command must not race the startup document still opening.
  await appReady(application, page);
  if (!inventory.length) inventory = await application.evaluate(({ Menu }) => {
    const walk = menu => menu.items.map(item => ({ id: item.id, label: item.label, role: item.role, type: item.type, accelerator: item.accelerator, submenu: item.submenu && walk(item.submenu) }));
    return walk(Menu.getApplicationMenu());
  });
}
// The application quit on its own; nothing is left to close.
export function quitted() { application = null; }
export const rich = () => page.locator(".document-editor:not([hidden]) .rich-document");
export const preferenceState = async () => JSON.parse(await readFile(path.join(data, "preferences.json"), "utf8").catch(error => {
  if (error.code !== "ENOENT") throw error;
  return "{}";
}));
export async function typeDocument(before, text) {
  let landed = await rich().textContent();
  assert.equal(landed, before);
  let confirmed = before;
  for (const key of text) {
    const expected = confirmed + key;
    for (let attempt = 0; attempt < 5; attempt++) {
      await page.keyboard.type(key);
      landed = await rich().textContent();
      if (landed === expected) break;
      assert.equal(landed, confirmed);
    }
    assert.equal(landed, expected);
    confirmed = expected;
  }
}
export async function menu(group, name) {
  await page.mouse.move(0, 0);
  const opener = page.locator(".menu-bar").getByRole("button", { name: group, exact: true });
  if (await opener.getAttribute("aria-expanded") !== "true") await opener.press("Enter");
  await expect(opener).toHaveAttribute("aria-expanded", "true");
  const panel = page.locator(".menu-bar-panel");
  const item = panel.getByRole("menuitem", { name, exact: true }).or(panel.getByRole("menuitemcheckbox", { name, exact: true }));
  await expect(item).toBeEnabled();
  await item.press("Enter");
}
export const preferences = () => page.getByRole("dialog", { name: "Preferences", exact: true });
export function pass(item, expected, observed = expected) { checks.push({ item, expected, observed, result: "PASS" }); console.log("PASS: " + item); }
export async function audit(item, run) {
  try { await run(); }
  catch (error) {
    const detail = error.message + "\n" + (await page.getByRole("alert").allTextContents()).join("\n");
    checks.push({ item, expected: "Observable command effect", observed: detail, result: "FAIL" });
    console.error("FAIL: " + item + "\n" + detail);
    await page.keyboard.press("Escape");
  }
}
export async function command(action, route = "menu") {
  await expect(page.getByRole("dialog")).toHaveCount(0);
  invokedActions.add(action);
  const group = groups.find(group => group.items.some(item => item.action === action));
  const item = group?.items.find(item => item.action === action);
  if (route === "shortcut") {
    const key = item.pcKey ?? item.key;
    assert.ok(key, action + " has a shortcut");
    const translate = createTranslator(await page.locator("html").getAttribute("lang"));
    const previous = await page.evaluateHandle(() => document.activeElement);
    const opener = page.locator(".menu-bar").getByRole("button", { name: ["preferences", "plugins", "close-window"].includes(action) ? "Omarkie" : translate(group.title), exact: true });
    if (await opener.getAttribute("aria-expanded") !== "true") await opener.press("Enter");
    const panel = page.locator(".menu-bar-panel");
    const advertised = panel.getByRole("menuitem", { name: translate(item.label), exact: true }).or(panel.getByRole("menuitemcheckbox", { name: translate(item.label), exact: true }));
    await expect(advertised.locator("kbd")).toHaveText(key.replaceAll("Mod-", "Ctrl+").replaceAll("Ctrl-", "Ctrl+").replaceAll("Shift-", "Shift+").replaceAll("Alt-", "Alt+"));
    await opener.press("Enter"); await previous.evaluate(element => element?.focus()); await previous.dispose();
    if (["new", "open", "save", "saveAs", "close", "close-window"].includes(action)) {
      await application.evaluate(({ BrowserWindow }, key) => {
        const contents = BrowserWindow.getAllWindows()[0].webContents;
        const modifiers = ["control", ...(key.includes("Shift-") ? ["shift"] : [])];
        const keyCode = key.split("-").at(-1).toUpperCase();
        contents.focus();
        contents.sendInputEvent({ type: "keyDown", keyCode, modifiers });
        contents.sendInputEvent({ type: "keyUp", keyCode, modifiers });
      }, key);
    } else await page.keyboard.press(key.replaceAll("Mod-", "Control+").replaceAll("Ctrl-", "Control+").replaceAll("Shift-", "Shift+").replaceAll("Alt-", "Alt+"));
  } else if (route === "toolbar") {
    if (action === "source") { await page.locator(".source-toggle").click({ force: true }); return; }
    if (action === "sidebar") { await page.getByRole("button", { name: t("切换侧栏"), exact: true }).click({ force: true }); return; }
    if (action === "focus") { await page.locator(".quick-actions .focus-toggle").click({ force: true }); return; }
    const expanded = page.locator('.menu-bar button[aria-haspopup="menu"][aria-expanded="true"]');
    if (await expanded.count()) await expanded.press("Enter");
    await menuCommand(page, t(item.label));
  } else if (route === "native") {
    await application.evaluate(({ Menu, BrowserWindow }, { action, label }) => {
      const find = menu => menu.items.find(item => item.label === label) || menu.items.map(item => item.submenu && find(item.submenu)).find(Boolean);
      const item = Menu.getApplicationMenu().getMenuItemById(action) || find(Menu.getApplicationMenu());
      const window = BrowserWindow.getAllWindows()[0];
      item.click({}, window, window.webContents);
    }, { action, label: t(item.label) });
  } else await menu(["preferences", "plugins", "close-window"].includes(action) ? "Omarkie" : t(group.title), t(item.label));
}
export async function fixture(content) {
  const file = path.join(data, "audit-" + checks.length + ".md");
  await writeFile(file, content, "utf8");
  await application.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); }, file);
  await command("open");
  if (await page.locator(".source-toggle").getAttribute("aria-pressed") === "true") await command("source");
  await expect(page.locator(".document-title")).toContainText(path.basename(file));
  await expect(rich()).toBeVisible();
  await expect(rich()).toHaveAttribute("contenteditable", /^(true|false)$/);
  return file;
}
export async function sourceText() {
  await command("source");
  const source = page.locator(".document-editor:not([hidden]) .cm-content");
  await expect(source).toBeVisible();
  const text = (await source.locator(".cm-line").allTextContents()).join("\n");
  await command("source");
  return text;
}

// Formatting commands: action, starting Markdown, expected Markdown after the command.
export const formatEdits = [
  ...Array.from({ length: 6 }, (_, index) => ["heading-" + (index + 1), "Audit text\n", new RegExp("^" + "#".repeat(index + 1) + " Audit text")]),
  ["heading-0", "# Audit text\n", /^Audit text/],
  ["heading-up", "## Audit text\n", /^# Audit text/], ["heading-down", "# Audit text\n", /^## Audit text/],
  ["bold", "Audit text\n", /\*\*Audit text\*\*/], ["italic", "Audit text\n", /\*Audit text\*/],
  ["underline", "Audit text\n", /<u>Audit text<\/u>/], ["strike", "Audit text\n", /~~Audit text~~/],
  ["inline-code", "Audit text\n", /`Audit text`/], ["comment", "Audit text\n", /<!-- Audit text -->/],
  ["highlight", "Audit text\n", /==Audit text==/], ["superscript", "Audit text\n", /\^Audit\\ text\^/], ["subscript", "Audit text\n", /~Audit\\ text~/],
  ["clear-format", "**Audit text**\n", /^Audit text/],
];
export const blockEdits = [
  ["quote", "Audit text\n", /> Audit text/], ["ordered-list", "Audit text\n", /1\. Audit text/], ["unordered-list", "Audit text\n", /[-*] Audit text/],
  ["task-list", "Audit text\n", /[-*] \[ \] Audit text/], ["code", "Audit text\n", /```/], ["math-block", "Audit text\n", /\$\$/],
  ["hr", "Audit text\n", /---/], ["toc", "Audit text\n", /\[toc\]/i], ["yaml", "Audit text\n", /^---/],
];
export async function auditEdits(edits) {
  for (const [action, initial, expected] of edits) {
    const definition = groups.flatMap(group => group.items).find(item => item.action === action);
    for (const route of ["menu", "toolbar", "native", ...((definition.pcKey ?? definition.key) ? ["shortcut"] : [])]) {
      await audit(`${action}: ${route}`, async () => {
      const file = await fixture(initial);
      await rich().getByText("Audit text", { exact: true }).first().click({ force: true });
      if (["bold", "italic", "underline", "strike", "inline-code", "comment", "highlight", "superscript", "subscript", "clear-format"].includes(action)) {
        await page.keyboard.press("Home"); await page.keyboard.press("Shift+End");
      }
      await saved(application, file, text => expected.test(text), () => command(action, route));
      assert.match(await sourceText(), expected, `${action}: ${route}`);
      pass(`${action}: ${route}`, "Command changes actual Markdown", String(expected));
      });
    }
  }
}
// Commands that open a dialog: action, dialog title.
export const dialogs = [["preferences", "偏好设置"], ["plugins", "插件管理"], ["quick-open", "快速打开"], ["statistics", "字数统计"], ["recent", "最近文件与文件夹"], ["global-search", "搜索文件夹内容"], ["encoding", "文本编码"], ["user-guide", "使用指南"], ["keyboard-modifiers", "Keyboard & modifiers"]];
// Block commands: action, starting Markdown, expected Markdown after the command.
export const blockCommands = [["task-toggle", "- [ ] Audit text\n", /\[x\]/], ["task-done", "- [ ] Audit text\n", /\[x\]/], ["task-undone", "- [x] Audit text\n", /\[ \]/], ["indent", "- Parent\n- Audit text\n", / {2}- Audit/], ["outdent", "- Parent\n  - Audit text\n", /\n- Audit/], ["paragraph-above", "Audit text\n", /^\n/], ["paragraph-below", "Audit text\n", /Audit text\n\n/]];
// Shared commands each suite must invoke; menu-file owns every supported command not listed here.
const owned = {
  "menu-format": ["focus", "typewriter", "showcase", "sidebar", ...formatEdits.map(([action]) => action), ...dialogs.map(([action]) => action)],
  "menu-table": [...groups.find(group => group.title === "表格").items.map(item => item.action), ...blockCommands.map(([action]) => action)],
};

function assertCoverage() {
  // Export opens a person-facing dialog and shared glass needs a second device; both have their
  // own suites (glass-export, shared-glass), and read-aloud needs a speech hook (tts-desktop), so the in-app inventory audit leaves them out.
  // Spell Check needs dictionaries (spelling-desktop); Check grammar needs a LanguageTool server (grammar-desktop).
  // Desktop manners (scratchpad, layer step, panes, side tile, note tabs, workspaces) need Learning mode and a second note: desktop-manners-desktop.
  const deskManners = /^(scratchpad|layer-(next|previous)|pane-(next|previous)|side-tile(-wider|-narrower)?|tab-(next|previous)|workspace-(save|[1-9]))$/;
  const visible = groups.flatMap(group => group.items).filter(item => !["newWindow", "newTab", "glass-export", "shared-glass", "tts-paragraph", "tts-cursor", "tts-stop", "spellcheck", "grammar-check"].includes(item.action) && !deskManners.test(item.action)).map(item => item.action);
  const required = owned[name] ?? visible.filter(action => !Object.values(owned).flat().includes(action));
  assert.deepEqual(required.filter(action => !invokedActions.has(action)), []);
  pass("Menu inventory coverage", "Every supported shared command this suite owns was invoked in the built app", `${required.length} of ${visible.length} supported commands; unsupported window/tab entries hidden`);
}

export async function runMenuAudit(body) {
  try {
    await launch();
    await body();
    if (process.argv.length === 2) assertCoverage();
    assert.deepEqual(errors, []);
    assert.deepEqual(checks.filter(check => check.result === "FAIL"), []);
    completed = true;
  } catch (error) {
    checks.push({ item: "Audit stopped", expected: "All remaining checks execute", observed: error.message, result: "FAIL" });
    throw error;
  } finally {
    for (const cleanup of cleanups) cleanup();
    await mkdir(qa, { recursive: true });
    await writeFile(path.join(qa, `${name}-results.json`), JSON.stringify({ completed, checks, errors, inventory, invokedActions: [...invokedActions].sort() }, null, 2), "utf8");
    const cell = value => String(value).replaceAll("|", "\\|").replaceAll("\n", "<br>");
    await writeFile(path.join(qa, `${name}-results.md`), "| Item | Expected | Observed | PASS/FAIL |\n| --- | --- | --- | --- |\n" + checks.map(check => `| ${cell(check.item)} | ${cell(check.expected)} | ${cell(check.observed)} | ${check.result} |`).join("\n") + "\n", "utf8");
    console.log("Evidence: " + path.join(qa, `${name}-results.json`));
    if (application) { await application.evaluate(({ app }) => app.exit(0)).catch(() => {}); await closeElectron(application).catch(() => {}); }
  }
}
