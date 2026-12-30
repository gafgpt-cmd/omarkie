import { expect } from "playwright/test";
import { desktopElectron as electron } from "./desktop-launch.mjs";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, realpath, symlink } from "node:fs/promises";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { pandocPath } from "../electron/interchange.mjs";
import { closeElectron, fullSize, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";

const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "embeds-desktop-"))), vault = path.join(root, "vault"), profile = path.join(root, "profile");
for (const folder of [vault, path.join(vault, "b"), profile]) await mkdir(folder, { recursive: true });
const record = (relative, content) => ({ id: relative, path: path.join(vault, relative), name: path.basename(relative), content, savedContent: content, diskHash: createHash("sha256").update(content).digest("hex"), bom: false, encoding: "utf-8", lineEnding: "\n" });
const topic = "# Señales\n\nVisible text\n\n# Other\n\nhidden\n";
const notes = { "home.md": "# Home\n\n![[Topic#Señales]]\n\nAfter\n", "other.md": "# Second consumer\n\n![[b/Topic#Señales]]\n", "b/Topic.md": topic, "loose.md": "# Loose\n\n![[Nowhere]]\n" };
const pages = Array.from({ length: 30 }, (_, index) => `Sleep diary, night ${index + 1}.`).join("\n\n");
notes["Plan.md"] = `# Study plan\n\n![[Sleep#^cycles]]\n\n![[Sleep#^naps]]\n\n![[Sleep#^stages]]\n\n[[Sleep#^cycles|cycle length]] and [[Sleep#^naps|naps]] and [[Sleep#^stages|stages]]\n\n[last step](#%5Elast) and [lost step](#%5Elost)\n\n${pages}\n\nThe last step. ^last\n`;
notes["Sleep.md"] = `# Sleep\n\nLight sleep. ^stages\n\nDeep sleep. ^stages\n\n${pages}\n\nOne cycle lasts **ninety minutes**. ^cycles\n\n${pages}\n\n## Señal nocturna\n\n${pages}\n`;
notes["Guide.md"] = "# Guide\n\n[night signal](Sleep.md#Se%C3%B1al%20nocturna), [cycle length](Sleep.md#%5Ecycles) and [stages](Sleep.md#%5Estages)\n\n[[Sleep#señal nocturna|evening dip]]\n";
for (const [relative, content] of Object.entries(notes)) await writeFile(path.join(vault, relative), content);
const cards = ["cycles", "naps", "stages"].map((id, index) => ({ id, type: "file", x: index * 340, y: 0, width: 300, height: 200, file: "Sleep.md", subpath: `#^${id}` }));
await writeFile(path.join(vault, "Night.canvas"), JSON.stringify({ nodes: cards, edges: [] }));
const documents = Object.entries(notes).map(([relative, content]) => record(relative, content));
await writeFile(path.join(profile, "session.json"), JSON.stringify({ version: 1, folder: vault, activeId: "home.md", documents }));
const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: profile, OMARKIE_LANGUAGE: "en" });
delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;
const application = await electron.launch({ args: [process.cwd(), ...headlessArguments], env });
try {
  const page = await application.firstWindow(), errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await fullSize(application, page);
  const rich = page.locator(".document-editor:not([hidden]) .rich-document");
  const open = async relative => {
    await application.evaluate(({ BrowserWindow }, id) => BrowserWindow.getAllWindows()[0].webContents.send("app:command", { action: "opened", document: id }), documents.find(item => item.id === relative));
    await expect(rich.getByRole("heading", { level: 1 }).first()).toHaveText(relative === "b/Topic.md" ? "Señales" : { "home.md": "Home", "Plan.md": "Study plan", "loose.md": "Loose" }[relative] ?? "Second consumer");
  };
  const embed = rich.locator(".note-embed");
  await expect(embed.locator(".note-embed-body")).toContainText("Visible text");
  await expect(embed).not.toContainText("hidden");
  await expect(embed.locator(".note-embed-path")).toHaveText("b/Topic.md");

  await open("b/Topic.md");
  await rich.getByText("Visible text", { exact: true }).click();
  await page.keyboard.press("End"); await page.keyboard.type(" plus draft");
  await open("other.md");
  await expect(embed.locator(".note-embed-body")).toContainText("Visible text plus draft");
  await open("home.md");
  await expect(embed.locator(".note-embed-body")).toContainText("Visible text plus draft");
  assert.equal(await readFile(path.join(vault, "b/Topic.md"), "utf8"), topic);

  await embed.locator("a.note-embed-open").click();
  await expect(rich.getByRole("heading", { level: 1 }).first()).toHaveText("Señales");
  await open("home.md");
  await rich.getByRole("heading", { name: "Home", exact: true }).click();
  await page.keyboard.press("End"); await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(rich.getByRole("heading", { level: 1 }).first()).toHaveText("Señales");
  await open("home.md");
  assert.equal(await readFile(path.join(vault, "home.md"), "utf8"), notes["home.md"]);
  await rich.getByRole("heading", { name: "Home", exact: true }).click();
  await page.keyboard.press("End"); await page.keyboard.press("ArrowDown"); await page.keyboard.type("Z");
  await page.locator(".source-toggle").click();
  const source = page.locator(".document-editor:not([hidden]) .source-surface:not([hidden]) .cm-content");
  await expect(source).toBeVisible();
  assert.equal((await source.locator(".cm-line").allTextContents()).join("\n"), "# Home\n\nZ![[Topic#Señales]]\n\nAfter\n");
  await page.keyboard.press("ControlOrMeta+z");
  await page.locator(".source-toggle").click();
  await expect(embed.locator(".note-embed-body")).toContainText("Visible text plus draft");

  const htmlPath = path.join(root, "export.html");
  await application.evaluate(({ dialog, BrowserWindow }, htmlPath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: htmlPath });
    BrowserWindow.getAllWindows()[0].webContents.send("app:command", { action: "html" });
  }, htmlPath);
  await expect.poll(async () => { try { return (await readFile(htmlPath, "utf8")).includes("Visible text plus draft"); } catch { return false; } }).toBe(true);
  const html = await readFile(htmlPath, "utf8");
  assert.match(html, /<div class="note-embed"[^>]*><span class="note-embed-head"><a [^>]*href="b\/Topic\.md"[^>]*>Señales<\/a>/);
  assert.match(html, /<div class="note-embed-body"><h1[^>]*>Señales<\/h1>\s*<p>Visible text plus draft<\/p>/);
  assert.ok(!html.includes(">hidden<")); assert.ok(!html.includes("data-embed-stamp"));

  // Intent: Word carries the text of an embedded section, and an embed that cannot be resolved is reported before a file is written.
  const word = async name => {
    const file = path.join(root, name);
    await application.evaluate(({ dialog, BrowserWindow }, file) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
      BrowserWindow.getAllWindows()[0].webContents.send("app:command", { action: "docx" });
    }, file);
    return file;
  };
  const docx = await word("export.docx");
  await expect(page.getByText("DOCX exported.", { exact: true }).first()).toBeVisible({ timeout: 30000 });
  assert.equal((await promisify(execFile)(await pandocPath(), [docx, "--to=plain"])).stdout.trim().replace(/\n{2,}/g, "\n"), "Home\nSeñales\nVisible text plus draft\nAfter");
  await open("loose.md");
  const refused = await word("refused.docx");
  await expect(page.getByText("Not exported. Embeds without text: loose.md:3 ![[Nowhere]] Embedded note not found.", { exact: true }).first()).toBeVisible();
  await assert.rejects(readFile(refused), { code: "ENOENT" });
  assert.equal(await readFile(path.join(vault, "home.md"), "utf8"), notes["home.md"]);
  // Asked for: `![[Note#^id]]` shows that one paragraph live, in HTML and in PDF; `[[Note#^id]]` opens the note at it; a
  // missing or repeated id shows a notice, never a guess.
  await open("Plan.md");
  // The caret lands in the paragraph and shows its `**`, so only the words before them stay as read.
  const bodies = rich.locator(".note-embed-body"), cycle = rich.locator("p", { hasText: "One cycle lasts" });
  await expect(bodies).toHaveText(["One cycle lasts ninety minutes.", "Paragraph ^naps not found in Sleep.md.", "2 paragraphs in Sleep.md share ^stages. Give each its own id."]);
  const atCycle = async () => {
    await expect(rich.getByRole("heading", { level: 1 }).first()).toHaveText("Sleep");
    await expect(cycle).toBeInViewport();
  };
  await rich.locator("a.note-embed-open").first().click();
  await atCycle();
  await open("Plan.md");
  await rich.locator("a.vault-link", { hasText: "cycle length" }).click({ modifiers: ["ControlOrMeta"] });
  await atCycle();
  for (const [link, state] of [["naps", "Paragraph not found"], ["stages", "Several paragraphs share this id"]]) {
    await open("Plan.md");
    await rich.locator("a.vault-link", { hasText: link }).last().click({ modifiers: ["ControlOrMeta"] });
    await expect(page.getByRole("dialog")).toContainText(`Link status: ${state}`);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(rich.getByRole("heading", { level: 1 }).first()).toHaveText("Study plan");
  }
  await rich.locator("a", { hasText: "lost step" }).click({ modifiers: ["ControlOrMeta"] });
  await expect(page.getByText("Paragraph ^lost not found in Plan.md.")).toBeVisible();
  await rich.locator("a", { hasText: "last step" }).click({ modifiers: ["ControlOrMeta"] });
  await expect(rich.getByText("The last step.")).toBeInViewport();
  // Asked for: a canvas card with `#^id` follows the same rule, in what it shows and in what its Open note button opens.
  await page.getByRole("button", { name: "Display", exact: true }).click();
  await page.getByRole("menuitem", { name: "Canvas…", exact: true }).click();
  await page.getByRole("dialog", { name: "All boards", exact: true }).getByRole("button", { name: /^Night/ }).click();
  const board = page.getByRole("dialog", { name: "Night.canvas", exact: true }), card = id => board.locator(`.react-flow__node[data-id="${id}"]`);
  await expect(card("cycles").locator(".canvas-markdown")).toHaveText("One cycle lasts ninety minutes.");
  for (const [id, notice] of [["naps", "Paragraph ^naps not found in Sleep.md."], ["stages", "2 paragraphs in Sleep.md share ^stages. Give each its own id."]]) {
    await expect(card(id).getByRole("status")).toHaveText(notice);
    await card(id).getByRole("button", { name: "Open note", exact: true }).click();
    await expect(board.locator(".canvas-notice")).toHaveText(notice);
  }
  await card("cycles").getByRole("button", { name: "Open note", exact: true }).click();
  await expect(board).toBeHidden();
  await atCycle();
  await open("Plan.md");
  for (const format of ["html", "pdf"]) {
    const file = path.join(root, `plan.${format}`);
    await application.evaluate(({ dialog, BrowserWindow }, { file, format }) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
      BrowserWindow.getAllWindows()[0].webContents.send("app:command", { action: format });
    }, { file, format });
    await expect.poll(async () => {
      try { return (format === "pdf" ? (await promisify(execFile)("pdftotext", ["-layout", file, "-"])).stdout : (await readFile(file, "utf8")).replace(/<[^>]+>/g, "")).includes("One cycle lasts ninety minutes."); } catch { return false; }
    }, { timeout: 30000 }).toBe(true);
    const text = format === "pdf" ? (await promisify(execFile)("pdftotext", ["-layout", file, "-"])).stdout : await readFile(file, "utf8");
    assert.match(text, /Paragraph \^naps not found in Sleep\.md\./, format);
    assert.match(text, /2 paragraphs in Sleep\.md share \^stages\./, format);
    assert.doesNotMatch(text, /Light sleep|Deep sleep|\^cycles\s*</, format);
  }
  assert.deepEqual(errors, []);
  console.log("PASS: section embeds update from drafts in two notes, open their source by click and Ctrl/Cmd+Enter, freeze into HTML export, and reach Word as text or stop it; paragraph ids embed, open and export one paragraph, or say why not, on a canvas card too");
} finally { await closeElectron(application); }

