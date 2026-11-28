import { _electron as electron, expect } from "playwright/test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, mkdir, realpath, rename } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { pathToFileURL } from "node:url";
import { fullSize, headlessArguments, isolatedEnvironment, packagedScreenshotArguments } from "./desktop-window.mjs";
import { appReady, photoDecoded, readinessReport, saved } from "./app-readiness.mjs";
const root = process.cwd(),
  qa = process.env.OMARKIE_QA_DIR || "/tmp/omarkie-qa";
await mkdir(qa, { recursive: true });
const dataDir = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-desktop-")));
const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: dataDir, OMARKIE_LANGUAGE: "zh" });
const installedWindows = process.platform === "win32" && process.env.OMARKIE_EXECUTABLE;
if (installedWindows) env.OMARKIE_DEBUG_LOG ??= path.join(qa, "desktop-app.log");
delete env.OMARKIE_DEV_URL;
delete env.ELECTRON_RUN_AS_NODE;
const errors = [],
  passed = [];
let application, currentPage;
async function launch() {
  application = await electron.launch({
    ...(process.env.OMARKIE_EXECUTABLE ? { executablePath: process.env.OMARKIE_EXECUTABLE, args: packagedScreenshotArguments } : { args: [root, ...headlessArguments] }),
    env, timeout: 30000,
  });
  const page = await application.firstWindow({ timeout: 20000 });
  currentPage = page;
  page.on("pageerror", (error) => errors.push(error.message));
  await fullSize(application, page);
  await page.getByRole("button", { name: "travel-journal.md", exact: true }).waitFor();
  await appReady(application, page);
  return page;
}
async function menu(page, name) {
  await page.getByRole("button", { name: "更多操作" }).click();
  await page.getByRole("menuitem", { name, exact: true }).click();
}
async function mode(page, rendered) {
  const toggle = page.locator(".source-toggle");
  const source = (await toggle.getAttribute("aria-pressed")) === "true";
  if (source === rendered) await toggle.click();
}
async function sidebarTab(page, name) {
  await page.getByRole("button", { name: "切换侧栏内容" }).click();
  await page.getByRole("menuitemradio", { name, exact: true }).click();
}
async function waitForFile(file, predicate, timeout = 6000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    try {
      const text = await readFile(file, "utf-8");
      if (predicate(text)) return text;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`File did not reach expected state: ${file}`);
}
try {
  if (installedWindows) await writeFile(env.OMARKIE_DEBUG_LOG, "", "utf8");
  let page = await launch();
  await expect(page.locator(".document-editor:not([hidden])").getByRole("heading", { name: "Seven Days on the Lighthouse Coast 🌄", exact: true })).toBeVisible();
  for (const name of ["travel-journal.md", "recipe-card.md", "space-explainer.md", "launch-plan.md", "poetry-and-type.md"])
    await expect(page.getByRole("button", { name, exact: true })).toBeVisible();
  const firstPhoto = page.locator(".document-editor:not([hidden]) img").first();
  await expect(firstPhoto).toBeVisible();
  await photoDecoded(firstPhoto);
  await page.screenshot({ path: path.join(qa, "desktop.png") });
  passed.push("First launch opens all five illustrated introductions and decodes the first photo");
  const welcome = path.join(dataDir, "Showcase/travel-journal.md");
  if (installedWindows) {
    const readiness = await appReady(application, page);
    assert.equal(readiness.glass, "ready", JSON.stringify(readiness));
    const glass = request => page.evaluate(async request => {
      const response = await window.desktop.glass(request);
      if (!response.ok) throw new Error(response.error);
      return response.value;
    }, request);
    await expect.poll(async () => (await glass({ action: "map" })).scanComplete, { timeout: 30_000 }).toBe(true);
    assert.equal((await glass({ action: "map" })).watcher, "parcel");
    const log = await readFile(env.OMARKIE_DEBUG_LOG, "utf8");
    const watcherMs = Number(log.match(/\bglass watcher (\d+)ms\b/)?.[1]);
    assert.ok(watcherMs < 4500, `Expected watcher startup below 4500 ms, got ${watcherMs} ms`);
    const watchedNote = "watcher-check.md", query = "quartzcanary";
    const indexed = async () => (await glass({ action: "find", query })).results.some(result => result.path === watchedNote);
    assert.equal(await indexed(), false);
    await writeFile(path.join(path.dirname(welcome), watchedNote), `# ${query}\n`, "utf8");
    await expect.poll(indexed, { timeout: 15_000 }).toBe(true);
    passed.push("Installed Windows watcher starts within budget and indexes a new note");
  }
  const originalBytes = await readFile(welcome);
  const original = originalBytes.toString("utf8");
  await mode(page, false);
  const editor = page.locator(".document-editor:not([hidden]) .cm-content");
  await expect(editor).toContainText("# Seven Days on the Lighthouse Coast");
  await mode(page, true);
  assert.equal(
    await readFile(welcome, "utf-8"),
    original,
  );
  passed.push("Switching modes preserves original Markdown byte for byte");
  await mode(page, false);
  await editor.click();
  await editor.press("ControlOrMeta+End");
  await page.keyboard.insertText("\n中文输入验收：你好，世界。\n");
  await saved(application, welcome, (text) => text.includes("中文输入验收：你好，世界。"));
  passed.push("Chinese text input persists through Electron-host automatic save");
  await editor.press("ControlOrMeta+z");
  await saved(application, welcome, original);
  assert.deepEqual(await readFile(welcome), originalBytes);
  await editor.press("ControlOrMeta+Shift+z");
  await saved(application, welcome, (text) => text.includes("中文输入验收"));
  passed.push("Undo and redo persist correct file contents");
  await page.getByRole("button", { name: "space-explainer.md", exact: true }).click();
  await mode(page, true);
  await expect(
    page.locator(".document-editor:not([hidden]) .mathjax-node svg").first(),
  ).toBeVisible();
  await expect(
    page.locator(".document-editor:not([hidden]) .mermaid-block svg"),
  ).toBeVisible();
  await expect(
    page.locator(".document-editor:not([hidden]) .mermaid-block svg"),
  ).toContainText("Radar");
  passed.push(
    "Math, code, tasks and Mermaid with visible labels render",
  );
  const pdf = path.join(dataDir, "example.pdf");
  await application.evaluate(({ dialog }, file) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
  }, pdf);
  const pdfStarted = Date.now();
  await menu(page, "导出 PDF");
  await waitForFile(pdf, (text) => text.startsWith("%PDF-"), 30000);
  console.log(`PDF export completed in ${Date.now() - pdfStarted} ms`);
  assert.ok((await readFile(pdf)).length > 10_000);
  passed.push("Electron-host PDF export produces a PDF file");
  const crlfFile = path.join(dataDir, "CRLF.md"),
    crlfOriginal =
      "\uFEFF---\r\ntitle: 中文\r\n---\r\n\r\n# 标题\r\n\r\n保留两个空格  \r\n";
  await writeFile(crlfFile, crlfOriginal);
  await application.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [file],
    });
  }, crlfFile);
  await menu(page, "打开文件");
  await expect(
    page.getByRole("button", { name: "CRLF.md", exact: true }),
  ).toBeVisible();
  await mode(page, false);
  const crlfEditor = page.locator(".document-editor:not([hidden]) .cm-content");
  await crlfEditor.click();
  await crlfEditor.press("ControlOrMeta+End");
  await page.keyboard.insertText("新增中文");
  await saved(application, crlfFile, (text) => text.endsWith("新增中文"));
  assert.equal(await readFile(crlfFile, "utf-8"), crlfOriginal + "新增中文");
  passed.push(
    "Real editor preserves BOM, CRLF, front matter and trailing spaces",
  );
  const tinyPng = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aNNsAAAAASUVORK5CYII=",
    "base64",
  );
  await crlfEditor.evaluate(
    (element, bytes) => {
      const transfer = new DataTransfer();
      transfer.items.add(
        new File([new Uint8Array(bytes)], "paste.png", { type: "image/png" }),
      );
      element.dispatchEvent(
        new ClipboardEvent("paste", {
          clipboardData: transfer,
          bubbles: true,
          cancelable: true,
        }),
      );
    },
    [...tinyPng],
  );
  const imageContent = await saved(application, crlfFile, (text) => text.includes("![paste.png](.assets/"));
  const imageRelative = /!\[paste.png\]\(([^)]+)\)/.exec(imageContent)[1];
  assert.deepEqual(await readFile(path.join(dataDir, imageRelative)), tinyPng);
  await mode(page, true);
  await sidebarTab(page, "大纲");
  await page.getByRole("button", { name: "标题", exact: true }).click();
  await expect(
    page.locator(".document-editor:not([hidden]) img"),
  ).toBeVisible();
  assert.ok(
    await page
      .locator(".document-editor:not([hidden]) img")
      .evaluate((image) => image.complete && image.naturalWidth > 0),
  );
  passed.push(
    "Image paste copies bytes and renders through the local asset protocol",
  );
  const imageFolder = path.join(dataDir, "Picture checks"), assets = path.join(imageFolder, "assets");
  await mkdir(assets, { recursive: true });
  await mkdir(path.join(imageFolder, ".obsidian"));
  const picture = path.join(assets, "picture with spaces.png");
  await writeFile(picture, tinyPng);
  const pictureFile = path.join(imageFolder, "Pictures.md"), pictureSource = [
    "# Pictures", "",
    "![raw-space image](assets/picture with spaces.png)", "",
    "![[picture with spaces.png|40x30]]", "",
    `![absolute image](${pathToFileURL(picture).href}){width=30}`, "",
    '<img src="assets/picture with spaces.png" alt="HTML image" width="20">', "",
  ].join("\n");
  await writeFile(pictureFile, pictureSource);
  await application.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); }, pictureFile);
  await menu(page, "打开文件");
  const pictureEditor = page.locator(".document-editor:not([hidden])");
  for (const alt of ["raw-space image", "picture with spaces.png", "absolute image", "HTML image"]) {
    const image = pictureEditor.getByRole("img", { name: alt, exact: true });
    await image.scrollIntoViewIfNeeded();
    await photoDecoded(image);
  }
  await expect(pictureEditor.getByRole("img", { name: "picture with spaces.png", exact: true })).toHaveAttribute("width", "40");
  await expect(pictureEditor.getByRole("img", { name: "absolute image", exact: true })).toHaveAttribute("width", "30");
  await mode(page, false); await mode(page, true);
  assert.equal(await readFile(pictureFile, "utf8"), pictureSource);
  passed.push("Raw-space, Obsidian-vault, file URL and HTML pictures decode without rewriting Markdown");
  await sidebarTab(page, "文件");
  await page.getByRole("button", { name: "travel-journal.md", exact: true }).click();
  await sidebarTab(page, "大纲");
  await page.getByRole("button", { name: "Your next stops", exact: true }).click();
  await expect.poll(() => page.locator(".document-editor:not([hidden]) .rich-scroller").evaluate(element => element.scrollTop)).toBeGreaterThan(0);
  await sidebarTab(page, "文件");
  passed.push("Outline navigates to the selected Markdown heading");
  const editedTravel = await readFile(welcome);
  const missingNote = path.join(dataDir, "Showcase/recipe-card.md"), missingPhoto = path.join(dataDir, "Showcase/images/harbour.jpg");
  const noteBytes = await readFile(missingNote), photoBytes = await readFile(missingPhoto);
  await rename(missingNote, missingNote + ".preserved");
  await rename(missingPhoto, missingPhoto + ".preserved");
  await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("app:command", { action: "showcase" }));
  await expect(
    page.getByRole("heading", { name: "Seven Days on the Lighthouse Coast" }),
  ).toBeVisible();
  await photoDecoded(page.locator(".document-editor:not([hidden]) img").first());
  await expect.poll(() => readFile(missingNote).catch(() => null)).toEqual(noteBytes);
  await expect.poll(() => readFile(missingPhoto).catch(() => null)).toEqual(photoBytes);
  assert.deepEqual(await readFile(welcome), editedTravel);
  passed.push("Help > Showcase Examples restores missing notes and photos without overwriting an edited travel journal");
  const target = path.join(dataDir, "验收文档.md");
  await application.evaluate(({ dialog }, file) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
  }, target);
  await page.getByRole("button", { name: "新建文档" }).click();
  await mode(page, false);
  const fresh = page.locator(".document-editor:not([hidden]) .cm-content");
  await fresh.fill("# 新文档\n\n这是一份真实保存的 Markdown。\n");
  await menu(page, "保存");
  await saved(application, target, (text) => text.includes("真实保存"));
  passed.push("New document Save uses native file persistence");
  await page.getByRole("button", { name: "更多操作" }).click();
  await page
    .getByRole("menuitemcheckbox", { name: "自动保存已有文件" })
    .click();
  await page.getByRole("button", { name: "更多操作" }).click();
  await fresh.click();
  await fresh.press("ControlOrMeta+End");
  await page.keyboard.insertText("未保存的修改\n");
  await writeFile(target, "# 来自其他编辑器\n");
  await expect(page.getByRole("alert")).toContainText("磁盘上已改变");
  assert.equal(await readFile(target, "utf-8"), "# 来自其他编辑器\n");
  passed.push(
    "External modifications produce conflict and are not overwritten",
  );
  await waitForFile(path.join(dataDir, "session.json"), (text) =>
    text.includes("未保存的修改"),
  );
  await application.close();
  page = await launch();
  await mode(page, false);
  await expect(
    page.locator(".document-editor:not([hidden]) .cm-content"),
  ).toContainText("未保存的修改");
  await expect(page.getByRole("alert")).toBeVisible();
  passed.push("Restart restores the dirty draft and conflict state");
  const screenshot = path.join(qa, "recovered.png");
  await page.screenshot({ path: screenshot });
  assert.deepEqual(errors, []);
  passed.push("No renderer runtime errors");
  await writeFile(
    path.join(qa, "desktop-results.json"),
    JSON.stringify({ passed, errors, dataDir }, null, 2),
  );
  console.log(JSON.stringify({ passed, errors, dataDir }, null, 2));
} catch (error) {
  const diagnostics = { error: String(error), passed, errors, ...(await readinessReport(application, currentPage)), dataDir };
  console.error(JSON.stringify(diagnostics, null, 2));
  await currentPage?.screenshot({ path: path.join(qa, "failure.png") }).catch(() => {});
  await writeFile(path.join(qa, "failure.json"), JSON.stringify(diagnostics, null, 2));
  throw error;
} finally {
  await application?.close();
}
