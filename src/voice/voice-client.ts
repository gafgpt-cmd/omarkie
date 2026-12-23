// G21: browser microphone capture → one canonical 16 kHz mono WAV → the local hook.
// Nothing leaves the machine; the transcript is the only text that comes back.
import { archiveLag, encodeVoiceWav, energyFrames, lectureExtensions, UtteranceSegmenter, voiceDefaults, type Utterance } from "../../shared/voice.mjs";

export interface VoiceInfo {
  configured: boolean;
  valid: boolean;
  key: string;
  language: string;
  maxSeconds: number;
  engine: string | null;
  source: "env" | "file" | "omarchy" | "path" | null;
  notes: { engine: string; reason: string }[];
}

export interface TranscribeResult {
  ok: boolean;
  code: string;
  text: string | null;
  message?: string;
  kept?: string | null;
}

export interface CapturePart { blob: Blob; wav: Uint8Array; durationMs: number }

const unavailable: VoiceInfo = { configured: false, valid: false, key: voiceDefaults.defaultKey, language: "auto", maxSeconds: voiceDefaults.maxSeconds, engine: null, source: null, notes: [] };

let info: Promise<VoiceInfo> | undefined;

export function voiceInfo(): Promise<VoiceInfo> {
  info ??= (async () => {
    try {
      const reply = await window.desktop?.voice?.({ action: "info" });
      if (!reply?.ok || !reply.value) return unavailable;
      return { ...unavailable, ...reply.value };
    } catch { info = undefined; return unavailable; }
  })();
  return info;
}

export function microphoneAvailable() {
  return typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== "undefined";
}

function base64(bytes: Uint8Array) {
  let text = "";
  for (let index = 0; index < bytes.length; index += 32_768) text += String.fromCharCode(...bytes.subarray(index, index + 32_768));
  return btoa(text);
}

export async function blobBase64(blob: Blob) {
  return base64(new Uint8Array(await blob.arrayBuffer()));
}

// Large recordings: the browser encodes off the main thread, so Save never freezes the page.
export function blobBase64Async(blob: Blob) {
  const { promise, resolve, reject } = Promise.withResolvers<string>();
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result).slice(String(reader.result).indexOf(",") + 1));
  reader.onerror = () => reject(reader.error ?? new Error("The recording could not be read."));
  reader.readAsDataURL(blob);
  return promise;
}

export async function transcribeCapture(wav: Uint8Array, options: { mode?: string; language?: string; id?: string; discardOnFailure?: boolean }): Promise<TranscribeResult> {
  const reply = await window.desktop?.voice?.({ action: "transcribe", wav: base64(wav), mode: options.mode ?? "dictation",
    language: options.language ?? "auto", id: options.id, discardOnFailure: options.discardOnFailure });
  if (!reply?.ok) throw new Error(reply?.error ?? "Speech-to-text is unavailable.");
  return reply.value as TranscribeResult;
}

export function cancelTranscribe(id: string) {
  void window.desktop?.voice?.({ action: "cancel", id });
}

// One recorder per utterance or memo. Stop resolves with the audio blob and its WAV.
export class VoiceRecorder {
  private stream: MediaStream | undefined;
  private recorder: MediaRecorder | undefined;
  private stopped: Promise<CapturePart> | undefined;
  private startedAt = 0;
  private startRequest = 0;

  static supported() {
    return microphoneAvailable() && typeof AudioContext !== "undefined";
  }

  get durationMs() {
    return this.startedAt ? Date.now() - this.startedAt : 0;
  }

