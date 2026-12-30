import { readdir, readFile, realpath, lstat, mkdir, writeFile, copyFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { atomicWrite, decodeText, encodeText } from "./store.mjs";
import { t } from "./i18n.mjs";
const asset = /\.(png|jpe?g|gif|webp|avif|svg|mp4|webm|ogg|mp3|wav|m4a)$/i, note = /\.(md|markdown|mdown)$/i;
const inside = (root, file) => { const relative = path.relative(root, file); return relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative); };
async function owned(root, relative) {
  const forbidden = process.platform === "win32" ? /[:\0]/ : /\0/;
  if (typeof relative !== "string" || !relative || path.isAbsolute(relative) || relative.split(/[\\/]/).some(part => part.startsWith(".") && part !== ".assets") || forbidden.test(relative)) throw new Error(t("知识库路径无效"));
  const file = path.resolve(root, relative);
  if (!inside(root, file) || await realpath(file) !== file) throw new Error(t("知识库路径无效"));
  return file;
}
export async function vaultSnapshot(store, chaptersOnly = false) {
  if (!store.folder) throw new Error(t("请先打开文件夹"));
  const inventory = await store.scan(), root = inventory.folder, notes = [], assets = [];
  const encodings = new Map([...store.records.values()].filter(record => record.path).map(record => [record.path, record.encoding]));
  let truncated = inventory.truncated || inventory.skipped > 0, total = 0, entries = 0;
  const deadline = Date.now() + 5000;
  for (const entry of inventory.files.filter(entry => entry.isDirectory !== "true" && !entry.target && note.test(entry.name))) {
    if (Date.now() > deadline) { truncated = true; break; }
    // One note that cannot be read (a name this workflow refuses, gone since the scan, no permission) leaves the inventory incomplete, not unusable.
    try {
      const file = await owned(root, entry.relative), info = await lstat(file);
      if (!info.isFile() || info.size > 8 * 1024 * 1024 || total + info.size > 64 * 1024 * 1024) { truncated = true; continue; }
      const bytes = await readFile(file); total += bytes.length;
      notes.push({ token: entry.token, relative: entry.relative.split(path.sep).join("/"), content: decodeText(bytes, store.hasBOM(bytes) ? undefined : encodings.get(file)).content, path: file });
    } catch { truncated = true; }
  }
  // A broad folder (home, Downloads) lists only its pinned notes; its assets are never walked.
  if (chaptersOnly || store.pinned) return { notes, assets, truncated, folder: root, ...store.pinned && { pinned: true } };
  async function walk(directory, depth) {
    let listing;
    try { listing = await readdir(directory, { withFileTypes: true }); }
    catch (error) { if (depth === 0) throw error; truncated = true; return; }
    for (const entry of listing) {
      if (++entries > 50000 || Date.now() > deadline) { truncated = true; return; }
      if (entry.name.startsWith(".") && !(entry.name === ".assets" && entry.isDirectory()) || entry.name === "node_modules" || entry.isSymbolicLink()) continue;
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) { if (depth < 12) await walk(file, depth + 1); else truncated = true; }
      else if (entry.isFile() && asset.test(entry.name)) assets.push({ relative: path.relative(root, file).split(path.sep).join("/") });
    }
  }
  await walk(root, 0);
  return { notes, assets, truncated };
}

// The graph draws every note, so one that cannot be read, or lies past the limits, comes back without text and is counted in `unread`:
// it has no links in the graph instead of missing from it.
export async function wholeVault(store, { bytes: budget = 128 * 1024 * 1024, milliseconds = 30_000 } = {}) {
  if (!store.folder) throw new Error(t("请先打开文件夹"));
  const inventory = await store.scanWhole(), root = inventory.folder;
  const listed = inventory.files.filter(entry => entry.isDirectory !== "true" && !entry.target && note.test(entry.name)), notes = new Array(listed.length);
  const encodings = new Map([...store.records.values()].filter(record => record.path).map(record => [record.path, record.encoding]));
  const deadline = Date.now() + milliseconds;
  let unread = 0, total = 0, next = 0;
  async function text(entry) {
    if (Date.now() > deadline) return null;
    try {
      const info = await lstat(entry.path);
      if (!info.isFile() || await realpath(entry.path) !== entry.path || info.size > 8 * 1024 * 1024 || total + info.size > budget) return null;
      total += info.size;
      const bytes = await readFile(entry.path);
      return decodeText(bytes, store.hasBOM(bytes) ? undefined : encodings.get(entry.path)).content;
    } catch { return null; }
  }
  async function read() {
    while (next < listed.length) {
      const at = next++, entry = listed[at], content = await text(entry);
      if (content === null) unread++;
      notes[at] = { token: entry.token, relative: path.relative(root, entry.path).split(path.sep).join("/"), content: content ?? "", path: entry.path };
    }
  }
  await Promise.all(Array.from({ length: 32 }, read));
  return { notes, truncated: inventory.truncated || inventory.skipped > 0, unread };
}

