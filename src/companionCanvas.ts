// Boards of the phone companion: the actions of electron/canvas-store.mjs over the copy kept in this browser.
import { canvasLimits, canvasEdges, canvasNodes, emptyCanvas, parseCanvas, serializeCanvas } from "../shared/json-canvas.mjs";
import * as companion from "./companion";
import type { CanvasBoard, CanvasReplies, CanvasRequest } from "./types";
import { t } from "./i18n";

const failure = (message: string, code = "CANVAS_ERROR") => Object.assign(new Error(message), { code });
const pictureTypes: Record<string, string> = Object.fromEntries(Object.entries(companion.imageTypes).filter(([extension]) => extension !== "avif"));
const nameOrder = new Intl.Collator("en", { numeric: true });
const emptyBoard = () => serializeCanvas(emptyCanvas());

async function digest(text: string) {
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))].map(byte => byte.toString(16).padStart(2, "0")).join("");
}
function valid(relative: unknown, pattern: RegExp) {
  if (typeof relative !== "string" || !relative || relative.length > 1024 || relative.includes("\0") || /^[a-z]:/i.test(relative)) throw failure("The board path is not valid.");
  const parts = relative.replace(/\\/g, "/").split("/");
  if (parts.some(part => !part || part.startsWith("."))) throw failure("The board path is not valid.");
  if (!pattern.test(parts.at(-1)!)) throw failure(pattern === companion.boardFile ? "Choose a .canvas board." : "Choose a Markdown note.");
  return parts.join("/");
}
async function read(file: string): Promise<CanvasBoard> {
  const path = valid(file, companion.boardFile), row = await companion.text(path);
  if (!row) throw failure("The file no longer exists.", "ENOENT");
  return { file: path, name: path.split("/").pop()!, text: row.text, hash: await digest(row.text) };
}
async function save(request: Extract<CanvasRequest, { action: "save" }>): Promise<CanvasReplies["save"]> {
  parseCanvas(request.text);
  if (new Blob([request.text]).size > canvasLimits.bytes) throw failure("The board is larger than 20 MB.", "CANVAS_TOO_LARGE");
  const path = valid(request.file, companion.boardFile), row = await companion.text(path), changed = () => failure("The board changed on disk. Your edits are kept.", "EXTERNAL_CHANGE");
  if ((row ? await digest(row.text) : null) !== (request.base ?? null)) throw changed();
  if (!row) { if (!await companion.createText([path], request.text)) throw changed(); }
  else await companion.saveText(path, request.text, row.text).catch(error => { throw (error as { code?: string }).code === "EXTERNAL_CHANGE" ? changed() : error; });
  return { file: path, name: path.split("/").pop()!, hash: await digest(request.text) };
}
async function create(request: Extract<CanvasRequest, { action: "create" }>) {
  const folder = request.folder?.replace(/\\/g, "/").replace(/\/+$/, "") ?? "";
  const stem = String(request.name ?? "").replace(/\.canvas$/i, "").replace(/(?:[^\P{Cc}\x80-\x9f]|[/\\:*?"<>|])+/gu, " ").replace(/^[.\s]+/, "").trim().slice(0, 120) || "Untitled board";
  const names = Array.from({ length: 200 }, (_, index) => valid(`${folder ? folder + "/" : ""}${stem}${index ? ` ${index + 1}` : ""}.canvas`, companion.boardFile));
  const path = await companion.createText(names, emptyBoard());
  if (!path) throw failure("Choose another board name.");
  return read(path);
}
async function pair(request: Extract<CanvasRequest, { action: "pair" | "peek" }>, peek: boolean) {
  const note = valid(request.note, companion.noteFile), file = note.replace(companion.noteFile, ".canvas");
  if (peek && !await companion.text(file)) return { file, name: file.split("/").pop()!, text: emptyBoard(), hash: null, note, home: false, missing: true };
  if (!peek) await companion.createText([file], emptyBoard());
  return { ...await read(file), note, home: false };
}
async function dataUrl(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
// Pictures live beside their board in "<board> files/", as on the desktop.
const pictureFolder = (board: string) => valid(board, companion.boardFile).replace(companion.boardFile, " files");
const stemOf = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "picture";
async function asset(request: Extract<CanvasRequest, { action: "asset" }>) {
  const type = pictureTypes[request.extension];
  if (!type) throw failure("The picture is not valid.");
  const blob = new Blob([request.text ?? Uint8Array.from(atob(request.base64 ?? ""), char => char.charCodeAt(0))], { type });
  if (!blob.size || blob.size > canvasLimits.bytes) throw failure("The picture is larger than 20 MB.");
  const folder = pictureFolder(request.board);
  if (request.replace?.startsWith(folder + "/") && request.replace.endsWith(`.${request.extension}`) && await companion.replaceImage(request.replace, blob)) return { file: request.replace };
  return { file: await companion.addImage(folder, stemOf(request.name), request.extension, blob) };
}
// The picker opens in the same turn as the tap: browsers refuse one opened later.
async function photo(board: string) {
  const file = await new Promise<File | null>(resolve => {
    const input = document.createElement("input");
    input.type = "file"; input.accept = [...new Set(Object.values(pictureTypes))].join(",");
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.addEventListener("cancel", () => resolve(null));
    input.click();
  });
  if (!file) return null;
  const extension = Object.keys(pictureTypes).find(item => pictureTypes[item] === file.type);
  if (!extension) throw failure("Choose a PNG, JPEG, GIF, WebP or SVG picture.");
  if (file.size > canvasLimits.bytes) throw failure("The picture is larger than 20 MB.");
  // Copied now: the picker's file can stop being readable once the page is suspended.
  const blob = new Blob([await file.arrayBuffer()], { type: file.type });
  return { file: await companion.addImage(pictureFolder(board), stemOf(file.name.replace(/\.[^.]+$/, "")), extension, blob) };
}
async function picture(file: string) {
  const row = pictureTypes[companion.extensionOf(file)] ? await companion.image(file) : undefined;
  return row ? { file, url: await dataUrl(row.blob) } : { file, missing: true };
}
// The picture a note or board names: beside the note first, then by name when only one has it.
export function findPicture(source: string, folder: string[], paths: string[]) {
  let decoded = source;
  try { decoded = decodeURI(source); } catch { /* Malformed escapes: match the raw source path instead. */ }
  const parts = [...(decoded.startsWith("/") ? [] : folder), ...decoded.split(/[?#]/)[0].split("/")].reduce<string[]>((path, part) => part === ".." ? path.slice(0, -1) : part && part !== "." ? [...path, part] : path, []);
  const exact = parts.join("/"), named = paths.filter(path => path.split("/").pop() === parts.at(-1));
  return paths.includes(exact) ? exact : named.length === 1 ? named[0] : undefined;
}
async function embed(request: Extract<CanvasRequest, { action: "embed" }>) {
  const rows = await companion.images(), found = findPicture(request.reference, request.note?.split("/").slice(0, -1) ?? [], rows.map(row => row.path));
  const row = rows.find(item => item.path === found);
  return row ? { url: await dataUrl(row.blob) } : {};
}

// What a search of a board looks through: the words on its cards and strings, one per line, not its JSON.
export function boardWords(text: string) {
  try {
    const { canvas } = parseCanvas(text);
    return [...canvasNodes(canvas), ...canvasEdges(canvas)].flatMap(item => ["text", "label", "file", "url"].map(key => item[key]).filter(value => typeof value === "string" && value)).join("\n");
  } catch { return ""; }
}

async function answer(request: CanvasRequest): Promise<unknown> {
  switch (request.action) {
    case "photo": case "relink": return photo(request.board);
    case "list": return {
      files: (await companion.texts()).filter(row => companion.boardFile.test(row.path))
        .map(row => ({ file: row.path, name: row.path.split("/").pop()!, modified: (row.modified ?? 0) / 1000 })).sort((a, b) => nameOrder.compare(a.file, b.file)),
      truncated: false,
    };
    case "read": return read(request.file);
    case "save": return save(request);
    case "create": return create(request);
    case "note": {
      const file = valid(request.file, companion.noteFile), row = await companion.text(file);
      return row ? { file, text: row.text, hash: await digest(row.text) } : { file, missing: true };
    }
    case "pair": return pair(request, request.peek === true);
    case "peek": return pair(request, true);
    case "asset": return asset(request);
    case "picture": return picture(request.file);
    case "embed": return embed(request);
    default: throw failure(t("This needs the desktop app."));
  }
}
export const companionCanvas = <Request extends CanvasRequest>(request: Request) => answer(request) as Promise<CanvasReplies[Request["action"]]>;
