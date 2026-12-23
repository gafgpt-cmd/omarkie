import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect } from "playwright/test";
import { desktopElectron as electron } from "./desktop-launch.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";
import { openView, studyHistory } from "./shell-views.mjs";

const home = await mkdtemp(path.join(os.tmpdir(), "omarkie-sheets-"));
const vault = path.join(home, "vault"), file = path.join(vault, "practice.md");
const first = "Recall the answer before looking it up.";
const second = "Leave a day before your next review.";
const third = "A good question asks for one idea, not a list.";
let trackerHits = 0;
const tracker = createServer((_, response) => { trackerHits++; response.writeHead(204).end(); });
const source = `# Retrieval practice\r\n\r\n${first}\r\n\r\n${second}\r\n\r\n${third}\r\n\r\n![Remote sample](http://127.0.0.1:TRACKER/remote.png)\r\n`;
await new Promise(resolve => tracker.listen(0, "127.0.0.1", resolve));
tracker.unref();
const documentText = source.replace("TRACKER", String(tracker.address().port));
await mkdir(vault);
await writeFile(file, documentText, "utf8");
const record = { id: "fixture", path: file, name: "practice.md", content: documentText, savedContent: documentText, diskHash: createHash("sha256").update(documentText).digest("hex"), lineEnding: "\r\n" };
await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, activeId: record.id, folder: vault, documents: [record] }), "utf8");
const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: "en" }, { pluginDefaults: true });
delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;
const qa = process.env.OMARKIE_QA_DIR;
const app = await electron.launch({ args: [process.cwd(), ...headlessArguments], env });
try {
  const page = await app.firstWindow(), requests = [], errors = [];
  page.on("request", request => requests.push(request.url()));
  page.on("pageerror", error => errors.push(error.message));
  const toggle = page.getByRole("button", { name: "Layers", exact: true });
  const sheets = page.getByRole("region", { name: "Layers", exact: true });
  const rich = page.locator(".document-editor:not([hidden]) .rich-document");
  const tray = page.getByRole("complementary", { name: "Loose scraps", exact: true });
  const journal = path.join(vault, ".omarkie", "store.jsonl");
  const actions = page.getByRole("group", { name: "Selection actions", exact: true });
  const saveCopy = async () => {
    await openView(page, "study");
    await page.locator("[data-study-more]").click();
    await page.locator("[data-study-more-panel]").getByRole("button", { name: "Export notes and cards", exact: true }).click();
  };
  const scrap = name => page.getByRole("article", { name, exact: true });
  const tab = name => page.getByRole("button", { name: `Fold or unfold: ${name}`, exact: true });
  const key = name => page.getByRole("button", { name, exact: true });
  async function resize(width) {
    await app.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0].setContentSize(width, 900), width);
    await expect.poll(() => page.evaluate(() => [innerWidth, innerHeight])).toEqual([width, 900]);
  }
  async function select(text) {
    await rich.getByText(text, { exact: true }).selectText();
    await page.keyboard.press("Alt+Enter");
    await expect(actions).toBeVisible();
  }
  async function note(text, body) {
    await select(text);
    await actions.getByRole("button", { name: "Note", exact: true }).click();
    await actions.getByRole("textbox", { name: "Note", exact: true }).fill(body);
    await actions.getByRole("button", { name: "Pin note", exact: true }).click();
    await expect(scrap(body)).toBeVisible();
  }
  async function capture(name) {
    if (qa) await page.screenshot({ path: path.join(qa, `learning-${name}.png`) });
  }
  await resize(1440);
  await page.reload();
  await expect(rich.getByRole("heading", { name: "Retrieval practice", exact: true })).toBeVisible();
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  assert.ok(!requests.some(url => /LearningMode-|PayloadPanel-|Flashcards-/.test(url)));
  await assert.rejects(stat(path.dirname(journal)), { code: "ENOENT" });
  if (process.platform === "linux") {
    await key("Display").click();
    await page.getByRole("menuitemcheckbox", { name: "Layers", exact: true }).click();
  } else await toggle.click();
  await expect(sheets).toBeVisible();
  await expect(rich).toHaveAttribute("contenteditable", "false");
  await expect(key("AI summary")).not.toHaveAttribute("aria-disabled", "true");
  await page.keyboard.press("ControlOrMeta+,");
  const preferences = page.getByRole("dialog", { name: "Preferences", exact: true });
  const remote = preferences.getByRole("checkbox", { name: "Show remote images", exact: true });
  await remote.check();
  await expect(rich.locator(".remote-image")).toContainText("Remote sample");
  await expect(rich.getByRole("img", { name: "Remote sample" })).toHaveCount(0);
  assert.equal(trackerHits, 0);
  await remote.uncheck();
  await preferences.getByRole("button", { name: "Done", exact: true }).click();
  await assert.rejects(stat(path.dirname(journal)), { code: "ENOENT" });
  if (qa) {
    await page.keyboard.press("ControlOrMeta+,");
    const preferences = page.getByRole("dialog", { name: "Preferences", exact: true });
    await preferences.getByRole("combobox", { name: "Theme", exact: true }).selectOption("omarchy-dark");
    await preferences.getByRole("button", { name: "Done", exact: true }).click();
  }
  const one = "Active recall", two = "Spacing", three = "Single idea";
  await note(first, one);
  await note(second, two);
  await note(third, three);
  await select(third);
  await actions.getByRole("button", { name: "Highlight: yellow", exact: true }).click();
  await expect.poll(() => page.evaluate(() => CSS.highlights.get("study-yellow")?.size)).toBe(1);
  await tab(one).click();
  await expect(tab(one)).toHaveAttribute("aria-expanded", "false");
  await expect(scrap(one)).toHaveCount(0);
  await tab(one).press("Enter");
  await expect(scrap(one)).toBeVisible();
  await scrap(one).getByRole("button", { name: "Move", exact: true }).click();
  await rich.getByText(second, { exact: true }).click();
  await expect(scrap(one).getByText(second, { exact: true })).toBeVisible();
  await scrap(two).getByRole("button", { name: "Move", exact: true }).click();
  await scrap(one).getByRole("button", { name: "Stack here", exact: true }).click();
  await expect(scrap(one).getByRole("article", { name: two, exact: true })).toBeVisible();
  const nested = scrap(one).getByRole("article", { name: two, exact: true });
  await nested.getByRole("button", { name: "Peel off", exact: true }).click();
  await expect(scrap(two)).toHaveCount(0);
  await studyHistory(page, "Undo");
  await expect(nested).toBeVisible();
  await scrap(three).getByRole("button", { name: "Move", exact: true }).click();
  await tray.getByRole("button", { name: "Move to tray", exact: true }).click();
  await expect(tray.getByRole("article", { name: three, exact: true })).toBeVisible();
  const order = await Promise.all([sheets, rich, tray].map(locator => locator.boundingBox()));
  assert.ok(order[0].x + order[0].width < order[1].x + 1 && order[1].x + order[1].width <= order[2].x);
  if (qa) await capture("1440");
  await key("Hide Notes layer").focus();
  await page.keyboard.down("Backquote");
  await expect(tab(one)).toHaveCount(0);
  assert.equal(await page.evaluate(() => CSS.highlights.has("study-yellow")), false);
  await page.keyboard.up("Backquote");
  await expect(tab(one)).toBeVisible();
  await key("Hide Notes layer").click();
  await expect(tab(one)).toHaveCount(0);
  await key("Show Notes layer").click();
  await expect(tab(one)).toBeVisible();
  await resize(720);
  // In half a window the list is the same drawer, whole and inside the window.
  await expect(sheets).toBeHidden();
  await openView(page, "layers");
  await expect(key("Hide Notes layer")).toBeInViewport({ ratio: 1 });
  const drawer = await sheets.boundingBox();
  assert.ok(drawer.x >= 0 && drawer.x + drawer.width <= 720, `layers drawer spans ${drawer.x} to ${drawer.x + drawer.width}`);
  if (qa) await capture("720");
  await resize(1440);
  const output = path.join(home, "export.md");
  await app.evaluate(({ dialog }, filePath) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath }); }, output);
  await saveCopy();
  await expect.poll(() => readFile(output, "utf8").catch(() => "")).toContain(one);
  await expect.poll(() => readFile(output, "utf8").catch(() => "")).toContain(three);
  // The open note is never a destination; a file the save dialog agreed to replace is.
  await app.evaluate(({ dialog }, filePath) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath }); }, file);
  await saveCopy();
  const refused = page.getByText("That file is an open note. Choose a different name.", { exact: true });
  await expect(refused.first()).toBeVisible();
  assert.equal(await readFile(file, "utf8"), documentText);
  await writeFile(output, "older export");
  await app.evaluate(({ dialog }, filePath) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath }); }, output);
  await saveCopy();
  await expect.poll(() => readFile(output, "utf8")).toContain(three);
  await expect(refused).toHaveCount(0);
  await page.reload();
  await expect(sheets).toBeVisible();
  await expect(nested).toBeVisible();
  await expect(tray).toContainText(three);
  assert.equal(await readFile(file, "utf8"), documentText);
  const rows = (await readFile(journal, "utf8")).trim().split("\n").map(JSON.parse);
  assert.ok(rows.some(row => row.entry.type === "mark" && row.entry.document === "practice.md" && row.entry.anchor.hash.length === 64));
  assert.ok(rows.some(row => row.entry.type === "sheet" && row.entry.id === "notes"));
  await page.keyboard.press("ControlOrMeta+Shift+Y");
  await expect(sheets).toHaveCount(0);
  await expect(rich).toHaveAttribute("contenteditable", "true");
  assert.deepEqual(errors, []);
  assert.deepEqual(requests.filter(url => /^(https?|wss?):/i.test(url)), []);
  console.log("PASS: Learning mode, notes, visual highlights, fold, move, stack, peel, undo, peek, half tile, restart, unchanged Markdown");
} finally { await closeElectron(app); tracker.close(); }
