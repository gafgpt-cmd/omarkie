// Text over a Glass field's limit is never cut: it stays on screen with the reason, survives a reload and is saved once shortened.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import electron from "electron";
import sharp from "sharp";
import { expect } from "playwright/test";
import { decode } from "@toon-format/toon";
import { cardDefaults } from "../shared/glass-cards.mjs";
import { labelDefaults } from "../shared/glass-labels.mjs";
import { desktopElectron as launch } from "./desktop-launch.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment, openGlassFromSaved } from "./desktop-window.mjs";
import { useTool } from "./glass-tray.mjs";

if (process.platform === "win32") process.exit(0);
// stickyDefaults.textLimit lives in TypeScript.
const stickyLimit = 20_000;
const home = await mkdtemp(path.join(os.tmpdir(), "omarkie-glass-long-"));
const vault = path.join(home, "vault"), doc = "review.md";
await mkdir(vault, { recursive: true });
const heading = "Nerve review";
const first = "The median nerve travels through the carpal tunnel and supplies the thenar muscles.";
const second = "A second paragraph gives the margin room for a pin.";
const source = `# ${heading}\n\n${first}\n\n${second}\n`;
await writeFile(path.join(vault, doc), source, "utf8");
const scene = `<svg xmlns="http://www.w3.org/2000/svg" width="360" height="240"><rect width="360" height="240" fill="#e7efe6"/></svg>`;
const photo = await sharp(Buffer.from(scene)).png().toBuffer();
const entry = fileURLToPath(new URL("../electron/omarkie-axi.mjs", import.meta.url));

function session(folder, name, content) {
  const file = path.join(folder, name);
  return { version: 1, activeId: "fixture", folder, documents: [{ id: "fixture", path: file, name,
    content, savedContent: content, diskHash: createHash("sha256").update(content).digest("hex"), lineEnding: "\n" }] };
}
async function boot(data = home, text = source) {
  await mkdir(data, { recursive: true });
  await writeFile(path.join(data, "session.json"), JSON.stringify(session(vault, doc, text)), "utf8");
  const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: data, OMARKIE_LANGUAGE: "en" });
  delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;
  const app = await launch.launch({ args: [process.cwd(), ...headlessArguments], env });
  const page = await app.firstWindow();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  return { app, page, env, errors };
}
async function axiIn(folder, env, ...args) {
  const { stdout } = await promisify(execFile)(electron, [entry, ...args], { cwd: folder, env: { ...env, ELECTRON_RUN_AS_NODE: "1" }, timeout: 60_000 });
  return decode(stdout);
}
async function resize(app, page, width, height = 900) {
  await app.evaluate(({ BrowserWindow }, [width, height]) => BrowserWindow.getAllWindows()[0].setContentSize(width, height), [width, height]);
  await expect.poll(() => page.evaluate(() => [innerWidth, innerHeight])).toEqual([width, height]);
}
async function openGlass(page) {
  const rich = page.locator(".document-editor:not([hidden]) .rich-document");
  await expect(rich.getByRole("heading", { name: heading, exact: true })).toBeVisible({ timeout: 30_000 });
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
  if (process.platform === "linux") {
    await page.getByRole("button", { name: "Display", exact: true }).click();
    const item = page.getByRole("menuitemcheckbox", { name: "Layers", exact: true });
    if ((await item.getAttribute("aria-checked")) !== "true") await item.click();
    await page.keyboard.press("Escape");
  }
  await expect(rich).toHaveAttribute("contenteditable", "false");
  // The pointer resting on text asks the vault index for concept cards; start only once the index answers, or that
  // request fails some runs and not others.
  await expect.poll(() => page.evaluate(() => window.desktop.glass({ action: "concepts" }).then(() => true, () => false)), { timeout: 20_000 }).toBe(true);
  await rich.click({ position: { x: 4, y: 4 } });
  await openGlassFromSaved(page);
  await expect(page.locator(".glass-layer")).toHaveAttribute("data-glass", "on");
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:glass-ready").length > 0);
  return rich;
}
async function dropPhoto(page) {
  const block = page.locator(".rich-document > [data-cid]", { hasText: second }).first();
  const box = await block.boundingBox();
  assert.ok(box, "paragraph is on screen");
  await page.evaluate(async ({ point, bytes, name }) => {
    const binary = atob(bytes);
    const data = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++) data[index] = binary.charCodeAt(index);
    const transfer = new DataTransfer();
    transfer.items.add(new File([data], name, { type: "image/png" }));
    const scroller = document.querySelector(".rich-scroller");
    scroller.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, clientX: point.x, clientY: point.y, dataTransfer: transfer }));
    scroller.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, clientX: point.x, clientY: point.y, dataTransfer: transfer }));
  }, { point: { x: box.x + 36, y: box.y + 16 }, bytes: photo.toString("base64"), name: "median nerve.png" });
}

