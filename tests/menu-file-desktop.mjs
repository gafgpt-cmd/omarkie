// Menu audit, part 3 of 3: block formatting, exports, sidebar views, insert dialogs, find, files, images, workflows, language and quit.
import { expect } from "playwright/test";
import assert from "node:assert/strict";
import { readFile, readdir, writeFile, mkdir, stat, chmod } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { createServer } from "node:http";
import groups from "../shared/commands.json" with { type: "json" };
import manifest from "../package.json" with { type: "json" };
import { bundledPlugins } from "../src/plugins/catalog.ts";
import { glassStateFile, readGlassSettings } from "../electron/glass-state.mjs";
import { application, audit, auditEdits, blockEdits, checks, cleanups, command, data, fixture, inventory, launch, menu, page, pass, preferenceState, preferences, quitted, rich, runMenuAudit, sourceText, t, typeDocument } from "./menu-audit.mjs";

let chosenPandoc = "";
// A quit that races the Glass close exits with the native watcher's unsubscribe pending: SIGABRT, not exit 0.
const exitStatus = () => {
  const child = application.process();
  return new Promise(resolve => child.once("exit", (code, signal) => resolve({ code, signal })));
};
await runMenuAudit(async () => {
  await auditEdits(blockEdits);
  for (const kind of ["html", "pdf", "docx", "rtf", "odt", "epub", "latex", "rst", "mediawiki", "textile", "opml", "revealjs"]) {
    for (const route of ["menu", "toolbar", "native"]) await audit(`Export ${kind}: ${route}`, async () => {
    await fixture("# Audit\n\nAudit text\n");
    const output = path.join(data, `export-${route}.` + kind);
    // A run that never saved preferences uses the app defaults.
    const savedPreferences = { pdfPaper: "a4", pdfMargin: 36, pdfHeader: "", pdfFooter: "", ...await preferenceState() };
    if (kind === "pdf") await application.evaluate(({ BrowserWindow }) => {
      const contents = BrowserWindow.getAllWindows()[0].webContents, print = contents.printToPDF.bind(contents);
      contents.printToPDF = options => { globalThis.auditPrintOptions = options; return print(options); };
    });
    await application.evaluate(({ dialog }, file) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: file }); }, output);
    await command(kind, route);
    await expect.poll(async () => { try { return (await readFile(output)).length; } catch { return 0; } }, { timeout: 60000 }).toBeGreaterThan(20);
    await expect(page.locator("body")).not.toHaveClass(/\bprinting\b/);
    const bytes = await readFile(output);
    if (kind === "pdf") {
      assert.equal(bytes.subarray(0, 4).toString(), "%PDF");
      const options = await application.evaluate(() => globalThis.auditPrintOptions);
      assert.equal(options.pageSize, savedPreferences.pdfPaper === "letter" ? "Letter" : "A4");
      assert.deepEqual(Object.values(options.margins), Array(4).fill(savedPreferences.pdfMargin / 72));
      assert.ok(options.headerTemplate.includes(savedPreferences.pdfHeader));
      assert.ok(options.footerTemplate.includes(savedPreferences.pdfFooter));
      pass("PDF paper, margins, header and footer", "PDF engine consumes selected preferences while producing actual PDF");
    }
    else if (["docx", "odt", "epub"].includes(kind)) assert.equal(bytes.subarray(0, 2).toString(), "PK");
    else assert.match(bytes.toString(), /Audit/);
    pass(`Export ${kind}: ${route}`, "Actual nonempty output with expected content or file signature");
    });
  }
  for (const route of ["menu", "toolbar", "native"]) await audit(`Export image: ${route}`, async () => {
    await fixture("# Audit\n\nAudit text\n");
    const output = path.join(data, `export-${route}.png`);
    await application.evaluate(({ dialog }, file) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: file }); }, output);
    await command("image-export", route);
    const dialog = page.getByRole("dialog", { name: t("Export image"), exact: true });
    await dialog.getByRole("button", { name: t("导出"), exact: true }).click();
    await expect.poll(async () => { try { return (await readFile(output)).length; } catch { return 0; } }, { timeout: 60000 }).toBeGreaterThan(20);
    await expect(page.locator("body")).not.toHaveClass(/\bprinting\b/);
    assert.deepEqual([...(await readFile(output)).subarray(0, 4)], [137, 80, 78, 71]);
    pass(`Export image: ${route}`, "Dialog export writes an actual PNG");
  });
  for (const action of ["outline", "files", "file-tree"]) {
    for (const route of ["menu", "toolbar", "native", "shortcut"]) {
      const checked = () => application.evaluate(({ Menu }, action) => Menu.getApplicationMenu().getMenuItemById(action).checked, action);
      // These commands toggle: start with the view away, and see the second press take it away again.
      if (await checked()) { await command(action, route); await expect.poll(checked).toBe(false); }
      await rich().focus(); await command(action, route);
      await expect.poll(checked).toBe(true);
      await expect(page.locator(".app-shell")).not.toHaveClass(/sidebar-hidden/);
      if (action === "file-tree") await expect(page.getByRole("tree")).toBeVisible();
      if (action === "outline") await expect(page.locator(".outline")).toBeVisible();
      pass(`${action}: ${route}`, "Sidebar opens chosen view and native checkmark agrees");
      await command(action, route); await expect.poll(checked).toBe(false);
    }
  }
  if (await page.locator(".app-shell.sidebar-hidden").count()) await command("files");
  for (const route of ["menu", "toolbar", "native", "shortcut"]) {
    for (const on of [true, false]) {
      await rich().focus(); await command("page-only", route);
      await expect(page.locator(".app-shell.page-only")).toHaveCount(on ? 1 : 0);
      await expect(page.locator(".sidebar")).toBeVisible({ visible: !on });
      await expect.poll(() => application.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById("page-only").checked)).toBe(on);
    }
    pass(`page-only: ${route}`, "Side bars hide and come back, and the native checkmark agrees");
  }
  for (const action of ["table", "link", "reference-link", "footnote"]) {
    const definition = groups.flatMap(group => group.items).find(item => item.action === action);
    for (const route of ["menu", "toolbar", "native", ...((definition.pcKey ?? definition.key) ? ["shortcut"] : [])]) {
      await fixture("Audit text\n"); await rich().click({ force: true }); await command(action, route);
      const dialog = page.getByRole("dialog"); await expect(dialog).toBeVisible();
      if (action === "link" || action === "reference-link") {
        await dialog.getByLabel(t("显示文字"), { exact: true }).fill("Audit link");
        await dialog.getByLabel(t("链接地址"), { exact: true }).fill("https://example.invalid/audit");
      } else if (action === "footnote") await dialog.getByLabel(t("脚注内容"), { exact: true }).fill("Audit note");
      await dialog.getByRole("button", { name: t("插入"), exact: true }).click({ force: true });
      const text = await sourceText();
      assert.match(text, action === "table" ? /\|/ : action === "footnote" ? /Audit note/ : /example\.invalid/);
      pass(`${action}: ${route}`, "Dialog inserts requested Markdown");
    }
  }
  await fixture("Audit text Audit text\n");
  await command("find", "shortcut");
  await page.getByLabel(t("查找内容"), { exact: true }).fill("Audit");
  await page.getByLabel(t("替换内容"), { exact: true }).fill("Changed");
  for (const action of ["find-next", "find-previous"]) for (const route of ["menu", "toolbar", "native", "shortcut"]) {
    await rich().focus(); await command(action, route);
    await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toBe("Audit");
    pass(`${action}: ${route}`, "Selects the actual matching text");
  }
  await page.getByRole("button", { name: t("全部替换"), exact: true }).click({ force: true });
  await expect(rich()).toContainText("Changed text Changed text");
  await page.getByRole("button", { name: t("关闭查找"), exact: true }).click({ force: true });
  pass("Find and replace all", "All matching document text is replaced");
  const autosaveFile = await fixture("Audit text\n");
  await page.locator(".menu-bar").getByRole("button", { name: t("文件"), exact: true }).click({ force: true });
  const autosave = page.getByRole("menuitemcheckbox", { name: t("自动保存已有文件"), exact: true });
  await expect(autosave).toHaveAttribute("aria-checked", "true");
  await autosave.click({ force: true }); await page.locator(".menu-bar").getByRole("button", { name: t("文件"), exact: true }).click({ force: true }); await expect(autosave).toHaveAttribute("aria-checked", "false");
  await page.keyboard.press("Escape");
  await rich().getByText("Audit text", { exact: true }).click({ force: true }); await page.keyboard.press("End"); await typeDocument("Audit text", " paused");
  await page.waitForTimeout(1600);
  assert.equal(await readFile(autosaveFile, "utf8"), "Audit text\n");
  await page.reload(); await expect.poll(() => rich().textContent()).toBe("Audit text paused");
  await page.locator(".menu-bar").getByRole("button", { name: t("文件"), exact: true }).click({ force: true });
  await expect(autosave).toHaveAttribute("aria-checked", "false"); await page.keyboard.press("Escape");
  assert.equal(await readFile(autosaveFile, "utf8"), "Audit text\n");
  await command("save"); await expect.poll(() => readFile(autosaveFile, "utf8")).toBe("Audit text paused\n");
  await rich().getByText("Audit text paused", { exact: true }).click({ force: true }); await page.keyboard.press("End"); await typeDocument("Audit text paused", " resumed");
  await page.locator(".menu-bar").getByRole("button", { name: t("文件"), exact: true }).click({ force: true });
  await autosave.click({ force: true }); await page.locator(".menu-bar").getByRole("button", { name: t("文件"), exact: true }).click({ force: true }); await expect(autosave).toHaveAttribute("aria-checked", "true"); await page.keyboard.press("Escape");
  await expect.poll(() => readFile(autosaveFile, "utf8")).toBe("Audit text paused resumed\n");
  pass("File > Autosave Existing Files", "Off pauses disk saves and survives reload; manual Save works; On resumes saving");
  for (const expected of ["false", "true"]) {
    await command("autosave");
    await page.keyboard.press("Escape");
    await page.locator(".menu-bar").getByRole("button", { name: t("文件"), exact: true }).click({ force: true });
    await expect(autosave).toHaveAttribute("aria-checked", expected); await page.keyboard.press("Escape");
  }
  pass("autosave: menu", "Menu command toggles Autosave off and back on");
  await rich().getByText("Audit text paused resumed", { exact: true }).click({ force: true });
  await command("tts-paragraph");
  await expect(page.getByText(t("未配置朗读：请设置 OMARKIE_TTS。")).first()).toBeVisible();
  await command("tts-cursor");
  await expect(page.getByText(t("未配置朗读：请设置 OMARKIE_TTS。")).first()).toBeVisible();
  await command("tts-stop");
  pass("tts: menu", "Read aloud without a configured voice says so; Stop is safe");
  await page.locator(".menu-bar").getByRole("button", { name: "Omarkie", exact: true }).click({ force: true });
  await page.locator(".menu-bar-panel").getByRole("menuitem", { name: /^About Omarkie/ }).click({ force: true });
  await expect(page.getByRole("dialog")).toContainText(manifest.version);
  await page.getByRole("button", { name: t("关闭关于"), exact: true }).click({ force: true });
  pass("Omarkie > About Omarkie", "The app menu opens the actual version dialog");
  await page.locator(".menu-bar").getByRole("button", { name: t("文件"), exact: true }).click({ force: true });
  await autosave.click({ force: true }); await page.locator(".menu-bar").getByRole("button", { name: t("文件"), exact: true }).click({ force: true }); await expect(autosave).toHaveAttribute("aria-checked", "false"); await page.keyboard.press("Escape");
  for (const route of ["menu", "toolbar", "native", "shortcut"]) {
    const original = await fixture("Audit text\n");
    await rich().getByText("Audit text", { exact: true }).click({ force: true }); await page.keyboard.press("End"); await typeDocument("Audit text", " saved");
    assert.equal(await readFile(original, "utf8"), "Audit text\n");
    await command("save", route);
    await expect.poll(() => readFile(original, "utf8")).toBe("Audit text saved\n");
    const copy = path.join(data, `save-as-${route}.md`);
    await application.evaluate(({ dialog }, file) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: file }); }, copy);
    await assert.rejects(stat(copy), { code: "ENOENT" });
    await command("saveAs", route);
    await expect.poll(() => readFile(copy, "utf8").catch(() => "")).toBe("Audit text saved\n");
    const documentCount = await page.locator(".document-editor").count();
    await rich().focus(); await command("new", route);
    await expect(rich()).not.toContainText("saved");
    await expect(page.locator(".document-editor")).toHaveCount(documentCount + 1);
    const header = await rich().locator(".md-frontmatter code").textContent();
    assert.match(header, /^---\n[\s\S]+\n---$/);
    await rich().locator('[data-kind="empty"]').last().click({ force: true });
    // The property chips above the YAML are part of the document text but never of the file.
    await typeDocument(await rich().locator(".md-frontmatter-block").textContent(), "New saved");
    const untitled = path.join(data, `save-new-${route}.md`);
    await application.evaluate(({ dialog }, file) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: file }); }, untitled);
    await assert.rejects(stat(untitled), { code: "ENOENT" });
    await command("save", route);
    const expectedHeader = header.replace(/^title: .*$/m, `title: ${JSON.stringify(`save-new-${route}`)}`);
    await expect.poll(() => readFile(untitled, "utf8").catch(() => "")).toBe(`${expectedHeader}\n\nNew saved`);
    pass(`Save, Save As and New: ${route}`, "Edits and copy reach disk; New preserves generated frontmatter");
    await application.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); }, copy);
    await command("open", route);
    // The New note above also contains "saved": only the copy's title proves this open landed.
    await expect(page.locator(".document-title")).toContainText(path.basename(copy));
    await expect(rich()).toContainText("Audit text saved");
    pass(`Open: ${route}`, "Selected file is displayed");
  }
  await page.locator(".menu-bar").getByRole("button", { name: t("文件"), exact: true }).click({ force: true });
  await autosave.click({ force: true }); await page.locator(".menu-bar").getByRole("button", { name: t("文件"), exact: true }).click({ force: true }); await expect(autosave).toHaveAttribute("aria-checked", "true"); await page.keyboard.press("Escape");
  for (const route of ["menu", "toolbar", "native", "shortcut"]) {
    await fixture("Audit text\n"); await rich().click({ force: true }); await page.keyboard.press("End"); await page.keyboard.type(" changed");
    await command("undo", route); await expect(rich()).not.toContainText("changed");
    await command("redo", route); await expect(rich()).toContainText("changed");
    pass(`Undo and Redo: ${route}`, "Undo removes the edit and Redo restores it");
  }
  for (const route of ["menu", "native", "shortcut"]) {
    await fixture("Audit text\n"); await rich().getByText("Audit text", { exact: true }).click({ force: true }); await page.keyboard.press("Home"); await page.keyboard.press("Shift+End");
    await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toBe("Audit text");
    await application.evaluate(({ clipboard }) => clipboard.writeText("Copy has not run"));
    await command("copy", route);
    await expect.poll(() => application.evaluate(({ clipboard }) => clipboard.readText())).toBe("Audit text");
    await command("cut", route); await expect(rich()).not.toContainText("Audit text");
    await command("paste", route); await expect(rich()).toContainText("Audit text");
    await command("select-all", route); await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toContain("Audit text");
    pass(`Copy, Cut, Paste and Select All: ${route}`, "Clipboard and document content change");
  }
  for (const route of ["menu", "native", "shortcut"]) {
    await fixture("Audit text\n"); await rich().getByText("Audit text", { exact: true }).click({ force: true });
    await command("select-all", route);
    await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toContain("Audit text");
    pass(`Select All: ${route}`, "Actual document text is selected");
  }
  for (const route of ["menu", "toolbar", "native", "shortcut"]) {
    await fixture("Audit text\n"); await rich().getByText("Audit text", { exact: true }).click({ force: true }); await page.keyboard.press("Home"); await page.keyboard.press("Shift+End");
    await command("copy-markdown", route);
    await expect.poll(() => application.evaluate(({ clipboard }) => clipboard.readText())).toBe("Audit text");
    await application.evaluate(({ clipboard }) => clipboard.writeText("Plain replacement"));
    await command("paste-plain", route); await expect(rich()).toContainText("Plain replacement");
    pass(`Copy Markdown and Paste Plain: ${route}`, "Clipboard source and plain insertion work");
  }
  for (const route of ["menu", "toolbar", "native", "shortcut"]) {
    await fixture(Array.from({ length: 50 }, (_, index) => `Paragraph ${index}\n\n`).join("") + "Audit target\n");
    await rich().getByText("Audit target", { exact: true }).click({ force: true });
    await page.keyboard.press("Home"); await page.keyboard.press("Shift+End");
    const scroller = page.locator(".document-editor:not([hidden]) .rich-scroller");
    await scroller.evaluate(element => { element.scrollTop = 0; });
    await command("jump-selection", route);
    await expect.poll(() => scroller.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
    await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toBe("Audit target");
    pass(`Jump to Selection: ${route}`, "Selected text scrolls back into view");
  }
  for (const [action, expected] of [["select-word", "Audit"], ["select-line", "Audit text"], ["select-scope", "Audit text"]]) {
    for (const route of ["menu", "toolbar", "native", "shortcut"]) {
      await fixture("Audit text\n"); await rich().getByText("Audit text", { exact: true }).click({ force: true }); await page.keyboard.press("Home"); await page.keyboard.press("ArrowRight");
      await command(action, route);
      await expect.poll(() => page.evaluate(() => getSelection()?.toString().trim())).toBe(expected);
      pass(`${action}: ${route}`, "Selection matches intended range", expected);
    }
  }
  for (const route of ["menu", "toolbar", "native", "shortcut"]) {
    await fixture("Audit text\n"); await rich().getByText("Audit text", { exact: true }).click({ force: true }); await page.keyboard.press("Home"); await page.keyboard.press("ArrowRight");
    await command("delete-word", route); assert.ok(!(await sourceText()).includes("Audit"));
    pass(`Delete Word: ${route}`, "Word removed from actual source");
  }
  for (const route of ["menu", "toolbar", "native", "shortcut"]) {
    await rich().focus(); await command("source", route);
    await expect(page.locator(".document-editor:not([hidden]) .source-surface")).toBeVisible();
    await expect.poll(() => application.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById("source").checked)).toBe(true);
    await command("source", route); await expect(rich()).toBeVisible();
    pass(`Source: ${route}`, "Source surface and native checked state follow toggle");
  }
  const imported = path.join(data, "import-source.docx");
  await fixture("# Audit\n\nAudit text\n");
  await application.evaluate(({ dialog }, file) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: file }); }, imported);
  await command("docx");
  await expect.poll(() => readFile(imported).then(bytes => bytes.length, () => 0), { timeout: 60000 }).toBeGreaterThan(20);
  await expect(page.locator("body")).not.toHaveClass(/\bprinting\b/);
  await application.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); }, imported);
  await command("import"); await expect(rich()).toContainText("Audit text");
  pass("Import DOCX", "Exported Word document imports as editable content");
  const workspace = path.join(data, "workspace");
  await mkdir(path.join(workspace, "destination"), { recursive: true });
  await writeFile(path.join(workspace, "context.md"), "# Context\n\nContext text\n", "utf8");
  await writeFile(path.join(workspace, "2.md"), "# Two\n", "utf8");
  await new Promise(resolve => setTimeout(resolve, 20));
  await writeFile(path.join(workspace, "10.md"), "# Ten\n", "utf8");
  await application.evaluate(({ dialog }, directory) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [directory] }); }, workspace);
  // The Files command hides a list that is already showing.
  async function showFiles() {
    if (!await page.locator(".sidebar .file-row").first().isVisible() || await page.getByRole("tree").isVisible()) await command("files");
  }
  async function showElsewhere() {
    await showFiles();
    const toggle = page.locator('[data-file-group="elsewhere"] .sidebar-elsewhere-toggle[aria-expanded="false"]');
    if (await toggle.count()) await toggle.click();
  }
  await command("folder"); await showFiles();
  await expect(page.getByRole("button", { name: "context.md", exact: true })).toBeVisible();
  pass("Open Folder", "Chosen directory populates file list");
  await page.getByRole("button", { name: "context.md", exact: true }).click();
  await expect(rich()).toContainText("Context text");
  for (const route of ["menu", "native"]) {
    const glassChecked = () => application.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById("glass").checked);
    const before = await glassChecked();
    await command("glass", route);
    await expect.poll(glassChecked).toBe(!before);
    pass(`Glass overlay: ${route}`, "Display checkbox and native menu agree on the per-vault toggle");
  }
  // A switch on a vault with no Glass store yet lives in app data, not in the vault.
  const appData = await application.evaluate(({ app }) => app.getPath("userData"));
  await expect.poll(async () => ({
    visible: (await readGlassSettings(workspace, { appData })).visible,
    appData: (await glassStateFile(workspace, { appData })).startsWith(path.join(appData, "glass-vaults") + path.sep),
  })).toEqual({ visible: false, appData: true });
  for (const [action, name] of [["new-file", "menu-created.md"], ["new-folder", "menu-created-folder"], ["new-base", "menu-created.base"]]) {
    await command(action);
    await page.getByRole("dialog").getByLabel(t("文件名称"), { exact: true }).fill(name);
    await page.getByRole("dialog").getByRole("button", { name: t("确定"), exact: true }).click({ force: true });
    // A new Base opens on its columns.
    if (action === "new-base") { await expect(page.getByRole("dialog", { name: "menu-created", exact: true }).getByLabel(t("Add a column"), { exact: true })).toBeFocused(); await page.keyboard.press("Escape"); }
    await expect(page.getByRole("dialog")).toHaveCount(0);
    if (action === "new-folder") assert.ok((await stat(path.join(workspace, name))).isDirectory());
    else await expect(page.getByRole("button", { name, exact: true })).toBeVisible();
    pass(action, "File menu creates actual workspace entry");
  }
  async function context(name = "context.md") {
    // A file operation refreshes and reorders the tree before its release; a right-click by position must wait it out.
    await expect(page.locator("main.writing-area")).not.toHaveAttribute("inert", /.*/);
    await page.getByRole("button", { name, exact: true }).click({ button: "right", force: true });
    return page.getByRole("menu", { name: t("文件操作"), exact: true });
  }
  async function operation(label, name) {
    await (await context()).getByRole("menuitem", { name: t(label), exact: true }).click({ force: true });
    const dialog = page.getByRole("dialog");
    if (name) await dialog.getByLabel(t("文件名称"), { exact: true }).fill(name);
    await dialog.getByRole("button", { name: t("确定"), exact: true }).click({ force: true });
    await expect(dialog).toHaveCount(0);
  }
  for (const [label, name, contents] of [["新建文件…", "created.md", ""], ["创建副本…", "duplicate.md", "Context text"]]) {
    await operation(label, name);
    await expect.poll(() => readFile(path.join(workspace, name), "utf8").catch(() => null)).toContain(contents);
    pass(`Context: ${t(label)}`, "Requested file exists with correct content");
  }
  await operation("新建文件夹…", "created-folder");
  assert.ok((await stat(path.join(workspace, "created-folder"))).isDirectory());
  pass("Context: New Folder", "New directory appears in inventory");
  await (await context()).getByRole("menuitem", { name: t("复制路径"), exact: true }).click({ force: true });
  assert.equal(await application.evaluate(({ clipboard }) => clipboard.readText()), path.join(workspace, "context.md"));
  pass("Context: Copy Path", "Clipboard contains actual absolute file path");
  await application.evaluate(({ shell }) => { shell.showItemInFolder = file => { globalThis.revealedAuditFile = file; }; });
  await (await context()).getByRole("menuitem", { name: t("在文件夹中显示"), exact: true }).click({ force: true });
  await expect.poll(() => application.evaluate(() => globalThis.revealedAuditFile)).toBe(path.join(workspace, "context.md"));
  pass("Context: Show in Folder", "Native shell receives actual file path", "Shell boundary verified; file manager UI unavailable in hidden run");
  await command("file-tree");
  // The sort controls sit in a "Sort" group beside the File actions menu: a role=menu may only own menu items.
  const sortGroup = async () => { await context(); return page.getByRole("group", { name: t("排序"), exact: true }); };
  for (const value of ["natural", "name", "modified", "created"]) {
    const popup = await sortGroup(); await popup.getByLabel(t("文件排序"), { exact: true }).selectOption(value);
    await expect(popup.getByLabel(t("文件排序"), { exact: true })).toHaveValue(value);
    const ordered = await page.getByRole("tree").locator("button.tree-entry").allTextContents();
    assert.equal(ordered.indexOf("2.md") < ordered.indexOf("10.md"), value !== "name");
    await page.keyboard.press("Escape");
    pass(`Context: Sort ${value}`, "Actual file order follows selected sorting rule");
  }
  await (await sortGroup()).getByLabel(t("文件排序"), { exact: true }).selectOption("natural"); await page.keyboard.press("Escape");
  for (const label of ["降序", "文件夹优先"]) {
    const popup = await sortGroup(), field = popup.getByLabel(t(label), { exact: true });
    const before = await field.isChecked(); await field.setChecked(!before, { force: true });
    await expect(field).toHaveAttribute("type", "checkbox");
    assert.equal(await field.isChecked(), !before); await page.keyboard.press("Escape");
    if (label === "降序") {
      const ordered = await page.getByRole("tree").locator("button.tree-entry").allTextContents();
      assert.ok(ordered.indexOf("10.md") < ordered.indexOf("2.md"));
      await (await sortGroup()).getByLabel(t(label), { exact: true }).uncheck({ force: true }); await page.keyboard.press("Escape");
    } else await expect(page.getByRole("tree").locator(":scope > [role=treeitem]").first()).not.toHaveAttribute("aria-expanded");
    pass(`Context: ${t(label)}`, "Actual file or folder order changes");
  }
  await operation("重命名…", "renamed.md");
  await expect.poll(() => readFile(path.join(workspace, "renamed.md"), "utf8").catch(() => "")).toContain("Context text");
  await command("undo-file");
  await expect.poll(() => readFile(path.join(workspace, "context.md"), "utf8").catch(() => "")).toContain("Context text");
  pass("Context Rename and File Undo", "Rename and undo change actual disk paths");
  await (await context()).getByRole("menuitem", { name: t("移动到…"), exact: true }).click({ force: true });
  await page.getByRole("dialog").getByLabel(t("目标文件夹"), { exact: true }).selectOption(path.join(workspace, "destination"));
  await page.getByRole("dialog").getByRole("button", { name: t("确定"), exact: true }).click({ force: true });
  await expect.poll(() => readFile(path.join(workspace, "destination", "context.md"), "utf8").catch(() => "")).toContain("Context text");
  await command("undo-file");
  await expect(page.getByRole("tree").locator(`[data-path=${JSON.stringify(path.join(workspace, "context.md"))}]`)).toHaveCount(1);
  pass("Context Move", "File reaches chosen directory and undo restores it");
  await operation("重命名…", "renamed.md");
  await (await context("renamed.md")).getByRole("menuitem", { name: t("撤销上次文件操作"), exact: true }).click({ force: true });
  await expect.poll(() => readFile(path.join(workspace, "context.md"), "utf8").catch(() => "")).toContain("Context text");
  const row = name => page.getByRole("tree").locator(`[data-path=${JSON.stringify(path.join(workspace, name))}]`);
  pass("Context Undo", "Context menu restores renamed file");
  await application.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 1 }); });
  const trashed = path.join(workspace, "duplicate.md"), trashedRow = row("duplicate.md");
  await expect(trashedRow).toHaveCount(1);
  await (await context("duplicate.md")).getByRole("menuitem", { name: t("移到废纸篓"), exact: true }).click({ force: true });
  // Done = the commit phase refreshed the tree without the file; a refused or failed Trash says why in the toast.
  await expect(trashedRow).toHaveCount(0).catch(async error => { throw new Error(`${error.message}\nTrash toast: ${(await page.locator(".toast").allTextContents()).join(" | ") || "none"}; workspace: ${(await readdir(workspace)).join(", ")}`); });
  assert.equal(await readFile(trashed, "utf8").then(() => true, () => false), false, "Trash finished but duplicate.md is still on disk");
  pass("Context Trash", "Trash removes actual file");
  await command("global-search", "shortcut");
  await page.getByRole("dialog").getByLabel(t("搜索文件夹内容"), { exact: true }).fill("Context text");
  await expect(page.locator(".global-search-results")).toContainText("context.md");
  await page.keyboard.press("Escape");
  pass("Folder Search", "Results contain actual matching file");
  for (const route of ["menu", "toolbar", "native", "shortcut"]) {
    await fixture("Audit text\n");
    await showElsewhere();
    const name = await page.locator(".document-title").textContent();
    const count = await page.locator(".document-editor").count();
    const close = page.getByRole("button", { name: t("关闭 {{name}}", { name: name.trim() }), exact: true });
    await close.click({ force: true });
    await expect(close).toHaveCount(0);
    await expect(page.locator(".document-title")).not.toContainText(name.trim());
    await command("reopen", route); await expect(page.locator(".document-title")).toContainText(name.trim());
    await expect(page.locator(".document-editor")).toHaveCount(count);
    pass(`Reopen: ${route}`, "Closed document returns with its content");
  }
  for (const route of ["menu", "native", "shortcut"]) {
    const file = await fixture(`Close tab ${route}\n`), name = path.basename(file);
    await showElsewhere();
    const open = await page.locator(".sidebar .file-row:has(.file-close)").count();
    await command("close", route);
    await expect(page.locator(".document-title")).not.toContainText(name);
    // One press closes one note: the accelerator and the page key handler never both run.
    await expect(page.locator(".sidebar .file-row:has(.file-close)")).toHaveCount(open - 1);
    await expect(page.getByRole("button", { name: t("关闭 {{name}}", { name }), exact: true })).toHaveCount(0);
    assert.equal((await application.windows()).length, 1);
    pass(`Close Tab: ${route}`, "Ctrl+W closes the note, never the window");
  }
  for (const route of ["menu", "toolbar", "native"]) {
    const file = await fixture(`Recent document ${route}\n`);
    await showElsewhere();
    const name = path.basename(file);
    const close = page.getByRole("button", { name: t("关闭 {{name}}", { name }), exact: true });
    await close.click({ force: true });
    await expect(close).toHaveCount(0);
    await expect(page.locator(".document-title")).not.toContainText(name);
    await command("recent", route);
    await page.getByRole("dialog").locator(".recent-open").filter({ hasText: file }).click({ force: true });
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.locator(".document-title")).toContainText(name);
    await expect(rich()).toContainText(`Recent document ${route}`);
    pass(`Open Recent: ${route}`, "Recent entry reopens the actual closed document");
  }
  await fixture("Audit text\n");
  await command("statistics");
  const statistics = page.getByRole("dialog");
  await expect(statistics.locator("dd").nth(1)).toHaveText("2");
  for (const value of ["words", "characters"]) {
    await statistics.getByLabel(t("底部显示"), { exact: true }).selectOption(value);
    await expect(page.locator("#footer-word-count-label")).toContainText(value === "words" ? "2" : "9");
  }
  await page.keyboard.press("Escape");
  pass("Word and character counts", "Statistics and footer show actual document counts");
  for (const route of ["menu", "toolbar", "native"]) {
    const before = await page.locator("html").getAttribute("data-theme");
    await command("theme", route);
    await expect(page.locator("html")).not.toHaveAttribute("data-theme", before);
    pass(`Light/dark toggle: ${route}`, "Theme changes");
  }
  await menu("Omarkie", t("关于 Omarkie"));
  await expect(page.getByRole("dialog")).toContainText(manifest.version);
  await page.getByRole("button", { name: t("关闭关于"), exact: true }).click({ force: true });
  pass("About Omarkie", "About dialog displays application version");
  await application.evaluate(({ Menu, BrowserWindow }, label) => {
    const item = Menu.getApplicationMenu().items[0].submenu.items.find(item => item.label === label);
    item.click(item, BrowserWindow.getAllWindows()[0]);
  }, t("关于 Omarkie"));
  await expect(page.getByRole("dialog")).toContainText(manifest.version);
  await page.getByRole("button", { name: t("关闭关于"), exact: true }).click({ force: true });
  pass("Native About Omarkie", "Native application menu opens actual About dialog");
  await command("preferences");
  const pandoc = await page.evaluate(async () => (await window.desktop.conversionSettings()).value.pandoc);
  if (pandoc) {
    // A wrapper, not a symlink: version managers (mise shims) dispatch by argv[0] name and reject a renamed link.
    chosenPandoc = path.join(data, "selected-pandoc");
    await writeFile(chosenPandoc, `#!/bin/sh\nexec '${pandoc.replaceAll("'", "'\\''")}' "$@"\n`);
    await chmod(chosenPandoc, 0o755);
    await application.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); }, chosenPandoc);
    await preferences().getByRole("button", { name: t("选择 Pandoc…"), exact: true }).click({ force: true });
    await expect(preferences()).toContainText(chosenPandoc);
    pass("Choose Pandoc", "Chosen executable is detected and displayed");
  }
  await preferences().getByRole("button", { name: t("管理插件…"), exact: true }).click({ force: true });
  await expect(page.getByRole("dialog", { name: t("插件管理"), exact: true })).toBeVisible();
  const pluginCards = page.locator(".plugin-card");
  assert.deepEqual(await pluginCards.evaluateAll(cards => cards.map(card => card.dataset.pluginId)), bundledPlugins.map(plugin => plugin.id));
  for (const card of await page.locator(".plugin-card").all()) {
    const name = await card.locator("h3").textContent();
    const toggle = card.getByRole("checkbox"); await toggle.check();
    const commands = card.getByRole("button", { name: t("插件命令…"), exact: true });
    if (name === t("Layers and study")) await expect(commands).toHaveCount(0);
    else await expect(commands).toBeEnabled();
    await expect(card.locator(".plugin-toggle")).toContainText(t("已启用"));
    await expect(card.getByRole("alert")).toHaveCount(0);
    if (name === t("只读模式")) await expect(rich()).toHaveAttribute("contenteditable", "false");
    await toggle.uncheck();
    await expect(card.locator(".plugin-toggle")).toContainText(t("未启用"));
    pass(`Plugin: ${name}`, "Bundled plugin starts and unloads without error");
  }
  await page.getByRole("dialog").getByRole("button", { name: t("安装本地插件…"), exact: true }).click({ force: true });
  const install = page.getByRole("button", { name: t("选择插件并安装…"), exact: true });
  await expect(install).toBeDisabled();
  await page.getByRole("checkbox", { name: t("我信任将要安装的插件源码"), exact: true }).check({ force: true });
  const plugin = path.join(data, "audit-plugin.js");
  await writeFile(plugin, 'class AuditPlugin extends BasePlugin { process() { this.utils.insertStyle("audit-menu", ".rich-document { --audit-plugin: active; }"); } } module.exports = { plugin: AuditPlugin };', "utf8");
  await application.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async (_window, options) => { globalThis.auditPluginDialogOptions = options; return { canceled: false, filePaths: [file] }; }; }, plugin);
  await install.click({ force: true });
  assert.deepEqual(await application.evaluate(() => globalThis.auditPluginDialogOptions.properties), ["openFile"]);
  await expect(pluginCards).toHaveCount(bundledPlugins.length + 1);
  const installed = page.locator(".plugin-card").last();
  await installed.getByRole("checkbox").check();
  await expect.poll(() => rich().evaluate(element => getComputedStyle(element).getPropertyValue("--audit-plugin").trim())).toBe("active");
  await installed.getByRole("checkbox").uncheck();
  await installed.getByRole("button", { name: t("移除插件"), exact: true }).click({ force: true });
  await expect(pluginCards).toHaveCount(bundledPlugins.length);
  await page.keyboard.press("Tab"); await expect(page.getByRole("dialog").locator(":focus")).toHaveCount(1);
  await page.keyboard.press("Escape"); await expect(page.getByRole("dialog")).toHaveCount(0);
  pass("Install and remove local plugin", "Trust gate, installed stylesheet and removal work");
  const image = path.join(data, "audit image.png");
  const imageBytes = await sharp({ create: { width: 16, height: 16, channels: 4, background: "#96abc1" } }).png().toBuffer();
  await writeFile(image, imageBytes);
  for (const route of ["menu", "toolbar", "native", "shortcut"]) {
    await fixture("Audit text\n"); await rich().focus();
    await application.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); }, image);
    await command("image", route);
    await expect(rich().locator("img")).toHaveCount(1);
    await rich().locator("img").evaluate(image => { image.loading = "eager"; });
    await expect.poll(() => rich().locator("img").evaluate(image => image.complete && image.naturalWidth)).toBe(16);
    // A run that never saved preferences uses the app defaults.
    const settings = { imageFolder: ".assets", imagePrefix: false, imageEscape: true, ...await preferenceState() };
    const folder = settings.imageEscape ? settings.imageFolder.split("/").map(encodeURIComponent).join("/") : settings.imageFolder;
    { const text = await sourceText(); assert.ok(text.includes(`](${settings.imagePrefix ? "./" : ""}${folder}/`), text); }
    pass(`Insert Image: ${route}`, "Selected file is copied and decoded in editor");
  }
  for (const action of ["copy-all-images", "move-all-images"]) {
    const output = path.join(data, action + ".png");
    await application.evaluate(({ dialog }, file) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: file }); }, output);
    await command(action);
    await expect.poll(() => readFile(output).then(bytes => bytes.equals(imageBytes), () => false)).toBe(true);
    await expect(rich().locator("img")).toHaveCount(1);
    await expect.poll(() => sourceText()).toContain(path.basename(output));
    if (action === "move-all-images") await expect.poll(() => readFile(path.join(data, "copy-all-images.png")).then(() => true, () => false)).toBe(false);
    pass(action, "Image bytes reach destination and document retains image");
  }
  let uploads = 0;
  const uploader = createServer(async (request, response) => {
    const chunks = []; for await (const chunk of request) chunks.push(chunk);
    const value = JSON.parse(Buffer.concat(chunks).toString());
    assert.ok((await readFile(value.list[0])).equals(imageBytes));
    uploads++;
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ success: true, result: ["https://example.invalid/audit-image.png"] }));
  });
  cleanups.push(() => uploader.close());
  await new Promise(resolve => uploader.listen(0, "127.0.0.1", resolve));
  await command("preferences");
  await preferences().getByLabel(t("PicGo Server 地址"), { exact: true }).fill(`http://127.0.0.1:${uploader.address().port}/upload`);
  await preferences().getByRole("button", { name: t("完成"), exact: true }).click({ force: true });
  const uploadedFile = path.join(data, await page.locator(".document-title").getAttribute("title"));
  await command("upload-all-images");
  await expect.poll(() => uploads).toBe(1);
  await expect.poll(() => readFile(uploadedFile, "utf8")).toContain("https://example.invalid/audit-image.png");
  assert.ok((await sourceText()).includes("https://example.invalid/audit-image.png"));
  pass("Upload All Images and PicGo address", "Loopback fixture receives actual image bytes and Markdown uses returned URL");
  await command("preferences");
  await preferences().getByLabel(t("插入后通过 PicGo 自动上传"), { exact: true }).check({ force: true });
  await preferences().getByRole("button", { name: t("完成"), exact: true }).click({ force: true });
  const automaticFile = await fixture("Audit text\n");
  await application.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); }, image);
  await command("image");
  await expect.poll(() => uploads).toBe(2);
  await expect.poll(() => readFile(automaticFile, "utf8")).toContain("https://example.invalid/audit-image.png");
  assert.ok((await sourceText()).includes("https://example.invalid/audit-image.png"));
  await command("preferences");
  await preferences().getByLabel(t("插入后通过 PicGo 自动上传"), { exact: true }).uncheck({ force: true });
  await expect(preferences().getByLabel(t("显示远程图片"), { exact: true })).not.toBeChecked();
  await preferences().getByRole("button", { name: t("完成"), exact: true }).click({ force: true });
  pass("Automatic image upload", "Enabled insertion uploads to loopback fixture; network preferences restored off");
  const workflowFile = await fixture('# Menu workflows\n\n[[Linked]] #audit\n');
  await writeFile(path.join(data, 'Linked.md'), `# Linked\n\n[Menu](${path.basename(workflowFile)})\n`, 'utf8');
  await application.evaluate(({ dialog }, directory) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [directory] }); }, data);
  await command('folder');
  const workflowSource = await sourceText();
  for (const route of ['menu', 'native', 'toolbar']) for (const action of ['document-tools', 'properties', 'backlinks', 'graph']) {
    await command(action, route);
    const dialog = page.getByRole('dialog', { name: t('文档工具'), exact: true }); await expect(dialog).toBeVisible();
    if (action === 'document-tools') await expect(dialog.getByRole('button', { name: 'OKF', exact: true })).toHaveAttribute('aria-pressed', 'true');
    if (action === 'properties') await expect(dialog.getByLabel(t('JSON 值'), { exact: true })).toBeVisible();
    if (action === 'backlinks') await expect(dialog.getByRole('button', { name: /^Linked\.md:/ })).toBeVisible();
    if (action === 'graph') await expect(dialog.getByRole('group', { name: t('知识库图谱'), exact: true })).toBeVisible();
    await page.keyboard.press('Escape'); await expect(dialog).toBeHidden();
    pass(`${action}: ${route}`, 'Actual document workflow surface opens without source edits');
  }
  const learningToggle = page.getByTestId('learning-mode-toggle');
  for (const route of ['menu', 'native', 'toolbar', 'shortcut']) {
    await command('reading-layers', route);
    await expect(learningToggle).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.study-rail')).toBeVisible();
    await learningToggle.click();
    await expect(learningToggle).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('.study-rail')).toBeHidden();
    pass(`reading-layers: ${route}`, 'Learning opens and the toolbar toggle closes it');
  }
  for (const [action, view] of [['study-bar', 'study'], ['explode', 'board'], ['tutor', 'tutor'], ['right-outline', 'outline']]) for (const route of ['menu', 'native']) {
    const word = page.locator(`[data-view="${view}"]`), before = await word.getAttribute('aria-pressed'), after = before === 'true' ? 'false' : 'true';
    await rich().focus(); await command(action, route);
    await expect(word).toHaveAttribute('aria-pressed', after);
    await word.click();
    await expect(word).toHaveAttribute('aria-pressed', before);
    pass(`${action}: ${route}`, 'The menu item turns the view over and its word in the top bar turns it back');
  }
  for (const route of ['menu', 'native']) {
    await rich().focus(); await command('glass-flatten', route);
    const preview = page.locator('[data-glass-flatten]');
    await expect(preview).toBeVisible();
    await preview.getByRole('button', { name: t('Close flatten'), exact: true }).click();
    await expect(preview).toBeHidden();
    await expect(rich()).toHaveAttribute('contenteditable', 'true');
    pass(`glass-flatten: ${route}`, 'The preview opens with every view closed, and closing it gives the editor back');
  }
  const historyPanel = page.getByRole('complementary', { name: t('History'), exact: true });
  for (const route of ['menu', 'native', 'toolbar']) {
    await command('history-panel', route);
    await expect(historyPanel).toBeVisible();
    await expect(historyPanel.getByRole('list', { name: t('Undo history'), exact: true }).getByRole('button', { name: t('Start'), exact: true })).toBeVisible();
    await historyPanel.getByRole('button', { name: t('Close history'), exact: true }).click();
    await expect(historyPanel).toBeHidden();
    pass(`history-panel: ${route}`, 'History panel opens with the Start step; its close button hides it');
  }
  for (const route of ['menu', 'native']) {
    await command('canvas-boards', route);
    const picker = page.getByRole('dialog', { name: t('All boards'), exact: true });
    await expect(picker).toBeVisible();
    await page.keyboard.press('Escape'); await expect(picker).toBeHidden();
    pass(`canvas-boards: ${route}`, 'Board picker for the open folder opens; Escape closes it');
  }
  for (const route of ['menu', 'native']) {
    await command('note-board', route);
    const board = page.locator('.canvas-backdrop');
    await expect(board).toBeVisible();
    // A native menu can still hold focus as the board mounts; an Escape that lands outside it is pressed again.
    await expect(async () => { await page.keyboard.press('Escape'); await expect(board).toBeHidden({ timeout: 1000 }); }).toPass({ timeout: 10_000 });
    pass(`note-board: ${route}`, "This note's board opens; Escape closes it");
  }
  const foldView = page.getByRole('region', { name: t('Fold view'), exact: true });
  for (const route of ['menu', 'native', 'toolbar', 'shortcut']) {
    await rich().focus();
    await command('fold', route);
    await expect(foldView).toBeVisible();
    await expect(page.locator('[data-view="study"]')).toHaveAttribute('aria-pressed', 'true');
    await page.locator('.fold-document').focus();
    await page.keyboard.press('Escape');
    await expect(foldView).toBeHidden();
    await expect(rich()).toBeVisible();
    const studyWord = page.locator('[data-view="study"]');
    if (await studyWord.getAttribute('aria-pressed') === 'true') await studyWord.click();
    await expect(studyWord).toHaveAttribute('aria-pressed', 'false');
    pass(`fold: ${route}`, 'Fold view opens with Study and Esc gives the editor back');
  }
  for (const route of ['menu', 'native', 'toolbar', 'shortcut']) for (const action of ['text-larger', 'text-smaller', 'text-reset']) {
    await rich().focus(); const before = await rich().evaluate(element => parseFloat(getComputedStyle(element).fontSize));
    await command(action, route);
    const expected = action === 'text-reset' ? 16 : Math.max(12, Math.min(28, before + (action === 'text-larger' ? 1 : -1)));
    await expect.poll(() => rich().evaluate(element => parseFloat(getComputedStyle(element).fontSize))).toBe(expected);
    pass(`${action}: ${route}`, `Visible text size ${expected}px`);
  }
  assert.equal(await sourceText(), workflowSource);
  await command("clean-converted");
  const cleanPreview = page.getByRole("region", { name: "Clean layer preview", exact: true });
  await expect(cleanPreview).toBeVisible();
  await cleanPreview.getByTestId("clean-back").click();
  await expect(cleanPreview).toBeHidden();
  assert.equal(await sourceText(), workflowSource);
  pass("Clean converted text: menu", "Preview opens and closes without editing source");
  const collectorFile = await fixture("# Collector fixture\n\nA ==selected finding== in the note.\n");
  await command("collect-reading");
  await expect(rich().getByRole("heading", { name: "Reading summary", exact: true })).toBeVisible();
  await expect(rich()).toContainText("selected finding");
  assert.equal(await readFile(collectorFile, "utf8"), "# Collector fixture\n\nA ==selected finding== in the note.\n");
  pass("Collect highlights and callouts: menu", "Summary contains the highlight; original file is unchanged");
  for (const [code, title] of [["es", "Preferencias"], ["ca", "Preferències"], ["ro", "Preferințe"], ["zh", "偏好设置"], ["en", "Preferences"]]) {
    await rich().focus(); await command("preferences", "shortcut");
    await page.getByRole("dialog").getByRole("combobox").first().selectOption(code);
    await expect(page.locator("html")).toHaveAttribute("lang", code);
    await rich().focus(); await command("preferences", "shortcut");
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page.getByRole("dialog").getByRole("combobox").first()).toHaveValue(code);
    await page.keyboard.press("Escape");
    pass(`Language: ${code}`, "Interface reloads and persisted language is selected", title);
  }
  for (const route of ["menu", "native", "shortcut"]) {
    await application.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 2 }); });
    const closed = application.waitForEvent("close"), exited = exitStatus();
    await command("close-window", route);
    await closed;
    assert.deepEqual(await exited, { code: 0, signal: null });
    pass(`Close Window: ${route}`, "Application window actually closes and the app exits cleanly");
    await launch();
    if (chosenPandoc) {
      assert.equal(await page.evaluate(async () => (await window.desktop.conversionSettings()).value.pandoc), chosenPandoc);
      pass(`Pandoc selection persistence: ${route}`, "Chosen executable survives full application restart");
    }
  }
  for (const item of inventory.find(item => item.role === "windowmenu")?.submenu || []) checks.push({ item: `Native Window > ${item.label}`, expected: "Native window role changes window state", observed: "Native desktop window state is not independently verified by the isolated desktop backend", result: "UNVERIFIABLE" });
  checks.push({ item: "Native Quit shortcut", expected: "Ctrl+Q quits through the native accelerator", observed: "Native accelerator dispatch is not independently verified by the isolated desktop backend", result: "UNVERIFIABLE" });
  const closed = application.waitForEvent("close"), exited = exitStatus();
  await application.evaluate(({ Menu, BrowserWindow }, label) => {
    const item = Menu.getApplicationMenu().items[0].submenu.items.find(item => item.label === label);
    item.click(item, BrowserWindow.getAllWindows()[0]);
  }, t("退出 Omarkie"));
  await closed; quitted();
  assert.deepEqual(await exited, { code: 0, signal: null });
  pass("Native Quit menu", "Application actually exits cleanly");
});
