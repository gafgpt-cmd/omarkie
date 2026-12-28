// G18: write the export as new files; the note and .omarkie/ are read only here.
// Both the app (IPC) and omarkie-axi call this module, so one rule decides every byte written.
import { createHash, randomUUID } from "node:crypto";
import { copyFile, lstat, mkdir, readFile, readdir, realpath, rename, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { glassFileName, replayJournalText, replayNotesText, sanitizeTitle, visibleMagnets, glassVersion } from "../shared/glass-core.mjs";
import { withoutDrafts } from "../shared/glass-draft.mjs";
import { buildMarkdownExport, glassExportModes, glassExportTargets } from "../shared/glass-export.mjs";
import { estudioMarkdown, topicMarkdown } from "../shared/fold-export.mjs";
import { isLevelId } from "../shared/fold-format.mjs";
import { foldVersions } from "../shared/fold-prompt.mjs";
import { redFlags } from "../shared/fold-strip.mjs";
import { worthFolding } from "../shared/fold-text.mjs";
import { extractUnits, foldDocumentLadder } from "../shared/fold-units.mjs";
import { references } from "../shared/references.mjs";
import { readCachedFold } from "./fold-service.mjs";

const markdown = /\.(?:md|markdown|mdown)$/i;
const missing = error => { if (error.code !== "ENOENT") throw error; return null; };
const info = file => lstat(file).catch(missing);

async function readJson(file) {
  const text = await readFile(file, "utf8").catch(missing);
  if (!text) return null;
  try { return JSON.parse(text); } catch { return null; }
}

// Electron keeps user data under the app name set in main.mjs, so an outside store lives beside
// the app's own files rather than a guessed lowercase folder. OMARKIE_DATA_DIR wins when set.
export function dataDir() {
  if (process.env.OMARKIE_DATA_DIR) return process.env.OMARKIE_DATA_DIR;
  if (process.platform === "darwin") return path.join(os.homedir(), "Library", "Application Support", "Omarkie");
  if (process.platform === "win32") return path.join(process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming"), "Omarkie");
  return path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), "Omarkie");
}

const vaultIdPattern = /^[a-zA-Z0-9-]{8,64}$/;
const storeAt = (root, directory) => ({ root, directory, notes: path.join(directory, "notes.jsonl"),
  glass: path.join(directory, "glass"), assets: path.join(directory, "assets") });

// The glass store is inside the vault unless settings.json says it lives in app data. A read-only
// vault has no settings.json at all; the app only remembers that store in its registry.
export async function glassStore(root, { appData } = {}) {
  const inside = path.join(root, ".omarkie");
  const data = appData || dataDir();
  const settings = await readJson(path.join(inside, "settings.json"));
  if (typeof settings?.vaultId === "string" && vaultIdPattern.test(settings.vaultId)) {
    return storeAt(root, settings.mode === "outside" ? path.join(data, "glass-vaults", settings.vaultId) : inside);
  }
  const registry = await readJson(path.join(data, "glass-vaults", "roots.json"));
  const remembered = registry?.[root];
  if (remembered?.mode === "outside" && typeof remembered.vaultId === "string" && vaultIdPattern.test(remembered.vaultId)) {
    const directory = path.join(data, "glass-vaults", remembered.vaultId);
    if (await readJson(path.join(directory, "settings.json"))) return storeAt(root, directory);
  }
  return storeAt(root, inside);
}

async function noteRecord(notesFile, noteName) {
  const text = await readFile(notesFile, "utf8").catch(() => "");
  if (!text) return null;
  // The app keeps the newest record for a path, so the reader exports the journal it shows.
  return [...replayNotesText(text).notes.values()].reverse().find(record => record.path === noteName) ?? null;
}

async function journalFor(directory, record) {
  if (!record) return null;
  const names = await readdir(directory).catch(() => []);
  return names.find(name => name.endsWith(` ~${record.id}.jsonl`)) ?? null;
}

async function readLayer(directory, notesFile, assetsRoot, noteName) {
  const record = await noteRecord(notesFile, noteName);
  const journalName = await journalFor(directory, record);
  if (!journalName) return { record: null, magnets: [], journal: null, assets: null, journalName: null };
  const journal = path.join(directory, journalName);
  const replay = replayJournalText(await readFile(journal, "utf8").catch(() => ""));
  return { record, magnets: visibleMagnets(replay.magnets), journal,
    assets: path.join(assetsRoot, path.basename(journalName, ".jsonl")), journalName };
}

