// OM-162: audio or video the person picked, kept out of the note text. Served only by a token the
// pick registered; transcribed through ffmpeg, the lecture segmenter and the STT hook. No network, except a YouTube
// transcript while remote media is on.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, realpath, rm, stat } from "node:fs/promises";
import path from "node:path";
import { captionDefaults, parseCaptions } from "../shared/captions.mjs";
import { encodeVoiceWav, lectureDefaults, readLectureNote, UtteranceSegmenter, voiceDefaults } from "../shared/voice.mjs";
import { youtubeWatch } from "../shared/youtube.mjs";
import { atomicWrite } from "./store.mjs";

export const mediaTypes = {
  audio: ["mp3", "m4a", "wav", "ogg", "oga", "opus", "flac", "aac", "weba"],
  video: ["mp4", "webm", "mkv", "mov", "m4v"],
};
const kinds = new Map(Object.entries(mediaTypes).flatMap(([kind, list]) => list.map(extension => [extension, kind])));
const mimes = { mp3: "audio/mpeg", m4a: "audio/mp4", wav: "audio/wav", ogg: "audio/ogg", oga: "audio/ogg", opus: "audio/ogg", flac: "audio/flac",
  aac: "audio/aac", weba: "audio/webm", mp4: "video/mp4", webm: "video/webm", mkv: "video/x-matroska", mov: "video/quicktime", m4v: "video/mp4" };
const extension = file => path.extname(file).slice(1).toLowerCase();
export const mediaKind = file => kinds.get(extension(file));
export const mediaMime = file => mimes[extension(file)] ?? "application/octet-stream";
export const mediaHost = "media";
const registryLimit = 500, token = /^[0-9a-f]{32}$/u;

async function small(file) {
  const info = await stat(file).catch(() => null);
  return info?.isFile() && info.size <= captionDefaults.bytes ? readFile(file, "utf8") : "";
}

// Cues already on disk: a .vtt/.srt beside the file (base.vtt, base.en.vtt), else the lecture note it came from.
export async function companions(file) {
  const folder = path.dirname(file), base = path.basename(file, path.extname(file));
  const names = await readdir(folder).catch(() => []);
  const caption = names.filter(name => name.startsWith(`${base}.`) && /\.(?:vtt|srt)$/iu.test(name)).sort((a, b) => a.length - b.length || a.localeCompare(b))[0];
  if (caption) {
    const transcript = parseCaptions(await small(path.join(folder, caption)));
    if (transcript.length) return { transcript, sections: [], from: "captions" };
  }
  if (names.includes(`${base}.md`)) {
    const lecture = readLectureNote(await small(path.join(folder, `${base}.md`)));
    if (lecture.cues.length) return { transcript: lecture.cues, sections: lecture.sections, from: "lecture" };
  }
  return { transcript: [], sections: [], from: null };
}

export class AttachedMedia {
  constructor(dataDir) { this.registry = path.join(dataDir, "attached-media.json"); }

  async load() {
    try {
      const value = JSON.parse(await readFile(this.registry, "utf8"));
      return value && typeof value === "object" && !Array.isArray(value) ? value : {};
    } catch { return {}; }
  }

  async attach(picked) {
    const file = await realpath(picked), media = mediaKind(file);
    if (!media || !(await stat(file)).isFile()) throw new Error("Pick an audio or video file.");
    const id = createHash("sha256").update(file).digest("hex").slice(0, 32), registry = await this.load();
    delete registry[id];
    registry[id] = file;
    const keys = Object.keys(registry);
    for (const key of keys.slice(0, Math.max(0, keys.length - registryLimit))) delete registry[key];
    await atomicWrite(this.registry, JSON.stringify(registry));
    return { src: `omarkie-asset://${mediaHost}/${id}`, title: path.basename(file, path.extname(file)), media, ...await companions(file) };
  }

  async file(id) {
    if (!token.test(id)) return null;
    const file = (await this.load())[id];
    return typeof file === "string" && mediaKind(file) && await stat(file).then(info => info.isFile(), () => false) ? file : null;
  }
}

// ffmpeg decodes any container to 16 kHz mono float samples on stdout; the segmenter cuts at pauses and
// each utterance goes through the same hook as dictation. Memory stays at one utterance plus the cues.
export const transcribeLimits = { cues: 2_000, seconds: lectureDefaults.seconds };

