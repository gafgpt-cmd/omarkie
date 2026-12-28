import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, rename, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import electron from "electron";
import sharp from "sharp";
import { expect } from "playwright/test";
import { desktopElectron as launch } from "./desktop-launch.mjs";
import { decode } from "@toon-format/toon";
import { closeElectron, headlessArguments, isolatedEnvironment, menuCommand } from "./desktop-window.mjs";
import { diagramReading, pdfReading } from "./pdf-reading.mjs";
import { GlassService } from "../electron/glass-service.mjs";
import { cardFields } from "../shared/glass-cards.mjs";
import { stickerFields } from "../src/glass/sticker-model.ts";

const exec = promisify(execFile);
const home = await mkdtemp(path.join(os.tmpdir(), "omarkie-glass-export-"));
const vault = path.join(home, "vault"), file = path.join(vault, "practice.md");
const heading = "Retrieval practice", first = "Recall the answer before looking it up.", second = "Leave a day before your next review.";
const source = `# ${heading}\n\n${first}\n\n${second}\n`;
await mkdir(vault, { recursive: true });
await writeFile(file, source, "utf8");
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
await writeFile(path.join(vault, "dot.png"), png);
const record = { id: "fixture", path: file, name: "practice.md", content: source, savedContent: source, diskHash: createHash("sha256").update(source).digest("hex"), lineEnding: "\n" };
await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, activeId: record.id, folder: vault, documents: [record] }), "utf8");
const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: "en" });
delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;
const qa = process.env.OMARKIE_QA_DIR;
if (qa) await mkdir(qa, { recursive: true });
const entry = fileURLToPath(new URL("../electron/omarkie-axi.mjs", import.meta.url));
async function axi(...args) {
  const { stdout } = await exec(electron, [entry, ...args], { cwd: vault, env: { ...env, ELECTRON_RUN_AS_NODE: "1" }, timeout: 20_000 });
  return decode(stdout);
}
async function checksums(root) {
  const result = new Map();
  async function walk(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      if (entry.name === ".omarkie") continue;
      if (entry.isDirectory()) await walk(file);
      else result.set(path.relative(root, file), createHash("sha256").update(await readFile(file)).digest("hex"));
    }
  }
  await walk(root);
  return result;
}

const seed = await new GlassService({ root: vault, appData: home, device: "fixture" }).open();
const anchorOf = (block, line) => ({ landmarks: [{ kind: "block", block, headings: [heading], line }] });
await seed.request({ action: "add", note: "practice.md", magnet: "m-sticky", fields: { kind: "sticky", text: "Steep = close contours", color: "yellow", x: 0, y: 0, w: 232, h: 168, folded: false, anchor: anchorOf(first, 3) } });
await seed.request({ action: "add", note: "practice.md", magnet: "m-card", fields: { ...cardFields({ kind: "card", card: "ai", title: "Spacing", question: "When to review?", answer: "After a day.", folded: false }), anchor: anchorOf(second, 5) } });
await seed.request({ action: "add", note: "practice.md", magnet: "m-star", fields: stickerFields({ kind: "sticker", sticker: "star", anchor: anchorOf(first, 3), x: 12, y: -8, w: 72, h: 72, rotate: 0 }) });
await seed.request({ action: "add", note: "practice.md", magnet: "m-photo", fields: { anchor: anchorOf(second, 5), w: 120 }, image: { base64: png.toString("base64"), name: "dot.png", displayBase64: png.toString("base64"), wrap: "left" } });
await seed.close();
// A synced folder from another person: same layout under .omarkie/share.
await mkdir(path.join(vault, ".omarkie", "share", "glass"), { recursive: true });
const own = await readdir(path.join(vault, ".omarkie", "glass"));
const journal = own.find(name => name.endsWith(".jsonl"));
assert.ok(journal, "own journal exists for the shared fixture");
const sharedJournal = path.join(vault, ".omarkie", "share", "glass", journal);
const sharedBytes = await readFile(path.join(vault, ".omarkie", "glass", journal));
await writeFile(sharedJournal, sharedBytes);
await writeFile(path.join(vault, ".omarkie", "share", "notes.jsonl"), await readFile(path.join(vault, ".omarkie", "notes.jsonl")));
const before = await checksums(vault);
await mkdir(path.join(home, "themes"));
await writeFile(path.join(home, "themes", "ember.css"), ":root{--bg-color:#221d1a;--text-color:#e8dcd2;--primary-color:#ff9e64}#write{color:#e8dcd2;background:#221d1a}#write h1{color:#fff3e8;border-bottom:2px solid #ff9e64}.md-fences{background:#2f2824!important;color:#ffd7b8}");

