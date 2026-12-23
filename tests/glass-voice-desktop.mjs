import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readFile, readdir, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { chmodSync, existsSync } from "node:fs";
import electron from "electron";
import { expect } from "playwright/test";
import { desktopElectron as launch } from "./desktop-launch.mjs";
import { decode } from "@toon-format/toon";
import sharp from "sharp";
import { closeElectron, headlessArguments, assertSameRawSize, isolatedEnvironment } from "./desktop-window.mjs";
import { wavInfo } from "../shared/voice.mjs";
import { speechWav } from "./lecture-audio.mjs";
import { closeView } from "./shell-views.mjs";

// Recording the screen needs a screen: headless ozone has none and delivers no frame. Without a test display, run again
// under a virtual one, the way CI runs this suite.
if (process.platform === "linux" && !process.env.OMARKIE_TEST_DISPLAY) {
  const run = spawnSync("xvfb-run", ["-a", "sh", "-c", 'OMARKIE_TEST_DISPLAY="$DISPLAY" OMARKIE_TEST_HIDDEN=0 exec "$0" "$@"', process.execPath, ...process.argv.slice(1)], { stdio: "inherit" });
  if (run.error) throw new Error(`This suite records the screen and needs xvfb-run: ${run.error.message}`);
  process.exit(run.status ?? 1);
}

const home = await mkdtemp(path.join(os.tmpdir(), "omarkie-glass-voice-"));
const vault = path.join(home, "vault"), doc = "voice.md", file = path.join(vault, doc);
const heading = "Talking points", first = "Recall the answer before looking it up.", second = "Leave a day before your next review.";
const source = `# ${heading}\r\n\r\n${first}\r\n\r\n${second}\r\n`;
await mkdir(vault);
await writeFile(file, source, "utf8");
const record = { id: "fixture", path: file, name: doc, content: source, savedContent: source, diskHash: createHash("sha256").update(source).digest("hex"), lineEnding: "\r\n" };
await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, activeId: record.id, folder: vault, documents: [record] }), "utf8");

// A stub hook: copies the WAV it receives, then answers by mode. Never a network process.
const heard = path.join(home, "heard.wav");
const stub = path.join(home, "stt.sh");
await writeFile(stub, `#!/bin/sh
set -eu
cp "$OMARKIE_STT_AUDIO" '${heard}'
case "\${OMARKIE_STT_MODE:-dictation}" in
  memo) printf 'Auscultate before the second dose.\\n' ;;
  ask) printf 'Why does spacing beat cramming?\\n' ;;
  lecture) printf 'Spaced practice fights forgetting.\\n' ;;
  *) printf 'Dictated into the sticky.\\n' ;;
esac
`, "utf8");
chmodSync(stub, 0o755);

const baseEnv = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: "en", OMARKIE_STT: stub });
delete baseEnv.OMARKIE_DEV_URL; delete baseEnv.ELECTRON_RUN_AS_NODE;
const noHook = { ...baseEnv }; delete noHook.OMARKIE_STT;
// Lectures split on pauses, so the fake microphone speaks: an 800 ms burst every 2 s.
const speech = path.join(home, "speech.wav");
await speechWav(speech, [[200, 1_000]], 2);
const media = ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", `--use-file-for-fake-audio-capture=${speech}`];
const evidence = process.env.OMARKIE_QA_DIR ?? path.join(home, "shots");
await mkdir(evidence, { recursive: true });
const shot = (page, name) => page.screenshot({ path: path.join(evidence, `${name}.png`) });
const fixtures = fileURLToPath(new URL("./fixtures/glass", import.meta.url));
const entry = fileURLToPath(new URL("../electron/omarkie-axi.mjs", import.meta.url));
async function axi(...args) {
  const { stdout } = await promisify(execFile)(electron, [entry, ...args], { cwd: vault, env: { ...baseEnv, ELECTRON_RUN_AS_NODE: "1" }, timeout: 30_000 });
  return decode(stdout);
}

