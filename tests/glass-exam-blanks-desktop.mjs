import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import electron from "electron";
import { expect } from "playwright/test";
import { desktopElectron as launch } from "./desktop-launch.mjs";
import { decode } from "@toon-format/toon";
import { closeElectron, headlessArguments, isolatedEnvironment, openGlassFromSaved } from "./desktop-window.mjs";
import { useTool } from "./glass-tray.mjs";

if (process.platform === "win32") process.exit(0);
const home = await mkdtemp(path.join(os.tmpdir(), "omarkie-glass-exam-"));
const doc = "review.md";
const shots = process.env.OMARKIE_GLASS_G14_SHOTS ?? path.join(home, "screens");
await mkdir(shots, { recursive: true });
const heading = "Nerve review";
const entry = fileURLToPath(new URL("../electron/omarkie-axi.mjs", import.meta.url));

function session(folder, name, content) {
  const file = path.join(folder, name);
  return { version: 1, activeId: "fixture", folder, documents: [{ id: "fixture", path: file, name,
    content, savedContent: content, diskHash: createHash("sha256").update(content).digest("hex"), lineEnding: "\n" }] };
}
async function boot(data, text, folder) {
  await mkdir(data, { recursive: true });
  await writeFile(path.join(data, "session.json"), JSON.stringify(session(folder, doc, text)), "utf8");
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
// Exam mode hides the facts a sentence turns on, not whole blocks: a definition, a key term, a number, a list item.
{
  const facts = path.join(home, "facts"), factsVault = path.join(facts, "vault");
  const factSource = [`# ${heading}`, "", "**Carpal tunnel syndrome**: compression of the median nerve at the wrist.", "",
    "The median nerve supplies the **thenar muscles**. Symptoms often start at night.", "",
    "Nerve conduction is abnormal when distal motor latency is > 4.2 ms.", "", "Provocative tests:", "", "- Phalen", "- Tinel", "- Durkan", ""].join("\n");
  await mkdir(factsVault, { recursive: true });
  await writeFile(path.join(factsVault, doc), factSource, "utf8");
  const { app, page, env, errors } = await boot(facts, factSource, factsVault);
  try {
    await resize(app, page, 1440);
    await openGlass(page);
    await useTool(page, "[data-glass-tiles]");
    await expect(page.locator(".glass-tile").first()).toBeVisible();
    await page.locator("[data-exam-toggle]").click();
    await expect(page.locator(".glass-tile"), "exam mode drops the sheet of ice over every block").toHaveCount(0);
    const exam = page.locator("[data-exam-panel]");
    const chips = page.locator("button.glass-exam-blank");
    await expect(exam.locator("[data-exam-show-all]"), "Quiz only what I marked starts on, with nothing marked").toHaveText("Show all items");
    await expect(page.locator(".glass-exam-blank"), "marked-only walks no page blank, so none is frosted").toHaveCount(0);
    await exam.locator("[data-exam-show-all]").click();
    await exam.focus();
    await expect(chips).toHaveCount(4);
    assert.deepEqual(await chips.evaluateAll(buttons => buttons.map(button => button.dataset.kind)), ["definition", "term", "number", "list"]);
    // A chip covers its fact and only its fact: the bold term sits under the term chip, the sentence around it stays clear.
    const strong = await page.locator(".rich-document strong", { hasText: "thenar muscles" }).boundingBox();
    const term = await chips.nth(1).boundingBox(), line = await page.locator(".rich-document p", { hasText: "supplies the" }).boundingBox();
    assert.ok(term.x <= strong.x && term.x + term.width >= strong.x + strong.width && term.y <= strong.y && term.y + term.height >= strong.y + strong.height, "the chip covers the key term");
    assert.ok(term.width < line.width / 2, "the chip is not a sheet over the block");
    await expect(exam.locator("[data-exam-cue]")).toHaveText("Fill the blank");
    await expect(exam.locator("[data-exam-blank-cue]")).toHaveText("Carpal tunnel syndrome: _____.");
    await expect(chips.first()).toHaveAttribute("data-current", "true");
    await page.screenshot({ path: path.join(shots, "g14-exam-blanks-light-1440.png") });
    await page.keyboard.press("Space");
    await expect(exam.locator("[data-exam-answer]")).toHaveText("compression of the median nerve at the wrist");
    await expect(page.locator('.glass-exam-blank[data-kind="definition"]').first()).toHaveAttribute("data-revealed", "true");
    await page.keyboard.press("3");
    await page.keyboard.press("ArrowRight");
    await expect(exam.locator("[data-exam-blank-cue]")).toHaveText("The median nerve supplies the _____.");
    await page.keyboard.press("ArrowRight");
    await expect(exam.locator("[data-exam-blank-cue]")).toHaveText("Nerve conduction is abnormal when distal motor latency is _____ ms.");
    await page.keyboard.press("ArrowRight");
    await expect(exam.locator("[data-exam-blank-cue]")).toHaveText("Provocative tests: Phalen; _____; Durkan");
    // A click on the page thaws a chip too.
    await page.locator('button.glass-exam-blank[data-kind="number"]').click();
    await expect(page.locator('.glass-exam-blank[data-kind="number"]')).toHaveAttribute("data-revealed", "true");
    await page.screenshot({ path: path.join(shots, "g14-exam-blanks-revealed-light-1440.png") });
    assert.equal((await axiIn(factsVault, env, "srs", "due", "--vault", ".")).count, 0, "page blanks never schedule a card");
    await page.keyboard.press("Escape");
    await expect(page.locator(".glass-exam-blank")).toHaveCount(0);
    await expect(page.locator(".glass-tile").first()).toBeVisible();
    await page.locator("[data-exam-toggle]").click();
    await expect(exam.locator("[data-exam-marked]"), "reopening keeps the last marked-only choice").not.toBeChecked();
    await expect(chips).toHaveCount(4);
    await page.keyboard.press("Escape");
    assert.deepEqual(errors, []);
  } finally { await closeElectron(app); }
}
// A note past the editor's 400-block window: the blanks come from the note, not from what is mounted, so scrolling
// never changes the set, the count or the current question.
{
  const long = path.join(home, "long"), longVault = path.join(long, "vault");
  const longSource = [`# ${heading}`, "", ...Array.from({ length: 480 }, (_, at) => [`Drug ${at + 1} is dosed at ${at + 11} mg per kilogram of weight.`, ""]).flat()].join("\n");
  await mkdir(longVault, { recursive: true });
  await writeFile(path.join(longVault, doc), longSource, "utf8");
  const { app, page, errors } = await boot(long, longSource, longVault);
  try {
    await resize(app, page, 1440);
    await openGlass(page);
    await expect(page.locator(".rich-document .md-window-spacer").first(), "the note is windowed").toBeAttached();
    await page.locator("[data-exam-toggle]").click();
    const exam = page.locator("[data-exam-panel]");
    await exam.locator("[data-exam-show-all]").click();
    await exam.focus();
    for (let step = 0; step < 4; step++) await page.keyboard.press("ArrowRight");
    const count = exam.locator("strong", { hasText: " / " });
    // 480 one-sentence facts, at most 60 blanks a page: the fifth question is the fifth paragraph's dose.
    await expect(count).toHaveText("5 / 60");
    await expect(exam.locator("[data-exam-blank-cue]")).toHaveText("Drug 5 is dosed at _____ per kilogram of weight.");
    const scroller = page.locator(".document-editor:not([hidden]) .rich-document");
    const scrollTo = top => scroller.evaluate((element, top) => { let box = element; while (box && !(box.scrollHeight > box.clientHeight && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement; box.scrollTop = top < 0 ? box.scrollHeight : top; }, top);
    await scrollTo(-1);
    await expect(page.locator(".rich-document p", { hasText: "Drug 480 is dosed" })).toBeAttached();
    await expect(page.locator(".rich-document p", { hasText: /^Drug 5 is dosed/ })).toHaveCount(0);
    await expect(count).toHaveText("5 / 60");
    await expect(exam.locator("[data-exam-blank-cue]")).toHaveText("Drug 5 is dosed at _____ per kilogram of weight.");
    await expect(page.locator('button.glass-exam-blank[data-current="true"]'), "no chip floats over the unmounted current block").toHaveCount(0);
    await scrollTo(0);
    await expect(page.locator(".rich-document p", { hasText: /^Drug 5 is dosed/ })).toBeAttached();
    await expect(count).toHaveText("5 / 60");
    await expect(page.locator('button.glass-exam-blank[data-current="true"]'), "the chip comes back as its block mounts").toHaveCount(1);
    assert.deepEqual(errors, []);
  } finally { await closeElectron(app); }
}
console.log(`glass exam blanks desktop ok · ${shots}`);