const out = path.join(home, "out");
await mkdir(out, { recursive: true });
const app = await launch.launch({ args: [process.cwd(), ...headlessArguments], env });
try {
  const page = await app.firstWindow(), errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const rich = page.locator(".document-editor:not([hidden]) .rich-document");
  const key = name => page.getByRole("button", { name, exact: true });
  async function resize(width) {
    await app.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0].setContentSize(width, 900), width);
    await expect.poll(() => page.evaluate(() => [innerWidth, innerHeight])).toEqual([width, 900]);
  }
  async function shot(name) { if (qa) await page.screenshot({ path: path.join(qa, `g18-${name}.png`) }); }
  async function display(name, on) {
    await key("Display").click();
    const item = page.getByRole("menuitemcheckbox", { name, exact: true });
    const checked = (await item.getAttribute("aria-checked")) === "true";
    if (checked !== on) await item.click();
    if (checked === on) await page.keyboard.press("Escape");
  }
  async function learning(on) {
    if (process.platform === "linux") return display("Layers", on);
    const button = key("Layers");
    if ((await button.getAttribute("aria-pressed")) !== String(on)) await button.click();
  }
  async function openExport() {
    await key("File").click();
    await page.getByRole("menuitem", { name: "Export…", exact: true }).click();
    const dialog = page.locator('.utility-dialog[aria-label="Export options"]');
    await expect(dialog).toBeVisible();
    return dialog;
  }
  async function chooseMode(dialog, name) {
    await dialog.getByRole("radio", { name }).check();
  }
  async function saveNext(filePath) {
    await app.evaluate(({ dialog }, filePath) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath }); }, filePath);
  }
  async function savePdf(route, name) {
    const pdf = path.join(out, `${name}.pdf`);
    await saveNext(pdf);
    if (route === "Export PDF…") {
      await key("File").click();
      await page.getByRole("menuitem", { name: route, exact: true }).click();
    } else {
      const dialog = await openExport();
      await dialog.getByLabel("Format").selectOption("pdf");
      await chooseMode(dialog, route);
      await dialog.getByRole("button", { name: "Export", exact: true }).click();
    }
    await expect.poll(async () => (await readFile(pdf).catch(() => Buffer.alloc(0))).length).toBeGreaterThan(1000);
    await expect(page.locator("body")).not.toHaveClass(/\bprinting\b/);
    return pdf;
  }
  // Read from the rendered pages: margins, page and text each take their colour from a different rule.
  async function readsEasily(theme, route, paper) {
    await paperReadsEasily(`${theme}, ${route}`, await savePdf(route, `${theme}-${route}`.replace(/\W+/g, "-")), paper);
  }
  async function paperReadsEasily(route, pdf, paper, least = 3) {
    for (const [index, { edge, words }] of (await pdfReading(pdf)).entries()) {
      const place = `${route}, page ${index + 1}`;
      assert.deepEqual(edge, [paper], `${place}: one paper colour to the edges`);
      assert.ok(words.some(word => word.back === paper), `${place}: the text sits on that paper`);
      assert.deepEqual(words.filter(word => word.contrast < least).map(word => `${word.text} ${word.contrast.toFixed(2)}`), [], `${place}: every word stands out from what is behind it`);
    }
  }
  // Intent: a file exported for white paper while a dark theme is on draws its diagrams in colours that read well there.
  // 4.5 and 3 are the WCAG AA contrasts for text and for lines that carry meaning.
  async function diagramReadsEasily(route, picture) {
    const { words, arrow, through } = await diagramReading(picture), found = JSON.stringify({ words, arrow, through });
    assert.ok(words.every(contrast => contrast >= 4.5), `${route}: every word in the diagram stands out from what is behind it ${found}`);
    assert.ok(arrow >= 3, `${route}: the diagram's arrow stands out from the paper ${found}`);
    assert.equal(through, 1, `${route}: the arrow does not show through its label ${found}`);
  }
  async function saveAs(name, start) {
    const target = path.join(out, name);
    await saveNext(target);
    await start();
    await expect.poll(async () => (await readFile(target).catch(() => Buffer.alloc(0))).length, { timeout: 30_000 }).toBeGreaterThan(1000);
    await expect(page.locator("body")).not.toHaveClass(/\bprinting\b/);
    return target;
  }
  const appMenu = id => app.evaluate(({ Menu }, id) => Menu.getApplicationMenu().getMenuItemById(id).click(), id);
  // Intent: a converted diagram has no caption, since the writer wrote none; screen readers still hear what the picture is.
  const uncaptioned = (route, text) => assert.doesNotMatch(text, /流程图|Diagram/, `${route}: the diagram has no caption the writer did not write`);
  async function wordDiagram(docx) {
    const media = `${docx}-media`;
    const { stdout } = await exec("pandoc", [docx, "--to=html", `--extract-media=${media}`]);
    uncaptioned(path.basename(docx), stdout.replace(/<[^>]+>/g, ""));
    assert.match(stdout, /<img\s[^>]*alt="Diagram"/, `${path.basename(docx)}: the diagram is described for screen readers`);
    const pictures = (await readdir(media, { recursive: true })).filter(name => name.endsWith(".png"));
    assert.equal(pictures.length, 1, `${path.basename(docx)}: one picture, the diagram`);
    return path.join(media, pictures[0]);
  }
  async function openNext(folder) {
    await app.evaluate(({ dialog }, folder) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] }); }, folder);
  }
  async function sharedCardsClearSource(shared) {
    await expect.poll(() => shared.evaluateAll(cards => {
      const blocks = [...document.querySelectorAll(".document-editor:not([hidden]) .rich-document > [data-cid]")]
        .map(block => block.getBoundingClientRect());
      return cards.every(card => {
        const box = card.getBoundingClientRect();
        return blocks.every(block => box.left >= block.right || box.right <= block.left || box.top >= block.bottom || box.bottom <= block.top);
      });
    }), { message: "Shared Glass cards must not cover the source text" }).toBe(true);
  }

  await page.reload();
  await expect(rich.getByRole("heading", { name: heading, exact: true })).toBeVisible();
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
  await resize(1440);
  await learning(true);
  await expect(rich).toHaveAttribute("contenteditable", "false");

  await display("Show shared glass", true);
  const shared = page.locator(".shared-glass-card");
  await expect(shared.first()).toBeVisible();
  assert.ok(await shared.count() >= 3, "every shared magnet with an anchor is a card");
  assert.equal(await shared.locator("input,textarea,[contenteditable='true']").count(), 0, "shared glass is read-only");
  const sharedText = await shared.first().innerText();
  assert.match(sharedText, /Shared · read-only/);
  await sharedCardsClearSource(shared);
  const spacing = shared.filter({ hasText: "Spacing" });
  await expect(spacing).toHaveCount(1);
  const sharedToggle = page.locator(".shared-glass-layer summary");
  await sharedToggle.click();
  await expect(spacing).toBeHidden();
  await sharedToggle.click();
  await spacing.getByRole("button", { name: "Jump to source" }).click();
  await expect(page.locator(".rich-document").getByText(second, { exact: true })).toBeInViewport();

  const exportDialog = await openExport();
  const cheatsheetMode = exportDialog.getByRole("radio", { name: "Cheatsheet" });
  const topEdges = async () => [(await exportDialog.boundingBox()).y, (await cheatsheetMode.boundingBox()).y];
  const initialEdges = await topEdges();
  await expect(page.locator(".glass-export-order")).toHaveCount(0, { message: "order list only appears for cheatsheets" });
  await chooseMode(page.locator(".utility-dialog"), "Cheatsheet");
  assert.deepEqual(await topEdges(), initialEdges, "GT-04: choosing a mode doesn't move the dialog or its radios");
  const orderList = page.locator(".glass-export-order li");
  await expect(orderList).toHaveCount(4);
  const arrowSizes = await orderList.locator("button").evaluateAll(buttons => buttons.map(button => [button.offsetWidth, button.offsetHeight]));
  assert.ok(arrowSizes.length > 0 && arrowSizes.every(([width, height]) => width >= 24 && height >= 24), "GS-31: export move targets are at least 24 px");
  const titles = () => page.locator(".glass-export-order li > span:not(.glass-export-grip)").allInnerTexts();
  const [a, b] = await titles();
  await orderList.nth(1).getByRole("button", { name: "Move up" }).click();
  const afterOrder = await titles();
  assert.equal(afterOrder[0], b, "drag/arrow reorder changes the cheatsheet order");
  assert.equal(afterOrder[1], a);

  const cheatsheet = path.join(out, "practice-cheatsheet.md");
  await saveNext(cheatsheet);
  await page.locator(".utility-dialog").getByRole("button", { name: "Export", exact: true }).click();
  await expect(page.locator(".utility-dialog").getByRole("alert")).toContainText("Glass exported:");
  assert.deepEqual(await topEdges(), initialEdges, "GT-04: export completion doesn't move the dialog or its radios");
  await expect.poll(async () => readFile(cheatsheet, "utf8").catch(() => "")).toContain("# practice — Cheatsheet");
  const sheet = await readFile(cheatsheet, "utf8");
  const orderInFile = [...sheet.matchAll(/^## \d+\. (.+)$/gm)].map(match => match[1].replace(/\[\^\d+\]$/, "").trim());
  assert.equal(orderInFile[0], afterOrder[0].trim(), "file follows the dialog order");
  assert.match(sheet, /^\[\^\d+\]: practice\.md:\d+/m, "sources kept");
  await page.keyboard.press("Escape");

  for (const [mode, name, marker] of [
    ["Page and glass", "practice-flat.md", /\[!NOTE\]/],
    ["Glass handout", "practice-handout.md", /Glass handout/],
    ["Page only", "practice-page.md", /^# Retrieval practice/],
  ]) {
    await openExport();
    await chooseMode(page.locator(".utility-dialog"), mode);
    const target = path.join(out, name);
    await saveNext(target);
    await page.locator(".utility-dialog").getByRole("button", { name: "Export", exact: true }).click();
    await expect(page.locator(".utility-dialog").getByRole("alert")).toContainText("Glass exported:");
    const text = await readFile(target, "utf8");
    assert.match(text, marker);
    if (mode === "Page and glass") {
      assert.match(text, /!\[Star sticker\]\(<practice-flat\.assets\/sticker-[^>]+\.svg>\)/);
      assert.match(text, /!\[dot\.png\]\(<practice-flat\.assets\/dot\.png>\)/);
    }
    await page.keyboard.press("Escape");
  }

  // On Linux and Windows the PDF is a print of the window, so the dialog, its shade and the tool tray can land on the page.
  // The tray and the shade carry no words: the fixture fills only the top of one page, so any mark near its foot is one of them.
  const tray = page.locator("[data-glass-tray]");
  async function drawing(on) {
    if (process.platform === "linux") await display("Draw", on);
    else if ((await tray.count() > 0) !== on) { await rich.click({ position: { x: 4, y: 4 } }); await page.keyboard.press("g"); }
    await expect(tray).toHaveCount(on ? 1 : 0);
  }
  await drawing(true);
  const sticky = "Steep = close contours";
  for (const [route, name, words, absent] of [
    ["Page only", "practice-page", [heading, first, second], [sticky]],
    ["Page and glass", "practice-flat", [heading, first, second, sticky, "Spacing"], []],
    ["Glass handout", "practice-handout", [sticky, "Spacing"], [heading]],
    ["Export PDF…", "practice-menu", [heading, first, second], [sticky]],
  ]) {
    const pdf = await savePdf(route, name);
    await expect(page.locator(".utility-dialog")).toHaveCount(0);
    const { stdout: text } = await exec("pdftotext", [pdf, "-"]);
    for (const word of words) assert.ok(text.includes(word), `${route}: the PDF holds "${word}"\n${text}`);
    for (const word of [...absent, "Export options", "Import glass bundle"]) assert.ok(!text.includes(word), `${route}: the PDF leaves out "${word}"\n${text}`);
    await exec("pdftoppm", ["-r", "72", "-png", "-singlefile", pdf, path.join(out, name)]);
    const picture = sharp(path.join(out, `${name}.png`)), { width, height } = await picture.metadata(), top = Math.round(height * .84);
    const { channels } = await sharp(await picture.extract({ left: 0, top, width, height: height - top }).toBuffer()).stats();
    assert.ok(channels.every(({ min, max }) => min === max), `${route}: nothing is drawn at the foot of the page (${JSON.stringify(channels.map(({ min, max }) => [min, max]))})`);
  }
  await drawing(false);

  // Bundle export and re-import restore the magnets into a fresh note journal.
  const bundleRoot = path.join(home, "bundle-out");
  await mkdir(bundleRoot);
  await openExport();
  await chooseMode(page.locator(".utility-dialog"), "Glass bundle");
  await openNext(bundleRoot);
  await page.locator(".utility-dialog").getByRole("button", { name: "Export", exact: true }).click();
  await expect(page.locator(".utility-dialog").getByRole("alert")).toContainText("Glass exported:");
  const bundle = path.join(bundleRoot, "practice");
  assert.equal((await readdir(bundle)).includes(".omarkie"), true);
  await page.keyboard.press("Escape");
  const journalPath = path.join(vault, ".omarkie", "glass", journal);
  await rename(journalPath, `${journalPath}.before-import`);
  await openExport();
  await openNext(bundle);
  await page.locator(".utility-dialog").getByRole("button", { name: "Import glass bundle…" }).click();
  await expect(page.locator(".utility-dialog").getByRole("alert")).toContainText("Glass bundle imported:");
  await page.keyboard.press("Escape");
  const restored = await readFile(journalPath, "utf8");
  assert.equal(new Set([...restored.matchAll(/"magnetId":"([^"]+)"/g)].map(match => match[1])).size, 4, "bundle import rebuilds the missing journal");
  const afterImport = await axi("glass", "list", "--note", "practice.md", "--vault", vault);
  assert.equal(afterImport.magnets.length, 4, "bundle import restores every magnet");

  assert.deepEqual(await readFile(sharedJournal), sharedBytes, "showing, folding and jumping from shared glass never writes to it");

  // Flattened Markdown renders in the app preview with its relative images resolved.
  await openNext(path.join(out, "practice-flat.md"));
  await page.keyboard.press("Control+o");
  await expect(page.locator(".document-editor:not([hidden]) .rich-document")).toContainText("Steep = close contours");
  const previewImages = page.locator(".document-editor:not([hidden]) .rich-document img");
  await expect(previewImages.first()).toBeVisible();
  await expect.poll(() => previewImages.first().evaluate(image => image.complete && image.naturalWidth > 0)).toBe(true);
  await shot("flat-preview-1440-light");

  // Baselines: export dialog and shared layer, light/dark at both widths.
  // The app saves its session a moment after the copy opens; written before that save lands, the session below is lost to it.
  await expect.poll(async () => JSON.parse(await readFile(path.join(home, "session.json"), "utf8")).activeId).not.toBe(record.id);
  await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, activeId: record.id, folder: vault, documents: [record] }), "utf8");
  await page.reload();
  await expect(rich.getByRole("heading", { name: heading, exact: true })).toBeVisible();
  await expect(page.locator(".document-editor:not([hidden]) .rich-document")).not.toContainText("Note Steep = close contours");
  for (const [theme, width] of [["light", 1440], ["omarchy-dark", 1440], ["light", 720], ["omarchy-dark", 720]]) {
    await page.evaluate(theme => localStorage.setItem("omarkie-theme", theme), theme);
    await page.reload();
    await expect(rich.getByRole("heading", { name: heading, exact: true })).toBeVisible();
    await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
    await resize(width);
    await learning(true);
    if ((await page.locator(".shared-glass-layer").count()) === 0) await display("Show shared glass", true);
    await expect(page.locator(".shared-glass-card").first()).toBeVisible();
    await sharedCardsClearSource(shared);
    await shot(`shared-${theme}-${width}`);
    await openExport();
    await chooseMode(page.locator(".utility-dialog"), "Cheatsheet");
    await expect(page.locator(".glass-export-order li").first()).toBeVisible();
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await shot(`dialog-${theme}-${width}`);
  }

  // The last theme above is dark, and so is the custom one below: their PDFs are for paper.
  await page.keyboard.press("Escape");
  await expect(page.locator(".utility-dialog")).toHaveCount(0);
  for (const [route, paper] of [["Page and glass", "#ffffff"], ["Glass handout", "#fbf7ee"]]) await readsEasily("omarchy-dark", route, paper);

  const outside = await checksums(vault);
  for (const [name, digest] of before) {
    if (name === "practice.md" || name === ".obsidian/app.json") assert.equal(outside.get(name) ?? digest, digest, `vault file unchanged: ${name}`);
  }
  // A note with no glass offers the page alone, and says why.
  await writeFile(path.join(vault, "plain.md"), "# Plain\n\nNo glass here, but a [link](https://example.com), a ==mark== and `code`.\n\n> [!WARNING]\n> A callout.\n\n```js\nconst label = \"next\"; // later, 2 TODO\nlet days = 7;\n```\n\n```mermaid\nflowchart LR\n  A[Read] -->|a day later| B[Recall]\n```\n");
  await openNext(path.join(vault, "plain.md"));
  await page.keyboard.press("Control+o");
  await expect(rich.getByRole("heading", { name: "Plain", exact: true })).toBeVisible();
  const plain = await openExport();
  await expect(plain).toContainText("This note has no glass yet: only the page can be exported.");
  await expect(plain.getByRole("radio", { name: "Page only" })).toBeChecked();
  await expect(plain.getByRole("radio", { name: "Cheatsheet" })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(page.locator(".utility-dialog")).toHaveCount(0);
  const diagram = rich.locator(".mermaid-block svg");
  await expect(diagram).toBeVisible();
  const onScreen = () => rich.evaluate(note => [getComputedStyle(document.body).backgroundColor, getComputedStyle(note.querySelector("h1")).color, getComputedStyle(note.querySelector(".mermaid-block svg .nodeLabel, .mermaid-block svg text")).fill]);
  const screen = await onScreen();
  await readsEasily("omarchy-dark", "Export PDF…", "#ffffff");
  await diagramReadsEasily("omarchy-dark, Word", await wordDiagram(await saveAs("omarchy-dark.docx", () => appMenu("docx"))));
  await diagramReadsEasily("omarchy-dark, picture in the Light theme", await saveAs("omarchy-dark.png", async () => {
    await appMenu("image-export");
    const image = page.getByRole("dialog", { name: "Export image" });
    await image.getByLabel("Theme", { exact: true }).selectOption("light");
    await image.getByRole("button", { name: "Export", exact: true }).click();
  }));
  await menuCommand(page, "Document tools…");
  const tools = page.getByRole("dialog", { name: "Document tools", exact: true });
  await tools.getByRole("button", { name: "Writing and export", exact: true }).click();
  await tools.getByLabel("Letterhead name", { exact: true }).fill("Example Organization");
  await tools.getByLabel("Letterhead details", { exact: true }).fill("Document service");
  const toolExport = name => tools.getByRole("button", { name, exact: true }).click();
  await diagramReadsEasily("omarchy-dark, letterhead Word", await wordDiagram(await saveAs("letterhead.docx", () => toolExport("Export letterhead DOCX"))));
  await diagramReadsEasily("omarchy-dark, project Word", await wordDiagram(await saveAs("project.docx", () => toolExport("Export project as DOCX"))));
  for (const [route, name, button] of [["omarchy-dark, letterhead PDF", "letterhead", "Export letterhead PDF"], ["omarchy-dark, project PDF", "project", "Export project as PDF"]]) {
    const pdf = await saveAs(`${name}.pdf`, () => toolExport(button));
    await paperReadsEasily(route, pdf, "#ffffff", 4.5);
    uncaptioned(route, (await exec("pdftotext", [pdf, "-"])).stdout);
    await exec("pdfimages", ["-png", pdf, path.join(out, name)]);
    await diagramReadsEasily(route, path.join(out, `${name}-000.png`));
  }
  await page.keyboard.press("Escape");
  await expect(tools).toBeHidden();
  assert.deepEqual(await onScreen(), screen, "the note on screen keeps the dark theme's colours");
  await page.evaluate(() => localStorage.setItem("omarkie-theme", "custom:ember.css"));
  await page.reload();
  await expect(rich.getByRole("heading", { name: "Plain", exact: true })).toBeVisible();
  await expect(rich.getByRole("heading", { name: "Plain", exact: true })).toHaveCSS("color", "rgb(255, 243, 232)");
  await expect(diagram).toBeVisible();
  await readsEasily("custom", "Export PDF…", "#ffffff");
  await diagramReadsEasily("custom, Word", await wordDiagram(await saveAs("custom.docx", () => appMenu("docx"))));

  assert.deepEqual(errors, [], "no page errors");
  console.log(JSON.stringify({ passed: ["shared-layer", "cheatsheet-order", "page", "flat", "handout", "pdf", "pdf-dark-theme", "diagrams-dark-theme", "bundle-round-trip", "baselines"], errors }, null, 2));
} finally {
  await closeElectron(app);
}

await import("./axi-glass-import-desktop.mjs");
