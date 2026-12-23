// Desktop manners (Phase O), driven with real keys and pointer on the built app:
// command mode in Quick open, the F1 key sheet, Scratchpad (plain and during a lecture), the Omarchy window look,
// layer next/previous, the focus ring across panes, workspaces on digit keys, the side tile and note tabs.
import assert from "node:assert/strict";
import { chmodSync } from "node:fs";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect } from "playwright/test";
import { desktopElectron as launch } from "./desktop-launch.mjs";
import { closeElectron, fullSize, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";
import { closeView, displayItem, openView, viewWord } from "./shell-views.mjs";
import { createTranslator } from "../shared/i18n.mjs";
import { speechWav } from "./lecture-audio.mjs";
import groups from "../shared/commands.json" with { type: "json" };
const t = createTranslator("en");
const commands = groups.flatMap(group => group.items);

if (process.platform !== "linux") process.exit(0);
const home = await mkdtemp(path.join(os.tmpdir(), "omarkie-desktop-manners-"));
process.once("exit", () => rmSync(home, { recursive: true, force: true }));
const vault = path.join(home, "vault"), main = path.join(vault, "manners.md"), second = path.join(vault, "second.md");
function wav(seconds = 0.18, rate = 8_000) {
  const data = Buffer.alloc(seconds * rate, 128), header = Buffer.alloc(44);
  header.write("RIFF", 0); header.writeUInt32LE(36 + data.length, 4); header.write("WAVE", 8);
  header.write("fmt ", 12); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24); header.writeUInt32LE(rate, 28); header.writeUInt16LE(1, 32); header.writeUInt16LE(8, 34);
  header.write("data", 36); header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]).toString("base64");
}
const topics = ["Renal blood flow", "Glomerular filtration", "Tubular reabsorption", "Acid and base", "Water balance", "Potassium"];
const paragraph = (topic, index) => `${topic} point ${index}: the kidney adjusts this quantity minute by minute, so a single reading says little without the trend behind it.`;
const body = topics.map(topic => `## ${topic}\n\n${[1, 2, 3].map(index => paragraph(topic, index)).join("\n\n")}`).join("\n\n");
const source = `# Kidney manners\n\n${body}\n\n<audio controls src="data:audio/wav;base64,${wav()}"></audio>\n\n[00:00.000] Opening idea about filtration.\n\n[00:00.100] Closing idea about flow.\n`;
const secondSource = `# Second note\n\n${Array.from({ length: 40 }, (_, index) => `Side line ${index + 1} keeps the second note long enough to scroll.`).join("\n\n")}\n`;
await mkdir(vault);
await writeFile(main, source, "utf8"); await writeFile(second, secondSource, "utf8");
const record = (id, file, content) => ({ id, path: file, name: path.basename(file), content, savedContent: content, diskHash: "0".repeat(64), lineEnding: "\n" });
await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, activeId: "main", folder: vault,
  documents: [record("main", main, source), record("second", second, secondSource)] }), "utf8");

// A stub speech hook: never a network process.
const stub = path.join(home, "stt.sh");
await writeFile(stub, "#!/bin/sh\nprintf 'Spaced practice fights forgetting.\\n'\n", "utf8");
chmodSync(stub, 0o755);
const speech = path.join(home, "speech.wav");
await speechWav(speech, [[200, 1_000]], 2);

// A fake Omarchy: palette, the theme's Hyprland borders, and Omarchy's own default gaps and corners.
const omarchy = path.join(home, "omarchy-install");
await mkdir(path.join(omarchy, "default", "hypr"), { recursive: true });
await writeFile(path.join(omarchy, "default", "hypr", "looknfeel.lua"), "gaps_in = 7\ngaps_out = 12\nborder_size = 3\nrounding = 4\n", "utf8");
const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: "en", OMARKIE_STT: stub, OMARCHY_PATH: omarchy });
delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;
const current = path.join(env.XDG_STATE_HOME, "omarchy", "current"), theme = path.join(current, "theme");
await mkdir(theme, { recursive: true });
await writeFile(path.join(theme, "colors.toml"), 'background = "#1a1b26"\nforeground = "#a9b1d6"\naccent = "#7aa2f7"\n', "utf8");
await writeFile(path.join(theme, "hyprland.lua"), 'local active_border_color = "#ff8800"\nlocal inactive_border_color = "rgba(595959aa)"\n', "utf8");

