import { copyFile, lstat, mkdir, readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { journalOpId, parseClock, replayNotesText } from "../shared/glass-core.mjs";
import { GlassService } from "./glass-service.mjs";
import { importReadingStoreFrom } from "./reading-store.mjs";
import { childStoreEntries, markStoreMerged } from "./store-home.mjs";

const journalPattern = / ~([a-z0-9]{4,32})\.jsonl$/;

function lineKey(line) {
  let record;
  try { record = JSON.parse(line); } catch { return null; }
  if (!record || typeof record !== "object" || Array.isArray(record)) return null;
  if (typeof record.opId === "string" && record.opId) return `op:${record.opId}`;
  return parseClock(record.hlc) ? `op:${journalOpId(record)}` : null;
}

async function copyMissingAssets(sourceDir, targetDir) {
  const names = await readdir(sourceDir).catch(() => []);
  if (!names.length) return;
  await mkdir(targetDir, { recursive: true, mode: 0o700 });
  for (const name of names) {
    if (name === "." || name === "..") continue;
    const from = path.join(sourceDir, name), to = path.join(targetDir, name);
    const stat = await lstat(from).catch(() => null);
    if (!stat?.isFile()) continue;
    const exists = await lstat(to).then(() => true, () => false);
    if (!exists) await copyFile(from, to).catch(() => {});
  }
}

async function importGlassStoreFrom(parentRoot, childStoreDir, prefix, appData) {
  const notesText = await readFile(path.join(childStoreDir, "notes.jsonl"), "utf8").catch(error => {
    if (error.code === "ENOENT") return "";
    throw error;
  });
  const childGlassDir = path.join(childStoreDir, "glass");
  const journalFiles = await readdir(childGlassDir).catch(() => []);
  const journalsByNoteId = new Map();
  for (const name of journalFiles) {
    const match = journalPattern.exec(name);
    if (match) journalsByNoteId.set(match[1], path.join(childGlassDir, name));
  }
  if (!notesText && !journalsByNoteId.size) return 0;

  const { notes: childNotes } = replayNotesText(notesText);
  const candidates = [];
  for (const note of childNotes.values()) {
    const journalFile = journalsByNoteId.get(note.id);
    if (!journalFile) continue;
    const text = await readFile(journalFile, "utf8").catch(() => "");
    const lines = text.split("\n").map(line => line.trim()).filter(Boolean);
    if (!lines.length) continue;
    candidates.push({ note, journalFile, lines });
  }
  if (!candidates.length) return { imported: 0, skippedReadOnly: false };

  const service = await new GlassService({ root: parentRoot, appData }).open({ passive: true });
  try {
    await service.initialize();
    if (service.readOnly) return { imported: 0, skippedReadOnly: true };
    let importedLines = 0;
    for (const { note, journalFile, lines } of candidates) {
      const targetPath = `${prefix}/${note.path}`;
      let parentNote = service.notesByPath.get(targetPath);
      if (!parentNote) {
        const id = service.newNoteId();
        const record = {
          op: "note",
          id,
          path: targetPath,
          title: note.title ?? path.basename(targetPath).replace(/\.(?:md|markdown|mdown)$/i, ""),
          ...(note.fingerprint ? { fingerprint: note.fingerprint } : {}),
          hlc: service.clock.next(),
          device: service.deviceName,
        };
        parentNote = {
          id,
          path: targetPath,
          title: record.title,
          fingerprint: note.fingerprint ?? null,
          hlc: record.hlc,
          device: record.device,
        };
        service.notesById.set(id, parentNote);
        service.setPath(parentNote, targetPath);
        await service.appendRecord(service.notesFile, record);
      }
      const targetJournal = service.journalFor(parentNote);
      const existingText = await readFile(targetJournal, "utf8").catch(() => "");
      const known = new Set(existingText.split("\n").map(lineKey).filter(Boolean));
      const fresh = lines.filter(line => {
        const key = lineKey(line);
        if (!key || known.has(key)) return false;
        known.add(key);
        return true;
      });
      if (fresh.length) {
        await service.appendText(targetJournal, `${fresh.join("\n")}\n`);
        importedLines += fresh.length;
      }
      const sourceAssets = journalFile.replace(/\.jsonl$/, ".assets");
      const targetAssets = targetJournal.replace(/\.jsonl$/, ".assets");
      await copyMissingAssets(sourceAssets, targetAssets);
    }
    return { imported: importedLines, skippedReadOnly: false };
  } finally {
    await service.close();
  }
}

/**
 * When a parent folder opens over child folders that have unmerged app-data stores (created when
 * notes inside them were opened on their own), import their reading-store and Glass layers into
 * the parent vault with the child's relative prefix and mark the child entries as merged.
 */
export async function importChildStores(parentRoot, appData) {
  if (!parentRoot || !appData) return [];
  const children = await childStoreEntries(parentRoot);
  if (!children.length) return [];
  const imported = [];
  for (const child of children) {
    await importReadingStoreFrom(parentRoot, child.storeDir, child.prefix);
    const glass = await importGlassStoreFrom(parentRoot, child.storeDir, child.prefix, appData);
    if (glass.skippedReadOnly) continue;
    await markStoreMerged(child.childRoot, parentRoot);
    imported.push({ fromVault: child.childRoot, toVault: parentRoot, prefix: child.prefix });
  }
  return imported;
}
