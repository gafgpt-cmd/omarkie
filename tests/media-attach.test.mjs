import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { parseCaptions } from "../shared/captions.mjs";
import { lectureNote, readLectureNote } from "../shared/voice.mjs";
import { AttachedMedia, companions, mediaKind, mediaMime, transcribeLimits, transcribeMedia } from "../electron/media-attach.mjs";
import { timelineFromMagnet, timestampFromMagnet } from "../src/glass/timeline-model.ts";

const scratch = [];
after(async () => { for (const root of scratch) await rm(root, { recursive: true, force: true }); });
async function area() {
  const root = await mkdtemp(path.join(os.tmpdir(), "omarkie-media-"));
  scratch.push(root);
  return root;
}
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
  assert.equal(await media.file(picked.src.split("/").at(-1)), file);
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

test("timeline magnets keep sections and a passage anchor", () => {
  const anchor = { version: 2, landmarks: [{ kind: "block", block: "Passage one", headings: [] }] };
  const timeline = timelineFromMagnet({ id: "tl", fields: { kind: "timeline", src: "omarkie-asset://media/abc", sections: [{ t: 3, label: "Intro" }, { t: -1 }] } });
  assert.deepEqual(timeline?.sections, [{ t: 3, label: "Intro" }]);
  const stamp = timestampFromMagnet({ id: "ts", fields: { kind: "timestamp", timeline: "tl", t: 4, label: "x", anchor } });
  assert.ok(stamp?.anchor);
  assert.equal(timestampFromMagnet({ id: "ts2", fields: { kind: "timestamp", timeline: "tl", t: 4 } })?.anchor, undefined);
});
