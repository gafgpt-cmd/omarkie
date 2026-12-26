import { createHash } from "node:crypto";
import { copyFile, mkdir, mkdtemp, realpath, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect } from "playwright/test";
import { desktopElectron as electron } from "./desktop-launch.mjs";
import sharp from "sharp";
import { createTranslator } from "../shared/i18n.mjs";
import { assertSameRawSize, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";

// Shared driver for the Fold view desktop tests: a vault of `notes`, the first one active.
export async function launch(language, notes, { preferences, silentErrors, prepare } = {}) {
  const home = await realpath(await mkdtemp(path.join(os.tmpdir(), `omarkie-fold-${language}-`))), folder = path.join(home, "vault");
  await mkdir(folder, { recursive: true });
  const documents = [];
  for (const [name, content] of Object.entries(notes)) {
    const file = path.join(folder, name);
    await writeFile(file, content, "utf8");
    documents.push({ id: name, path: file, name, content, savedContent: content, diskHash: createHash("sha256").update(content).digest("hex"), lineEnding: "\n" });
  }
  await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, activeId: documents[0].id, folder, documents }), "utf8");
  if (preferences) await writeFile(path.join(home, "preferences.json"), JSON.stringify(preferences), "utf8");
  await prepare?.(home, folder);
  const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: language });
  delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: [process.cwd(), ...headlessArguments], env, silentErrors });
  const page = await app.firstWindow(), errors = [], t = createTranslator(language);
  page.on("pageerror", error => errors.push(error.message));
  await resize(app, page, 1440);
  await page.reload();
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
  return { app, page, errors, t, env, folder };
}
export async function resize(app, page, width) {
  await app.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0].setContentSize(width, 900), width);
  await expect.poll(() => page.evaluate(() => [innerWidth, innerHeight])).toEqual([width, 900]);
}
export const rich = page => page.locator(".document-editor:not([hidden]) .rich-document");
export const fold = (page, t) => page.getByRole("region", { name: t("Fold view"), exact: true });
export const slider = (page, t) => page.getByRole("slider", { name: t("Fold level"), exact: true });
export async function learning(page, t) {
  await page.getByRole("button", { name: t("显示"), exact: true }).click();
  const item = page.getByRole("menuitemcheckbox", { name: t("Layers"), exact: true });
  if ((await item.getAttribute("aria-checked")) !== "true") await item.click();
  else await page.keyboard.press("Escape");
  await expect(rich(page)).toHaveAttribute("contenteditable", "false");
}
export async function theme(page, t, value) {
  await page.keyboard.press("ControlOrMeta+,");
  const options = page.getByRole("dialog", { name: t("偏好设置"), exact: true });
  await options.getByRole("combobox", { name: t("主题"), exact: true }).selectOption(value);
  await options.getByRole("button", { name: t("完成"), exact: true }).click();
}
// The fold shell paints first and builds its units after: ready means every unit is built and live.
export async function foldReady(page) {
  await expect(page.locator(".fold-view")).toHaveAttribute("data-ready", "true");
}
export async function openFold(page, t) {
  await rich(page).focus();
  await page.keyboard.press("Control+Shift+H");
  // A long note builds its fold in one main-thread task; a role query polled meanwhile walks the whole accessibility tree
  // on that same thread and slows it further. Wait for the view's own element first, then check its role.
  await expect(page.locator(".fold-view")).toBeAttached();
  await expect(fold(page, t)).toBeVisible();
  await foldReady(page);
  await expect(page.locator(".document-editor:not([hidden])")).toHaveCount(0);
}
export async function closeFold(page) {
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const article = page.locator(".fold-document");
  await article.focus();
  await expect(article).toBeFocused();
  await page.keyboard.press("Escape");
}
export async function settle(page) {
  // A reflow glides in the frame after its change (a hidden window, with no frames, a moment later): wait for that, then
  // for every animation.
  await page.evaluate(() => new Promise(resolve => { requestAnimationFrame(resolve); setTimeout(resolve, 100); })
    .then(() => Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => {})))));
}
// Units on screen lay out fully once the observer marks them near; measure layout after that.
export async function laidOut(page) {
  await foldReady(page);
  await expect.poll(() => page.evaluate(() => {
    const view = document.querySelector(".fold-scroller").getBoundingClientRect();
    return [...document.querySelectorAll(".fold-scroller .fold-unit:not(.fold-off)")].filter(unit => {
      const box = unit.getBoundingClientRect();
      return box.bottom > view.top && box.top < view.bottom && !unit.classList.contains("fold-near");
    }).length;
  })).toBe(0);
  await settle(page);
}
// Watches from before the key press, so a 180 ms glide cannot finish unseen.
export function watchMotion(page) {
  return page.evaluate(() => new Promise(resolve => {
    let words = 0, page = 0, ticks = 0, glide = 0;
    const tick = () => {
      for (const animation of document.getAnimations()) {
        const target = animation.effect?.target;
        if (target?.classList?.contains("fold-w")) {
          words += 1;
          glide = Math.max(glide, animation.effect.getTiming().duration);
        }
        else if (target?.classList?.contains("fold-document")) page += 1;
      }
      if (words || page || ++ticks > 40) resolve({ words, page, glide }); else setTimeout(tick, 10);
    };
    tick();
  }));
}
export async function stop(page, key, name, value) {
  await page.keyboard.press(key);
  await expect(page.locator(".fold-view")).toHaveAttribute("data-stop", name);
  if (value) await expect(page.locator(".fold-track")).toHaveAttribute("aria-valuenow", String(value));
}