export async function glassForNote(root, noteName, options = {}) {
  const store = await glassStore(root, options);
  return { store, ...(await readLayer(store.glass, store.notes, store.assets, noteName)) };
}

// Someone else's journal, synced under .omarkie/share with the same layout:
// notes.jsonl, glass/<title> ~<id>.jsonl and assets/<title> ~<id>/.
export async function sharedGlassForNote(root, noteName, options = {}) {
  const store = await glassStore(root, options);
  const share = path.join(root, ".omarkie", "share");
  return { store, ...(await readLayer(path.join(share, "glass"), path.join(share, "notes.jsonl"), path.join(share, "assets"), noteName)) };
}

function safeAssetName(value, fallback) {
  const name = String(value ?? "").replace(/[^\p{L}\p{N} ._-]/gu, "-").replace(/^\.+/, "").trim().slice(0, 96);
  return name || fallback;
}

function uniqueName(name, taken) {
  let candidate = name, counter = 1;
  const dot = name.lastIndexOf(".");
  const base = dot > 0 ? name.slice(0, dot) : name, extension = dot > 0 ? name.slice(dot) : "";
  while (taken.has(candidate.toLowerCase())) { counter += 1; candidate = `${base}-${counter}${extension}`; }
  taken.add(candidate.toLowerCase());
  return candidate;
}

// One image magnet: the light display copy when it exists, else the original.
async function imageAsset(reader, taken, magnet) {
  const wanted = magnet.fields?.display ?? magnet.fields?.asset;
  if (typeof wanted !== "string" || !wanted || /[/\\]/.test(wanted)) return null;
  const source = path.join(reader.assets, wanted);
  const metadata = await info(source);
  if (!metadata?.isFile() || metadata.isSymbolicLink()) return null;
  const name = uniqueName(safeAssetName(magnet.fields?.name || wanted, wanted), taken);
  return { name, from: source };
}

async function writeAtomic(file, bytes) {
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = path.join(path.dirname(file), `.${randomUUID()}.partial`);
  try { await writeFile(temporary, bytes); await rename(temporary, file); }
  catch (error) { await unlink(temporary).catch(() => {}); throw error; }
}

// A picture named with a literal `%` (`growth-100%.png`) is not a percent escape: keep the link as written.
function decodeLink(link) {
  try { return decodeURIComponent(link); } catch { return link; }
}

// Page pictures travel with the bundle in vault-relative folders, so an import can put them back.
function pageLinks(source) {
  const matches = [...String(source).matchAll(/!\[[^\]]*\]\((?:<([^>]+)>|([^)\s]+))\)/g)];
  return matches.map(match => decodeLink(match[1] ?? match[2] ?? ""))
    .filter(link => link && !/^[a-z][a-z0-9+.-]*:/i.test(link) && !link.startsWith("/"));
}

function isOutside(base, candidate) {
  const rel = path.relative(base, candidate);
  return rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel);
}

async function resolvePath(file) {
  const resolved = path.resolve(file);
  const tail = [];
  for (let current = resolved;; current = path.dirname(current)) {
    const actual = await realpath(current).catch(() => null);
    if (actual) return tail.length ? path.join(actual, ...tail.reverse()) : actual;
    const parent = path.dirname(current);
    if (parent === current) return resolved;
    tail.push(path.basename(current));
  }
}

async function copyPageImages(root, noteDir, source, outDir, copied) {
  for (const link of pageLinks(source)) {
    // Resolve symlinks first: a folder inside the vault can point at anything on the disk.
    const from = await realpath(path.resolve(noteDir, link)).catch(() => null);
    if (!from) continue;
    const inside = path.relative(root, from);
    if (!inside || isOutside(root, from)) continue;
    const metadata = await info(from).catch(() => null);
    if (!metadata?.isFile() || metadata.isSymbolicLink()) continue;
    const to = path.join(outDir, ...inside.split("/"));
    if (copied.has(to)) continue;
    copied.add(to);
    await mkdir(path.dirname(to), { recursive: true });
    await copyFile(from, to);
  }
}

// The deepest folder that already exists decides where a write lands: a symlinked subfolder
// would otherwise let a bundle's link write outside the vault.
async function existingParent(root, file) {
  for (let current = path.dirname(file);; current = path.dirname(current)) {
    if (await info(current).catch(() => null)) {
      const actual = await realpath(current).catch(() => null);
      if (!actual) return null;
      return isOutside(root, actual) ? null : actual;
    }
    if (current === path.dirname(current)) return null;
  }
}

