// JSON Canvas boards inside the open vault: list, read, atomic whole-board save with a base revision.
// Every path is vault-relative, never a symlink and never hidden; the host re-checks the board shape.
import { lstat, mkdir, readFile, readdir, realpath } from "node:fs/promises";
import path from "node:path";
import { atomicWrite, digest } from "./store.mjs";
import { canvasLimits, emptyCanvas, parseCanvas, serializeCanvas } from "../shared/json-canvas.mjs";

const boardFile = /\.canvas$/i, noteFile = /\.(md|markdown|mdown)$/i;
const noteLimit = 4 * 1024 * 1024, listLimit = 1000, depthLimit = 8;
const nameOrder = new Intl.Collator("en", { numeric: true });

function failure(message, code = "CANVAS_ERROR") {
  const error = new Error(message);
  error.code = code;
  return error;
}
const within = (base, file) => {
  const relative = path.relative(base, file);
  return !!relative && relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative);
};
const posix = relative => relative.split(path.sep).join("/");

async function vault(folder) {
  if (!folder) throw failure("Open a notes folder first.", "NO_FOLDER");
  return realpath(folder);
}

// Resolves a vault-relative path the way the renderer wrote it. Missing files are allowed only when
// `existing` is false; their folder must already exist inside the vault.
async function resolve(root, relative, pattern, existing = true) {
  if (typeof relative !== "string" || !relative || relative.length > 1024 || relative.includes("\0") || path.isAbsolute(relative) || /^[a-z]:/i.test(relative))
    throw failure("The board path is not valid.");
  const parts = relative.replace(/\\/g, "/").split("/");
  if (parts.some(part => !part || part === "." || part === ".." || part.startsWith("."))) throw failure("The board path is not valid.");
  if (!pattern.test(parts.at(-1))) throw failure(pattern === boardFile ? "Choose a .canvas board." : "Choose a Markdown note.");
  const file = path.join(root, ...parts);
  if (!within(root, file)) throw failure("The file is outside the notes folder.");
  const parent = await realpath(path.dirname(file)).catch(() => null);
  if (!parent || parent !== path.dirname(file)) throw failure("The file is outside the notes folder.");
  const metadata = await lstat(file).catch(error => { if (error.code === "ENOENT") return null; throw error; });
  if (metadata?.isSymbolicLink() || metadata && !metadata.isFile()) throw failure("The file is outside the notes folder.");
  if (!metadata && existing) throw failure("The file no longer exists.", "ENOENT");
  return { file, relative: parts.join("/"), metadata };
}

const decode = bytes => bytes.toString("utf8").replace(/^\uFEFF/, "");

async function read(root, relative) {
  const { file, relative: clean, metadata } = await resolve(root, relative, boardFile);
  if (metadata.size > canvasLimits.bytes) throw failure("The board is larger than 20 MB.", "CANVAS_TOO_LARGE");
  const bytes = await readFile(file);
  return { file: clean, name: path.basename(clean), text: decode(bytes), hash: digest(bytes) };
}

async function currentHash(file) {
  try { return digest(await readFile(file)); }
  catch (error) { if (error.code === "ENOENT") return null; throw error; }
}

async function save(root, request) {
  if (typeof request.text !== "string" || Buffer.byteLength(request.text) > canvasLimits.bytes) throw failure("The board is larger than 20 MB.", "CANVAS_TOO_LARGE");
  parseCanvas(request.text);
  const base = request.base ?? null;
  if (base !== null && (typeof base !== "string" || !/^[a-f0-9]{64}$/.test(base))) throw failure("The board revision is not valid.");
  const { file, relative } = await resolve(root, request.file, boardFile, false);
  const verify = async () => {
    if (await currentHash(file) !== base) throw failure("The board changed on disk. Your edits are kept.", "EXTERNAL_CHANGE");
  };
  await verify();
  const bytes = Buffer.from(request.text, "utf8");
  await atomicWrite(file, bytes, verify);
  return { file: relative, name: path.basename(relative), hash: digest(bytes) };
}

