// One Board in place of Explode and Canvas, from the feature's own request: one word opens it, every way to a note's
// board finds it filled, a part taken off stays off, and neither reading nor arranging writes to the note.
import assert from "node:assert/strict";
import { readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect } from "playwright/test";
import { isOpenNote } from "../shared/board-notes.mjs";
import { takenOff } from "../shared/board-off.mjs";
import { markdownElements } from "../shared/element-model.mjs";
import { MISS_STORE, missKey } from "../shared/fold-personal.mjs";
import { canvasEdges, canvasNodes, parseCanvas } from "../shared/json-canvas.mjs";
import { studyMemory } from "../shared/study-sections.mjs";
import { closeElectron } from "./desktop-window.mjs";
import { launch, learning, openFold, rich } from "./fold-desktop.mjs";
import { menuCommand } from "./menu-command.mjs";
import { viewWord } from "./shell-views.mjs";

const DEFINITION = "Acute decompensated heart failure is a rapid return of congestion that needs treatment in hospital.";
const ASSESS = "Assess perfusion at the bedside: warm or cold hands, blood pressure, urine output.";
const TREAT = "Intravenous furosemide relieves pulmonary congestion rapidly.";
const parts = ["# Heart failure ward guide", DEFINITION, "## Fluids", TREAT, "- Weigh every morning\n- Check potassium after each dose", "## Bedside", ASSESS];
// Windows line ends and trailing spaces: saving either away would change the note.
const ward = `${parts.join("  \n\n")}  \n`.replaceAll("\n", "\r\n");
const lineOf = part => ward.split("\r\n").findIndex(line => line.startsWith(part.split("\n")[0])) + 1;
const anchor = (part, headings) => ({ version: 2, landmarks: [{ kind: "block", block: part, headings, line: lineOf(part) }] });
const top = "Heart failure ward guide";
const marks = [
  { magnet: "sticky-1", fields: { kind: "sticky", text: "Weigh before the ward round", color: "yellow", x: 8, y: 12, w: 180, h: 120, anchor: anchor(ASSESS, [top, "Bedside"]) } },
  { magnet: "card-1", fields: { kind: "card", card: "ai", title: "Dose", question: "Starting IV furosemide dose?", answer: "40 mg", anchor: anchor(TREAT, [top, "Fluids"]), x: 0, y: 0, folded: true } },
  { magnet: "ink-1", fields: { kind: "ink", layer: "ink", tool: "pen", color: "#1d4ed8", size: 4,
    parts: [{ box: { kind: "block" }, anchor: anchor(DEFINITION, [top]), points: [[0.04, 0.3, 0.5], [0.18, 0.42, 0.6], [0.34, 0.28, 0.6], [0.52, 0.46, 0.5]] }] } },
];

process.env.OMARKIE_CLEAN_SCRIPT = JSON.stringify([process.execPath, fileURLToPath(new URL("./fixtures/clean-script.cjs", import.meta.url)), "complete"]);
const { app, page, t, errors, folder } = await launch("en", { "start.md": "# Start\n\nToday's list.\n" });
const noteFile = path.join(folder, "ward.md"), boardFile = path.join(folder, "ward.canvas");
await writeFile(noteFile, ward, "utf8");
const board = async () => { const parsed = parseCanvas(await readFile(boardFile, "utf8")); assert.ok(parsed.editable, "a valid JSON Canvas board"); return parsed.canvas; };
const boards = async () => (await readdir(path.dirname(folder), { recursive: true })).filter(file => file.endsWith(".canvas"));
const untouched = async when => assert.equal(await readFile(noteFile, "utf8"), ward, `the note's bytes after ${when}`);
const shell = page.locator(".canvas-shell"), read = page.locator('.explode-view[data-ready="true"]:not([data-unseen])');
const board$ = viewWord(page, "board"), focusPage = () => page.locator(".document-editor:not([hidden]) .rich-scroller:not([hidden])").click({ position: { x: 5, y: 5 } });
const source = page.locator(".document-editor:not([hidden]) .source-surface:not([hidden])");
const place = ({ x, y, width, height, text }) => ({ x, y, width, height, text });
const over = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

