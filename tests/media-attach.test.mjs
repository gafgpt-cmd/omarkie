import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { parseCaptions } from "../shared/captions.mjs";
import { lectureNote, readLectureNote } from "../shared/voice.mjs";
import { AttachedMedia, companions, mediaKind, mediaMime, transcribeLimits, transcribeMedia, youtubeTranscript } from "../electron/media-attach.mjs";
import { youtubeEmbed, youtubeId } from "../shared/youtube.mjs";
import { timelineFromMagnet, timestampFromMagnet } from "../src/glass/timeline-model.ts";

const scratch = [];
after(async () => { for (const root of scratch) await rm(root, { recursive: true, force: true }); });
async function area() {
  const root = await mkdtemp(path.join(os.tmpdir(), "omarkie-media-"));
  scratch.push(root);
  return root;
}
// Fake shell tools cannot be spawned on Windows: cases that run one skip there.
const shellTools = { skip: process.platform === "win32" && "fake shell tools cannot run on Windows" };
const hasFfmpeg = (() => { try { execFileSync("ffmpeg", ["-version"], { stdio: "ignore" }); return true; } catch { return false; } })();
// Tone bursts with pauses between them: the segmenter cuts one utterance per burst.
function bursts(file, seconds, codec = []) {
  execFileSync("ffmpeg", ["-nostdin", "-loglevel", "error", "-y", "-f", "lavfi", "-i",
    `aevalsrc='if(lt(mod(t,3),1),0.5*sin(2*PI*440*t),0)':s=16000:d=${seconds}`, ...codec, file]);
}

test("captions: VTT tags, entities and rolling auto-caption lines; SRT comma times", () => {
  const vtt = "WEBVTT\n\n00:00:01.000 --> 00:00:03.000\n<c>Hello</c> &amp; welcome\n\n00:00:03.000 --> 00:00:05.000\nHello &amp; welcome\nto the class\n\n";
  assert.deepEqual(parseCaptions(vtt).map(cue => [cue.start, cue.text]), [[1, "Hello & welcome"], [3, "to the class"]]);
  const srt = "1\n00:01:02,500 --> 00:01:04,000\nSecond part\n";
  assert.deepEqual(parseCaptions(srt), [{ start: 62.5, end: 64, text: "Second part" }]);
  assert.deepEqual(parseCaptions("not captions"), []);
});

test("lecture note round trip: sections and stamped paragraphs come back", () => {
  const note = lectureNote({ title: "Class", segments: [{ startMs: 0, endMs: 2000, text: "Opening words" }, { startMs: 125_000, endMs: 127_000, text: "Second topic" }] });
  const read = readLectureNote(note);
  assert.ok(read.cues.some(cue => cue.text.includes("Opening words") && cue.start === 0));
  assert.ok(read.cues.some(cue => cue.text.includes("Second topic") && Math.abs(cue.start - 125) < 1));
  assert.ok(read.sections.length >= 1);
});

test("attach registers only the picked file and serves it by token", async () => {
  const root = await area(), file = path.join(root, "talk.mp3");
  await writeFile(file, "x");
  const media = new AttachedMedia(root);
  const picked = await media.attach(file);
  assert.match(picked.src, /^omarkie-asset:\/\/media\/[0-9a-f]{32}$/u);
  assert.equal(picked.title, "talk");
  assert.equal(picked.media, "audio");
  assert.equal(await media.file(picked.src.split("/").at(-1)), await realpath(file));
  assert.equal(await media.file("../etc/passwd"), null);
  assert.equal(await media.file("0".repeat(32)), null);
  await assert.rejects(media.attach(path.join(root, "notes.txt")));
  assert.equal(mediaKind("a.MKV"), "video");
  assert.equal(mediaMime("a.m4a"), "audio/mp4");
});

test("companions: a .vtt beside the file wins; a lecture note is the fallback; none is empty", async () => {
  const root = await area();
  await writeFile(path.join(root, "a.en.vtt"), "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nCaption line\n");
  assert.equal((await companions(path.join(root, "a.mp4"))).from, "captions");
  await writeFile(path.join(root, "b.md"), "# B\n\n## 00:00\n\n[00:01] First idea\n\n[00:09] Next idea\n");
  const lecture = await companions(path.join(root, "b.webm"));
  assert.equal(lecture.from, "lecture");
  assert.equal(lecture.transcript.length, 2);
  assert.deepEqual(await companions(path.join(root, "c.mp3")), { transcript: [], sections: [], from: null });
});

