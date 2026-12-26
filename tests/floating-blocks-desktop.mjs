import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect } from "playwright/test";
import { launch, learning, settle } from "./fold-desktop.mjs";
import { closeElectron } from "./desktop-window.mjs";
import { closeList, findTool, useTool } from "./glass-tray.mjs";

// Floating blocks (OM-205): drag a paragraph aside with its words, minority-report style. Real pointer and keys.
const ward = await readFile(fileURLToPath(new URL("./fixtures/fold/01-adhf-ward-guide/input.md", import.meta.url)), "utf8");
const lines = ward.split("\n"), lineOf = start => lines.findIndex(line => line.startsWith(start)) + 1;
const DEFINITION = lineOf("Acute decompensated heart failure is"), ASSESSMENT = lineOf("Assess perfusion");
const evidence = process.env.OMARKIE_QA_DIR ?? await mkdtemp(path.join(os.tmpdir(), "omarkie-floating-shots-"));
await mkdir(evidence, { recursive: true });

const headings = line => {
  const trail = [];
  for (const text of lines.slice(0, line - 1)) {
    const match = /^(#+)\s+(.*)$/.exec(text);
    if (match) { trail.length = match[1].length - 1; trail.push(match[2]); }
  }
  return trail.filter(Boolean);
};
const anchor = line => ({ version: 2, landmarks: [{ kind: "block", block: lines[line - 1], headings: headings(line), line }] });
const blockOf = (page, line) => page.locator(".document-editor:not([hidden]) .rich-document > [data-cid]").filter({ hasText: new RegExp(`^\\s*${lines[line - 1].slice(0, 30).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`) }).first();
const piece = (page, line) => page.locator(`.floating-block[data-floating="${line}"]`);
const tiles = page => page.evaluate(async () => ((await window.desktop.glass({ note: "ward.md", action: "list" })).value?.magnets ?? [])
  .filter(magnet => !magnet.deleted && magnet.fields?.kind === "tile").map(magnet => ({ id: magnet.id, ...magnet.fields })));
const tileAt = async (page, line) => (await tiles(page)).find(tile => tile.anchor?.landmarks?.[0]?.line === line);
const hash = async file => createHash("sha256").update(await readFile(file)).digest("hex");
const shot = async (page, name) => { await settle(page); await page.screenshot({ path: path.join(evidence, `${name}.png`) }); };
const undo = page => page.keyboard.press("Control+z");
const undoButton = page => page.locator("[data-glass-undo]").click();

// Drag that rests before release, so it lands exactly where it was let go (no fling).
async function drag(page, from, by) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let step = 1; step <= 6; step++) await page.mouse.move(from.x + by.x * step / 6, from.y + by.y * step / 6);
  await page.waitForTimeout(400);
  await page.mouse.up();
}
async function grip(page, line) {
  const box = await blockOf(page, line).boundingBox();
  await page.mouse.move(box.x + 60, box.y + Math.min(12, box.height / 2));
  const handle = page.locator(`[data-floating-grip="${line}"]`);
  await expect(handle).toBeVisible();
  const rect = await handle.boundingBox();
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
}

