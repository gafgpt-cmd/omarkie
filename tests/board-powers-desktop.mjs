import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { _electron as launch, expect } from "playwright/test";
import { closeElectron, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";
import { parseCanvas } from "../shared/json-canvas.mjs";
import { claimLedger, stringOrder } from "../shared/board-powers.mjs";

// Phases H + I, driven with the real mouse and keyboard. Synthetic course content; no real notes or patients.
const note = "# Bloqueo interescalénico\n\nEl bloqueo reduce el dolor durante 24 horas.\n\n```mermaid\nmindmap\n  root((Bloqueo))\n    Indicaciones\n    Riesgos\n```\n";
const board = {
  nodes: [
    { id: "n1", type: "text", x: 0, y: 0, width: 220, height: 100, text: "Start: shoulder pain" },
    { id: "n2", type: "text", x: 420, y: 0, width: 220, height: 100, text: "Block works [@smith2020]" },
    { id: "n3", type: "text", x: 0, y: 320, width: 220, height: 100, text: "Block fails in obese patients" },
  ],
  edges: [
    { id: "e1", fromNode: "n1", fromSide: "right", toNode: "n2", toSide: "left" },
    { id: "e2", fromNode: "n1", fromSide: "bottom", toNode: "n3", toSide: "top" },
    { id: "e3", fromNode: "n2", fromSide: "bottom", toNode: "n3", toSide: "right", label: "but" },
  ],
};
const pixel = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==", "base64");
const pictures = new Set(["png", "jpg", "jpeg", "gif", "webp", "svg"]);
const qa = process.env.OMARKIE_QA_DIR;
if (qa) await mkdir(qa, { recursive: true });

async function run(steps) {
  const home = await mkdtemp(path.join(os.tmpdir(), "omarkie-board-powers-"));
  const vault = path.join(home, "vault"), notePath = path.join(vault, "Cursos", "Bloqueo.md"), boardPath = path.join(vault, "Boards", "Mapa.canvas");
  const photo = path.join(home, "outside", "ward round.png");
  for (const file of [notePath, boardPath, photo]) await mkdir(path.dirname(file), { recursive: true });
  await writeFile(notePath, note);
  await writeFile(boardPath, `${JSON.stringify(board, null, "\t")}\n`);
  await writeFile(photo, pixel);
  const record = { id: "fixture", path: notePath, name: "Bloqueo.md", content: note, savedContent: note, diskHash: createHash("sha256").update(note).digest("hex"), lineEnding: "\n" };
  await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, activeId: record.id, folder: vault, documents: [record] }), "utf8");
  const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: "en" });
  delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE; delete env.OMARKIE_TTS;
  const app = await launch.launch({ args: [process.cwd(), ...headlessArguments], env, timeout: 30_000 });
  const network = [], errors = [];
  try {
    const page = await app.firstWindow();
    page.on("pageerror", error => errors.push(error.message));
    page.on("request", request => { if (/^https?:/.test(request.url())) network.push(request.url()); });
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
    const rich = page.locator(".document-editor:not([hidden]) .rich-document");
    await expect(rich.getByRole("heading", { name: "Bloqueo interescalénico", exact: true })).toBeVisible({ timeout: 30_000 });
    await steps({ app, page, rich, home, vault, boardPath, notePath, photo });
    assert.deepEqual(network, [], `board stays offline, saw ${network.join(", ")}`);
    assert.deepEqual(errors, [], `renderer errors: ${errors.join(" | ")}`);
  } finally {
    await closeElectron(app);
  }
}

async function openBoard(page) {
  const display = page.getByRole("button", { name: "Display", exact: true });
  await display.click();
  await page.getByRole("menuitemcheckbox", { name: "Learning mode", exact: true }).click();
  await page.getByRole("button", { name: "Canvas", exact: true }).click();
  await page.getByRole("dialog", { name: "Canvas", exact: true }).getByRole("button", { name: /^Mapa/ }).click();
  const dialog = page.getByRole("dialog", { name: "Mapa.canvas", exact: true });
  await expect(dialog).toBeVisible();
  return dialog;
}

