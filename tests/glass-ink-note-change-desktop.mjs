import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect as playwrightExpect } from "playwright/test";
import sharp from "sharp";
import { GlassService } from "../electron/glass-service.mjs";
import { ceiling } from "./app-readiness.mjs";
import { desktopElectron as launch } from "./desktop-launch.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";
import { useTool } from "./glass-tray.mjs";

// The mouse stays down while the keyboard changes or closes the note under it, which is how a stroke loses its note.
const expect = playwrightExpect.configure({ timeout: ceiling });
const home = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-ink-note-change-")));
const vault = path.join(home, "vault");
const texts = {
  "first.md": "# First note\n\nAlpha recalls the answer before looking it up in the book.\n\nBravo checks the dose twice.\n",
  "second.md": "# Second note\n\nCharlie writes down what was missed at the end of the day.\n\nDelta rests.\n",
};
await mkdir(vault, { recursive: true });
const picture = await sharp({ create: { width: 320, height: 200, channels: 3, background: "#dbeafe" } }).png().toBuffer();
const documents = [];
for (const [name, content] of Object.entries(texts)) {
  await writeFile(path.join(vault, name), content, "utf8");
  documents.push({ id: name, path: path.join(vault, name), name, content, savedContent: content, diskHash: createHash("sha256").update(content).digest("hex"), lineEnding: "\n" });
}
await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, activeId: "first.md", folder: vault, documents }), "utf8");
const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: "en", OMARKIE_TEST_GLASS_HOLD: "1" });
delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;

const app = await launch.launch({ args: [process.cwd(), ...headlessArguments], env });
const page = await app.firstWindow();
const problems = [], shots = process.env.OMARKIE_QA_DIR;
let checks = 0;
async function check(name, run) {
  checks += 1;
  // Each check starts on the first note, whatever the one before it left.
  try { await toFirst(); await run(await kept("first.md")); console.log(`PASS ${name}`); } catch (error) { problems.push(name); console.log(`FAIL ${name} :: ${error.message.slice(0, 900)}`); }
  await page.mouse.up();
  if (shots) await page.screenshot({ path: path.join(shots, `${String(checks).padStart(2, "0")}-${name.split(":")[0]}.png`) });
}