// Asked for: a link the desktop app follows itself, Markdown or wiki, lands at its place in the other note, not at the top. It does so
// with no folder open and from a note outside the open folder. Only the second lasts: a note alone soon gets its own folder opened.
const alone = path.join(root, "alone");
await mkdir(alone);
await writeFile(path.join(alone, "session.json"), JSON.stringify({ version: 1, folder: path.join(vault, "b"), activeId: "Guide.md", documents: documents.filter(item => item.id === "Guide.md") }));
const single = await electron.launch({ args: [process.cwd(), ...headlessArguments], env: { ...env, OMARKIE_DATA_DIR: alone } });
try {
  const page = await single.firstWindow();
  const rich = page.locator(".document-editor:not([hidden]) .rich-document"), title = rich.getByRole("heading", { level: 1 }).first();
  const follow = async link => {
    await single.evaluate(({ BrowserWindow }, document) => BrowserWindow.getAllWindows()[0].webContents.send("app:command", { action: "opened", document }), documents.find(item => item.id === "Guide.md"));
    await expect(title).toHaveText("Guide");
    await rich.locator("a", { hasText: link }).click({ modifiers: ["ControlOrMeta"] });
    await expect(title).toHaveText("Sleep");
  };
  await follow("night signal");
  await expect(rich.getByRole("heading", { name: "Señal nocturna", exact: true })).toBeInViewport();
  await follow("cycle length");
  await expect(rich.locator("p", { hasText: "One cycle lasts" })).toBeInViewport();
  await follow("evening dip");
  await expect(rich.getByRole("heading", { name: "Señal nocturna", exact: true })).toBeInViewport();
  await follow("stages");
  await expect(page.getByText("2 paragraphs in Sleep.md share ^stages. Give each its own id.")).toBeVisible();
  console.log("PASS: from a note outside the open folder, a Markdown or wiki link lands at its heading or paragraph, and a repeated id says so");
} finally { await closeElectron(single); }

