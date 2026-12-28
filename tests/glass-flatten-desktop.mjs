import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import electron from "electron";
import { expect } from "playwright/test";
import { desktopElectron as launch } from "./desktop-launch.mjs";
import { decode } from "@toon-format/toon";
import { closeElectron, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";
import { flip } from "./display-switch.mjs";
import { requestBridge } from "../electron/tutor-transport.mjs";
import { closeView } from "./shell-views.mjs";

const home = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-glass-flatten-")));
const vault = path.join(home, "vault"), doc = "salt.md", file = path.join(vault, doc);
const heading = "Salt", first = "First paragraph with salt water.", last = "Last paragraph.";
const source = `# ${heading}\n\n${first}\n\n${last}\n`;
await mkdir(path.join(vault, ".obsidian"), { recursive: true });
await writeFile(path.join(vault, ".obsidian", "app.json"), JSON.stringify({ attachmentFolderPath: "assets" }));
await writeFile(file, source, "utf8");
const record = { id: "fixture", path: file, name: doc, content: source, savedContent: source, diskHash: createHash("sha256").update(source).digest("hex"), lineEnding: "\n" };
await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, activeId: record.id, folder: vault, documents: [record] }), "utf8");
const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: "en" });
delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;
const evidence = process.env.OMARKIE_QA_DIR ?? path.join(home, "shots");
await mkdir(evidence, { recursive: true });
const shot = (page, name) => page.screenshot({ path: path.join(evidence, `${name}.png`) });
const entry = fileURLToPath(new URL("../electron/omarkie-axi.mjs", import.meta.url));
async function axi(...args) {
  const { stdout } = await promisify(execFile)(electron, [entry, ...args], { cwd: vault, env: { ...env, ELECTRON_RUN_AS_NODE: "1" }, timeout: 30_000 });
  return decode(stdout);
}
const text = () => readFile(file, "utf8");
// Every note Glass knows has a line here; a note that never had a mark has none.
const glassNotes = () => readFile(path.join(vault, ".omarkie", "notes.jsonl"), "utf8").catch(error => { if (error.code === "ENOENT") return ""; throw error; });
const magnets = async () => (await axi("glass", "list", "--note", doc)).magnets.map(magnet => magnet.id).sort();
const richOf = page => page.locator(".document-editor:not([hidden]) .rich-document");
const glassOf = page => page.locator(".glass-layer[data-glass='on']");
const anchor = block => ({ version: 2, landmarks: [{ kind: "block", block, headings: [heading] }] });

async function ready(page) {
  await page.reload();
  await expect(richOf(page).getByRole("heading", { name: heading, exact: true })).toBeVisible();
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
}
async function learning(page, on) {
  if (process.platform !== "linux") {
    const button = page.getByRole("button", { name: "Layers" });
    if ((await button.getAttribute("aria-pressed")) !== String(on)) await button.click();
    await expect(richOf(page)).toHaveAttribute("contenteditable", String(!on));
    return;
  }
  if (!on) await closeView(page, "draw"); // drawing keeps the page read-only
  await flip(page, "Layers", on, async () => (await richOf(page).getAttribute("contenteditable")) === String(!on));
}
async function glassMenu(page, on) {
  if (process.platform !== "linux") {
    if (((await glassOf(page).count()) > 0) !== on) { await richOf(page).click({ position: { x: 4, y: 4 } }); await page.keyboard.press("g"); }
    await expect(glassOf(page)).toHaveCount(on ? 1 : 0);
    return;
  }
  await flip(page, "Draw", on, async () => ((await glassOf(page).count()) > 0) === on);
}
async function seed(page) {
  await page.evaluate(async ({ doc, heading, anchors }) => {
    const ok = async (name, request) => { const reply = await request; if (!reply.ok) throw new Error(`${name}: ${reply.error}`); };
    await ok("sticky", window.desktop.glass({ action: "add", note: doc, magnet: "m-sticky",
      fields: { kind: "sticky", text: "Remember this.", color: "yellow", w: 232, h: 168, folded: false, x: 0, y: 0, anchor: anchors.first } }));
    await ok("comment", window.desktop.glass({ action: "add", note: doc, magnet: "m-comment",
      fields: { kind: "comment", text: "Shorten this.", element: "last", elementKind: "paragraph", line: 5, headings: [heading], thread: [], anchor: anchors.last } }));
    await ok("ink", window.desktop.glass({ action: "add", note: doc, magnet: "m-ink", fields: { kind: "ink", layer: "ink", tool: "pen", color: "#1d4ed8", size: 4,
      parts: [{ box: { kind: "block" }, anchor: anchors.last, points: [[0.1, 0.1, 0.5], [0.3, 0.4, 0.5]] }] } }));
    await ok("prompt", window.desktop.glass({ action: "add", note: doc, magnet: "m-prompt",
      fields: { kind: "card", card: "prompt", question: "Why salt?", answer: "Osmosis.", anchor: anchors.first } }));
  }, { doc, heading, anchors: { first: anchor(first), last: anchor(last) } });
}
async function highlight(page) {
  await page.evaluate(async ({ first, heading }) => {
    const quote = "salt water";
    const reply = await window.desktop.readingStore("fixture", { action: "put", item: {
      id: "mark-salt", type: "mark", sheet: "highlights", anchor: { quote, block: first, headings: [heading], line: 3 },
      start: first.indexOf(quote), end: first.indexOf(quote) + quote.length, colour: "amber" } });
    if (!reply.ok) throw new Error(`highlight: ${reply.error}`);
  }, { first, heading });
}
async function liveMarks(page) {
  return page.evaluate(async () => {
    const reply = await window.desktop.readingStore("fixture", { action: "list", types: ["mark"] });
    return (reply.value ?? []).filter(item => item.type === "mark" && !item.deleted).map(item => item.id);
  });
}

