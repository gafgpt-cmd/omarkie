import { appendFile, mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { shapeScore } from "../shared/glass-moves.mjs";

function words(value) {
  return new Set(String(value ?? "").normalize("NFC").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean));
}

export function hasContentOverlap(oldShape, newShape) {
  const check = (leftList, rightList) => {
    const left = words((leftList ?? []).join(" "));
    const right = words((rightList ?? []).join(" "));
    if (!left.size || !right.size) return false;
    for (const item of left) if (right.has(item)) return true;
    return false;
  };
  return check(oldShape?.headings, newShape?.headings) || check(oldShape?.firstLines, newShape?.firstLines);
}

// Minimum score for offering a likely match that still requires explicit user confirmation.
export const FUZZY_OFFER_THRESHOLD = 0.45;

// Fingerprint → where a note's marks live, on this computer, never on the drive.
// Append-only: the last line for a hash wins, so a move never loses the trail.
export class GlassFinder {
  constructor({ file }) {
    if (!file) throw new Error("Glass finder needs a file.");
    this.file = file;
    this.entries = new Map();
    this.bySource = new Map();
    this.loaded = false;
  }

  sourceKey(record) {
    return `${record.root || record.vaultId}\0${record.path ?? record.noteId ?? ""}`;
  }

  isSameVault(entry, vaultId, root) {
    if (vaultId && entry.vaultId === vaultId) return true;
    if (root && entry.root && entry.root === root) return true;
    return false;
  }

  async load() {
    if (this.loaded) return this;
    this.loaded = true;
    try {
      const text = await readFile(this.file, "utf8");
      for (const line of text.split("\n")) {
        if (!line.trim()) continue;
        let record;
        try { record = JSON.parse(line); } catch { continue; }
        if (!record || record.op !== "see" || typeof record.hash !== "string" || !record.hash) continue;
        this.entries.set(record.hash, record);
        if (record.vaultId) this.bySource.set(this.sourceKey(record), record);
      }
    } catch (error) {
      if (error.code === "ENOENT") return this;
      throw error;
    }
    return this;
  }

  lookup(hash) {
    return hash ? this.entries.get(hash) ?? null : null;
  }

  lookupSource(vaultId, notePath, noteId) {
    if (vaultId && notePath) {
      const direct = this.bySource.get(`${vaultId}\0${notePath}`);
      if (direct) return direct;
    }
    for (const entry of this.bySource.values()) {
      if (vaultId && entry.vaultId !== vaultId) continue;
      if (notePath && entry.path === notePath) return entry;
      if (noteId && entry.noteId === noteId) return entry;
    }
    return null;
  }

  async remember({ hash, size, shape, vaultId, root, store, journal, noteId, title, path: notePath, mode }) {
    if (!hash || !vaultId || !store || (!noteId && !notePath)) return null;
    const effectiveNoteId = noteId ?? `reading:${notePath}`;
    const previous = this.entries.get(hash);
    if (previous
      && previous.vaultId === vaultId
      && (previous.root ?? null) === (root ?? null)
      && (previous.journal ?? null) === (journal ?? null)
      && (previous.path ?? null) === (notePath ?? null)
      && previous.noteId === effectiveNoteId
      && (!shape || JSON.stringify(previous.shape ?? null) === JSON.stringify(shape))) {
      return previous;
    }
    const record = {
      op: "see",
      hash,
      size: size ?? null,
      shape: shape ?? previous?.shape ?? null,
      vaultId,
      root: root ?? null,
      store,
      journal: journal ?? null,
      noteId: effectiveNoteId,
      title: title ?? null,
      path: notePath ?? null,
      mode: mode ?? null,
      at: new Date().toISOString(),
    };
    this.entries.set(hash, record);
    this.bySource.set(this.sourceKey(record), record);
    try {
      await mkdir(path.dirname(this.file), { recursive: true, mode: 0o700 });
      await appendFile(this.file, `${JSON.stringify(record)}\n`, { mode: 0o600 });
    } catch { /* the finder only helps; vault stores remain authoritative */ }
    return record;
  }

  hasForeign(vaultId, root = null) {
    for (const entry of this.entries.values()) if (!this.isSameVault(entry, vaultId, root)) return true;
    for (const entry of this.bySource.values()) if (!this.isSameVault(entry, vaultId, root)) return true;
    return false;
  }

  foreignSources(vaultId, root = null) {
    const result = [];
    for (const entry of this.bySource.values()) {
      if (!this.isSameVault(entry, vaultId, root)) result.push(entry);
    }
    return result;
  }

  // Entries from another vault that this computer already knows by exact content hash.
  matches(hashes, vaultId, root = null) {
    const found = new Map();
    for (const hash of hashes) {
      const entry = this.lookup(hash);
      if (!entry) continue;
      if (this.isSameVault(entry, vaultId, root)) continue;
      const key = this.sourceKey(entry);
      if (!found.has(key)) found.set(key, entry);
    }
    return [...found.values()];
  }

  // Likely matches from another vault when a note was moved out and edited (or renamed and edited).
  // Returned only as suggestions for explicit one-click confirmation; never auto-attached.
  fuzzyMatches(rows, vaultId, root = null) {
    const sources = this.foreignSources(vaultId, root).filter(entry => entry.shape);
    if (!sources.length || !rows.length) return [];
    const results = [];
    for (const row of rows) {
      if (!row?.shape) continue;
      const scored = [];
      for (const entry of sources) {
        if (!hasContentOverlap(entry.shape, row.shape)) continue;
        const score = shapeScore(entry, row);
        if (score >= FUZZY_OFFER_THRESHOLD) scored.push({ entry, score });
      }
      if (!scored.length) continue;
      scored.sort((a, b) => b.score - a.score || (a.entry.path ?? "").localeCompare(b.entry.path ?? ""));
      if (scored.length > 1 && scored[0].score === scored[1].score) continue;
      results.push({ row, entry: scored[0].entry, score: Number(scored[0].score.toFixed(3)) });
    }
    return results;
  }
}
