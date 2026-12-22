import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { decode } from "@toon-format/toon";
import electron from "electron";
import { expect } from "playwright/test";
import { desktopElectron as launch } from "./desktop-launch.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";

// Glass tray "Ask AI": no agent = a setup hint and the agent settings, never silence.
// A stub local agent (omarkie-axi poll/reply, no network) answers; the summary lands as an AI card
// beside the selection, or pinned to the top for the whole note. Undo/redo, the AI cards layer eye, reopen.
if (process.platform === "win32") process.exit(0);
const home = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-ai-ask-")));
const vault = path.join(home, "vault"), doc = "renal.md", file = path.join(vault, doc);
const lines = {
  top: "The kidney filters about 180 litres of plasma a day and returns almost all of it.",
  mid: "Loop diuretics block the sodium potassium chloride pump in the thick ascending limb.",
  end: "Check potassium and creatinine within a week of starting or raising the dose.",
};
const source = `# Renal basics\n\n${lines.top}\n\n## Diuretics\n\n${lines.mid}\n\n${lines.end}\n`;
await mkdir(path.join(vault, ".omarkie", "glass"), { recursive: true });
await writeFile(path.join(vault, ".omarkie", "glass", "vault.json"), `${JSON.stringify({ version: 1, visible: true })}\n`);
await writeFile(file, source, "utf8");
const hash = text => createHash("sha256").update(text).digest("hex");
const record = { id: "fixture", path: file, name: doc, content: source, savedContent: source, diskHash: hash(source), lineEnding: "\n" };
await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, activeId: record.id, folder: vault, documents: [record] }), "utf8");
const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: "en" });
delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;
const entry = path.resolve("electron/omarkie-axi.mjs");
const axi = async (...args) => decode((await promisify(execFile)(electron, [entry, ...args], { cwd: vault, env: { ...env, ELECTRON_RUN_AS_NODE: "1" }, timeout: 60_000 })).stdout);
const stub = { selection: "Stub summary: loop diuretics act on the thick ascending limb.", note: "Stub summary: the kidney filters plasma; diuretics need potassium checks." };

let app, page, errors;
async function open() {
  app = await launch.launch({ args: [process.cwd(), ...headlessArguments], env });
  page = await app.firstWindow(); errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
  await expect(rich().getByRole("heading", { name: "Renal basics", exact: true })).toBeVisible({ timeout: 30_000 });
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
  if (process.platform === "linux") {
    await page.getByRole("button", { name: "Display", exact: true }).click();
    const item = page.getByRole("menuitemcheckbox", { name: "Learning mode", exact: true });
    if ((await item.getAttribute("aria-checked")) !== "true") await item.click();
    else await page.keyboard.press("Escape");
  } else {
    const toggle = page.getByRole("button", { name: "Learning mode", exact: true });
    if ((await toggle.getAttribute("aria-pressed")) !== "true") await toggle.click();
  }
  await expect(rich()).toHaveAttribute("contenteditable", "false");
  const toggle = page.locator("[data-glass-toggle]:visible").first();
  await expect(toggle).toBeVisible();
  if (await toggle.getAttribute("aria-pressed") !== "true") await toggle.click();
  await expect(tray()).toBeVisible();
}
const rich = () => page.locator(".document-editor:not([hidden]) .rich-document");
const tray = () => page.locator("[data-glass-tray]");
const ask = () => tray().locator("[data-glass-ask]");
const saved = () => page.getByText("Added the summary as an AI card.", { exact: true });
const rail = () => page.getByRole("region", { name: "Layers", exact: true });
const aiCards = async () => (await page.evaluate(() => window.desktop.glass({ note: "renal.md", action: "list" }))).value.magnets
  .filter(magnet => !magnet.deleted && magnet.kind === "card" && magnet.fields?.card === "ai");
const card = text => page.locator(".glass-card", { hasText: text });
const titled = { [stub.selection]: "Summary of the selection", [stub.note]: "Summary of the whole note" };
// A folded card shows only its title pill.
const pill = text => page.locator(".glass-card", { has: page.getByRole("button", { name: `${titled[text]} · AI`, exact: true }) });
const paragraph = text => rich().locator("p[data-cid]", { hasText: text.slice(0, 30) });
const heading = () => rich().getByRole("heading", { name: "Renal basics", exact: true });
// The card sits beside its block: their vertical spans overlap.
async function beside(text, block, label = block.slice(0, 20)) {
  await pill(text).locator("[data-card-pill]").scrollIntoViewIfNeeded();
  const [a, b] = [await pill(text).boundingBox(), await (typeof block === "string" ? paragraph(block) : block).boundingBox()];
  assert.ok(a && b && a.y < b.y + b.height + 24 && b.y < a.y + a.height + 24, `card "${text}" sits beside "${label}": ${JSON.stringify([a, b])}`);
}
// A stub agent claims the next ask and answers with fixed text.
async function answer(text, run) {
  const waiting = axi("poll", "--owner", "Test agent", "--wait");
  await expect(ask()).not.toHaveAttribute("data-glass-ask-setup", "true", { timeout: 15_000 });
  await run();
  const { ask: claimed } = await waiting;
  assert.equal(claimed.verb, "summarize");
  claimed.full = (await axi("ask", "view", claimed.id, "--full")).ask;
  await axi("reply", claimed.id, "--text", text);
  return claimed;
}

