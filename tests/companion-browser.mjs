import { chromium, expect } from "playwright/test";
import { preview } from "vite";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { strFromU8, unzipSync } from "fflate";
import { conflictCopy, copiesOf } from "../shared/sync-conflicts.mjs";
import { createTranslator } from "../shared/i18n.mjs";
import { publicPageProblems } from "../scripts/check-public-page.mjs";

// Intent: a phone opens the public page, keeps it offline, reads, searches and edits notes, boards and Bases there, brings
// changes back without overwriting anything, and sends nothing of the vault anywhere. At phone size, on the built page.
// Run after `npm run build`, or set OMARKIE_COMPANION_URL to run it against a published address.
// OMARKIE_QA_DIR adds light/dark, English/Spanish screenshots.
const scratch = await mkdtemp(path.join(os.tmpdir(), "omarkie-companion-")), vault = path.join(scratch, "field-vault");
const pixel = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const board = { nodes: [
  { id: "a", type: "text", text: "Count the puffins at dusk", x: 0, y: 0, width: 260, height: 120 },
  { id: "b", type: "file", file: "logs/Harbor log.md", x: 320, y: 0, width: 320, height: 240 },
], edges: [{ id: "e", fromNode: "a", toNode: "b" }] };
const vaultFiles = {
  // The remote picture is what a note could use to call out: the page must never fetch it.
  "index.md": "# Field index\n\nStart at the harbor.\n\n![Harbor](photos/harbor.png)\n\n![Tracker](https://pictures.example/harbor-note.png)\n",
  "logs/Harbor log.md": "# Harbor log\n\nThe keeper counted forty-two gulls.\n",
  "photos/harbor.png": pixel,
  "boards/tides.canvas": JSON.stringify(board, null, "\t"),
  "plan.base": "views:\n  - type: table\n    name: Every note\n    order:\n      - file.name\n",
  ".obsidian/app.json": "{}",
  ".stversions/index~20240101-101010.md": "# Old index\n",
};
for (const [name, content] of Object.entries(vaultFiles)) {
  await mkdir(path.dirname(path.join(vault, name)), { recursive: true });
  await writeFile(path.join(vault, name), content);
}
const qa = process.env.OMARKIE_QA_DIR, live = process.env.OMARKIE_COMPANION_URL;
// The publication runs this same scan only after a merge: a build it refuses would leave the public page on its old version.
if (!live) assert.deepEqual(publicPageProblems(fileURLToPath(new URL("../dist", import.meta.url))), []);
const server = live ? null : await preview({ preview: { host: "127.0.0.1", port: 0 } });
const url = live ?? server.resolvedUrls.local[0];
const phone = { viewport: { width: 412, height: 860 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const en = createTranslator("en"), treeLabel = en("文件树");
const labels = { companion: "Phone companion", empty: "No vault on this device yet.", importFolder: "Import folder…" };

async function openCompanion(page, label = labels.companion) {
  await page.getByRole("button", { name: label, exact: true }).tap();
  return page.getByRole("dialog", { name: label });
}
async function importVault(page, words) {
  await expect(page.locator(".document-editor:not([hidden])")).toBeVisible();
  const dialog = await openCompanion(page, words.companion);
  await expect(dialog.getByRole("status")).toHaveText(words.empty);
  const chooser = page.waitForEvent("filechooser");
  await dialog.getByRole("button", { name: words.importFolder, exact: true }).tap();
  await (await chooser).setFiles(vault);
  await expect(dialog.locator("dl")).toContainText("field-vault");
  return dialog;
}
// Phone width: the file list is a drawer over the page.
async function files(page, label = treeLabel) {
  const switcher = page.locator(".sidebar-switcher");
  if (!await switcher.isVisible()) await page.getByRole("button", { name: /^(Show\/hide sidebar|Mostrar u ocultar barra lateral)$/ }).tap();
  await switcher.tap();
  await page.getByRole("menuitemradio", { name: label, exact: true }).tap();
  return page.getByRole("tree");
}
async function search(page, words, result) {
  await files(page);
  await page.getByRole("button", { name: "Search folder contents", exact: true }).tap();
  const dialog = page.getByRole("dialog", { name: "Search Folder Contents" });
  await dialog.getByRole("textbox").fill(words);
  await dialog.getByRole("button", { name: result }).tap();
}

let browser, page;
const requests = [], failed = [], sockets = [], errors = [];
try {
  browser = await chromium.launch({ executablePath: process.env.OMARKIE_BROWSER_EXECUTABLE });
  const context = await browser.newContext({ ...phone, locale: "en-US", acceptDownloads: true });
  // The service worker's own requests are recorded here too.
  context.on("request", request => requests.push({ method: request.method(), url: request.url(), body: request.postData() ?? "" }));
  context.on("requestfailed", request => failed.push([request.url(), request.failure()?.errorText]));
  const open = async () => {
    const opened = await context.newPage();
    opened.on("pageerror", error => errors.push(error.message));
    opened.on("websocket", socket => sockets.push(socket.url()));
    await opened.goto(url);
    return opened;
  };
  const active = () => page.locator(".document-editor:not([hidden])");
  page = await open();
  // The first visit downloads the whole app before the page counts as ready to go offline.
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 180_000 }).toBe(true);

  let dialog = await importVault(page, labels);
  // A trial tap fails when something covers the message, as the dialog did on a phone.
  await dialog.getByText("Import finished: notes 2, boards 1, Bases 1, pictures 1, other files skipped 2.").tap({ trial: true });
  await dialog.locator(".dialog-heading > button").tap();
  await expect(dialog).toBeHidden();

  // Read a note: its own picture shows, a remote one is refused.
  await (await files(page)).getByRole("button", { name: "index.md", exact: true }).tap();
  // The note has the phone's whole width: the file list it was picked from and the outline are out of its way.
  await active().getByRole("heading", { name: "Field index" }).tap({ trial: true });
  await expect.poll(() => active().evaluate(note => note.getBoundingClientRect().width)).toBe(phone.viewport.width);
  await expect.poll(() => active().locator("img").first().evaluate(image => image.complete && image.naturalWidth > 0), { message: "imported photo decodes from this device" }).toBe(true);
  // Even a picture address the app itself lets through is stopped by the page's own policy.
  assert.equal(await page.evaluate(() => new Promise(resolve => {
    const image = new Image(); image.onload = () => resolve("loaded"); image.onerror = () => resolve("blocked"); image.src = "https://pictures.example/direct.png";
  })), "blocked");

  // Everything from here on is offline: the vault is read, searched and edited without a connection.
  await context.setOffline(true);
  await search(page, "gulls", /forty-two gulls/);
  await expect(active().getByRole("heading", { name: "Harbor log" })).toBeVisible();
  await page.locator(".source-toggle").tap();
  const editor = active().locator(".cm-content");
  await editor.tap();
  await editor.press("ControlOrMeta+End");
  await page.keyboard.insertText("The keeper saw a seal.\n");
  await page.keyboard.press("ControlOrMeta+S");
  await expect(page.locator(".title-edited")).toHaveCount(0);
  // Closed and opened again, the note shows the saved text, not the text it was first opened with.
  await page.keyboard.press("ControlOrMeta+W");
  await search(page, "seal", /saw a seal/);
  await expect(active()).toContainText("The keeper saw a seal.");

  // A board: search finds its card, a new card is written into the file.
  await search(page, "puffins", /puffins/);
  const boardDialog = page.locator(".canvas-backdrop");
  await expect(boardDialog.getByText("Count the puffins at dusk")).toBeVisible();
  await expect(boardDialog.locator(".canvas-file")).toContainText("saw a seal");
  await expect(boardDialog.locator(".react-flow__minimap"), "the overview has no room beside the tools on a phone").toBeHidden();
  await boardDialog.getByRole("button", { name: "Text card", exact: true }).tap();
  await boardDialog.getByRole("textbox", { name: "Card text" }).fill("Ask about the lamp oil");
  await boardDialog.getByRole("button", { name: "Close board", exact: true }).tap();
  await expect(boardDialog).toHaveCount(0);

  // A Base: its table lists the notes, and an edit to its source redraws it.
  await (await files(page)).getByRole("button", { name: "plan.base", exact: true }).tap();
  const base = page.getByRole("dialog", { name: "plan", exact: true });
  await expect(base.locator(".base-surface")).toContainText("Harbor log");
  await expect(base.locator(".base-surface")).toContainText("index");
  await base.getByRole("button", { name: "Edit source", exact: true }).tap();
  const source = base.getByRole("textbox", { name: "Base source" }), filtered = vaultFiles["plan.base"] + "    filters: file.inFolder(\"logs\")\n";
  await source.fill("views: [");
  await expect(base.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  await source.fill(filtered);
  await base.getByRole("button", { name: "Save", exact: true }).tap();
  await expect(base.locator(".base-surface")).toContainText("Harbor log");
  await expect(base.locator(".base-surface")).not.toContainText("index");
  await base.locator(".dialog-heading > button").tap();

  // The phone hides the tab, then kills it: the hide alone must have stored the draft.
  await search(page, "seal", /saw a seal/);
  if (!await editor.isVisible()) await page.locator(".source-toggle").tap();
  await editor.tap();
  await editor.press("ControlOrMeta+End");
  await page.keyboard.insertText("Unsaved line before suspend.\n");
  await expect(editor).toContainText("Unsaved line before suspend.");
  const stored = await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
    return localStorage.getItem("omarkie-session-v1");
  });
  assert.match(stored, /Unsaved line before suspend\./);
  await page.close();

  page = await open();
  await expect(active()).toContainText("Unsaved line before suspend.");
  await expect.poll(async () => (await (await files(page)).locator(".tree-entry").allTextContents()).sort(), { message: "the vault reopens offline" }).toEqual(["Harbor log.md", "index.md", "logs", "plan.base"]);
  await page.keyboard.press("ControlOrMeta+S");
  await expect(page.locator(".title-edited")).toHaveCount(0);

  // Bringing the changes back: a zip whose files arrive beside the originals.
  await page.getByRole("button", { name: "Show/hide sidebar", exact: true }).tap();
  dialog = await openCompanion(page);
  await expect(dialog.locator("dl")).toContainText("Changed, not exported3");
  const download = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Export changes", exact: true }).tap();
  const archive = unzipSync(new Uint8Array(await readFile(await (await download).path())));
  const back = Object.fromEntries(Object.keys(archive).map(entry => {
    assert.equal(vaultFiles[entry], undefined, `${entry} would overwrite the desktop's file`);
    const copy = conflictCopy(path.basename(entry));
    assert.equal(copy?.origin, "companion", entry);
    return [path.join(path.dirname(entry), copy.base), strFromU8(archive[entry])];
  }));
  assert.deepEqual(Object.keys(back).sort(), ["boards/tides.canvas", "logs/Harbor log.md", "plan.base"], "exactly the changed files leave");
  assert.equal(back["logs/Harbor log.md"], vaultFiles["logs/Harbor log.md"] + "The keeper saw a seal.\nUnsaved line before suspend.\n");
  assert.equal(back["plan.base"], filtered);
  const edited = JSON.parse(back["boards/tides.canvas"]);
  assert.deepEqual(edited.nodes.slice(0, 2), board.nodes, "the board's own cards stay as they were");
  assert.deepEqual(edited.nodes.slice(2).map(node => node.text), ["Ask about the lamp oil"]);
  assert.deepEqual(edited.edges, board.edges);
  for (const [entry, bytes] of Object.entries(archive)) await writeFile(path.join(vault, entry), bytes);
  for (const [name, content] of Object.entries(vaultFiles)) assert.deepEqual(await readFile(path.join(vault, name)), Buffer.from(content), `${name} is untouched after unzipping`);
  const note = Object.keys(archive).find(entry => entry.startsWith("logs/"));
  assert.equal(copiesOf("logs/Harbor log.md", ["logs/Harbor log.md", note].map(entry => ({ path: entry, name: path.basename(entry) }))).length, 1, "the desktop offers to compare the copy");
  await expect(dialog.locator("dl")).toContainText("Changed, not exported0");
  await expect(dialog.getByRole("button", { name: "Export again", exact: true })).toBeEnabled();

  await dialog.getByRole("button", { name: "Remove from this device", exact: true }).tap();
  await expect(dialog.getByRole("alert")).toHaveText("Remove this vault from this device?");
  await dialog.getByRole("button", { name: "Remove", exact: true }).tap();
  await expect(dialog.getByRole("status")).toHaveText([labels.empty, "Removed the vault from this device."]);
  await page.keyboard.press("Escape");
  await page.reload();
  // No phantom mount: the folder is gone, the open note comes back as an unsaved draft with its text.
  await expect(active()).toContainText("Unsaved line before suspend.");
  await expect((await files(page)).getByRole("button")).toHaveCount(0);

  // The whole record, service worker included: plain downloads of this site's own files, naming nothing of the vault.
  // The browser lists the probe picture above too, as stopped by the policy ("csp") before any connection.
  const probe = "https://pictures.example/direct.png";
  assert.deepEqual(failed.filter(([address]) => !address.startsWith(url)), [[probe, "csp"]]);
  const outside = requests.filter(request => request.url !== probe && !/^(?:blob|data):/.test(request.url) && (request.method !== "GET" || request.body || !request.url.startsWith(url)));
  assert.deepEqual(outside, [], "the page never uploads or calls out");
  assert.deepEqual(sockets, []);
  const ownWords = /field-vault|harbor|gulls|seal\b|puffins|tides|plan\.base|lamp oil/i;
  assert.deepEqual(requests.map(request => decodeURIComponent(request.url)).filter(address => address !== probe && !address.startsWith("data:") && ownWords.test(address)), [], "no request names a note, a file or its text");
  assert.ok(requests.length > 100, "the record covers the page and its offline copy");
  assert.deepEqual(errors, []);
  await context.close();

  if (qa) {
    await mkdir(qa, { recursive: true });
    for (const entry of Object.keys(archive)) await rm(path.join(vault, entry));
    for (const [locale, scheme, words] of [
      ["en-US", "light", labels], ["en-US", "dark", labels],
      ["es-ES", "light", { companion: "Acompañante del móvil", empty: "Aún no hay ninguna bóveda en este dispositivo.", importFolder: "Importar carpeta…" }],
      ["es-ES", "dark", { companion: "Acompañante del móvil", empty: "Aún no hay ninguna bóveda en este dispositivo.", importFolder: "Importar carpeta…" }],
    ]) {
      const shots = await browser.newContext({ locale, ...phone }), shot = await shots.newPage();
      await shots.addInitScript(theme => localStorage.setItem("omarkie-theme", theme), scheme);
      await shot.goto(url);
      await expect(shot.locator("html")).toHaveAttribute("data-theme", scheme);
      const name = view => path.join(qa, `companion-${view}-${locale.slice(0, 2)}-${scheme}.png`), tr = createTranslator(locale.slice(0, 2));
      const close = dialog => dialog.locator(".dialog-heading > button").tap();
      const dialog = await importVault(shot, words);
      await shot.screenshot({ path: name("dialog") });
      await close(dialog);
      const tree = await files(shot, tr("文件树"));
      await shot.screenshot({ path: name("files") });
      await tree.getByRole("button", { name: "plan.base", exact: true }).tap();
      await expect(shot.locator(".base-surface")).toContainText("Harbor log");
      await shot.screenshot({ path: name("base") });
      await shot.locator(".base-edit").tap();
      await shot.screenshot({ path: name("base-source") });
      await close(shot.getByRole("dialog", { name: "plan", exact: true }));
      await (await files(shot, tr("文件树"))).getByRole("button", { name: "index.md", exact: true }).tap();
      await expect(shot.getByRole("heading", { name: "Field index" })).toBeVisible();
      await shot.screenshot({ path: name("note") });
      await files(shot, tr("文件树"));
      await shot.getByRole("button", { name: tr("搜索文件夹内容…").replace(/…$/, ""), exact: true }).tap();
      await shot.getByRole("dialog").getByRole("textbox").fill("puffins");
      await expect(shot.getByRole("dialog").getByRole("button", { name: /puffins/ })).toBeVisible();
      await shot.screenshot({ path: name("search") });
      await shot.getByRole("dialog").getByRole("button", { name: /puffins/ }).tap();
      await expect(shot.locator(".canvas-backdrop").getByText("Count the puffins at dusk")).toBeVisible();
      await shot.screenshot({ path: name("board") });
      await shots.close();
    }
  }
  console.log("Companion: offline note, board and Base edits, search, suspend-safe draft, conflict-copy export and clean removal checked at phone size; no outbound requests");
} catch (error) {
  console.error({ errors, page: await page?.locator("body").innerText().then(text => text.slice(0, 600)).catch(() => "closed") });
  throw error;
} finally {
  try { await browser?.close(); }
  finally { await server?.close(); await rm(scratch, { recursive: true, force: true }); }
}