const app = await launch.launch({ args: [process.cwd(), ...headlessArguments], env });
try {
  const page = await app.firstWindow(), errors = [], requests = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("request", request => { if (/^https?:/.test(request.url())) requests.push(request.url()); });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
  const open = page.locator("[data-glass-flatten-open]").filter({ visible: true }).first();
  const panel = page.locator("[data-glass-flatten]");
  const hunks = panel.locator("[data-glass-flatten-hunk]");
  const undo = panel.locator("[data-glass-flatten-undo]");
  await ready(page);

  // Bug: Flatten said "Glass note not found." on a note with highlights that never had anything on Glass.
  // This runs before the first mark: after one, the note is known to Glass and the bug cannot show.
  await highlight(page);
  await ready(page);
  await learning(page, true);
  assert.deepEqual(await liveMarks(page), ["mark-salt"]);
  assert.equal(await glassNotes(), "", "the note has never been on Glass");
  await open.click();
  await expect(panel).toBeVisible();
  await expect(hunks.or(panel.locator("p[role='alert']"))).toBeVisible();
  await shot(page, "flatten-highlight-only");
  await expect(hunks).toHaveCount(1);
  await expect(hunks).toHaveAttribute("data-glass-flatten-hunk", "hl-mark-salt");
  await expect(hunks).toContainText("First paragraph with ==salt water==.");
  await expect(panel.locator("p[role='alert']")).toHaveCount(0);
  assert.equal(await glassNotes(), "", "looking at the preview puts nothing on Glass");
  await panel.locator("[data-glass-flatten-accept]").click();
  await expect(panel.locator("[data-glass-flatten-done]")).toBeVisible();
  await expect.poll(text).toBe(source.replace("salt water", "==salt water=="));
  await expect.poll(() => liveMarks(page)).toEqual([]);
  await undo.click();
  await expect.poll(text).toBe(source);
  await expect.poll(() => liveMarks(page)).toEqual(["mark-salt"]);
  await expect(panel).toHaveCount(0);

  await seed(page);
  await ready(page);
  await learning(page, true);
  await glassMenu(page, true);
  await expect(page.locator('.glass-note[data-magnet="m-sticky"]')).toBeVisible();
  assert.deepEqual(await liveMarks(page), ["mark-salt"]);

  // Open: one diff, four ticked hunks, the review prompt stays on Glass, nothing written.
  assert.ok(await open.getAttribute("title"), "the Flatten button has a tooltip");
  await open.click();
  await expect(panel).toBeVisible();
  await expect(hunks).toHaveCount(4);
  assert.deepEqual((await hunks.evaluateAll(items => items.map(item => item.getAttribute("data-kind")))).sort(), ["comment", "highlight", "ink", "sticky"]);
  await expect(panel.locator("[data-glass-flatten-stay]")).toHaveCount(1);
  await expect(panel.locator("[data-glass-flatten-stay]")).toContainText(/review prompt/i);
  await expect(panel.locator("[data-glass-flatten-ai]")).toHaveCount(0);
  await expect(panel.locator("[data-glass-flatten-accept]")).toHaveText("Accept 4");
  for (const selector of ["[data-glass-flatten-accept]", "[data-glass-flatten-close]"]) {
    for (const control of await panel.locator(selector).all()) assert.ok(await control.getAttribute("title"), `${selector} has a tooltip`);
  }
  assert.equal(await text(), source, "preview writes nothing");
  await shot(page, "flatten-preview");

  // Escape closes the preview without writing, wherever the pointer left the focus.
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  assert.equal(await text(), source, "closing writes nothing");
  await open.click();
  await expect(hunks).toHaveCount(4);

  // Untick two by pointer and keyboard, accept the other two.
  await panel.locator('[data-glass-flatten-pick="m-comment"]').click();
  await panel.locator('[data-glass-flatten-pick="m-ink"]').focus();
  await page.keyboard.press("Space");
  await expect(panel.locator("[data-glass-flatten-accept]")).toHaveText("Accept 2");
  await panel.locator("[data-glass-flatten-accept]").click();
  await expect(panel.locator("[data-glass-flatten-done]")).toBeVisible();
  await expect.poll(text).toContain("==salt water==");
  const written = await text();
  assert.match(written, /> \[!note\]\n> Remember this\./);
  assert.doesNotMatch(written, /Shorten this/);
  assert.deepEqual(await magnets(), ["m-comment", "m-ink", "m-prompt"], "two stay on Glass");
  await expect.poll(() => liveMarks(page)).toEqual([]);
  await shot(page, "flatten-done");

  // Undo once: the note is byte-identical and the marks come back.
  assert.ok(await undo.getAttribute("title"));
  await undo.click();
  await expect.poll(text).toBe(source);
  // The undo restores the note's text before its marks, so a changed text does not mean the marks are back yet.
  await expect.poll(magnets).toEqual(["m-comment", "m-ink", "m-prompt", "m-sticky"]);
  await expect.poll(() => liveMarks(page)).toEqual(["mark-salt"]);
  await expect(panel).toHaveCount(0);

  // Glass Undo/Redo of a flatten, across a learning-mode remount: the study mark follows the ==text==.
  await open.click();
  await panel.locator('[data-glass-flatten-pick="m-comment"]').click();
  await panel.locator('[data-glass-flatten-pick="m-ink"]').click();
  await panel.locator("[data-glass-flatten-accept]").click();
  await expect(panel.locator("[data-glass-flatten-done]")).toBeVisible();
  await expect.poll(text).toContain("==salt water==");
  await expect.poll(() => liveMarks(page)).toEqual([]);
  await panel.locator("[data-glass-flatten-close]").first().click();
  await expect(panel).toHaveCount(0);
  await learning(page, false);
  await learning(page, true);
  await glassMenu(page, true);
  const trayUndo = page.locator("[data-glass-undo]").filter({ visible: true }).first();
  const trayRedo = page.locator("[data-glass-redo]").filter({ visible: true }).first();
  await expect(trayUndo).toBeEnabled();
  await trayUndo.click();
  await expect.poll(text).toBe(source);
  await expect.poll(() => liveMarks(page)).toEqual(["mark-salt"]);
  await expect(trayRedo).toBeEnabled();
  await trayRedo.click();
  await expect.poll(text).toContain("==salt water==");
  await expect.poll(() => liveMarks(page)).toEqual([]);
  await expect(trayUndo).toBeEnabled();
  await trayUndo.click();
  await expect.poll(text).toBe(source);
  await expect.poll(() => liveMarks(page)).toEqual(["mark-salt"]);
  await expect.poll(magnets).toEqual(["m-comment", "m-ink", "m-prompt", "m-sticky"]);

  // Accept takes every written mark off the page and out of its layer's count at once; Undo flatten draws them again.
  const drawn = () => page.evaluate(() => ({
    sticky: document.querySelectorAll('.glass-note[data-magnet="m-sticky"]').length,
    comment: document.querySelectorAll('[data-bubble="m-comment"]').length,
    ink: document.querySelectorAll('.glass-ink path[data-ink="m-ink"]').length,
    counts: Object.fromEntries(["notes", "comments", "ink"].map(layer => [layer, document.querySelector(`[data-glass-layer-row="${layer}"] > small`)?.textContent ?? ""])),
  }));
  // The Ink layer counts the stroke and the highlight.
  const whole = { sticky: 1, comment: 1, ink: 1, counts: { notes: "1", comments: "1", ink: "2" } };
  await expect.poll(drawn).toEqual(whole);
  await open.click();
  await expect(panel.locator("[data-glass-flatten-accept]")).toHaveText("Accept 4");
  await shot(page, "flatten-all-before");
  await panel.locator("[data-glass-flatten-accept]").click();
  await expect(panel.locator("[data-glass-flatten-done]")).toBeVisible();
  await expect.poll(text).toContain("Shorten this.");
  await expect.poll(drawn, { message: "every flattened mark leaves the page and its count" }).toEqual({ sticky: 0, comment: 0, ink: 0, counts: { notes: "", comments: "", ink: "" } });
  await shot(page, "flatten-all-done");
  await undo.click();
  await expect.poll(text).toBe(source);
  await expect(panel).toHaveCount(0);
  await expect.poll(drawn, { message: "Undo flatten draws them again" }).toEqual(whole);
  await shot(page, "flatten-all-undone");

  // A note changed on disk while previewing: no blind write, a fresh preview instead.
  await open.click();
  await expect(panel.locator("[data-glass-flatten-hunk]")).toHaveCount(4);
  const changed = `${source}\nAdded on disk.\n`;
  await writeFile(file, changed, "utf8");
  await panel.locator("[data-glass-flatten-accept]").click();
  await expect(panel.locator("[data-glass-flatten-stale]")).toBeVisible();
  assert.equal(await text(), changed, "a stale preview writes nothing");
  await expect(panel.locator("[data-glass-flatten-hunk]")).toHaveCount(4);
  await panel.locator("[data-glass-flatten-close]").first().click();
  await expect(panel).toHaveCount(0);
  await writeFile(file, source, "utf8");
  await ready(page);

  // A connected agent: the AI step appears ticked; a comment goes to the agent and comes back as a tracked edit.
  await expect.poll(() => requestBridge(vault, { op: "home" }, 1_200).then(value => Array.isArray(value?.asks)).catch(() => false)).toBe(true);
  const polled = requestBridge(vault, { op: "poll", owner: "Fixture tutor", wait: true }, 60_000);
  await open.click();
  const ai = panel.locator("[data-glass-flatten-ai]");
  await expect(ai).toBeChecked();
  for (const id of ["m-sticky", "m-ink", "hl-mark-salt"]) await panel.locator(`[data-glass-flatten-pick="${id}"]`).click();
  await expect(panel.locator("[data-glass-flatten-accept]")).toHaveText("Accept 1");
  await panel.locator("[data-glass-flatten-accept]").click();
  const { ask } = await polled;
  assert.equal(ask.verb, "propose");
  assert.equal(ask.paragraph, last);
  assert.equal(ask.question, "Shorten this.");
  await requestBridge(vault, { op: "reply", id: ask.id, text: "Shorter." }, 3_000);
  await expect(panel.locator("[data-glass-flatten-done]")).toBeVisible();
  const edits = page.locator('[data-layer-row="edits"]').filter({ visible: true }).first();
  await expect(edits).toBeVisible();
  await expect(edits.getByRole("button", { name: "Accept into Markdown", exact: true })).toBeVisible();
  await expect(edits.getByRole("button", { name: "Reject", exact: true })).toBeVisible();
  assert.equal(await text(), source, "the agent's rewrite waits for Accept");
  assert.deepEqual(await magnets(), ["m-comment", "m-ink", "m-prompt", "m-sticky"], "a comment sent to the agent stays until its edit is accepted");
  await shot(page, "flatten-edits-row");

  assert.deepEqual(errors, []);
  assert.deepEqual(requests, [], "flatten never reaches the network");
  console.log("PASS: flatten opens a note that only has highlights, previews one diff, writes only the ticked hunks, undoes byte for byte, re-previews a stale note, and routes comments to the agent as tracked edits");
} finally {
  await closeElectron(app);
}