const tab = name => page.locator(`.note-tabs [data-note-tab][title="${name}"]`);
async function onPage(name) {
  await expect(tab(name)).toHaveAttribute("aria-selected", "true");
  await expect(page.locator(".document-editor:not([hidden]) .rich-document").getByRole("heading", { name: texts[name].split("\n")[0].slice(2), exact: true })).toBeVisible();
  await expect(page.locator(".glass-layer")).toHaveAttribute("data-glass", "on");
  await expect(page.locator(".glass-tray")).toBeVisible();
}
// From the keyboard, as a hand that holds the pen does it: a click would need the pointer that is drawing.
async function switchTo(name) {
  await tab(name).focus();
  await page.keyboard.press("Enter");
  await onPage(name);
}
// Ctrl+W and Ctrl+Shift+T as the window gets them: the menu accelerator, never a page-only key event.
const key = (keyCode, ...modifiers) => app.evaluate(({ BrowserWindow }, { keyCode, modifiers }) => {
  const contents = BrowserWindow.getAllWindows()[0].webContents;
  contents.sendInputEvent({ type: "keyDown", keyCode, modifiers });
  contents.sendInputEvent({ type: "keyUp", keyCode, modifiers });
}, { keyCode, modifiers });
async function toFirst() {
  if (!await page.locator(".glass-tray").count()) await page.getByTestId("draw-toggle").click();
  if (await tab("first.md").count()) return switchTo("first.md");
  await key("T", "control", "shift");
  await onPage("first.md");
}
const hold = async tool => {
  const button = page.locator(`.glass-tray [data-glass-tool="${tool}"]`);
  if (await button.getAttribute("aria-pressed") !== "true") await button.click();
  await expect(button).toHaveAttribute("aria-pressed", "true");
};
const way = async name => {
  await hold("highlighter");
  await page.locator(`button[data-ink-way="${name}"]`).click();
  await expect(page.locator(`button[data-ink-way="${name}"]`)).toHaveAttribute("aria-pressed", "true");
};
const boxOf = phrase => page.evaluate(phrase => {
  const walker = document.createTreeWalker(document.querySelector(".document-editor:not([hidden]) .rich-document"), NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const at = node.textContent.indexOf(phrase);
    if (at < 0) continue;
    const range = document.createRange();
    range.setStart(node, at); range.setEnd(node, at + phrase.length);
    const { left, right, top, bottom } = range.getBoundingClientRect();
    return { left, right, top, bottom, y: (top + bottom) / 2 };
  }
  throw new Error(`phrase not on the page: ${phrase}`);
}, phrase);
async function pressAcross(phrase) {
  const box = await boxOf(phrase);
  await page.mouse.move(box.left + 3, box.y);
  await page.mouse.down();
  await page.mouse.move(box.right - 3, box.y, { steps: 12 });
  return box;
}
// The hand goes on over the note that came up, then lets go.
async function carryOn() {
  await page.mouse.move(420, 640, { steps: 6 });
  await page.mouse.up();
}
const strokes = () => page.locator(".glass-ink path[data-ink]").evaluateAll(items => items.map(item => {
  const { left, right, top, bottom } = item.getBoundingClientRect();
  return { tool: item.dataset.inkTool, left, right, y: (top + bottom) / 2 };
}));
// What the store holds for a note, whatever is on screen.
const kept = note => page.evaluate(async ({ note, vault }) => {
  const reply = await window.desktop.glass({ action: "list", note, vault });
  return reply.value.magnets.map(magnet => magnet.fields.kind);
}, { note, vault });
const painted = () => page.evaluate(() => [...CSS.highlights].filter(([name]) => name.startsWith("study-"))
  .map(([name, ranges]) => `${name.slice(6)}: ${[...ranges].map(range => range.toString()).join(" ")}`));