// Asked for: the same links work from a note opened alone in a folder the app never lists whole (Home, Downloads, Desktop or
// over 500 entries). The neighbour opens at its place, the folder stays unlisted, and what a note may open stays the same.
const loner = path.join(root, "loner"), home = path.join(root, "home"), downloads = path.join(home, "Downloads"), crowded = path.join(root, "crowded");
for (const folder of [loner, downloads, crowded]) await mkdir(folder, { recursive: true });
const start = "# Guide\n\n[night signal](Sleep.md#Se%C3%B1al%20nocturna), [cycle length](Sleep.md#%5Ecycles), [diary](Diary), [lost](Lost.md) and [elsewhere](Elsewhere.md)\n\n[[Dr. Nap#afternoon rest|short nap]], [[Rest 100%#^pause|long pause]], [[Nowhere|gone]] and [[Elsewhere|away]]\n";
// Only wiki links name these two, so neither is open when its link is followed. A dot or a percent sign is part of the name.
const unopened = { "Dr. Nap.md": `# Nap\n\n${pages}\n\n## Afternoon rest\n\n${pages}\n`, "Rest 100%.md": `# Rest\n\n${pages}\n\nPause for a minute. ^pause\n\n${pages}\n` };
const lone = [];
for (const folder of [downloads, crowded]) {
  for (const [name, content] of Object.entries({ "Guide.md": start, "Sleep.md": notes["Sleep.md"], "Diary.md": "# Diary\n\nSlept well.\n", ...unopened })) await writeFile(path.join(folder, name), content);
  lone.push({ ...record("Guide.md", start), id: folder, path: path.join(folder, "Guide.md") });
}
await Promise.all(Array.from({ length: 501 }, (_, index) => writeFile(path.join(crowded, `Receipt ${index + 1}.txt`), "")));
await symlink(path.join(vault, "home.md"), path.join(crowded, "Elsewhere.md"));
await writeFile(path.join(loner, "session.json"), JSON.stringify({ version: 1, folder: null, activeId: downloads, documents: lone }));
const lonely = await electron.launch({ args: [process.cwd(), ...headlessArguments], env: { ...await isolatedEnvironment({ ...env, OMARKIE_DATA_DIR: loner }), HOME: home } });
try {
  const page = await lonely.firstWindow();
  await fullSize(lonely, page);
  const rich = page.locator(".document-editor:not([hidden]) .rich-document"), title = rich.getByRole("heading", { level: 1 }).first();
  const listed = async (folder, names) => {
    await expect(page.locator(".sidebar .sidebar-section-label > span")).toHaveText(path.basename(folder));
    await expect(page.locator(".sidebar-body .file-row .file-select")).toHaveText(names);
  };
  const follow = async (folder, link) => {
    await lonely.evaluate(({ BrowserWindow }, document) => BrowserWindow.getAllWindows()[0].webContents.send("app:command", { action: "opened", document }), lone.find(item => item.id === folder));
    await expect(title).toHaveText("Guide");
    await expect(page.locator(".sidebar .sidebar-section-label > span")).toHaveText(path.basename(folder));
    await rich.locator("a", { hasText: link }).click({ modifiers: ["ControlOrMeta"] });
  };
  await listed(downloads, ["Guide.md"]);
  await expect(page.locator('[data-file-group="elsewhere"] .sidebar-elsewhere-count')).toHaveText("1");
  await follow(downloads, "night signal");
  await expect(title).toHaveText("Sleep");
  await expect(rich.getByRole("heading", { name: "Señal nocturna", exact: true })).toBeInViewport();
  await follow(downloads, "short nap");
  await expect(title).toHaveText("Nap");
  await expect(rich.getByRole("heading", { name: "Afternoon rest", exact: true })).toBeInViewport();
  await follow(crowded, "long pause");
  await expect(title).toHaveText("Rest");
  await expect(rich.locator("p", { hasText: "Pause for a minute" })).toBeInViewport();
  await follow(crowded, "cycle length");
  await expect(title).toHaveText("Sleep");
  await expect(rich.locator("p", { hasText: "One cycle lasts" })).toBeInViewport();
  await follow(crowded, "diary");
  await expect(title).toHaveText("Diary");
  await listed(crowded, ["Guide.md", "Rest 100%.md", "Sleep.md", "Diary.md"]);
  await expect(page.locator('[data-file-group="elsewhere"] .sidebar-elsewhere-count')).toHaveText("3");
  const tools = page.getByRole("dialog", { name: "Document tools", exact: true });
  const missing = "Target not found", outside = "The link is outside the current document's folder. Use \"Open File\" to choose the target.";
  for (const [link, reason] of [["lost", missing], ["elsewhere", outside], ["gone", missing], ["away", outside]]) {
    await follow(crowded, link);
    await expect(tools.getByRole("alert")).toHaveText(reason);
    await page.keyboard.press("Escape");
    await expect(tools).toBeHidden();
    await expect(title).toHaveText("Guide");
  }
  console.log("PASS: from a note alone in Downloads or a crowded folder, a Markdown or wiki link opens its neighbour at its place, lists nothing else, and a missing or outside target says so");
} finally { await closeElectron(lonely); }