async function grade(file) {
  return sharp(file).resize({ width: 320, kernel: "mitchell" }).grayscale().raw().toBuffer({ resolveWithObject: true });
}
// Every shot is graded; a drift keeps its actual image under test-results/fold-drift/<baselines folder>/ and the
// run fails once at exit, so one run reports (and CI uploads) every drifted shot, not only the first.
const drifts = [], driftRoot = process.env.OMARKIE_QA_DIR ? path.resolve(process.env.OMARKIE_QA_DIR, "fold-drift") : fileURLToPath(new URL("../test-results/fold-drift/", import.meta.url));
export async function checkShot(shot, baselines, name) {
  const expected = path.join(baselines, `${name}.png`);
  if (process.env.OMARKIE_UPDATE_BASELINES === "1") { await mkdir(baselines, { recursive: true }); await copyFile(shot, expected); return; }
  await assertSameRawSize(shot, expected, name);
  const [fresh, old] = await Promise.all([grade(shot), grade(expected)]);
  let problem = fresh.info.height === old.info.height ? "" : `baseline size differs (${fresh.info.height} vs ${old.info.height} graded rows)`;
  if (!problem) {
    let sum = 0, changed = 0;
    for (let index = 0; index < fresh.data.length; index++) { const delta = Math.abs(fresh.data[index] - old.data[index]); sum += delta; if (delta > 32) changed += 1; }
    const mean = sum / fresh.data.length, fraction = changed / fresh.data.length;
    console.log(`${name}: mean ${mean.toFixed(2)}, changed ${(fraction * 100).toFixed(1)}%`);
    if (!(mean <= 6 && fraction <= 0.08)) problem = `drifted from baseline (mean ${mean.toFixed(2)}, changed ${(fraction * 100).toFixed(1)}%)`;
  }
  if (!problem) return;
  const kept = path.join(driftRoot, path.basename(baselines), `${name}.png`);
  await mkdir(path.dirname(kept), { recursive: true });
  await copyFile(shot, kept);
  console.error(`DRIFT ${name}: ${problem}; actual image at ${kept}`);
  if (!drifts.length) process.once("exit", () => { console.error(`FAIL: ${drifts.length} screenshot drift(s): ${drifts.join("; ")}`); process.exitCode = 1; });
  drifts.push(`${name}: ${problem}`);
}
// Screenshot of the fold into `evidence`, graded against `baselines` (OMARKIE_UPDATE_BASELINES=1 rewrites them).
// `reset` scrolls to the top and focuses the page first; `baseline: false` only keeps the evidence.
export function shooter(evidence, baselines) {
  return async function capture(page, name, { reset = true, baseline = true } = {}) {
    if (reset) await page.evaluate(() => { const scroller = document.querySelector(".fold-scroller"); if (scroller) scroller.scrollTop = 0; document.querySelector(".fold-document")?.focus({ preventScroll: true }); });
    await settle(page);
    const shot = path.join(evidence, `${name}.png`);
    // The "Highlight added" toast lives 6 s after a mark; whether it is still up at the shot is timing, not layout.
    await page.locator(".fold-view").screenshot({ path: shot, style: ".fold-toast { visibility: hidden !important; }" });
    if (baseline) await checkShot(shot, baselines, name);
  };
}