// Only a missing picture is copied back: an import never replaces a file the vault already holds.
async function restorePageImages(root, noteFile, bundle, source) {
  const store = path.join(root, ".omarkie");
  for (const link of pageLinks(source)) {
    const to = path.resolve(path.dirname(noteFile), link);
    const inside = path.relative(root, to);
    if (!inside || isOutside(root, to)) continue;
    if (inside.split(path.sep)[0] === ".omarkie") continue;
    if (await info(to).catch(() => null)) continue;
    const parent = await existingParent(root, to);
    if (!parent || parent === store || parent.startsWith(`${store}${path.sep}`)) continue;
    // A bundle that links a folder somewhere else would read files it was never given.
    const from = await realpath(path.join(bundle, ...inside.split(path.sep))).catch(() => null);
    if (!from) continue;
    const reached = path.relative(bundle, from);
    if (!reached || isOutside(bundle, from)) continue;
    const metadata = await info(from).catch(() => null);
    if (!metadata?.isFile() || metadata.isSymbolicLink()) continue;
    await mkdir(path.dirname(to), { recursive: true });
    await copyFile(from, to);
  }
}

async function resolveNote(root, note) {
  if (typeof note !== "string" || !note.trim() || path.isAbsolute(note) || /[\0\\]/.test(note)) throw new Error("Use a vault-relative Markdown path.");
  const file = path.join(root, ...note.split("/"));
  const metadata = await info(file);
  if (!metadata?.isFile() || metadata.isSymbolicLink() || !markdown.test(note)) throw new Error("Note not found in this vault.");
  const actual = await realpath(file);
  const inside = path.relative(root, actual);
  if (!inside || isOutside(root, actual)) throw new Error("The note is outside the vault.");
  return { file: actual, note: inside.split(path.sep).join("/") };
}

