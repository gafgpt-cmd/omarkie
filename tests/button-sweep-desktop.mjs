// Every button gets tried: open each area of the built app, list every visible control it adds, click each one,
// and expect a visible effect (DOM change, dialog, file picker, main-process call) or a listed intended no-op.
// A destructive control (delete, remove, clear) must come back with the Undo button and again with Ctrl+Z.
// Each click starts from the area's own state; a click that leaves the app elsewhere relaunches a fresh copy.
// BUTTON_SWEEP_REPORT=<file> writes the grid as Markdown; BUTTON_SWEEP_ONLY=<regex> limits the areas.
// Known product bugs owned elsewhere sit in `known`: they must still fail; an unexpected pass fails the run.
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { decode } from "@toon-format/toon";
import electron from "electron";
import sharp from "sharp";
import { expect as baseExpect } from "playwright/test";
import { desktopElectron as launch } from "./desktop-launch.mjs";
import { openView } from "./shell-views.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment, menuCommand } from "./desktop-window.mjs";
import { findTool, toolList, useTool } from "./glass-tray.mjs";

if (process.platform === "win32") process.exit(0);
const expect = baseExpect.configure({ timeout: 6_000 });
const roots = [];
process.once("exit", () => { for (const root of roots) rmSync(root, { recursive: true, force: true }); });

const doc = "sweep.md";
const lines = {
  a: "Spaced retrieval improves retention across three study weeks.",
  b: "A lever multiplies force by trading distance for strength.",
};
const source = `# Sweep\n\n${lines.a}\n\n${lines.b}\n\n- Alpha item\n- Beta item\n`;
const shared = await mkdtemp(path.join(os.tmpdir(), "omarkie-button-sweep-files-"));
roots.push(shared);
const upload = path.join(shared, "upload.png");
await writeFile(upload, await sharp({ create: { width: 80, height: 60, channels: 3, background: "#d78a8a" } }).png().toBuffer());

// Control -> why clicking it shows nothing by design. Keyed `area|name`; `*|name` matches every area.
const noop = new Map([
  ["*|Select", "the default Glass tool is already armed; picking it again changes nothing"],
  ["page list|Grid off", "the grid starts off; picking off again changes nothing"],
]);
// Control -> what the sweep must not click, and why.
const skip = new Map([
  ["*|Quit", "closes the app; the lifecycle suites own it"],
  ["*|Quit Omarkie", "closes the app; the lifecycle suites own it"],
  ["*|Close window", "closes the app window; the lifecycle suites own it"],
]);
// `area|name|check` -> why it is expected to fail today (owner). Each must still fail; drop the entry once it passes.
const known = new Map();
// The open vault and its env: the stub local agent (omarkie-axi poll/reply, no network) runs there.
let agentAt;
const axi = async (...args) => decode((await promisify(execFile)(electron, [path.resolve("electron/omarkie-axi.mjs"), ...args],
  { cwd: agentAt.vault, env: { ...agentAt.env, ELECTRON_RUN_AS_NODE: "1" }, timeout: 30_000 })).stdout);

async function freshHome(extra = []) {
  const home = await mkdtemp(path.join(os.tmpdir(), "omarkie-button-sweep-"));
  roots.push(home);
  const vault = path.join(home, "vault"), file = path.join(vault, doc);
  await mkdir(vault);
  await writeFile(file, source, "utf8");
  for (const name of extra) await writeFile(path.join(vault, name), `# ${name}\n`, "utf8");
  const entry = (name, text) => ({ id: name === doc ? "fixture" : name, path: path.join(vault, name), name, content: text, savedContent: text, diskHash: "0".repeat(64), lineEnding: "\n" });
  await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, activeId: "fixture", folder: vault,
    documents: [entry(doc, source), ...extra.map(name => entry(name, `# ${name}\n`))] }), "utf8");
  const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: "en", OMARKIE_TEST_HIDDEN: process.env.OMARKIE_TEST_HIDDEN ?? "0" });
  delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;
  agentAt = { vault, env };
  return env;
}

