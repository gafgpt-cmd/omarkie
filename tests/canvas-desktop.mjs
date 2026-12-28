import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmod, mkdir, mkdtemp, readFile, rename, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect } from "playwright/test";
import { desktopElectron as launch } from "./desktop-launch.mjs";
import { holdBoard } from "./board-gate.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";
import { parseCanvas } from "../shared/json-canvas.mjs";
import { clipKey } from "../shared/papercut.mjs";

// Synthetic ES/CA course module; no real notes or patients.
const passage = "La cirugía de hombro y clavícula distal es la indicación principal.";
const note = `# Mòdul 3 · Bloqueig interescalènic\n\n## Indicaciones\n\n${passage}\n\n## Evidència\n\nEl bloqueig redueix el dolor postoperatori durant 24 hores.\n`;
const board = {
  nodes: [
    { id: "group1", type: "group", x: -40, y: -60, width: 760, height: 400, label: "Plan" },
    { id: "text1", type: "text", x: 0, y: 0, width: 260, height: 140, text: "**Repaso** antes del examen\n\n" + Array.from({ length: 12 }, (_, index) => `Paragraph ${index + 1} remains readable in a small card.`).join("\n\n") },
    { id: "file1", type: "file", x: 320, y: 0, width: 360, height: 280, file: "Cursos/Mòdul 3.md", subpath: "#Evidència" },
    { id: "link1", type: "link", x: 0, y: 420, width: 300, height: 120, url: "https://example.invalid/guia" },
  ],
  edges: [{ id: "edge1", fromNode: "text1", fromSide: "right", toNode: "file1", toSide: "left" }],
};
const qa = process.env.OMARKIE_QA_DIR;
if (qa) await mkdir(qa, { recursive: true });

async function run(language, steps) {
  const catalog = JSON.parse(await readFile(new URL(`../shared/locales/${language}.json`, import.meta.url), "utf8"));
  const L = (key, args = {}) => (catalog[key] ?? key).replace(/{{(\w+)}}/g, (_, name) => args[name]);
  const home = await mkdtemp(path.join(os.tmpdir(), `omarkie-canvas-${language}-`));
  const vault = path.join(home, "vault"), notePath = path.join(vault, "Cursos", "Mòdul 3.md"), boardPath = path.join(vault, "Boards", "Mapa.canvas");
  await mkdir(path.dirname(notePath), { recursive: true });
  await mkdir(path.dirname(boardPath), { recursive: true });
  await writeFile(notePath, note);
  await writeFile(boardPath, `${JSON.stringify(board, null, "\t")}\n`);
  const record = { id: "fixture", path: notePath, name: "Mòdul 3.md", content: note, savedContent: note, diskHash: createHash("sha256").update(note).digest("hex"), lineEnding: "\n" };
  await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, activeId: record.id, folder: vault, documents: [record] }), "utf8");
  const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: language });
  delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;
  const app = await launch.launch({ args: [process.cwd(), ...headlessArguments], env, timeout: 30_000 });
  const network = [], errors = [];
  try {
    const page = await app.firstWindow();
    page.on("pageerror", error => errors.push(error.message));
    page.on("request", request => { if (/^https?:/.test(request.url())) network.push(request.url()); });
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
    const rich = page.locator(".document-editor:not([hidden]) .rich-document");
    await expect(rich.getByRole("heading", { name: "Mòdul 3 · Bloqueig interescalènic", exact: true })).toBeVisible({ timeout: 30_000 });
    const ui = {
      app, page, rich, L, vault, boardPath, notePath,
      dialog: page.getByRole("dialog", { name: "Mapa.canvas", exact: true }),
      node: id => page.locator(`.react-flow__node[data-id="${id}"]`),
      disk: async () => JSON.parse(await readFile(boardPath, "utf8")),
      capture: async name => { if (qa) await page.screenshot({ path: path.join(qa, `canvas-${language}-${name}.png`) }); },
      async display(item, role = "menuitem") {
        await page.getByRole("button", { name: L("显示"), exact: true }).click();
        await page.getByRole(role, { name: L(item), exact: true }).click();
      },
      async theme(theme) {
        await page.keyboard.press("Control+,");
        const preferences = page.getByRole("dialog", { name: L("偏好设置"), exact: true });
        await expect(preferences).toBeVisible();
        await preferences.getByRole("combobox", { name: L("主题"), exact: true }).selectOption(theme);
        await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe(theme);
        await preferences.getByRole("button", { name: L("关闭{{title}}", { title: L("偏好设置") }), exact: true }).click();
      },
      async selectPassage() {
        await rich.getByText(passage, { exact: true }).selectText();
        await page.keyboard.press("Alt+Enter");
        const popup = page.getByRole("group", { name: L("选区操作"), exact: true });
        await expect(popup).toBeVisible();
        return popup;
      },
      async pickMapa() {
        const picker = page.getByRole("dialog", { name: L("All boards"), exact: true });
        await picker.locator(".canvas-new").click();
        const name = picker.getByRole("textbox", { name: L("New board name"), exact: true });
        await expect(name).toBeFocused();
        assert.deepEqual(await name.evaluate(input => {
          const style = getComputedStyle(input);
          return [style.outlineStyle, style.outlineWidth, style.fontFamily === getComputedStyle(document.documentElement).fontFamily];
        }), ["solid", "2px", true], "D17/D18/GS14: Canvas name uses the theme focus ring and font");
        await expect(picker).toBeVisible();
        const primary = picker.getByRole("button", { name: L("New board"), exact: true });
        assert.deepEqual(await primary.evaluate(button => {
          const style = getComputedStyle(button);
          return [style.borderRadius, style.paddingInlineStart, style.fontFamily === getComputedStyle(document.documentElement).fontFamily];
        }), ["4px", "18px", true], "D18: New board uses shared primary action spacing and theme font");
        await picker.getByRole("button", { name: /^Mapa/ }).click();
        await expect(ui.dialog).toBeVisible();
      },
      async openMapa() { await ui.display("Canvas…"); await ui.pickMapa(); },
      async settle() { await expect(ui.dialog.locator(".board-status")).toHaveText(L("Saved"), { timeout: 10_000 }); },
    };
    await ui.display("Layers", "menuitemcheckbox");
    await steps(ui);
    assert.deepEqual(network, [], `canvas stays offline, saw ${network.join(", ")}`);
    assert.deepEqual(errors, [], `renderer errors: ${errors.join(" | ")}`);
  } finally {
    await closeElectron(app);
  }
}