// Note embeds and Bases read vault text by vault-relative path: Markdown and `.base` only, inside the open folder, 8 MiB each, 16 MiB per call.
export async function readNotes(store, relatives, expectedFolder) {
  const folder = store.folder;
  if (!folder) throw new Error(t("请先打开文件夹"));
  if (expectedFolder !== undefined && expectedFolder !== folder) throw new Error(t("Linked note is not in this folder."));
  if (!Array.isArray(relatives) || relatives.length > 64 || relatives.some(relative => typeof relative !== "string" || !/\.(?:md|markdown|mdown|base)$/i.test(relative))) throw new Error(t("知识库路径无效"));
  const root = await realpath(folder), notes = [];
  const encodings = new Map([...store.records.values()].filter(record => record.path).map(record => [record.path, record.encoding]));
  let total = 0;
  for (const relative of relatives) {
    try {
      const file = await owned(root, relative), info = await lstat(file);
      if (!info.isFile() || info.size > 8 * 1024 * 1024 || total + info.size > 16 * 1024 * 1024) continue;
      const bytes = await readFile(file); total += bytes.length;
      notes.push({ relative, content: decodeText(bytes, store.hasBOM(bytes) ? undefined : encodings.get(file)).content });
    } catch {
      // An unreadable or vanished note is skipped; the rest of the export proceeds.
    }
  }
  return notes;
}

// A Base writes one property into a note that is not open. The renderer sends the text it read and the text it wants,
// so a note changed on disk in between keeps that change. The file keeps its encoding and byte order mark.
export async function writeNote(store, relative, before, after, expectedFolder) {
  const folder = store.folder;
  if (!folder || expectedFolder !== folder) throw new Error(t("Linked note is not in this folder."));
  if (!/\.(?:md|markdown|mdown|base)$/i.test(String(relative)) || typeof before !== "string" || typeof after !== "string" || after.length > 8 * 1024 * 1024) throw new Error(t("知识库路径无效"));
  const file = await owned(await realpath(folder), relative), known = [...store.records.values()].find(record => record.path === file)?.encoding;
  const read = async () => { const bytes = await readFile(file); return decodeText(bytes, store.hasBOM(bytes) ? undefined : known); };
  const unchanged = async () => { const found = await read().catch(() => null); if (found?.content !== before) throw new Error(t("This file changed on disk just now. Nothing was written.")); return found; };
  return store.withWrites(async () => {
    const { encoding, bom } = await unchanged();
    await atomicWrite(file, encodeText(after, encoding, bom), unchanged);
    return true;
  });
}

export async function projectDestination(root, selected, format) {
  if (path.extname(selected).toLowerCase() !== "." + format) throw new Error(t("导出格式无效。"));
  const parent = await realpath(path.dirname(selected));
  if (inside(root, parent)) throw new Error(t("请选择知识库之外的目标位置"));
  const file = path.join(parent, path.basename(selected));
  const existing = await lstat(file).catch(error => { if (error.code !== "ENOENT") throw error; });
  if (existing?.isSymbolicLink()) throw new Error(t("知识库路径无效"));
  return file;
}
export async function exportBundle(store, payload, parent) {
  if (!store.folder || !payload || !Array.isArray(payload.notes) || !Array.isArray(payload.assets) || payload.notes.length > 1000 || payload.assets.length > 50000 || typeof payload.index !== "string" || typeof payload.log !== "string") throw new Error(t("压缩包无效"));
  const source = await realpath(store.folder), target = await realpath(parent);
  if (inside(source, target)) throw new Error(t("请选择知识库之外的目标位置"));
  const names = new Set(["index.md", "log.md"]); let total = 0;
  function destination(relative) {
    if (typeof relative !== "string" || !relative || /^[\\/]|[:\0]/.test(relative) || relative.split(/[\\/]/).some(part => !part || part.startsWith(".") && part !== ".assets") || names.has(relative.toLowerCase())) throw new Error(t("压缩包路径无效"));
    names.add(relative.toLowerCase()); return relative;
  }
  const notes = payload.notes.map(note => {
    const file = store.fileTokens.get(note.token);
    if (!file || !inside(source, file) || typeof note.content !== "string" || Buffer.byteLength(note.content) > 8 * 1024 * 1024 || (total += Buffer.byteLength(note.content)) > 64 * 1024 * 1024) throw new Error(t("压缩包无效"));
    return { ...note, relative: destination(note.relative) };
  });
  const assets = [];
  for (const item of payload.assets) {
    if (!asset.test(item.source)) throw new Error(t("压缩包无效"));
    const file = await owned(source, item.source), info = await lstat(file);
    if (!info.isFile() || info.size > 100 * 1024 * 1024 || (total += info.size) > 512 * 1024 * 1024) throw new Error(t("压缩包超过大小限制"));
    assets.push({ file, relative: destination(item.relative) });
  }
  if (Buffer.byteLength(payload.index) + Buffer.byteLength(payload.log) > 2 * 1024 * 1024) throw new Error(t("压缩包无效"));
  const output = path.join(target, "knowledge-bundle-" + randomUUID());
  await mkdir(output, { mode: 0o700 });
  // A fresh directory and exclusive writes never overwrite an existing bundle or the vault.
  for (const note of [...notes, { relative: "index.md", content: payload.index }, { relative: "log.md", content: payload.log }]) {
    const file = path.join(output, note.relative); await mkdir(path.dirname(file), { recursive: true }); await writeFile(file, note.content, { encoding: "utf8", flag: "wx" });
  }
  for (const item of assets) { const file = path.join(output, item.relative); await mkdir(path.dirname(file), { recursive: true }); await copyFile(item.file, file, 1); }
  return output;
}