// Native dialogs, shell calls, new windows and remote requests answer "cancel" and count as a visible effect.
async function stubMain(app) {
  await app.evaluate(({ app, dialog, shell, BrowserWindow, session, clipboard }) => {
    const calls = globalThis.sweepCalls = [];
    const note = name => (...args) => { calls.push(name); return args; };
    const cancel = (name, value) => (...args) => {
      calls.push(name);
      const options = args.find(arg => arg && typeof arg === "object" && !(arg instanceof BrowserWindow)) ?? {};
      if (name.startsWith("showMessageBox")) {
        const response = options.cancelId ?? Math.max(0, (options.buttons?.length ?? 1) - 1);
        return name.endsWith("Sync") ? response : Promise.resolve({ response, checkboxChecked: false });
      }
      return name.endsWith("Sync") ? value : Promise.resolve({ canceled: true, filePaths: [], filePath: undefined });
    };
    dialog.showOpenDialog = cancel("showOpenDialog"); dialog.showOpenDialogSync = cancel("showOpenDialogSync", undefined);
    dialog.showSaveDialog = cancel("showSaveDialog"); dialog.showSaveDialogSync = cancel("showSaveDialogSync", undefined);
    dialog.showMessageBox = cancel("showMessageBox"); dialog.showMessageBoxSync = cancel("showMessageBoxSync");
    dialog.showErrorBox = (...args) => { note("showErrorBox")(...args); };
    shell.openExternal = async () => { calls.push("openExternal"); };
    shell.openPath = async () => { calls.push("openPath"); return ""; };
    shell.showItemInFolder = () => { calls.push("showItemInFolder"); };
    const write = clipboard.writeText.bind(clipboard);
    clipboard.writeText = (...args) => { calls.push("clipboard"); return write(...args); };
    app.on("browser-window-created", () => calls.push("window"));
    session.defaultSession.webRequest.onBeforeRequest({ urls: ["http://*/*", "https://*/*", "ws://*/*", "wss://*/*"] }, (details, callback) => {
      const local = /^(https?|wss?):\/\/(localhost|127\.0\.0\.1)(:|\/)/.test(details.url);
      if (!local) calls.push("network");
      callback({ cancel: !local });
    });
  });
}

let app, page, problems = [], extraNotes = [], scope = null;
async function start() {
  if (app) await closeElectron(app).catch(() => {});
  const env = await freshHome(extraNotes);
  app = await launch.launch({ args: [process.cwd(), ...headlessArguments], env });
  page = await app.firstWindow();
  page.setDefaultTimeout(6_000);
  page.on("pageerror", error => problems.push(`pageerror: ${error.message}`));
  page.on("dialog", dialog => dialog.dismiss().catch(() => {}));
  page.on("filechooser", () => { page.sweepChooser = (page.sweepChooser ?? 0) + 1; });
  await stubMain(app);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
  await expect.poll(() => page.evaluate(() => [innerWidth, innerHeight])).toEqual([1440, 900]);
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0, null, { timeout: 30_000 });
  await expect(rich().getByRole("heading", { name: "Sweep", exact: true })).toBeVisible();
}
const rich = () => page.locator(".document-editor:not([hidden]) .rich-document");
const openNotes = () => page.locator(".sidebar .file-row:has(.file-close) .file-select").evaluateAll(list => list.map(node => node.textContent.trim()));
const tray = () => page.locator("[data-glass-tray]");

// Controls the sweep can click: buttons and every menu, tab or switch role, visible and laid out.
const CONTROLS = "button, [role=button], [role=menuitem], [role=menuitemcheckbox], [role=menuitemradio], [role=tab], [role=switch]";
// With a target key it marks that control for a plain locator instead and returns whether it was found.
function listControls([selector, target, within]) {
  const seen = new Map(), out = [];
  if (target) for (const old of document.querySelectorAll("[data-sweep-target]")) old.removeAttribute("data-sweep-target");
  for (const node of document.querySelectorAll(selector)) {
    if (node.closest("[inert], .om-tip") || within && !node.closest(within)) continue;
    const rect = node.getBoundingClientRect(), style = getComputedStyle(node);
    if (rect.width < 2 || rect.height < 2 || style.pointerEvents === "none" || !node.checkVisibility({ checkVisibilityCSS: true })) continue;
    // A control under a dialog or overlay cannot be clicked, so it is not part of what is open now.
    const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
    if (x >= 0 && y >= 0 && x < innerWidth && y < innerHeight) {
      const hit = document.elementFromPoint(x, y);
      if (hit && !node.contains(hit) && !hit.closest(".om-tip")) continue;
    }
    const role = node.getAttribute("role") ?? "button";
    const name = (node.getAttribute("aria-label") || node.textContent || node.getAttribute("title") || "").replace(/\s+/g, " ").trim().slice(0, 60);
    // Counts and timestamps in a name change as the page changes; the key keeps only the words,
    // and the dialog it sits in, so a dialog's Pen is not taken for the Pen behind it.
    const stem = name.replace(/\d+/g, "#");
    const scope = node.closest("[role=dialog], [aria-modal=true]")?.getAttribute("aria-label") ?? "";
    const base = `${role}|${scope ? `${scope}: ` : ""}${stem}`, nth = seen.get(base) ?? 0;
    seen.set(base, nth + 1);
    const key = `${base}|${nth}`;
    if (target) { if (key === target) { node.setAttribute("data-sweep-target", ""); return true; } continue; }
    out.push({ key, role, name, disabled: node.disabled === true || node.getAttribute("aria-disabled") === "true",
      toggle: node.hasAttribute("aria-pressed") || node.hasAttribute("aria-checked") || node.hasAttribute("aria-expanded"),
      state: `${node.getAttribute("aria-pressed") ?? ""}${node.getAttribute("aria-checked") ?? ""}${node.getAttribute("aria-expanded") ?? ""}` });
  }
  return target ? false : out;
}
// An area still opening (DOM changes, a fade or slide running): wait until it has been still for 250 ms, at most 3 s.
const still = () => page.evaluate(() => new Promise(resolve => {
  let timer;
  const moving = () => document.getAnimations().some(animation => animation.playState === "running" && animation.effect?.getComputedTiming().endTime !== Infinity);
  const check = () => { if (moving()) timer = setTimeout(check, 100); else done(); };
  const observer = new MutationObserver(() => { clearTimeout(timer); timer = setTimeout(check, 250); });
  const done = () => { observer.disconnect(); clearTimeout(cap); resolve(); };
  const cap = setTimeout(done, 3_000);
  observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
  timer = setTimeout(check, 250);
}));
const controls = async () => { await still(); return page.evaluate(listControls, [CONTROLS, null, scope]); };
const keysOf = list => new Set(list.map(item => item.key));