async function create(root, request) {
  const folder = typeof request.folder === "string" && request.folder ? request.folder.replace(/\\/g, "/").replace(/\/+$/, "") : "";
  const stem = String(request.name ?? "").replace(/\.canvas$/i, "").replace(/(?:[^\P{Cc}\x80-\x9f]|[/\\:*?"<>|])+/gu, " ").replace(/^[.\s]+/, "").trim().slice(0, 120) || "Untitled board";
  const text = serializeCanvas(emptyCanvas());
  for (let index = 1; index <= 200; index++) {
    const relative = `${folder ? folder + "/" : ""}${stem}${index > 1 ? ` ${index}` : ""}.canvas`;
    const { file, metadata } = await resolve(root, relative, boardFile, false);
    if (metadata) continue;
    try {
      await atomicWrite(file, Buffer.from(text, "utf8"), async () => { if (await currentHash(file) !== null) throw failure("exists", "EEXIST"); });
    } catch (error) { if (error.code === "EEXIST") continue; throw error; }
    return read(root, relative);
  }
  throw failure("Choose another board name.");
}

async function list(root) {
  const files = [];
  let truncated = false;
  const walk = async (directory, depth) => {
    let entries;
    try { entries = await readdir(directory, { withFileTypes: true }); }
    catch (error) { if (depth === 0) throw error; return; }
    entries.sort((a, b) => nameOrder.compare(a.name, b.name));
    for (const entry of entries) {
      if (truncated) return;
      if (entry.name.startsWith(".") || entry.name === "node_modules" || entry.isSymbolicLink()) continue;
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) { if (depth < depthLimit) await walk(file, depth + 1); continue; }
      if (!entry.isFile() || !boardFile.test(entry.name)) continue;
      if (files.length >= listLimit) { truncated = true; return; }
      const metadata = await lstat(file).catch(() => null);
      if (!metadata?.isFile()) continue;
      files.push({ file: posix(path.relative(root, file)), name: entry.name, modified: metadata.mtimeMs / 1000 });
    }
  };
  await walk(root, 0);
  return { files, truncated };
}

// File cards show a note (or one heading of it). Missing notes are a state, not an error.
async function note(root, relative) {
  let resolved;
  try { resolved = await resolve(root, relative, noteFile); }
  catch (error) { if (error.code === "ENOENT") return { file: relative, missing: true }; throw error; }
  if (resolved.metadata.size > noteLimit) throw failure("The note is too large to preview.");
  const bytes = await readFile(resolved.file);
  return { file: resolved.relative, text: decode(bytes), hash: digest(bytes) };
}

// A note's own board sits beside it as <note>.canvas. A folder that keeps its stores away (a loose note in
// Downloads, a crowded folder) gets it in the app-data store home instead, under boards/, like its Glass.
const boardsFolder = "boards";
// peek: the same board, read only. A missing board reads as empty (missing: true) and nothing is written,
// so showing the Board layer never makes a file; pair makes it on first send or first open.
async function pair(root, request, store, peek = false) {
  if (typeof request.note !== "string" || !noteFile.test(request.note)) throw failure("Choose a Markdown note.");
  const note = request.note.replace(/\\/g, "/");
  await resolve(root, note, noteFile, false);
  const away = !!store?.away && !!store.home;
  const relative = away ? `${boardsFolder}/${note.replace(noteFile, "").replaceAll("/", " - ")}.canvas` : note.replace(noteFile, ".canvas");
  if (peek) {
    const base = away ? await realpath(store.home).catch(() => null) : root;
    const found = base && (!away || await lstat(path.join(base, boardsFolder)).then(() => true, () => false));
    const { metadata } = found ? await resolve(base, relative, boardFile, false) : { metadata: null };
    if (metadata) return { ...await read(base, relative), note, home: away };
    return { file: relative, name: path.basename(relative), text: serializeCanvas(emptyCanvas()), hash: null, note, home: away, missing: true };
  }
  if (away) await mkdir(path.join(store.home, boardsFolder), { recursive: true, mode: 0o700 });
  const base = away ? await realpath(store.home) : root;
  const { file, metadata } = await resolve(base, relative, boardFile, false);
  if (!metadata)
    await atomicWrite(file, Buffer.from(serializeCanvas(emptyCanvas()), "utf8"), async () => { if (await currentHash(file) !== null) throw failure("exists", "EEXIST"); })
      .catch(error => { if (error.code !== "EEXIST") throw error; });
  return { ...await read(base, relative), note, home: away };
}

// store: { home, away, loose } from the host; boards flagged `home`, and new boards for a loose note, live in the store home.
export async function canvasRequest(folder, request, store) {
  if (!request || typeof request !== "object") throw failure("Unknown board action.");
  const root = await vault(folder);
  if (request.action === "pair" || request.action === "peek") return pair(root, request, store, request.action === "peek");
  if (request.home === true || store?.loose && request.action === "create") {
    if (!store?.away || !store.home) throw failure("The board path is not valid.");
    const home = await realpath(store.home);
    if (request.action === "read") return { ...await read(home, request.file), home: true };
    if (request.action === "save") return { ...await save(home, request), home: true };
    if (request.action === "create") {
      await mkdir(path.join(home, boardsFolder), { recursive: true, mode: 0o700 });
      return { ...await create(home, { ...request, folder: boardsFolder }), home: true };
    }
    throw failure("Unknown board action.");
  }
  switch (request.action) {
    case "list": return list(root);
    case "read": return read(root, request.file);
    case "save": return save(root, request);
    case "create": return create(root, request);
    case "note": return note(root, request.file);
    default: throw failure("Unknown board action.");
  }
}