test("transcribe a file: one cue per utterance at source time; cancel; no ffmpeg", { skip: !hasFfmpeg && "ffmpeg not installed" }, async () => {
  const root = await area(), file = path.join(root, "talk.wav");
  bursts(file, 9);
  let calls = 0;
  const transcribe = async ({ wavBase64, mode, discardOnFailure }) => {
    assert.equal(mode, "lecture");
    assert.equal(discardOnFailure, true);
    assert.ok(wavBase64.length > 100);
    calls += 1;
    return { ok: true, text: `part ${calls}` };
  };
  const done = await transcribeMedia(file, { transcribe, language: "en" });
  assert.equal(done.ok, true);
  assert.equal(done.cues.length, 3);
  done.cues.forEach((cue, index) => assert.ok(Math.abs(cue.start - index * 3) < 0.6, `cue ${index} at ${cue.start}`));
  const controller = new AbortController();
  const cancelled = await transcribeMedia(file, { transcribe: async () => { controller.abort(); return { ok: true, text: "x" }; }, signal: controller.signal });
  assert.equal(cancelled.code, "cancelled");
  const missing = await transcribeMedia(file, { transcribe, environment: { PATH: root } });
  assert.equal(missing.code, "no-ffmpeg");
  const failed = await transcribeMedia(file, { transcribe: async () => ({ ok: false, code: "stt-failed", message: "Engine stopped." }) });
  assert.equal(failed.code, "stt-failed");
  // Caps: 2000 cues and the lecture length (4 h) by default; a smaller cap stops early and keeps what it heard.
  assert.deepEqual(transcribeLimits, { cues: 2_000, seconds: 4 * 60 * 60 });
  const fewer = await transcribeMedia(file, { transcribe, limits: { cues: 2, seconds: 3_600 } });
  assert.equal(fewer.cues.length, 2);
  const shorter = await transcribeMedia(file, { transcribe, limits: { cues: 2_000, seconds: 4 } });
  assert.ok(shorter.cues.length >= 1 && shorter.cues.length < 3, `${shorter.cues.length} cues in the first 4 s`);
});

test("transcribe a file: a damaged file's flood of ffmpeg errors cannot stall the decode", shellTools, async () => {
  const root = await area(), bin = path.join(root, "bin"), file = path.join(root, "damaged.mp3");
  await mkdir(bin); await writeFile(file, "x");
  // Far past a pipe buffer of error lines, then a little silence on stdout.
  await writeFile(path.join(bin, "ffmpeg"), `#!/bin/sh\ni=0; while [ $i -lt 4000 ]; do echo "Error while decoding stream #0:0: Invalid data found" >&2; i=$((i+1)); done\nhead -c 64000 /dev/zero\n`, { mode: 0o755 });
  const done = await transcribeMedia(file, { transcribe: async () => ({ ok: true, text: "x" }), environment: { PATH: `${bin}${path.delimiter}${process.env.PATH}` } });
  assert.deepEqual(done, { ok: true, cues: [] });
});

test("timeline magnets keep sections and a passage anchor", () => {
  const anchor = { version: 2, landmarks: [{ kind: "block", block: "Passage one", headings: [] }] };
  const timeline = timelineFromMagnet({ id: "tl", fields: { kind: "timeline", src: "omarkie-asset://media/abc", sections: [{ t: 3, label: "Intro" }, { t: -1 }] } });
  assert.deepEqual(timeline?.sections, [{ t: 3, label: "Intro" }]);
  const stamp = timestampFromMagnet({ id: "ts", fields: { kind: "timestamp", timeline: "tl", t: 4, label: "x", anchor } });
  assert.ok(stamp?.anchor);
  assert.equal(timestampFromMagnet({ id: "ts2", fields: { kind: "timestamp", timeline: "tl", t: 4 } })?.anchor, undefined);
});

test("youtube: only https YouTube addresses give a video id; the card plays the privacy-enhanced embed", () => {
  const id = "dQw4w9WgXcQ";
  for (const src of [`https://www.youtube.com/watch?v=${id}&t=30`, `https://youtu.be/${id}`, `https://www.youtube-nocookie.com/embed/${id}?enablejsapi=1`,
    `https://m.youtube.com/shorts/${id}`, `https://youtube.com/live/${id}`]) assert.equal(youtubeId(src), id, src);
  for (const src of [`http://www.youtube.com/watch?v=${id}`, `https://evil.example/embed/${id}`, `https://www.youtube.com/watch?v=short`,
    `https://www.youtube.com.evil.example/watch?v=${id}`, "omarkie-asset://local/x/talk.mp4", "", null]) assert.equal(youtubeId(src), null, String(src));
  assert.equal(new URL(youtubeEmbed(id)).hostname, "www.youtube-nocookie.com");
  assert.equal(timelineFromMagnet({ id: "tl", fields: { kind: "timeline", src: youtubeEmbed(id) } })?.media, "youtube");
  assert.equal(timelineFromMagnet({ id: "tl", fields: { kind: "timeline", src: "omarkie-asset://local/x/talk.webm" } })?.media, "video");
});

