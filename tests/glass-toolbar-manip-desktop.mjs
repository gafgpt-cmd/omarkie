import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { rmSync } from "node:fs";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import electron from "electron";
import sharp from "sharp";
import { decode } from "@toon-format/toon";
import { expect } from "playwright/test";
import { desktopElectron as launch } from "./desktop-launch.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";
import { useTool } from "./glass-tray.mjs";

if (process.platform === "win32") process.exit(0);

const home = await mkdtemp(path.join(os.tmpdir(), "omarkie-glass-toolbar-manip-"));
process.once("exit", () => rmSync(home, { recursive: true, force: true }));

const vault = path.join(home, "vault");
const doc = "toolbar-manip.md";
const file = path.join(vault, doc);
const first = "Kerma is the kinetic energy released per unit mass of tissue.";
const second = "Spaced retrieval improves retention across clinical rotations.";
const source = `# Glass Toolbar & Manipulation\n\n${first}\n\n${second}\n\n![Figure](figure.png)\n`;
await mkdir(vault);
await writeFile(file, source, "utf8");
await writeFile(path.join(vault, "figure.png"), await sharp({ create: { width: 320, height: 220, channels: 3, background: "#8ab3d7" } }).png().toBuffer());

const record = {
  id: "fixture",
  path: file,
  name: doc,
  content: source,
  savedContent: source,
  diskHash: createHash("sha256").update(source).digest("hex"),
  lineEnding: "\n",
};
await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, activeId: record.id, folder: vault, documents: [record] }), "utf8");

const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: "en" });
delete env.OMARKIE_DEV_URL;
delete env.ELECTRON_RUN_AS_NODE;

const entry = fileURLToPath(new URL("../electron/omarkie-axi.mjs", import.meta.url));
async function axi(...args) {
  const { stdout } = await promisify(execFile)(electron, [entry, ...args], {
    cwd: vault,
    env: { ...env, ELECTRON_RUN_AS_NODE: "1" },
    timeout: 30_000,
  });
  return decode(stdout);
}

const overlap = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