// Phase H: corcho, ink, sketch, photo, follow, search, tidy, print/PNG. Phase I board rows: typed edges, ledger, story play.
await run(async ({ app, page, vault, boardPath, photo, home }) => {
  const dialog = await openBoard(page);
  const node = id => dialog.locator(`.react-flow__node[data-id="${id}"]`);
  const disk = async () => JSON.parse(await readFile(boardPath, "utf8"));
  const settle = () => expect(dialog.locator(".board-status")).toHaveText("Saved", { timeout: 10_000 });
  const selectedIds = () => dialog.locator(".react-flow__node.selected").evaluateAll(items => items.map(item => item.dataset.id));
  const powers = dialog.getByRole("toolbar", { name: "Board powers" }).or(dialog.locator(".canvas-powers"));
  const canvasBox = async () => dialog.locator(".board-canvas").boundingBox();
  await expect(node("n1")).toContainText("Start: shoulder pain");

  // Corcho skin: cork, paper, pins, yarn; off = today's look; the file never changes.
  const before = await readFile(boardPath, "utf8");
  const plain = await node("n1").locator(".canvas-card").evaluate(card => getComputedStyle(card).transform);
  await powers.getByRole("button", { name: "Cork", exact: true }).click();
  await expect(powers.getByRole("button", { name: "Cork", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(dialog.locator(".canvas-corcho")).toHaveCount(1);
  await expect(dialog.locator(".canvas-corcho path.canvas-yarn")).toHaveCount(3);
  const cork = await dialog.locator(".canvas-corcho").evaluate(element => {
    const flow = element.querySelector(".react-flow__pane") ?? element;
    const backdrop = [element, ...element.querySelectorAll("*")].map(item => getComputedStyle(item).backgroundColor).find(color => color === "rgb(200, 160, 115)");
    const card = element.querySelector('.react-flow__node[data-id="n1"] .canvas-card');
    const pin = card && getComputedStyle(card, "::before");
    const yarn = element.querySelector('path.canvas-yarn');
    return { backdrop, flow: !!flow, transform: card && getComputedStyle(card).transform, pin: pin && pin.content !== "none" && pin.content !== "normal", yarn: yarn && getComputedStyle(yarn).stroke };
  });
  assert.equal(cork.backdrop, "rgb(200, 160, 115)", "cork backdrop");
  assert.notEqual(cork.transform, "none", "paper cards are tilted");
  assert.ok(cork.pin, "each card wears a pin");
  assert.equal(cork.yarn, "rgb(192, 57, 43)", "strings are red yarn");
  if (qa) await page.screenshot({ path: path.join(qa, "corcho.png") });
  await powers.getByRole("button", { name: "Cork", exact: true }).click();
  await expect(dialog.locator(".canvas-corcho")).toHaveCount(0);
  assert.equal(await node("n1").locator(".canvas-card").evaluate(card => getComputedStyle(card).transform), plain, "off = today's look");
  assert.equal(await readFile(boardPath, "utf8"), before, "the skin never touches the file");

  // Free ink and a free arrow drawn with the real pointer; each becomes an SVG file card at the stroke.
  async function stroke(tool, from, to) {
    const count = (await disk()).nodes.length;
    await dialog.locator(`[data-board-tool="${tool}"]`).click();
    await expect(dialog.locator(`.canvas-ink-overlay[data-ink-tool="${tool}"]`)).toBeVisible();
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    for (let step = 1; step <= 12; step++) await page.mouse.move(from.x + (to.x - from.x) * step / 12, from.y + (to.y - from.y) * step / 12 + Math.sin(step / 2) * 12);
    await page.mouse.up();
    await page.keyboard.press("Escape");
    await expect(dialog.locator(".canvas-ink-overlay")).toHaveCount(0);
    await expect.poll(async () => (await disk()).nodes.length, { timeout: 10_000 }).toBe(count + 1);
  }
  let box = await canvasBox();
  const inkStart = { x: box.x + box.width * 0.62, y: box.y + box.height * 0.78 };
  await stroke("pen", inkStart, { x: box.x + box.width * 0.8, y: box.y + box.height * 0.7 });
  let saved = await disk();
  const ink = saved.nodes.find(item => item["x-omarkie-kind"] === "ink");
  assert.ok(ink, "ink card saved");
  assert.match(ink.file, /^Boards\/Mapa files\/ink.*\.svg$/);
  const inkNode = node(ink.id);
  await expect(inkNode.locator("img")).toBeVisible();
  const drawn = await inkNode.boundingBox();
  assert.ok(inkStart.x >= drawn.x - 8 && inkStart.x <= drawn.x + drawn.width + 8 && inkStart.y >= drawn.y - 8 && inkStart.y <= drawn.y + drawn.height + 8, "ink lands where drawn");
  await stroke("arrow", { x: box.x + box.width * 0.62, y: box.y + box.height * 0.9 }, { x: box.x + box.width * 0.85, y: box.y + box.height * 0.88 });
  saved = await disk();
  const arrow = saved.nodes.find(item => item["x-omarkie-kind"] === "ink" && /arrow/.test(item.file));
  assert.ok(arrow, "free arrow card saved");
  assert.match(await readFile(path.join(vault, arrow.file), "utf8"), /<polygon|marker|<path/);

  // Pan + zoom: drawn ink keeps its place among the cards (flow coordinates, not screen).
  const relative = async () => {
    const [a, b] = [await node("n1").boundingBox(), await inkNode.boundingBox()];
    return { dx: b.x - a.x, dy: b.y - a.y, scale: a.width };
  };
  const still = await relative();
  box = await canvasBox();
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await page.mouse.wheel(0, -400);
  await expect.poll(async () => (await relative()).scale).not.toBe(still.scale);
  const zoomed = await relative(), ratio = zoomed.scale / still.scale;
  assert.ok(Math.abs(zoomed.dx - still.dx * ratio) < 4 && Math.abs(zoomed.dy - still.dy * ratio) < 4, `ink stays put on zoom: ${JSON.stringify({ still, zoomed })}`);
  const panFrom = await node("n1").boundingBox();
  const empty = await page.evaluate(({ x, y, width, height }) => {
    for (let row = 0.9; row > 0.1; row -= 0.05) for (let column = 0.2; column < 0.9; column += 0.05) {
      const point = { x: x + width * column, y: y + height * row };
      if (document.elementFromPoint(point.x, point.y)?.classList.contains("react-flow__pane")) return point;
    }
    return null;
  }, box);
  assert.ok(empty, "an empty spot to grab the board");
  await page.mouse.move(empty.x, empty.y);
  await page.mouse.down();
  await page.mouse.move(empty.x + 100, empty.y - 50, { steps: 6 });
  await page.mouse.up();
  const panned = await relative(), panTo = await node("n1").boundingBox();
  assert.ok(Math.abs(panTo.x - panFrom.x) > 20 || Math.abs(panTo.y - panFrom.y) > 20, "the board panned");
  assert.ok(Math.abs(panned.dx - zoomed.dx) < 2 && Math.abs(panned.dy - zoomed.dy) < 2, "ink stays put on pan");
  const after = (await disk()).nodes.find(item => item.id === ink.id);
  assert.deepEqual([after.x, after.y], [ink.x, ink.y], "pan/zoom never moves the drawing");
  await dialog.getByRole("button", { name: "Fit board to view", exact: true }).click();

  // Sketch card: Excalidraw, a rectangle by pointer, Done = SVG card with the scene inside.
  await dialog.locator('[data-board-tool="sketch"]').click();
  const sketch = page.getByRole("dialog", { name: "Sketch card", exact: true });
  await expect(sketch.locator(".excalidraw canvas").first()).toBeVisible({ timeout: 20_000 });
  const area = await sketch.locator(".canvas-sketch-area").boundingBox();
  await sketch.getByRole("radio", { name: "Rectangle" }).check({ force: true });
  await page.mouse.move(area.x + area.width * 0.4, area.y + area.height * 0.4);
  await page.mouse.down();
  await page.mouse.move(area.x + area.width * 0.6, area.y + area.height * 0.6, { steps: 8 });
  await page.mouse.up();
  await sketch.getByRole("button", { name: "Done", exact: true }).click();
  await expect(sketch).toHaveCount(0);
  await expect.poll(async () => (await disk()).nodes.some(item => item["x-omarkie-kind"] === "sketch"), { timeout: 10_000 }).toBe(true);
  saved = await disk();
  const drawing = saved.nodes.find(item => item["x-omarkie-kind"] === "sketch");
  assert.ok(drawing, "sketch card saved");
  assert.match(await readFile(path.join(vault, drawing.file), "utf8"), /<svg[\s\S]*payload-type:application\/vnd\.excalidraw\+json/);
  await expect(node(drawing.id).locator("img")).toBeVisible();

  // Photo card from a picture outside the vault: copied in, preview + caption.
  await app.evaluate(({ dialog: native }, file) => { native.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); }, photo);
  await dialog.locator('[data-board-tool="photo"]').click();
  await expect.poll(async () => (await disk()).nodes.some(item => item["x-omarkie-kind"] === "photo"), { timeout: 10_000 }).toBe(true);
  saved = await disk();
  const picture = saved.nodes.find(item => item["x-omarkie-kind"] === "photo");
  assert.ok(picture, "photo card saved");
  assert.ok(existsSync(path.join(vault, picture.file)), "photo copied next to the board");
  const photoCard = node(picture.id);
  await expect.poll(() => photoCard.locator("img").evaluate(image => image.complete && image.naturalWidth)).toBe(1);
  await photoCard.locator(".canvas-caption").dblclick();
  const caption = photoCard.getByRole("textbox");
  await expect(caption).toBeFocused();
  await caption.fill("Ward round");
  await page.keyboard.press("Enter");
  await settle();
  await expect(photoCard.locator(".canvas-caption")).toHaveText("Ward round");
  assert.equal((await disk()).nodes.find(item => item.id === picture.id)["x-omarkie-caption"], "Ward round");

  // Board file: valid JSON Canvas; every picture card points at a picture file Obsidian shows.
  saved = await disk();
  assert.doesNotThrow(() => parseCanvas(JSON.stringify(saved)), "valid JSON Canvas");
  for (const item of saved.nodes.filter(entry => entry.type === "file" && entry["x-omarkie-kind"])) {
    assert.ok(pictures.has(item.file.split(".").pop().toLowerCase()), `${item.file} is a picture Obsidian renders`);
    assert.ok(existsSync(path.join(vault, item.file)), `${item.file} exists in the vault`);
    assert.ok(Number.isInteger(item.x) && Number.isInteger(item.y) && item.width > 0 && item.height > 0, "integer geometry");
  }

  // Follow the string: arrow keys walk connected cards.
  await node("n1").locator(".canvas-card").click();
  assert.deepEqual(await selectedIds(), ["n1"]);
  await page.keyboard.press("Alt+ArrowRight");
  await expect.poll(selectedIds).toEqual(["n2"]);
  await powers.getByRole("button", { name: "Follow", exact: true }).click();
  await node("n2").locator(".canvas-card").click();
  await page.keyboard.press("ArrowLeft");
  await expect.poll(selectedIds).toEqual(["n1"]);
  await page.keyboard.press("ArrowDown");
  await expect.poll(selectedIds).toEqual(["n3"]);
  await page.keyboard.press("ArrowDown");
  await expect(dialog.getByText("No string goes that way.", { exact: true })).toBeVisible();
  assert.deepEqual((await disk()).nodes.filter(item => item.type === "text").map(item => [item.x, item.y]), board.nodes.map(item => [item.x, item.y]), "walking never moves cards");
  await powers.getByRole("button", { name: "Follow", exact: true }).click();

  // Search: non-matches dim.
  await page.keyboard.press("Control+f");
  const search = dialog.getByRole("searchbox", { name: "Search the board" });
  await expect(search).toBeFocused();
  await page.keyboard.type("obese");
  await expect(dialog.getByText("1 found", { exact: true })).toBeVisible();
  await expect(node("n3")).not.toHaveClass(/canvas-dim/);
  for (const id of ["n1", "n2"]) await expect(node(id)).toHaveClass(/canvas-dim/);
  await expect.poll(() => node("n1").evaluate(element => getComputedStyle(element).opacity)).toBe("0.2");
  await page.keyboard.press("Escape");
  await expect(search).toHaveValue("");
  await expect(dialog.locator(".canvas-dim")).toHaveCount(0);

  // Tidy as tree, then as mind map: laid out; one undo restores each.
  const layout = async () => Object.fromEntries((await disk()).nodes.map(item => [item.id, [item.x, item.y]]));
  const original = await layout();
  for (const name of ["Tidy", "Mind map"]) {
    await dialog.getByRole("button", { name: "Fit board to view", exact: true }).click();
    await node("n1").locator(".canvas-card").click();
    await powers.getByRole("button", { name, exact: true }).click();
    await settle();
    const tidied = await layout();
    assert.notDeepEqual(tidied, original, `${name} lays the cards out`);
    await page.keyboard.press("Control+z");
    await settle();
    assert.deepEqual(await layout(), original, `one undo restores after ${name}`);
  }

  // PNG and Print: a capture of the board exactly as on screen.
  await dialog.getByRole("button", { name: "Fit board to view", exact: true }).click();
  const pngFile = path.join(home, "out", "board.png"), pdfFile = path.join(home, "out", "board.pdf");
  await mkdir(path.dirname(pngFile), { recursive: true });
  await app.evaluate(({ dialog: native }, file) => { native.showSaveDialog = async () => ({ canceled: false, filePath: file }); }, pngFile);
  await page.mouse.move(0, 0);
  const screen = await dialog.locator(".board-canvas").screenshot();
  await powers.getByRole("button", { name: "Export PNG", exact: true }).click();
  await expect(dialog.getByText(/^Saved /)).toBeVisible();
  const png = await readFile(pngFile);
  assert.equal(png.subarray(1, 4).toString(), "PNG");
  const size = image => [image.readUInt32BE(16), image.readUInt32BE(20)];
  assert.deepEqual(size(png), size(screen), "PNG has the board's on-screen size");
  const differs = await page.evaluate(async ([a, b]) => {
    const load = async source => { const image = new Image(); image.src = `data:image/png;base64,${source}`; await image.decode(); const canvas = new OffscreenCanvas(image.width, image.height); const context = canvas.getContext("2d"); context.drawImage(image, 0, 0); return context.getImageData(0, 0, image.width, image.height).data; };
    const [x, y] = await Promise.all([load(a), load(b)]);
    let off = 0;
    for (let index = 0; index < x.length; index += 4) if (Math.abs(x[index] - y[index]) + Math.abs(x[index + 1] - y[index + 1]) + Math.abs(x[index + 2] - y[index + 2]) > 48) off++;
    return off / (x.length / 4);
  }, [png.toString("base64"), screen.toString("base64")]);
  assert.ok(differs < 0.02, `PNG matches the screen (${(differs * 100).toFixed(2)}% pixels differ)`);
  await app.evaluate(({ dialog: native }, file) => { native.showSaveDialog = async () => ({ canceled: false, filePath: file }); }, pdfFile);
  await powers.getByRole("button", { name: "Print board", exact: true }).click();
  await expect.poll(() => existsSync(pdfFile)).toBe(true);
  const pdf = await readFile(pdfFile);
  assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
  assert.match(pdf.toString("latin1"), /\/Subtype\s*\/Image/, "print carries the on-screen capture");

  // Typed edges: supports / contradicts by button and key; the ledger lists contradictions and unsourced claims.
  await dialog.getByRole("button", { name: "Fit board to view", exact: true }).click();
  // A visible stretch of the string (picture cards may sit over part of it).
  const middle = await dialog.locator('.react-flow__edge[data-id="e3"] path.react-flow__edge-path').evaluate(line => {
    const matrix = line.getScreenCTM(), edge = line.closest(".react-flow__edge");
    for (let part = 0.5; part > 0.05; part -= 0.05) for (const at of [part, 1 - part]) {
      const point = line.getPointAtLength(line.getTotalLength() * at);
      const screen = { x: point.x * matrix.a + point.y * matrix.c + matrix.e, y: point.x * matrix.b + point.y * matrix.d + matrix.f };
      if (edge.contains(document.elementFromPoint(screen.x, screen.y))) return screen;
    }
    return null;
  });
  assert.ok(middle, "the string can be reached");
  await page.mouse.click(middle.x, middle.y);
  const relations = dialog.locator(".canvas-relations");
  await expect(relations).toBeVisible();
  await relations.locator('[data-relation="supports"]').click();
  await expect(relations.locator('[data-relation="supports"]')).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("c");
  await expect(relations.locator('[data-relation="contradicts"]')).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("w");
  await expect(relations.getByRole("button", { name: "Weight 2", exact: true })).toBeVisible();
  await settle();
  saved = await disk();
  const typed = saved.edges.find(edge => edge.id === "e3");
  assert.equal(typed["x-omarkie-relation"], "contradicts");
  assert.equal(typed["x-omarkie-weight"], 2);
  await powers.getByRole("button", { name: /^Ledger/ }).click();
  const ledger = dialog.getByRole("complementary", { name: "Claim ledger" });
  await expect(ledger).toBeVisible();
  await expect(ledger.locator('[data-ledger-contradiction="e3"]')).toHaveText("Block works [@smith2020] contradicts Block fails in obese patients");
  const expected = claimLedger(saved);
  assert.deepEqual(await ledger.locator("[data-ledger-unsourced]").evaluateAll(items => items.map(item => item.dataset.ledgerUnsourced)), expected.unsourced);
  assert.deepEqual(expected.unsourced, ["n1", "n3"], "card with no source flagged; cited card is not");
  await expect(node("n3").locator(".canvas-no-source")).toBeVisible();
  await expect(node("n2").locator(".canvas-no-source")).toHaveCount(0);
  await ledger.locator('[data-ledger-unsourced="n3"]').click();
  await expect.poll(selectedIds).toEqual(["n3"]);
  await ledger.getByRole("button", { name: "Close ledger" }).click();

  // Story string Play: cards shown in string order.
  await dialog.getByRole("button", { name: "Fit board to view", exact: true }).click();
  await node("n1").locator(".canvas-card").click();
  await powers.getByRole("button", { name: "Play", exact: true }).click();
  const stage = dialog.getByRole("region", { name: "Story play" });
  const order = stringOrder(await disk(), "n1");
  assert.ok(order.length >= 3, `string order ${order}`);
  const shown = [];
  for (let index = 0; index < order.length; index++) {
    await expect(stage).toContainText(`Card ${index + 1} of ${order.length}`);
    await expect.poll(selectedIds).toEqual([order[index]]);
    shown.push((await selectedIds())[0]);
    if (index < order.length - 1) await page.keyboard.press("Space");
  }
  assert.deepEqual(shown, order, "cards shown in string order");
  await page.keyboard.press("ArrowLeft");
  await expect(stage).toContainText(`Card ${order.length - 1} of ${order.length}`);
  await page.keyboard.press("Escape");
  await expect(stage).toHaveCount(0);
  await expect(dialog).toBeVisible();
  assert.doesNotThrow(() => parseCanvas(JSON.stringify(saved)));
});
console.log("PASS: board powers: corcho, ink, arrow, sketch, photo + caption, JSON Canvas, pan/zoom, follow, search, tidy + undo, PNG/print, typed edges, ledger, story play");

// Phase I: level dial. Simple = page + 3 tools + undo, no file words; Research = every control; switching never changes data.
await run(async ({ page, rich, notePath }) => {
  const toolbar = page.locator("header.toolbar");
  const level = page.getByTestId("level-switch");
  await expect(level.getByRole("radio", { name: "Research", exact: true })).toHaveAttribute("aria-checked", "true");
  const controls = async () => page.locator("header.toolbar button:visible, header.toolbar select:visible").evaluateAll(items => items.map(item => item.getAttribute("aria-label") || item.textContent.trim()).sort());
  const research = await controls();
  assert.ok(research.includes("File"), "Research shows the menu bar");

  // Mermaid mindmap fence renders offline.
  await expect(rich.locator(".mermaid-block svg")).toBeVisible({ timeout: 20_000 });
  await expect(rich.locator(".mermaid-block svg")).toContainText("Indicaciones");
  assert.match(await rich.locator(".mermaid-block svg").getAttribute("aria-roledescription"), /mindmap/);

  const text = await rich.innerText(), disk = await readFile(notePath, "utf8");
  await level.getByRole("radio", { name: "Simple", exact: true }).click();
  await expect(page.locator(".app-shell.level-simple")).toHaveCount(1);
  await expect(page.locator(".menu-bar")).toHaveCount(0);
  const words = (await toolbar.innerText()).toLowerCase();
  for (const word of ["file", "save", "open", "export", "folder"]) assert.ok(!words.includes(word), `Simple has no "${word}" in the bar`);
  const kid = page.getByRole("navigation", { name: "Tools" });
  assert.deepEqual(await kid.locator("[data-kid-tool]").evaluateAll(items => items.map(item => item.dataset.kidTool)), ["ink", "sticker", "sticky", "undo"]);
  await expect(page.locator(".sidebar:visible")).toHaveCount(0);
  await expect(rich).toBeVisible();
  assert.equal(await rich.innerText(), text, "same note shows the same in Simple");

  // Big kid tools reach Glass: pen first, then a sticker; the tray stays out of sight.
  await kid.locator('[data-kid-tool="ink"]').click();
  await expect(page.locator(".glass-layer[data-glass='on']")).toHaveCount(1, { timeout: 20_000 });
  await expect(page.locator('[data-glass-tool="ink"]')).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".glass-tray")).toBeHidden();
  if (qa) await page.screenshot({ path: path.join(qa, "level-simple.png") });
  await kid.locator('[data-kid-tool="sticker"]').click();
  await expect(page.locator('[data-glass-palette="sticker"]')).toBeVisible();
  await kid.locator('[data-kid-tool="sticky"]').click();
  await expect(page.locator('[data-glass-tool="sticky"]')).toHaveAttribute("aria-pressed", "true");

  // Back to Research: every control of today is back; the note is untouched.
  await level.getByRole("radio", { name: "Research", exact: true }).click();
  await expect(page.locator(".app-shell.level-research")).toHaveCount(1);
  await expect(page.locator(".menu-bar")).toHaveCount(1);
  await expect(kid).toHaveCount(0);
  const back = await controls();
  for (const control of research) assert.ok(back.includes(control), `Research still has ${control}`);
  // Keyboard: arrows move the level and focus follows; Research is the only Tab stop of the three.
  const researchRadio = level.getByRole("radio", { name: "Research", exact: true });
  await expect(level.locator('[tabindex="0"]')).toHaveCount(1);
  await researchRadio.focus();
  await page.keyboard.press("ArrowLeft");
  await expect(level.getByRole("radio", { name: "Student", exact: true })).toHaveAttribute("aria-checked", "true");
  await expect(level.getByRole("radio", { name: "Student", exact: true })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(researchRadio).toHaveAttribute("aria-checked", "true");
  await expect(researchRadio).toBeFocused();
  assert.equal(await readFile(notePath, "utf8"), disk, "switching level never changes the note");
  await page.getByRole("button", { name: "Display", exact: true }).click();
  await page.keyboard.press("Escape");
  assert.equal(await rich.innerText(), text, "same note opens the same");
});
console.log("PASS: level dial: Simple page + 3 tools + undo, Research full controls, no data change, Mermaid mindmap offline");