// Marks the control with this key so a plain locator can click it; returns false when it is gone.
// Rows filled in by a store read after a relaunch (study sheets) can arrive late: wait up to 4 s for the key.
const mark = async key => {
  await still();
  for (const until = Date.now() + 4_000; ;) {
    if (await page.evaluate(listControls, [CONTROLS, key, scope])) return true;
    if (Date.now() > until) return false;
    await page.waitForTimeout(250);
  }
};

// Watches the whole page from just before the click: any DOM change outside tooltips and the sweep's own mark counts.
async function watch() {
  await still();
  await page.evaluate(() => {
    const state = window.sweepWatch = { changes: 0, focus: document.activeElement, sample: [] };
    // The control's own pressed or hover look, and the menu it sits in closing, are not an effect.
    const target = document.querySelector("[data-sweep-target]");
    const host = target?.closest(".menu-bar-item, [role=menu], [role=menubar] > *") ?? null;
    const own = record => {
      const node = record.target.nodeType === 1 ? record.target : record.target.parentElement;
      if (!node) return false;
      if (record.type === "attributes" && target?.contains(node)) return true;
      if (host?.contains(node)) return true;
      return node === host?.parentElement && record.type === "childList" && !record.addedNodes.length && [...record.removedNodes].every(gone => gone === host);
    };
    state.observer = new MutationObserver(records => {
      for (const record of records) {
        if (record.type === "attributes" && record.attributeName === "data-sweep-target") continue;
        const node = record.target.nodeType === 1 ? record.target : record.target.parentElement;
        if (node?.closest?.(".om-tip")) continue;
        if (own(record)) continue;
        if ([...record.addedNodes, ...record.removedNodes].every(added => added.nodeType === 1 && added.classList?.contains("om-tip"))) {
          if (record.type === "childList") continue;
        }
        state.changes++;
        if (state.sample.length < 3) state.sample.push(`${record.type} ${node?.tagName?.toLowerCase() ?? "?"}.${String(node?.className ?? "").split(" ")[0]}${record.attributeName ? `@${record.attributeName}` : ""}`);
      }
    });
    state.observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
  });
  const calls = await app.evaluate(() => globalThis.sweepCalls?.length ?? 0).catch(() => 0);
  return { calls, chooser: page.sweepChooser ?? 0 };
}
async function seen(before) {
  // A page that is gone cannot show an effect: that throws and the control counts as blocked.
  const dom = await page.evaluate(() => {
    const state = window.sweepWatch;
    state.observer.disconnect();
    return { changes: state.changes, sample: state.sample, focus: document.activeElement !== state.focus && document.activeElement !== document.body };
  });
  const calls = await app.evaluate(() => globalThis.sweepCalls ?? []).catch(() => []);
  const effects = [];
  if (dom.changes) effects.push(`dom ${dom.changes}${dom.changes < 4 ? ` (${dom.sample.join(", ")})` : ""}`);
  if (calls.length > before.calls) effects.push(calls.slice(before.calls).join(","));
  if ((page.sweepChooser ?? 0) > before.chooser) effects.push("file picker");
  if (!effects.length && dom.focus) effects.push("focus");
  return effects;
}