const app = await launch.launch({ args: [process.cwd(), ...headlessArguments], env });
try {
  const page = await app.firstWindow();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(1440);

  const rich = page.locator(".document-editor:not([hidden]) .rich-document");
  await expect(rich.getByRole("heading", { name: "Glass Toolbar & Manipulation", exact: true })).toBeVisible({ timeout: 30_000 });
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);

  await page.getByRole("button", { name: "Display", exact: true }).click();
  const learning = page.getByRole("menuitemcheckbox", { name: "Layers", exact: true });
  if ((await learning.getAttribute("aria-checked")) !== "true") await learning.click();
  await page.keyboard.press("Escape");
  await rich.click({ position: { x: 4, y: 4 } });
  if (!await page.evaluate(async () => (await window.desktop.glassState({ action: "read" })).value?.visible === true)) {
    await page.keyboard.press("g");
  }
  await expect(page.locator(".glass-layer")).toHaveAttribute("data-glass", "on", { timeout: 15_000 });
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:glass-ready").length > 0);

  const tray = page.locator("[data-glass-tray]");
  const p1 = await rich.getByText(first, { exact: true }).boundingBox();
  const p2 = await rich.getByText(second, { exact: true }).boundingBox();
  assert.ok(p1 && p2, "paragraphs are laid out");

  // 1. Toolbar layout: no consecutive dividers and status stays on the second row (no orphan 3rd row).
  const trayLayout = await tray.evaluate(element => {
    const buttons = [...element.querySelectorAll("button")].map(button => Math.round(button.getBoundingClientRect().top / 10) * 10);
    const rows = [...new Set(buttons)];
    const status = element.querySelector(".glass-tray-status")?.getBoundingClientRect();
    const consecutiveRules = [...element.children].some((child, index, all) =>
      child.classList.contains("glass-tray-rule") && all[index + 1]?.classList.contains("glass-tray-rule"));
    return { rows: rows.length, statusTop: status ? Math.round(status.top) : 0, lastRowTop: Math.max(...rows), consecutiveRules };
  });
  assert.equal(trayLayout.consecutiveRules, false, "no double vertical separator in Glass tray");
  assert.ok(trayLayout.rows <= 2, `tray fits in 2 rows at 1440px (got ${trayLayout.rows})`);
  assert.ok(Math.abs(trayLayout.statusTop - trayLayout.lastRowTop) <= 16, `status stays on last button row (${JSON.stringify(trayLayout)})`);

  // 2. Popover & notice collision guards: Trash hides open palette; Trace notice clears palette; switching tool clears stale notice.
  await tray.locator('[data-glass-tool="sticker"]').click();
  await expect(page.locator('[data-glass-palette="sticker"]')).toBeVisible();
  await tray.locator("[data-glass-trash]").click();
  await expect(page.locator(".glass-trash")).toBeVisible();
  await expect(page.locator('[data-glass-palette="sticker"]')).toHaveCount(0);
  await tray.locator("[data-glass-trash]").click();
  await expect(page.locator(".glass-trash")).toHaveCount(0);
  await expect(page.locator('[data-glass-palette="sticker"]')).toBeVisible();

  await useTool(page, '[data-glass-tool="trace"]');
  await expect(page.locator('[data-glass-palette="trace"]')).toBeVisible();
  await expect(page.locator(".glass-notice")).toBeVisible();
  const traceOverlap = await page.evaluate(() => {
    const pal = document.querySelector('[data-glass-palette="trace"]')?.getBoundingClientRect();
    const notice = document.querySelector(".glass-notice")?.getBoundingClientRect();
    return pal && notice ? { palTop: pal.top, noticeBottom: notice.bottom } : null;
  });
  assert.ok(traceOverlap && traceOverlap.noticeBottom <= traceOverlap.palTop + 0.5, `notice clears trace palette (${JSON.stringify(traceOverlap)})`);
  await useTool(page, '[data-glass-tool="measure"]');
  await expect(page.locator(".glass-notice")).toHaveCount(0);

  // 3. Sticky creation auto-returns to select; clicking empty page neither spawns an extra sticky nor leaves selection stuck.
  await useTool(page, '[data-glass-tool="sticky"]');
  await page.mouse.click(p1.x + 20, p1.y + 8);
  await expect(page.locator(".glass-note")).toHaveCount(1);
  await expect(tray.locator('[data-glass-tool="select"]')).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.type("One sticky only");
  await page.keyboard.press("Escape");
  await page.mouse.click(p2.x + 320, p2.y + 8);
  await page.waitForTimeout(120);
  await expect(page.locator(".glass-note")).toHaveCount(1);
  await expect(page.locator(".glass-note[data-selected]")).toHaveCount(0);

  // 4. Dragging across placement surface while sticky or sticker tool is armed does NOT spawn accidental marks.
  await useTool(page, '[data-glass-tool="sticky"]');
  await page.mouse.move(p2.x + 120, p2.y + 8);
  await page.mouse.down();
  await page.mouse.move(p2.x + 180, p2.y + 24, { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(120);
  await expect(page.locator(".glass-note")).toHaveCount(1);

  await tray.locator('[data-glass-tool="sticker"]').click();
  await page.mouse.move(p2.x + 120, p2.y + 8);
  await page.mouse.down();
  await page.mouse.move(p2.x + 170, p2.y + 20, { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(120);
  await expect(page.locator(".glass-sticker")).toHaveCount(0);

  // 5. Place a sticker cleanly, verify vinyl finish, controls, keyboard rotation, micro-jitter stability, and X-ray clearance at 980px.
  await page.locator('[data-glass-palette="sticker"] [data-sticker="star"]').click();
  await page.mouse.click(p2.x + 260, p2.y + 8);
  const star = page.locator('.glass-sticker[data-sticker="star"]');
  await expect(star).toHaveCount(1);
  const starId = await star.getAttribute("data-magnet");
  await expect(star.locator("svg, img")).toHaveCount(1);
  await expect(star.locator("[data-sticker-rotate]")).toBeVisible();
  await expect(star.locator("[data-sticker-delete]")).toBeVisible();
  await expect(star.locator(".glass-sticker-grip")).toBeVisible();
  const stickerPolish = await star.evaluate(node => {
    const gripBefore = getComputedStyle(node.querySelector(".glass-sticker-grip"), "::before").content;
    const rotate = node.querySelector("[data-sticker-rotate]").getBoundingClientRect();
    const del = node.querySelector("[data-sticker-delete]").getBoundingClientRect();
    return { gripBefore, rotate: { w: rotate.width, h: rotate.height }, del: { w: del.width, h: del.height } };
  });
  assert.ok(stickerPolish.gripBefore && stickerPolish.gripBefore !== "none" && stickerPolish.gripBefore !== '""', `resize grip has visible glyph (${stickerPolish.gripBefore})`);
  assert.ok(stickerPolish.rotate.w >= 24 && stickerPolish.rotate.h >= 24, "rotate handle >= 24px");
  assert.ok(stickerPolish.del.w >= 24 && stickerPolish.del.h >= 24, "delete handle >= 24px");

  // X-ray must stay single-line and clear the Sticker palette at narrow 980px.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(980, 760));
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(980);
  await page.waitForTimeout(150);
  const narrowRects = await page.evaluate(() => ({
    pal: document.querySelector('[data-glass-palette="sticker"]')?.getBoundingClientRect().toJSON(),
    xray: document.querySelector("[data-glass-selection]")?.getBoundingClientRect().toJSON(),
    tray: document.querySelector("[data-glass-tray]")?.getBoundingClientRect().toJSON(),
  }));
  assert.ok(narrowRects.pal && narrowRects.xray && narrowRects.tray, "palette, selection actions, and tray are visible at 980px");
  assert.ok(narrowRects.xray.height <= 36, `X-ray button stays single-line (${narrowRects.xray.height}px)`);
  assert.equal(overlap(narrowRects.pal, narrowRects.xray), false, `X-ray clears sticker palette at 980px (${JSON.stringify(narrowRects)})`);
  assert.equal(overlap(narrowRects.tray, narrowRects.xray), false, "X-ray clears tray at 980px");

  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(1440);
  await tray.locator('[data-glass-tool="select"]').click();

  // Micro-jitter click (2px) on sticker must select without moving it; keyboard ] rotates by 15 deg.
  await expect.poll(async () => (await axi("glass", "show", "--note", doc, "--magnet", starId)).magnet?.fields?.x, { timeout: 15_000 }).not.toBeUndefined();
  const starInitial = (await axi("glass", "show", "--note", doc, "--magnet", starId)).magnet.fields;
  const starBox = await star.boundingBox();
  await page.mouse.move(starBox.x + starBox.width / 2, starBox.y + starBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(starBox.x + starBox.width / 2 + 2, starBox.y + starBox.height / 2 + 1);
  await expect(star).not.toHaveClass(/is-lifting/);
  await page.mouse.up();
  await page.waitForTimeout(150);
  const starAfterJitter = (await axi("glass", "show", "--note", doc, "--magnet", starId)).magnet.fields;
  assert.deepEqual([starAfterJitter.x, starAfterJitter.y], [starInitial.x, starInitial.y], "micro-jitter click does not move sticker");

  await star.focus();
  await page.keyboard.press("]");
  await expect.poll(async () => (await axi("glass", "show", "--note", doc, "--magnet", starId)).magnet?.fields?.rotate).toBe(15);

  // 6. Pen 0px tap still makes a dot; a sub-8px arrow drag across two distinct ends does not spawn an arrow, a deliberate drag does.
  await tray.locator('[data-glass-tool="ink"]').click();
  await page.mouse.click(p2.x + 60, p2.y + 8);
  await page.waitForTimeout(200);
  await tray.locator('[data-glass-tool="arrow"]').click();
  const starEdge = await star.evaluate(node => {
    const box = node.getBoundingClientRect();
    const cx = box.left + box.width / 2, cy = box.top + box.height / 2;
    return { left: cx - node.offsetWidth / 2, top: cy - node.offsetHeight / 2, cx, cy };
  });
  const edgeTop = Math.max(starEdge.top, p2.y), edgeBottom = Math.min(starEdge.cy, p2.y + p2.height);
  assert.ok(edgeTop + 4 < edgeBottom, `sticker overlaps the paragraph line (${JSON.stringify({ starEdge, p2 })})`);
  const edgeY = (edgeTop + edgeBottom) / 2;
  await page.mouse.move(starEdge.left - 3, edgeY);
  await page.mouse.down();
  await page.mouse.move(starEdge.left + 4, edgeY, { steps: 3 });
  await page.mouse.up();
  await page.waitForTimeout(200);
  const arrows = async () => (await axi("glass", "list", "--note", doc)).magnets.filter(item => item.fields?.kind === "arrow").length;
  const allMagnets = (await axi("glass", "list", "--note", doc)).magnets;
  assert.equal(allMagnets.filter(item => item.fields?.kind === "ink").length, 1, "0px pen tap makes one ink dot");
  assert.equal(await arrows(), 0, "7px arrow drag from paragraph onto sticker creates no arrow magnet");
  await page.mouse.move(p1.x + 40, p1.y + p1.height / 2);
  await page.mouse.down();
  await page.mouse.move(starEdge.cx, starEdge.cy, { steps: 8 });
  await page.mouse.up();
  await expect.poll(arrows).toBe(1);

  assert.deepEqual(errors, []);
  console.log("PASS: Glass toolbar overlap/layout guards, sticker polish & controls, and accidental-creation prevention");
} finally {
  await closeElectron(app).catch(() => {});
}
