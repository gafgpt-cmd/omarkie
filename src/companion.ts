// Phone companion: a vault copy kept in this browser's IndexedDB. Read, search and edit offline.
// Data moves only when the person picks a folder or zip to import, or downloads an export.
// Nothing here opens a network connection.
import { conflictName } from "../shared/sync-conflicts.mjs";
import { t } from "./i18n";

// A note, board (.canvas) or Base (.base). `exported` is the text the desktop already has, null for a file made
// here; `sent` and `modified` are times in milliseconds.
export interface CompanionFile { path: string; text: string; exported: string | null; sent?: number; modified?: number }
// `added`: made on this device. `sent`: when an export last carried it.
export interface CompanionImage { path: string; blob: Blob; added?: boolean; sent?: number }
export interface CompanionStatus { name: string; importedAt: number; exportedAt: number | null; notes: number; boards: number; bases: number; images: number; changed: number; again: number }
export interface ImportCount { notes: number; boards: number; bases: number; images: number; skipped: number }
interface Meta { name: string; importedAt: number; exportedAt: number | null }
interface Entry { path: string; bytes: Uint8Array; modified?: number }

export const noteFile = /\.(?:md|markdown|mdown)$/i, boardFile = /\.canvas$/i;
const baseFile = /\.base$/i;
const textFile = (path: string) => noteFile.test(path) || boardFile.test(path) || baseFile.test(path);
export const imageTypes: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif", svg: "image/svg+xml" };
export const extensionOf = (path: string) => /\.([^./]+)$/.exec(path)?.[1].toLowerCase() ?? "";
const sizeLimit = 20 * 1024 * 1024;
let opened: Promise<IDBDatabase> | null = null;

function database() {
  opened ??= new Promise((resolve, reject) => {
    const request = indexedDB.open("omarkie-companion", 1);
    request.onupgradeneeded = () => {
      for (const store of ["notes", "images"]) request.result.createObjectStore(store, { keyPath: "path" });
      request.result.createObjectStore("meta");
    };
    request.onsuccess = () => {
      // A browser can drop the connection of a suspended page: the next read or save opens it again.
      request.result.onclose = () => { opened = null; };
      resolve(request.result);
    };
    request.onerror = () => { opened = null; reject(request.error); };
  });
  return opened;
}
function result<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
}
// Reads and writes of one `work` share a transaction, so a save that lands meanwhile is never put back.
// `work` may await only requests of that transaction: anything else ends it early.
async function write<T>(stores: string[], work: (transaction: IDBTransaction) => T | Promise<T>): Promise<T> {
  const transaction = (await database()).transaction(stores, "readwrite");
  const done = new Promise<void>((resolve, reject) => { transaction.oncomplete = () => resolve(); transaction.onerror = transaction.onabort = () => reject(transaction.error); });
  done.catch(() => {});
  let value: T;
  try { value = await work(transaction); }
  catch (error) { try { transaction.abort(); } catch { /* it already ended */ } throw error; }
  await done;
  return value;
}
const files = (transaction: IDBTransaction) => transaction.objectStore("notes");
const pictures = (transaction: IDBTransaction) => transaction.objectStore("images");
async function read<T>(store: string, key?: string): Promise<T> {
  const objects = (await database()).transaction(store).objectStore(store);
  return result((key === undefined ? objects.getAll() : objects.get(key)) as IDBRequest<T>);
}

// Vault-relative path when the file belongs in a companion; null for hidden folders (.stversions,
// .omarkie, .trash), other file types and anything too large.
function wanted(path: string, size: number) {
  const parts = path.replace(/\\/g, "/").split("/").filter(Boolean);
  if (!parts.length || size > sizeLimit || parts.some(part => part.startsWith(".") || part === "node_modules")) return null;
  const relative = parts.join("/");
  return textFile(relative) || imageTypes[extensionOf(relative)] ? relative : null;
}
function decode(bytes: Uint8Array) {
  const label = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : "utf-8";
  return new TextDecoder(label).decode(bytes);
}