const { app, page, env, errors } = await boot();
const rich = page.locator(".document-editor:not([hidden]) .rich-document");
const fields = async kind => (await axiIn(vault, env, "glass", "list", "--note", doc)).magnets.find(magnet => magnet.fields.kind === kind)?.fields;
const reason = scope => scope.locator(".glass-sheet-over").first();
// Inserted through the keyboard pipeline, as a paste is, so a maxLength on the field would cut it here.
async function paste(field, text) {
  await field.focus();
  await page.keyboard.press("Control+A");
  await page.keyboard.insertText(text);
}
async function reload() {
  await page.reload();
  await expect(rich.getByRole("heading", { name: heading, exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".glass-layer")).toHaveAttribute("data-glass", "on");
}
const failures = [];
async function check(name, run) {
  try { await run(); console.log(`${name}: ok`); }
  catch (error) { failures.push(`${name}: ${error.message.split("\n").slice(0, 6).join(" ")}`); }
  await page.keyboard.press("Escape");
  await reload();
}

try {
  await resize(app, page, 1440);
  await openGlass(page);

  await check("sticky note", async () => {
    await useTool(page, '[data-glass-tool="sticky"]');
    const box = await rich.locator("p[data-cid]", { hasText: second }).boundingBox();
    await page.mouse.click(box.x + 60, box.y + 8);
    const field = page.locator(".glass-note textarea");
    const long = "n".repeat(stickyLimit + 5);
    await paste(field, long);
    await expect(field).toHaveValue(long);
    await expect(reason(page.locator(".glass-note"))).toBeVisible();
    await reload();
    await expect(field).toHaveValue(long);
    await paste(field, "Shortened note");
    await expect.poll(async () => (await fields("sticky"))?.text, { timeout: 15_000 }).toBe("Shortened note");
  });

  await check("card question and title", async () => {
    const dialog = page.getByRole("dialog", { name: "New card" });
    const question = dialog.locator("[data-card-new-question]");
    const newCard = async () => {
      await rich.locator("p[data-cid]", { hasText: first }).click();
      await page.locator('[data-glass-tool="card"]').press("Enter");
      await expect(dialog).toBeVisible();
    };
    await newCard();
    await dialog.locator('[data-card-new-kind="ai"]').click();
    const long = "q".repeat(cardDefaults.questionLimit + 5);
    await paste(question, long);
    await expect(question).toHaveValue(long);
    await expect(reason(dialog)).toBeVisible();
    await expect(dialog.locator("[data-card-new-submit]")).toBeDisabled();
    await reload();
    await newCard();
    await expect(question).toHaveValue(long);
    await paste(question, "Why?");
    await dialog.locator("[data-card-new-submit]").click();
    await expect(dialog).toHaveCount(0);
    const title = page.locator("[data-card-title-edit]");
    const name = "t".repeat(cardDefaults.titleLimit + 5);
    await paste(title, name);
    await title.press("Enter");
    await expect(title).toHaveValue(name);
    await expect(reason(page.locator(".glass-card"))).toBeVisible();
    await reload();
    await expect(title).toHaveValue(name);
    // A refused Enter must not stop leaving the field from saving the shortened name.
    await title.press("Enter");
    await paste(title, "Short title");
    await title.blur();
    await expect.poll(async () => (await fields("card"))?.title, { timeout: 15_000 }).toBe("Short title");
  });

  await dropPhoto(page);
  const image = page.locator(".glass-image");
  await expect(image.locator("[data-glass-image-source]")).toBeVisible({ timeout: 20_000 });

  await check("image label", async () => {
    await useTool(page, '[data-glass-tool="label"]');
    const box = await image.locator("[data-glass-image-body]").boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    const input = page.locator("[data-label-input]");
    const long = "l".repeat(labelDefaults.textLimit + 5);
    await paste(input, long);
    await input.press("Enter");
    await expect(input).toHaveValue(long);
    await expect(reason(page.locator("[data-label]"))).toBeVisible();
    await reload();
    await expect(input).toHaveValue(long);
    await paste(input, "Median nerve");
    await input.press("Enter");
    await expect.poll(async () => (await fields("label"))?.text, { timeout: 15_000 }).toBe("Median nerve");
  });

  await check("tracing sheet label", async () => {
    await useTool(page, '[data-glass-tool="trace"]');
    const input = page.locator("[data-trace-label-text]");
    const long = "s".repeat(labelDefaults.textLimit + 5);
    await paste(input, long);
    await expect(input).toHaveValue(long);
    await expect(reason(page.locator('[data-glass-palette="trace"]'))).toBeVisible();
    await reload();
    await useTool(page, '[data-glass-tool="trace"]');
    await expect(input).toHaveValue(long);
  });

  assert.deepEqual(failures, []);
  assert.deepEqual(errors, []);
  console.log("glass-long-text-desktop: ok");
} finally {
  await closeElectron(app).catch(() => {});
}