// Leaves whatever the click opened: Escape, then a Cancel or Close on a dialog still open.
async function dismiss() {
  for (let index = 0; index < 3; index++) await page.keyboard.press("Escape").catch(() => {});
  const dialog = page.getByRole("dialog").or(page.getByRole("alertdialog"));
  for (let index = 0; index < 3 && await dialog.count().catch(() => 0); index++) {
    const close = dialog.last().getByRole("button", { name: /^(Cancel|Close|Done|OK|Not now|Keep)/ });
    if (!await close.count()) break;
    const leaving = await dialog.last().elementHandle({ timeout: 2_000 }).catch(() => null);
    await close.first().click({ timeout: 2_000 }).catch(() => {});
    // A board saves before it closes. Until it is gone the next open() would take it for open and lose it mid-click.
    await leaving?.waitForElementState("hidden", { timeout: 6_000 }).catch(() => {});
  }
  await page.mouse.move(2, 450).catch(() => {});
}

// What the eye sees of the shell, controls by key without counts: equal prints mean the click left nothing behind.
const print = async () => (await controls()).map(item => `${item.key}=${item.state}`).sort().join("\n");
// Everything a destructive control could take away: the page text, the glass marks and the controls around it.
const content = () => page.evaluate(() => ({
  text: document.querySelector(".document-editor:not([hidden]) .rich-document")?.textContent ?? "",
  marks: document.querySelectorAll(".glass-layer [data-glass-id], .glass-note, .glass-sticker, .glass-card, [data-ink], .glass-image, .board-card, [data-board-card], .react-flow__node").length,
  files: document.querySelectorAll("[aria-label='Files'] [role=treeitem], .file-tree-item").length,
}));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// Polls the page content until it meets the check, up to five seconds; answers whether it did.
async function settle(check) {
  for (const end = Date.now() + 5_000; ; await page.waitForTimeout(150))
    if (check(await content())) return true; else if (Date.now() > end) return false;
}
const destructive = /\b(delete|remove|clear|discard|erase|reset)\b|\bto trash\b|^empty trash/i;
// A destructive control that asks first: press the dialog's own confirm button.
async function confirm() {
  // A two-press control turns into its own "Confirm …" button.
  const again = page.getByRole("button", { name: /^Confirm\b/ });
  if (await again.count()) {
    await again.first().click({ timeout: 2_000 }).catch(() => {});
    await page.waitForTimeout(400);
    return true;
  }
  const dialog = page.getByRole("dialog").or(page.getByRole("alertdialog")).last();
  if (!await dialog.isVisible().catch(() => false)) return false;
  const yes = dialog.getByRole("button", { name: /^(delete|remove|clear|discard|erase|reset|move to trash|ok|yes|confirm)\b/i });
  if (!await yes.count()) return false;
  await yes.first().click({ timeout: 2_000 }).catch(() => {});
  await page.waitForTimeout(400);
  return true;
}

const results = [];
function record(area, item, result, detail = "") {
  const id = `${area}|${item.name}|${result}`;
  results.push({ area, name: item.name || item.key, result, detail, id });
  console.log(`${result.padEnd(12)} ${area.padEnd(14)} ${item.name || item.key}${detail ? `: ${detail}` : ""}`);
}
// The first line of a failed click, plus what covers the control when something does.
function clickError(error) {
  const text = String(error.message ?? error);
  const cover = text.match(/<[^>]+> (?:from <[^>]+> subtree )?intercepts pointer events/)?.[0];
  return `${text.split("\n")[0].slice(0, 100)}${cover ? `; ${cover.slice(0, 140)}` : text.includes("not stable") ? "; never stable" : text.includes("not visible") ? "; not visible" : ""}`;
}
const listed = (table, area, name) => table.get(`${area}|${name}`) ?? table.get(`*|${name}`);

// One Glass Undo button press or one Edit menu Undo, whichever the page offers.
async function undoButton() {
  // A panel with its own Undo (the board) owns its steps.
  const local = page.getByRole("dialog").last().getByRole("button", { name: /^Undo\b/ });
  if (await local.count() && await local.first().isVisible().catch(() => false)) {
    await expect(local.first()).toBeEnabled({ timeout: 4_000 }).catch(() => {});
    if (await local.first().isEnabled()) { await local.first().click(); return "panel Undo"; }
  }
  const glassUndo = tray().locator("[data-glass-undo]");
  if (await glassUndo.isVisible().catch(() => false)) {
    await expect(glassUndo).toBeEnabled({ timeout: 4_000 }).catch(() => {});
    if (await glassUndo.isEnabled()) { await glassUndo.click(); return "Glass Undo"; }
  }
  await page.getByRole("button", { name: "Edit", exact: true }).first().click();
  const item = page.getByRole("menuitem", { name: /^Undo/ }).first();
  if (!await item.count() || !await item.isEnabled()) { await page.keyboard.press("Escape"); return null; }
  await item.click();
  return "Edit Undo";
}