const waiting = (row: CompanionFile) => row.text !== row.exported;
const waitingPicture = (row: CompanionImage) => !!row.added && !row.sent;
export async function status(): Promise<CompanionStatus | null> {
  const meta = await read<Meta | undefined>("meta", "vault");
  if (!meta) return null;
  const [rows, images] = await Promise.all([read<CompanionFile[]>("notes"), read<CompanionImage[]>("images")]);
  const count = (kind: RegExp) => rows.filter(row => kind.test(row.path)).length;
  return {
    ...meta, notes: count(noteFile), boards: count(boardFile), bases: count(baseFile), images: images.length,
    changed: rows.filter(waiting).length + images.filter(waitingPicture).length,
    again: meta.exportedAt ? [...rows, ...images].filter(row => row.sent === meta.exportedAt).length : 0,
  };
}
export const texts = () => read<CompanionFile[]>("notes");
export const text = (path: string) => read<CompanionFile | undefined>("notes", path);
export const images = () => read<CompanionImage[]>("images");
export const image = (path: string) => read<CompanionImage | undefined>("images", path);

// `base` is the text the edit started from: another tab's newer save is refused, never replaced.
export async function saveText(path: string, next: string, base?: string) {
  await write(["notes"], async transaction => {
    const current = await result<CompanionFile | undefined>(files(transaction).get(path));
    if (!current) throw new Error(t("This note is no longer on this device. Save a copy instead."));
    if (base !== undefined && current.text !== base) throw Object.assign(new Error(t("This file changed in another tab. Your edits are kept.")), { code: "EXTERNAL_CHANGE" });
    if (current.text !== next) files(transaction).put({ ...current, text: next, modified: Date.now() } satisfies CompanionFile);
  });
}
// The first free path among `paths`; a file or picture already here is never replaced.
export async function createText(paths: string[], content: string) {
  return write(["notes", "images"], async transaction => {
    for (const path of paths) {
      if (await result(files(transaction).getKey(path)) !== undefined) continue;
      files(transaction).add({ path, text: content, exported: null, modified: Date.now() } satisfies CompanionFile);
      return path;
    }
    return null;
  });
}
// A picture made here keeps its own name on the desktop, so a board that shows it needs no change. The random part
// keeps that name free there, whatever the desktop added meanwhile.
export async function addImage(folder: string, stem: string, extension: string, blob: Blob) {
  const path = `${folder}/${stem}-${[...crypto.getRandomValues(new Uint8Array(4))].map(byte => byte.toString(16).padStart(2, "0")).join("")}.${extension}`;
  await write(["images"], transaction => { pictures(transaction).add({ path, blob, added: true } satisfies CompanionImage); });
  return path;
}
// Only a picture made here that no export has carried may change under its name: the desktop holds the others.
export async function replaceImage(path: string, blob: Blob) {
  return write(["images"], async transaction => {
    const current = await result<CompanionImage | undefined>(pictures(transaction).get(path));
    if (!current || !waitingPicture(current)) return false;
    pictures(transaction).put({ ...current, blob });
    return true;
  });
}

async function replace(name: string, entries: Entry[], skipped: number): Promise<ImportCount> {
  const rows: CompanionFile[] = [], imageRows: CompanionImage[] = [];
  for (const entry of entries) {
    if (textFile(entry.path)) { const text = decode(entry.bytes); rows.push({ path: entry.path, text, exported: text, ...(entry.modified ? { modified: entry.modified } : {}) }); }
    else imageRows.push({ path: entry.path, blob: new Blob([entry.bytes.slice()], { type: imageTypes[extensionOf(entry.path)] }) });
  }
  if (!rows.length) throw new Error(t("No notes, boards or Bases found to import."));
  await write(["notes", "images", "meta"], transaction => {
    for (const store of ["notes", "images", "meta"]) transaction.objectStore(store).clear();
    for (const row of rows) files(transaction).put(row);
    for (const row of imageRows) pictures(transaction).put(row);
    transaction.objectStore("meta").put({ name, importedAt: Date.now(), exportedAt: null } satisfies Meta, "vault");
  });
  // Ask the browser not to evict the copy under storage pressure; refusal still leaves it working.
  await navigator.storage?.persist?.().catch(() => false);
  const count = (kind: RegExp) => rows.filter(row => kind.test(row.path)).length;
  return { notes: count(noteFile), boards: count(boardFile), bases: count(baseFile), images: imageRows.length, skipped };
}

