// Real app: while Study is still loading, the Scratchpad opens at its key and takes every letter; what it saves and a workspace
// key do their work once Study is there, and so do Board and Flatten. Study's own file is held back for longer than any fixed delay would wait.
// A workspace key also waits for the sheets that an earlier opening of a note is still saving, and so does a quit.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect } from "playwright/test";
import { appReady } from "./app-readiness.mjs";
import { desktopElectron as launch } from "./desktop-launch.mjs";
import { closeElectron, fullSize, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";
import { menuCommand } from "./menu-command.mjs";
import { closeView, openView, viewWord } from "./shell-views.mjs";

const home = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-study-slow-load-")));
const only = process.env.REGRESSION_ONLY ? new RegExp(process.env.REGRESSION_ONLY) : null;
const evidence = process.env.OMARKIE_QA_DIR;
if (evidence) await mkdir(evidence, { recursive: true });
const failures = [];
let selected = 0;
const source = `# Kidney\n\n${["Renal blood flow", "Water balance", "Potassium"].map(topic => `## ${topic}\n\n${[1, 2, 3].map(index => `${topic} point ${index}: the kidney adjusts this **quantity** minute by minute, so a single reading says little.`).join("\n\n")}`).join("\n\n")}\n`;

// Each case has its own profile and note; `start` launches the app on them again, as a person who closed it would.
async function check(label, run, { open = "vault" } = {}) {
  if (only && !only.test(label)) return;
  selected += 1;
  const profile = path.join(home, `profile-${selected}`), vault = path.join(profile, "vault"), file = path.join(vault, "kidney.md");
  await mkdir(vault, { recursive: true });
  await mkdir(path.join(profile, open), { recursive: true });
  await writeFile(file, source);
  const record = { id: "kidney", path: file, name: "kidney.md", content: source, savedContent: source, diskHash: createHash("sha256").update(source).digest("hex"), lineEnding: "\n" };
  await writeFile(path.join(profile, "session.json"), JSON.stringify({ version: 1, activeId: record.id, folder: path.join(profile, open), documents: [record] }));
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
  try { await run(start, file); console.log(`PASS: ${label}`); }
  catch (error) { failures.push(label); console.log(`FAIL: ${label}\n${error.stack || error}`); }
}

const pad = page => page.locator("[data-scratchpad] input");
const doubt = (page, text) => page.getByRole("article", { name: text, exact: true });
// Study sets this once it listens; its Layers list is no sign, since it draws nothing while Study is only lent to a key.
const studyLoaded = page => expect(page.locator("html")).toHaveAttribute("data-study-selection", "ready");
const studyNotLoaded = page => expect(page.locator("html")).not.toHaveAttribute("data-study-selection");
const study = page => page.locator(".app-shell.learning-mode");
const scratchpadKey = page => page.keyboard.press("Control+Shift+J");
const workspaceKey = (page, digit) => page.keyboard.press(`Control+Alt+${digit}`);

const read = page => page.locator('.explode-view[data-ready="true"]:not([data-unseen])');
const flatten = page => page.locator("[data-glass-flatten]");
const boardWord = page => viewWord(page, "board").click();
const flattenCommand = page => menuCommand(page, "Flatten marks into the note…");

// Every answer of one of the app's channels waits until the returned function runs.
async function holdChannel(app, channel) {
  await app.evaluate(({ ipcMain }, channel) => {
    const original = ipcMain._invokeHandlers.get(channel);
    const held = new Promise(resolve => { globalThis.omarkieTestRelease = () => { ipcMain._invokeHandlers.set(channel, original); resolve(); }; });
    ipcMain._invokeHandlers.set(channel, async (...args) => { await held; return original(...args); });
  }, channel);
  return () => app.evaluate(() => globalThis.omarkieTestRelease());
}

// Chromium holds back only files a page asks for after a load that began with the route in place, so this loads it again.
async function startOverHoldingStudy({ page, app }) {
  let release, asked = false;
  const held = new Promise(resolve => { release = resolve; });
  await page.route(/\/LearningMode-[^/]+\.js$/, async route => { asked = true; await held; await route.continue(); });
  await page.reload();
  await appReady(app, page);
  return {
    // A key sent to nobody leaves no trace to wait for, so the hold outlasts any delay the app could count on.
    async whileLoading(act) {
      await act();
      await expect.poll(() => asked, "the app asks for Study's file").toBe(true);
      await page.waitForTimeout(1_000);
      await studyNotLoaded(page);
    },
    release,
  };
}
async function studyOn(page) {
  await page.keyboard.press("Control+Shift+Y");
  await expect(page.getByRole("region", { name: "Layers", exact: true })).toBeVisible();
}

await check("Scratchpad key after a restart opens the kept draft at once, before a slow Study has loaded", async start => {
  await start(async ({ page }) => {
    await scratchpadKey(page);
    await pad(page).fill("half a thought");
  });
  await start(async ({ page, app }) => {
    const held = await startOverHoldingStudy({ page, app });
    await expect(study(page)).toHaveCount(0);
    await held.whileLoading(() => scratchpadKey(page));
    if (evidence) await page.screenshot({ path: path.join(evidence, "scratchpad-key-study-loading.png") });
    await expect(pad(page)).toHaveValue("half a thought");
    await expect(pad(page)).toBeFocused();
    held.release();
    await studyLoaded(page);
    if (evidence) await page.screenshot({ path: path.join(evidence, "scratchpad-key-study-loaded.png") });
    await expect(pad(page)).toHaveValue("half a thought");
    await expect(pad(page)).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(pad(page)).toHaveCount(0);
    await expect(study(page), "Study was off before the key, so closing the Scratchpad turns it off again").toHaveCount(0);
  });
});

for (const view of ["formatted", "Markdown source"]) await check(`every letter typed right after the Scratchpad key reaches the box, from the ${view} view`, (start, file) => start(async ({ page, app }) => {
  const held = await startOverHoldingStudy({ page, app });
  if (view === "formatted") await page.locator(".rich-document p").first().click();
  else { await page.keyboard.press("Control+/"); await page.locator(".cm-content").click(); }
  await held.whileLoading(async () => { await scratchpadKey(page); await page.keyboard.type("half a thought"); });
  await expect(pad(page)).toHaveValue("half a thought");
  held.release();
  await studyLoaded(page);
  await page.keyboard.type(", then the rest");
  await expect(pad(page)).toHaveValue("half a thought, then the rest");
  await page.keyboard.press("Enter");
  await expect(pad(page)).toHaveCount(0);
  await studyOn(page);
  await expect(doubt(page, "half a thought, then the rest")).toHaveCount(1);
  assert.equal(await readFile(file, "utf8"), source, "the note itself is unchanged");
}));

await check("Enter in the Scratchpad while Study is still loading saves once Study is there", start => start(async ({ page, app }) => {
  const held = await startOverHoldingStudy({ page, app });
  await held.whileLoading(async () => { await scratchpadKey(page); await page.keyboard.type("Why is this so?"); await page.keyboard.press("Enter"); await page.keyboard.press("Enter"); });
  await expect(page.locator("[data-scratchpad]").getByRole("status")).toHaveText("Saving…");
  held.release();
  await expect(pad(page)).toHaveCount(0);
  await studyOn(page);
  await expect(doubt(page, "Why is this so?")).toHaveCount(1);
}));

await check("typing on, or Escape, takes back an Enter that waits for Study", start => start(async ({ page, app }) => {
  const typed = await startOverHoldingStudy({ page, app });
  await typed.whileLoading(async () => { await scratchpadKey(page); await page.keyboard.type("Why is"); await page.keyboard.press("Enter"); await page.keyboard.type(" this so?"); });
  typed.release();
  await studyLoaded(page);
  await page.waitForTimeout(500);
  await expect(pad(page)).toHaveValue("Why is this so?");
  await page.keyboard.press("Escape");
  await page.unrouteAll();

  const left = await startOverHoldingStudy({ page, app });
  await left.whileLoading(async () => { await scratchpadKey(page); await page.keyboard.press("Enter"); await page.keyboard.press("Escape"); });
  await expect(pad(page)).toHaveCount(0);
  await expect(study(page)).toHaveCount(0);
  left.release();
  await studyOn(page);
  await page.waitForTimeout(500);
  await expect(pad(page), "a closed Scratchpad stays closed").toHaveCount(0);
  await expect(page.getByRole("article", { name: "Why is" }), "nothing was saved").toHaveCount(0);
  await scratchpadKey(page);
  await expect(pad(page), "the text is kept").toHaveValue("Why is this so?");
}));

await check("Scratchpad key opens and closes while a Study left on is still loading, and Study stays on", start => start(async ({ page, app }) => {
  await studyOn(page);
  const held = await startOverHoldingStudy({ page, app });
  await expect(study(page)).toHaveCount(1);
  await held.whileLoading(() => scratchpadKey(page));
  await expect(pad(page)).toBeFocused();
  held.release();
  await studyLoaded(page);
  await expect(pad(page)).toBeFocused();
  await scratchpadKey(page);
  await expect(pad(page)).toHaveCount(0);
  await expect(study(page)).toHaveCount(1);
}));

await check("Scratchpad key leaves focus mode, where Study is not on screen", start => start(async ({ page }) => {
  await studyOn(page);
  await page.keyboard.press("F8");
  await expect(study(page)).toHaveCount(0);
  await scratchpadKey(page);
  await expect(pad(page)).toBeFocused();
}));

await check("workspace key does not outlive a Study closed before it had loaded", start => start(async ({ page, app }) => {
  await studyOn(page);
  const held = await startOverHoldingStudy({ page, app });
  await held.whileLoading(() => workspaceKey(page, 3));
  await page.keyboard.press("Control+Shift+Y");
  await expect(study(page)).toHaveCount(0);
  held.release();
  await studyOn(page);
  await page.waitForTimeout(500);
  await expect(viewWord(page, "draw")).toHaveAttribute("aria-pressed", "false");
}));

await check("Reader workspace key acts at once while Study is still loading, and drops the key that waited", start => start(async ({ page, app }) => {
  const reader = page.locator(".app-shell.page-only");
  await studyOn(page);
  const held = await startOverHoldingStudy({ page, app });
  await held.whileLoading(() => workspaceKey(page, 2));
  await workspaceKey(page, 1);
  await expect(reader).toHaveCount(1);
  held.release();
  await studyLoaded(page);
  await page.waitForTimeout(500);
  await expect(page.locator(".fold-document")).toHaveCount(0);
  await expect(reader).toHaveCount(1);
}));

await check("Scratchpad keeps the caret when a workspace key pressed before it acts", start => start(async ({ page, app }) => {
  const held = await startOverHoldingStudy({ page, app });
  await held.whileLoading(async () => { await workspaceKey(page, 2); await scratchpadKey(page); await page.keyboard.type("half a"); });
  held.release();
  await expect(page.locator(".fold-document")).toHaveCount(1);
  await page.waitForTimeout(500);
  await page.keyboard.type(" thought");
  await expect(pad(page)).toHaveValue("half a thought");
  await page.keyboard.press("Escape");
  await expect(page.locator(".fold-document"), "closing the box gives the keys to the Fold now on screen").toBeFocused();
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

for (const [name, press] of [["X", page => page.keyboard.press("x")], ["Board", boardWord]]) await check(`${name} pressed while a Study left on is still loading opens Read once it is there`, start => start(async ({ page, app }) => {
  await studyOn(page);
  const held = await startOverHoldingStudy({ page, app });
  await expect(study(page)).toHaveCount(1);
  await held.whileLoading(() => press(page));
  await expect(read(page)).toHaveCount(0);
  held.release();
  await expect(read(page)).toBeVisible();
  await page.keyboard.press("x");
  await expect(read(page), "X belongs to Study again, and one press closes Read").toHaveCount(0);
  await expect(study(page), "Study stays on").toHaveCount(1);
}));

await check("Flatten pressed while a Study left on is still loading opens once the note's highlights are read", start => start(async ({ page, app }) => {
  const block = "Water balance point 1: the kidney adjusts this **quantity** minute by minute, so a single reading says little.", quote = "Water balance";
  const kept = await page.evaluate(({ block, quote, line }) => window.desktop.readingStore("kidney", { action: "put", item: {
    id: "mark-water", type: "mark", sheet: "highlights", anchor: { quote, block, headings: ["Kidney", "Water balance"], line }, start: 0, end: quote.length, colour: "amber" } }),
  { block, quote, line: source.split("\n").indexOf(block) + 1 });
  assert.ok(kept?.ok, JSON.stringify(kept));
  await studyOn(page);
  const held = await startOverHoldingStudy({ page, app });
  await held.whileLoading(() => flattenCommand(page));
  const answer = await holdChannel(app, "document:readingStore");
  held.release();
  await studyLoaded(page);
  await page.waitForTimeout(500);
  await expect(flatten(page), "a preview now would leave the highlight out").toHaveCount(0);
  await answer();
  await expect(flatten(page).locator('[data-glass-flatten-hunk][data-kind="highlight"]')).toHaveCount(1);
}));

await check("a Flatten that waited for Study and cannot run says why, each time", (start, file) => start(async ({ page, app }) => {
  const why = page.getByText("Save the note before flattening.", { exact: true }).filter({ visible: true });
  await rm(file);
  const held = await startOverHoldingStudy({ page, app });
  await held.whileLoading(() => flattenCommand(page));
  await expect(why).toHaveCount(0);
  held.release();
  await expect(why).toHaveCount(1);
  await expect(study(page), "Study was on for this press alone").toHaveCount(0);
  await expect(why, "the message leaves by itself").toHaveCount(0, { timeout: 10_000 });
  await flattenCommand(page);
  await expect(why).toHaveCount(1);
}), { open: "another-folder" });

await check("a Board press that waits for Study goes when Layers, Focus mode or Reader hides Study first", start => start(async ({ page, app }) => {
  await studyOn(page);
  for (const [name, hide, back] of [["Layers", "Control+Shift+Y", "Control+Shift+Y"], ["Focus mode", "F8", "F8"], ["Reader", "F10", "F10"]]) {
    const held = await startOverHoldingStudy({ page, app });
    await held.whileLoading(() => boardWord(page));
    await page.keyboard.press(hide);
    if (name === "Reader") await expect(page.locator(".app-shell.page-only")).toHaveCount(1);
    else await expect(study(page), name).toHaveCount(0);
    held.release();
    await page.keyboard.press(back);
    await studyLoaded(page);
    await page.waitForTimeout(500);
    await expect(read(page), `${name}: Read does not open by itself later`).toHaveCount(0);
    await page.unrouteAll();
  }
}));

await check("a Flatten press that waits for Study stays with its own note", (start, file) => start(async ({ page, app }) => {
  await writeFile(path.join(path.dirname(file), "liver.md"), "# Liver\n");
  const held = await startOverHoldingStudy({ page, app });
  await held.whileLoading(() => flattenCommand(page));
  await openNote(page, "liver.md", "Liver");
  held.release();
  await studyOn(page);
  await studyLoaded(page);
  await page.waitForTimeout(500);
  await expect(flatten(page)).toHaveCount(0);
}));

// Holds one write of a study sheet, the `nth` from now, until `release`.
async function holdSheetWrite(app, nth) {
  await app.evaluate(({ ipcMain }, nth) => {
    const channel = "document:readingStore", original = ipcMain._invokeHandlers.get(channel);
    const held = new Promise(resolve => { globalThis.omarkieTestRelease = failed => { ipcMain._invokeHandlers.set(channel, original); resolve(Boolean(failed)); }; });
    globalThis.omarkieTestSheetWrites = 0;
    ipcMain._invokeHandlers.set(channel, async (...args) => {
      if (args.some(value => value?.action === "put" && value.item?.type === "sheet") && ++globalThis.omarkieTestSheetWrites === nth && await held)
        return { ok: false, error: "Disk full" };
      return original(...args);
    });
  }, nth);
  return {
    reached: () => expect.poll(() => app.evaluate(() => globalThis.omarkieTestSheetWrites), "the sheet write is on its way").toBe(nth),
    release: () => app.evaluate(() => globalThis.omarkieTestRelease(false)),
    fail: () => app.evaluate(() => globalThis.omarkieTestRelease(true)),
  };
}
async function openNote(page, name, words) {
  await page.keyboard.press("Control+P");
  const quick = page.getByRole("dialog", { name: "Quick Open", exact: true });
  await quick.getByRole("combobox").fill(name);
  await expect(quick.getByRole("option", { selected: true })).toContainText(name);
  await page.keyboard.press("Enter");
  await expect(page.locator(".document-editor:not([hidden]) .rich-document")).toContainText(words);
}
// Leaves the note while a sheet write is held and comes back before it is saved.
async function visitAnotherNote(page) {
  await openNote(page, "liver.md", "Liver");
  await openNote(page, "kidney.md", "Kidney");
  await studyLoaded(page);
}
const hiddenSheets = async file => {
  const rows = (await readFile(path.join(path.dirname(file), ".omarkie", "store.jsonl"), "utf8")).trim().split("\n").map(row => JSON.parse(row).entry);
  return [...new Map(rows.filter(entry => entry.type === "sheet").map(sheet => [sheet.id, sheet.visible]))].filter(([, visible]) => !visible).map(([id]) => id);
};
const doubtsEye = page => page.locator(".study-rail [data-sheet='doubts'] .study-sheet-eye");
// A doubt puts its sheet in the list, where its eye shows whether the sheet is on.
async function doubtsListed(page, file) {
  await writeFile(path.join(path.dirname(file), "liver.md"), "# Liver\n");
  await studyOn(page);
  await scratchpadKey(page); await pad(page).fill("Why is this so?"); await page.keyboard.press("Enter");
  await expect(doubtsEye(page)).toHaveAttribute("aria-pressed", "true");
}
// Longer than the note takes to read its sheets, so a press that did not wait has acted on the half saved ones by then.
const pressHadTime = page => page.waitForTimeout(1_700);

for (const [position, nth] of [["first", 1], ["fourth", 4]]) await check(`Annotate pressed again after a visit to another note brings back the view before it while the ${position} sheet is still being saved`, (start, file) => start(async ({ page, app }) => {
  await doubtsListed(page, file);
  const held = await holdSheetWrite(app, nth);
  await workspaceKey(page, 3);
  await held.reached();
  await visitAnotherNote(page);
  await workspaceKey(page, 3);
  await pressHadTime(page);
  await held.release();
  await expect(viewWord(page, "draw")).toHaveAttribute("aria-pressed", "false");
  await openView(page, "layers");
  await expect(doubtsEye(page)).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => hiddenSheets(file), "every sheet is shown again").toEqual([]);
}));

await check("Annotate pressed after a visit to another note keeps the sheet that an Undo is still bringing back", (start, file) => start(async ({ page, app }) => {
  await doubtsListed(page, file);
  await doubtsEye(page).click();
  await expect(doubtsEye(page)).toHaveAttribute("aria-pressed", "false");
  await expect.poll(() => hiddenSheets(file)).toEqual(["doubts"]);
  const held = await holdSheetWrite(app, 1);
  await page.keyboard.press("Control+z");
  await held.reached();
  await visitAnotherNote(page);
  await workspaceKey(page, 3);
  await pressHadTime(page);
  await held.release();
  await expect(viewWord(page, "draw")).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => hiddenSheets(file), "Annotate hides all eight sheets, the one that came back too").toHaveLength(8);
  await workspaceKey(page, 3);
  await expect(viewWord(page, "draw")).toHaveAttribute("aria-pressed", "false");
  await openView(page, "layers");
  await expect(doubtsEye(page)).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => hiddenSheets(file), "every sheet is shown again").toEqual([]);
}));

function quitApp(page, app) {
  const child = app.process();
  let tail = "", waiting = false, ended = false, onWaiting;
  const reachedWait = new Promise(resolve => { onWaiting = resolve; });
  const onStderr = chunk => {
    const lines = (tail + chunk).split("\n");
    tail = lines.pop();
    for (const line of lines) {
      if (line.trimEnd() === "Omarkie quit wait began: Glass writes") { waiting = true; onWaiting(); }
      if (line.trimEnd() === "Omarkie quit wait ended: Glass writes") ended = true;
    }
  };
  child.stderr?.on("data", onStderr);
  const exited = new Promise(resolve => child.once("exit", code => { child.stderr?.off("data", onStderr); onWaiting(); resolve(code); }));
  return {
    exited,
    async begin() {
      await page.keyboard.press("Control+Shift+W").catch(() => {});
      await reachedWait;
    },
    holding: () => waiting && !ended && child.exitCode === null,
    closeResult: async (ms = 15_000) => {
      let timer;
      try { return await Promise.race([exited, new Promise(resolve => { timer = setTimeout(() => resolve("hung"), ms); })]); }
      finally { clearTimeout(timer); if (child.exitCode === null) child.kill("SIGKILL"); }
    },
  };
}

// User ask: quitting while Annotate is saving the study sheets waits for them, without letting a failed or hung write hold the app open forever.
await check("quitting while Annotate is still saving the study sheets waits for them, so the next start shows the view as it was", async (start, file) => {
  let heldQuit = false;
  await start(async ({ page, app }) => {
    await doubtsListed(page, file);
    const held = await holdSheetWrite(app, 4);
    await workspaceKey(page, 3);
    await held.reached();
    const quit = quitApp(page, app);
    await quit.begin();
    await Promise.race([quit.exited, new Promise(resolve => setTimeout(resolve, 250))]);
    heldQuit = quit.holding();
    if (heldQuit) await held.release();
    assert.equal(await quit.closeResult(), 0);
  });
  assert.equal((await hiddenSheets(file)).length, 8, "all eight sheets were hidden on disk before the app closed");
  assert.equal(heldQuit, true, "quit waited for the pending sheet write");
  await start(async ({ page }) => {
    await expect(viewWord(page, "draw")).toHaveAttribute("aria-pressed", "true");
    await expect(doubt(page, "Why is this so?")).toHaveCount(0);
    await workspaceKey(page, 3);
    await expect(viewWord(page, "draw")).toHaveAttribute("aria-pressed", "false");
    await openView(page, "layers");
    await expect(doubtsEye(page)).toHaveAttribute("aria-pressed", "true");
    await expect(doubt(page, "Why is this so?")).toBeVisible();
    await expect.poll(() => hiddenSheets(file), "every sheet is shown again").toEqual([]);
  });
});

await check("quitting while a study sheet write fails still closes the app", (start, file) => start(async ({ page, app }) => {
  await doubtsListed(page, file);
  const held = await holdSheetWrite(app, 4);
  await workspaceKey(page, 3);
  await held.reached();
  const quit = quitApp(page, app);
  await quit.begin();
  if (quit.holding()) await held.fail();
  assert.equal(await quit.closeResult(), 0);
}));

await check("quitting while a study sheet write never ends still closes the app", (start, file) => start(async ({ page, app }) => {
  await doubtsListed(page, file);
  const held = await holdSheetWrite(app, 4);
  await workspaceKey(page, 3);
  await held.reached();
  const quit = quitApp(page, app);
  await quit.begin();
  assert.equal(await quit.closeResult(), 0);
}));

// The app's own menu greys Flatten out until then; a system menu can still send it.
const systemFlatten = (_, app) => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("app:command", { action: "glass-flatten" }));
for (const [name, press, opened] of [["X", page => page.keyboard.press("x"), read], ["Board", boardWord, read], ["Flatten", systemFlatten, flatten]]) await check(`${name} pressed before the last session is back opens on its note`, start => start(async ({ page, app }) => {
  const restored = await holdChannel(app, "document:restore");
  await page.reload();
  await expect(page.locator(".empty-document")).toBeVisible();
  await press(page, app);
  await expect(page.locator(".document-editor")).toHaveCount(0);
  await restored();
  await expect(opened(page)).toBeVisible();
}));