await run("en", async ({ app, page, L, dialog, node, disk, capture, theme, selectPassage, openMapa, settle, boardPath, notePath }) => {
  await openMapa();
  await page.evaluate(await readFile(new URL("../node_modules/axe-core/axe.min.js", import.meta.url), "utf8") + "\n;undefined");
  assert.deepEqual(await page.evaluate(async () => (await window.axe.run({ runOnly: ["landmark-no-duplicate-banner"] })).violations.flatMap(issue => issue.nodes.map(node => node.target))), []);
  await expect(node("file1")).toContainText("El bloqueig redueix el dolor postoperatori durant 24 hores.");
  await expect(node("link1")).toContainText("https://example.invalid/guia");
  await expect(node("text1").locator("strong")).toHaveText("Repaso");
  async function labelClearsHeader() {
    await expect.poll(() => dialog.locator(".canvas-group-label").evaluate(label => {
      const box = label.getBoundingClientRect();
      return label.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
    }), { message: "D22: the Canvas group title is visible and not covered by the header" }).toBe(true);
  }
  await labelClearsHeader();
  await dialog.getByRole("button", { name: L("Fit board to view"), exact: true }).click();
  await labelClearsHeader();
  const scroll = node("text1").locator(".canvas-markdown");
  await scroll.focus();
  await page.keyboard.press("End");
  await expect.poll(() => scroll.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
  assert.equal((await disk()).nodes.find(item => item.id === "text1").y, board.nodes.find(item => item.id === "text1").y, "scrolling text does not move its card");
  await page.getByRole("button", { name: L("Close board"), exact: true }).click();
  await expect(dialog).toBeHidden();

  // Clip the selected words; the last board reopens with the snapshot in view.
  const popup = await selectPassage();
  await capture("selection-light");
  await popup.locator("[data-send-to-menu]").click();
  await popup.getByRole("menuitem", { name: L("A board you pick"), exact: true }).click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText(L("Clip added to the board."), { exact: true })).toBeVisible();
  await settle();
  let saved = await disk();
  const clip = saved.nodes.find(item => item[clipKey]);
  assert.ok(clip, "clip saved with its source");
  assert.deepEqual(clip[clipKey], { file: "Cursos/Mòdul 3.md", quote: passage, line: 5, heading: "Indicaciones" });
  assert.match(clip.text, /^> La cirugía de hombro/);

  // Keyboard: focus, select, move across the grid, undo one step.
  await node(clip.id).focus();
  await page.keyboard.press("Enter");
  await expect(node(clip.id)).toHaveClass(/selected/);
  await expect(page.getByRole("textbox", { name: L("Card text") })).toHaveCount(0);
  await page.keyboard.press("ArrowRight");
  await settle();
  assert.equal((await disk()).nodes.find(item => item.id === clip.id).x, clip.x + 20, "arrow moves one grid step");
  await page.keyboard.press("Control+z");
  await settle();
  assert.equal((await disk()).nodes.find(item => item.id === clip.id).x, clip.x, "undo puts it back");
  for (let step = 0; step < 6; step++) await page.keyboard.press("Shift+ArrowDown");
  await settle();
  const placed = (await disk()).nodes.find(item => item.id === clip.id);
  assert.equal(placed.y, clip.y + 6 * 80);

  // The move leaves the card past the bottom of the view; DOM scroll-into-view does not pan the board, so the
  // pointer could land on the pane. 0 fits the board from the keyboard; click once the card is the hit target.
  await page.keyboard.press("0");
  const hits = (id, x, y) => node(id).evaluate((card, [x, y]) => { const box = card.getBoundingClientRect(); return card.contains(document.elementFromPoint(box.left + x, box.top + y)); }, [x, y]);
  await expect.poll(async () => await hits(clip.id, 12, 8) && await hits("file1", 12, 8), { message: "the moved card and the evidence card are in view" }).toBe(true);

  // Connect the evidence card, then group both.
  await node(clip.id).click({ position: { x: 12, y: 8 } });
  await node("file1").click({ position: { x: 12, y: 8 }, modifiers: ["Shift"] });
  await page.keyboard.press("Control+l");
  await page.keyboard.press("Control+g");
  const label = page.getByRole("textbox", { name: L("Group name") });
  await expect(label).toBeFocused();
  await label.fill("Evidencia");
  await page.keyboard.press("Enter");
  await settle();
  saved = await disk();
  assert.ok(saved.edges.some(edge => edge.fromNode === clip.id && edge.toNode === "file1"), "evidence connected");
  const grouped = saved.nodes.find(item => item.type === "group" && item.label === "Evidencia");
  assert.ok(grouped && grouped.x <= placed.x && grouped.y <= 0, "group wraps clip and evidence");
  assert.ok(saved.nodes.indexOf(grouped) < saved.nodes.findIndex(item => item.id === clip.id), "group sits below its cards");
  await dialog.getByRole("button", { name: L("Fit board to view"), exact: true }).click();
  await capture("board-light");

  // External edits: a clean board follows the disk; a dirty one keeps the user's work.
  const outside = await disk();
  outside.nodes.push({ id: "ext1", type: "text", x: 800, y: 0, width: 200, height: 100, text: "Nota externa" });
  await writeFile(boardPath, JSON.stringify(outside, null, "\t"));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(node("ext1")).toContainText("Nota externa");
  outside.nodes.find(item => item.id === "ext1").text = "Otra app";
  await writeFile(boardPath, JSON.stringify(outside, null, "\t"));
  // Enter on the focused clip selects it; it must not open the editor of the group selected before.
  await node(clip.id).focus();
  await page.keyboard.press("Enter");
  await expect(node(clip.id)).toHaveClass(/selected/);
  for (const editor of ["Card text", "Group name"]) await expect(dialog.getByRole("textbox", { name: L(editor), exact: true })).toHaveCount(0);
  await page.keyboard.press("ArrowLeft");
  await expect(dialog.getByRole("alert").filter({ hasText: L("The board changed on disk. Your edits are kept.") })).toBeVisible({ timeout: 10_000 });
  await capture("conflict-light");
  await dialog.getByRole("button", { name: L("Keep my version"), exact: true }).click();
  await settle();
  saved = await disk();
  assert.equal(saved.nodes.find(item => item.id === "ext1").text, "Nota externa");
  assert.equal(saved.nodes.find(item => item.id === clip.id).x, clip.x - 20);

  // A slow disk: a reread that began before a save answers after it. The newer board and its Undo stay.
  const focusWindow = () => page.evaluate(() => window.dispatchEvent(new Event("focus")));
  const shownX = () => node(clip.id).evaluate(card => new DOMMatrix(card.style.transform).e);
  const savedX = async () => (await disk()).nodes.find(item => item.id === clip.id).x;
  const banner = dialog.getByRole("alert").filter({ hasText: L("The board changed on disk. Your edits are kept.") });
  const x = clip.x - 20;
  await node(clip.id).focus();
  const late = await holdBoard(app, page, "read");
  await focusWindow();
  await late.held();
  await page.keyboard.press("ArrowRight");
  await expect.poll(savedX).toBe(x + 20);
  await settle();
  await late.release();
  assert.equal(await shownX(), x + 20, "a reread from before the save does not bring the older board back");
  await expect(dialog.getByText(L("Reloaded the board from disk."), { exact: true })).toHaveCount(0);
  await page.keyboard.press("Control+z");
  await expect.poll(savedX, { message: "Undo still works after the late reread" }).toBe(x);
  assert.equal(await shownX(), x);
  await settle();

  // The reread sees the board's own save before that save reports back: not a change from outside.
  const during = await holdBoard(app, page, "read", { at: "start" }), saving = await holdBoard(app, page, "save");
  await focusWindow();
  await during.held();
  await page.keyboard.press("ArrowRight");
  await saving.held();
  await during.release();
  await expect(banner, "the board's own save is not a change from outside").toHaveCount(0);
  await saving.release();
  await settle();
  await page.keyboard.press("Control+z");
  await expect.poll(savedX).toBe(x);
  await settle();

  // Load disk version is still reading when the reader picks Keep my version: the last choice stands.
  const other = await disk();
  other.nodes.find(item => item.id === "ext1").text = "Tercera app";
  await writeFile(boardPath, JSON.stringify(other, null, "\t"));
  await page.keyboard.press("ArrowRight");
  await expect(banner).toBeVisible({ timeout: 10_000 });
  const loading = await holdBoard(app, page, "read");
  await dialog.getByRole("button", { name: L("Load disk version"), exact: true }).click();
  await loading.held();
  await dialog.getByRole("button", { name: L("Keep my version"), exact: true }).click();
  await expect.poll(savedX).toBe(x + 20);
  await settle();
  await loading.release();
  assert.equal(await shownX(), x + 20, "the kept version is not replaced by the disk version asked for before it");
  await node(clip.id).focus();
  await page.keyboard.press("Control+z");
  await expect.poll(savedX).toBe(x);
  await settle();

  // Jump to source closes the board and lands the editor on the passage.
  await node(clip.id).getByRole("button", { name: L("Jump to source"), exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(() => page.evaluate(() => getSelection()?.anchorNode?.parentElement?.closest("p")?.textContent ?? "")).toContain("La cirugía de hombro");

  // Reopen: the board is restored; a note edit updates the live card, never the snapshot.
  await openMapa();
  await expect(node(clip.id)).toContainText(passage);
  const frozen = (await disk()).nodes.find(item => item.id === clip.id);
  await writeFile(notePath, note.replace("24 hores", "12 a 24 hores").replace("hombro", "hombro derecho"));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(node("file1")).toContainText("12 a 24 hores");
  await expect(node(clip.id)).toContainText(L("Source moved"));
  await expect(node(clip.id)).toContainText(passage);
  assert.deepEqual((await disk()).nodes.find(item => item.id === clip.id), frozen);
  await node(clip.id).getByRole("button", { name: L("Jump to source"), exact: true }).click();
  await expect(dialog.getByText(L("The source passage moved or changed. The snapshot is kept as clipped."))).toBeVisible();
  await expect(dialog).toBeVisible();

  await page.getByRole("button", { name: L("Close board"), exact: true }).click();
  await theme("dark");
  await openMapa();
  await dialog.getByRole("button", { name: L("Fit board to view"), exact: true }).click();
  await capture("board-dark");

  // Tutor: only on request, only the selected clips, previewed first.
  await expect(page.getByRole("complementary", { name: L("Tutor"), exact: true })).toHaveCount(0);
  await node(clip.id).click({ position: { x: 12, y: 8 } });
  await node("text1").click({ modifiers: ["Shift"] });
  await dialog.getByRole("button", { name: L("Ask Tutor"), exact: true }).click();
  const preview = page.getByRole("dialog", { name: L("Context sent to Tutor"), exact: true });
  await expect(preview.locator("pre")).toContainText(passage);
  await expect(preview.locator("pre")).not.toContainText("Repaso");
  await capture("tutor-preview-dark");
  await preview.getByRole("button", { name: L("Cancel"), exact: true }).click();
  await expect(preview).toBeHidden();
  await dialog.getByRole("button", { name: L("Ask Tutor"), exact: true }).click();
  await preview.getByRole("button", { name: L("Open in Tutor"), exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("complementary", { name: L("Tutor"), exact: true })).toBeVisible();

  const final = await readFile(boardPath, "utf8");
  const reopened = parseCanvas(final);
  assert.equal(reopened.editable, true);
  assert.deepEqual(reopened.issues, []);
  assert.ok(!/tutor/i.test(final), "no Tutor state in the board file");
});

await run("es", async ({ page, L, dialog, capture, theme, selectPassage, pickMapa, display }) => {
  await expect(page.locator("[data-view=board]")).toBeVisible();
  await page.getByRole("button", { name: L("显示"), exact: true }).click();
  await page.getByRole("menuitem", { name: "Canvas…", exact: true }).click();
  await pickMapa();
  await capture("board-light");
  await page.getByRole("button", { name: L("Close board"), exact: true }).click();
  const popup = await selectPassage();
  await popup.locator("[data-send-to-menu]").click();
  await expect(popup.getByRole("menuitem", { name: L("A board you pick"), exact: true })).toBeVisible();
  await expect(popup.getByRole("menuitem", { name: L("Heading"), exact: true })).toBeVisible();
  await capture("selection-light");
  await page.keyboard.press("Escape");
  await theme("dark");
  await display("Canvas…");
  await pickMapa();
  await capture("board-dark");
  await page.getByRole("button", { name: L("Close board"), exact: true }).click();
  const darkPopup = await selectPassage();
  await capture("selection-dark");
  await darkPopup.locator("[data-send-to-menu]").click();
  await darkPopup.getByRole("menuitem", { name: L("Heading"), exact: true }).click();
  await expect(dialog.locator(".react-flow__node-file").filter({ hasText: "Indicaciones" })).toHaveCount(1);
  await capture("heading-card-dark");
});
// Live study workflow (2026-12-04): each step pins a defect found by hand on the running board.
await run("en", async ({ page, L, dialog, node, disk, pickMapa, display, vault }) => {
  // Live pass 2 (2026-12-10): an empty board says how to start, has no empty overview box, and a card
  // added at the edge of the view lands whole inside it, clear of the toolbar, controls and overview.
  await display("Canvas…");
  const picker = page.getByRole("dialog", { name: L("All boards"), exact: true });
  await picker.locator(".canvas-new").click();
  await picker.getByRole("textbox", { name: L("New board name"), exact: true }).fill("Vacío");
  await picker.getByRole("button", { name: L("New board"), exact: true }).click();
  const empty = page.getByRole("dialog", { name: "Vacío.canvas", exact: true });
  await expect(empty.getByText(L("Double-click the board or press Ctrl+Enter to add a card."), { exact: true })).toBeVisible();
  await expect(empty.locator(".react-flow__minimap")).toHaveCount(0);
  const box = async selector => empty.locator(selector).boundingBox();
  const pane = await box(".react-flow__pane"), tools = await box(".canvas-toolbar:not(.canvas-powers)"), zoom = await box(".react-flow__controls");
  const textbox = empty.getByRole("textbox", { name: L("Card text") });
  const overlaps = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
  const added = [];
  for (const [text, x, y] of [["Arriba", pane.x + 20, tools.y + tools.height + 12], ["Abajo", zoom.x + zoom.width + 10, pane.y + pane.height - 20], ["Esquina", pane.x + pane.width - 245, pane.y + pane.height - 20]]) {
    await page.mouse.dblclick(x, y);
    await textbox.fill(text);
    const card = await empty.locator(".react-flow__node:has(textarea)").boundingBox();
    await textbox.press("Control+Enter");
    assert.ok(card.x >= pane.x && card.y >= pane.y && card.x + card.width <= pane.x + pane.width && card.y + card.height <= pane.y + pane.height, `${text}: the new card is inside the view`);
    for (const tool of [tools, zoom, ...added]) assert.ok(!overlaps(card, tool), `${text}: the new card clears the board tools and other cards`);
    if (text === "Arriba") assert.ok(card.x - pane.x < 60 && card.y - (tools.y + tools.height) < 60, "the first card stays by the pointer, the view does not jump");
    added.push(card);
    const overview = await box(".react-flow__minimap");
    if (overview) added.push(overview);
  }
  await expect(empty.getByText(L("Double-click the board or press Ctrl+Enter to add a card."), { exact: true })).toHaveCount(0);
  await expect(empty.locator(".react-flow__minimap")).toHaveCount(1);
  // + and - zoom from the keyboard; 0 fits the board.
  const scale = () => empty.locator(".react-flow__viewport").evaluate(element => new DOMMatrix(element.style.transform).a);
  await empty.locator(".canvas-shell").focus();
  const start = await scale();
  await page.keyboard.press("+");
  await expect.poll(scale).toBeGreaterThan(start);
  await page.keyboard.press("-");
  await page.keyboard.press("-");
  await expect.poll(scale).toBeLessThan(start);
  await page.keyboard.press("0");
  // docs/canvas.md: Fit keeps cards clear of the tools and Scraps, so it may stop just short of full size. One net step out is 0.83.
  await expect.poll(scale).toBeGreaterThan(0.9);
  await expect.poll(async () => JSON.parse(await readFile(`${vault}/Vacío.canvas`, "utf8")).nodes.length).toBe(3);
  await empty.getByRole("button", { name: L("Close board"), exact: true }).click();
  await expect(empty).toBeHidden();

  await display("Canvas…");
  await pickMapa();
  await dialog.getByRole("button", { name: L("Fit board to view"), exact: true }).click();
  const editor = dialog.getByRole("textbox", { name: L("Card text") });
  const byText = async text => (await disk()).nodes.find(item => item.text === text);
  const viewport = () => dialog.locator(".react-flow__viewport").evaluate(element => element.style.transform);
  const center = async locator => { const box = await locator.boundingBox(); return { x: box.x + box.width / 2, y: box.y + box.height / 2 }; };

  // New cards added in a row land side by side, never stacked on each other or on old cards.
  for (const text of ["Propofol", "Ketamina"]) {
    await dialog.getByRole("button", { name: L("Text card"), exact: true }).click();
    await editor.fill(text);
    await editor.press("Control+Enter");
  }
  await expect.poll(() => byText("Ketamina")).toBeTruthy();
  const cards = (await disk()).nodes.filter(item => item.type !== "group");
  assert.equal(cards.filter((a, i) => cards.some((b, j) => i < j && a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height)).length, 0, "new cards do not overlap");

  // A new card left empty is dropped and leaves no undo step behind.
  await dialog.getByRole("button", { name: L("Text card"), exact: true }).click();
  await editor.press("Escape");
  await expect(editor).toHaveCount(0);
  await expect.poll(async () => (await disk()).nodes.length).toBe(board.nodes.length + 2);
  await dialog.getByRole("button", { name: L("Undo"), exact: true }).click();
  await expect.poll(() => byText("Ketamina")).toBeFalsy();
  await dialog.getByRole("button", { name: L("Redo"), exact: true }).click();
  await expect.poll(() => byText("Ketamina")).toBeTruthy();

  // Double-click on empty board adds a card at the pointer.
  const spot = await dialog.locator(".react-flow__pane").evaluate(pane => {
    const box = pane.getBoundingClientRect();
    for (let y = box.top + 80; y < box.bottom - 80; y += 40) for (let x = box.left + 80; x < box.right - 240; x += 40)
      if (document.elementFromPoint(x, y) === pane) return { x, y };
    return null;
  });
  assert.ok(spot, "the board shows empty space");
  await page.mouse.dblclick(spot.x, spot.y);
  await editor.fill("Doble clic");
  await editor.press("Control+Enter");
  await expect.poll(() => byText("Doble clic")).toBeTruthy();
  // This view is full: the card goes just outside it and the view pans only enough to show it, clear of the toolbar.
  {
    const card = await node((await byText("Doble clic")).id).boundingBox(), pane = await dialog.locator(".react-flow__pane").boundingBox();
    const bar = await dialog.locator(".canvas-toolbar:not(.canvas-powers)").boundingBox();
    assert.ok(card.x >= pane.x && card.y >= pane.y && card.x + card.width <= pane.x + pane.width && card.y + card.height <= pane.y + pane.height, "the double-clicked card is fully in view");
    assert.ok(card.y >= bar.y + bar.height || card.x >= bar.x + bar.width, "the double-clicked card is clear of the toolbar");
  }

  // A link dropped on the body of a card connects, not only on its small handle.
  const from = await byText("Propofol"), to = await byText("Ketamina");
  await node(from.id).hover();
  const handle = await center(node(from.id).locator('.react-flow__handle[data-handleid="right"]'));
  const target = await center(node(to.id));
  await page.mouse.move(handle.x, handle.y);
  await page.mouse.down();
  await page.mouse.move(target.x, target.y, { steps: 12 });
  await page.mouse.up();
  await expect.poll(async () => (await disk()).edges.find(edge => edge.fromNode === from.id && edge.toNode === to.id)).toBeTruthy();
  const link = (await disk()).edges.find(edge => edge.fromNode === from.id && edge.toNode === to.id);

  // Links take a label: double-click edits it; Enter on a selected link edits it too, Escape cancels.
  const path = dialog.locator(`.react-flow__edge[data-id="${link.id}"] .react-flow__edge-path`);
  const middle = () => path.evaluate(line => { const m = line.getScreenCTM(), p = line.getPointAtLength(line.getTotalLength() / 2); return { x: p.x * m.a + m.e, y: p.y * m.d + m.f }; });
  let mid = await middle();
  await page.mouse.dblclick(mid.x, mid.y);
  const label = dialog.getByRole("textbox", { name: L("Label text"), exact: true });
  await label.fill("inhibe");
  await label.press("Enter");
  await expect.poll(async () => (await disk()).edges.find(edge => edge.id === link.id).label).toBe("inhibe");
  mid = await middle();
  await page.mouse.click(mid.x, mid.y);
  await page.keyboard.press("Enter");
  await label.fill("otro");
  await label.press("Escape");
  await expect(label).toHaveCount(0);
  assert.equal((await disk()).edges.find(edge => edge.id === link.id).label, "inhibe", "Escape keeps the label");

  // Wheel over a short card zooms the board; a long card still scrolls its own text.
  const before = await viewport();
  const short = await center(node(from.id));
  await page.mouse.move(short.x, short.y);
  await page.mouse.wheel(0, -200);
  await expect.poll(viewport).not.toBe(before);
  const scroll = node("text1").locator(".canvas-markdown");
  await expect(scroll).toHaveClass(/nowheel/);
  // Fit is queued for a later frame: measure the card only once the zoomed view has moved.
  const zoomed = await viewport();
  await dialog.getByRole("button", { name: L("Fit board to view"), exact: true }).click();
  await expect.poll(viewport).not.toBe(zoomed);
  const long = await center(scroll);
  await page.mouse.move(long.x, long.y);
  await page.mouse.wheel(0, 200);
  await expect.poll(() => scroll.evaluate(element => element.scrollTop)).toBeGreaterThan(0);

  // Escape lets go of the selection and keeps focus on the board; the next Escape closes it.
  await node(from.id).click({ position: { x: 12, y: 8 } });
  await expect(node(from.id)).toHaveClass(/selected/);
  await page.keyboard.press("Escape");
  await expect(dialog.locator(".react-flow__node.selected")).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});
// Nothing typed on a board is lost, whichever way the board is left.
await run("en", async ({ app, page, L, dialog, disk, openMapa, display, vault, boardPath }) => {
  const editor = dialog.getByRole("textbox", { name: L("Card text") });
  const close = dialog.getByRole("button", { name: L("Close board"), exact: true });
  const has = async text => (await disk()).nodes.some(item => item.text === text);
  // A card left in its open text box: nothing has committed or saved it yet.
  const type = async text => {
    await dialog.getByRole("button", { name: L("Text card"), exact: true }).click();
    await editor.fill(text);
  };
  // Electron draws window.confirm itself, out of the test's reach: stand in for it and record what was asked.
  await page.evaluate(() => { window.asked = []; window.answer = false; window.confirm = message => { window.asked.push(message); return window.answer; }; });
  const asked = () => page.evaluate(() => window.asked);
  const answer = value => page.evaluate(next => { window.answer = next; }, value);

  await openMapa();

  // A drawn sketch is only dropped after asking, and Escape never takes the board with it.
  await dialog.locator('[data-board-tool="sketch"]').click();
  const sketch = page.getByRole("dialog", { name: L("Sketch card"), exact: true });
  await expect(sketch.locator(".excalidraw canvas").first()).toBeVisible({ timeout: 20_000 });
  const area = await sketch.locator(".canvas-sketch-area").boundingBox();
  await sketch.getByRole("radio", { name: "Rectangle" }).check({ force: true });
  await page.mouse.move(area.x + area.width * 0.4, area.y + area.height * 0.4);
  await page.mouse.down();
  await page.mouse.move(area.x + area.width * 0.6, area.y + area.height * 0.6, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => { await page.keyboard.press("Escape"); return (await asked()).length; }).toBe(1);
  assert.equal((await asked())[0], L("Discard this sketch?"));
  await expect(sketch).toBeVisible();
  await answer(true);
  await sketch.getByRole("button", { name: L("Cancel"), exact: true }).click();
  await expect(sketch).toHaveCount(0);
  await expect(dialog).toBeVisible();

  // The first save refused is the one closing makes: the board stays and says why, and only the next close asks.
  // A new card saves by itself; what is then typed into it is not written until the board is left.
  const held = dialog.locator("[data-board-held]");
  const count = async () => (await asked()).length;
  const boardFolder = path.dirname(boardPath);
  const refusedOnClose = async (text, disturb) => {
    const cards = (await disk()).nodes.length;
    await dialog.getByRole("button", { name: L("Text card"), exact: true }).click();
    await expect.poll(async () => (await disk()).nodes.length).toBe(cards + 1);
    await editor.fill(text);
    await disturb();
    await answer(false);
    const before = await count();
    await close.click();
    await expect(held).toHaveText(L("Your board changes are not saved yet. Close again to discard them."));
    assert.equal(await count(), before);
    await close.click();
    await expect.poll(count).toBe(before + 1);
    await expect(dialog).toBeVisible();
    return before;
  };

  // The board file renamed, then changed, by someone else.
  for (const [text, disturb] of [
    ["Renamed away", () => rename(boardPath, `${boardPath}.moved`)],
    ["Changed outside", async () => writeFile(boardPath, `${JSON.stringify({ ...await disk(), edges: [] }, null, "\t")}\n`)],
  ]) {
    const before = await refusedOnClose(text, disturb);
    await expect(dialog.locator(".canvas-conflict")).toBeVisible();
    await answer(true);
    await close.click();
    await expect(dialog).toBeHidden();
    assert.equal(await count(), before + 2);
    if (text === "Renamed away") await rename(`${boardPath}.moved`, boardPath);
    await openMapa();
  }

  // A disk that refuses the write; once it can write again, closing saves without asking.
  try {
    const before = await refusedOnClose("Refused by the disk", () => chmod(boardFolder, 0o500));
    await chmod(boardFolder, 0o700);
    await close.click();
    await expect(dialog).toBeHidden();
    assert.equal(await count(), before + 1);
    assert.equal(await has("Refused by the disk"), true);

    // A save that had already failed by itself: the first close asks at once, and refusing keeps the board.
    await openMapa();
    await chmod(boardFolder, 0o500);
    await answer(false);
    await dialog.getByRole("button", { name: L("Text card"), exact: true }).click();
    await expect(dialog.locator(".board-warning")).toContainText("EACCES");
    await editor.fill("Typed after the refusal");
    await close.click();
    await expect.poll(count).toBe(before + 2);
    await expect(dialog).toBeVisible();
    await expect(held).toHaveCount(0);
  } finally { await chmod(boardFolder, 0o700); }
  await close.click();
  await expect(dialog).toBeHidden();

  // Closing the side tile writes the card being typed first.
  const side = page.locator("aside[data-side-tile]");
  await expect.poll(async () => {
    if (await side.getAttribute("data-side-tile", { timeout: 500 }).catch(() => null) !== "board") await page.keyboard.press("Control+Alt+s");
    return side.getAttribute("data-side-tile", { timeout: 500 }).catch(() => null);
  }).toBe("board");
  // The side tile holds the note's own board.
  const own = page.getByRole("dialog", { name: "Mòdul 3.canvas", exact: true });
  await expect(own).toBeVisible();
  await own.getByRole("button", { name: L("Text card"), exact: true }).click();
  await own.getByRole("textbox", { name: L("Card text") }).fill("Typed in the side tile");
  await side.getByRole("button", { name: L("Close side tile"), exact: true }).click();
  await expect(side).toHaveCount(0);
  await expect.poll(async () => JSON.parse(await readFile(path.join(vault, "Cursos", "Mòdul 3.canvas"), "utf8")).nodes.some(item => item.text === "Typed in the side tile")).toBe(true);

  // Opening another folder writes it too.
  const other = path.join(path.dirname(vault), "other");
  await mkdir(other);
  await app.evaluate(({ dialog: native }, folder) => { native.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] }); }, other);
  await openMapa();
  await type("Typed before the folder switch");
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("app:command", { action: "folder" }));
  await expect.poll(() => has("Typed before the folder switch")).toBe(true);
  await expect(dialog).toBeHidden();

  // Quitting writes it before the window goes. A board of the folder now open.
  const picker = page.getByRole("dialog", { name: L("All boards"), exact: true });
  await expect.poll(async () => { if (!await picker.isVisible()) await display("Canvas…").catch(() => {}); return picker.isVisible(); }).toBe(true);
  await picker.locator(".canvas-new").click();
  await picker.getByRole("textbox", { name: L("New board name"), exact: true }).fill("Last");
  await picker.getByRole("button", { name: L("New board"), exact: true }).click();
  const last = page.getByRole("dialog", { name: "Last.canvas", exact: true });
  await last.getByRole("button", { name: L("Text card"), exact: true }).click();
  await last.getByRole("textbox", { name: L("Card text") }).fill("Typed just before quitting");
  const gone = page.waitForEvent("close");
  await app.evaluate(({ BrowserWindow }) => { setImmediate(() => BrowserWindow.getAllWindows()[0].close()); });
  await gone;
  assert.ok(JSON.parse(await readFile(path.join(other, "Last.canvas"), "utf8")).nodes.some(item => item.text === "Typed just before quitting"), "the card typed as the window closed is on disk");
});
// Cards that show what they hold and lead somewhere, and a board that follows its note.
await run("en", async ({ app, page, L, dialog, node, disk, pickMapa, vault, boardPath, notePath }) => {
  const gif = Buffer.from("R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==", "base64");
  await writeFile(path.join(vault, "Cursos", "scan.gif"), gif);
  // A JPEG takes another path through the note renderer than a GIF: it gets resized previews.
  await writeFile(path.join(vault, "Cursos", "photo.jpg"), await readFile(new URL("../docs/showcase/images/ink-bloom.jpg", import.meta.url)));
  await writeFile(path.join(vault, "Cursos", "guia.pdf"), "%PDF-1.4\n%%EOF\n");
  await writeFile(path.join(vault, "Otra.md"), "# Otra\n\nReplacement text.\n");
  await writeFile(boardPath, JSON.stringify({ nodes: [
    { id: "shot", type: "text", x: 0, y: 0, width: 260, height: 160, text: "A scan ![a scan](scan.gif)", [clipKey]: { file: "Cursos/Mòdul 3.md", quote: "A scan", line: 1 } },
    { id: "gone", type: "file", x: 320, y: 0, width: 300, height: 200, file: "Gone.md" },
    { id: "pdf", type: "file", x: 0, y: 220, width: 300, height: 160, file: "Cursos/guia.pdf" },
    { id: "photo", type: "text", x: 320, y: 220, width: 300, height: 220, text: "A photo ![a photo](photo.jpg)", [clipKey]: { file: "Cursos/Mòdul 3.md", quote: "A photo", line: 1 } },
  ], edges: [] }));
  await app.evaluate(({ dialog: native, shell }, picked) => {
    native.showOpenDialog = async () => ({ canceled: false, filePaths: [picked] });
    globalThis.opened = [];
    shell.openPath = async file => { globalThis.opened.push(file); return ""; };
  }, path.join(vault, "Otra.md"));
  const rail = page.locator("[data-all-boards]");
  await page.locator("[data-view=board]").click();
  await rail.click();
  await pickMapa();
  await expect.poll(() => node("shot").locator("img").evaluate(image => image.naturalWidth)).toBe(1);
  await expect.poll(() => node("photo").locator("img").evaluate(image => image.complete && image.naturalWidth > 0)).toBe(true);
  await node("pdf").getByRole("button", { name: L("Open file"), exact: true }).click();
  await expect.poll(() => app.evaluate(() => globalThis.opened.map(file => file.split(/[/\\]/).pop()))).toEqual(["guia.pdf"]);
  await node("gone").getByRole("button", { name: L("Choose file"), exact: true }).click();
  await expect(node("gone")).toContainText("Replacement text.");
  await expect.poll(async () => (await disk()).nodes.find(item => item.id === "gone").file).toBe("Otra.md");

  // Delete, then Ctrl+Z straight away: the board still has the keyboard.
  await node("pdf").click({ position: { x: 12, y: 8 } });
  await page.keyboard.press("Delete");
  await expect(node("pdf")).toHaveCount(0);
  await page.keyboard.press("Control+z");
  await expect(node("pdf")).toHaveCount(1);

  await dialog.getByRole("button", { name: L("All boards"), exact: true }).click();
  await pickMapa();
  await dialog.getByRole("button", { name: L("Close board"), exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(rail).toBeFocused();

  // Renaming the note takes its own board along and keeps cards on it.
  const own = path.join(vault, "Cursos", "Mòdul 3.canvas");
  await writeFile(own, JSON.stringify({ nodes: [{ id: "self", type: "file", x: 0, y: 0, width: 300, height: 200, file: "Cursos/Mòdul 3.md" }], edges: [] }));
  const reply = await page.evaluate(file => window.desktop.fileOperation({ action: "rename", path: file, name: "Renamed.md" }), notePath);
  assert.equal(reply.ok, true, reply.error);
  await expect.poll(async () => readFile(path.join(vault, "Cursos", "Renamed.canvas"), "utf8").then(text => JSON.parse(text).nodes[0].file).catch(() => "")).toBe("Cursos/Renamed.md");
});
// Pictures found as the note finds them, dropped files, a card pointed at any kind of file, and old cards left alone.
await run("en", async ({ app, page, L, dialog, node, disk, openMapa, settle, vault, boardPath }) => {
  const gif = Buffer.from("R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==", "base64");
  const outside = path.join(path.dirname(vault), "outside");
  await mkdir(outside, { recursive: true });
  await mkdir(path.join(vault, "Media", "attachments"), { recursive: true });
  await writeFile(path.join(vault, "Media", "attachments", "far.gif"), gif);
  await writeFile(path.join(outside, "scan.gif"), gif);
  await writeFile(path.join(outside, "found.gif"), gif);
  await writeFile(path.join(outside, "table.csv"), "a,b\n");
  await writeFile(path.join(vault, "Otra.md"), "# Otra\n\nDropped text.\n");
  await writeFile(path.join(vault, "guia.pdf"), "%PDF-1.4\n%%EOF\n");
  // Cards an earlier version made from Explode, named after their kind or title only.
  const old = (id, key, text, y) => ({ id, type: "text", text, x: 0, y, width: 200, height: 80, color: "3", "x-omarkie-explode": key,
    [clipKey]: { file: "Cursos/Mòdul 3.md", quote: "Dose", line: 1 } });
  const before = [old("ink-card", "a:i", "ink", 0), old("dose-card", "a:c", "Dose", 120),
    { id: "far", type: "text", x: 0, y: 240, width: 200, height: 120, text: "![far](far.gif)", [clipKey]: { file: "Cursos/Mòdul 3.md", quote: "far", line: 1 } },
    { id: "gone", type: "file", x: 320, y: 0, width: 300, height: 200, file: "Gone.md" }];
  await writeFile(boardPath, JSON.stringify({ nodes: before, edges: [] }));
  await openMapa();
  const cards = async () => (await disk()).nodes;
  await expect.poll(() => node("far").locator("img").evaluate(image => image.naturalWidth)).toBe(1);

  await expect(node("ink-card")).toContainText("ink");
  await expect(node("dose-card")).toContainText("Dose");
  await node("dose-card").click({ position: { x: 12, y: 8 } });
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => (await cards()).find(item => item.id === "dose-card").x).toBeGreaterThan(0);
  await settle();
  const moved = (await cards()).find(item => item.id === "dose-card");
  assert.deepEqual(await cards(), before.map(item => item.id === "dose-card" ? { ...item, x: moved.x } : item), "moving an old card changes its place and nothing else");

  // A card whose file is gone takes a picture as readily as a note.
  await app.evaluate(({ dialog: native }, picked) => { native.showOpenDialog = async () => ({ canceled: false, filePaths: [picked] }); }, path.join(outside, "found.gif"));
  await node("gone").getByRole("button", { name: L("Choose file"), exact: true }).click();
  await expect.poll(async () => (await cards()).find(item => item.id === "gone")["x-omarkie-kind"]).toBe("photo");
  await expect.poll(() => node("gone").locator("img").evaluate(image => image.naturalWidth)).toBe(1);

  // A real file from the computer reaches the page only through a file input; its drop is then replayed on the board.
  await page.evaluate(() => { const input = Object.assign(document.createElement("input"), { type: "file", multiple: true, id: "drop-source" }); input.style.display = "none"; document.body.append(input); });
  const drop = async (files, tree) => {
    await page.locator("#drop-source").setInputFiles(files);
    const box = await dialog.locator(".canvas-flow").boundingBox();
    await page.evaluate(([tree, x, y]) => {
      const data = new DataTransfer();
      for (const file of document.querySelector("#drop-source").files) data.items.add(file);
      if (tree) data.setData("application/x-omarkie-file", tree);
      const target = document.querySelector(".canvas-flow .react-flow__pane");
      for (const type of ["dragover", "drop"]) target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, dataTransfer: data }));
    }, [tree, box.x + box.width * 0.4, box.y + box.height * 0.4]);
  };
  const count = (await cards()).length;
  await drop([path.join(outside, "scan.gif"), path.join(outside, "table.csv")]);
  await expect(dialog.getByText(L("A board takes notes, PDFs and pictures (PNG, JPEG, GIF, WebP, SVG)."), { exact: true })).toBeVisible();
  assert.equal((await cards()).length, count, "a refused drop adds nothing");
  await assert.rejects(readFile(path.join(path.dirname(boardPath), "Mapa files", "scan.gif")), "and copies nothing");

  await drop([path.join(outside, "scan.gif"), path.join(vault, "Otra.md")], path.join(vault, "guia.pdf"));
  await expect.poll(async () => (await cards()).slice(count).map(item => item.file)).toEqual(["Boards/Mapa files/scan.gif", "Otra.md", "guia.pdf"]);
  await settle();
  const added = (await cards()).slice(count);
  await expect.poll(() => node(added[0].id).locator("img").evaluate(image => image.naturalWidth)).toBe(1);
  await expect(node(added[1].id)).toContainText("Dropped text.");
  await dialog.getByRole("button", { name: L("Undo"), exact: true }).click();
  await expect.poll(async () => (await cards()).length).toBe(count);
  await dialog.getByRole("button", { name: L("Redo"), exact: true }).click();
  await expect.poll(async () => (await cards()).length).toBe(count + 3);
});
console.log("PASS: canvas boards and Papercut clips stayed local in EN and ES");