export async function importFolder(files: FileList | File[]) {
  const list = [...files], name = list[0]?.webkitRelativePath.split("/")[0] || t("Vault");
  const entries: Entry[] = [];
  let skipped = 0;
  for (const file of list) {
    const path = wanted(file.webkitRelativePath.split("/").slice(1).join("/") || file.name, file.size);
    if (path) entries.push({ path, bytes: new Uint8Array(await file.arrayBuffer()), modified: file.lastModified }); else skipped++;
  }
  return replace(name, entries, skipped);
}

export async function importZip(file: File) {
  // fflate loads on demand: only companion import/export needs it, the desktop startup bundle stays as is.
  const { unzip } = await import("fflate"), bytes = new Uint8Array(await file.arrayBuffer());
  let skipped = 0;
  const unpacked = await new Promise<Record<string, Uint8Array>>((resolve, reject) => unzip(bytes, {
    filter: item => !item.name.endsWith("/") && (wanted(item.name, item.originalSize) ? true : (skipped++, false)),
  }, (error, data) => error ? reject(error) : resolve(data)));
  const names = Object.keys(unpacked), top = names[0]?.split("/")[0];
  // A zip of the vault folder itself wraps every entry in that folder: name the vault after it.
  const wrapped = !!top && names.every(name => name.startsWith(top + "/"));
  const entries = names.map(name => ({ path: wanted(wrapped ? name.slice(top.length + 1) : name, 0)!, bytes: unpacked[name] })).filter(entry => entry.path);
  return replace(wrapped ? top : file.name.replace(/\.zip$/i, ""), entries, skipped);
}

// Changed and new files leave as conflict copies beside the original, so unzipping into the desktop vault
// overwrites nothing and the desktop offers to compare. `again` repeats the last export, for a download that got lost.
export async function exportChanges(again = false) {
  const meta = await read<Meta | undefined>("meta", "vault");
  if (!meta) return null;
  const leaves = (row: { sent?: number }) => again && !!meta.exportedAt && row.sent === meta.exportedAt;
  const rows = (await texts()).filter(row => waiting(row) || leaves(row)), added = (await images()).filter(row => waitingPicture(row) || leaves(row));
  if (!rows.length && !added.length) return null;
  const { zipSync, strToU8 } = await import("fflate"), contents: Record<string, Uint8Array> = {};
  // Copy names carry whole seconds: a second export within one second would repeat the first one's names.
  const now = new Date(Math.max(Date.now(), (meta.exportedAt ?? 0) + 1000));
  for (const row of rows) {
    const slash = row.path.lastIndexOf("/");
    contents[row.path.slice(0, slash + 1) + conflictName(row.path.slice(slash + 1), "companion", now)] = strToU8(row.text);
  }
  for (const row of added) contents[row.path] = new Uint8Array(await row.blob.arrayBuffer());
  const bytes = zipSync(contents, { level: 6, mtime: now }), sent = now.getTime();
  await write(["notes", "images", "meta"], async transaction => {
    // Only the mark moves: text saved while the zip was made stays, and still counts as changed.
    for (const row of rows) {
      const current = await result<CompanionFile | undefined>(files(transaction).get(row.path));
      if (current) files(transaction).put({ ...current, exported: row.text, sent });
    }
    for (const row of added) {
      const current = await result<CompanionImage | undefined>(pictures(transaction).get(row.path));
      if (current) pictures(transaction).put({ ...current, sent });
    }
    transaction.objectStore("meta").put({ ...meta, exportedAt: sent } satisfies Meta, "vault");
  });
  return { name: `${meta.name}-companion-${now.toISOString().slice(0, 10)}.zip`, bytes, files: Object.keys(contents).length };
}

export async function forget() {
  await write(["notes", "images", "meta"], transaction => { for (const store of ["notes", "images", "meta"]) transaction.objectStore(store).clear(); });
}