try {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
  await expect(page.getByRole("heading", { name: "First note", exact: true })).toBeVisible();
  await page.getByTestId("draw-toggle").click();
  await onPage("first.md");

  await check("switch: a pen stroke in hand when another note comes up stays on the note it was drawn on", async before => {
    await hold("ink");
    const box = await pressAcross("recalls the answer before");
    await switchTo("second.md");
    await carryOn();
    await expect.poll(() => kept("first.md")).toEqual([...before, "ink"]);
    assert.deepEqual(await kept("second.md"), [], "nothing lands on the note that came up");
    assert.deepEqual(await strokes(), []);
    await key("Z", "control");
    await toFirst();
    assert.deepEqual(await kept("first.md"), [...before, "ink"], "Undo on the note that came up leaves it alone");
    await expect.poll(async () => (await strokes()).length).toBe(1);
    const [stroke] = await strokes(), now = await boxOf("recalls the answer before");
    assert.equal(stroke.tool, "pen");
    assert.ok(Math.abs(stroke.left - now.left) < 12 && Math.abs(stroke.right - now.right) < 12 && Math.abs(stroke.y - now.y) < 6,
      `the stroke lies on the words it was drawn on: ${JSON.stringify({ stroke, now, box })}`);
  });

  await check("close: a highlighter stroke in hand when its note closes is there when the note opens again", async before => {
    const drawn = (await strokes()).map(stroke => stroke.tool);
    await way("straight");
    await pressAcross("checks the dose");
    await key("W", "control");
    await expect(tab("first.md")).toHaveCount(0);
    await carryOn();
    await expect.poll(() => kept("first.md")).toEqual([...before, "ink"]);
    assert.deepEqual(await kept("second.md"), []);
    await toFirst();
    await expect.poll(async () => (await strokes()).map(stroke => stroke.tool)).toEqual([...drawn, "highlighter"]);
  });

  await check("draw: a pen stroke in hand when Draw closes is on the page when Draw opens again", async before => {
    const drawn = (await strokes()).length;
    await hold("ink");
    await pressAcross("Alpha recalls");
    await page.getByTestId("draw-toggle").focus();
    await page.keyboard.press("Enter");
    await expect(page.locator(".glass-tray")).toHaveCount(0);
    await carryOn();
    await expect.poll(() => kept("first.md")).toEqual([...before, "ink"]);
    await page.getByTestId("draw-toggle").click();
    await onPage("first.md");
    await expect.poll(async () => (await strokes()).length).toBe(drawn + 1);
  });

  await check("words: a highlight along the words in hand when another note comes up colours those words", async () => {
    await way("words");
    await pressAcross("looking it up");
    await switchTo("second.md");
    await carryOn();
    assert.deepEqual(await painted(), [], "the note that came up is not coloured");
    await toFirst();
    await expect.poll(painted).toEqual(["yellow: looking it up"]);
  });

  await check("words-close: a highlight along the words in hand when its note closes is there when the note opens again", async () => {
    await way("words");
    await pressAcross("Bravo checks");
    await key("W", "control");
    await expect(tab("first.md")).toHaveCount(0);
    await carryOn();
    await toFirst();
    await expect.poll(async () => (await painted()).join(" ")).toContain("Bravo checks");
  });

  await check("trace: a stroke in hand on a picture's tracing sheet stays when another note comes up", async () => {
    await page.locator("[data-glass-file]").setInputFiles({ name: "diagram.png", mimeType: "image/png", buffer: picture });
    await expect(page.locator(".glass-image")).toBeVisible();
    await useTool(page, '[data-glass-tool="trace"]');
    const surface = page.locator(".glass-image [data-trace-surface]");
    await expect(surface).toBeVisible();
    const box = await surface.boundingBox();
    await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.4);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.4, { steps: 8 });
    await switchTo("second.md");
    await carryOn();
    // The picture is a mark of its own.
    await expect.poll(async () => (await kept("first.md")).filter(kind => kind === "trace")).toEqual(["trace"]);
    assert.deepEqual(await kept("second.md"), []);
  });

  await check("refused: when the store refuses the stroke, the note that came up says which note lost it", async before => {
    await hold("ink");
    await app.evaluate(() => { globalThis.omarkieTestGlassHold = request => { if (request?.action === "add") throw new Error("The disk is full."); }; });
    await pressAcross("in the book");
    await switchTo("second.md");
    await carryOn();
    await expect(page.locator(".toast")).toContainText("A change to “first.md” was not kept. The disk is full.");
    await app.evaluate(() => { globalThis.omarkieTestGlassHold = undefined; });
    assert.deepEqual(await kept("first.md"), before);
    assert.deepEqual(await kept("second.md"), []);
  });

  for (const [name, content] of Object.entries(texts)) assert.equal(await readFile(path.join(vault, name), "utf8"), content, `${name} is not rewritten`);

  // Last, since the window goes with the pen still down.
  await toFirst();
  await hold("ink");
  const before = (await kept("first.md")).length;
  await pressAcross("Bravo checks");
  const gone = app.waitForEvent("close", { timeout: ceiling });
  await app.evaluate(({ app }) => { app.quit(); });
  await gone;
  const service = await new GlassService({ root: vault, appData: home }).open({ passive: true });
  const { magnets } = await service.request({ action: "list", note: "first.md" });
  await service.close();
  checks += 1;
  if (magnets.length === before + 1) console.log("PASS quit: a pen stroke in hand when the app quits is stored");
  else problems.push(`quit: ${magnets.length} marks stored, ${before + 1} drawn`);

  assert.deepEqual(problems, [], `${problems.length} of ${checks} checks failed`);
  console.log(`glass-ink-note-change-desktop: ok, ${checks} checks`);
} finally {
  await closeElectron(app);
  await rm(home, { recursive: true, force: true });
}
