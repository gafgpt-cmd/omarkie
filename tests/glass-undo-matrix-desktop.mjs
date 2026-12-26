import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { expect } from "playwright/test";
import { desktopElectron as launch } from "./desktop-launch.mjs";
import { closeView, openLayerMore, openView } from "./shell-views.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";

// Undo like a paint program: real keys and a real mouse on the built app.
// Every Glass action is one step; Ctrl+Z walks back one step at a time, Ctrl+Shift+Z and Ctrl+Y walk forward,
// a new action drops the redo branch, and view switches (tool, scroll, preset) never land on the stack.
const home = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-undo-matrix-")));
const vault = path.join(home, "vault"), doc = "undo.md", file = path.join(vault, doc);
const heading = "Undo study";
const first = "Recall the answer before looking it up, then check it against the source and write down what you missed.";
const second = "Leave a day before your next review.";
const source = `# ${heading}\n\n${first}\n\n${second}\n\n- Alpha item\n- Beta item\n`;
await mkdir(path.join(vault, ".omarkie", "glass"), { recursive: true });
await writeFile(path.join(vault, ".omarkie", "glass", "vault.json"), `${JSON.stringify({ version: 1, visible: true })}\n`);
await writeFile(file, source, "utf8");
const record = { id: "fixture", path: file, name: doc, content: source, savedContent: source, diskHash: createHash("sha256").update(source).digest("hex"), lineEnding: "\n" };
await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, activeId: record.id, folder: vault, documents: [record] }), "utf8");
const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: "en", OMARKIE_TEST_GLASS_HOLD: "1" });
delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;

const richOf = page => page.locator(".document-editor:not([hidden]) .rich-document");
const railOf = page => page.getByRole("region", { name: "Layers", exact: true });
const trayOf = page => page.locator(".glass-tray");

async function learning(page, on) {
  await page.getByRole("button", { name: "Display", exact: true }).click();
  const item = page.getByRole("menuitemcheckbox", { name: "Layers", exact: true });
  if ((await item.getAttribute("aria-checked")) !== String(on)) await item.click();
  else await page.keyboard.press("Escape");
  await expect(richOf(page)).toHaveAttribute("contenteditable", String(!on));
}

const call = (page, request) => page.evaluate(async request => {
  const reply = await window.desktop.glass(request);
  if (!reply?.ok) throw new Error(reply?.error ?? "glass call failed");
  return reply.value;
}, { note: doc, ...request });
const depth = async page => { const state = await call(page, { action: "history" }); return [state.undoDepth, state.redoDepth]; };

// The stored glass: live magnets with their fields, the trash, and the layer stack.
async function snapshot(page) {
  const [list, layers] = await Promise.all([call(page, { action: "list" }), call(page, { action: "layers" })]);
  const magnets = Object.fromEntries((list.magnets ?? []).map(magnet => [magnet.id, magnet.fields ?? magnet]).sort(([a], [b]) => a.localeCompare(b)));
  const trash = (list.trash ?? []).map(item => item.id).sort();
  return { magnets, trash, layers: layers.layers, stack: (layers.stack ?? []).map(entry => [entry.id, entry.order]) };
}
// What the eye sees: one count per kind of mark on the glass.
const screen = page => page.evaluate(() => ({
  ink: new Set([...document.querySelectorAll(".glass-ink path[data-ink]")].map(node => node.dataset.ink)).size,
  notes: document.querySelectorAll(".glass-note").length,
  stickers: document.querySelectorAll(".glass-sticker").length,
  cards: document.querySelectorAll(".glass-card").length,
}));

const matrix = [];
const row = (step, check, ok, detail = "") => {
  matrix.push({ step, check, result: ok ? "pass" : "FAIL", detail });
  console.log(`${ok ? "pass" : "FAIL"}  ${step}  ${check}${detail ? `  ${detail}` : ""}`);
};
async function settle(page, want) {
  try { await expect.poll(() => depth(page), { timeout: 8_000 }).toEqual(want); return true; }
  catch { return false; }
}
// Names what differs: magnet ids with their changed fields, then trash, layers and stack.
function diff(now, want) {
  const out = [];
  for (const id of new Set([...Object.keys(now.magnets), ...Object.keys(want.magnets)])) {
    const a = now.magnets[id], b = want.magnets[id];
    if (!a || !b) out.push(`${id} ${a ? "extra" : "missing"}`);
    else for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) if (!isDeepStrictEqual(a[key], b[key])) out.push(`${id}.${key} ${JSON.stringify(a[key])?.slice(0, 60)} want ${JSON.stringify(b[key])?.slice(0, 60)}`);
  }
  for (const key of ["trash", "layers", "stack"]) if (!isDeepStrictEqual(now[key], want[key])) out.push(`${key} ${JSON.stringify(now[key]).slice(0, 120)} want ${JSON.stringify(want[key]).slice(0, 120)}`);
  return out.join("; ").slice(0, 600);
}