const media = ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", `--use-file-for-fake-audio-capture=${speech}`];
const app = await launch.launch({ args: [process.cwd(), ...headlessArguments, ...media], env });
const page = await app.firstWindow();
page.setDefaultTimeout(10_000);
const errors = [], passed = [];
page.on("pageerror", error => errors.push(error.message));
const rich = page.locator(".document-editor:not([hidden]) .rich-document");
const rail = page.getByRole("region", { name: "Layers", exact: true });
const tray = page.locator("[data-glass-tray]");
const scroller = page.locator(".writing-area > .document-editor:not([hidden]) .rich-scroller:not([hidden])");
const rootVar = name => page.evaluate(name => getComputedStyle(document.documentElement).getPropertyValue(name).trim(), name);
const ringed = () => page.evaluate(() => [...document.querySelectorAll("[data-ring]")].map(element =>
  element.matches(".sidebar") ? "sidebar" : element.matches("aside[data-side-tile]") ? "side" : element.matches(".document-editor") ? "page" : element.className));
const focusIn = () => page.evaluate(() => {
  const at = document.activeElement;
  return at?.closest("aside[data-side-tile]") ? "side" : at?.closest(".sidebar") ? "sidebar" : at?.closest(".document-editor") ? "page" : at?.tagName ?? "";
});
async function glassOn() {
  if (await page.locator(".glass-layer[data-glass='on']").count()) return;
  await page.locator("[data-view=draw]").click();
  await expect(page.locator(".glass-layer[data-glass='on']")).toHaveCount(1);
}
async function clickIn(locator, fx = 0.5, fy = 0.5) {
  const rect = await locator.boundingBox();
  assert.ok(rect, "target is laid out");
  await page.mouse.click(rect.x + rect.width * fx, rect.y + rect.height * fy);
}
const para = text => rich.locator("p[data-cid]", { hasText: text });