// The AI button past its setup hint: a stub agent answers a selection ask, and an AI card with its text must appear.
async function askAiEffect(area, item) {
  const text = "Sweep stub summary.", check = { ...item, name: `${item.name} with a stub agent` };
  const waiting = axi("poll", "--owner", "Sweep agent", "--wait").catch(error => ({ error }));
  // The first click opened the agent settings, a dialog over the page.
  await dismiss();
  await area.open();
  const ask = await findTool(page, "[data-glass-ask]");
  await expect(ask).not.toHaveAttribute("data-glass-ask-setup", "true", { timeout: 15_000 });
  await rich().getByText(lines.b).selectText();
  await ask.click();
  const polled = await waiting;
  if (polled.error) return record(area.name, check, "no effect", `no ask reached the agent: ${String(polled.error.message).split("\n")[0].slice(0, 100)}`);
  await axi("reply", polled.ask.id, "--text", text);
  const shown = await page.locator(".glass-card", { hasText: text }).first().waitFor({ timeout: 15_000 }).then(() => true, () => false);
  record(area.name, check, shown && polled.ask.verb === "summarize" ? "works" : "no effect", shown ? `AI card "${text}"` : `verb ${polled.ask.verb}; no AI card`);
}

// Clicks one control from its area's state and sorts what happened.
async function tryControl(area, item) {
  if (!await mark(item.key)) return record(area.name, item, "gone", "not on screen after reopening the area");
  const target = page.locator("[data-sweep-target]");
  await target.hover({ timeout: 2_000 }).catch(() => {});
  await page.waitForTimeout(150);
  const closing = await target.evaluate(node => node.classList.contains("file-close")).catch(() => false);
  const isDestructive = !closing && destructive.test(item.name);
  const before = isDestructive ? await content() : null;
  let watched = await watch();
  try { await target.click({ timeout: 3_000 }); }
  catch (error) {
    // A re-render can replace the marked node before the click lands: mark it again and try once more.
    await seen(watched);
    if (!await mark(item.key)) return record(area.name, item, "blocked", clickError(error));
    watched = await watch();
    try { await target.click({ timeout: 3_000 }); }
    catch (retry) { return record(area.name, item, "blocked", clickError(retry)); }
  }
  await page.waitForTimeout(500);
  const effects = await seen(watched);
  // A row's x in the open-notes list must close that note, not just redraw the row.
  if (closing) {
    const name = item.name.replace(/^Close /, "");
    const open = async () => (await openNotes()).includes(name) || await page.locator(`[data-note-tab][title="${name}"]`).count() > 0;
    // The close writes the session first, which a busy disk can hold past the wait above.
    const stuck = await expect.poll(open, { timeout: 5_000 }).toBe(false).then(() => false, () => true), after = await openNotes();
    if (stuck)
      return record(area.name, item, "no effect", `${name} is still open: ${after.join(", ")}`);
    return record(area.name, item, "works", `${name} closed; ${effects.join("; ")}`);
  }
  const why = listed(noop, area.name, item.name);
  if (!effects.length) record(area.name, item, why ? "no-op" : "no effect", why ?? "");
  else if (why) record(area.name, item, "works", `listed as no-op but it acts: ${effects.join("; ")}; drop the noop entry`);
  if (!isDestructive || !effects.length) {
    if (effects.length && !why) record(area.name, item, "works", effects.join("; "));
    if (effects.length && area.name === "glass" && item.name === "Ask AI") await askAiEffect(area, item);
    return;
  }
  const asked = await confirm();
  await page.waitForTimeout(300);
  const took = !same(await content(), before);
  if (!took) return record(area.name, item, "works", `${effects.join("; ")}; nothing on the page went away`);
  record(area.name, item, "works", `${effects.join("; ")}${asked ? "; confirmed" : ""}`);
  await dismiss();
  const via = await undoButton();
  const byButton = await settle(now => same(now, before));
  record(area.name, item, byButton ? "undo button ok" : "not undoable by button", byButton ? `${via} restored it` : `${via ?? "no Undo button enabled"}; ${JSON.stringify(await content()).slice(0, 120)}`);
  // Again, and this time Ctrl+Z with focus off any field.
  await area.open();
  if (!await mark(item.key)) return record(area.name, item, "not undoable by Ctrl+Z", "control gone after the Undo button round");
  const again = await content();
  await page.locator("[data-sweep-target]").click({ timeout: 3_000 }).catch(() => {});
  await page.waitForTimeout(500);
  await confirm();
  await dismiss();
  // A slow clear that lands after Ctrl+Z would read as not undoable: press only once it shows.
  await settle(now => !same(now, again));
  await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
  await page.keyboard.press("Control+z");
  const byKeys = await settle(now => same(now, again));
  record(area.name, item, byKeys ? "Ctrl+Z ok" : "not undoable by Ctrl+Z", byKeys ? "Ctrl+Z restored it" : JSON.stringify(await content()).slice(0, 120));
}