// A stand-in yt-dlp: captions, a failure, or no captions and an audio file, picked by STUB_MODE.
const fakeYtdlp = `#!/bin/sh
echo "$*" >> "$STUB_LOG"
out=""; skip=""
while [ $# -gt 0 ]; do case "$1" in -o) out="$2"; shift;; --skip-download) skip=1;; esac; shift; done
dir=$(dirname "$out")
case "$STUB_MODE" in
fail) echo "ERROR: private video" >&2; exit 1;;
captions) printf 'WEBVTT\\n\\n00:00:04.000 --> 00:00:05.000\\nHello there\\n' > "$dir/captions.en.vtt"
  printf 'WEBVTT\\n\\n00:00:01.000 --> 00:00:02.500\\nHola a todos\\n' > "$dir/captions.es.vtt"; exit 0;;
regional) printf 'WEBVTT\\n\\n00:00:04.000 --> 00:00:05.000\\nHello there\\n' > "$dir/captions.en.vtt"
  printf 'WEBVTT\\n\\n00:00:02.000 --> 00:00:03.000\\nBuenas tardes\\n' > "$dir/captions.es-419.vtt"; exit 0;;
audio) [ -n "$skip" ] && exit 0; [ -n "$STUB_WAV" ] && cp "$STUB_WAV" "$dir/audio.wav"; exit 0;;
esac
`;

test("youtube transcript: captions in the note's language first; no yt-dlp, a failure and no audio each say why; scratch is cleaned", shellTools, async () => {
  const root = await area(), bin = path.join(root, "bin"), scratchDir = path.join(root, "scratch"), log = path.join(root, "calls.log");
  await mkdir(bin); await mkdir(scratchDir);
  await writeFile(path.join(bin, "yt-dlp"), fakeYtdlp, { mode: 0o755 });
  const run = (mode, extra = {}) => youtubeTranscript("dQw4w9WgXcQ", { language: "es-ES", scratch: scratchDir,
    environment: { PATH: `${bin}${path.delimiter}${process.env.PATH}`, STUB_MODE: mode, STUB_LOG: log, ...extra },
    transcribe: async () => { throw new Error("speech is not used when captions exist"); } });
  const captions = await run("captions");
  assert.equal(captions.ok, true);
  assert.equal(captions.from, "captions");
  assert.deepEqual(captions.cues.map(cue => [cue.start, cue.text]), [[1, "Hola a todos"]]);
  assert.deepEqual((await run("regional")).cues.map(cue => cue.text), ["Buenas tardes"]);
  const first = (await readFile(log, "utf8")).split("\n")[0];
  assert.match(first, /^--ignore-config --no-playlist --skip-download /u);
  assert.match(first, /--sub-langs es,es\.\*,es-orig,en,en\.\*,en-orig /u);
  assert.match(first, / -- https:\/\/www\.youtube\.com\/watch\?v=dQw4w9WgXcQ$/u);
  assert.deepEqual(await run("fail"), { ok: false, code: "yt-dlp", cues: [], message: "yt-dlp could not read this video." });
  const noAudio = await run("audio");
  assert.equal(noAudio.message, "This video has no captions and its audio could not be fetched.");
  const missing = await youtubeTranscript("dQw4w9WgXcQ", { scratch: scratchDir, environment: { PATH: root }, transcribe: async () => ({ ok: false }) });
  assert.deepEqual(missing, { ok: false, code: "no-yt-dlp", cues: [], message: "Getting a YouTube transcript needs yt-dlp." });
  assert.deepEqual(await readdir(scratchDir), []);
});

test("youtube transcript: a video with no captions falls back to its audio and the speech engine", { skip: shellTools.skip || (!hasFfmpeg && "ffmpeg not installed") }, async () => {
  const root = await area(), bin = path.join(root, "bin"), scratchDir = path.join(root, "scratch"), wav = path.join(root, "talk.wav");
  await mkdir(bin); await mkdir(scratchDir);
  await writeFile(path.join(bin, "yt-dlp"), fakeYtdlp, { mode: 0o755 });
  bursts(wav, 6);
  let calls = 0;
  const heard = await youtubeTranscript("dQw4w9WgXcQ", { language: "en", scratch: scratchDir,
    environment: { PATH: `${bin}${path.delimiter}${process.env.PATH}`, STUB_MODE: "audio", STUB_WAV: wav, STUB_LOG: path.join(root, "calls.log") },
    transcribe: async () => { calls += 1; return { ok: true, text: `part ${calls}` }; } });
  assert.equal(heard.ok, true);
  assert.equal(heard.from, "audio");
  assert.equal(heard.cues.length, 2);
  assert.deepEqual(await readdir(scratchDir), []);
});
