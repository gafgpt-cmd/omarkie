import { expect } from "playwright/test";
import { desktopElectron as electron } from "./desktop-launch.mjs";
import assert from "node:assert/strict";
import { crc32 } from "node:zlib";
import { mkdtemp, mkdir, readFile, readdir, writeFile, realpath } from "node:fs/promises";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { fileURLToPath } from "node:url";
import { closeElectron, fullSize, headlessArguments, isolatedEnvironment, menuCommand } from "./desktop-window.mjs";
import { diagramReading } from "./pdf-reading.mjs";
import { graphNames } from "./graph-names.mjs";
const exec = promisify(execFile), root = fileURLToPath(new URL("..", import.meta.url));
const scratch = await mkdtemp(path.join(os.tmpdir(), "document-workflow-ui-")), vault = path.join(scratch, "vault"), profile = path.join(scratch, "profile"), output = path.join(scratch, "output");
for (const folder of [vault, profile, output, path.join(vault, "images"), path.join(vault, "one"), path.join(vault, "two")]) await mkdir(folder, { recursive: true });
const source = '---\ncustom: preserved # keep\n---\n# Start\n\n[[Target#Heading|Visible alias]] and [[Same]] #focus\n\n![[images/photo space.png|120x80]]\n\nSupported statement [@reference].\n\n### Skipped level\n';
const file = path.join(vault, "start.md");
const mixedSource = '---\r\ncustom: retained # keep\r\n---\r\n# Mixed\n\nBody with mixed endings.\r\n';
await writeFile(path.join(vault, "mixed.md"), mixedSource);
const cyclicSource = '---\ntype: Reference\ncustom: &a [*a]\n---\n# Cyclic\n';
await writeFile(path.join(vault, "cyclic.md"), cyclicSource);
await writeFile(file, source); await writeFile(path.join(vault, "Target.md"), '---\ntype: Reference\ntags: [focus]\n---\n# Target\n\n## Heading\n');
for (const relative of ["one/Same.md", "two/Same.md"]) await writeFile(path.join(vault, relative), "# Same\n");
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aNNsAAAAASUVORK5CYII=", "base64");
await writeFile(path.join(vault, "images/photo space.png"), png); await writeFile(path.join(vault, "images/unused.png"), png);
await writeFile(path.join(profile, "session.json"), JSON.stringify({ version: 1, folder: vault, activeId: "fixture", documents: [{ id: "fixture", path: file, name: "start.md", content: source, savedContent: source, diskHash: createHash("sha256").update(source).digest("hex"), bom: false, encoding: "utf-8", lineEnding: "\n" }] }));
const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: profile, OMARKIE_LANGUAGE: "en" }); delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;
const application = await electron.launch({ args: [root, ...headlessArguments], env }), page = await application.firstWindow(), errors = [], outbound = [];
page.on("pageerror", error => errors.push(error.message));
page.on("request", request => { if (/^https?:/.test(request.url())) outbound.push(request.url()); });
const projectScripts = [];
const debuggerSession = await page.context().newCDPSession(page);
debuggerSession.on("Debugger.scriptParsed", ({ url }) => { if (/\/projectExport-[^/]+\.js$/.test(url)) projectScripts.push(url); });
await debuggerSession.send("Debugger.enable");
await fullSize(application, page);
const rich = page.locator('.document-editor:not([hidden]) .rich-document');
const dialog = page.getByRole("dialog", { name: "Document tools", exact: true });
const qa = process.env.OMARKIE_QA_DIR || output; await mkdir(qa, { recursive: true });
async function menu(name) { await menuCommand(page, name); }
async function close() { await page.keyboard.press("Escape"); await expect(dialog).toBeHidden(); }
async function start() { await page.getByTitle(await realpath(file), { exact: true }).click(); await expect(rich.getByRole("heading", { name: "Start", exact: true })).toBeVisible(); }
async function text() { const toggle = page.locator(".source-toggle"); if (await toggle.getAttribute("aria-pressed") !== "true") await toggle.click(); const source = page.locator('.document-editor:not([hidden]) .source-surface:not([hidden]) .cm-content'); await expect(source).toBeVisible(); await expect(source.locator('.cm-line').first()).toBeVisible(); return (await source.locator('.cm-line').allTextContents()).join("\n"); }
async function richMode() { const toggle = page.locator(".source-toggle"); if (await toggle.getAttribute("aria-pressed") === "true") await toggle.click(); }
try {
  await expect(rich.getByRole("heading", { name: "Start", exact: true })).toBeVisible();
  await page.evaluate(() => localStorage.setItem("omarkie-autosave", "false")); await page.reload();
  await expect(rich.locator('a[href^="omarkie-wiki:"]')).toHaveCount(2);
  await rich.getByRole("link", { name: "Same", exact: true }).click({ modifiers: ["ControlOrMeta"] });
  await expect(dialog).toBeVisible(); await expect(dialog.getByText("Link status: Several targets share this name")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "one/Same.md", exact: true })).toBeVisible(); await expect(dialog.getByRole("button", { name: "two/Same.md", exact: true })).toBeVisible(); await close();
  await rich.getByRole("link", { name: "Visible alias", exact: true }).click({ modifiers: ["ControlOrMeta"] });
  await expect(rich.getByRole("heading", { name: "Heading", exact: true })).toBeVisible(); await expect(dialog).toBeHidden();
  await menu("Linked mentions…"); await expect(dialog.getByRole("button", { name: /start\.md:/ })).toBeVisible();
  await dialog.getByRole("button", { name: "Vault graph", exact: true }).click(); await expect(dialog.getByRole("group", { name: "Vault graph" })).toBeVisible(); await page.screenshot({ path: path.join(qa, "vault-graph.png") }); await close(); await start();
  await rich.getByRole("link", { name: "#focus", exact: true }).click({ modifiers: ["ControlOrMeta"] });
  await expect(dialog.getByLabel("Tag search", { exact: true })).toHaveValue("focus"); await expect(dialog.getByRole("button", { name: "Target.md", exact: true })).toBeVisible(); await close();
  await menu("Properties…"); await dialog.getByLabel("Property name", { exact: true }).fill("title"); await dialog.getByLabel("JSON value", { exact: true }).fill('"Changed title"');
  await dialog.getByRole("button", { name: "Preview property change", exact: true }).click(); await expect(dialog.getByRole("heading", { name: "Preview all proposed changes" })).toBeVisible();
  await page.screenshot({ path: path.join(qa, "properties-preview.png") });
  await dialog.getByRole("button", { name: "Apply previewed changes", exact: true }).click(); await expect(dialog.getByText("Changes applied to drafts", { exact: true })).toBeVisible(); await close();
  assert.match(await text(), /title.*Changed title/); await richMode(); await rich.click(); await page.keyboard.press("ControlOrMeta+z"); assert.equal(await text(), source); await richMode();
  // Remove only the ambiguous reference in the draft, leaving original bytes on disk untouched.
  await text(); const editor = page.locator('.document-editor:not([hidden]) .source-surface .cm-content'); await editor.click(); await page.keyboard.press("ControlOrMeta+a"); await page.keyboard.insertText(source.replace(" and [[Same]]", "")); await richMode();
  await menu("Document tools…"); await dialog.getByRole("button", { name: "Preview note make-ready", exact: true }).click(); await expect(dialog.locator("pre").last()).toContainText('"type": "Reference"'); await dialog.getByRole("button", { name: "Cancel preview", exact: true }).click();
  await dialog.getByRole("button", { name: "Preview folder make-ready", exact: true }).click(); await expect(dialog.locator("details summary")).toHaveCount(6); await dialog.getByRole("button", { name: "Cancel preview", exact: true }).click();
  await dialog.getByRole("button", { name: "Vault upkeep", exact: true }).click(); await dialog.getByRole("button", { name: "Inspect broken links and unused images", exact: true }).click(); await expect(dialog.getByText("images/unused.png", { exact: true })).toBeVisible(); await expect(dialog.getByText("images/photo space.png", { exact: true })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Check current Markdown", exact: true }).click(); await expect(dialog.locator("li").filter({ hasText: /MD001/ }).first()).toBeVisible();
  await dialog.getByRole("button", { name: "Writing and export", exact: true }).click(); await dialog.getByLabel("Template name", { exact: true }).fill("Reusable note"); await dialog.getByRole("button", { name: "Save current note as template", exact: true }).click(); await expect(dialog.getByRole("button", { name: "New note from Reusable note", exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "New note from Reusable note", exact: true }).click(); await expect(dialog).toBeHidden();
  await expect(page.locator(".document-title")).toHaveAttribute("title", "Reusable note.md"); await expect(rich.getByRole("heading", { name: "Start", exact: true })).toBeVisible();
  // The note made from the template is an unsaved draft: its embedded picture still comes from the open vault.
  const templatePicture = rich.getByRole("img", { name: "images/photo space.png", exact: true });
  await expect.poll(() => templatePicture.evaluate(image => image.complete && image.naturalWidth)).toBeGreaterThan(0);
  const templateText = await text(); assert.match(templateText, /custom: preserved # keep/); assert.match(templateText, /"type": "Reference"/); assert.match(templateText, /process:editor/); await richMode();
  await start(); await menu("Document tools…"); await dialog.getByRole("button", { name: "Writing and export", exact: true }).click();
  await dialog.getByLabel("Vancouver citations via Pandoc citeproc", { exact: true }).check(); await dialog.getByLabel("CSL JSON bibliography", { exact: true }).fill(JSON.stringify([{ id: "reference", type: "article-journal", title: "Synthetic evidence", author: [{ family: "Example", given: "A" }], "container-title": "Sample Journal", issued: { "date-parts": [[2026]] } }]));
  await dialog.getByLabel("Letterhead name", { exact: true }).fill("Example Organization"); await dialog.getByLabel("Letterhead details", { exact: true }).fill("Document service");
  const docx = path.join(output, "letterhead.docx"), pdf = path.join(output, "letterhead.pdf");
  await application.evaluate(({ dialog }, destinations) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: destinations.shift() }); }, [docx, pdf]);
  await dialog.getByRole("button", { name: "Export letterhead DOCX", exact: true }).click();
  await expect.poll(async () => readFile(docx).then(bytes => bytes.subarray(0, 2).toString(), () => "")).toBe("PK");
  await dialog.getByRole("button", { name: "Export letterhead PDF", exact: true }).click();
  await expect.poll(async () => readFile(pdf).then(bytes => bytes.subarray(0, 4).toString(), () => ""), { timeout: 30000 }).toBe("%PDF");
  const { stdout } = await exec("pandoc", [docx, "--to=plain"]); assert.match(stdout, /Synthetic evidence/); assert.match(stdout, /Example Organization/); assert.doesNotMatch(stdout, /@reference/);
  const pdfText = path.join(output, "letterhead.txt"); await exec("pdftotext", [pdf, pdfText]); assert.match(await readFile(pdfText, "utf8"), /Synthetic evidence/);
  await dialog.getByRole("button", { name: "OKF", exact: true }).click();
  await application.evaluate(({ dialog }, directory) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [directory] }); }, output);
  await dialog.getByRole("button", { name: "Export copied OKF bundle", exact: true }).click(); await expect(dialog.getByText(/Copied bundle exported:/)).toBeVisible(); await page.screenshot({ path: path.join(qa, "writing-export.png") });
  await close(); await page.getByRole("button", { name: "mixed.md", exact: true }).click();
  const title = page.locator(".document-title"), edited = title.locator(".title-edited");
  await expect(title).toHaveAttribute("title", "mixed.md"); await expect(rich.getByRole("heading", { name: "Mixed", exact: true })).toBeVisible();
  await menu("Properties…"); await dialog.getByRole("button", { name: "Preview property change", exact: true }).click(); await dialog.getByRole("button", { name: "Apply previewed changes", exact: true }).click();
  await expect(dialog.getByText("Changes applied to drafts", { exact: true })).toBeVisible(); await close();
  const mixedPath = path.join(vault, "mixed.md"), mixedBody = mixedSource.slice(mixedSource.indexOf("\r\n---\r\n") + 7);
  const expectedMixed = mixedSource.replace("\r\n---\r\n", '\r\n"type": "Reference"\r\n---\r\n');
  await expect(edited).toBeVisible(); await rich.click(); await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => readFile(mixedPath, "utf8"), { timeout: 20000 }).toBe(expectedMixed); await expect(edited).toHaveCount(0);
  const savedMixed = await readFile(mixedPath, "utf8"); assert.equal(savedMixed.slice(savedMixed.indexOf("\r\n---\r\n") + 7), mixedBody);
  await page.screenshot({ path: path.join(qa, "mixed-properties.png") });
  await rich.click(); await page.keyboard.press("ControlOrMeta+z"); await expect(edited).toBeVisible(); await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => readFile(mixedPath, "utf8"), { timeout: 20000 }).toBe(mixedSource);
  await page.getByRole("button", { name: "cyclic.md", exact: true }).click(); await expect(title).toHaveAttribute("title", "cyclic.md"); await menu("Properties…");
  await expect(dialog.getByText("Edit this YAML alias in source mode.", { exact: true })).toBeVisible();
  assert.equal(await readFile(path.join(vault, "cyclic.md"), "utf8"), cyclicSource);
  await close();
  const project = path.join(scratch, "project"), first = path.join(project, "z", "beginning.md"), second = path.join(project, "a", "ending.md");
  const opening = "\uFEFF---\r\norder: 20\r\ntitle: Private metadata\r\n---\r\n# Disk opening\r\n\r\n![Opening image](figure.png)\r\n\r\nStart [@reference].\r\n";
  const ending = "---\norder: 10\n---\n# Closing chapter\n\n![[figure.png|Closing image]]\n\n<div class=\"mermaid-block\"><video poster=\"https://export-fixture.invalid/blocked.png\"></video></div>\n\n``` mermaid\ngraph TD\n  A --> B\n```\n\n~~~mermaid\ngraph LR\n  Start --> Middle --> Finish\n~~~\n\nEnd [@reference].\n";
  await page.route("https://export-fixture.invalid/**", route => route.abort());
  for (const note of [first, second]) await mkdir(path.dirname(note), { recursive: true });
  const alternatePng = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAEElEQVQI12P8zwAFTDAGAwATKQEDO7FpHgAAAABJRU5ErkJggg==", "base64");
  await writeFile(first, opening); await writeFile(second, ending);
  // Intent: a folder exported to Word carries the text of embedded sections, and one that cannot be resolved stops it before a file is written.
  const loose = path.join(project, "loose.md");
  await writeFile(path.join(project, "aside.md"), "# Aside\n\n## Dose\n\nHalf a vial.\n\n## Rest\n\nLie down.\n");
  await writeFile(loose, "---\norder: 30\n---\n# Loose\n\n![[Nowhere]]\n");
  const textChunk = Buffer.concat([Buffer.from("tEXtFixture\0"), Buffer.alloc(900 * 1024, 65)]);
  const length = Buffer.alloc(4), checksum = Buffer.alloc(4);
  length.writeUInt32BE(textChunk.length - 4);
  checksum.writeUInt32BE(crc32(textChunk));
  const withMetadata = image => Buffer.concat([image.subarray(0, -12), length, textChunk, checksum, image.subarray(-12)]);
  const images = [withMetadata(png), withMetadata(alternatePng)];
  assert.ok(images.reduce((size, image) => size + image.toString("base64").length, 0) > 2 * 1024 * 1024);
  await writeFile(path.join(path.dirname(first), "figure.png"), images[0]);
  await writeFile(path.join(path.dirname(second), "figure.png"), images[1]);
  await menu("Document tools…"); await dialog.getByRole("button", { name: "Writing and export", exact: true }).click();
  await application.evaluate(({ dialog }, directory) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [directory] }); }, project);
  await dialog.getByRole("button", { name: "Choose project folder…", exact: true }).click();
  await expect(dialog.getByTitle(await realpath(project), { exact: true })).toBeVisible();
  assert.equal(projectScripts.length, 0);
  await close();
  await page.keyboard.press("ControlOrMeta+,");
  await page.locator('input[name="remoteImages"]').check();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /(?:^|[\\/])beginning\.md$/ }).click();
  await expect(rich.getByRole("heading", { name: "Disk opening", exact: true })).toBeVisible();
  await text(); await editor.click(); await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText(opening.slice(1).replaceAll("\r\n", "\n").replace("order: 20", "order: 1").replace("Disk opening", "Draft opening") + "\n![[aside#Dose]]\n");
  await richMode();
  await menu("Document tools…"); await dialog.getByRole("button", { name: "Writing and export", exact: true }).click();
  await dialog.getByLabel("Vancouver citations via Pandoc citeproc", { exact: true }).check();
  await dialog.getByLabel("CSL JSON bibliography", { exact: true }).fill(JSON.stringify([{ id: "reference", type: "article-journal", title: "Combined reference", author: [{ family: "Example" }] }]));
  await dialog.getByRole("button", { name: "Save vault bibliography", exact: true }).click();
  await close();
  await menu("Document tools…"); await dialog.getByRole("button", { name: "Writing and export", exact: true }).click();
  await expect(dialog.getByLabel("CSL JSON bibliography", { exact: true })).toHaveValue(/Combined reference/);
  await dialog.getByLabel("Vancouver citations via Pandoc citeproc", { exact: true }).check();
  const single = path.join(output, "project-single-note.docx");
  await application.evaluate(({ dialog }, filePath) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath }); }, single);
  await dialog.getByRole("button", { name: "Export letterhead DOCX", exact: true }).click();
  await expect.poll(async () => (await exec("pandoc", [single, "--to=plain"]).catch(() => ({ stdout: "" }))).stdout, { timeout: 30000 }).toContain("Combined reference");
  const projectDocx = path.join(output, "project.docx"), projectPdf = path.join(output, "project.pdf");
  const unsafeDestination = path.join(project, "inside.docx");
  await writeFile(unsafeDestination, "existing asset");
  await dialog.getByRole("button", { name: "Export project as DOCX", exact: true }).click();
  await expect(dialog.getByRole("alert")).toHaveText("Not exported. Embeds without text: loose.md:6 ![[Nowhere]] Embedded note not found.");
  await writeFile(loose, "---\norder: 30\n---\n# Loose\n");
  await application.evaluate(({ dialog }, destinations) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: destinations.shift() }); }, [unsafeDestination, projectDocx, projectPdf]);
  await dialog.getByRole("button", { name: "Export project as DOCX", exact: true }).click();
  await expect(dialog.getByRole("alert")).toHaveText("Choose a destination outside the vault", { timeout: 30000 });
  assert.equal(await readFile(unsafeDestination, "utf8"), "existing asset");
  for (const format of ["DOCX", "PDF"]) {
    await dialog.getByRole("button", { name: `Export project as ${format}`, exact: true }).click();
    await expect(dialog.getByRole("alert")).toHaveText(`${format} exported.`, { timeout: 30000 });
  }
  const media = path.join(output, "chapter-media");
  const docxText = (await exec("pandoc", [projectDocx, "--to=plain", "--extract-media=" + media])).stdout;
  const projectPdfText = (await exec("pdftotext", [projectPdf, "-"])).stdout;
  for (const compiled of [docxText, projectPdfText]) {
    assert.match(compiled, /Example Organization[\s\S]*Draft opening[\s\S]*Closing chapter[\s\S]*Combined reference/);
    assert.equal(compiled.match(/Combined reference/g)?.length, 1);
    assert.equal(compiled.match(/Half a vial\./g)?.length, 2, "the section stands in its own chapter and where it is embedded");
    assert.equal(compiled.match(/Lie down\./g)?.length, 1);
    assert.doesNotMatch(compiled, /!\[\[|Disk opening|Private metadata|@reference/);
  }
  const embedded = await Promise.all((await readdir(path.join(media, "media"))).map(name => readFile(path.join(media, "media", name))));
  const widths = embedded.map(bytes => bytes.readUInt32BE(16));
  assert.equal(widths.length, 4);
  assert.deepEqual(widths.filter(width => width <= 3).sort((a, b) => a - b), [1, 3]);
  assert.equal(new Set(widths.filter(width => width > 3)).size, 2, "the two diagrams have distinct raster widths");
  const pdfImages = (await exec("pdfimages", ["-list", projectPdf])).stdout;
  assert.match(pdfImages, /\bimage\s+1\s+1\b/); assert.match(pdfImages, /\bimage\s+3\s+2\b/);
  assert.equal(new Set([...pdfImages.matchAll(/\bimage\s+(\d+)\s+\d+/g)].map(match => Number(match[1])).filter(width => width > 3)).size, 2);
  assert.equal(await readFile(first, "utf8"), opening); assert.equal(await readFile(second, "utf8"), ending);
  assert.equal(projectScripts.length, 1);
  await page.screenshot({ path: path.join(qa, "project-export.png") });
  assert.equal(await readFile(file, "utf8"), source); assert.deepEqual(errors, []); assert.deepEqual(outbound, []);
  // LaTeX reads its pictures from files: each one, a diagram included, lands beside the .tex in a format and a turn TeX can show.
  await close(); await expect(rich.getByRole("heading", { name: "Draft opening", exact: true })).toBeVisible();
  const swatch = (width, height, background) => sharp({ create: { width, height, channels: 3, background } });
  await swatch(60, 40, "#c81e1e").jpeg().withMetadata({ orientation: 6 }).toFile(path.join(path.dirname(first), "photo.jpg"));
  await swatch(24, 16, "#1e50c8").webp({ lossless: true }).toFile(path.join(path.dirname(first), "icon.webp"));
  await writeFile(path.join(path.dirname(first), "drawing.svg"), '<svg xmlns="http://www.w3.org/2000/svg" width="50" height="30"><rect width="50" height="30" fill="#1e8c3c"/></svg>');
  await text(); await editor.click(); await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText("# Pictures\n\n![A turned photo](photo.jpg)\n\nAn inline ![icon](icon.webp) picture.\n\n![A drawing](drawing.svg)\n\n```mermaid\nflowchart LR\n  Start -->|a day later| Finish\n```\n\n```mermaid\nstateDiagram-v2\n  direction LR\n  Open --> Shut: a day later\n```\n");
  await richMode(); await expect(rich.getByRole("heading", { name: "Pictures", exact: true })).toBeVisible();
  const latex = path.join(output, "pictures.tex");
  await application.evaluate(({ dialog }, filePath) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath }); }, latex);
  await menu("Export LaTeX…");
  await expect.poll(() => readFile(latex, "utf8").catch(() => ""), { timeout: 30000 }).toContain("\\end{document}");
  const tex = await readFile(latex, "utf8");
  assert.deepEqual([...tex.matchAll(/\\caption\{([^}]*)\}/g)].map(([, words]) => words), ["A turned photo", "A drawing"], "only the captions the writer wrote");
  const pictures = await Promise.all([...tex.matchAll(/\\includegraphics\[[^\]]*\]\{([^}]+)\}/g)].map(async ([, link]) => {
    const image = sharp(path.join(output, link)), { format, width, height, orientation } = await image.metadata(), { dominant } = await image.stats();
    return { file: path.join(output, link), format, size: [width, height], orientation, main: ["r", "g", "b"].reduce((most, channel) => dominant[channel] > dominant[most] ? channel : most) };
  }));
  assert.deepEqual(pictures.slice(0, 3).map(({ file, ...picture }) => picture), [
    { format: "jpeg", size: [40, 60], orientation: undefined, main: "r" },
    { format: "png", size: [24, 16], orientation: undefined, main: "b" },
    { format: "png", size: [100, 60], orientation: undefined, main: "g" },
  ]);
  assert.equal(pictures.length, 5);
  // Mermaid styles the label of each of these two diagram types with a rule of its own.
  for (const { file, format } of pictures.slice(3)) { assert.equal(format, "png"); assert.equal((await diagramReading(file)).through, 1, "the arrow does not show through its label"); }
  // A wiki page finds its pictures by name once they are uploaded from the folder, and shows a drawn one at the size the note does.
  const wikiFile = path.join(output, "pictures.wiki");
  await application.evaluate(({ dialog }, filePath) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath }); }, wikiFile);
  await menu("Export MediaWiki…");
  await expect.poll(() => readFile(wikiFile, "utf8").catch(() => ""), { timeout: 30000 }).toContain("[[File:");
  const wiki = await readFile(wikiFile, "utf8"); assert.doesNotMatch(wiki, /data:image/);
  const files = await Promise.all([...wiki.matchAll(/\[\[File:([^|\]]+)([^\]]*)\]\]/g)].map(async ([, name, options]) => {
    const { format, width } = await sharp(path.join(output, "pictures.assets", name)).metadata();
    return { format, width, shown: Number(/\|(\d+)px/.exec(options)?.[1]) || undefined, caption: /\|thumb\|.*\|(.+)$/.exec(options)?.[1] };
  }));
  assert.deepEqual(files.slice(0, 3), [
    { format: "jpeg", width: 60, shown: undefined, caption: "A turned photo" },
    { format: "webp", width: 24, shown: undefined, caption: undefined },
    { format: "png", width: 100, shown: 50, caption: "A drawing" },
  ]);
  assert.equal(files.length, 5);
  for (const { format, width, shown, caption } of files.slice(3)) assert.deepEqual([format, shown * 2, caption], ["png", width, undefined]);
  // Bug fixed in #289: in a full graph the names were drawn on top of each other.
  for (let at = 0; at < 150; at++) await writeFile(path.join(project, `filler-${at}.md`), `# Filler ${at}\n`);
  await page.keyboard.press("Escape"); await expect(page.locator(".dialog-backdrop")).toHaveCount(0);
  await menu("Linked mentions…"); await dialog.getByRole("button", { name: "Vault graph", exact: true }).click();
  const graph = dialog.getByRole("group", { name: "Vault graph" });
  await expect(graph.getByRole("button", { name: "filler-0.md", exact: true })).toBeVisible();
  await expect(graph).toHaveAttribute("aria-busy", "false");
  const names = await graphNames(graph);
  assert.ok(names.drawn.length > 12, "a full graph still names its notes");
  assert.deepEqual(names.covered, [], "no name lies over another");
  console.log(JSON.stringify({ passed: ["wiki aliases and heading navigation", "visible ambiguity", "tag search", "linked mentions", "lazy graph", "LaTeX pictures beside the file", "MediaWiki pictures beside the file", "property preview and undo", "explicit make-ready", "non-destructive asset report", "maintained Markdown checks", "reusable templates", "real citeproc DOCX and PDF", "copied OKF bundle", "original bytes unchanged", "mixed line endings preserve exact body and undo", "cyclic YAML properties do not crash", "lazy project export with draft ordering, one bibliography, one letterhead, and chapter-local assets", "no outbound renderer requests"], artifacts: qa, exports: output }, null, 2));
} catch (error) {
  await page.screenshot({ path: path.join(qa, "failure.png") });
  await writeFile(path.join(qa, "failure.txt"), String(error) + "\n" + await page.locator("body").innerText());
  throw error;
} finally { await closeElectron(application); }