// Learning mode through the toolbar switch; the Glass tray through its rail row.
async function learning(on) {
  const button = page.getByRole("button", { name: "Layers", exact: true }).first();
  if ((await rich().getAttribute("contenteditable") === "false") !== on) await button.click();
  await expect(rich()).toHaveAttribute("contenteditable", String(!on));
}
async function glass(on) {
  await learning(true);
  if (await tray().isVisible().catch(() => false) === on) return;
  if (on) await page.locator('[data-view="draw"][aria-pressed="false"]:visible').first().click();
  else await page.keyboard.press("g");
  await expect(tray()).toBeVisible({ visible: on });
}
async function stickyNote() {
  await glass(true);
  if (!await page.locator(".glass-note").count()) {
    await useTool(page, '[data-glass-tool="sticky"]');
    const rect = await rich().locator("p[data-cid]", { hasText: lines.a.slice(0, 20) }).boundingBox();
    await page.mouse.click(rect.x + rect.width * 0.9, rect.y + rect.height / 2);
    await page.keyboard.type("Sweep note");
    await page.keyboard.press("Escape");
    await expect(page.locator(".glass-note")).toHaveCount(1);
  }
  await page.locator(".glass-note").first().click({ position: { x: 6, y: 4 } });
}

async function glassImage() {
  await glass(true);
  if (!await page.locator(".glass-image").count()) {
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), useTool(page, '[data-glass-tool="image"]')]);
    await chooser.setFiles(upload);
    await expect(page.locator(".glass-image")).toHaveCount(1);
    await dismiss();
  }
  await page.locator(".glass-image").first().click();
}

// A list of the tool menu, once: a second press on its button would close it.
async function toolListOf(opener) {
  await glass(true);
  if (!await toolList(page).count()) await tray().locator(opener).click();
  await expect(toolList(page)).toBeVisible();
}

