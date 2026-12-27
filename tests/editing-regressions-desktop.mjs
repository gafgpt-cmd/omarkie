import { rmSync } from "node:fs";
// Real-app regressions for editor and host fixes that unit tests reach only below the UI:
// a restored disk conflict that ends, Enter after a lone CR in source mode, an IME commit in source mode
// followed by rich mode, typing in source mode at a caret scrolled out of view, and Code Block on a word selected inside a paragraph.
import { expect } from "playwright/test";
import { desktopElectron as electron } from "./desktop-launch.mjs";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { digest } from "../electron/store.mjs";
import { closeElectron, fullSize, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";
import { menuCommand } from "./menu-command.mjs";
import { appReady, ceiling, readinessReport, saved } from "./app-readiness.mjs";

const data = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-editing-regressions-")));
process.once("exit", () => rmSync(data, { recursive: true, force: true }));
const profile = path.join(data, "profile"), editing = path.join(data, "editing-profile"), vault = path.join(data, "vault"); await mkdir(profile); await mkdir(editing); await mkdir(vault);
const qa = process.env.OMARKIE_QA_DIR || path.join(data, "evidence"); await mkdir(qa, { recursive: true });

// The session holds an unsaved draft of a note that another program changed while the app was closed.
const conflictFile = path.join(vault, "conflict.md"), copyFile = path.join(vault, "conflict-copy.md");
const original = "# Conflict note\n\nOriginal line.\n", draft = "# Conflict note\n\nUnsaved draft line.\n", external = "# Conflict note\n\nChanged by another program.\n";
await writeFile(conflictFile, external);
await writeFile(path.join(profile, "session.json"), JSON.stringify({ version: 1, activeId: "fixture", folder: vault, documents: [{ id: "fixture", path: conflictFile, name: "conflict.md", content: draft, savedContent: original, diskHash: digest(Buffer.from(original)), encoding: "utf-8", bom: false, lineEnding: "\n" }] }));

let app, page; const errors = [], failures = [];
const mod = process.platform === "darwin" ? "Meta" : "Control";
const only = process.env.REGRESSION_ONLY ? new RegExp(process.env.REGRESSION_ONLY) : null;
let selected = 0;

async function check(label, run) {
  if (only && !only.test(label)) return;
  selected += 1;
  try { await run(); console.log("PASS: " + label); }
  catch (error) {
    console.log(`OMARKIE_REGRESSION_ERROR ${JSON.stringify({ case: label, name: error.name, code: error.code, assertion: error.code === "ERR_ASSERTION" || Boolean(error.matcherResult), message: error.message, stack: error.stack })}`);
    failures.push(label); console.log("FAIL: " + label + "\n" + (error.stack || error));
    await page?.screenshot({ path: path.join(qa, `failure-${failures.length}.png`) }).catch(() => {});
  }
}

// Each launch has its own profile: a save refused in one document counts as a failed save for the whole app,
// so the conflict flow would otherwise decide the outcome of the editing cases too.
async function session(directory, body) {
  const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: directory, OMARKIE_LANGUAGE: "zh" }); delete env.ELECTRON_RUN_AS_NODE; delete env.OMARKIE_DEV_URL;
  try {
  app = await electron.launch({ args: [process.cwd(), ...headlessArguments], env, timeout: 60_000 });
  page = await app.firstWindow(); page.setDefaultTimeout(ceiling); page.on("pageerror", error => errors.push(error.message));
  await fullSize(app, page); await appReady(app, page);
  const surface = page.locator(".document-editor:not([hidden])"), rich = surface.locator(".rich-document"), source = surface.locator(".source-surface .cm-content");
  const toggle = page.locator(".source-toggle"), banner = page.locator(".conflict-banner[role=alert]");
  const cdp = await page.context().newCDPSession(page);
  // The editor keeps an empty paragraph after the last block for the caret; it is not document text.
  const prose = rich.locator(":scope > p").filter({ hasText: /\S/ });

  async function mode(wanted) {
    const target = wanted === "source" ? source : rich;
    if (!await target.isVisible()) await toggle.click();
    await expect(target).toBeVisible();
  }
  async function open(name, bytes) {
    const file = path.join(vault, name); await writeFile(file, bytes);
    await app.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); }, file);
    await menuCommand(page, "打开文件…");
    await expect(page.locator(".document-title")).toContainText(name);
    return file;
  }

  await body({ surface, rich, source, prose, banner, cdp, mode, open });
  if (failures.length) console.error(JSON.stringify(await readinessReport(app, page)));
  } finally { if (app) { await app.evaluate(({ app }) => app.exit(0)).catch(() => {}); await closeElectron(app).catch(() => {}); app = undefined; } }
}

