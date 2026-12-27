// Real app: a Scratchpad or workspace key pressed while Study is still loading does its work once Study is there.
// Study's own file is held back until the key has been down for longer than any fixed delay would wait.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect } from "playwright/test";
import { appReady } from "./app-readiness.mjs";
import { desktopElectron as launch } from "./desktop-launch.mjs";
import { closeElectron, fullSize, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";
import { closeView, openView, viewWord } from "./shell-views.mjs";

const home = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-study-slow-load-")));
const only = process.env.REGRESSION_ONLY ? new RegExp(process.env.REGRESSION_ONLY) : null;
const evidence = process.env.OMARKIE_QA_DIR;
if (evidence) await mkdir(evidence, { recursive: true });
const failures = [];
let selected = 0;
const source = `# Kidney\n\n${["Renal blood flow", "Water balance", "Potassium"].map(topic => `## ${topic}\n\n${[1, 2, 3].map(index => `${topic} point ${index}: the kidney adjusts this **quantity** minute by minute, so a single reading says little.`).join("\n\n")}`).join("\n\n")}\n`;

// Each case has its own profile and note; `start` launches the app on them again, as a person who closed it would.
async function check(label, run) {
  if (only && !only.test(label)) return;
  selected += 1;
  const profile = path.join(home, `profile-${selected}`), vault = path.join(profile, "vault"), file = path.join(vault, "kidney.md");
  await mkdir(vault, { recursive: true });
  await writeFile(file, source);
  const record = { id: "kidney", path: file, name: "kidney.md", content: source, savedContent: source, diskHash: createHash("sha256").update(source).digest("hex"), lineEnding: "\n" };
  await writeFile(path.join(profile, "session.json"), JSON.stringify({ version: 1, activeId: record.id, folder: vault, documents: [record] }));
  const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: profile, OMARKIE_LANGUAGE: "en" });
  delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;
  let page;
  async function start(body) {
    const app = await launch.launch({ args: [process.cwd(), ...headlessArguments], env, timeout: 60_000 });
    try {
      page = await app.firstWindow();
      page.setDefaultTimeout(20_000);
      await fullSize(app, page); await appReady(app, page);
      await body({ page, app });
    } catch (error) {
      if (evidence) await page?.screenshot({ path: path.join(evidence, `failure-${selected}.png`) }).catch(() => {});
      throw error;
    } finally { await closeElectron(app); }
  }
  try { await run(start); console.log(`PASS: ${label}`); }
  catch (error) { failures.push(label); console.log(`FAIL: ${label}\n${error.stack || error}`); }
}

const pad = page => page.locator("[data-scratchpad] input");
const study = page => page.locator(".app-shell.learning-mode");
const scratchpadKey = page => page.keyboard.press("Control+Shift+J");
const workspaceKey = (page, digit) => page.keyboard.press(`Control+Alt+${digit}`);

// Chromium holds back only files a page asks for after a load that began with the route in place, so this loads it again.
async function startOverHoldingStudy({ page, app }) {
  let release, asked = false;
  const held = new Promise(resolve => { release = resolve; });
  await page.route(/\/LearningMode-[^/]+\.js$/, async route => { asked = true; await held; await route.continue(); });
  await page.reload();
  await appReady(app, page);
  return {
    // A key sent to nobody leaves no trace to wait for, so the hold outlasts any delay the app could count on.
    async whileLoading(press) {
      await press();
      await expect.poll(() => asked, "the app asks for Study's file").toBe(true);
      await page.waitForTimeout(1_000);
      await expect(page.locator(".study-rail, [data-scratchpad], .fold-document")).toHaveCount(0);
    },
    release,
  };
}
async function studyOn(page) {
  await page.keyboard.press("Control+Shift+Y");
  await expect(page.getByRole("region", { name: "Layers", exact: true })).toBeVisible();
}