  async start() {
    if (!VoiceRecorder.supported()) throw new Error("Recording is not available on this machine.");
    const request = ++this.startRequest;
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
    if (this.startRequest !== request) {
      for (const track of stream.getTracks()) track.stop();
      throw new DOMException("Recording cancelled.", "AbortError");
    }
    this.stream = stream;
    try {
      const type = MediaRecorder.isTypeSupported("audio/webm;codecs=opus") ? "audio/webm;codecs=opus"
        : MediaRecorder.isTypeSupported("audio/ogg;codecs=opus") ? "audio/ogg;codecs=opus" : "";
      const recorder = this.recorder = new MediaRecorder(stream, type ? { mimeType: type, audioBitsPerSecond: 32_000 } : undefined);
      const chunks: Blob[] = [];
      const { promise, resolve, reject } = Promise.withResolvers<CapturePart>();
      recorder.addEventListener("dataavailable", event => { if (event.data.size) chunks.push(event.data); });
      recorder.addEventListener("stop", () => {
        if (this.recorder !== recorder) { reject(new DOMException("Recording cancelled.", "AbortError")); return; }
        const blob = new Blob(chunks, { type: (recorder.mimeType || "audio/webm").split(";")[0] });
        void decode(blob).then(resolve, reject);
      });
      recorder.addEventListener("error", event => reject(new Error(String((event as ErrorEvent).message ?? "Recording failed."))));
      this.stopped = promise;
      void promise.catch(() => {}); // A recorder can fail or be discarded before anyone calls stop.
      recorder.start(500);
      this.startedAt = Date.now();
    } catch (failure) {
      this.release();
      throw failure;
    }
  }

  async stop(): Promise<CapturePart> {
    if (!this.recorder || !this.stopped) throw new Error("No recording is running.");
    if (this.recorder.state !== "inactive") this.recorder.stop();
    try { return await this.stopped; }
    finally { this.release(); }
  }

  cancel() {
    this.startRequest++;
    try { if (this.recorder?.state !== "inactive") this.recorder?.stop(); } catch { /* already stopped */ }
    this.release();
  }

  private release() {
    for (const track of this.stream?.getTracks() ?? []) track.stop();
    this.stream = undefined;
    this.recorder = undefined;
    this.stopped = undefined;
    this.startedAt = 0;
  }
}

// offsetMs: where the archive starts on the tap's clock; utterance and mark times subtract it to land on the word.
// stream: the app-data file the archive went to, a second at a time; Save moves it beside the lecture note.
export interface LectureAudio { stream: string; mime: string; offsetMs: number }
export type LectureSource = "audio" | "camera" | "screen";
const lectureArchive = "audio/mp4;codecs=opus", videoArchive = "video/webm;codecs=vp8,opus";
const alignSeconds = 20;
// A camera or screen that has sent nothing for this long has no picture.
const pictureSeconds = 5;

// Lecture: one continuous archive recording plus a 16 kHz PCM tap cut into utterances at pauses. Utterance times
// count from the tap's first sample; the archive starts on that first buffer, and stop() measures by how much.
// OM-164: camera or screen adds a video track to the archive; the tap stays on the microphone. Only the first
// seconds stay in memory, for that measure; the rest goes straight to disk.
export class LectureRecorder {
  private stream: MediaStream | undefined;
  private tracks: MediaStreamTrack[] = [];
  private recorder: MediaRecorder | undefined;
  private context: AudioContext | undefined;
  private source: MediaStreamAudioSourceNode | undefined;
  private processor: ScriptProcessorNode | undefined;
  private segmenter = new UtteranceSegmenter(voiceDefaults.rate);
  private chunks: Blob[] = [];
  private written: Promise<unknown> = Promise.resolve();
  private failed: Error | undefined;
  private readonly id = crypto.randomUUID();
  private samples = 0;
  // The tap's first seconds, matched against the archive's; lead is the fallback offset when they do not agree.
  private head = new Float32Array(voiceDefaults.rate * alignSeconds);
  private lead = 0;
  private stopped: Promise<LectureAudio | null> | undefined;
  private listening = new AbortController();
  // A video recorder with no frames writes nothing, sound included: a second one keeps the sound until a picture shows.
  private spare: { recorder: MediaRecorder; mime: string; chunks: Blob[] } | undefined;
  private pictured = false;
  soundOnly = false;

  constructor(private readonly onUtterance: (utterance: Utterance) => void, private readonly kind: LectureSource = "audio",
    private readonly onNoPicture: () => void = () => {}) {}

  get durationMs() {
    return this.samples * 1000 / voiceDefaults.rate;
  }