const { app, page, errors, t, folder } = await launch("en", { "ward.md": ward });
const file = path.join(folder, "ward.md"), before = await hash(file);
try {
  await learning(page, t);
  // A 0.4.0 moved tile (no copy field) must open as a floating block.
  const OLD = lineOf("Intravenous furosemide");
  await page.evaluate(async fields => {
    await window.desktop.glassState({ action: "write", visible: true });
    const reply = await window.desktop.glass({ note: "ward.md", action: "add", magnet: "t-old", fields });
    if (!reply?.ok) throw new Error(reply?.error ?? "seed failed");
  }, { kind: "tile", anchor: anchor(OLD), dx: 0, dy: 40, dw: 0, dh: 0, rotate: 0, fuse: false });
  await page.reload();
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
  await learning(page, t);
  await expect(page.locator(".glass-layer")).toHaveAttribute("data-glass", "on");
  await expect(piece(page, OLD)).toBeVisible();
  await expect(page.locator(`[data-floating-ghost="${OLD}"]`)).toHaveCount(1);
  await findTool(page, "[data-glass-gather]");
  await closeList(page);

  // Hover shows a grip with a tooltip; a slow drag floats the block where it was let go.
  const from = await grip(page, DEFINITION);
  await page.mouse.move(from.x, from.y);
  await expect(page.locator(".om-tip:not([hidden])")).toContainText("fling it to park in the margin");
  await drag(page, from, { x: 80, y: 120 });
  await expect(piece(page, DEFINITION)).toBeVisible();
  await expect(piece(page, DEFINITION)).toBeFocused();
  await expect(page.locator(`[data-floating-ghost="${DEFINITION}"]`)).toHaveCount(1);
  await expect(page.locator(`line[data-floating-thread="${DEFINITION}"]`)).toHaveCount(1);
  await expect(piece(page, DEFINITION).locator(".floating-words")).toContainText(lines[DEFINITION - 1].slice(0, 30));
  await expect.poll(async () => { const tile = await tileAt(page, DEFINITION); return tile && [tile.dx, tile.dy]; }).toEqual([80, 120]);
  await shot(page, "floated");

  // One undo puts it back; redo floats it again.
  await undo(page);
  await expect(piece(page, DEFINITION)).toHaveCount(0);
  await page.locator("[data-glass-redo]").click();
  await expect(piece(page, DEFINITION)).toBeVisible();

  // Keyboard: arrows nudge 1 px, Shift+arrow 10 px.
  await piece(page, DEFINITION).focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => (await tileAt(page, DEFINITION))?.dx).toBe(81);
  await page.keyboard.press("Shift+ArrowDown");
  await expect.poll(async () => (await tileAt(page, DEFINITION))?.dy).toBe(130);

  // Shift locks one axis while dragging a floating block.
  const at = await piece(page, DEFINITION).boundingBox();
  await page.keyboard.down("Shift");
  await drag(page, { x: at.x + 40, y: at.y + 20 }, { x: 60, y: 14 });
  await page.keyboard.up("Shift");
  await expect.poll(async () => { const tile = await tileAt(page, DEFINITION); return tile && [tile.dx, tile.dy]; }).toEqual([141, 130]);

  // Snap home: the block goes back, one undo brings it out again.
  await piece(page, DEFINITION).hover();
  await page.locator(`[data-floating-home="${DEFINITION}"]`).click();
  await expect(piece(page, DEFINITION)).toHaveCount(0);
  await expect(page.locator(`[data-floating-ghost="${DEFINITION}"]`)).toHaveCount(0);
  await undoButton(page);
  await expect(piece(page, DEFINITION)).toBeVisible();

  // Park: Enter on the grip sends the block to the side margin, clear of the text and narrowed to fit
  // (the same landing as a fling; fling speed itself is unit-tested, a loaded test host cannot keep pointer timing).
  await piece(page, DEFINITION).dblclick();
  await expect(piece(page, DEFINITION)).toHaveCount(0);
  await grip(page, ASSESSMENT);
  await page.locator(`[data-floating-grip="${ASSESSMENT}"]`).focus();
  await page.keyboard.press("Enter");
  await expect(piece(page, ASSESSMENT)).toBeVisible();
  const parked = await piece(page, ASSESSMENT).boundingBox();
  const column = await page.locator(".document-editor:not([hidden]) .rich-document").evaluate(element => {
    const box = element.getBoundingClientRect();
    return box.right - parseFloat(getComputedStyle(element).paddingRight || "0");
  });
  const geo = await page.evaluate(() => {
    const layer = document.querySelector(".glass-layer").getBoundingClientRect(), root = document.querySelector(".document-editor:not([hidden]) .rich-document");
    const kids = [...root.children].map(child => child.getBoundingClientRect()).filter(box => box.width);
    return { layer: [layer.left, layer.width], root: [root.getBoundingClientRect().left, root.getBoundingClientRect().right, getComputedStyle(root).paddingLeft, getComputedStyle(root).paddingRight], text: [Math.min(...kids.map(b => b.left)), Math.max(...kids.map(b => b.right))] };
  });
  assert.ok(parked.x >= column, `parked at ${JSON.stringify(parked)}, text ends at ${column} ${JSON.stringify(geo)}`);
  assert.ok(parked.x + parked.width <= geo.layer[0] + geo.layer[1] + 1, `parked block fits the page: ${JSON.stringify(parked)} ${JSON.stringify(geo)} ${JSON.stringify(await tileAt(page, ASSESSMENT))}`);
  await shot(page, "parked");

  // Alt-drag floats a copy: the words stay home (no ghost) and the copy says so.
  const copyFrom = await grip(page, DEFINITION);
  // Rest on the grip, then hold Alt: over a grip Alt means copy, elsewhere it is the peek lens.
  await page.mouse.move(copyFrom.x, copyFrom.y);
  await page.keyboard.down("Alt");
  await expect(page.locator(".glass-layer")).not.toHaveAttribute("data-glass-lens", "on");
  await drag(page, copyFrom, { x: 40, y: 90 });
  await page.keyboard.up("Alt");
  await expect(piece(page, DEFINITION)).toHaveAttribute("data-copy", "true");
  await expect(page.locator(`[data-floating-ghost="${DEFINITION}"]`)).toHaveCount(0);
  await expect.poll(async () => (await tileAt(page, DEFINITION))?.copy).toBe(true);

  // Reload keeps every place.
  const places = await page.locator(".floating-block").evaluateAll(list => list.map(element => {
    const box = element.getBoundingClientRect();
    return [element.dataset.floating, Math.round(box.left), Math.round(box.top)];
  }));
  await page.reload();
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
  await learning(page, t);
  await expect(page.locator(".floating-block")).toHaveCount(places.length);
  for (const [line, left, top] of places) {
    const box = await piece(page, line).boundingBox();
    assert.ok(Math.abs(box.x - left) <= 2 && Math.abs(box.y - top) <= 2, `line ${line} kept its place`);
  }

  // Gather: every floating block flies home in one undo step.
  await useTool(page, "[data-glass-gather]");
  await expect(page.locator(".floating-block")).toHaveCount(0);
  await undoButton(page);
  await expect(page.locator(".floating-block")).toHaveCount(places.length);

  // A fused sheet moves as one: dragging its second block moves the sheet, it stores no tile of its own.
  const SHEET = lineOf("## Pitfalls"), SECOND = lineOf("Do not give fluids");
  await page.evaluate(async fields => {
    const reply = await window.desktop.glass({ note: "ward.md", action: "add", magnet: "t-fused", fields });
    if (!reply?.ok) throw new Error(reply?.error ?? "seed failed");
  }, { kind: "tile", anchor: anchor(SHEET), dx: 0, dy: 0, dw: 0, dh: 0, rotate: 0, fuse: true });
  await page.reload();
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
  await learning(page, t);
  await expect.poll(async () => (await tileAt(page, SHEET))?.fuse).toBe(true);
  await blockOf(page, SECOND).evaluate(node => node.scrollIntoView({ block: "center" }));
  await settle(page);
  await drag(page, await grip(page, SECOND), { x: 70, y: 110 });
  await expect.poll(async () => { const tile = await tileAt(page, SHEET); return tile && [tile.dx, tile.dy, tile.fuse]; }).toEqual([70, 110, true]);
  assert.equal(await tileAt(page, SECOND), undefined, "the second block of a fused sheet stores no tile");
  await expect(piece(page, SECOND)).toHaveCount(0);

  // ? explains the active tool, with the modifier map.
  await page.locator(".glass-layer").click({ position: { x: 4, y: 4 } }).catch(() => {});
  await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
  await page.keyboard.press("?");
  const help = page.locator("[data-help-pop]");
  await expect(help).toBeVisible();
  for (const key of ["Shift", "Alt", "Ctrl"]) await expect(help.locator("kbd", { hasText: key }).first()).toBeVisible();
  await page.keyboard.press("Escape");

  await settle(page);
  assert.equal(await hash(file), before, "the note file never changes");
  assert.deepEqual(errors, []);
  console.log(`floating blocks: ${places.length} kept; evidence ${evidence}`);
} finally { await closeElectron(app); }
