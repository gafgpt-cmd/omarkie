// JSON Canvas boards inside the open vault: list, read, atomic whole-board save with a base revision.
// Every path is vault-relative, never a symlink and never hidden; the host re-checks the board shape.
import { constants } from "node:fs";
import { copyFile, lstat, mkdir, readFile, readdir, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { atomicWrite, digest } from "./store.mjs";
import { moveExclusive } from "./move-exclusive.mjs";
import { findInVault, vaultRoot } from "./vault.mjs";
import { linkKey } from "../shared/board-links.mjs";
import { closedKey, noteKey } from "../shared/board-notes.mjs";
import { takenOffKey } from "../shared/board-off.mjs";
import { clipKey } from "../shared/papercut.mjs";
import { canvasLimits, emptyCanvas, parseCanvas, serializeCanvas } from "../shared/json-canvas.mjs";

const boardFile = /\.canvas$/i, noteFile = /\.(md|markdown|mdown)$/i, pictureFile = /\.(png|jpe?g|gif|webp|svg)$/i;
const pictureTypes = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml" };
// Note text may also embed AVIF, as the editor does. A card can hold what the app opens: notes and PDFs.
const embedTypes = { ...pictureTypes, avif: "image/avif" };
const cardFile = /\.(md|markdown|mdown|pdf)$/i, dropLimit = 50;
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
  const relative = away ? `${homeBoard(note)}.canvas` : note.replace(noteFile, ".canvas");
  if (peek || request.peek === true) {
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

// Pictures drawn or dropped on a board live beside it in "<board> files/", as Obsidian keeps attachments;
// the board holds a plain file card pointing there, so Obsidian shows the picture too.
async function assetFolder(base, board) {
  const { relative } = await resolve(base, board, boardFile, false);
  const folder = relative.replace(boardFile, " files");
  await mkdir(path.join(base, ...folder.split("/")), { recursive: true });
  return folder;
}
async function freeName(base, folder, stem, extension) {
  for (let index = 1; index <= 1000; index++) {
    const relative = `${folder}/${stem}${index > 1 ? `-${index}` : ""}.${extension}`;
    const resolved = await resolve(base, relative, pictureFile, false);
    if (!resolved.metadata) return resolved;
  }
  throw failure("Choose another board name.");
}
const pictureStem = value => /^[a-z0-9-]{1,40}$/.test(String(value)) ? String(value) : "picture";

async function asset(base, request) {
  const extension = String(request.extension ?? "").toLowerCase();
  if (!pictureTypes[extension] || typeof request.text !== "string" && typeof request.base64 !== "string") throw failure("The picture is not valid.");
  const bytes = typeof request.text === "string" ? Buffer.from(request.text, "utf8") : Buffer.from(request.base64, "base64");
  if (!bytes.length || bytes.length > canvasLimits.bytes) throw failure("The picture is larger than 20 MB.");
  const folder = await assetFolder(base, request.board);
  // A sketch saved again replaces its own picture, never anything outside the board's folder.
  if (typeof request.replace === "string") {
    const { file, relative } = await resolve(base, request.replace, pictureFile, false);
    if (path.posix.dirname(relative) !== folder || !relative.endsWith(`.${extension}`)) throw failure("The picture is not valid.");
    await atomicWrite(file, bytes);
    return { file: relative };
  }
  const { file, relative } = await freeName(base, folder, pictureStem(request.name), extension);
  await atomicWrite(file, bytes, async () => { if (await currentHash(file) !== null) throw failure("exists", "EEXIST"); });
  return { file: relative };
}

// A picture already in the notes folder is used where it is; one from outside is copied next to the board.
async function photo(base, request) {
  const source = await realpath(String(request.source ?? "")).catch(() => null);
  const extension = source && path.extname(source).slice(1).toLowerCase();
  if (!source || !pictureTypes[extension]) throw failure("Choose a PNG, JPEG, GIF, WebP or SVG picture.");
  const metadata = await stat(source);
  if (!metadata.isFile() || metadata.size > canvasLimits.bytes) throw failure("The picture is larger than 20 MB.");
  if (within(base, source)) {
    const relative = posix(path.relative(base, source));
    if (!relative.split("/").some(part => part.startsWith("."))) return { file: relative };
  }
  const { file, relative } = await freeName(base, await assetFolder(base, request.board), pictureStem(path.basename(source, path.extname(source)).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40)), extension);
  await copyFile(source, file);
  return { file: relative };
}

const unsupported = "A board takes notes, PDFs and pictures (PNG, JPEG, GIF, WebP, SVG).";
const extensionOf = file => path.extname(String(file)).slice(1).toLowerCase();
// A note or PDF a card can point at: it has to sit inside the notes folder.
async function cardDocument(root, source) {
  const real = await realpath(source).catch(() => null);
  if (!real || !within(root, real)) throw failure("Choose a file inside the notes folder.");
  return (await resolve(root, posix(path.relative(root, real)), cardFile)).relative;
}

// The file a card is pointed at again: a note or PDF of the notes folder, or a picture under the rules for adding one.
async function relink(base, root, request) {
  const source = String(request.source ?? "");
  if (cardFile.test(source)) return { file: await cardDocument(root, source) };
  if (pictureTypes[extensionOf(source)]) return photo(base, request);
  throw failure(unsupported);
}

// Files dropped on a board. `sources` are the paths of dropped OS files, read by the preload from the File objects;
// `request.paths` come from the page (a drag from the file tree) and must stay inside the notes folder.
// Every file is checked before anything is copied, so a refused drop changes nothing.
export async function dropFiles(folder, request, sources, store) {
  const root = await vault(folder);
  if (request.home === true && (!store?.away || !store.home)) throw failure("The board path is not valid.");
  const base = request.home === true ? await realpath(store.home) : root;
  const inside = Array.isArray(request.paths) ? request.paths : [];
  const dropped = [...(Array.isArray(sources) ? sources : []), ...inside];
  if (!dropped.length || dropped.length > dropLimit) throw failure("Drop between 1 and 50 files at a time.");
  await resolve(base, request.board, boardFile);
  const checked = [];
  for (const [index, source] of dropped.entries()) {
    const real = typeof source === "string" && source && path.isAbsolute(source) ? await realpath(source).catch(() => null) : null;
    if (!real || index >= dropped.length - inside.length && !within(root, real)) throw failure("Choose a file inside the notes folder.");
    const metadata = await stat(real);
    const picture = !!pictureTypes[extensionOf(real)];
    if (!metadata.isFile() || !picture && !cardFile.test(real)) throw failure(unsupported);
    if (picture && metadata.size > canvasLimits.bytes) throw failure("The picture is larger than 20 MB.");
    checked.push(picture ? { source: real, picture } : { file: await cardDocument(root, real), picture });
  }
  const files = [];
  for (const item of checked)
    files.push(item.picture ? { ...await photo(base, { source: item.source, board: request.board }), picture: true } : item);
  return { files };
}

// A picture named in note text, found as the editor finds it (beside the note, then by name in the vault),
// and never outside the notes folder.
async function embed(root, request) {
  const written = String(request.reference ?? "");
  let reference = written;
  if (/^file:/i.test(written)) { try { reference = fileURLToPath(written); } catch { return {}; } }
  const type = embedTypes[extensionOf(reference)];
  if (!type || reference.includes("\0")) return {};
  const note = typeof request.note === "string" && request.note ? path.dirname(path.resolve(root, request.note)) : root;
  const directory = await realpath(note).catch(() => null);
  const from = directory && (directory === root || within(root, directory)) ? directory : root;
  let requested = path.resolve(from, reference);
  if (!path.isAbsolute(reference) && !await exists(requested)) requested = await findInVault(await vaultRoot(from, root), reference) || requested;
  if (!within(root, requested) || await realpath(requested).catch(() => null) !== requested) return {};
  const metadata = await stat(requested);
  if (!metadata.isFile() || metadata.size > canvasLimits.bytes) return {};
  return { url: `data:${type};base64,${(await readFile(requested)).toString("base64")}` };
}

// Picture cards preview through a data URL: the board never loads files by path.
async function picture(base, relative) {
  let resolved;
  try { resolved = await resolve(base, relative, pictureFile); }
  catch (error) { if (error.code === "ENOENT") return { file: relative, missing: true }; throw error; }
  if (resolved.metadata.size > canvasLimits.bytes) throw failure("The picture is larger than 20 MB.");
  const bytes = await readFile(resolved.file), type = pictureTypes[path.extname(resolved.file).slice(1).toLowerCase()];
  return { file: resolved.relative, url: `data:${type};base64,${bytes.toString("base64")}` };
}

const homeBoard = note => `${boardsFolder}/${note.replace(noteFile, "").replaceAll("/", " - ")}`;
const exists = file => lstat(file).then(metadata => metadata, error => { if (error.code === "ENOENT") return null; throw error; });
// The new path for a path that was renamed, or sat inside a renamed folder.
function moved(value, moves) {
  for (const [from, to] of moves) if (value === from || value.startsWith(`${from}/`)) return to + value.slice(from.length);
  return value;
}
// A renamed note keeps its board and its board's pictures. A name already taken is left as it is, never replaced.
async function followBoard(base, from, to) {
  const moves = [];
  for (const suffix of [".canvas", " files"]) {
    if (from === to) break;
    const source = path.join(base, ...`${from}${suffix}`.split("/")), target = path.join(base, ...`${to}${suffix}`.split("/"));
    const metadata = await exists(source);
    // The pictures stay beside their board when the board cannot go. Without a board, a folder of that name is the writer's own.
    if (!metadata || metadata.isSymbolicLink() || await exists(target)) break;
    await moveExclusive(source, target);
    moves.push([`${from}${suffix}`, `${to}${suffix}`]);
  }
  return moves;
}
async function notesUnder(root, relative, depth = 0) {
  const entries = await readdir(path.join(root, ...relative.split("/")), { withFileTypes: true }).catch(() => []);
  const notes = [];
  for (const entry of entries) {
    if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
    if (entry.isDirectory() && depth < depthLimit) notes.push(...await notesUnder(root, `${relative}/${entry.name}`, depth + 1));
    else if (entry.isFile() && noteFile.test(entry.name)) notes.push(`${relative}/${entry.name}`);
  }
  return notes;
}
// Points every card of one board at the renamed files. `target` gives the new path for a card's path.
async function repoint(file, target) {
  if ((await stat(file)).size > canvasLimits.bytes) return;
  const bytes = await readFile(file), board = JSON.parse(decode(bytes));
  let changed = false;
  const follow = (holder, key) => {
    if (typeof holder?.[key] !== "string") return;
    const next = target(holder[key]);
    if (next !== holder[key]) { holder[key] = next; changed = true; }
  };
  // A card taken off the board follows too, so Bring back returns it pointing at the note as it is named now.
  const off = Array.isArray(board?.[takenOffKey]) ? board[takenOffKey].map(entry => entry?.node) : [];
  const cards = [...(Array.isArray(board?.nodes) ? board.nodes : []), ...off];
  // The parts a closed note keeps follow as well, and so does the name the note shows when it opens.
  const title = file => file.split("/").pop().replace(noteFile, "");
  for (const node of cards) {
    const kept = node?.[closedKey], key = node?.type === "group" ? noteKey : "file", was = node?.[key];
    if (Array.isArray(kept?.nodes)) cards.push(...kept.nodes);
    if (node?.type === "file" || node?.type === "group") follow(node, key);
    const named = node?.type === "group" ? node : kept;
    if (named && typeof was === "string" && was !== node[key] && named.label === title(was)) named.label = title(node[key]);
    follow(node?.[linkKey], "file");
    follow(node?.[clipKey], "file");
  }
  if (changed) await atomicWrite(file, Buffer.from(serializeCanvas(board), "utf8"), async () => {
    if (await currentHash(file) !== digest(bytes)) throw failure("The board changed on disk. Your edits are kept.", "EXTERNAL_CHANGE");
  });
}

// Resolve symlinks on the deepest existing ancestor so a moved-away parent folder does not throw ENOENT.
async function resolveDirectory(directory) {
  const resolved = path.resolve(directory);
  const tail = [];
  let cursor = resolved;
  for (;;) {
    const real = await realpath(cursor).catch(error => {
      if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
      throw error;
    });
    if (real !== null) return tail.length ? path.join(real, ...tail.reverse()) : real;
    const parent = path.dirname(cursor);
    if (parent === cursor) return resolved;
    tail.push(path.basename(cursor));
    cursor = parent;
  }
}

// After a note or folder is renamed or moved inside the notes folder (absolute `from` and `to`): the note's board
// goes with it and cards keep pointing to it. One board that cannot be updated does not stop the others.
export async function followRename(folder, from, to, store) {
  const root = await vault(folder);
  const [before, after] = await Promise.all([from, to].map(async file => posix(path.relative(root, path.join(await resolveDirectory(path.dirname(file)), path.basename(file))))));
  if ([before, after].some(value => !value || value === ".." || value.startsWith("../") || path.isAbsolute(value))) return;
  const home = store?.away && store.home ? await realpath(store.home).catch(() => null) : null;
  const isFolder = !!(await exists(path.join(root, ...after.split("/"))))?.isDirectory();
  const moves = [[before, after]], homeMoves = [];
  const notes = isFolder ? (home ? (await notesUnder(root, after)).map(note => [before + note.slice(after.length), note]) : [])
    : noteFile.test(before) && noteFile.test(after) ? [[before, after]] : [];
  for (const [old, next] of notes) {
    if (home) homeMoves.push(...await followBoard(home, homeBoard(old), homeBoard(next)));
    else moves.push(...await followBoard(root, old.replace(noteFile, ""), next.replace(noteFile, "")));
  }
  const update = async (base, target) => {
    for (const { file } of (await list(base)).files)
      await repoint(path.join(base, ...file.split("/")), target).catch(error => console.error(`Omarkie could not update the board ${file}: ${error.message}`));
  };
  await update(root, value => moved(value, moves));
  // A board kept in app data names notes from the notes folder and its own pictures from beside itself.
  if (home) await update(home, value => moved(value, noteFile.test(value) ? moves : homeMoves));
}

async function copyBoardPictures(sourceDir, targetDir) {
  const metadata = await exists(sourceDir);
  if (!metadata?.isDirectory() || metadata.isSymbolicLink()) return 0;
  let copied = 0;
  async function walk(from, to) {
    let entries;
    try { entries = await readdir(from, { withFileTypes: true }); } catch { return; }
    await mkdir(to, { recursive: true, mode: 0o700 });
    for (const entry of entries) {
      const fromFile = path.join(from, entry.name);
      const toFile = path.join(to, entry.name);
      if (entry.isDirectory()) { await walk(fromFile, toFile); continue; }
      if (!entry.isFile()) continue;
      if (await exists(toFile)) continue;
      try { await copyFile(fromFile, toFile, constants.COPYFILE_EXCL); copied += 1; } catch { /* keep existing */ }
    }
  }
  await walk(sourceDir, targetDir);
  return copied;
}

// Locate a note's paired .canvas board at a source vault (inside or outside store), read-only.
export async function pairedBoardSourcePath({ sourceRoot, sourceStoreDir, sourceMode, sourceDoc }) {
  if (!sourceDoc || !noteFile.test(sourceDoc)) return null;
  const cleanDoc = String(sourceDoc).replace(/\\/g, "/");
  const outside = sourceMode === "outside" || !sourceRoot;
  const baseRaw = outside ? sourceStoreDir : sourceRoot;
  if (!baseRaw) return null;
  const base = await realpath(baseRaw).catch(() => null);
  if (!base) return null;
  const stem = outside ? homeBoard(cleanDoc) : cleanDoc.replace(noteFile, "");
  const canvasFile = path.join(base, ...`${stem}.canvas`.split("/"));
  if (!within(base, canvasFile)) return null;
  const metadata = await exists(canvasFile);
  if (!metadata?.isFile() || metadata.isSymbolicLink()) return null;
  const realCanvas = await realpath(canvasFile).catch(() => null);
  if (!realCanvas || !within(base, realCanvas)) return null;
  return {
    base,
    stem,
    canvasFile: realCanvas,
    filesDir: path.join(base, ...`${stem} files`.split("/")),
    outside,
  };
}

// Non-destructively copy a note's paired .canvas board (and its pictures) to a destination vault,
// repointing internal note and picture references. Never modifies the source and never overwrites an existing board.
export async function copyPairedBoardForNote({ sourceRoot, sourceStoreDir, sourceMode, sourceDoc, destRoot, destStoreDir, destMode, destDoc }) {
  if (!destDoc || !noteFile.test(destDoc)) return { copied: false, assets: 0 };
  const source = await pairedBoardSourcePath({ sourceRoot, sourceStoreDir, sourceMode, sourceDoc });
  if (!source) return { copied: false, assets: 0 };
  const destOutside = destMode === "outside";
  const destBaseRaw = destOutside ? destStoreDir : destRoot;
  if (!destBaseRaw) return { copied: false, assets: 0 };
  const destBase = await realpath(destBaseRaw).catch(() => null);
  if (!destBase) return { copied: false, assets: 0 };
  const cleanDest = String(destDoc).replace(/\\/g, "/");
  const destStem = destOutside ? homeBoard(cleanDest) : cleanDest.replace(noteFile, "");
  const destCanvas = path.join(destBase, ...`${destStem}.canvas`.split("/"));
  if (!within(destBase, destCanvas)) return { copied: false, assets: 0 };
  if (await exists(destCanvas)) return { copied: false, assets: 0, skipped: "exists" };
  const info = await stat(source.canvasFile).catch(() => null);
  if (!info || info.size > canvasLimits.bytes) return { copied: false, assets: 0 };

  const bytes = await readFile(source.canvasFile);
  let board;
  try { board = JSON.parse(decode(bytes)); } catch { return { copied: false, assets: 0 }; }

  const cleanSrc = String(sourceDoc).replace(/\\/g, "/");
  const fileMoves = [[cleanSrc, cleanDest]];
  const picMoves = [[`${source.stem} files`, `${destStem} files`]];
  const target = value => {
    const nextFile = moved(value, fileMoves);
    if (nextFile !== value) return nextFile;
    return moved(value, picMoves);
  };
  const title = file => file.split("/").pop().replace(noteFile, "");
  const off = Array.isArray(board?.[takenOffKey]) ? board[takenOffKey].map(entry => entry?.node) : [];
  const cards = [...(Array.isArray(board?.nodes) ? board.nodes : []), ...off];
  for (const node of cards) {
    const kept = node?.[closedKey], key = node?.type === "group" ? noteKey : "file", was = node?.[key];
    if (Array.isArray(kept?.nodes)) cards.push(...kept.nodes);
    if (node?.type === "file" || node?.type === "group") {
      if (typeof node?.[key] === "string") node[key] = target(node[key]);
    }
    const named = node?.type === "group" ? node : kept;
    if (named && typeof was === "string" && was !== node[key] && named.label === title(was)) named.label = title(node[key]);
    if (typeof node?.[linkKey]?.file === "string") node[linkKey].file = target(node[linkKey].file);
    if (typeof node?.[clipKey]?.file === "string") node[clipKey].file = target(node[clipKey].file);
  }

  await mkdir(path.dirname(destCanvas), { recursive: true, mode: 0o700 });
  await atomicWrite(destCanvas, Buffer.from(serializeCanvas(board), "utf8"), async () => {
    if (await exists(destCanvas)) throw failure("The board already exists.", "EEXIST");
  });
  const assets = await copyBoardPictures(source.filesDir, path.join(destBase, ...`${destStem} files`.split("/")));
  return { copied: true, assets };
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
    if (request.action === "asset") return asset(home, request);
    if (request.action === "photo") return photo(home, request);
    if (request.action === "relink") return relink(home, root, request);
    if (request.action === "picture") return picture(home, request.file);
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
    case "asset": return asset(root, request);
    case "photo": return photo(root, request);
    case "picture": return picture(root, request.file);
    case "relink": return relink(root, root, request);
    case "embed": return embed(root, request);
    case "open": return { path: (await resolve(root, request.file, /\.pdf$/i)).file };
    default: throw failure("Unknown board action.");
  }
}