// Each area: the steps from a fresh launch, and the controls that count as its own (new since its parent state).
const areas = [
  { name: "shell", open: async () => learning(false) },
  { name: "learning", parent: "shell", open: async () => learning(true) },
  { name: "glass", parent: "learning", open: async () => glass(true) },
  ...["sticky", "picture", "ask"].map(family => ({ name: `${family} list`, parent: "glass", open: () => toolListOf(`[data-glass-more="${family}"]`) })),
  { name: "page list", parent: "glass", open: () => toolListOf("[data-glass-page]") },
  { name: "media list", parent: "glass", open: () => toolListOf("[data-glass-media]") },
  { name: "sticky note", parent: "glass", open: stickyNote },
  { name: "media", parent: "glass", open: glassImage },
  { name: "glass trash", parent: "glass", open: async () => { await glass(true); await tray().getByRole("button", { name: /^Glass trash/ }).click(); } },
  { name: "note board", parent: "glass", open: async () => { await glass(true); await page.getByRole("button", { name: "Spread board", exact: true }).click(); await page.waitForTimeout(800); } },
  { name: "board card", parent: "note board", open: async () => {
    await glass(true);
    const board = page.getByRole("dialog").last();
    if (!await page.locator(".react-flow__pane").count()) { await page.getByRole("button", { name: "Spread board", exact: true }).click(); await expect(page.locator(".react-flow__pane")).toBeVisible(); }
    if (!await page.locator(".react-flow__node").count()) {
      await board.getByRole("button", { name: "Text card", exact: true }).click();
      // A card left empty is dropped and Escape cancels the edit, so the text is typed into its editor and kept with Ctrl+Enter.
      const editor = board.getByRole("textbox", { name: "Card text" });
      await editor.fill("Board card");
      await editor.press("Control+Enter");
      await expect(page.locator(".react-flow__node")).toHaveCount(1);
    }
    await page.locator(".react-flow__node").first().click({ position: { x: 4, y: 4 } });
  } },
  { name: "sidebar views", parent: "shell", open: async () => { await learning(false); await page.getByRole("button", { name: "Switch sidebar view", exact: true }).click(); } },
  { name: "folder actions", parent: "shell", open: async () => { await learning(false); await page.getByRole("button", { name: "Folder actions", exact: true }).click(); } },
  { name: "study plan", parent: "shell", open: async () => { await learning(false); await page.getByRole("button", { name: "Study plan", exact: true }).click(); await page.waitForTimeout(500); } },
  { name: "preferences", parent: "shell", open: async () => {
    await learning(false);
    if (await page.getByRole("dialog").count()) return;
    await page.getByRole("button", { name: "Omarkie", exact: true }).first().click();
    await page.getByRole("menuitem", { name: /^Preferences/ }).first().click();
    await expect(page.getByRole("dialog").first()).toBeVisible();
  } },
  { name: "right panel", parent: "learning", open: async () => { await learning(true); if (!await page.locator("[data-right-panel]").count()) await page.getByRole("button", { name: "Tutor", exact: true }).first().click(); await page.waitForTimeout(500); } },
  { name: "study cards", parent: "learning", open: async () => { await learning(true); await practice("Study cards"); } },
  { name: "study", parent: "learning", open: async () => { await learning(true); await practice("Study session"); } },
  { name: "canvas", parent: "learning", open: async () => { await learning(true); await practice("Canvas"); } },
  { name: "fold", parent: "learning", open: async () => {
    await learning(true);
    await openView(page, "study");
    const fold = page.locator(".fold-toggle").first();
    if (await fold.getAttribute("aria-pressed") !== "true") await fold.click();
    await expect(fold).toHaveAttribute("aria-pressed", "true");
    await page.waitForTimeout(500);
  } },
];
// A button of the Study bar, once: a second press would close what the first opened.
async function practice(name) {
  if (name === "Canvas") { await openView(page, "canvas"); return; }
  await openView(page, "study");
  const button = page.locator(name === "Study cards" ? "[data-open-cards]" : "[data-study-open]");
  if (await button.getAttribute("aria-pressed") === "true" || await button.getAttribute("aria-expanded") === "true") return;
  if (page.sweepPractice === name && await page.evaluate(() => !!document.querySelector("[data-right-panel], [role=complementary]"))) return;
  await button.click();
  page.sweepPractice = name;
  await page.waitForTimeout(500);
}
for (const label of ["Omarkie", "File", "Edit", "Paragraph", "Table", "Format", "Display", "Help"]) {
  areas.push({ name: `menu ${label}`, parent: "shell", open: async () => {
    await learning(false);
    await page.getByRole("button", { name: label, exact: true }).first().click();
    await expect(page.getByRole("menu").first()).toBeVisible();
  } });
}
// The open-notes list in both sidebar views, Learning off and on: its own rows only, and each row's x must close its note.
for (const view of ["Files", "File tree"]) for (const on of [false, true]) {
  areas.push({ name: `open notes ${view === "Files" ? "files" : "tree"}${on ? " learning" : ""}`, notes: ["second.md", "third.md"], scope: ".sidebar .file-row", open: async () => {
    await learning(on);
    if (!await page.locator(".sidebar .file-row.selected .file-select").isVisible()) await menuCommand(page, "Files", app);
    await expect(page.locator(".sidebar .file-row.selected .file-select")).toBeVisible();
    await page.locator(".sidebar-switcher").click();
    await page.locator(".sidebar-switcher-menu").getByRole("menuitemradio", { name: view, exact: true }).click();
    await expect(page.locator(".sidebar .file-row:has(.file-close)")).toHaveCount(3);
  } });
}

