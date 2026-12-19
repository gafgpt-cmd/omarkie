// OM-162/163/165: attach a file, transcribe it, captions beside a file, passage pins, the media chooser.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync } from "node:fs";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect } from "playwright/test";
import { desktopElectron as launch } from "./desktop-launch.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";

const home = await mkdtemp(path.join(os.tmpdir(), "omarkie-media-attach-"));
const vault = path.join(home, "vault"), files = path.join(home, "files"), doc = "reading.md", file = path.join(vault, doc);
await mkdir(vault);
await mkdir(files);
const passages = Array.from({ length: 40 }, (_, index) => `Passage ${index + 1} explains one idea about spaced retrieval and why it lasts.`);
const note = `# Reading\n\n${passages.join("\n\n")}\n\n<audio controls src="first.wav"></audio>\n\n<audio controls src="second.wav"></audio>\n`;
await writeFile(file, note, "utf8");
await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, activeId: "fixture", folder: vault, documents: [{ id: "fixture", path: file, name: doc,
  content: note, savedContent: note, diskHash: "0".repeat(64), lineEnding: "\n" }] }), "utf8");

// Tone bursts with pauses: the segmenter hears one utterance per burst. No speech model, no network.
const ffmpeg = (...args) => execFileSync("ffmpeg", ["-nostdin", "-loglevel", "error", "-y", ...args]);
const tone = (every, seconds) => `aevalsrc='if(lt(mod(t,${every}),2),0.5*sin(2*PI*440*t),0)':s=16000:d=${seconds}`;
const lesson = path.join(files, "lesson.wav"), screen = path.join(files, "screen-recording.mp4"), captioned = path.join(files, "captioned.webm");
ffmpeg("-f", "lavfi", "-i", tone(30, 600), "-c:a", "pcm_s16le", lesson);
// Shaped like an Omarchy screen recording: H.264 video, AAC audio, MP4.
ffmpeg("-f", "lavfi", "-i", "testsrc=size=320x240:rate=30:duration=8", "-f", "lavfi", "-i", tone(4, 8), "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", screen);
ffmpeg("-f", "lavfi", "-i", tone(4, 8), "-c:a", "libopus", captioned);
await writeFile(path.join(files, "captioned.en.vtt"), "WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nCaption one from the file\n\n00:00:05.000 --> 00:00:07.000\nCaption two from the file\n", "utf8");
ffmpeg("-f", "lavfi", "-i", tone(4, 6), path.join(vault, "first.wav"));
ffmpeg("-f", "lavfi", "-i", tone(4, 6), path.join(vault, "second.wav"));
await writeFile(path.join(vault, "second.srt"), "1\n00:00:02,000 --> 00:00:03,000\nSidecar line for the embed\n", "utf8");
// A recorded class: the lecture note beside the audio carries its sections.
const talk = path.join(files, "talk.wav");
ffmpeg("-f", "lavfi", "-i", tone(4, 8), talk);
await writeFile(path.join(files, "talk.md"), "# Talk\n\n## 00:00\n\n00:00.5 Opening of the talk\n\n## 00:04\n\n00:04.5 Second part of the talk\n", "utf8");

const counter = path.join(home, "count"), stub = path.join(home, "stt.sh");
await writeFile(stub, `#!/bin/sh\nset -eu\nn=$(cat '${counter}' 2>/dev/null || echo 0)\nn=$((n + 1))\necho "$n" > '${counter}'\nprintf 'Part %s of the lesson.\\n' "$n"\n`, "utf8");
chmodSync(stub, 0o755);
const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: "en", OMARKIE_STT: stub });
delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;

const app = await launch.launch({ args: [process.cwd(), ...headlessArguments], env });
const page = await app.firstWindow(), errors = [];
page.on("pageerror", error => errors.push(error.message));
const rich = page.locator(".document-editor:not([hidden]) .rich-document");
const pick = chosen => app.evaluate(({ dialog }, chosen) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [chosen] }); }, chosen);
const menu = async tool => {
  await page.locator("[data-glass-media]").click();
  await page.locator(`[data-glass-media-menu] [data-glass-tool="${tool}"]`).click();
};
// Put a passage across 40% of the visible page, the line Pin here reads.
const bring = text => page.evaluate(text => {
  const paragraph = [...document.querySelectorAll(".document-editor:not([hidden]) .rich-document p")].find(item => item.textContent?.startsWith(text));
  const surface = document.querySelector(".glass-layer")?.parentElement;
  let box = paragraph.parentElement;
  while (box && !(box.scrollHeight > box.clientHeight + 4 && /auto|scroll/u.test(getComputedStyle(box).overflowY))) box = box.parentElement;
  const area = (surface ?? box).getBoundingClientRect(), rect = paragraph.getBoundingClientRect();
  (box ?? document.scrollingElement).scrollTop += rect.top + rect.height / 2 - (area.top + area.height * 0.4);
  const line = area.top + area.height * 0.4, after = paragraph.getBoundingClientRect();
  return after.top <= line && line <= after.bottom;
}, text).then(onLine => assert.ok(onLine, `${text.trim()} reaches the Pin here line`));
const media = (card, script, arg) => card.locator("audio, video").evaluate(script, arg);
const press = async (box, name) => { const rect = await box.boundingBox(), height = await page.evaluate(() => innerHeight); assert.ok(rect && rect.y >= 0 && rect.y + rect.height <= height, `${name} is on screen`); await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2); };