async function center(locator) {
  const box = await locator.boundingBox();
  assert.ok(box, "element has a box");
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}
async function drag(page, from, to, steps = 8) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps });
  await page.mouse.up();
}
async function blockBox(page, text) {
  const box = await richOf(page).locator("p[data-cid]", { hasText: text }).boundingBox();
  assert.ok(box, `paragraph ${text.slice(0, 12)} has a box`);
  return box;
}
async function releaseFocus(page) {
  await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
}

const app = await launch.launch({ args: [process.cwd(), ...headlessArguments], env });
const page = await app.firstWindow(), errors = [];
page.on("pageerror", error => errors.push(error.message));try {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
  await expect.poll(() => page.evaluate(() => [innerWidth, innerHeight])).toEqual([1440, 900]);
  await expect(richOf(page).getByRole("heading", { name: heading, exact: true })).toBeVisible();
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
  await learning(page, true);
  await expect(page.locator(".glass-layer")).toHaveAttribute("data-glass", "on");
  const tray = trayOf(page);
  await expect(tray).toBeVisible();

  // Each step: perform with real input, wait for the stack to grow by one, keep the snapshot.
  const states = [await snapshot(page)], screens = [await screen(page)], names = [];
  const step = async (name, act) => {
    const [before] = await depth(page);
    await act();
    const grew = await settle(page, [before + 1, 0]);
    row(name, "one step recorded", grew, grew ? "" : `depth ${JSON.stringify(await depth(page))}, wanted [${before + 1},0], screen ${JSON.stringify(await screen(page))}`);
    await releaseFocus(page);
    await page.waitForTimeout(150);
    states.push(await snapshot(page)); screens.push(await screen(page)); names.push(name);
  };

  const para = await blockBox(page, first);
  await step("pen stroke", async () => {
    // Focus sits in the read-only page: the tool key must still reach the glass.
    assert.ok(await richOf(page).evaluate(node => node === document.activeElement || node.contains(document.activeElement)), "the page holds focus");
    await page.keyboard.press("p");
    await drag(page, { x: para.x + 30, y: para.y + 10 }, { x: para.x + 260, y: para.y + 14 });
  });
  await step("highlight stroke", async () => {
    await page.keyboard.press("h");
    await expect(tray.locator('[data-glass-tool="highlighter"]')).toHaveAttribute("aria-pressed", "true");
    await drag(page, { x: para.x + 20, y: para.y + 30 }, { x: para.x + 300, y: para.y + 30 });
  });
  await page.keyboard.press("Escape");
  await tray.locator('[data-glass-tool="select"]').click();
  await step("sticky note", async () => { await releaseFocus(page); await page.keyboard.press("n"); });
  const note = page.locator(".glass-note").first();
  await expect(note).toBeVisible();
  await step("sticky text", async () => {
    await note.locator(".glass-note-text").click();
    await page.keyboard.type("Spacing", { delay: 20 });
    await page.keyboard.press("Escape");
  });
  await step("sticky move", async () => {
    const head = await center(note.locator(".glass-note-head"));
    await drag(page, head, { x: head.x - 120, y: head.y + 40 });
  });
  await step("sticky resize", async () => {
    const grip = await center(note.locator('[data-grip="right"]'));
    await drag(page, grip, { x: grip.x + 60, y: grip.y });
  });
  const later = await blockBox(page, second);
  await step("sticker", async () => {
    await tray.locator('[data-glass-tool="sticker"]').click();
    await page.locator('[data-glass-palette="sticker"] [data-sticker="star"]').click();
    await page.mouse.click(later.x + 80, later.y + 8);
  });
  await page.keyboard.press("Escape");
  await tray.locator('[data-glass-tool="select"]').click();
  await step("card", async () => {
    await richOf(page).locator("p[data-cid]", { hasText: second }).click();
    // A click arms Card for a spot; Enter opens the dialog beside the reader's passage.
    await tray.locator('[data-glass-tool="card"]').press("Enter");
    const dialog = page.getByRole("dialog", { name: "New card" });
    await dialog.locator('[data-card-new-kind="ai"]').click();
    await dialog.locator("[data-card-new-question]").fill("Why space reviews?");
    await dialog.locator("[data-card-new-submit]").click();
    await expect(dialog).toHaveCount(0);
    // A new card opens with its title in edit; Escape keeps it untitled.
    if (await page.locator("[data-card-title-edit]:focus").count()) await page.keyboard.press("Escape");
  });
  await step("delete sticker", async () => {
    await page.locator('.glass-sticker[data-sticker="star"]').click();
    await page.keyboard.press("Delete");
  });
  const rail = railOf(page);
  await step("layer hide", async () => {
    await rail.locator('[data-glass-layer-row="notes"]').getByRole("button", { name: "Hide Notes & stickers layer", exact: true }).click();
  });
  await step("layer opacity", async () => {
    await openLayerMore(rail.locator('[data-glass-layer-row="ink"]'));
    const slider = rail.locator('[data-glass-layer-row="ink"]').getByRole("slider", { name: "Ink opacity", exact: true });
    const box = await slider.boundingBox();
    await page.mouse.click(box.x + box.width * 0.4, box.y + box.height / 2);
  });
  await step("layer reorder", async () => {
    await rail.locator('[data-glass-layer-row="ink"]').focus();
    await page.keyboard.press("Alt+ArrowDown");
  });
  await step("layer show", async () => {
    await rail.locator('[data-glass-layer-row="notes"]').getByRole("button", { name: "Show Notes & stickers layer", exact: true }).click();
  });
  await step("sticky delete", async () => {
    await note.click({ position: { x: 6, y: 4 } });
    await page.keyboard.press("Delete");
  });

  // View switches between the edits and the undo run: none of them is a step.
  await page.keyboard.press("p");
  await page.keyboard.press("Escape");
  await page.mouse.move(700, 450);
  await page.mouse.wheel(0, 300);
  await page.waitForTimeout(300);
  const [deep] = await depth(page);
  row("view switch", "tool change and scroll add no step", deep === states.length - 1, `depth ${deep}, steps ${states.length - 1}`);
  await releaseFocus(page);

  // Back one step at a time.
  for (let index = names.length; index > 0; index--) {
    await page.keyboard.press("Control+z");
    const moved = await settle(page, [index - 1, names.length - index + 1]);
    const now = await snapshot(page);
    const same = isDeepStrictEqual(now, states[index - 1]);
    await expect.poll(() => screen(page), { timeout: 4_000 }).toEqual(screens[index - 1]).catch(() => {});
    const seen = isDeepStrictEqual(await screen(page), screens[index - 1]);
    row(names[index - 1], "Ctrl+Z undoes exactly it", moved && same && seen, same ? (seen ? "" : `screen ${JSON.stringify(await screen(page))}`) : diff(now, states[index - 1]));
  }
  // And forward again, alternating the two redo keys, now with focus in the read-only page.
  await richOf(page).focus();
  for (let index = 1; index <= names.length; index++) {
    const keys = index % 2 ? "Control+Shift+Z" : "Control+y";
    await page.keyboard.press(keys);
    const moved = await settle(page, [index, names.length - index]);
    const now = await snapshot(page);
    const same = isDeepStrictEqual(now, states[index]);
    await expect.poll(() => screen(page), { timeout: 4_000 }).toEqual(screens[index]).catch(() => {});
    const seen = isDeepStrictEqual(await screen(page), screens[index]);
    row(names[index - 1], `${keys} redoes exactly it`, moved && same && seen, same ? (seen ? "" : `screen ${JSON.stringify(await screen(page))}`) : diff(now, states[index]));
  }

  // A new action after two undos drops the redo branch.
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+z");
  await settle(page, [names.length - 2, 2]);
  await page.keyboard.press("p");
  const fresh = await blockBox(page, second);
  await drag(page, { x: fresh.x + 30, y: fresh.y + 10 }, { x: fresh.x + 200, y: fresh.y + 12 });
  const cleared = await settle(page, [names.length - 1, 0]);
  await page.keyboard.press("Escape");
  await releaseFocus(page);
  await page.keyboard.press("Control+y");
  await page.waitForTimeout(400);
  row("new action", "drops the redo branch", cleared && isDeepStrictEqual(await depth(page), [names.length - 1, 0]), JSON.stringify(await depth(page)));
  await expect(tray.locator("[data-glass-redo]")).toBeDisabled();

  // A preset switch is a view change: the stack and its next undo are untouched.
  const beforePreset = await depth(page);
  await page.keyboard.press("Control+Alt+1");
  await expect(page.locator(".glass-layer[data-glass='on']")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.locator(".app-shell.page-only")).toHaveCount(0);
  await expect(page.locator(".glass-layer")).toHaveAttribute("data-glass", "on");
  const afterPreset = await depth(page);
  await releaseFocus(page);
  await page.keyboard.press("Control+z");
  const undid = await settle(page, [beforePreset[0] - 1, 1]);
  row("preset switch", "adds no step; next Ctrl+Z still undoes the last edit", isDeepStrictEqual(beforePreset, afterPreset) && undid, `${JSON.stringify(beforePreset)} -> ${JSON.stringify(afterPreset)}`);
  assert.equal(await readFile(file, "utf8"), source, "Glass never wrote the page");

  // Text editing owns its own history: with the caret in the page, Ctrl+Z, Ctrl+Shift+Z and Ctrl+Y act on the text.
  await closeView(page, "draw");
  await learning(page, false);
  const tail = richOf(page).locator("p[data-cid]", { hasText: second });
  await tail.click();
  await page.keyboard.press("End");
  const typed = [];
  for (const word of [" one", " two"]) {
    await page.keyboard.type(word, { delay: 15 });
    await page.waitForTimeout(1_200);
    typed.push(await richOf(page).evaluate(node => node.textContent));
  }
  const [glassBefore] = await depth(page);
  const text = () => richOf(page).evaluate(node => node.textContent);
  await page.keyboard.press("Control+z");
  row("text", "Ctrl+Z undoes the last word only", await expect.poll(text).toBe(typed[0]).then(() => true, () => false), (await text()).slice(-40));
  await page.keyboard.press("Control+Shift+Z");
  row("text", "Ctrl+Shift+Z redoes it", await expect.poll(text).toBe(typed[1]).then(() => true, () => false), (await text()).slice(-40));
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+y");
  row("text", "Ctrl+Y redoes it", await expect.poll(text).toBe(typed[1]).then(() => true, () => false), (await text()).slice(-40));
  row("text", "text undo leaves the Glass stack alone", (await depth(page))[0] === glassBefore, JSON.stringify(await depth(page)));

  // One history for the whole app. Seven steps, kept by different parts: a text edit, a side note pinned,
  // moved to the right panel and peeled off there, a card, a Glass sticky, a layer switch. The Undo button
  // walks them back in exact reverse order and the Redo button forward; then Ctrl+Z and the redo keys do the same.
  await page.keyboard.type(" three", { delay: 15 });
  await page.waitForTimeout(1_200);
  await learning(page, true);
  await openView(page, "draw");
  await expect(page.locator(".glass-layer")).toHaveAttribute("data-glass", "on");
  const actions = page.getByRole("group", { name: "Selection actions", exact: true });
  const long = Array.from({ length: 12 }, (_, index) => `Point ${index + 1}: recall first, then check the source and note the gap.`).join(" ");
  const emptySheets = page.locator("[data-empty-sheets]");
  if (await emptySheets.count() && await emptySheets.getAttribute("aria-expanded") !== "true") await emptySheets.click();
  const notesSheet = page.locator('.study-sheet-row[data-sheet="notes"] .study-sheet-eye').first();
  const side = page.locator(".layers-right .study-tray"), sideNote = side.locator(".study-scrap", { hasText: "Point 12:" });
  const hideInk = rail.locator('[data-glass-layer-row="ink"]').getByRole("button", { name: "Hide Ink layer", exact: true });
  const look = async () => ({
    text: (await text()).includes(" three"), pinned: await page.locator(".study-scrap", { hasText: "Point 12:" }).count(),
    sideNote: await sideNote.count(), inkShown: await hideInk.count(), ...await screen(page),
  });
  // Every step from the typing on is listed, so an Undo that passes over one of them shows.
  const looks = [{ ...await look(), text: false }, await look()], made = ["text edit"];
  // The side note needs its sheet shown; showing it here would be one more step.
  await expect(notesSheet).toHaveAttribute("aria-pressed", "true");
  await richOf(page).getByText(first, { exact: true }).selectText();
  await page.keyboard.press("Alt+Enter");
  await actions.getByRole("button", { name: "Note", exact: true }).click();
  await actions.getByRole("textbox", { name: "Note", exact: true }).fill(long);
  await actions.getByRole("button", { name: "Pin note", exact: true }).click();
  await expect(page.locator(".study-scrap", { hasText: "Point 12:" })).toHaveCount(1);
  looks.push({ ...looks[1], pinned: 1 }); made.push("side note");
  await page.locator(".study-scrap", { hasText: "Point 12:" }).getByRole("button", { name: "Move", exact: true }).click();
  await side.getByRole("button", { name: "Move to tray", exact: true }).click();
  await expect(sideNote).toBeVisible();
  await tray.locator('[data-glass-tool="select"]').click();
  await releaseFocus(page);
  looks.push({ ...looks[1], pinned: 1, sideNote: 1 }); made.push("side note to tray");
  assert.deepEqual(await look(), looks.at(-1));
  const make = async (name, act) => {
    await act();
    await releaseFocus(page);
    await page.waitForTimeout(400);
    looks.push(await look()); made.push(name);
    row(name, "changes the app", !isDeepStrictEqual(looks.at(-1), looks.at(-2)), JSON.stringify(looks.at(-1)));
  };
  // The card goes first and on the other paragraph: its click must not land on the earlier card or the sticky made below.
  await make("card", async () => {
    await richOf(page).locator("p[data-cid]", { hasText: first }).click({ position: { x: 8, y: 8 } });
    await tray.locator('[data-glass-tool="card"]').press("Enter");
    const dialog = page.getByRole("dialog", { name: "New card" });
    await dialog.locator('[data-card-new-kind="ai"]').click();
    await dialog.locator("[data-card-new-question]").fill("Why interleave?");
    await dialog.locator("[data-card-new-submit]").click();
    await expect(dialog).toHaveCount(0);
    if (await page.locator("[data-card-title-edit]:focus").count()) await page.keyboard.press("Escape");
  });
  await make("side note delete", async () => {
    await sideNote.getByRole("button", { name: "Peel off", exact: true }).click();
    await expect(sideNote).toHaveCount(0);
  });
  await make("sticky note", async () => {
    await page.keyboard.press("n");
    await expect.poll(async () => (await screen(page)).notes).toBe(looks[1].notes + 1);
  });
  await make("layer hide", async () => { await hideInk.click(); await expect(hideInk).toHaveCount(0); });
  const arrive = async (index, name, check) => {
    const same = await expect.poll(look, { timeout: 6_000 }).toEqual(looks[index]).then(() => true, () => false);
    row(name, check, same, same ? "" : `${JSON.stringify(await look())}, wanted ${JSON.stringify(looks[index])}`);
  };
  for (const [undo, redo] of [["button", "button"], ["Control+z", "Control+Shift+Z"], ["Control+z", "Control+y"]]) {
    for (let index = made.length; index > 0; index--) {
      if (undo === "button") await tray.locator("[data-glass-undo]").click();
      else { await releaseFocus(page); await page.keyboard.press(undo); }
      await arrive(index - 1, made[index - 1], undo === "button" ? "Undo button undoes exactly it" : "Ctrl+Z undoes exactly it");
    }
    for (let index = 1; index <= made.length; index++) {
      if (redo === "button") await tray.locator("[data-glass-redo]").click();
      else { await releaseFocus(page); await page.keyboard.press(redo); }
      await arrive(index, made[index - 1], redo === "button" ? "Redo button redoes exactly it" : `${redo} redoes exactly it`);
    }
  }
  // A mark and Undo in the same breath, before the mark is stored: Undo takes back that mark and nothing older.
  const [stored] = await depth(page);
  await page.evaluate(() => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "n", bubbles: true, cancelable: true }));
    document.querySelector("[data-glass-undo]").click();
  });
  await expect.poll(async () => (await depth(page))[1], { timeout: 8_000 }).toBeGreaterThan(0).catch(() => {});
  await page.waitForTimeout(400);
  const after = await depth(page);
  row("sticky note, Undo at once", "one stored step back", isDeepStrictEqual(after, [stored, 1]), `depth ${JSON.stringify(after)}, wanted [${stored},1]`);
  await arrive(made.length, "sticky note, Undo at once", "Undo undoes exactly it");

  // A layer hidden and a mark added to it before the switch is stored: the mark shows the layer again, and one Undo
  // takes back that mark and the showing, never the hiding under them. The held write is a busy disk.
  const notesRow = rail.locator('[data-glass-layer-row="notes"]'), eye = name => notesRow.getByRole("button", { name: `${name} Notes & stickers layer`, exact: true });
  const [shown] = await depth(page), marks = await screen(page);
  await app.evaluate(() => {
    const held = new Promise(resolve => { globalThis.omarkieTestRelease = resolve; });
    globalThis.omarkieTestGlassHold = request => request?.action === "layer" && request.visible === false ? held : undefined;
  });
  await eye("Hide").click();
  await expect(eye("Show")).toBeVisible();
  await releaseFocus(page);
  await page.keyboard.press("n");
  await expect(eye("Hide"), "the new note shows its layer again").toBeVisible();
  await app.evaluate(() => { globalThis.omarkieTestGlassHold = undefined; globalThis.omarkieTestRelease(); });
  row("layer hide, sticky note at once", "two steps recorded", await settle(page, [shown + 2, 0]), JSON.stringify(await depth(page)));
  await expect.poll(async () => (await screen(page)).notes).toBe(marks.notes + 1);
  await page.waitForTimeout(400);
  await releaseFocus(page);
  await tray.locator("[data-glass-undo]").click();
  await settle(page, [shown + 1, 1]);
  await page.waitForTimeout(400);
  const hidden = await depth(page);
  if (process.env.OMARKIE_QA_DIR) await page.screenshot({ path: path.join(process.env.OMARKIE_QA_DIR, "undo-after-hide-and-note.png") });
  row("layer hide, sticky note at once", "Undo takes back the note, the layer stays hidden", isDeepStrictEqual(hidden, [shown + 1, 1]) && await eye("Show").count() === 1, `depth ${JSON.stringify(hidden)}, wanted [${shown + 1},1]`);

  // A note added while Clear layer is between two deletes: three steps, walked back one by one. The step under them is
  // not a Glass one, so an Undo too many shows as the side note coming back.
  const between = "Clear layer, sticky note in between", stands = made.indexOf("side note delete"), gone = stands + 1;
  for (let index = 0; index < 4; index++) { await tray.locator("[data-glass-undo]").click(); await page.waitForTimeout(400); }
  await arrive(stands, between, "back to where the side note still stands");
  await sideNote.getByRole("button", { name: "Peel off", exact: true }).click();
  await arrive(gone, between, "the side note is gone");
  const [under] = await depth(page), inkRow = rail.locator('[data-glass-layer-row="ink"]'), clear = inkRow.locator('[data-glass-layer-clear="ink"]');
  assert.equal(looks[gone].ink, 2, "two strokes to clear");
  await app.evaluate(() => {
    const held = new Promise(resolve => { globalThis.omarkieTestRelease = resolve; });
    globalThis.omarkieTestHeld = 0;
    globalThis.omarkieTestGlassHold = request => { if (request?.action === "delete") { globalThis.omarkieTestHeld++; return held; } };
  });
  await openLayerMore(inkRow);
  await clear.click();
  await clear.click();
  await expect.poll(() => app.evaluate(() => globalThis.omarkieTestHeld)).toBe(1);
  await releaseFocus(page);
  await page.keyboard.press("n");
  await expect.poll(async () => (await screen(page)).notes).toBe(looks[gone].notes + 1);
  await app.evaluate(() => { globalThis.omarkieTestGlassHold = undefined; globalThis.omarkieTestRelease(); });
  row(between, "three steps recorded", await settle(page, [under + 3, 0]), JSON.stringify(await depth(page)));
  const { ink: _ink, notes: _notes, ...rest } = looks[gone];
  for (const [left, ink, notes, check] of [[3, 0, 1, "the layer is clear, the note stands"], [2, 1, 1, "Undo brings back the last stroke cleared"], [1, 1, 0, "Undo takes back the note"], [0, 2, 0, "Undo brings back the first stroke cleared"]]) {
    if (left < 3) { await releaseFocus(page); await tray.locator("[data-glass-undo]").click(); }
    const want = { ...rest, ink, notes: looks[gone].notes + notes };
    const same = await settle(page, [under + left, 3 - left]) && await expect.poll(look, { timeout: 6_000 }).toEqual(want).then(() => true, () => false);
    row(between, check, same, same ? "" : `depth ${JSON.stringify(await depth(page))}, ${JSON.stringify(await look())}, wanted ${JSON.stringify(want)}`);
  }
  assert.deepEqual(errors, []);
} finally {
  await closeElectron(app);
  const failed = matrix.filter(item => item.result === "FAIL");
  console.table(matrix);
  if (process.env.OMARKIE_QA_DIR) await writeFile(path.join(process.env.OMARKIE_QA_DIR, "undo-matrix.json"), JSON.stringify(matrix, null, 2));
  if (failed.length) { console.error(`${failed.length} undo checks failed`); process.exitCode = 1; }
}
