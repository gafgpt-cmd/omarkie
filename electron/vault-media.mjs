import { realpath, stat } from "node:fs/promises";
import path from "node:path";

const MEDIA_MIME = {
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
};

const within = (base, target) => {
  const relative = path.relative(base, target);
  return relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative);
};

function vaultMediaMime(file) {
  return MEDIA_MIME[path.extname(String(file)).toLowerCase()] ?? null;
}

// Resolve a relative local media link inside the active note's directory or open vault (supports vault symlinks).
export async function resolveDocumentMedia(recordPath, vaultFolder, relativePath) {
  if (typeof relativePath !== "string") return null;
  const cleaned = relativePath.trim();
  const mime = vaultMediaMime(cleaned);
  if (!cleaned || !mime || path.isAbsolute(cleaned) || cleaned.includes(":") || cleaned.includes("\\") || cleaned.includes("\0")) {
    return null;
  }
  const noteDir = recordPath ? path.dirname(recordPath) : null;
  const allowedRoots = [];
  if (noteDir) {
    allowedRoots.push(path.resolve(noteDir));
    const realNoteDir = await realpath(noteDir).catch(() => null);
    if (realNoteDir) allowedRoots.push(realNoteDir);
  }
  if (vaultFolder) {
    allowedRoots.push(path.resolve(vaultFolder));
    const realVault = await realpath(vaultFolder).catch(() => null);
    if (realVault) allowedRoots.push(realVault);
  }
  if (!allowedRoots.length) return null;
  for (const base of [noteDir, vaultFolder].filter(Boolean)) {
    const candidate = path.resolve(base, cleaned);
    if (!allowedRoots.some(root => within(root, candidate))) continue;
    const info = await stat(candidate).catch(() => null);
    if (!info?.isFile()) continue;
    const resolved = await realpath(candidate);
    return { logical: candidate, resolved, size: info.size, mime };
  }
  return null;
}
