import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect } from "playwright/test";
import { desktopElectron as launch } from "./desktop-launch.mjs";
import sharp from "sharp";
import { closeElectron, headlessArguments, isolatedEnvironment, openGlassFromSaved } from "./desktop-window.mjs";

if (process.platform === "win32") process.exit(0);

const home = await mkdtemp(path.join(os.tmpdir(), "omarkie-glass-ink-tools-"));
const vault = path.join(home, "vault");
const doc = "ink-tools.md";
const file = path.join(vault, doc);
const heading = "Anatomy Notes";
const first = "The brachial plexus supplies the upper limb muscles and sensory innervation.";
const second = "Median nerve passes through the carpal tunnel beneath the flexor retinaculum.";
const third = "Ulnar nerve enters the forearm between the two heads of flexor carpi ulnaris.";
const source = `# ${heading}\n\n${first}\n\n${second}\n\n![Diagram](diagram.png)\n\n${third}\n`;

await mkdir(vault, { recursive: true });
const diagramSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200">
  <rect width="320" height="200" fill="#dbeafe"/>
  <circle cx="160" cy="100" r="60" fill="#ef4444"/>
  <rect x="24" y="24" width="60" height="44" fill="#22c55e"/>
</svg>`;
const imageBytes = await sharp(Buffer.from(diagramSvg)).png().toBuffer();
await writeFile(path.join(vault, "diagram.png"), imageBytes);
await writeFile(file, source, "utf8");
await writeFile(path.join(home, "session.json"), JSON.stringify({
  version: 1,
  activeId: "fixture",
  folder: vault,
  documents: [{
    id: "fixture",
    path: file,
    name: doc,
    content: source,
    savedContent: source,
    diskHash: createHash("sha256").update(source).digest("hex"),
    lineEnding: "\n",
  }],
}), "utf8");

const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: "en", OMARKIE_TEST_HIDDEN: "0" });
delete env.OMARKIE_DEV_URL;
delete env.ELECTRON_RUN_AS_NODE;

async function ready(page) {
  const rich = page.locator(".document-editor:not([hidden]) .rich-document");
  await expect(rich.getByRole("heading", { name: heading, exact: true })).toBeVisible({ timeout: 30_000 });
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
  if (process.platform === "linux") {
    await page.getByRole("button", { name: "Display", exact: true }).click();
    const item = page.getByRole("menuitemcheckbox", { name: "Learning mode", exact: true });
    if ((await item.getAttribute("aria-checked")) !== "true") await item.click();
    await page.keyboard.press("Escape");
  } else {
    const button = page.getByRole("button", { name: "Learning mode" });
    if ((await button.getAttribute("aria-pressed")) !== "true") await button.click();
  }
  await expect(rich).toHaveAttribute("contenteditable", "false");
  await rich.click({ position: { x: 4, y: 4 } });
  await openGlassFromSaved(page);
  await expect(page.locator(".glass-layer")).toHaveAttribute("data-glass", "on");
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:glass-ready").length > 0);
}

const app = await launch.launch({ args: [process.cwd(), ...headlessArguments], env });
const page = await app.firstWindow();
const errors = [];
page.on("pageerror", error => errors.push(error.message));

try {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
  await expect.poll(() => page.evaluate(() => [innerWidth, innerHeight])).toEqual([1440, 900]);
  await ready(page);

  const tray = page.locator(".glass-tray");
  await expect(tray).toBeVisible();

  // 1. Smart Ink: toggling on from Select arms Pen; natural mouse gestures convert cleanly.
  await tray.locator("[data-glass-magic]").click();
  await expect(tray.locator("[data-glass-magic]")).toHaveAttribute("aria-pressed", "false");
  await tray.locator("[data-glass-magic]").click();
  await expect(tray.locator("[data-glass-magic]")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("[data-ink-surface]")).toHaveAttribute("data-ink-tool", "pen");

  const p1Box = await page.locator(".rich-document p[data-cid]").first().boundingBox();
  const h1Box = await page.locator(".rich-document h1[data-cid]").first().boundingBox();
  const p2Box = await page.locator(".rich-document p[data-cid]").nth(1).boundingBox();
  assert.ok(p1Box && h1Box && p2Box);
  const line1 = await page.evaluate(() => {
    const paragraph = document.querySelector(".rich-document p[data-cid]");
    const range = document.createRange();
    range.selectNodeContents(paragraph);
    const rect = range.getClientRects()[0];
    return { left: rect.left, top: rect.top, bottom: rect.bottom, height: rect.height };
  });

  // Underline drawn slightly below the text baseline becomes a highlight.
  await page.mouse.move(line1.left + 10, line1.bottom + 4);
  await page.mouse.down();
  for (let i = 1; i <= 14; i++) await page.mouse.move(line1.left + 10 + i * 16, line1.bottom + 4 + Math.sin(i * 0.4) * 2);
  await page.mouse.up();
  await expect(page.locator('.glass-ink path[data-ink-tool="highlighter"]')).toHaveCount(1);
  await expect(page.locator('[data-glass-gesture="highlight"]')).toBeVisible();
  await page.locator("[data-gesture-dismiss]").click();

  // Slightly slanted mouse underline also becomes a highlight.
  await page.mouse.move(line1.left + 20, line1.top + line1.height * 0.7);
  await page.mouse.down();
  for (let i = 1; i <= 14; i++) await page.mouse.move(line1.left + 20 + i * 16, line1.top + line1.height * 0.7 + (i / 14) * 9);
  await page.mouse.up();
  await expect(page.locator('.glass-ink path[data-ink-tool="highlighter"]')).toHaveCount(2);
  await page.locator("[data-gesture-dismiss]").click();

  // Natural circle with overshoot opens a bubble that is clickable above the ink surface.
  const cx = line1.left + 110;
  const cy = (line1.top + line1.bottom) / 2;
  const rx = 75;
  const ry = 22;
  await page.mouse.move(cx + rx, cy);
  await page.mouse.down();
  for (let i = 1; i <= 36; i++) {
    const angle = (i / 32) * Math.PI * 2;
    await page.mouse.move(cx + Math.cos(angle) * rx, cy + Math.sin(angle) * ry);
  }
  await page.mouse.up();
  const bubblePanel = page.locator("[data-bubble-panel]");
  await expect(bubblePanel).toBeVisible();
  const bubbleBox = await bubblePanel.boundingBox();
  assert.ok(bubbleBox);
  const bubbleHit = await page.evaluate(({ x, y }) => {
    const element = document.elementFromPoint(x, y);
    return Boolean(element?.closest("[data-bubble-panel]"));
  }, { x: bubbleBox.x + bubbleBox.width / 2, y: bubbleBox.y + bubbleBox.height / 2 });
  assert.equal(bubbleHit, true, "open Smart Ink bubble must sit above the ink surface");
  await page.keyboard.press("Escape");
  await expect(bubblePanel).toHaveCount(0);
  if (await page.locator("[data-gesture-dismiss]").count()) await page.locator("[data-gesture-dismiss]").click();

  // Natural single-stroke arrow ending on the second barb becomes a connector.
  const ax0 = p1Box.x + 60;
  const ay0 = p1Box.y + p1Box.height * 0.5;
  const ax1 = h1Box.x + 80;
  const ay1 = h1Box.y + h1Box.height * 0.5;
  const adx = ax1 - ax0;
  const ady = ay1 - ay0;
  const alen = Math.hypot(adx, ady);
  const ux = adx / alen;
  const uy = ady / alen;
  const barbLeft = [ax1 - ux * 16 - uy * 12, ay1 - uy * 16 + ux * 12];
  const barbRight = [ax1 - ux * 16 + uy * 12, ay1 - uy * 16 - ux * 12];
  await page.mouse.move(ax0, ay0);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) await page.mouse.move(ax0 + (adx * i) / 12, ay0 + (ady * i) / 12);
  for (let i = 1; i <= 4; i++) await page.mouse.move(ax1 + ((barbLeft[0] - ax1) * i) / 4, ay1 + ((barbLeft[1] - ay1) * i) / 4);
  for (let i = 1; i <= 4; i++) await page.mouse.move(barbLeft[0] + ((ax1 - barbLeft[0]) * i) / 4, barbLeft[1] + ((ay1 - barbLeft[1]) * i) / 4);
  for (let i = 1; i <= 4; i++) await page.mouse.move(ax1 + ((barbRight[0] - ax1) * i) / 4, ay1 + ((barbRight[1] - ay1) * i) / 4);
  await page.mouse.up();
  await expect(page.locator("[data-arrow]")).toHaveCount(1);
  await expect(page.locator('[data-glass-gesture="connector"]')).toBeVisible();

  // Highlighter tool keeps its chosen color instead of being hijacked into yellow by Smart Ink.
  await tray.locator('[data-glass-tool="highlighter"]').click();
  await page.locator('[data-ink-colour="#f39bb8"]').click();
  await page.mouse.move(p2Box.x + 12, p2Box.y + p2Box.height * 0.5);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(p2Box.x + 12 + i * 16, p2Box.y + p2Box.height * 0.5);
  await page.mouse.up();
  await expect(page.locator('.glass-ink path[data-ink-tool="highlighter"][data-ink-colour="#f39bb8"]')).toHaveCount(1);

  // 2. Scissors (Rectangle & Lasso): clean palette layout, dense (>160 pt) lasso, thin rectangle, inline image crop.
  await tray.locator('[data-glass-tool="cutout"]').click();
  const cutoutLayout = await page.evaluate(() => {
    const rectBtn = document.querySelector('[data-cutout-mode="rect"]');
    const lassoBtn = document.querySelector('[data-cutout-mode="lasso"]');
    const doneBtn = document.querySelector("[data-cutout-cancel]");
    const measure = el => {
      const box = el.getBoundingClientRect();
      return { left: box.left, right: box.right, width: box.width, scrollWidth: el.scrollWidth };
    };
    return { rect: measure(rectBtn), lasso: measure(lassoBtn), done: measure(doneBtn) };
  });
  assert.ok(cutoutLayout.rect.width >= cutoutLayout.rect.scrollWidth - 1, "Rectangle button text must not clip");
  assert.ok(cutoutLayout.lasso.width >= cutoutLayout.lasso.scrollWidth - 1, "Lasso button text must not clip");
  assert.ok(cutoutLayout.done.width >= cutoutLayout.done.scrollWidth - 1, "Done button text must not clip");
  assert.ok(cutoutLayout.rect.right <= cutoutLayout.lasso.left + 0.5, "Rectangle and Lasso buttons must not overlap");

  // Dense 200-point freehand lasso drag simplifies cleanly instead of failing the 160-point limit.
  await page.locator('[data-cutout-mode="lasso"]').click();
  await page.mouse.move(p2Box.x + 180, p2Box.y + 20);
  await page.mouse.down();
  for (let i = 1; i <= 200; i++) {
    const angle = (i / 200) * Math.PI * 2;
    await page.mouse.move(p2Box.x + 110 + Math.cos(angle) * 70, p2Box.y + 20 + Math.sin(angle) * 18);
  }
  await page.mouse.up();
  await expect(page.locator(".glass-cutout")).toHaveCount(1, { timeout: 10_000 });
  const clipPath = await page.locator(".glass-cutout .glass-cutout-frame").first().evaluate(el => el.style.clipPath);
  assert.ok(clipPath.startsWith("polygon("), `lasso cutout clip-path was ${clipPath}`);

  // Wide thin single-line rectangle cutout (aspect > 20) clamps cleanly instead of failing.
  // A cut puts the tool down once it is stored; pressing before that would put it down by hand.
  await expect(tray.locator('[data-glass-tool="cutout"]')).toHaveAttribute("aria-pressed", "false", { timeout: 10_000 });
  await tray.locator('[data-glass-tool="cutout"]').click();
  await page.locator('[data-cutout-mode="rect"]').click();
  await page.mouse.move(p1Box.x + 10, p1Box.y + 4);
  await page.mouse.down();
  await page.mouse.move(p1Box.x + 420, p1Box.y + 18, { steps: 8 });
  await page.mouse.up();
  await expect(page.locator(".glass-cutout")).toHaveCount(2, { timeout: 10_000 });

  // Inline image rectangle cutout uses the image element box for a lossless crop.
  const inlineImgBox = await page.locator(".rich-document img").first().boundingBox();
  assert.ok(inlineImgBox);
  // A cut puts the tool down once it is stored; pressing before that would put it down by hand.
  await expect(tray.locator('[data-glass-tool="cutout"]')).toHaveAttribute("aria-pressed", "false", { timeout: 10_000 });
  await tray.locator('[data-glass-tool="cutout"]').click();
  await page.locator('[data-cutout-mode="rect"]').click();
  await page.mouse.move(inlineImgBox.x + inlineImgBox.width * 0.3, inlineImgBox.y + inlineImgBox.height * 0.2);
  await page.mouse.down();
  await page.mouse.move(inlineImgBox.x + inlineImgBox.width * 0.8, inlineImgBox.y + inlineImgBox.height * 0.8, { steps: 6 });
  await page.mouse.up();
  await expect(page.locator('.glass-cutout[data-source-kind="image"]')).toHaveCount(1, { timeout: 10_000 });

  // 3. Tracing Sheet: clean palette layout, auto-sheet on fresh GlassImage, valid highlighter widths, colored live stroke, labels.
  await tray.locator('[data-glass-tool="trace"]').click();
  const traceLayout = await page.evaluate(() => {
    const palette = document.querySelector('[data-glass-palette="trace"]');
    const penBtn = palette.querySelector('[data-trace-tool="pen"]');
    const hlBtn = palette.querySelector('[data-trace-tool="highlighter"]');
    const labelBtn = palette.querySelector("[data-trace-label-mode]");
    const input = palette.querySelector("[data-trace-label-text]");
    const notice = document.querySelector(".glass-notice");
    const box = el => {
      const rect = el.getBoundingClientRect();
      return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width, scrollWidth: el.scrollWidth };
    };
    return {
      palette: box(palette),
      pen: box(penBtn),
      hl: box(hlBtn),
      label: box(labelBtn),
      input: { ...box(input), position: getComputedStyle(input).position },
      notice: notice ? box(notice) : null,
    };
  });
  assert.ok(traceLayout.pen.width >= traceLayout.pen.scrollWidth - 1, "Pen button text must not clip");
  assert.ok(traceLayout.hl.width >= traceLayout.hl.scrollWidth - 1, "Highlighter button text must not clip");
  assert.ok(traceLayout.pen.right <= traceLayout.hl.left + 0.5, "Pen and Highlighter buttons must not overlap");
  assert.equal(traceLayout.input.position, "static", "Tracing label input must stay in-flow inside the palette");
  assert.ok(traceLayout.input.top >= traceLayout.palette.top && traceLayout.input.bottom <= traceLayout.palette.bottom,
    "Tracing label input must sit inside the palette bounds");
  if (traceLayout.notice) {
    assert.ok(traceLayout.notice.bottom <= traceLayout.palette.top + 1, "Notice must clear the open tracing palette");
  }

  // Add a fresh GlassImage while Tracing Sheet is active: drawing directly auto-creates the first sheet.
  await page.locator("[data-glass-file]").setInputFiles({ name: "anatomy.png", mimeType: "image/png", buffer: imageBytes });
  const glassImage = page.locator(".glass-image").first();
  await expect(glassImage).toBeVisible({ timeout: 15_000 });
  await expect(glassImage.locator("[data-trace-surface]")).toHaveCount(1);

  const imgBody = await glassImage.locator("[data-glass-image-body]").boundingBox();
  assert.ok(imgBody);
  await page.locator('[data-trace-colour="#b42318"]').click();
  await page.mouse.move(imgBody.x + imgBody.width * 0.15, imgBody.y + imgBody.height * 0.3);
  await page.mouse.down();
  await page.mouse.move(imgBody.x + imgBody.width * 0.75, imgBody.y + imgBody.height * 0.3, { steps: 6 });
  const liveFill = await glassImage.locator(".glass-trace-live path").getAttribute("fill");
  assert.equal(liveFill, "#b42318", "live trace stroke preview must match the selected color");
  await page.mouse.up();
  await expect(glassImage.locator(".glass-trace path")).toHaveCount(1, { timeout: 10_000 });

  // Tracing Highlighter exposes valid highlighter widths (16, 24) and saves strokes cleanly.
  await page.locator('[data-trace-tool="highlighter"]').click();
  const hlWidths = await page.locator("[data-trace-width]").evaluateAll(nodes => nodes.map(node => node.getAttribute("data-trace-width")));
  assert.deepEqual(hlWidths, ["16", "24"]);
  await page.locator('[data-trace-width="24"]').click();
  await page.mouse.move(imgBody.x + imgBody.width * 0.2, imgBody.y + imgBody.height * 0.55);
  await page.mouse.down();
  await page.mouse.move(imgBody.x + imgBody.width * 0.8, imgBody.y + imgBody.height * 0.55, { steps: 6 });
  await page.mouse.up();
  await expect(glassImage.locator(".glass-trace path")).toHaveCount(2, { timeout: 10_000 });

  // Label mode pins a typed label onto the tracing sheet.
  await page.locator("[data-trace-label-text]").fill("Biceps");
  await page.locator("[data-trace-label-mode]").click();
  await page.mouse.click(imgBody.x + imgBody.width * 0.5, imgBody.y + imgBody.height * 0.78);
  await expect(glassImage.locator("[data-sheet-label]")).toHaveText("Biceps");

  assert.deepEqual(errors, []);
  assert.equal(await readFile(file, "utf8"), source, "Glass tools never modify the source note");
  console.log("glass-ink-tools-desktop: ok");
} finally {
  await closeElectron(app).catch(() => {});
  await rm(home, { recursive: true, force: true }).catch(() => {});
}
