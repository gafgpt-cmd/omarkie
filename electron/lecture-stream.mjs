// OM-164: a lecture recording reaches disk a second at a time, so an hour of camera or screen costs no memory.
import { mkdir, open, rm, stat, unlink } from "node:fs/promises";
import path from "node:path";
import { lectureDefaults, lectureExtensions } from "../shared/voice.mjs";

const streamId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
export const streamLimit = mime => mime?.startsWith("video/") ? lectureDefaults.videoBytes : lectureDefaults.audioBytes;
export const streamFile = (appData, id) => streamId.test(String(id)) ? path.join(appData, "lecture-streams", `${id}.part`) : null;

export async function appendStream(appData, { id, mime, base64 }) {
  const file = streamFile(appData, id);
  if (!file || !lectureExtensions[mime]) throw new Error("That recording cannot be stored.");
  if (typeof base64 !== "string" || !base64) return { bytes: await stat(file).then(info => info.size, () => 0) };
  const bytes = Buffer.from(base64, "base64");
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const handle = await open(file, "a", 0o600);
  try {
    const { size } = await handle.stat();
    if (size + bytes.length > streamLimit(mime)) throw new Error("That lecture recording is too large to store.");
    await handle.write(bytes);
    return { bytes: size + bytes.length };
  } finally { await handle.close(); }
}

export const clearStreams = appData => rm(path.join(appData, "lecture-streams"), { recursive: true, force: true });

export async function dropStream(appData, id) {
  const file = streamFile(appData, id);
  if (file) await unlink(file).catch(() => {});
  return true;
}
