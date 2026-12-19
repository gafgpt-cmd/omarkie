// OM-165: a YouTube embed on the page becomes a Timeline. Get transcript reads its captions (yt-dlp), a cue click
// seeks the embed, undo takes the transcript back, and with remote media off nothing reaches the network.
// The network is a stand-in: every https request is answered in the main process and counted.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect } from "playwright/test";
import { desktopElectron as launch } from "./desktop-launch.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";
import { createTranslator } from "../shared/i18n.mjs";

const home = await mkdtemp(path.join(os.tmpdir(), "omarkie-glass-youtube-"));
const vault = path.join(home, "vault"), bin = path.join(home, "bin"), calls = path.join(home, "yt-dlp.log");
const doc = "talk.md", file = path.join(vault, doc), embed = "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ";
const note = `# Talk

<iframe src="${embed}" title="Spaced practice talk"></iframe>

After the video.
`;
await mkdir(vault); await mkdir(bin);
await writeFile(file, note, "utf8");
// A stand-in yt-dlp that writes English captions next to its -o template.
await writeFile(path.join(bin, "yt-dlp"), `#!/bin/sh
echo "$*" >> "${calls}"
out=""
while [ $# -gt 0 ]; do [ "$1" = "-o" ] && out="$2" && shift; shift; done
printf 'WEBVTT\\n\\n00:00:02.000 --> 00:00:06.000\\nSpacing beats cramming.\\n\\n00:00:42.000 --> 00:00:47.000\\nTest yourself the next day.\\n' > "$(dirname "$out")/captions.en.vtt"
`, { mode: 0o755 });
const session = { version: 1, activeId: "fixture", folder: vault, documents: [{ id: "fixture", path: file, name: doc,
  content: note, savedContent: note, diskHash: "0".repeat(64), lineEnding: "\n" }] };
await writeFile(path.join(home, "session.json"), JSON.stringify(session), "utf8");
const language = process.env.OMARKIE_TEST_LANGUAGE ?? "en", t = createTranslator(language);
const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: language, PATH: `${bin}${path.delimiter}${process.env.PATH}` });
delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;

// The embed speaks the YouTube player postMessage protocol and reports each command back as a request.
const fakeEmbed = `<!doctype html><body style="margin:0;background:#111"><script>
let time = 0;
const tell = (event, info) => parent.postMessage(JSON.stringify({ event, id: 1, channel: "widget", info }), "*");
addEventListener("message", message => {
  const data = JSON.parse(message.data);
  if (data.event === "listening") { tell("onReady"); tell("initialDelivery", { duration: 90, currentTime: time, playerState: -1 }); return; }
  if (data.event !== "command") return;
  fetch("/command?" + encodeURIComponent(data.func + ":" + JSON.stringify(data.args || [])));
  if (data.func === "seekTo") { time = data.args[0]; tell("infoDelivery", { currentTime: time }); }
  if (data.func === "playVideo") tell("onStateChange", 1);
  if (data.func === "pauseVideo") tell("onStateChange", 2);
});
</script></body>`;

