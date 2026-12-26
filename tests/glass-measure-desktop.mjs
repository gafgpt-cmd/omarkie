import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { expect } from "playwright/test";
import { desktopElectron as launch } from "./desktop-launch.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment, openGlassFromSaved } from "./desktop-window.mjs";
import { useTool } from "./glass-tray.mjs";

if (process.platform === "win32") process.exit(0);
// The ruler opened over a note whose pictures were not on the Glass looked dead: nothing drew and nothing said why.
const home = await mkdtemp(path.join(os.tmpdir(), "omarkie-glass-measure-"));
const vault = path.join(home, "vault"), file = path.join(vault, "Ruler.md");
const source = "# Ruler\n\nA paragraph to press by mistake.\n\n![Known line](line.png)\n\nLast words.\n";
await mkdir(vault, { recursive: true });
await writeFile(file, source, "utf8");
await sharp({ create: { width: 440, height: 300, channels: 3, background: "#c8d8e8" } }).png().toFile(path.join(vault, "line.png"));

const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: path.join(home, "data"), OMARKIE_LANGUAGE: "en" });
delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;
const app = await launch.launch({ args: [process.cwd(), ...headlessArguments, file], env });
try {
  const page = await app.firstWindow(), errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
  const rich = page.locator(".document-editor:not([hidden]) .rich-document");
  const picture = rich.locator('img[alt="Known line"]');
  await expect(picture).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Display", exact: true }).click();
  const layers = page.getByRole("menuitemcheckbox", { name: "Layers", exact: true });
  if ((await layers.getAttribute("aria-checked")) !== "true") await layers.click();
  await page.keyboard.press("Escape");
  await expect(rich).toHaveAttribute("contenteditable", "false");
  await rich.click({ position: { x: 4, y: 4 } });
  await openGlassFromSaved(page);
  await expect(page.locator(".glass-layer")).toHaveAttribute("data-glass", "on");

  await useTool(page, '[data-glass-tool="measure"]');
  const hint = page.locator("[data-measure-hint]"), mode = name => page.locator(`[data-measure-mode="${name}"]`);
  await expect(hint).toHaveText("Rulers work on pictures. Click a picture in the note, or add one.");
  await expect(page.locator("[data-measure-add]")).toBeVisible();
  await rich.getByText("A paragraph to press by mistake.").click();
  await expect(page.locator(".glass-notice")).toHaveText("Rulers work on pictures. Click a picture in the note, or add one.");

  // A press on the note's own picture brings one copy up, with the scale mode ready.
  await picture.click();
  const frame = page.locator(".glass-image");
  await expect(frame).toHaveCount(1, { timeout: 20_000 });
  await expect(mode("scale")).toHaveAttribute("aria-pressed", "true");
  await expect(hint).toHaveText("Drag along a length you know on the picture, then type its real value.");
  await expect(page.locator("[data-measure-add]")).toHaveCount(0);

  // Labels alone hid it before: the line had no stroke colour, so it never showed.
  const drawn = line => expect.poll(() => line.evaluate(node => {
    const style = getComputedStyle(node);
    return style.stroke !== "none" && Number.parseFloat(style.strokeWidth) >= 1;
  })).toBe(true);
  const drag = async (from, to) => {
    const box = await frame.locator("[data-glass-image-body]").boundingBox();
    await page.mouse.move(box.x + box.width * from[0], box.y + box.height * from[1]);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * to[0], box.y + box.height * to[1], { steps: 8 });
    await drawn(frame.locator(".glass-measure-live line"));
    await page.mouse.up();
  };
  await expect(frame.locator("[data-measure-surface]")).toBeVisible();
  await drag([0.2, 0.6], [0.7, 0.6]);
  await page.locator("[data-scale-length]").fill("50");
  await page.locator("[data-scale-unit]").selectOption("mm");
  await page.locator("[data-scale-precision]").selectOption("0");
  await page.locator("[data-scale-apply]").click();
  await expect(frame.locator("[data-scale-label]")).toHaveText("Scale: 50 mm");

  await drawn(frame.locator("[data-measure-calibration]"));

  // The scale is set, so the next drag measures without another press.
  await expect(mode("line")).toHaveAttribute("aria-pressed", "true");
  await drag([0.2, 0.75], [0.7, 0.75]);
  await expect(frame.locator("[data-measure-label]").filter({ hasText: "50 mm" })).toHaveCount(1);
  await drawn(frame.locator("[data-measure] line"));
  await mode("angle").click();
  for (const [x, y] of [[0.3, 0.88], [0.6, 0.88], [0.3, 0.7]]) {
    const box = await frame.locator("[data-glass-image-body]").boundingBox();
    await page.mouse.click(box.x + box.width * x, box.y + box.height * y);
  }
  await expect(frame.locator('[data-measure-label][data-measure-kind="angle"]')).toHaveText("90.0°");
  await page.screenshot({ path: path.join(home, "measure.png") });
  assert.equal(await readFile(file, "utf8"), source, "measuring leaves the note as it was");
  assert.deepEqual(errors, []);
  console.log(`Measure on a note picture: ${path.join(home, "measure.png")}`);
} finally { await closeElectron(app); }