await check("Scratchpad key after a restart opens the kept draft once a slow Study has loaded", async start => {
  await start(async ({ page }) => {
    await scratchpadKey(page);
    await pad(page).fill("half a thought");
  });
  await start(async ({ page, app }) => {
    const held = await startOverHoldingStudy({ page, app });
    await expect(study(page)).toHaveCount(0);
    await held.whileLoading(() => scratchpadKey(page));
    if (evidence) await page.screenshot({ path: path.join(evidence, "scratchpad-key-study-loading.png") });
    held.release();
    if (evidence) { await page.locator(".study-notes, [data-scratchpad]").first().waitFor({ timeout: 3_000 }).catch(() => {}); await page.screenshot({ path: path.join(evidence, "scratchpad-key-study-loaded.png") }); }
    await expect(pad(page)).toHaveValue("half a thought");
    await expect(pad(page)).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(pad(page)).toHaveCount(0);
    await expect(study(page), "Study was off before the key, so closing the Scratchpad turns it off again").toHaveCount(0);
  });
});

await check("Scratchpad key opens while a Study left on is still loading, pressed once or twice", start => start(async ({ page, app }) => {
  await studyOn(page);
  for (const presses of [1, 2]) {
    const held = await startOverHoldingStudy({ page, app });
    await expect(study(page)).toHaveCount(1);
    await held.whileLoading(async () => { for (let press = 0; press < presses; press++) await scratchpadKey(page); });
    held.release();
    await expect(pad(page), `${presses} presses`).toBeFocused();
    await scratchpadKey(page);
    await expect(pad(page)).toHaveCount(0);
    await expect(study(page), "Study stays on").toHaveCount(1);
    await page.unrouteAll();
  }
}));

await check("Scratchpad key does not outlive a Study closed before it had loaded", start => start(async ({ page, app }) => {
  await studyOn(page);
  const held = await startOverHoldingStudy({ page, app });
  await held.whileLoading(() => scratchpadKey(page));
  await page.keyboard.press("Control+Shift+Y");
  await expect(study(page)).toHaveCount(0);
  held.release();
  await studyOn(page);
  await page.waitForTimeout(500);
  await expect(pad(page)).toHaveCount(0);
}));

await check("Scratchpad key leaves focus mode, where Study is not on screen", start => start(async ({ page }) => {
  await studyOn(page);
  await page.keyboard.press("F8");
  await expect(study(page)).toHaveCount(0);
  await scratchpadKey(page);
  await expect(pad(page)).toBeFocused();
}));

await check("workspace keys set the note's own sheets once a slow Study has loaded", start => start(async ({ page, app }) => {
  const eye = page.locator(".study-rail [data-sheet='doubts'] .study-sheet-eye"), draw = viewWord(page, "draw"), fold = page.locator(".fold-document");
  const shows = async (label, { drawing, folded, sheets }) => {
    await expect(draw, label).toHaveAttribute("aria-pressed", String(drawing));
    await expect(fold, label).toHaveCount(folded ? 1 : 0);
    await openView(page, "layers");
    await expect(eye, label).toHaveAttribute("aria-pressed", String(sheets));
  };
  // A doubt puts its sheet in the list, where its eye shows whether the sheet is on.
  await studyOn(page);
  await scratchpadKey(page); await pad(page).fill("Why is this so?"); await page.keyboard.press("Enter");
  await expect(eye).toHaveAttribute("aria-pressed", "true");
  await closeView(page, "layers");
  await page.keyboard.press("Escape");
  await expect(study(page)).toHaveCount(0);

  const annotate = await startOverHoldingStudy({ page, app });
  await annotate.whileLoading(() => workspaceKey(page, 3));
  annotate.release();
  await shows("Annotate, Study off", { drawing: true, folded: false, sheets: false });
  await page.unrouteAll();

  const learn = await startOverHoldingStudy({ page, app });
  await learn.whileLoading(() => workspaceKey(page, 2));
  learn.release();
  await shows("Study, left on", { drawing: false, folded: true, sheets: true });
}));

assert.ok(selected > 0, `REGRESSION_ONLY matched no cases: ${process.env.REGRESSION_ONLY ?? "(all)"}`);
await rm(home, { recursive: true, force: true });
assert.deepEqual(failures, [], "failed cases");
console.log("study slow load desktop: ok");