const app = await launch.launch({ args: [process.cwd(), ...headlessArguments], env });
await app.evaluate(({ protocol }, html) => {
  globalThis.remoteRequests = [];
  protocol.handle("https", request => {
    globalThis.remoteRequests.push(request.url);
    return new Response(html, { headers: { "content-type": "text/html" } });
  });
}, fakeEmbed);
const requests = () => app.evaluate(() => globalThis.remoteRequests);
// The Timeline add answers late (a slow disk): its reply is held until the transcript is on the card.
await app.evaluate(({ ipcMain }) => {
  const channel = "document:glass", original = ipcMain._invokeHandlers.get(channel);
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  globalThis.releaseTimelineAdd = () => { ipcMain.removeHandler(channel); ipcMain.handle(channel, original); release(); };
  ipcMain.removeHandler(channel);
  ipcMain.handle(channel, async (event, request, ...rest) => {
    const value = await original(event, request, ...rest);
    if (request?.action === "add" && request.fields?.kind === "timeline") await gate;
    return value;
  });
});
const page = await app.firstWindow(), errors = [];
page.on("pageerror", error => errors.push(error.message));
try {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(1440);
  await page.reload();
  const rich = page.locator(".document-editor:not([hidden]) .rich-document");
  await expect(rich.getByRole("heading", { name: "Talk", exact: true })).toBeVisible();
  await page.waitForFunction(() => performance.getEntriesByName("omarkie:first-document-painted").length > 0);
  await page.getByRole("button", { name: t("显示"), exact: true }).click();
  const learning = page.getByRole("menuitemcheckbox", { name: t("Learning mode"), exact: true });
  if ((await learning.getAttribute("aria-checked")) !== "true") await learning.click();
  await page.keyboard.press("Escape");
  await page.evaluate(() => window.desktop.glassState({ action: "write", visible: true }));
  await page.reload();
  await expect(rich.getByRole("heading", { name: "Talk", exact: true })).toBeVisible();
  await expect(page.locator(".glass-layer")).toHaveAttribute("data-glass", "on");

  // Remote media off (the default): the embed is a placeholder and nothing is requested.
  const placeholder = rich.locator(".remote-image[data-remote-embed]");
  await expect(rich.locator("iframe")).toHaveCount(0);
  await expect(placeholder).toHaveCount(1);
  assert.deepEqual(await requests(), []);

  const preferences = async on => {
    await page.keyboard.press("ControlOrMeta+,");
    const box = page.locator('input[name="remoteImages"]');
    if (on) await box.check(); else await box.uncheck();
    await page.keyboard.press("Escape");
  };
  await preferences(true);
  // Learning mode keeps the page itself free of remote media: the note still shows the placeholder, nothing loads.
  await expect(placeholder).toHaveCount(1);
  await expect(rich.locator("iframe")).toHaveCount(0);
  assert.deepEqual(await requests(), []);

  // The Media menu's Timeline follows the only media on the page, the blocked embed; the card loads the player.
  await page.locator("[data-glass-media]").click();
  await page.locator('[data-glass-media-menu] [data-glass-tool="timeline"]').click();
  const timeline = page.locator(".glass-timeline");
  await expect(timeline).toBeVisible();
  const player = timeline.locator("iframe[data-glass-player]");
  await expect(player).toHaveAttribute("src", /^https:\/\/www\.youtube-nocookie\.com\/embed\/dQw4w9WgXcQ\?enablejsapi=1/);
  await expect.poll(async () => (await requests()).some(url => url.startsWith(embed))).toBe(true);
  await expect(timeline.locator("[data-glass-player-clock]")).toHaveText("00:00 / 01:30");

  // Get transcript: captions, no speech engine needed. One undo step takes it back.
  const transcribe = timeline.locator("[data-glass-transcribe]");
  await expect(transcribe).toHaveAttribute("title", t("Transcribe this audio or video with the speech engine on this computer"));
  await transcribe.click();
  const cues = timeline.locator(".glass-timeline-transcript button");
  await expect(cues).toHaveCount(2);
  await expect(cues.nth(1)).toContainText("Test yourself the next day.");
  assert.match((await readFile(calls, "utf8")).split("\n")[0], /--skip-download .* -- https:\/\/www\.youtube\.com\/watch\?v=dQw4w9WgXcQ$/u);

  // The late add reply lands now: the transcript and the duration the card got meanwhile stay on it.
  await app.evaluate(() => globalThis.releaseTimelineAdd());
  await expect(page.locator("[data-glass-saved]")).toHaveAttribute("data-glass-saved", "saved");
  await expect(cues).toHaveCount(2);

  // A cue click seeks the embed (pointer), and the card clock follows the player.
  await cues.nth(1).click();
  await expect.poll(async () => (await requests()).some(url => decodeURIComponent(url).includes("/command?seekTo:[42,true]"))).toBe(true);
  await expect(timeline.locator("[data-glass-player-clock]")).toHaveText("00:42 / 01:30");
  // Keyboard on the card: Space plays, the left arrow seeks back 5 s.
  await timeline.focus();
  await page.keyboard.press("ArrowLeft");
  await expect.poll(async () => (await requests()).some(url => decodeURIComponent(url).includes("/command?seekTo:[37,true]"))).toBe(true);
  await page.keyboard.press("Space");
  await expect.poll(async () => (await requests()).some(url => url.includes("/command?playVideo"))).toBe(true);

  await page.locator("[data-glass-undo]").click();
  await expect(cues).toHaveCount(0);
  await page.locator("[data-glass-redo]").click();
  await expect(cues).toHaveCount(2);

  // Remote media off again: the card says why and no request leaves, even after a reload.
  await preferences(false);
  await expect(timeline.locator("[data-glass-remote-off]")).toHaveText(t("Remote media is off: turn on Show remote images in Preferences to play this video."));
  await expect(timeline.locator("iframe")).toHaveCount(0);
  const before = (await requests()).length;
  await page.reload();
  await expect(rich.getByRole("heading", { name: "Talk", exact: true })).toBeVisible();
  await expect(page.locator(".glass-timeline [data-glass-remote-off]")).toBeVisible();
  await expect(page.locator(".glass-timeline .glass-timeline-transcript button")).toHaveCount(2);
  assert.equal((await requests()).length, before);
  assert.deepEqual(errors, []);
  console.log("glass YouTube desktop: embed Timeline, captions transcript, cue seek, undo, remote off has no requests");
} finally { await closeElectron(app); }