// One argument picks a part so each CI step stays short; none runs them all.
// Each part is one CI step of about three minutes (roughly 45 controls).
const parts = {
  shell: ["shell", "sidebar views", "folder actions", "study plan", "preferences"],
  "menus-1": ["menu Omarkie", "menu File", "menu Help"],
  "menus-2": ["menu Edit", "menu Paragraph"],
  "menus-3": ["menu Table", "menu Format"],
  "menus-4": ["menu Display"],
  "learning-1": ["learning"],
  "learning-2": ["right panel", "canvas", "fold"],
  "learning-3": ["study cards", "study"],
  "glass-1": ["glass"],
  "glass-3": ["sticky list", "picture list", "ask list", "page list", "media list"],
  "glass-2": ["sticky note", "media", "glass trash", "note board", "board card"],
  "open-notes": areas.filter(area => area.notes).map(area => area.name),
};
const part = process.argv[2];
if (part !== undefined && !parts[part]) throw new Error(`unknown part ${part}; one of ${Object.keys(parts).join(", ")}`);
const unplaced = areas.filter(area => !Object.values(parts).flat().includes(area.name));
if (unplaced.length) throw new Error(`areas in no part: ${unplaced.map(area => area.name).join(", ")}`);
const only = process.env.BUTTON_SWEEP_ONLY ? new RegExp(process.env.BUTTON_SWEEP_ONLY) : null;
const started = Date.now();
let relaunches = 0;
try {
  const prints = new Map();
  for (const area of areas) {
    if (only && !only.test(area.name)) continue;
    if (part !== undefined && !parts[part].includes(area.name)) continue;
    const parent = area.parent ? areas.find(other => other.name === area.parent) : null;
    let base = new Set();
    extraNotes = area.notes ?? [];
    scope = area.scope ?? null;
    // Each area starts from a fresh copy: a toggle an earlier area left behind cannot hide its controls.
    try {
      await start();
      if (parent) { await parent.open(); base = keysOf(await controls()); }
      await dismiss();
      await area.open();
    } catch (error) {
      record(area.name, { name: "(area)", key: area.name }, "blocked", `cannot open the area: ${String(error.message).split("\n")[0].slice(0, 160)}`);
      continue;
    }
    const own = (await controls()).filter(item => !base.has(item.key));
    prints.set(area.name, await print());
    console.log(`area ${area.name}: ${own.length} controls`);
    for (const item of own) {
      const why = listed(skip, area.name, item.name);
      if (why) { record(area.name, item, "skipped", why); continue; }
      if (item.disabled) { record(area.name, item, "disabled", "inactive in this state"); continue; }
      problems = [];
      try {
        await dismiss();
        await area.open();
        await tryControl(area, item);
      } catch (error) {
        record(area.name, item, "blocked", String(error.message).split("\n")[0].slice(0, 160));
      }
      if (problems.length) record(area.name, item, "page error", problems.join("; ").slice(0, 200));
      // Put the area back: Escape, a second click on a toggle, else a fresh copy of the app.
      try {
        await dismiss();
        await area.open();
        if (await print() !== prints.get(area.name) && item.toggle && await mark(item.key)) {
          await page.locator("[data-sweep-target]").click({ timeout: 2_000 }).catch(() => {});
          await dismiss();
          await area.open();
        }
        if (await print() === prints.get(area.name)) continue;
      } catch { /* relaunch below */ }
      relaunches++;
      try {
        await start();
        await area.open();
      } catch (error) {
        record(area.name, { name: "(area)", key: area.name }, "blocked", `cannot reopen the area: ${String(error.message).split("\n")[0].slice(0, 160)}`);
        break;
      }
    }
  }
} finally {
  if (app) await closeElectron(app).catch(() => {});
}

// The AI button effect check runs whenever the glass area does; a renamed or missing button fails it.
if (results.some(item => item.area === "glass") && !results.some(item => item.name === "Ask AI with a stub agent"))
  record("glass", { name: "Ask AI with a stub agent", key: "ask-ai" }, "gone", "no Ask AI button in the tray");
const expected = id => known.get(id);
// A control the sweep could not reach or click was not tested, so it fails the run like a dead one.
const bad = results.filter(item => ["no effect", "not undoable by button", "not undoable by Ctrl+Z", "blocked", "gone", "page error"].includes(item.result));
const unexpected = bad.filter(item => !expected(item.id));
const fixedKnown = [...known.keys()].filter(id => !bad.some(item => item.id === id));
const grid = ["| area | button | result | detail |", "| --- | --- | --- | --- |",
  ...results.map(item => `| ${item.area} | ${item.name.replace(/\|/g, "\\|")} | ${item.result}${expected(item.id) ? " (known)" : ""} | ${item.detail.replace(/\|/g, "\\|")} |`)].join("\n");
if (process.env.BUTTON_SWEEP_REPORT) await writeFile(process.env.BUTTON_SWEEP_REPORT, `${grid}\n`, "utf8");
const count = result => results.filter(item => item.result === result).length;
console.log(`\n${results.length} controls in ${Math.round((Date.now() - started) / 1000)} s, ${relaunches} relaunches: ${count("works")} work, ${count("no-op")} listed no-op, ${count("no effect")} no effect, ${count("not undoable by button")} not undoable by button, ${count("not undoable by Ctrl+Z")} not undoable by Ctrl+Z, ${count("blocked")} blocked, ${count("skipped")} skipped, ${count("disabled")} disabled`);
for (const id of fixedKnown) console.log(`UNEXPECTED PASS ${id}: drop its known entry`);
for (const item of unexpected) console.log(`FAIL ${item.area} ${item.name}: ${item.result} ${item.detail}`);
const tried = count("works") + count("no-op");
if (!tried) console.log("FAIL: no control was clicked");
if (unexpected.length || fixedKnown.length || !tried) process.exit(1);
console.log("PASS: every button acts or is a listed no-op, and every destructive one comes back with Undo and Ctrl+Z");