export async function transcribeMedia(file, { transcribe, language, signal, environment = process.env, limits = transcribeLimits }) {
  const segmenter = new UtteranceSegmenter(voiceDefaults.rate), cues = [], limit = limits.cues;
  const child = spawn("ffmpeg", ["-nostdin", "-hide_banner", "-loglevel", "error", "-i", file, "-vn", "-ac", "1", "-ar", String(voiceDefaults.rate), "-f", "f32le", "-"],
    { env: environment, stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
  const exited = new Promise(resolve => { child.once("error", error => resolve({ error })); child.once("close", code => resolve({ code })); });
  const stop = () => child.kill("SIGKILL");
  signal?.addEventListener("abort", stop, { once: true });
  let failure = null, rest = Buffer.alloc(0), heard = 0;
  const run = async utterances => {
    for (const utterance of utterances) {
      if (failure || cues.length >= limit) return;
      const wav = encodeVoiceWav(utterance.samples);
      const result = await transcribe({ wavBase64: Buffer.from(wav.buffer, wav.byteOffset, wav.byteLength).toString("base64"), mode: "lecture", language, signal, discardOnFailure: true });
      if (result.ok && result.text) cues.push({ start: utterance.startMs / 1000, end: utterance.endMs / 1000, text: result.text.replace(/\s+/gu, " ").slice(0, 4_000) });
      else if (!result.ok && result.code !== "no-speech") failure = result;
    }
  };
  try {
    for await (const chunk of child.stdout) {
      const bytes = rest.length ? Buffer.concat([rest, chunk]) : chunk, whole = bytes.length - bytes.length % 4;
      rest = Buffer.from(bytes.subarray(whole));
      const samples = new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + whole));
      heard += samples.length;
      await run(segmenter.push(samples));
      if (failure || signal?.aborted || cues.length >= limit || heard > limits.seconds * voiceDefaults.rate) { stop(); break; }
    }
    if (!failure && !signal?.aborted) await run(segmenter.flush());
  } finally { signal?.removeEventListener("abort", stop); }
  const ended = await exited;
  if (signal?.aborted) return { ok: false, code: "cancelled", cues: [] };
  if (ended.error) return { ok: false, code: "no-ffmpeg", cues: [], message: "Transcribing a file needs ffmpeg." };
  if (failure) return { ok: false, code: failure.code, cues, message: failure.message };
  if (ended.code !== 0 && heard === 0) return { ok: false, code: "bad-audio", cues: [], message: "ffmpeg could not read this file." };
  return { ok: true, cues };
}

// OM-165: a YouTube Timeline's transcript. yt-dlp fetches the published captions (made or automatic); a video
// without any falls back to its audio through the same speech hook. Runs only when remote media is on.
const ytdlp = (args, { environment, signal }) => new Promise(resolve => {
  const child = spawn("yt-dlp", args, { env: environment, stdio: ["ignore", "ignore", "pipe"], windowsHide: true, signal });
  let error = "";
  child.stderr.on("data", chunk => { if (error.length < 4_000) error += chunk; });
  child.once("error", failure => resolve({ missing: failure.code === "ENOENT", aborted: failure.name === "AbortError", code: -1, error }));
  child.once("close", code => resolve({ code, error }));
});

export async function youtubeTranscript(id, { transcribe, language, signal, environment = process.env, scratch, limits = transcribeLimits }) {
  const url = youtubeWatch(id), folder = await mkdtemp(path.join(scratch, "omarkie-youtube-"));
  try {
    const wanted = [...new Set([language?.split("-")[0], "en"].filter(Boolean))].flatMap(code => [code, `${code}.*`, `${code}-orig`]).join(",");
    const captions = await ytdlp(["--ignore-config", "--no-playlist", "--skip-download", "--write-subs", "--write-auto-subs", "--sub-langs", wanted,
      "--sub-format", "vtt", "-o", path.join(folder, "captions.%(ext)s"), "--", url], { environment, signal });
    if (signal?.aborted || captions.aborted) return { ok: false, code: "cancelled", cues: [] };
    if (captions.missing) return { ok: false, code: "no-yt-dlp", cues: [], message: "Getting a YouTube transcript needs yt-dlp." };
    const files = (await readdir(folder)).filter(name => name.endsWith(".vtt"));
    const order = name => { const code = name.split(".").at(-2) ?? ""; const at = wanted.split(",").findIndex(item => item === code || item.endsWith(".*") && (code === item.slice(0, -2) || code.startsWith(`${item.slice(0, -2)}-`))); return at < 0 ? 99 : at; };
    for (const name of files.sort((a, b) => order(a) - order(b))) {
      const cues = parseCaptions(await small(path.join(folder, name)), limits.cues);
      if (cues.length) return { ok: true, cues, from: "captions" };
    }
    if (captions.code !== 0) return { ok: false, code: "yt-dlp", cues: [], message: "yt-dlp could not read this video." };
    const audio = await ytdlp(["--ignore-config", "--no-playlist", "-f", "bestaudio/best", "-o", path.join(folder, "audio.%(ext)s"), "--", url], { environment, signal });
    if (signal?.aborted || audio.aborted) return { ok: false, code: "cancelled", cues: [] };
    const file = (await readdir(folder)).find(name => name.startsWith("audio."));
    if (audio.code !== 0 || !file) return { ok: false, code: "yt-dlp", cues: [], message: "This video has no captions and its audio could not be fetched." };
    const heard = await transcribeMedia(path.join(folder, file), { transcribe, language, signal, environment, limits });
    return heard.ok ? { ...heard, from: "audio" } : heard;
  } finally { await rm(folder, { recursive: true, force: true }); }
}