for (const [name, press, opened] of [["Board", boardWord, read], ["Flatten", flattenCommand, flatten]]) await check(`${name} pressed on a note that is not drawn yet opens once it is`, start => start(async ({ page, app }) => {
  // The first drawing waits for a frame; Draw's state comes back meanwhile and closes a Study that nothing uses.
  await page.addInitScript(() => {
    const frame = window.requestAnimationFrame.bind(window), waiting = [];
    window.requestAnimationFrame = run => waiting.push(run);
    window.omarkieTestDraw = () => { window.requestAnimationFrame = frame; for (const run of waiting) frame(run); };
  });
  const drawState = await holdChannel(app, "document:glassState");
  await page.reload();
  await expect(page.locator(".document-editor:not([hidden]) .rich-document")).toContainText("Kidney");
  await press(page);
  await drawState();
  await page.waitForTimeout(500);
  await expect(opened(page)).toHaveCount(0);
  await page.evaluate(() => window.omarkieTestDraw());
  await expect(opened(page)).toBeVisible();
}));

assert.ok(selected > 0, `REGRESSION_ONLY matched no cases: ${process.env.REGRESSION_ONLY ?? "(all)"}`);
await rm(home, { recursive: true, force: true });
assert.deepEqual(failures, [], "failed cases");
console.log("study slow load desktop: ok");