  async start() {
    if (!VoiceRecorder.supported()) throw new Error("Recording is not available on this machine.");
    const audio = { channelCount: 1, echoCancellation: true, noiseSuppression: true };
    if (this.kind === "screen") {
      if (!navigator.mediaDevices.getDisplayMedia) throw new Error("Screen recording is not available on this machine.");
      // The system picker comes first; a cancelled pick records nothing.
      const screen = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 15 }, audio: false });
      this.tracks.push(...screen.getTracks());
      const mic = await navigator.mediaDevices.getUserMedia({ audio });
      this.tracks.push(...mic.getTracks());
      this.stream = new MediaStream([...screen.getVideoTracks(), ...mic.getAudioTracks()]);
    } else {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio, video: this.kind === "camera" ? { width: 1280, height: 720 } : false });
      this.tracks.push(...this.stream.getTracks());
    }
    const context = this.context = new AudioContext({ sampleRate: voiceDefaults.rate });
    this.source = context.createMediaStreamSource(new MediaStream(this.stream.getAudioTracks()));
    this.processor = context.createScriptProcessor(1024, 1, 1);
    const wanted = this.kind === "audio" ? lectureArchive : videoArchive;
    const archive = MediaRecorder.isTypeSupported(wanted) ? wanted : undefined;
    this.processor.onaudioprocess = event => {
      const chunk = event.inputBuffer.getChannelData(0);
      if (archive && !this.recorder) { this.record(archive); this.lead = this.samples + chunk.length; }
      if (this.samples < this.head.length) this.head.set(chunk.subarray(0, this.head.length - this.samples), this.samples);
      this.samples += chunk.length;
      if (this.samples - this.lead >= voiceDefaults.rate * pictureSeconds) this.settlePicture();
      for (const utterance of this.segmenter.push(chunk)) this.onUtterance(utterance);
    };
    this.source.connect(this.processor);
    this.processor.connect(context.destination);
    await context.resume();
  }

  private record(type: string) {
    const video = type.startsWith("video/");
    const recorder = new MediaRecorder(this.stream!, { mimeType: type, audioBitsPerSecond: 32_000, ...video ? { videoBitsPerSecond: 1_000_000 } : {} });
    this.follow(recorder, type.split(";")[0]);
    recorder.start(1_000);
    if (!video || !MediaRecorder.isTypeSupported(lectureArchive)) return;
    const sound = new MediaRecorder(new MediaStream(this.stream!.getAudioTracks()), { mimeType: lectureArchive, audioBitsPerSecond: 32_000 });
    const spare = this.spare = { recorder: sound, mime: lectureArchive.split(";")[0], chunks: [] as Blob[] };
    sound.ondataavailable = event => { spare.chunks.push(event.data); };
    sound.start(1_000);
  }

  // Makes this recorder the archive: what it writes goes to disk, and its stop settles the result.
  private follow(recorder: MediaRecorder, mime: string) {
    this.recorder = recorder;
    this.listening = new AbortController();
    const { signal } = this.listening;
    let sent = 0;
    const take = (data: Blob) => {
      if (!data.size || this.failed) return;
      if (mime.startsWith("video/")) { this.pictured = true; this.dropSpare(); }
      if (this.chunks.length <= alignSeconds) this.chunks.push(data);
      // Chunks reach disk in order, one at a time.
      this.written = this.written.then(async () => {
        if (this.failed) return;
        const reply = await window.desktop?.voice?.({ action: "stream", id: this.id, mime, base64: await blobBase64Async(data) });
        if (!reply?.ok) throw new Error(reply?.error ?? "The recording could not be saved.");
        sent += 1;
      }).catch((failure: Error) => { this.failed = failure; });
    };
    recorder.addEventListener("dataavailable", event => take(event.data), { signal });
    const { promise, resolve } = Promise.withResolvers<LectureAudio | null>();
    this.stopped = promise;
    recorder.addEventListener("stop", () => {
      void this.written.then(async () => {
        if (this.failed || !sent || !lectureExtensions[mime]) { this.drop(); resolve(null); return; }
        resolve({ stream: this.id, mime, offsetMs: await this.offsetMs(mime) });
      });
    }, { once: true, signal });
    return take;
  }

  // No picture by now: the sound recorder takes over, from its first second.
  private settlePicture() {
    if (this.kind === "audio" || this.pictured || this.soundOnly || !this.recorder) return;
    this.soundOnly = true;
    const spare = this.spare;
    this.spare = undefined;
    if (spare) {
      this.listening.abort();
      if (this.recorder.state !== "inactive") this.recorder.stop();
      const take = this.follow(spare.recorder, spare.mime);
      spare.recorder.ondataavailable = null;
      for (const data of spare.chunks) take(data);
    }
    this.onNoPicture();
  }

  private dropSpare() {
    const spare = this.spare;
    this.spare = undefined;
    if (!spare) return;
    spare.recorder.ondataavailable = null;
    if (spare.recorder.state !== "inactive") spare.recorder.stop();
  }

  // The recorder starts a variable delay after the tap; matching the first seconds of both measures it.
  private async offsetMs(mime: string) {
    const fallback = this.lead * 1000 / voiceDefaults.rate;
    try {
      const head = new Blob(this.chunks, { type: mime });
      const decoded = await new OfflineAudioContext(1, 1, voiceDefaults.rate).decodeAudioData(await head.arrayBuffer());
      const tap = energyFrames(this.head.subarray(0, Math.min(this.samples, this.head.length)), voiceDefaults.rate);
      const lag = archiveLag(tap, energyFrames(decoded.getChannelData(0), voiceDefaults.rate));
      return lag === null ? fallback : lag * 10;
    } catch { return fallback; }
  }

  // Flushes the last utterance, then resolves with the archive (null when this browser cannot record one).
  async stop(): Promise<LectureAudio | null> {
    if (this.processor) this.processor.onaudioprocess = null;
    for (const utterance of this.segmenter.flush()) this.onUtterance(utterance);
    if (this.samples - this.lead >= voiceDefaults.rate * 2) this.settlePicture();
    if (this.recorder?.state !== "inactive") this.recorder?.stop();
    try {
      const audio = this.stopped ? await this.stopped : null;
      if (this.failed) throw this.failed;
      return audio;
    } finally { this.release(); }
  }

  cancel() {
    if (this.processor) this.processor.onaudioprocess = null;
    this.failed ??= new Error("Cancelled.");
    try { if (this.recorder?.state !== "inactive") this.recorder?.stop(); } catch { /* already stopped */ }
    this.drop();
    this.release();
  }

  drop() { void this.written.then(() => window.desktop?.voice?.({ action: "stream-drop", id: this.id })).catch(() => {}); }

  private release() {
    this.dropSpare();
    for (const track of this.tracks) track.stop();
    this.source?.disconnect();
    this.processor?.disconnect();
    void this.context?.close().catch(() => {});
    this.stream = undefined; this.recorder = undefined; this.context = undefined; this.source = undefined; this.processor = undefined;
    this.stopped = undefined; this.chunks = []; this.tracks = [];
  }
}

// Any browser recording (Opus in WebM/OGG) is decoded and resampled once, to the hook's one shape.
async function decode(blob: Blob): Promise<CapturePart> {
  if (!blob.size) throw new Error("The recording was empty.");
  const context = new AudioContext();
  let decoded: AudioBuffer;
  try {
    decoded = await context.decodeAudioData(await blob.arrayBuffer());
    if (!decoded.length) throw new Error("The recording was empty.");
  } finally { await context.close().catch(() => {}); }
  const frames = Math.max(1, Math.ceil(decoded.duration * voiceDefaults.rate));
  const offline = new OfflineAudioContext(1, frames, voiceDefaults.rate);
  const source = offline.createBufferSource();
  source.buffer = decoded;
  source.connect(offline.destination);
  source.start();
  const rendered = await offline.startRendering();
  return { blob, wav: encodeVoiceWav(rendered.getChannelData(0), voiceDefaults.rate), durationMs: Math.round(decoded.duration * 1000) };
}
