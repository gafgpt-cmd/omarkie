// Guards one Undo step for several pictures dropped at once: one Undo takes all of them away, one Redo brings all back.
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { expect as playwrightExpect } from "playwright/test";
import sharp from "sharp";
import { ceiling } from "./app-readiness.mjs";
import { closeElectron } from "./desktop-window.mjs";
import { launch, rich } from "./fold-desktop.mjs";
import { closeView, openView } from "./shell-views.mjs";

const expect = playwrightExpect.configure({ timeout: ceiling });
const note = "# Ward pictures\n\nFirst paragraph takes the pictures.\n\nSecond paragraph stays as it is.\n";
const names = ["knee [left] 1.png", "ñandú & co.png", "x-ray (2).png"];
const files = [];
const { app, page, errors, folder } = await launch("en", { "ward.md": note }, { async prepare(home) {
  const outside = path.join(home, "camera");
  await mkdir(outside);
  for (const [index, name] of names.entries()) {
    files.push(path.join(outside, name));
    await writeFile(files[index], await sharp({ create: { width: 240, height: 120 + index * 20, channels: 3, background: ["#8aa", "#a88", "#8a8"][index] } }).png().toBuffer());
  }
} });
const shot = async name => { if (process.env.OMARKIE_QA_DIR) await page.screenshot({ path: path.join(process.env.OMARKIE_QA_DIR, `${name}.png`), animations: "disabled" }); };
const source = page.locator(".document-editor:not([hidden]) .source-surface:not([hidden]) .cm-content");
const surface = () => rich(page).or(source).locator("visible=true").first();

try {
  const cdp = await page.context().newCDPSession(page);
  // The files come from outside the app, as a file manager drags them, all in one drop.
  async function drop() {
    const box = await surface().getByText("First paragraph takes the pictures.").boundingBox();
    const at = { x: box.x + 60, y: box.y + box.height / 2, data: { items: [], files, dragOperationsMask: 1 } };
    for (const type of ["dragEnter", "dragOver", "drop"]) await cdp.send("Input.dispatchDragEvent", { type, ...at });
  }
  async function once(name, count) {
    await drop();
    await expect.poll(count, { message: `${name}: every picture lands` }).toBe(3);
    await shot(`${name}-dropped`);
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(count, { message: `${name}: one Undo takes all of them away` }).toBe(0);
    await shot(`${name}-undone`);
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await expect.poll(count, { message: `${name}: one Redo brings them all back` }).toBe(3);
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(count, { message: `${name}: a second Undo takes all of them away again` }).toBe(0);
  }

  const pictures = () => rich(page).locator("img").count();
  await rich(page).getByText("Second paragraph").click();
  await once("page", pictures);
  await page.locator(".source-toggle").click();
  await expect(source).toBeVisible();
  await once("source", async () => (await source.innerText()).split("![").length - 1);
  await page.locator(".source-toggle").click();
  await expect(rich(page)).toBeVisible();
  await openView(page, "study");
  await page.waitForFunction(() => document.documentElement.dataset.studySelection === "ready");
  await once("study", () => page.locator(".study-image img").count());
  // With Study open as well, its panel takes the drop.
  await closeView(page, "study");
  await openView(page, "draw");
  await expect(page.locator(".glass-layer")).toHaveAttribute("data-glass", "on");
  await once("draw", () => page.locator(".glass-image").count());

  assert.equal(await readFile(path.join(folder, "ward.md"), "utf8"), note, "the note ends as it began");
  assert.deepEqual(errors, []);
  console.log("PASS: several pictures dropped at once are one step on the page, in the Markdown source, in Study and in Draw");
} finally {
  await closeElectron(app);
}