async function grade(png) {
  return sharp(png).resize({ width: 320, kernel: "mitchell" }).grayscale().raw().toBuffer({ resolveWithObject: true });
}
async function capture(page, name) {
  const pathName = path.join(evidence, `${name}.png`);
  await page.screenshot({ path: pathName });
  const baseline = path.join(fixtures, `${name}.png`);
  if (process.env.OMARKIE_UPDATE_BASELINES === "1") { await copyFile(pathName, baseline); return; }
  await assertSameRawSize(pathName, baseline, name);
  const [fresh, expected] = await Promise.all([grade(pathName), grade(baseline)]);
  assert.equal(fresh.info.width, expected.info.width, `${name}: baseline width differs`);
  assert.equal(fresh.info.height, expected.info.height, `${name}: baseline height differs`);
  const a = fresh.data, b = expected.data;
  let sum = 0, changed = 0;
  for (let index = 0; index < a.length; index++) { const delta = Math.abs(a[index] - b[index]); sum += delta; if (delta > 32) changed += 1; }
  const mean = sum / a.length, fraction = changed / a.length;
  console.log(`${name}: mean ${mean.toFixed(2)}, changed ${(fraction * 100).toFixed(1)}%`);
  assert.ok(mean <= 8 && fraction <= 0.1, `${name}: drifted from baseline (mean ${mean.toFixed(2)}, changed ${(fraction * 100).toFixed(1)}%)`);
}