try {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(1440);
  await page.reload();
  await expect(rich.getByRole("heading", { name: "Reading", exact: true })).toBeVisible();
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
  await page.getByRole("button", { name: "Display", exact: true }).click();
  const learning = page.getByRole("menuitemcheckbox", { name: "Learning mode", exact: true });
  if ((await learning.getAttribute("aria-checked")) !== "true") await learning.click();
  await page.keyboard.press("Escape");
  await page.evaluate(() => window.desktop.glassState({ action: "write", visible: true }));
  await page.reload();
  await expect(page.locator(".glass-layer")).toHaveAttribute("data-glass", "on");

  // Attach: the picked file becomes a card at the passage in view, served and playable; the note is untouched.
  for (const id of ["attach", "transcript", "timeline"]) {
    await page.locator("[data-glass-media]").click();
    const item = page.locator(`[data-glass-media-menu] [data-glass-tool="${id}"]`);
    assert.ok((await item.getAttribute("title"))?.length > 10, `${id} has a tooltip`);
    await page.keyboard.press("Escape");
  }
  await bring("Passage 8 ");
  await pick(lesson);
  await menu("attach");
  const card = page.locator(".glass-timeline").first();
  await expect(card).toBeVisible();
  await expect(card.locator("strong")).toHaveText("lesson");
  await expect.poll(() => media(card, element => element.duration), { timeout: 20_000 }).toBeGreaterThan(599);
  await card.focus();
  await page.keyboard.press(" ");
  await expect.poll(() => media(card, element => element.currentTime)).toBeGreaterThan(0.3);
  await page.keyboard.press(" ");
  await expect.poll(() => media(card, element => element.paused)).toBe(true);

  // Transcribe the 10-minute file: one cue per burst at source time; a cue click seeks within a second.
  const transcribe = card.locator("[data-glass-transcribe]");
  assert.match(await transcribe.getAttribute("title"), /speech engine/u);
  await transcribe.click();
  await expect(card.locator("[data-glass-cue]")).toHaveCount(20, { timeout: 120_000 });
  const cue = card.locator('[data-glass-cue="10"]');
  await expect(cue).toContainText("Part 11");
  await cue.click();
  await expect.poll(() => media(card, element => element.currentTime)).toBeGreaterThan(299);
  assert.ok(await media(card, element => element.currentTime) < 301, "the cue seeks to its own time");
  // Undo takes the transcript back off the card; redo brings it back.
  await page.locator("[data-glass-undo]").click();
  await expect(card.locator("[data-glass-cue]")).toHaveCount(0);
  await expect(card.locator("[data-glass-transcribe]")).toBeVisible();
  await page.locator("[data-glass-redo]").click();
  await expect(card.locator("[data-glass-cue]")).toHaveCount(20);

  // Pin here on three passages; each pin is a band over its passage.
  const moments = [["Passage 12 ", 60], ["Passage 15 ", 200], ["Passage 18 ", 400]];
  for (const [text, seconds] of moments) {
    await bring(text);
    await media(card, (element, seconds) => { element.currentTime = seconds; }, seconds);
    await expect(card.locator("[data-glass-player-clock]")).toContainText(`${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`);
    await press(card.locator("[data-glass-pin-here]"), "Pin here");
  }
  const bands = page.locator("[data-glass-passage-pin]");
  await expect(bands).toHaveCount(3, { timeout: 20_000 });
  for (const [text, seconds] of moments) {
    const time = `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
    const band = bands.filter({ has: page.getByRole("button", { name: `Play from ${time}` }) });
    const [over, under] = await Promise.all([band.boundingBox(), rich.locator("p", { hasText: text }).boundingBox()]);
    assert.ok(over && under && Math.abs(over.y - under.y) < 2, `${time} rides ${text.trim()}`);
  }
  // Undo takes the last pin off its passage; redo puts it back.
  await page.locator("[data-glass-undo]").click();
  await expect(bands).toHaveCount(2);
  await page.locator("[data-glass-redo]").click();
  await expect(bands).toHaveCount(3);

  // Playback lights the passage it has reached; a click on another passage's time plays from there.
  await media(card, element => { element.currentTime = 205; });
  await card.focus();
  await page.keyboard.press(" ");
  await expect(page.locator("[data-glass-passage-pin][data-following] button")).toHaveText("03:20");
  await press(page.getByRole("button", { name: "Play from 01:00" }), "the 01:00 passage pin");
  await expect.poll(() => media(card, element => element.currentTime)).toBeGreaterThan(60);
  assert.ok(await media(card, element => element.currentTime) < 61.5, "the passage pin seeks to its moment");
  await expect(page.locator("[data-glass-passage-pin][data-following] button")).toHaveText("01:00");
  await media(card, element => element.pause());

  // A screen recording plays as video; captions beside a file fill the transcript with no speech engine run.
  await pick(screen);
  await menu("attach");
  const video = page.locator(".glass-timeline", { has: page.locator("video") });
  await expect(video).toBeVisible();
  // Undo takes the attached card away; redo brings it back.
  await page.locator("[data-glass-undo]").click();
  await expect(video).toHaveCount(0);
  await page.locator("[data-glass-redo]").click();
  await expect(video).toBeVisible();
  await expect.poll(() => media(video, element => element.videoWidth), { timeout: 20_000 }).toBe(320);
  await video.focus();
  await page.keyboard.press(" ");
  await expect.poll(() => media(video, element => element.currentTime)).toBeGreaterThan(0.3);
  await media(video, element => element.pause());
  const before = Number(await readFile(counter, "utf8"));
  await pick(captioned);
  await menu("attach");
  const withCaptions = page.locator(".glass-timeline", { hasText: "Caption one from the file" });
  await expect(withCaptions.locator("[data-glass-cue]")).toHaveCount(2);
  await expect(withCaptions.locator("[data-glass-transcribe]")).toHaveCount(0);
  assert.equal(Number(await readFile(counter, "utf8")), before, "captions are read, not transcribed");

  // Two embeds: Timeline asks which; Escape closes; the second one brings its .srt along.
  const cards = await page.locator(".glass-timeline").count();
  await menu("timeline");
  const choice = page.locator("[data-glass-media-choice]");
  await expect(choice.locator("[data-glass-media-option]")).toHaveCount(3);
  await expect(choice.locator('[data-glass-media-option="0"]')).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(choice).toHaveCount(0);
  await menu("timeline");
  await choice.locator('[data-glass-media-option="1"]').click();
  await expect(page.locator(".glass-timeline")).toHaveCount(cards + 1);
  await expect(page.locator(".glass-timeline", { hasText: "Sidecar line for the embed" })).toHaveCount(1);

  // A lecture note beside the file: its sections become pins in one press; one undo takes them all back.
  await pick(talk);
  await menu("attach");
  const lecture = page.locator(".glass-timeline", { hasText: "Opening of the talk" });
  const sections = lecture.locator("[data-glass-pin-sections]");
  await expect(sections).toHaveText("Pin sections (2)");
  assert.ok((await sections.getAttribute("title"))?.length > 10, "Pin sections has a tooltip");
  await sections.click();
  await expect(lecture.locator("[data-glass-timestamp]")).toHaveCount(2);
  await expect(sections).toHaveCount(0);
  await page.locator("[data-glass-undo]").click();
  await expect(lecture.locator("[data-glass-timestamp]")).toHaveCount(0);
  await expect(sections).toHaveText("Pin sections (2)");

  // Preferences can put the media tools back beside Media as separate buttons.
  await expect(page.locator('[data-glass-tool="timeline"]')).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+,");
  const preferences = page.getByRole("dialog", { name: "Preferences", exact: true });
  await preferences.getByRole("checkbox", { name: "Separate media buttons in the pencil case" }).check();
  await preferences.getByRole("button", { name: "Done", exact: true }).click();
  await expect(page.locator('[data-glass-tool="timeline"]')).toBeVisible();

  assert.equal(await readFile(file, "utf8"), note, "the note text is not changed by attaching or pinning");
  assert.deepEqual(errors, []);
  console.log("PASS: attach, transcribe, captions beside files, passage pins and the media chooser");
} finally { await closeElectron(app); }