function checksum(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

// An export only ever writes new files beside the vault: never the note it copies, never the glass store.
async function exportTarget(out, root, noteFile, appData) {
  const absolute = await resolvePath(out);
  if (absolute === noteFile) throw new Error("Choose another name; an export never overwrites the note it copies.");
  const store = await glassStore(root, { appData });
  for (const forbidden of [path.join(root, ".omarkie"), store.directory]) {
    const resolvedStore = await resolvePath(forbidden);
    if (!isOutside(resolvedStore, absolute)) throw new Error("An export cannot write inside the glass store.");
  }
  return absolute;
}

function bundleNotePath(root, note) {
  if (typeof note !== "string" || !note.trim() || path.isAbsolute(note) || /[\0\\]/.test(note)) throw new Error("The bundle note path is not vault-relative.");
  if (!markdown.test(note)) throw new Error("An Omarkie bundle restores a Markdown note.");
  const segments = note.split("/");
  if (segments.some(segment => !segment || segment === "." || segment === "..")) throw new Error("The bundle note path is outside this vault.");
  if (segments[0] === ".omarkie") throw new Error("The bundle note path points at the glass store.");
  const file = path.join(root, ...segments);
  const inside = path.relative(root, file);
  if (!inside || isOutside(root, file)) throw new Error("The bundle note path is outside this vault.");
  return { note: segments.join("/"), file };
}

const foldError = (code, message, hint) => Object.assign(new Error(message), { code, hint });

const absoluteLink = /^(?:[a-z][a-z\d+.-]*:|[/\\])/i;
const escapeAmpersands = value => value.replaceAll("&", "&amp;");
const linkPath = value => (value.split(path.sep).map(encodeURIComponent).join("/") || ".")
  .replaceAll("(", "%28").replaceAll(")", "%29");

// Fold drops reference definitions at shorter stops. Inline their uses before reducing the note.
// When saving elsewhere, relocate against filesystem paths, not the embed's vault.
function foldLinks(text, move, slides = false) {
  if (!move && !slides && !text.includes("]:")) return text;
  const edits = [];
  for (const ref of references(text).references) {
    if (ref.wiki) {
      if (!move) continue;
      const [, prefix, value] = /^(!?\[\[\s*)([^\]|#]*)/.exec(ref.source);
      const target = value.trimEnd();
      if (!target.includes("/") || absoluteLink.test(target)) continue;
      const start = ref.from + prefix.length;
      edits.push([start, start + target.length, path.relative(move.to, path.join(move.from, target)).split(path.sep).join("/")]);
      continue;
    }
    if (slides && ref.image && ref.source.startsWith("![") && absoluteLink.test(ref.target)) {
      edits.push([ref.from, ref.from + 1, ""]);
    }
    if (!ref.destinationRange || (!move && !ref.referenceStyle)) continue;
    let href = ref.target;
    if (move) {
      const boundary = href.search(/[?#]/);
      const file = boundary < 0 ? href : href.slice(0, boundary);
      if (!file || absoluteLink.test(file)) continue;
      let decoded;
      try { decoded = decodeURIComponent(file); } catch { continue; }
      href = linkPath(path.relative(move.to, path.join(move.from, decoded))) + (boundary < 0 ? "" : href.slice(boundary));
    }
    const title = ref.referenceStyle && ref.title
      ? ` "${escapeAmpersands(ref.title).replace(/["\\]/g, "\\$&").replace(/\|/g, value => ref.table ? "\\|" : value)}"`
      : "";
    const destination = escapeAmpersands(href);
    const [from, to] = ref.destinationRange;
    edits.push([ref.from + from, ref.from + to, ref.referenceStyle ? `(<${destination}>${title})` : destination]);
  }
  if (!edits.length) return text;
  let at = 0;
  const parts = [];
  for (const [from, to, replacement] of edits.sort((a, b) => a[0] - b[0])) {
    parts.push(text.slice(at, from), replacement);
    at = to;
  }
  return parts.join("") + text.slice(at);
}

async function foldMarkdown(root, note, source, stop, appData, slides = false, t) {
  let decoded;
  try { decoded = new TextDecoder("utf-8", { fatal: true }).decode(source); }
  catch { throw new Error("This note is not UTF-8; export leaves it untouched."); }
  if (stop === "full") return { by: "author", markdown: decoded };
  if (stop !== "estudio") decoded = foldLinks(decoded);
  const units = extractUnits(decoded);
  const ladder = foldDocumentLadder(decoded, { units, pins: redFlags(units) });
  if (!worthFolding(decoded, ladder.stops.topic.text)) {
    throw foldError("FOLD_TOO_SHORT", "Too short to fold.", "Use --stop full.");
  }
  const title = path.basename(note).replace(markdown, "");
  if (stop === "topic") return { by: "author", markdown: topicMarkdown(title, ladder) };
  if (stop !== "estudio") return { by: "author", markdown: `${ladder.stops[stop].text.trimEnd()}\n` };
  const store = await glassStore(root, { appData });
  const record = await noteRecord(store.notes, note);
  const { fold, stale } = await readCachedFold({ storeDir: store.directory, noteId: record?.id ?? null, slot: stop, units, versions: foldVersions });
  if (!fold?.estudio?.checks.lines) {
    throw foldError("FOLD_NO_ESTUDIO", "No cached Estudio facts for this note.", "Write the study sheet in Omarkie first.");
  }
  return { by: "model", markdown: estudioMarkdown(title, fold, stale > 0, { slides, t, units }) };
}

export async function showFoldNote({ root, note, stop, appData }) {
  if (!isLevelId(stop)) throw new Error("Unknown fold stop.");
  root = await realpath(root);
  const resolved = await resolveNote(root, note);
  return { note: resolved.note, stop, ...await foldMarkdown(root, resolved.note, await readFile(resolved.file), stop, appData) };
}

async function exportFoldNote(root, resolved, source, stop, out, appData, mode, t) {
  if (!isLevelId(stop)) throw new Error("Unknown fold stop.");
  const requested = path.resolve(markdown.test(out) ? out : `${out}.md`);
  const parent = await realpath(path.dirname(requested));
  const destination = path.join(parent, path.basename(requested));
  const { directory } = await glassStore(root, { appData });
  for (const store of new Set([path.join(root, ".omarkie"), directory])) {
    const actual = await resolvePath(store);
    if (!isOutside(actual, destination)) {
      throw new Error("An export cannot write inside the glass store.");
    }
  }
  const slides = mode === "slides";
  const view = await foldMarkdown(root, resolved.note, source, stop, appData, slides, t);
  const from = path.dirname(resolved.file), to = path.dirname(destination);
  const move = view.by === "author" && from !== to && path.parse(from).root === path.parse(to).root ? { from, to } : null;
  let text = move || (slides && view.by === "author") ? foldLinks(view.markdown, move, slides) : view.markdown;
  if (slides) {
    const { marpSlides } = await import("../shared/fold-slides.mjs");
    text = marpSlides(text, path.basename(resolved.note).replace(markdown, ""), view.by, t);
  }
  try { await writeFile(destination, text, slides ? { flag: "wx", mode: 0o600 } : { flag: "wx" }); }
  catch (error) {
    if (error.code === "EEXIST") throw new Error("That export file already exists; choose a new name.", { cause: error });
    throw error;
  }
  return { mode, stop, note: resolved.note, out: destination, files: [destination], checksum: checksum(source) };
}

// t: the app's UI translator for Estudio headings; omarkie-axi passes none and keeps the English ones.
export async function exportGlassNote({ root, note, mode = "flat", stop, out, target = "github", order = [], now = new Date(), appData, t }) {
  if (mode !== "fold" && mode !== "slides" && !glassExportModes.includes(mode)) throw new Error("Unknown Glass export mode.");
  if (mode === "slides" && stop !== "key" && stop !== "estudio") throw new Error("Slides require the Key or Estudio level.");
  if (!glassExportTargets.includes(target)) throw new Error("Unknown Glass export target.");
  root = await realpath(root);
  const resolved = await resolveNote(root, note);
  const source = await readFile(resolved.file);
  if (mode === "fold" || mode === "slides") {
    if (!out) throw new Error("Name the file to export to.");
    return exportFoldNote(root, resolved, source, stop, out, appData, mode, t);
  }
  const before = checksum(source);
  const bom = source[0] === 0xef && source[1] === 0xbb && source[2] === 0xbf;
  let text;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(source.subarray(bom ? 3 : 0)); }
  catch { throw new Error("This note is not UTF-8; export leaves it untouched."); }
  const title = path.basename(resolved.note).replace(markdown, "");
  const glass = await glassForNote(root, resolved.note, { appData });
  // Drafts wait for the user's accept; an export carries only marks the user kept.
  const magnets = withoutDrafts(glass.magnets.filter(magnet => !magnet.deleted));
  if (["flat", "handout", "cheatsheet", "bundle"].includes(mode) && !magnets.length) throw new Error("No magnets to export.");
  if (!out) throw new Error("Name the file or folder to export to.");
  const taken = new Set();
  const images = new Map();
  for (const magnet of magnets) {
    if ((magnet.fields?.kind ?? magnet.kind) !== "image") continue;
    const asset = await imageAsset(glass, taken, magnet);
    if (asset) images.set(magnet.id, asset);
  }
  if (mode === "bundle") {
    const folder = await exportTarget(path.basename(out) === sanitizeTitle(title) ? out : path.join(out, sanitizeTitle(title)), root, resolved.file, appData);
    if (await info(folder)) throw new Error("That export folder already exists; choose a new name.");
    await mkdir(folder, { recursive: true });
    const files = [];
    const noteOut = path.join(folder, path.basename(resolved.note));
    await writeAtomic(noteOut, source);
    files.push(noteOut);
    const copied = new Set();
    await copyPageImages(root, path.dirname(resolved.file), text, folder, copied);
    files.push(...copied);
    if (glass.journal && glass.journalName) {
      const storeDir = path.join(folder, ".omarkie");
      const glassDir = path.join(storeDir, "glass");
      await mkdir(glassDir, { recursive: true });
      await writeAtomic(path.join(glassDir, glass.journalName), await readFile(glass.journal));
      files.push(path.join(glassDir, glass.journalName));
      if (glass.record) {
        const row = { op: "note", id: glass.record.id, path: resolved.note, title: glass.record.title ?? title,
          ...(glass.record.fingerprint ? { fingerprint: glass.record.fingerprint } : {}),
          ...(glass.record.hlc ? { hlc: glass.record.hlc } : {}), ...(glass.record.device ? { device: glass.record.device } : {}) };
        await writeAtomic(path.join(storeDir, "notes.jsonl"), `${JSON.stringify(row)}\n`);
        files.push(path.join(storeDir, "notes.jsonl"));
      }
      if (glass.assets) {
        const targetDir = path.join(storeDir, "assets", path.basename(glass.journalName, ".jsonl"));
        let names = [];
        try { names = await readdir(glass.assets); } catch { /* No asset folder means nothing to copy. */ }
        for (const name of names) {
          const from = path.join(glass.assets, name);
          const metadata = await info(from);
          if (!metadata?.isFile() || metadata.isSymbolicLink()) continue;
          const to = path.join(targetDir, name);
          await mkdir(targetDir, { recursive: true });
          await copyFile(from, to);
          files.push(to);
        }
      }
    }
    const manifest = { version: glassVersion, note: resolved.note, id: glass.record?.id ?? null, title,
      mode: "bundle", createdAt: now.toISOString(), sourceHash: before };
    const manifestPath = path.join(folder, "omarkie-bundle.json");
    await writeAtomic(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    files.push(manifestPath);
    const after = checksum(await readFile(resolved.file));
    if (after !== before) throw new Error("The source note changed during export.");
    return { mode, note: resolved.note, out: folder, files, checksum: before };
  }
  const extension = mode === "page" ? path.extname(out) || ".md" : ".md";
  if (!markdown.test(out)) out += extension;
  out = await exportTarget(out, root, resolved.file, appData);
  if (mode === "page") {
    await mkdir(path.dirname(out), { recursive: true });
    await writeAtomic(out, source);
    return { mode, note: resolved.note, out, files: [out], checksum: before };
  }
  const folder = `${path.basename(out).replace(markdown, "")}.assets`;
  const built = buildMarkdownExport({ noteName: resolved.note, noteText: text, magnets, mode, order, target,
    assets: { folder, images: id => images.get(id) } });
  const files = [];
  await mkdir(path.dirname(out), { recursive: true });
  await writeAtomic(out, built.markdown);
  files.push(out);
  if (built.files.length) {
    const assetDir = path.join(path.dirname(out), folder);
    await mkdir(assetDir, { recursive: true });
    for (const file of built.files) {
      const target = path.join(assetDir, file.name);
      if (file.bytes) await writeAtomic(target, file.bytes);
      else if (file.from) await copyFile(file.from, target);
      files.push(target);
    }
  }
  const after = checksum(await readFile(resolved.file));
  if (after !== before) throw new Error("The source note changed during export.");
  return { mode, note: resolved.note, out, files, checksum: before };
}

// Journal asset names come from the source folder, so two vaults can both hold "photo.png".
// Copying must not overwrite a different local picture, and the journal lines must follow the new name.
async function importAssets(from, to) {
  const mapping = new Map();
  let names;
  try { names = await readdir(from); } catch { return mapping; }
  const known = new Map();
  for (const name of await readdir(to).catch(() => [])) {
    const metadata = await info(path.join(to, name)).catch(() => null);
    known.set(name, metadata?.isFile() ? metadata.size : -1);
  }
  const taken = new Set([...known.keys()].map(name => name.toLowerCase()));
  const sameBytes = async (name, bytes) => {
    if (known.get(name) !== bytes.length) return false;
    return (await readFile(path.join(to, name)).catch(() => null))?.equals(bytes) === true;
  };
  for (const name of names) {
    const source = path.join(from, name);
    const metadata = await info(source);
    if (!metadata?.isFile() || metadata.isSymbolicLink()) continue;
    const bytes = await readFile(source);
    if (await sameBytes(name, bytes)) continue;
    let target = null;
    for (const candidate of known.keys()) if (await sameBytes(candidate, bytes)) { target = candidate; break; }
    if (!target) {
      target = known.has(name) ? uniqueName(name, taken) : name;
      await mkdir(to, { recursive: true });
      await copyFile(source, path.join(to, target));
      known.set(target, bytes.length);
      taken.add(target.toLowerCase());
    }
    if (target !== name) mapping.set(name, target);
  }
  return mapping;
}

// A renamed journal moves its undo copies with it; merge and swap records point at them by path.
function retargetJournal(lines, mapping, oldBase, newBase) {
  const prefix = `assets/${oldBase}/`;
  const replacement = `assets/${newBase}/`;
  if (!mapping.size && oldBase === newBase) return lines;
  return lines.map(line => {
    let record;
    try { record = JSON.parse(line); } catch { return line; }
    if (!record || typeof record !== "object") return line;
    let changed = false;
    if (record.op === "set" && typeof record.value === "string" && ["asset", "display", "audio"].includes(record.field)) {
      const next = mapping.get(record.value);
      if (next) { record.value = next; changed = true; }
    }
    if (typeof record.undo === "string" && record.undo.startsWith(prefix)) {
      record.undo = `${replacement}${record.undo.slice(prefix.length)}`;
      changed = true;
    }
    return changed ? JSON.stringify(record) : line;
  });
}

function journalId(name) {
  return / ~([a-z0-9]{4,32})\.jsonl$/.exec(name)?.[1] ?? null;
}

function freshNoteId(known, taken) {
  for (;;) {
    const id = randomUUID().replace(/-/g, "").slice(0, 8);
    if (!known.has(id) && !taken.has(id)) return id;
  }
}

export async function importGlassBundle({ root, bundle, appData, captureJournal }) {
  root = await realpath(root);
  bundle = await realpath(bundle);
  const manifest = await readJson(path.join(bundle, "omarkie-bundle.json"));
  if (!manifest || manifest.version !== glassVersion || typeof manifest.note !== "string") throw new Error("That folder is not an Omarkie glass bundle.");
  const wanted = path.basename(manifest.note);
  const sourceNote = path.join(bundle, wanted);
  const sourceMeta = await info(sourceNote);
  if (!sourceMeta?.isFile() || sourceMeta.isSymbolicLink()) throw new Error("The bundle has no Markdown note.");
  const sourceReal = await realpath(sourceNote).catch(() => null);
  if (!sourceReal || sourceReal === bundle || isOutside(bundle, sourceReal))
    throw new Error("The bundle has no Markdown note.");
  const sourceBytes = await readFile(sourceReal);
  const assertSafeTarget = async candidate => {
    const parent = await existingParent(root, candidate);
    const insideDot = path.join(root, ".omarkie");
    if (!parent || parent === insideDot || parent.startsWith(`${insideDot}${path.sep}`))
      throw new Error("The bundle note path is outside this vault.");
  };
  let { note: noteName, file: target } = bundleNotePath(root, manifest.note);
  await assertSafeTarget(target);
  const targetMeta = await info(target);
  if (targetMeta) {
    const sameFile = targetMeta.isFile() && !targetMeta.isSymbolicLink() && (await readFile(target)).equals(sourceBytes);
    if (!sameFile) {
      ({ note: noteName, file: target } = bundleNotePath(root, noteName.replace(/\.(?:md|markdown|mdown)$/i, " (imported).md")));
      await assertSafeTarget(target);
      if (await info(target)) throw new Error("A different note with that name already exists.");
    }
  }
  await mkdir(path.dirname(target), { recursive: true });
  const existing = (await info(target))?.isFile() ? await readFile(target).catch(() => null) : null;
  if (!existing) await writeAtomic(target, sourceBytes);
  try {
    const bom = sourceBytes[0] === 0xef && sourceBytes[1] === 0xbb && sourceBytes[2] === 0xbf;
    await restorePageImages(root, target, bundle, new TextDecoder("utf-8", { fatal: true }).decode(sourceBytes.subarray(bom ? 3 : 0)));
  } catch { /* a note that is not UTF-8 still imports; its pictures stay where the vault has them */ }
  const store = await glassStore(root, { appData });
  const insideStore = store.directory === path.join(root, ".omarkie");
  const settingsFile = path.join(store.directory, "settings.json");
  // A fresh vault becomes discoverable the way the app first creates its store; an outside store
  // already has its own settings, and writing one inside would move the store on the next open.
  if (insideStore && !(await info(settingsFile))) {
    const registry = await readJson(path.join(appData || dataDir(), "glass-vaults", "roots.json"));
    const remembered = registry?.[root];
    const vaultId = typeof remembered?.vaultId === "string" && vaultIdPattern.test(remembered.vaultId) ? remembered.vaultId : randomUUID();
    await writeAtomic(settingsFile, `${JSON.stringify({ version: glassVersion, vaultId, mode: "inside", createdAt: new Date().toISOString() }, null, 2)}\n`);
  }
  const rows = (await readFile(store.notes, "utf8").catch(() => "")).split("\n").filter(line => line.trim());
  const seen = new Set(rows);
  const known = replayNotesText(`${rows.join("\n")}\n`).notes;
  // A vault that already tracks this note keeps its id: appending a second record for one path
  // would make the app read the imported journal and strand the note's own marks.
  const tracked = [...known.values()].reverse().find(record => record.path === noteName && /^[a-z0-9]{4,32}$/.test(record.id)) ?? null;
  const journals = await readdir(store.glass).catch(() => []);
  const usedIds = new Set(journals.map(journalId).filter(Boolean));
  // A note that was renamed keeps its journal's old title; follow the file the app already reads.
  const journalNameFor = id => journals.find(name => name.endsWith(` ~${id}.jsonl`)) ?? null;
  let noteId = tracked?.id ?? null;
  let journalName = null;
  const bundleGlass = path.join(bundle, ".omarkie", "glass");
  const bundleNotes = path.join(bundle, ".omarkie", "notes.jsonl");
  const safeBundleFile = async candidate => {
    const metadata = await info(candidate);
    if (!metadata?.isFile() || metadata.isSymbolicLink()) return null;
    const resolved = await realpath(candidate).catch(() => null);
    if (!resolved || resolved === bundle || isOutside(bundle, resolved)) return null;
    return resolved;
  };
  const safeBundleDir = async candidate => {
    const rel = path.relative(bundle, candidate);
    if (!rel || isOutside(bundle, candidate)) return null;
    let current = bundle;
    for (const part of rel.split(path.sep)) {
      current = path.join(current, part);
      const metadata = await info(current);
      if (!metadata) return null;
      if (!metadata.isDirectory() || metadata.isSymbolicLink()) throw new Error("The bundle's glass folder is not readable.");
    }
    const resolved = await realpath(candidate).catch(() => null);
    if (!resolved || resolved === bundle || isOutside(bundle, resolved)) throw new Error("The bundle's glass folder is not readable.");
    return resolved;
  };
  const bundleGlassReal = await safeBundleDir(bundleGlass);
  if (bundleGlassReal) {
    const jsonlFiles = (await readdir(bundleGlassReal)).filter(name => name.endsWith(".jsonl")).sort();
    if (jsonlFiles.length > 1) throw new Error("An Omarkie bundle holds at most one glass journal.");
    for (const name of jsonlFiles) {
      const journalSource = await safeBundleFile(path.join(bundleGlassReal, name));
      if (!journalSource) throw new Error("The bundle's glass journal is not readable.");
      const lines = (await readFile(journalSource, "utf8")).split("\n").filter(line => line.trim());
      const bundled = journalId(name);
      if (!bundled) throw new Error("The bundle's glass journal is not readable.");
      if (!noteId) noteId = known.has(bundled) ? freshNoteId(known, usedIds) : bundled;
      usedIds.add(noteId);
      journalName = journalNameFor(noteId) ?? glassFileName(path.basename(noteName, path.extname(noteName)), noteId);
      const targetJournal = path.join(store.glass, journalName);
      const oldBase = path.basename(name, ".jsonl"), newBase = path.basename(journalName, ".jsonl");
      const assetsFrom = await safeBundleDir(path.join(bundle, ".omarkie", "assets", oldBase));
      const assetsTo = path.join(store.assets, newBase);
      const renamed = assetsFrom ? await importAssets(assetsFrom, assetsTo) : new Map();
      const incoming = retargetJournal(lines, renamed, oldBase, newBase);
      const current = (await readFile(targetJournal, "utf8").catch(() => "")).split("\n").filter(line => line.trim());
      const have = new Set(current);
      const merged = [...current, ...incoming.filter(line => !have.has(line))];
      captureJournal?.(targetJournal, `${current.join("\n")}${current.length ? "\n" : ""}`, `${merged.join("\n")}\n`);
      await mkdir(path.dirname(targetJournal), { recursive: true });
      await writeAtomic(targetJournal, `${merged.join("\n")}\n`);
    }
  }
  const safeBundleNotes = await safeBundleFile(bundleNotes);
  if (safeBundleNotes) {
    for (const line of (await readFile(safeBundleNotes, "utf8")).split("\n").filter(line => line.trim())) {
      let record;
      try { record = JSON.parse(line); } catch { continue; }
      if (record?.op !== "note") continue;
      record.path = noteName;
      if (noteId) record.id = noteId;
      // The row keeps the clock of the record it was exported from, and device plus clock is the op id
      // of a record this vault may already hold (the note before its move, or under its own id). Two
      // payloads under one op id are both quarantined, which drops the note; this row gets its own id.
      delete record.opId;
      record.opId = `import-${checksum(JSON.stringify(record)).slice(0, 24)}`;
      const row = JSON.stringify(record);
      if (!seen.has(row)) { rows.push(row); seen.add(row); }
    }
  }
  if (rows.length) await writeAtomic(store.notes, `${rows.join("\n")}\n`);
  return { note: noteName, file: target, journal: journalName };
}