async function open(file) {
  await page.keyboard.press("Control+P");
  const quick = page.getByRole("dialog", { name: t("快速打开"), exact: true });
  await quick.getByRole("combobox").fill(file);
  await expect(quick.getByRole("option", { selected: true })).toContainText(file);
  await quick.getByRole("combobox").press("Enter");
  await expect(quick).toHaveCount(0);
}
async function shut() {
  await shell.locator(".board-close").click();
  await expect(shell).toHaveCount(0);
}

try {
  await page.evaluate(() => window.desktop.glassState({ action: "write", visible: true }));
  const treat = markdownElements(ward.replaceAll("\r\n", "\n")).find(item => item.text.includes(TREAT));
  await page.evaluate(({ key, miss }) => localStorage.setItem(key, JSON.stringify([miss])), { key: MISS_STORE + studyMemory(folder, "ward.md"),
    miss: { id: missKey("Which diuretic first?", "Furosemide"), cue: "Which diuretic first?", answer: "Furosemide", count: 2, evidence: [{ elementId: treat.id, quote: TREAT }] } });
  await page.reload();
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
  await open("ward.md");
  await expect(rich(page)).toContainText(DEFINITION);
  await learning(page, t);
  for (const { magnet, fields } of marks) {
    const reply = await page.evaluate(({ magnet, fields }) => window.desktop.glass({ note: "ward.md", action: "add", magnet, fields }), { magnet, fields });
    assert.ok(reply?.ok, reply?.error);
  }
  const actions = page.getByRole("group", { name: t("Selection actions"), exact: true });
  await expect(async () => {
    await rich(page).getByText(ASSESS, { exact: true }).selectText();
    await page.keyboard.press("Alt+Enter");
    await expect(actions).toBeVisible({ timeout: 500 });
  }).toPass();
  await actions.getByRole("button", { name: t("Highlight: {{colour}}", { colour: t("yellow") }), exact: true }).click();
  await expect.poll(() => page.evaluate(() => CSS.highlights.has("study-yellow"))).toBe(true);

  // One word, no Explode and no Canvas. Board and X open Read, and close it again; nothing is written.
  await expect(board$).toHaveText("Board");
  for (const gone of ["explode", "canvas"]) await expect(viewWord(page, gone)).toHaveCount(0);
  const press = { word: () => board$.click(), X: async () => { await focusPage(); await page.keyboard.press("x"); } };
  for (const [name, toggle] of Object.entries(press)) {
    await toggle();
    await expect(read, `${name} opens Read`).toBeVisible();
    await expect(page.locator("[data-board-mode=read]")).toHaveAttribute("aria-pressed", "true");
    // A hidden line adds its whole height; the font alone reaches a pixel past its line.
    const cut = await read.locator(".explode-hint").evaluate(hint => hint.scrollWidth > hint.clientWidth || hint.scrollHeight - hint.clientHeight > 5);
    assert.equal(cut, false, "the key hint reads in full beside Read and Arrange, with Layers open");
    if (name === "X") await read.press("x"); else await toggle();
    await expect(read, `${name} closes Read`).toHaveCount(0);
  }
  assert.deepEqual(await boards(), [], "Read makes no board file");
  await untouched("Read");
  const count = page.locator("[data-board-layer-row] [data-board-count]");
  await expect(count).toHaveText("0");

  // The four ways to the note's board.
  const cockpit = page.getByRole("complementary", { name: t("Study cockpit"), exact: true });
  const ways = {
    "Arrange": async () => { await board$.click(); await expect(read).toBeVisible(); await page.locator("[data-board-mode=arrange]").click(); },
    "Ctrl and wheel out": async () => {
      await board$.click();
      await expect(read).toBeVisible();
      await read.press("Home");
      await expect(read).toHaveAttribute("data-level", "note");
      // The gesture counts from the whole note, so the camera's flight there ends first.
      await expect.poll(() => read.evaluate(view => {
        const zoom = new DOMMatrixReadOnly(getComputedStyle(view.querySelector(".react-flow__viewport")).transform).a;
        return Math.abs(zoom - Number(view.dataset.zoom)) < 1e-4;
      })).toBe(true);
      const box = await read.boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.keyboard.down("Control");
      await page.mouse.wheel(0, 120);
      await page.keyboard.up("Control");
    },
    "the Note board row": () => page.locator("[data-board-layer-row] [data-board-spread]").click(),
    "a weak spot": async () => {
      if (!await cockpit.isVisible()) await page.getByRole("button", { name: t("Study cockpit"), exact: true }).click();
      await cockpit.getByRole("region", { name: t("Weak spots"), exact: true }).getByRole("button", { name: /Which diuretic first/ }).click();
    },
  };
  const partCard = (cards, part) => cards.filter(card => card["x-omarkie-explode-id"]?.startsWith("t:") && card["x-omarkie-clip"].quote === part);
  const filled = async way => {
    // The first board loads its own code and pictures: on a starved computer that alone passed five seconds.
    await expect(shell, `${way} opens the board`).toBeVisible({ timeout: 30_000 });
    await expect(page.locator("[data-board-unfilled]"), `${way} fills it`).toHaveCount(0);
    const nodes = canvasNodes(await board()), cards = nodes.filter(node => !isOpenNote(node));
    assert.equal(nodes.length - cards.length, 1, `${way}: the parts sit in one open note`);
    for (const part of parts) assert.equal(partCard(cards, part).length, 1, `${way}: one card for "${part}"`);
    for (const text of [marks[0].fields.text, "40 mg"]) assert.equal(cards.filter(card => card.text?.includes(text)).length, 1, `${way}: one card for "${text}"`);
    assert.equal(cards.filter(card => card.color === "3" && card.text === ASSESS).length, 1, `${way}: one card for the highlight`);
    const ink = cards.filter(card => card.type === "file" && card.file.endsWith(".svg"));
    assert.equal(ink.length, 1, `${way}: one card for the ink`);
    assert.match(await readFile(path.join(folder, ink[0].file), "utf8"), /<path\b/, `${way}: the ink's drawing is saved`);
    for (const [index, card] of cards.entries()) for (const other of cards.slice(index + 1))
      assert.ok(!over(card, other), `${way}: "${card.text ?? card.file}" covers "${other.text ?? other.file}"`);
    const focus = await shell.getAttribute("data-focus-card");
    if (way.startsWith("a weak spot")) {
      assert.equal(focus, partCard(cards, TREAT)[0].id, "a weak spot opens on the card of its own paragraph");
      await expect(shell.locator(`.react-flow__node[data-id="${focus}"]`)).toBeInViewport();
    }
    return cards;
  };

  let fresh;
  for (const [way, go] of Object.entries(ways)) {
    await rm(boardFile, { force: true });
    await go();
    fresh = await filled(`${way}, no board yet`);
    await shut();
    await untouched(way);
    await expect(count, `${way}: the Layers row counts the note's cards`).toHaveText(String(fresh.length));
  }

  // A board from before: a card of the reader's own where the dose card belongs, and a paragraph's card moved, rewritten and connected.
  const dose = fresh.find(card => card.text?.includes("40 mg"));
  const mine = { id: "mine", type: "text", text: "Ask about sodium at home", x: dose.x, y: dose.y, width: 240, height: 100 };
  const rewritten = { ...partCard(fresh, TREAT)[0], text: "Furosemide first, then review.", x: -900, y: 1200 };
  const link = { id: "why", fromNode: "mine", toNode: rewritten.id, label: "why" };
  const old = `${JSON.stringify({ nodes: [mine, rewritten], edges: [link] }, null, "\t")}\n`;
  for (const [way, go] of Object.entries(ways)) {
    await writeFile(boardFile, old, "utf8");
    await go();
    const cards = await filled(`${way}, an old board`);
    for (const card of [mine, rewritten]) assert.deepEqual(place(cards.find(({ id }) => id === card.id)), place(card), `${way}: "${card.text}" stays as it was left`);
    assert.deepEqual(canvasEdges(await board()).filter(({ id }) => id === link.id), [link], `${way}: the connection stays`);
    await shut();
    await untouched(way);
  }
  const settled = await readFile(boardFile, "utf8");
  await ways["the Note board row"]();
  await filled("the Note board row again");
  await shut();
  assert.equal(await readFile(boardFile, "utf8"), settled, "opening a filled board writes nothing");

  // In source view the page and its ink are not drawn: the board still fills with all of it, and the page shows behind it.
  await rm(boardFile);
  await menuCommand(page, t("源码模式"));
  await expect(source).toBeVisible();
  await ways["the Note board row"]();
  await filled("the Note board row in source view");
  await shut();
  await expect(rich(page)).toBeVisible();
  // A weak spot changes the view of its own note only, not of the note it is opened from.
  await open("start.md");
  await menuCommand(page, t("源码模式"));
  await expect(source).toBeVisible();
  await rm(boardFile);
  await ways["a weak spot"]();
  await filled("a weak spot from another note");
  await shut();
  await open("start.md");
  await expect(source).toBeVisible();
  await menuCommand(page, t("源码模式"));
  await open("ward.md");
  await untouched("filling from source view");

  // Fold and Clean take the page's place: asked for from either, the board fills at once and the page is back behind it.
  // A folder scan or the editor reporting its caret redraws the app and would hide a fill that waits for one:
  // scans are held back, and the note holds no caret, as in one just opened.
  await app.evaluate(({ ipcMain }) => {
    const channel = "document:scan", original = ipcMain._invokeHandlers.get(channel);
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    globalThis.releaseScan = () => { ipcMain.removeHandler(channel); ipcMain.handle(channel, original); release(); };
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, async (...args) => { await gate; return original(...args); });
  });
  const instead = {
    "Fold": { show: () => openFold(page, t), view: page.locator(".fold-view") },
    "Clean": { show: () => menuCommand(page, t("清理转换文本…")), view: page.getByTestId("clean-back") },
  };
  for (const [name, { show, view }] of Object.entries(instead)) for (const way of ["the Note board row", "Arrange"]) {
    await rm(boardFile);
    await show();
    await expect(view).toBeVisible();
    if (way === "Arrange") {
      await board$.click();
      // With every mark read, no later answer redraws the page either.
      await expect(read.locator(".explode-artefact", { hasText: marks[0].fields.text })).toBeAttached();
      await page.evaluate(() => getSelection().removeAllRanges());
      await page.locator("[data-board-mode=arrange]").click();
    } else await ways[way]();
    await filled(`${way} from ${name}`);
    await shut();
    await expect(view, `${name} gives the page back`).toHaveCount(0);
    await expect(rich(page)).toBeVisible();
    await untouched(`${way} from ${name}`);
  }
  await app.evaluate(() => globalThis.releaseScan());

  // Marks that cannot be read end the wait: the board opens as saved and says so, and no other board says it.
  await writeFile(path.join(folder, "Plan.canvas"), JSON.stringify({ nodes: [mine], edges: [] }), "utf8");
  const saved = await readFile(boardFile, "utf8");
  await app.evaluate(({ ipcMain }) => {
    const channel = "document:glass", original = globalThis.glassHandler = ipcMain._invokeHandlers.get(channel);
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, (event, request) => request.action === "list" ? { ok: false, error: "unreadable" } : original(event, request));
  });
  await ways.Arrange();
  await expect(shell).toBeVisible({ timeout: 25_000 });
  await expect(page.locator("[data-board-unfilled]")).toHaveText(t("This board opened as it was saved. The note could not be read in time to fill it."));
  await shell.locator(".board-all").click();
  await page.locator(".canvas-picker li button", { hasText: "Plan" }).click();
  await expect(shell.locator(".board-title-row strong")).toHaveText("Plan");
  await expect(page.locator("[data-board-unfilled]"), "another board says nothing about this note").toHaveCount(0);
  await shut();
  await expect(read, "Read closes with the wait").toHaveCount(0);
  assert.equal(await readFile(boardFile, "utf8"), saved);
  await app.evaluate(({ ipcMain }) => { ipcMain.removeHandler("document:glass"); ipcMain.handle("document:glass", globalThis.glassHandler); });

  // Off, back with one Undo, off again; it stays off when its paragraph is edited and the board reopened.
  const card = partCard(canvasNodes(await board()), DEFINITION)[0];
  const off = async () => takenOff(await board()).map(entry => entry.node.id);
  const shown = async () => canvasNodes(await board()).filter(({ id }) => id === card.id).length;
  const bringBack = shell.locator("[data-board-bring-back]");
  await ways.Arrange();
  await filled("Arrange before taking off");
  const takeOff = async () => {
    await shell.locator(".react-flow__controls-fitview").click();
    await shell.locator(`.react-flow__node[data-id="${card.id}"]`).click();
    await shell.locator("[data-board-take-off]").click();
    await expect.poll(off).toEqual([card.id]);
    assert.equal(await shown(), 0);
  };
  await takeOff();
  await shell.getByRole("button", { name: t("Undo"), exact: true }).click();
  await expect.poll(shown, { message: "one Undo puts the part back" }).toBe(1);
  assert.deepEqual(await off(), []);
  await takeOff();
  await shut();
  await untouched("taking a part off");
  // The paragraph is edited in another program meanwhile, and the open note follows.
  const edited = ward.replace(DEFINITION, `${DEFINITION} Review daily.`);
  await writeFile(noteFile, edited, "utf8");
  await expect(rich(page)).toContainText("Review daily.");
  await ways.Arrange();
  await expect(bringBack).toHaveText("Bring back 1");
  assert.equal(canvasNodes(await board()).filter(node => node["x-omarkie-explode-id"]?.startsWith("t:") && node.text.includes("return of congestion")).length, 0, "a part taken off stays off");
  await bringBack.click();
  await expect.poll(shown, { message: "Bring back returns the part" }).toBe(1);
  assert.deepEqual(place(canvasNodes(await board()).find(({ id }) => id === card.id)), { ...place(card), text: `${DEFINITION} Review daily.` }, "to where it was, in the paragraph's words of now");
  await expect(bringBack).toHaveCount(0);
  await page.keyboard.press("Control+Z");
  await expect.poll(off, { message: "one Undo takes it off again" }).toEqual([card.id]);
  assert.equal(await shown(), 0);
  await shut();
  assert.equal(await readFile(noteFile, "utf8"), edited, "the note's bytes after Bring back");

  // Board pressed right after a start, before Layers has loaded: Read still opens (a CI run lost the press).
  const layers = viewWord(page, "layers");
  if (await layers.getAttribute("aria-pressed") !== "true") await layers.click();
  await expect(layers).toHaveAttribute("aria-pressed", "true");
  const pressed = Promise.withResolvers(), chunk = /\/LearningMode-[^/]*\.js$/;
  await page.route(chunk, async route => { await pressed.promise; await route.continue(); });
  const asked = page.waitForRequest(chunk);
  await page.reload();
  await asked;
  await board$.click();
  await expect(read).toHaveCount(0);
  pressed.resolve();
  await expect(read, "a press made before Layers has loaded opens Read").toBeVisible({ timeout: 30_000 });
  await page.unroute(chunk);
  await board$.click();
  await expect(read).toHaveCount(0);

  // With no note open, Board opens the last board, and an empty one is a choice in All boards.
  // A close pressed while another is under way is ignored, so each note goes before the next press.
  // The tab row shows from two notes up, and a restart mounts only the note in front, so tabs count them and the page shows the last one go.
  const tabs = page.getByRole("tablist", { name: t("Open notes"), exact: true }).getByRole("tab");
  for (let left = await tabs.count() - 1; left > 0; left--) {
    await page.keyboard.press("Control+W");
    await expect(tabs).toHaveCount(left > 1 ? left : 0);
  }
  await page.keyboard.press("Control+W");
  await expect(page.locator(".document-editor")).toHaveCount(0);
  await board$.click();
  await expect(shell).toBeVisible();
  await expect(shell.locator(".board-title-row strong")).toHaveText("ward");
  await shell.locator(".board-all").click();
  await expect(page.locator(".canvas-new")).toBeVisible();
  assert.deepEqual(errors, []);
  console.log("one Board: Read writes nothing, four ways open it filled, a part taken off stays off and comes back, the note is untouched");
} finally { await closeElectron(app); }