try {
  await fullSize(app, page);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "omarchy");

  // Theme look: the active ring colour, gaps and corners come from the live Hyprland theme, and follow a switch.
  await expect.poll(() => rootVar("--wm-active")).toBe("#ff8800");
  assert.equal(await rootVar("--wm-gap"), "7px");
  assert.equal(await rootVar("--wm-border"), "3px");
  const radius = () => page.locator(".note-tabs button").first().evaluate(element => getComputedStyle(element).borderTopLeftRadius);
  assert.equal(await radius(), "4px");
  await writeFile(path.join(theme, "hyprland.lua"), 'local active_border_color = "#00cc66"\ngaps_in = 2\nrounding = 9\n', "utf8");
  await writeFile(path.join(current, "theme.name"), "fixture-two\n", "utf8");
  await expect.poll(() => rootVar("--wm-active")).toBe("#00cc66");
  assert.equal(await rootVar("--wm-gap"), "2px");
  await expect.poll(radius).toBe("9px");
  passed.push("desktop theme switch changes the active ring colour, gaps and corners live");

  // Note tabs: both open notes show as tabs; Ctrl+PageDown / PageUp cycle them.
  const tabs = page.locator(".note-tabs [data-note-tab]");
  await expect(tabs).toHaveCount(2);
  await expect(page.locator('[data-note-tab="main"]')).toHaveAttribute("aria-selected", "true");
  await rich.click();
  await page.keyboard.press("Control+PageDown");
  await expect(page.locator('[data-note-tab="second"]')).toHaveAttribute("aria-selected", "true");
  await expect(rich).toContainText("Side line 1");
  await page.keyboard.press("Control+PageUp");
  await expect(page.locator('[data-note-tab="main"]')).toHaveAttribute("aria-selected", "true");
  await page.locator('[data-note-tab="second"]').click();
  await expect(page.locator('[data-note-tab="second"]')).toHaveAttribute("aria-selected", "true");
  await page.locator('[data-note-tab="main"]').click();
  passed.push("open notes show as tabs; Ctrl+PageDown/PageUp and a click cycle them");

  // Quick open: an action name lists the action with its key; Enter runs it. File search still works.
  const quick = page.getByRole("dialog", { name: "Quick Open", exact: true });
  const quickInput = quick.getByRole("combobox");
  await page.keyboard.press("Control+p");
  await quickInput.fill("second");
  await expect(quick.getByRole("option").first()).toContainText("second.md");
  await quickInput.press("Enter");
  await expect(quick).toHaveCount(0);
  await expect(page.locator('[data-note-tab="second"]')).toHaveAttribute("aria-selected", "true");
  await page.locator('[data-note-tab="main"]').click();
  await page.keyboard.press("Control+p");
  await quickInput.fill("layers");
  const learningOption = quick.locator('[data-command="reading-layers"]');
  await expect(learningOption).toBeVisible();
  await expect(learningOption.locator("kbd")).not.toHaveText("");
  await expect(quick.getByRole("option", { selected: true })).toHaveAttribute("data-command", "reading-layers");
  await quickInput.press("Enter");
  await expect(rich).toHaveAttribute("contenteditable", "false");
  await expect(rail).toBeVisible();
  passed.push("Quick open lists an action with its key and Enter runs it; file search as before");

  // Guide (F1): every command plus the modifier rows; search narrows; the count equals the command list.
  await page.keyboard.press("F1");
  const guide = page.getByRole("dialog", { name: "User guide", exact: true });
  await expect(guide).toBeVisible();
  const commandRows = guide.locator("[data-guide-command]");
  await expect(commandRows).toHaveCount(commands.length);
  await expect(guide.locator("[data-guide-count]")).toHaveAttribute("data-guide-count", String(commands.length));
  await expect(guide.locator("[data-guide-modifier]")).toHaveCount(5);
  await guide.locator('input[type="search"]').fill("workspace");
  await expect.poll(() => commandRows.count()).toBeLessThan(commands.length);
  await expect(commandRows.first()).toContainText(/workspace/i);
  await expect(guide.locator("[data-guide-count]")).toContainText(`of ${commands.length}`);
  await page.keyboard.press("Escape");
  await expect(guide).toHaveCount(0);
  passed.push("F1 guide lists every command and the modifier rows; search narrows with a shown-of-total count");

  // Scratchpad while reading: the doubt lands at the passage in view, the drawer goes, focus comes back.
  const passage = paragraph("Acid and base", 1);
  await para(passage).evaluate(element => element.scrollIntoView({ block: "start" }));
  await scroller.evaluate(element => element.scrollBy(0, -4));
  await para(passage).click();
  const before = await page.evaluate(() => document.activeElement?.className);
  await page.keyboard.press("Control+Shift+J");
  const pad = page.locator("[data-scratchpad]");
  await expect(pad).toBeVisible();
  await expect(pad.locator("input")).toBeFocused();
  await page.keyboard.type("Why does the trend matter?");
  await page.keyboard.press("Enter");
  await expect(pad).toHaveCount(0);
  const doubt = page.getByRole("article", { name: "Why does the trend matter?" });
  await expect(doubt).toBeVisible();
  await expect(doubt.locator("q")).toContainText("Acid and base point 1");
  assert.equal(await page.evaluate(() => document.activeElement?.className), before);
  passed.push("Scratchpad saves a doubt at the passage in view, closes and gives focus back");

  // Layers: two marks, then Alt+] / Alt+[ step the front layer and show its name. Alt+digit still toggles an eye.
  await glassOn();
  await tray.locator('[data-glass-tool="sticker"]').click();
  await page.locator('[data-glass-palette="sticker"] [data-sticker="star"]').click();
  await clickIn(para(paragraph("Renal blood flow", 1)), 0.9);
  await tray.locator('[data-glass-tool="ink"]').click();
  await expect(page.locator("[data-ink-surface]")).toHaveCount(1);
  const inkLine = await para(paragraph("Renal blood flow", 2)).boundingBox();
  await page.mouse.move(inkLine.x + 20, inkLine.y + inkLine.height / 2); await page.mouse.down();
  await page.mouse.move(inkLine.x + 220, inkLine.y + inkLine.height / 2, { steps: 10 }); await page.mouse.up();
  await tray.locator('[data-glass-tool="select"]').click();
  const rows = rail.locator("li.glass-layer-row");
  await expect.poll(() => rows.count()).toBeGreaterThan(1);
  await page.keyboard.press("Alt+BracketRight");
  const badge = page.locator("[data-front-layer]").first();
  await expect(badge).toContainText("Front layer:");
  await expect(rail.locator("li.glass-layer-row[data-front]")).toHaveCount(1);
  const firstFront = await rail.locator("li.glass-layer-row[data-front]").getAttribute("data-glass-layer-row");
  await page.keyboard.press("Alt+BracketRight");
  await expect.poll(() => rail.locator("li.glass-layer-row[data-front]").getAttribute("data-glass-layer-row")).not.toBe(firstFront);
  await page.keyboard.press("Alt+BracketLeft");
  await expect.poll(() => rail.locator("li.glass-layer-row[data-front]").getAttribute("data-glass-layer-row")).toBe(firstFront);
  await page.keyboard.press("Alt+BracketLeft");
  await expect(badge).toContainText("All layers");
  await expect(rail.locator("li.glass-layer-row[data-front]")).toHaveCount(0);
  const eyes = () => rows.evaluateAll(items => items.map(item => item.querySelector("button")?.getAttribute("aria-label") ?? ""));
  const eyesBefore = await eyes();
  await page.keyboard.press("Alt+1");
  await expect.poll(eyes).not.toEqual(eyesBefore);
  await page.keyboard.press("Alt+1");
  await expect.poll(eyes).toEqual(eyesBefore);
  passed.push("Alt+] / Alt+[ change the front layer and show its name; Alt+digit still toggles a layer");

  // Scratchpad during a lecture recording: the entry carries the recording time.
  // Lecture lives in the Media menu.
  await tray.locator("[data-glass-media]").click();
  await page.locator('[data-glass-media-menu] [data-glass-tool="lecture"]').click();
  await clickIn(para(paragraph("Water balance", 1)), 0.3, 0.3);
  await expect(page.locator('[data-voice-pill="recording"]')).toHaveAttribute("data-voice-mode", "lecture");
  await page.waitForTimeout(1_500);
  await page.keyboard.press("Control+Shift+J");
  await expect(pad.locator("[data-scratch-stamp]")).toHaveText(/^\d{2}:\d{2}$/);
  await page.keyboard.type("Ask about the slide");
  await page.keyboard.press("Enter");
  await expect(pad).toHaveCount(0);
  await expect(page.getByRole("article", { name: /^\[\d{2}:\d{2}\] Ask about the slide$/ })).toBeVisible();
  await page.locator("[data-voice-cancel]").click();
  await expect(page.locator('[data-voice-pill="recording"]')).toHaveCount(0);
  passed.push("Scratchpad during a lecture recording stamps the entry with the recording time");

  // Workspaces: a Custom mix saved as "Exam week" on 4 comes back on Ctrl+Alt+4; the presets stay on 1 to 3.
  const layerSolo = await rows.first().getAttribute("data-glass-layer-row");
  await page.keyboard.press("Alt+BracketRight");
  await expect(rail.locator(`li.glass-layer-row[data-glass-layer-row="${layerSolo}"]`)).toHaveAttribute("data-front");
  const sheet = rail.locator(".study-sheet-eye").first();
  const sheetId = await sheet.locator("xpath=..").getAttribute("data-sheet");
  if (await sheet.getAttribute("aria-pressed") === "true") await sheet.click();
  await expect(rail.locator(`[data-sheet="${sheetId}"] .study-sheet-eye`)).toHaveAttribute("aria-pressed", "false");
  await (await displayItem(page, t, "Save workspace…")).click();
  const saveDialog = page.getByRole("dialog", { name: "Save workspace", exact: true });
  await saveDialog.locator("[data-workspace-name]").fill("Exam week");
  await expect(saveDialog.locator("[data-workspace-slot]")).toHaveValue("4");
  await saveDialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(saveDialog).toHaveCount(0);
  await expect(await displayItem(page, t, "Workspace 4: Exam week")).toBeVisible();
  await page.keyboard.press("Escape");
  // Change everything: all layers, every sheet, Fold on at another level.
  await page.keyboard.press("Alt+BracketLeft");
  await expect(rail.locator("li.glass-layer-row[data-front]")).toHaveCount(0);
  await rail.locator(`[data-sheet="${sheetId}"] .study-sheet-eye`).click();
  await expect(rail.locator(`[data-sheet="${sheetId}"] .study-sheet-eye`)).toHaveAttribute("aria-pressed", "true");
  await openView(page, "study");
  const fold = page.locator(".fold-toggle");
  await fold.click();
  await expect(fold).toHaveAttribute("aria-pressed", "true");
  const level = page.locator(".study-bar-level select");
  if (await level.count()) await level.selectOption("topic");
  await rich.click({ position: { x: 20, y: 20 } }).catch(() => {});
  await page.keyboard.press("Control+Alt+4");
  await expect(page.locator(".fold-document")).toHaveCount(0);
  await expect(rail.locator(`[data-sheet="${sheetId}"] .study-sheet-eye`)).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator(".glass-layer[data-glass='on']")).toHaveCount(1);
  await expect(rail.locator(`li.glass-layer-row[data-glass-layer-row="${layerSolo}"]`)).toHaveAttribute("data-front");
  await page.keyboard.press("Control+Alt+1");
  await expect(page.locator(".app-shell.page-only")).toHaveCount(1);
  await expect(page.locator(".sidebar")).toBeHidden();
  await page.keyboard.press("Control+Alt+1");
  await expect(page.locator(".app-shell.page-only")).toHaveCount(0);
  await page.keyboard.press("Control+Alt+2");
  await expect(page.locator(".fold-document")).toBeVisible();
  await expect(viewWord(page, "study")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Control+Alt+3");
  await expect(viewWord(page, "draw")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".fold-document")).toHaveCount(0);
  await page.keyboard.press("Control+Alt+4");
  await expect(rail.locator(`li.glass-layer-row[data-glass-layer-row="${layerSolo}"]`)).toHaveAttribute("data-front");
  await page.keyboard.press("Alt+BracketLeft");
  passed.push("workspace \"Exam week\" on 4 restores Fold, sheets, layers and Glass; Reader, Study, Annotate stay on 1 to 3");

  // Side tile: one tile beside the page swaps second note, board, Tutor and timeline by key, and sizes by key.
  await tray.locator("[data-glass-media]").click();
  await page.locator('[data-glass-media-menu] [data-glass-tool="timeline"]').click();
  await expect(page.locator(".glass-timeline")).toHaveCount(1);
  await tray.locator('[data-glass-tool="select"]').click();
  const side = page.locator("aside[data-side-tile]");
  await page.keyboard.press("Control+Alt+s");
  await expect(side).toHaveAttribute("data-side-tile", "note");
  await expect(side.locator("[data-side-note]")).toContainText("Side line 1");
  assert.equal(await side.evaluate(element => getComputedStyle(element).marginInlineStart), "2px");
  const width = () => side.evaluate(element => Math.round(element.getBoundingClientRect().width));
  const start = await width();
  await page.keyboard.press("Control+Alt+ArrowUp");
  await expect.poll(width).toBeGreaterThan(start);
  await page.keyboard.press("Control+Alt+ArrowDown");
  await page.keyboard.press("Control+Alt+ArrowDown");
  await expect.poll(width).toBeLessThan(start);
  await page.keyboard.press("Control+Alt+s");
  await expect(side).toHaveAttribute("data-side-tile", "board");
  await expect(page.locator(".app-shell[data-side-tile='board'] .board-shell")).toBeVisible();
  const tile = await side.locator(".side-tile-body").boundingBox(), board = await page.locator(".board-shell").boundingBox();
  assert.ok(Math.abs(tile.x - board.x) < 3 && Math.abs(tile.width - board.width) < 3, "the board sits in the side tile");
  await page.keyboard.press("Control+Alt+s");
  await expect(page.locator(".board-shell")).toHaveCount(0);
  await expect(page.locator(".tutor-panel")).toBeVisible();
  await page.keyboard.press("Control+Alt+s");
  await expect(side).toHaveAttribute("data-side-tile", "timeline");
  await expect(side.locator("[data-side-tile-dock] .glass-timeline")).toHaveCount(1);
  await page.keyboard.press("Control+Alt+s");
  await expect(side).toHaveCount(0);
  await expect(page.locator(".glass-timeline")).toHaveCount(1);
  passed.push("side tile swaps second note, board, Tutor and timeline by key and sizes by key");

  // Focus ring: Ctrl+Alt+Right walks page, side tile, then the next pane; keys go to the ringed pane.
  await page.locator('[data-note-tab="main"]').click();
  for (const view of ["draw", "study", "layers"]) await closeView(page, view); // each of them keeps the page read-only
  await expect(rich).toHaveAttribute("contenteditable", "true");
  await page.keyboard.press("Control+Alt+s");
  await expect(side).toHaveAttribute("data-side-tile", "note");
  await rich.click();
  await page.keyboard.press("Control+Alt+ArrowRight");
  await expect.poll(ringed).toEqual(["side"]);
  await expect.poll(focusIn).toBe("side");
  const body = side.locator("[data-side-tile-body]");
  await page.keyboard.press("PageDown");
  await expect.poll(() => body.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
  await page.keyboard.press("Control+Alt+ArrowRight");
  await expect.poll(ringed).toEqual(["sidebar"]);
  await expect.poll(focusIn).toBe("sidebar");
  await page.keyboard.press("Control+Alt+ArrowRight");
  await expect.poll(ringed).toEqual(["page"]);
  await expect.poll(focusIn).toBe("page");
  await page.keyboard.press("Control+End");
  await page.keyboard.type("Ringed typing.");
  await expect(rich).toContainText("Ringed typing.");
  await page.keyboard.press("Control+Alt+ArrowLeft");
  await expect.poll(ringed).toEqual(["sidebar"]);
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector("[data-ring]")).outlineColor), "rgb(0, 204, 102)");
  passed.push("Ctrl+Alt+arrows move the ring page → side tile → panel and typing goes to the ringed pane");

  assert.deepEqual(errors, []);
  console.log(`PASS desktop manners:\n- ${passed.join("\n- ")}`);
} finally {
  await closeElectron(app).catch(() => {});
}