await session(editing, async ({ rich, source, prose, cdp, mode, open }) => {
  await check("source mode: Enter right after a lone CR keeps two line breaks on disk", async () => {
    const before = "first\rsecond\n", file = await open("lone-cr.md", before);
    await mode("source");
    await expect(source.locator(".cm-line")).toHaveText(["first", "second", ""]);
    await source.click(); await page.keyboard.press(`${mod}+Home`); await page.keyboard.press("ArrowDown"); await page.keyboard.press("Home");
    await saved(app, file, text => text !== before, () => page.keyboard.press("Enter"));
    await expect(source.locator(".cm-line")).toHaveText(["first", "", "second", ""]);
    const bytes = await readFile(file);
    // Read back by any Markdown tool: CR, CRLF = two breaks, three lines.
    assert.deepEqual(bytes.toString("latin1").split(/\r\n|\r|\n/), ["first", "", "second", ""], `bytes on disk ${JSON.stringify(bytes.toString("latin1"))}`);
    assert.equal(bytes.toString("latin1"), "first\r\r\nsecond\n");
  });

  await check("source mode IME commit over a selection, then rich mode renders the committed text", async () => {
    const before = "hello world wonderful\n", after = "你 world wonderful\n", file = await open("ime.md", before);
    await mode("source");
    await expect(source.locator(".cm-line").first()).toHaveText("hello world wonderful");
    await source.click(); await page.keyboard.press(`${mod}+Home`);
    for (let index = 0; index < 5; index++) await page.keyboard.press("Shift+ArrowRight");
    assert.equal(await page.evaluate(() => getSelection().toString()), "hello");
    await cdp.send("Input.imeSetComposition", { text: "n", selectionStart: 1, selectionEnd: 1 });
    await cdp.send("Input.imeSetComposition", { text: "ni", selectionStart: 2, selectionEnd: 2 });
    await expect(source.locator(".cm-line").first()).toHaveText("ni world wonderful");
    assert.equal(await readFile(file, "utf8"), before, "marked text is not saved");
    await saved(app, file, after, () => cdp.send("Input.insertText", { text: "你" }));
    await mode("rich");
    await expect(prose).toHaveText(["你 world wonderful"]);
    assert.equal(await readFile(file, "utf8"), after);
  });

  await check("source mode: typing after scrolling the caret far out of view reaches the note", async () => {
    const lines = Array.from({ length: 600 }, (_, index) => `Line ${index + 1} of a long note.`);
    const before = lines.join("\n") + "\n", after = before.replace("Line 1 of a long note.", "Line 1 of a long note. typed"), file = await open("far-caret.md", before);
    await mode("source");
    await source.locator(".cm-line").first().click(); await page.keyboard.press("End");
    await page.mouse.wheel(0, 6000);
    // The editor keeps only the caret's line above the lines on screen, with a gap widget on each side of it.
    await expect.poll(() => source.locator(".cm-line").evaluateAll(nodes => nodes.slice(0, 2).map(node => node.nextElementSibling?.className))).toEqual(["cm-gap", "cm-line"]);
    await saved(app, file, after, () => page.keyboard.type(" typed"));
  });

  await check("a right panel: the status bar stays on the page side of it", async () => {
    await page.getByTestId("history-button").click();
    const panel = page.locator(".history-panel");
    await expect(panel).toBeVisible();
    await expect.poll(async () => (await page.locator(".statusbar").boundingBox()).x + (await page.locator(".statusbar").boundingBox()).width - (await panel.boundingBox()).x).toBeLessThanOrEqual(0);
    await page.getByTestId("history-button").click();
    await expect(panel).toHaveCount(0);
  });

  await check("Outline key pressed twice closes what it opened", async () => {
    const outline = page.locator(".sidebar .outline"), shown = () => outline.isVisible();
    const before = await shown();
    await page.keyboard.press(mod + "+Shift+Digit1");
    await expect.poll(shown).toBe(!before);
    await page.keyboard.press(mod + "+Shift+Digit1");
    await expect.poll(shown).toBe(before);
  });

  await check("Scratchpad keeps an unsaved draft for the next time it opens", async () => {
    await open("draft.md", "Draft note\n");
    const pad = page.locator("[data-scratchpad] input");
    await page.keyboard.press(mod + "+Shift+J");
    await pad.fill("half a thought");
    await page.keyboard.press("Escape");
    await expect(pad).toHaveCount(0);
    await page.keyboard.press(mod + "+Shift+J");
    await expect(pad).toHaveValue("half a thought");
    await page.keyboard.press("Escape");
  });

  await check("Insert Link accepts an address that starts with www", async () => {
    const file = await open("www.md", "Start\n");
    await mode("rich");
    await prose.first().click(); await page.keyboard.press("End");
    await menuCommand(page, "超链接…");
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("链接地址").fill("www.example.org");
    await dialog.getByLabel("显示文字").fill("site");
    await dialog.getByRole("button", { name: "插入", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await saved(app, file, "Start[site](https://www.example.org)\n", () => page.keyboard.press(mod + "+S"));
  });

  await check("rich mode: Code Block from the menu fences only the selected word", async () => {
    const before = "# Fence\n\nalpha beta gamma\n\nSecond paragraph stays prose.\n", file = await open("code-block.md", before);
    await mode("rich");
    const paragraph = rich.locator(":scope > p", { hasText: "alpha beta gamma" }); await expect(paragraph).toBeVisible();
    const box = await paragraph.evaluate(element => {
      const node = document.createTreeWalker(element, NodeFilter.SHOW_TEXT).nextNode(), range = document.createRange(), start = node.data.indexOf("beta");
      range.setStart(node, start); range.setEnd(node, start + 4);
      const { left, top, width, height } = range.getBoundingClientRect(); return { x: left + width / 2, y: top + height / 2 };
    });
    await page.mouse.dblclick(box.x, box.y);
    await expect.poll(() => page.evaluate(() => getSelection().toString().trim())).toBe("beta");
    // A double click may take the following space; the command is for the word alone.
    if (await page.evaluate(() => getSelection().toString()) !== "beta") await page.keyboard.press("Shift+ArrowLeft");
    assert.equal(await page.evaluate(() => getSelection().toString()), "beta");
    const opener = page.locator(".menu-bar").getByRole("button", { name: "段落", exact: true });
    await opener.press("Enter"); await expect(opener).toHaveAttribute("aria-expanded", "true");
    const item = page.locator(".menu-bar-panel").getByRole("menuitem", { name: "代码块", exact: true });
    await expect(item).toBeEnabled();
    const disk = await saved(app, file, text => text !== before, () => item.press("Enter"));
    assert.equal(disk, "# Fence\n\nalpha \n```\nbeta\n```\n gamma\n\nSecond paragraph stays prose.\n");
    await expect(rich.locator(".fence-body:visible")).toHaveCount(1);
    await expect(rich.locator(".fence-body:visible")).toHaveText("beta");
    await expect(prose).toHaveText([/^alpha\s*$/, /^\s*gamma$/, "Second paragraph stays prose."]);
    await expect(rich.locator(":scope > h1")).toHaveText("Fence");
  });

});

await session(profile, async ({ rich, banner }) => {
  await check("restored conflict: saving a copy ends the conflict and the next edit autosaves", async () => {
    await expect(banner).toContainText("文件在磁盘上已改变");
    await expect(rich).toContainText("Unsaved draft line.");
    await app.evaluate(({ dialog }, file) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: file }); }, copyFile);
    await saved(app, copyFile, draft, () => banner.getByRole("button", { name: "另存副本", exact: true }).click());
    await expect(banner).toHaveCount(0);
    await expect(page.locator(".document-title")).toContainText("conflict-copy.md");
    const paragraph = rich.locator("p", { hasText: "Unsaved draft line." });
    await paragraph.click(); await page.keyboard.press("End");
    const next = draft.replace("line.", "line. Later edit");
    try { await saved(app, copyFile, next, () => page.keyboard.type(" Later edit")); }
    catch (error) { assert.fail(error.message); }
    await expect(banner).toHaveCount(0);
    assert.equal(await page.getByRole("alert").filter({ hasText: "磁盘冲突尚未解决" }).count(), 0);
    assert.equal(await readFile(conflictFile, "utf8"), external, "the other program's version stays untouched");
  });

});

await session(editing, async ({ prose, open }) => {
  await check("Scratchpad keeps an unsaved draft after the app is restarted", async () => {
    await open("draft.md", "Draft note\n");
    // The restored session already has this tab, so its title is no proof that the note is the one on screen.
    await expect(prose).toHaveText(["Draft note"]);
    await page.keyboard.press(mod + "+Shift+J");
    await expect(page.locator("[data-scratchpad] input")).toHaveValue("half a thought");
  });
});

await check("no renderer errors", async () => assert.deepEqual(errors, []));
assert.ok(selected > 0, `REGRESSION_ONLY matched no cases: ${process.env.REGRESSION_ONLY ?? "(all)"}`);
if (only) assert.deepEqual(errors, []);
assert.deepEqual(failures, [], "failed cases");
console.log("editing-regressions-desktop: ok");