try {
  await open();

  // No agent: Ask says what it needs and opens the agent settings, never a silent no-op.
  await expect(ask()).toHaveAttribute("data-glass-ask-setup", "true");
  await expect(ask()).toHaveAttribute("title", /Connect an AI agent first/);
  await ask().click();
  await expect(page.getByText("Connect an AI agent first: Ask opens its settings.")).toBeVisible();
  const preferences = page.getByRole("dialog", { name: "Preferences", exact: true });
  await expect(preferences.getByRole("group", { name: "Local agent", exact: true })).toBeInViewport();
  await preferences.getByRole("button", { name: "Done", exact: true }).click();
  await expect(preferences).toHaveCount(0);
  assert.equal((await aiCards()).length, 0);

  // Selection: the agent gets the selected words, the card lands beside that paragraph.
  const selected = await answer(stub.selection, async () => {
    await paragraph(lines.mid).getByText(lines.mid, { exact: false }).selectText();
    await ask().click();
  });
  assert.ok(selected.quote.includes("thick ascending limb"), `quote: ${selected.quote}`);
  await expect(card(stub.selection).getByText(stub.selection)).toBeVisible({ timeout: 15_000 });
  // The card paints before its Glass write lands; this notice follows the write.
  await expect(saved()).toBeVisible({ timeout: 15_000 });
  await expect(card(stub.selection)).toHaveAttribute("data-card-layer", "ai-cards");
  await page.screenshot({ path: process.env.OMARKIE_QA_SHOT ?? path.join(home, "ai-card.png") });
  await beside(stub.selection, lines.mid);
  let cards = await aiCards();
  assert.equal(cards.length, 1);
  assert.equal(cards[0].fields.layer, "ai-cards");
  assert.equal(cards[0].fields.answer, stub.selection);

  // Nothing selected: a yes/no first, then the whole-note summary pins to the top block.
  await page.evaluate(() => window.getSelection()?.removeAllRanges());
  const confirm = page.locator("[data-glass-summary-ask]");
  const whole = await answer(stub.note, async () => {
    await ask().click();
    await expect(confirm).toBeVisible();
    await confirm.locator("[data-glass-summary-cancel]").click();
    await expect(confirm).toBeHidden();
    assert.equal((await aiCards()).length, 1, "Cancel sends nothing");
    await ask().click();
    await confirm.locator("[data-glass-summary-go]").click();
  });
  assert.ok(whole.full.paragraph.includes("## Diuretics") && whole.full.paragraph.includes(lines.end), "the agent reads the whole note");
  await expect(card(stub.note).getByText(stub.note)).toBeVisible({ timeout: 15_000 });
  await expect(saved()).toBeVisible({ timeout: 15_000 });
  await beside(stub.note, heading(), "the title");
  assert.equal((await aiCards()).length, 2);

  // One Undo removes the newest card; Redo brings it back.
  await page.locator("[data-glass-undo]").click();
  await expect(pill(stub.note)).toHaveCount(0);
  await expect.poll(async () => (await aiCards()).length, { timeout: 15_000 }).toBe(1);
  await page.locator("[data-glass-redo]").click();
  await expect(pill(stub.note)).toBeVisible();
  await expect.poll(async () => (await aiCards()).length, { timeout: 15_000 }).toBe(2);

  // The AI cards layer eye hides and shows both.
  const row = rail().locator('[data-glass-layer-row="cards"]');
  await row.getByRole("button", { name: "Hide AI cards layer", exact: true }).click();
  await expect(pill(stub.selection)).toBeHidden();
  await expect(pill(stub.note)).toBeHidden();
  await row.getByRole("button", { name: "Show AI cards layer", exact: true }).click();
  await expect(pill(stub.selection)).toBeVisible();
  assert.equal(hash(await readFile(file, "utf8")), hash(source), "the note text never changed");
  assert.deepEqual(errors, []);
} finally {
  if (app) await closeElectron(app);
}

// Reopen: both cards come back from the note's Glass file.
try {
  await open();
  await expect(pill(stub.selection)).toBeVisible({ timeout: 15_000 });
  await expect(pill(stub.note)).toBeVisible();
  await beside(stub.selection, lines.mid);
  await beside(stub.note, heading(), "the title");
  assert.equal((await aiCards()).length, 2);
  assert.deepEqual(errors, []);
} finally {
  if (app) await closeElectron(app);
}
console.log("glass ai ask desktop: ok");