async function open(environment) {
  const app = await launch.launch({ args: [process.cwd(), ...headlessArguments, ...media], env: environment });
  const page = await app.firstWindow(), errors = [];
  page.on("pageerror", error => errors.push(error.message));
  return { app, page, errors };
}
const richOf = page => page.locator(".document-editor:not([hidden]) .rich-document");
const trayOf = page => page.locator(".glass-tray");
// OM-161: every voice tool sits in the Media menu under its old tool id.
async function mediaPick(page, id) {
  await page.locator("[data-glass-media]").click();
  await page.locator(`[data-glass-media-menu] [data-glass-tool="${id}"]`).click();
  await expect(page.locator("[data-glass-media-menu]")).toHaveCount(0);
}
async function ready(page) {
  await expect(richOf(page).getByRole("heading", { name: heading, exact: true })).toBeVisible();
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
}
async function flip(page, label, settled) {
  const item = page.getByRole("menuitemcheckbox", { name: label, exact: true });
  for (let attempt = 0; attempt < 5; attempt++) {
    if (await settled()) return;
    if (!(await item.isVisible().catch(() => false))) await page.getByRole("button", { name: "Display", exact: true }).click();
    await item.click();
    await page.waitForTimeout(150);
  }
  assert.ok(await settled(), `${label} did not settle`);
}
async function learning(page, on = true) {
  if (!on) await closeView(page, "draw"); // drawing keeps the page read-only
  await flip(page, "Layers", async () => (await richOf(page).getAttribute("contenteditable")) === String(!on));
  await expect(richOf(page)).toHaveAttribute("contenteditable", String(!on));
}
async function glass(page, on = true) {
  await flip(page, "Draw", async () => ((await page.locator(".glass-layer[data-glass='on']").count()) > 0) === on);
  await expect(page.locator(".glass-layer[data-glass='on']")).toHaveCount(on ? 1 : 0);
}
async function resize(app, page, width) {
  await app.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0].setContentSize(width, 900), width);
  await expect.poll(() => page.evaluate(() => [innerWidth, innerHeight])).toEqual([width, 900]);
}
async function blockBox(page, text) {
  return page.evaluate(text => {
    const block = [...document.querySelectorAll(".rich-document > [data-cid]")].find(node => node.textContent?.trim() === text);
    if (!block) return null;
    const rect = block.getBoundingClientRect();
    return { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
  }, text);
}
async function clickBlock(page, text) {
  const box = await blockBox(page, text);
  assert.ok(box, `the paragraph "${text}" is on screen`);
  await page.mouse.click(box.x + 60, box.y + 8);
}

const firstRun = await open(baseEnv);
let { app, page, errors } = firstRun;
try {
  await resize(app, page, 1440);
  await ready(page);
  await learning(page);
  await glass(page);
  await expect(trayOf(page)).toBeVisible();

  // Dictation: mic tool, click a paragraph, speak, stop -> one sticky with the transcript.
  const tray = trayOf(page);
  await expect(tray.locator("[data-glass-media]")).toContainText("Media");
  await mediaPick(page, "voice");
  await clickBlock(page, second);
  await expect(page.locator('[data-voice-pill="recording"]')).toBeVisible();
  await expect(page.locator('[data-voice-pill="recording"]')).toHaveAttribute("data-voice-mode", "dictation");
  await page.waitForTimeout(1_200);
  await page.locator('[data-voice-stop="stop"]').click();
  await expect(page.locator(".glass-note").filter({ hasText: "Dictated into the sticky." })).toHaveCount(1);
  await expect.poll(async () => (await axi("glass", "list", "--note", doc)).magnets.find(magnet => magnet.fields?.text === "Dictated into the sticky."),
    { timeout: 15_000 }).toBeTruthy();
  const heardInfo = wavInfo(await readFile(heard));
  assert.deepEqual({ rate: heardInfo.rate, channels: heardInfo.channels, bits: heardInfo.bits }, { rate: 16_000, channels: 1, bits: 16 });
  await shot(page, "voice-sticky-light-1440");

  // Memo: audio stays in the vault, the transcript is the visible text and AXI lists it.
  await mediaPick(page, "memo");
  await clickBlock(page, first);
  await expect(page.locator('[data-voice-pill="recording"]')).toBeVisible();
  await page.waitForTimeout(1_200);
  await page.locator('[data-voice-stop="stop"]').click();
  const memo = page.locator('[data-voice-memo]').first();
  await expect(memo).toBeVisible();
  await expect(memo.locator("[data-voice-text]")).toHaveText("Auscultate before the second dose.");
  await memo.locator("[data-voice-play]").click();
  await expect.poll(() => memo.getAttribute("data-voice-playing")).toBe("true");
  await memo.locator("[data-voice-play]").click();
  await expect.poll(() => memo.getAttribute("data-voice-playing")).toBeNull();
  const memoList = () => axi("memo", "list", "--note", doc);
  await expect.poll(async () => (await memoList()).count, { timeout: 15_000 }).toBe(1);
  const listed = await memoList();
  assert.equal(listed.memos[0].text, "Auscultate before the second dose.");
  assert.ok(listed.memos[0].duration > 0, "the memo keeps its duration");
  const assets = path.join(vault, ".omarkie", "assets");
  const audioList = async () => (await readdir(assets, { recursive: true })).filter(name => /voice-.*\.(webm|ogg|wav|mp3|m4a)$/.test(String(name)));
  await expect.poll(audioList, { timeout: 15_000 }).toHaveLength(1);
  const audioFiles = await audioList();
  assert.ok(existsSync(path.join(assets, String(audioFiles[0]))));
  await expect.poll(async () => JSON.stringify(await axi("find", "Auscultate")), { timeout: 15_000 }).toContain("Auscultate");

  // Bubble: the microphone only fills the question; X-ray still stands before Send.
  await tray.locator('[data-glass-tool="select"]').click();
  await expect(page.locator("[data-voice-pill]")).toHaveCount(0);
  const firstBox = await blockBox(page, first);
  await page.mouse.click(firstBox.x + 60, firstBox.y + 8);
  await expect(page.locator(".element-halo-pill")).toBeVisible();
  await page.locator('[data-element-action="comment"]').click();
  const panel = page.locator(".glass-bubble");
  await expect(panel).toBeVisible();
  const mic = panel.locator("[data-bubble-mic]");
  await expect(mic).toHaveAttribute("data-bubble-mic", "idle");
  await mic.click();
  await expect(mic).toHaveAttribute("data-bubble-mic", "recording");
  await page.waitForTimeout(1_200);
  await mic.click();
  await expect(panel.locator(".bubble-question textarea")).toHaveValue("Why does spacing beat cramming?");
  await panel.locator(".bubble-xray-toggle").click();
  await expect(panel.locator(".bubble-xray")).toBeVisible();
  await expect(page.locator("[data-bubble-send]")).toBeVisible();
  await shot(page, "voice-bubble-xray-light-1440");
  await panel.getByRole("button", { name: "Close comment", exact: true }).click();
  await expect(panel).toHaveCount(0);

  // Lecture: one save, exactly one new note with a timestamped transcript, its sections and its audio beside it.
  await mediaPick(page, "lecture");
  await clickBlock(page, second);
  await expect(page.locator('[data-voice-pill="recording"]')).toHaveAttribute("data-voice-mode", "lecture");
  await page.waitForTimeout(1_200);
  await page.locator("[data-voice-mark]").click();
  await expect(page.locator("[data-voice-mark]")).toContainText("(1)");
  await page.waitForTimeout(2_000);
  await page.locator('[data-voice-stop="save"]').click();
  await expect(page.locator(".glass-notice")).toContainText("Saved", { timeout: 20_000 });
  const noteList = async () => (await readdir(vault, { recursive: true })).filter(name => /\.md$/.test(String(name)) && !String(name).startsWith(".omarkie"));
  await expect.poll(noteList, { timeout: 15_000 }).toHaveLength(2);
  const notes = await noteList();
  const lecturePath = path.join(vault, String(notes.find(name => !String(name).endsWith(doc))));
  const lecture = await readFile(lecturePath, "utf8"), lectureTitle = path.basename(lecturePath, ".md");
  assert.match(lecture, /^## 00:00$/m);
  assert.match(lecture, /^00:0\d\.\d Spaced practice fights forgetting\.$/m);
  assert.match(lecture, /type: Reference/);
  assert.ok(lecture.includes(`![[${lectureTitle}.m4a]]`), "the lecture embeds its audio");
  assert.ok((await stat(path.join(path.dirname(lecturePath), `${lectureTitle}.m4a`))).size > 0, "the audio sits beside the note");

  // OM-164: the lecture also lands as a Timeline card; one undo takes it away (its title carries the clock, so the shots go without it).
  const lectureCard = page.locator(".glass-timeline", { hasText: lectureTitle });
  await expect(lectureCard).toHaveCount(1);
  await page.locator("[data-glass-undo]").click();
  await expect(lectureCard).toHaveCount(0);
  // Light and dark, wide and narrow.
  await page.evaluate(() => localStorage.removeItem("omarkie-theme"));
  await page.reload();
  await ready(page);
  await glass(page);
  await resize(app, page, 1440);
  await expect(page.locator('[data-voice-memo]').first()).toBeVisible();
  await capture(page, "voice-light-1440");
  await page.evaluate(() => localStorage.setItem("omarkie-theme", "omarchy-dark"));
  // The theme is read at startup, so reload to show it.
  await page.reload();
  await ready(page);
  await glass(page);
  await expect(page.locator('[data-voice-memo]').first()).toBeVisible();
  await capture(page, "voice-dark-1440");
  await resize(app, page, 720);
  await expect(page.locator('[data-voice-memo]').first()).toBeVisible();
  await capture(page, "voice-dark-720");
  await page.evaluate(() => localStorage.removeItem("omarkie-theme"));
  await page.reload();
  await ready(page);
  await glass(page);
  await resize(app, page, 720);
  await expect(page.locator('[data-voice-memo]').first()).toBeVisible();
  await capture(page, "voice-light-720");
  await resize(app, page, 1440);

  // OM-164: a lecture with the camera, then one with the screen. The recording streams to app data while it runs,
  // lands beside a new note as WebM, and a Timeline card for it opens with the lecture's sections. Undo removes the card.
  const streams = path.join(home, "lecture-streams");
  const streamBytes = async () => existsSync(streams) ? (await Promise.all((await readdir(streams)).map(name => stat(path.join(streams, name)))))
    .reduce((sum, info) => sum + info.size, 0) : 0;
  const timelines = page.locator(".glass-timeline");
  await app.evaluate(({ dialog }) => {
    const shown = dialog.showMessageBox;
    dialog.showMessageBox = (window, options) => options?.message === "Record which screen or window?" ? Promise.resolve({ response: 0, checkboxChecked: false }) : shown(window, options);
  });
  for (const [kind, label] of [["camera", "Record lecture with camera"], ["screen", "Record lecture with screen"]]) {
    const before = await noteList(), cards = await timelines.count();
    await page.locator("[data-glass-media]").click();
    const item = page.locator(`[data-glass-media-menu] [data-glass-tool="lecture-${kind}"]`);
    await expect(item).toHaveAccessibleName(label);
    await expect(item).toHaveAttribute("title", new RegExp(`^Lecture with ${kind}: `));
    await item.click();
    await clickBlock(page, first);
    await expect(page.locator('[data-voice-pill="recording"]')).toHaveAttribute("data-voice-mode", "lecture");
    await expect.poll(streamBytes, { timeout: 15_000 }).toBeGreaterThan(0);
    const early = await streamBytes();
    await page.waitForTimeout(2_500);
    await expect.poll(streamBytes, { timeout: 15_000 }).toBeGreaterThan(early);
    await page.locator('[data-voice-stop="save"]').click();
    await expect(page.locator(".glass-notice")).toContainText("Saved", { timeout: 20_000 });
    await expect.poll(noteList, { timeout: 15_000 }).toHaveLength(before.length + 1);
    const made = path.join(vault, String((await noteList()).find(name => !before.includes(name))));
    const title = path.basename(made, ".md"), video = path.join(path.dirname(made), `${title}.webm`);
    assert.ok((await readFile(made, "utf8")).includes(`![[${title}.webm]]`), `the ${kind} lecture embeds its video`);
    assert.ok((await stat(video)).size > 0, `the ${kind} video sits beside the note`);
    assert.equal(await streamBytes(), 0, "the streamed part file is gone once saved");
    await expect(timelines).toHaveCount(cards + 1);
    const card = timelines.last();
    await expect(card.locator("video[data-glass-player]")).toHaveAttribute("src", new RegExp(`${encodeURIComponent(`${title}.webm`).replace(/[.()]/gu, "\\$&")}$`));
    await expect(card.locator("[data-glass-pin-sections]")).toBeVisible();
    await page.locator("[data-glass-undo]").click();
    await expect(timelines).toHaveCount(cards);
    await page.locator("[data-glass-redo]").click();
    await expect(timelines).toHaveCount(cards + 1);
  }
  // A share that delivers no picture (a canvas nothing is drawn on) is said while recording, and the sound is kept.
  {
    const before = await noteList(), cards = await timelines.count();
    await page.evaluate(() => {
      const media = navigator.mediaDevices, real = media.getDisplayMedia;
      media.getDisplayMedia = () => { media.getDisplayMedia = real; return Promise.resolve(document.createElement("canvas").captureStream()); };
    });
    await page.locator("[data-glass-media]").click();
    await page.locator('[data-glass-media-menu] [data-glass-tool="lecture-screen"]').click();
    await clickBlock(page, first);
    await expect(page.locator(".voice-pill-warning")).toHaveText("No picture is arriving. Recording sound only.", { timeout: 20_000 });
    await page.locator('[data-voice-stop="save"]').click();
    await expect(page.locator(".glass-notice")).toContainText("with sound only: no picture arrived", { timeout: 20_000 });
    await expect.poll(noteList, { timeout: 15_000 }).toHaveLength(before.length + 1);
    const made = path.join(vault, String((await noteList()).find(name => !before.includes(name))));
    const title = path.basename(made, ".md"), audio = path.join(path.dirname(made), `${title}.m4a`);
    assert.ok((await readFile(made, "utf8")).includes(`![[${title}.m4a]]`), "the lecture embeds its sound");
    assert.ok((await stat(audio)).size > 0, "the sound sits beside the note");
    assert.equal(await streamBytes(), 0);
    await expect(timelines).toHaveCount(cards + 1);
  }
  // Escape during a camera lecture throws the recording away: no note, no video, no part file left behind.
  {
    const before = await noteList();
    await page.locator("[data-glass-media]").click();
    await page.locator('[data-glass-media-menu] [data-glass-tool="lecture-camera"]').click();
    await clickBlock(page, first);
    await expect.poll(streamBytes, { timeout: 15_000 }).toBeGreaterThan(0);
    await page.keyboard.press("Escape");
    await expect(page.locator("[data-voice-pill]")).toHaveCount(0);
    await expect.poll(streamBytes, { timeout: 15_000 }).toBe(0);
    assert.deepEqual(await noteList(), before);
  }
  assert.deepEqual(errors, []);
} finally { await closeElectron(app); }

// Without any engine every microphone still shows, dimmed, and says how to set voice up: tray, Media menu and bubble agree.
const bare = await open(noHook);
try {
  const { app: bareApp, page: barePage, errors: bareErrors } = bare;
  await resize(bareApp, barePage, 1440);
  await ready(barePage);
  await learning(barePage);
  await glass(barePage);
  const tray = trayOf(barePage);
  await expect(tray).toBeVisible();
  const setup = "Voice needs a speech program. Choose voxtype in Omarchy Setup > Defaults > Dictation, or install whisper-cli with a model.";
  for (const id of ["voice", "memo", "lecture"]) {
    const button = tray.locator(`[data-glass-tool="${id}"]`);
    await expect(button).toBeVisible();
    await expect(button).toHaveAttribute("aria-disabled", "true");
    await expect(button).toHaveAttribute("title", new RegExp(`: ${setup.replaceAll(".", "\\.")}$`));
    const box = await button.boundingBox();
    await barePage.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(barePage.locator(".glass-notice")).toHaveText(setup);
    await expect(button).toHaveAttribute("aria-pressed", "false");
  }
  await tray.locator('[data-glass-tool="voice"]').focus();
  await barePage.keyboard.press("Enter");
  await expect(barePage.locator(".glass-notice")).toHaveText(setup);
  await tray.locator("[data-glass-media]").click();
  const menu = barePage.locator("[data-glass-media-menu]");
  for (const id of ["voice", "memo", "lecture"]) {
    await expect(menu.locator(`[data-glass-tool="${id}"]`)).toHaveAttribute("aria-disabled", "true");
    await expect(menu.locator(`[data-glass-tool="${id}"]`)).toHaveAttribute("title", /Set up voice/);
  }
  await expect(menu.locator('[data-glass-tool="timeline"]')).not.toHaveAttribute("aria-disabled", "true");
  await expect(menu.locator("[data-voice-setup]")).toContainText("multilingual model");
  // Playwright refuses aria-disabled targets, so a real pointer press on the drawn item stands in for the person.
  const disabled = await menu.locator('[data-glass-tool="memo"]').boundingBox();
  await barePage.mouse.click(disabled.x + disabled.width / 2, disabled.y + disabled.height / 2);
  await expect(barePage.locator(".glass-notice")).toContainText("Set up voice");
  await expect(barePage.locator("[data-voice-pill]")).toHaveCount(0);
  await expect(barePage.locator("[data-voice-palette]")).toHaveCount(0);
  await barePage.keyboard.press("ControlOrMeta+,");
  const preferences = barePage.getByRole("dialog", { name: "Preferences", exact: true });
  await expect(preferences.locator("[data-voice-engine]")).toHaveAttribute("data-voice-engine", "none");
  await expect(preferences.locator("[data-voice-setup]")).toContainText("Set up voice");
  await preferences.getByRole("button", { name: "Done", exact: true }).click();
  const firstBox = await blockBox(barePage, first);
  await barePage.mouse.click(firstBox.x + 60, firstBox.y + 8);
  await expect(barePage.locator(".element-halo-pill")).toBeVisible();
  await barePage.locator('[data-element-action="comment"]').click();
  await expect(barePage.locator(".glass-bubble")).toBeVisible();
  const bareMic = barePage.locator("[data-bubble-mic]");
  await expect(bareMic).toHaveAttribute("aria-disabled", "true");
  const micBox = await bareMic.boundingBox();
  await barePage.mouse.click(micBox.x + micBox.width / 2, micBox.y + micBox.height / 2);
  await expect(barePage.locator(".glass-bubble [role=alert]")).toHaveText(setup);
  await expect(bareMic).toHaveAttribute("data-bubble-mic", "idle");
  assert.deepEqual(bareErrors, []);
} finally { await closeElectron(bare.app); }

// OM-160: no env var, Omarchy's dictation default is voxtype -> voice is live through its file mode.
const config = path.join(baseEnv.XDG_CONFIG_HOME, "omarchy", "defaults"), tools = path.join(home, "bin");
await mkdir(config, { recursive: true });
await mkdir(tools, { recursive: true });
await writeFile(path.join(config, "dictation"), "voxtype\n", "utf8");
await writeFile(path.join(tools, "voxtype"), `#!/bin/sh
[ "$1" = transcribe ] || exit 64
printf 'Loading audio file: "%s"\\nAudio format: 16000 Hz, 1 channel(s), Int\\nProcessing 8000 samples (0.50s)...\\n\\nHeard through voxtype.\\n' "$2"
`, "utf8");
chmodSync(path.join(tools, "voxtype"), 0o755);
await writeFile(path.join(tools, "superwhisper"), `#!/bin/sh
[ "$1 $2" = "models show" ] && printf '{"processing":"cloud"}\\n'
`, "utf8");
chmodSync(path.join(tools, "superwhisper"), 0o755);
const omarchy = { ...noHook, PATH: `${tools}${path.delimiter}${noHook.PATH}` };
// Superwhisper in cloud mode is the default: it is not used, and Preferences says why.
await writeFile(path.join(config, "dictation"), "superwhisper\n", "utf8");
const cloud = await open(omarchy);
try {
  await ready(cloud.page);
  await cloud.page.keyboard.press("ControlOrMeta+,");
  const preferences = cloud.page.getByRole("dialog", { name: "Preferences", exact: true });
  await expect(preferences.locator("[data-voice-engine]")).toHaveAttribute("data-voice-engine", "none");
  await expect(preferences.locator("[data-voice-setup]")).toContainText("Superwhisper is in cloud mode, so it is not used");
  await preferences.getByRole("button", { name: "Done", exact: true }).click();
  assert.deepEqual(cloud.errors, []);
} finally { await closeElectron(cloud.app); }
await writeFile(path.join(config, "dictation"), "voxtype\n", "utf8");
const detected = await open(omarchy);
try {
  const { app: liveApp, page: livePage, errors: liveErrors } = detected;
  await resize(liveApp, livePage, 1440);
  await ready(livePage);
  await learning(livePage);
  await glass(livePage);
  await livePage.keyboard.press("ControlOrMeta+,");
  const preferences = livePage.getByRole("dialog", { name: "Preferences", exact: true });
  await expect(preferences.locator("[data-voice-engine]")).toHaveText("Speech engine: voxtype (Omarchy dictation default)");
  await expect(preferences.locator("[data-voice-setup]")).toHaveCount(0);
  await preferences.getByRole("button", { name: "Done", exact: true }).click();
  // Keyboard path: Media opens with ArrowDown on the first item; Escape closes and gives focus back.
  const button = livePage.locator("[data-glass-media]");
  await button.focus();
  await livePage.keyboard.press("ArrowDown");
  const menu = livePage.locator("[data-glass-media-menu]");
  await expect(menu.locator('[data-glass-tool="lecture"]')).toBeFocused();
  await expect(menu.locator('[data-glass-tool="voice"]')).not.toHaveAttribute("aria-disabled", "true");
  await livePage.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(button).toBeFocused();
  // lecture, lecture-camera, lecture-screen, memo, voice
  for (let step = 0; step < 5; step += 1) await livePage.keyboard.press("ArrowDown");
  await expect(menu.locator('[data-glass-tool="voice"]')).toBeFocused();
  await livePage.keyboard.press("Enter");
  await expect(livePage.locator('[data-voice-palette="voice"]')).toBeVisible();
  await clickBlock(livePage, first);
  await expect(livePage.locator('[data-voice-pill="recording"]')).toBeVisible();
  await livePage.waitForTimeout(1_200);
  await livePage.locator('[data-voice-stop="stop"]').click();
  await expect(livePage.locator(".glass-note").filter({ hasText: "Heard through voxtype." })).toHaveCount(1);
  // The old shortcut still works with a detected engine: a tap starts, the next tap stops.
  await livePage.locator('.glass-tray [data-glass-tool="select"]').click();
  await livePage.keyboard.press("Alt+KeyV");
  await expect(livePage.locator('[data-voice-pill="recording"]')).toBeVisible();
  await livePage.waitForTimeout(1_200);
  await livePage.keyboard.press("Alt+KeyV");
  await expect(livePage.locator(".glass-note").filter({ hasText: "Heard through voxtype." })).toHaveCount(2);
  assert.deepEqual(liveErrors, []);
} finally { await closeElectron(detected.app); }

assert.ok((await stat(stub)).isFile());
console.log("PASS: push-to-talk sticky, memo create/play/search, voice ask with X-ray, lecture note with sections and its m4a, disabled with setup hint without an engine, Omarchy voxtype detected, light/dark 1440/720");
