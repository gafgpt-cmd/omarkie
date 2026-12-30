import { createHash } from "node:crypto";
import { lstat, opendir, readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import { GlassFinder, FUZZY_OFFER_THRESHOLD, hasContentOverlap } from "./glass-finder.mjs";
import { GlassIndex } from "./glass-index.mjs";
import { inspectForeignLayers } from "./glass-service.mjs";
import { createWatcher, ignoredPath, mountInfo } from "./glass-watcher.mjs";
import { findStrandedReadingMoves, trackedReadingDocuments } from "./reading-store.mjs";
import { settleHome } from "./store-home.mjs";
import { isNotePath, noteKey, planMoves, shapeScore } from "../shared/glass-moves.mjs";


const markdown = /\.(?:md|markdown|mdown)$/i;
const image = /\.(?:png|jpe?g|gif|webp|avif|bmp|svg|heic|heif|tiff?)$/i;
const kinds = { pdf: /\.pdf$/i, audio: /\.(?:mp3|wav|ogg|m4a|flac|opus|aac)$/i, video: /\.(?:mp4|mov|webm|mkv|avi)$/i };

export function kindOf(name) {
  if (markdown.test(name)) return "note";
  if (image.test(name)) return "image";
  for (const [kind, pattern] of Object.entries(kinds)) if (pattern.test(name)) return kind;
  return "other";
}

function shapeOf(head, fileName) {
  return {
    headings: [...head.matchAll(/^#{1,6}[ \t]+(.+)$/gm)].map(match => match[1].trim().slice(0, 200)).slice(0, 50),
    firstLines: head.split(/\r?\n/).map(line => line.trim()).filter(Boolean).slice(0, 3).map(line => line.slice(0, 200)),
    fileName,
  };
}

// FAT and exFAT stamp whole seconds (2 s on FAT), so size plus an equal mtime is not proof of
// unchanged content: a same-size edit inside the stamp window keeps the old signature.
const coarseTypes = new Set(["vfat", "fat", "msdos", "umsdos", "exfat"]);
const coarseStamp = value => Number.isFinite(value) && value % 1_000 === 0;
async function coarseFilesystem(root) {
  const mount = await mountInfo(root).catch(() => null);
  return !!mount && coarseTypes.has(mount.type);
}

// One index, one watcher and one mover per open vault.
export class GlassSync {
  constructor({ service, cacheDir, appData, watcherFactory = createWatcher, indexFactory = GlassIndex, trace = () => {}, waiting = (_name, work) => work, only = () => null, onMoved = () => {} }) {
    if (!service?.root || !cacheDir || !appData) throw new Error("Glass sync needs a service, a cache folder and app data.");
    this.service = service;
    this.root = service.root;
    this.cacheDir = cacheDir;
    this.watcherFactory = watcherFactory;
    this.indexFactory = indexFactory;
    // only(): the notes a broad folder lists (home, Downloads); null walks the whole folder.
    this.only = only;
    // onMoved(paths): notes whose journals now answer to these paths; a window that loaded earlier reads again.
    this.onMoved = onMoved;
    // trace(step, ms): startup step durations for the app's debug log.
    this.trace = trace;
    // waiting(name, work): told each wait of close(), which has no time limit.
    this.waiting = waiting;
    this.finder = new GlassFinder({ file: path.join(appData, "glass-finder.jsonl") });
    this.queue = Promise.resolve();
    this.studyRevision = 0;
    this.scanning = false;
    this.scanComplete = false;
    this.total = 0;
    this.indexed = 0;
    this.unclaimed = new Map();
    this.readingTracked = new Map();
    this.readingLost = [];
    this.lost = [];
    this.offer = null;
    this.offerCandidates = [];
    this.broughtTargets = new Set();
    this.priorityPaths = new Set();
    this.noteByKey = new Map();
    this.caseInsensitive = false;
    this.indexId = null;
    this.closed = false;
    // map and find wait for the first indexed batch of the startup scan; a cold-start call never reads an empty index.
    this.firstBatch = new Promise(resolve => { this.firstBatchDone = resolve; });
  }

  async start() {
    let lap = performance.now();
    const step = name => { const now = performance.now(); this.trace(name, Math.round(now - lap)); lap = now; };
    await this.finder.load();
    this.service.finder = this.finder;
    step("finder");
    await this.rebuildNoteKeys();
    step("note-keys");
    await this.openIndex();
    step("index");
    this.unsubscribe = this.service.subscribe?.(() => this.scheduleMagnets());
    const scanFrom = performance.now();
    this.scanTask = this.scan("startup").catch(error => { this.error = error.message; this.scanComplete = true; });
    void this.scanTask.then(() => this.trace("scan", Math.round(performance.now() - scanFrom)));
    this.queue = this.scanTask;
    this.mode = null;
    this.watcher = await this.watcherFactory({ root: this.root, only: this.only, onBatch: events => this.handleBatch(events),
      onMode: mode => { this.mode = mode; this.notify(); } }).catch(error => {
      this.watcherError = error.message;
      return null;
    });
    step("watcher");
    this.service.afterInitialize = () => { void this.retarget().catch(error => { this.error = error.message; this.notify(); }); };
    return this;
  }

  effectiveVaultId() {
    return this.service.vaultId ?? `h-${createHash("sha256").update(this.root).digest("hex").slice(0, 16)}`;
  }

  indexPath() {
    return path.join(this.cacheDir, this.effectiveVaultId(), "index.db");
  }

  // A retarget swaps the database while the rest of the app keeps asking; retry once after the swap.
  async requestIndex(op, payload = {}) {
    try { return await this.index.request(op, payload); }
    catch (error) {
      if (this.closed || !/closed/i.test(error.message)) throw error;
      await this.queue.catch(() => {});
      return this.index.request(op, payload);
    }
  }

  async openIndex() {
    this.indexId = this.service.vaultId ?? null;
    this.magnetSignature = null;
    this.indexFile = this.indexPath();
    this.index = await new this.indexFactory({ file: this.indexFile }).open();
    return this.index;
  }

  async retarget() {
    if (this.closed || this.indexId === this.service.vaultId) return;
    const job = async () => {
      await this.index?.close();
      await this.openIndex();
      await this.scan("retarget");
    };
    this.queue = this.queue.then(job, job);
    return this.queue;
  }

  async rebuildNoteKeys() {
    this.noteByKey = new Map();
    for (const note of this.service.notesById.values()) {
      const key = noteKey(note.path, this.caseInsensitive);
      this.noteByKey.set(key, note);
    }
    this.noteFor = relative => this.noteByKey.get(noteKey(relative, this.caseInsensitive)) ?? null;
  }

  async noteIdFor(relative) {
    return this.noteFor(relative)?.id ?? null;
  }

  // A case-insensitive drive (exFAT, NTFS, APFS default) needs keyed matching; a probe never writes.
  async detectCase(sample) {
    if (process.platform === "darwin" || process.platform === "win32") return true;
    if (!sample) return false;
    const file = path.join(this.root, ...sample.split("/"));
    const base = path.basename(file);
    const toggled = base === base.toLowerCase() ? base.toUpperCase() : base.toLowerCase();
    if (toggled === base) return false;
    const other = path.join(path.dirname(file), toggled);
    const [left, right] = await Promise.all([stat(file).catch(() => null), stat(other).catch(() => null)]);
    return !!left && !!right && left.ino === right.ino && left.dev === right.dev;
  }

  async walk() {
    const entries = [], only = this.only();
    if (only) {
      for (const file of only) {
        const metadata = path.dirname(file) === this.root && await lstat(file).catch(() => null);
        if (metadata?.isFile()) entries.push({ path: path.basename(file), size: metadata.size, mtime: metadata.mtimeMs, kind: kindOf(file) });
      }
      return entries;
    }
    async function visit(folder, relative) {
      let directory;
      try { directory = await opendir(folder, { bufferSize: 128 }); } catch { return; }
      const batch = [];
      async function flush() {
        const readings = await Promise.all(batch.map(async ([file, name]) => {
          try {
            const metadata = await lstat(file);
            return metadata.isFile() ? { path: name, size: metadata.size, mtime: metadata.mtimeMs, kind: kindOf(name) } : null;
          } catch { return null; }
        }));
        for (const reading of readings) if (reading) entries.push(reading);
        batch.length = 0;
      }
      for await (const entry of directory) {
        const name = relative ? `${relative}/${entry.name}` : entry.name;
        if (ignoredPath(name)) continue;
        const file = path.join(folder, entry.name);
        if (entry.isDirectory()) { await visit(file, name); continue; }
        if (!entry.isFile()) continue;
        batch.push([file, name]);
        if (batch.length === 32) await flush();
      }
      if (batch.length) await flush();
    }
    await visit(this.root, "");
    return entries;
  }

  async readNote(entry, needShape = true) {
    const file = path.join(this.root, ...entry.path.split("/"));
    // A note that cannot be read (no permission, too large for one buffer) is skipped on its own;
    // rethrowing here would stop the whole vault from being indexed and its moves from being followed.
    const buffer = await readFile(file).catch(() => null);
    if (!buffer) return null;
    const hash = createHash("sha256").update(buffer).digest("hex");
    const utf16 = buffer[0] === 0xff && buffer[1] === 0xfe ? "utf-16le" : buffer[0] === 0xfe && buffer[1] === 0xff ? "utf-16be" : null;
    const utf8BOM = buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf;
    const text = utf16 ? new TextDecoder(utf16).decode(buffer) : buffer.toString("utf8", utf8BOM ? 3 : 0);
    const fileName = path.basename(entry.path);
    const shape = needShape ? shapeOf(text.slice(0, 1024 * 1024), fileName) : undefined;
    return { ...entry, size: buffer.length, hash, text, title: fileName.replace(markdown, ""), shape };
  }

  async exists(relative) {
    const file = path.join(this.root, ...relative.split("/"));
    if (this.caseInsensitive) {
      const parent = path.dirname(file);
      const wanted = path.basename(file).normalize("NFC").toLowerCase();
      const names = await readdir(parent).catch(() => null);
      return !!names?.some(name => name.normalize("NFC").toLowerCase() === wanted);
    }
    return !!(await lstat(file).catch(() => null))?.isFile();
  }

  async scan(reason = "rescan") {
    if (this.closed) return this.status();
    this.scanning = true;
    this.scanComplete = false;
    this.scanReason = reason;
    this.indexed = 0;
    this.error = null;
    try {
      const previous = new Map((await this.requestIndex("snapshot")).map(row => [row.path, row]));
      const entries = await this.walk();
      this.coarseFs = await coarseFilesystem(this.root);
      const sample = entries.find(entry => entry.kind === "note")?.path;
      this.caseInsensitive = await this.detectCase(sample);
      await this.rebuildNoteKeys();
      this.total = entries.length;
      let indexed = 0;
      const tracked = this.service.currentNotes();
      const seen = new Set();
      const readings = [];
      let batch = [];
      const flush = async () => {
        if (!batch.length) return;
        await this.requestIndex("files", { files: batch });
        indexed += batch.length;
        this.indexed = indexed;
        this.firstBatchDone();
        batch = [];
      };
      const caseFold = relative => noteKey(relative, this.caseInsensitive);
      for (let start = 0; start < entries.length; start += 256) {
        if (this.closed) return this.status();
        const chunk = entries.slice(start, start + 256);
        await Promise.all(chunk.map(async entry => {
          seen.add(entry.path);
          const prior = previous.get(entry.path);
          const noteId = this.noteFor(entry.path)?.id ?? null;
          if (entry.kind === "note") {
            if (prior?.hash && prior.size === entry.size && prior.mtime === entry.mtime
              && !this.coarseFs && !coarseStamp(entry.mtime)) {
              if (prior.note_id !== noteId) batch.push({ ...entry, noteId });
              return;
            }
            const reading = await this.readNote(entry, tracked.length > 0);
            if (!reading) return;
            reading.noteId = noteId;
            if (tracked.length) readings.push(reading);
            batch.push(reading);
            return;
          }
          batch.push({ ...entry, noteId: null });
        }));
        await flush();
      }
      await flush();

      const stale = [...previous.keys()].filter(file => !seen.has(file));
      if (stale.length) await this.requestIndex("remove", { paths: stale });

      for (const reading of readings) {
        const note = this.noteFor(reading.path);
        if (!note || this.service.readOnly) continue;
        if (note.fingerprint?.hash === reading.hash && note.fingerprint?.size === reading.size) continue;
        await this.service.refreshFingerprint(note, { hash: reading.hash, size: reading.size, shape: reading.shape }, reading.path)
          .catch(error => { this.error = error.message; });
      }

      // Track reading-store-only notes in memory so external moves use Glass's single move planner
      // without writing notes.jsonl for notes that have never been on Glass.
      const noteDiskPaths = entries.filter(entry => entry.kind === "note").map(entry => entry.path);
      const diskByFold = new Map(noteDiskPaths.map(file => [caseFold(file), file]));
      const readingsByPathInitial = new Map(readings.map(reading => [reading.path, reading]));
      let readingDocs = await trackedReadingDocuments(this.root);
      const activeReadingFolds = new Set(readingDocs.map(item => caseFold(item.document)));
      for (const rel of [...this.readingTracked.keys()]) {
        if (this.noteFor(rel) || (!activeReadingFolds.has(caseFold(rel)) && diskByFold.has(caseFold(rel)))) {
          this.readingTracked.delete(rel);
        }
      }
      for (const item of readingDocs) {
        const actual = diskByFold.get(caseFold(item.document));
        if (!actual || this.noteFor(actual)) continue;
        const fresh = readingsByPathInitial.get(actual);
        if (fresh) {
          this.readingTracked.set(actual, { id: `reading:${actual}`, path: actual,
            fingerprint: { hash: fresh.hash, size: fresh.size, shape: fresh.shape } });
          await this.rememberReadingEntry(actual, fresh);
        } else if (!this.readingTracked.has(actual)) {
          const reading = await this.readNote({ path: actual }, true);
          if (reading) {
            this.readingTracked.set(actual, { id: `reading:${actual}`, path: actual,
              fingerprint: { hash: reading.hash, size: reading.size, shape: reading.shape } });
            await this.rememberReadingEntry(actual, reading);
          }
        }
      }
      // Ensure existing Glass notes are remembered with root and shape for cross-folder recovery.
      const currentTracked = this.service.currentNotes();
      for (const note of currentTracked) {
        if (!note.fingerprint?.hash) continue;
        const existingFinder = this.finder.lookup(note.fingerprint.hash);
        if (!existingFinder || !existingFinder.root || !existingFinder.shape) {
          await this.service.rememberNote(note, note.path);
        }
      }
      const readingEntries = [...this.readingTracked.values()];
      const allTracked = [...currentTracked, ...readingEntries];

      // A case-insensitive drive folds `Kerma.md` and `kerma.md` onto one file: follow the spelling
      // the drive now reports, so the stored path can never go stale after a case-only rename.
      if (this.caseInsensitive) {
        const folded = new Map([...seen].map(pathName => [caseFold(pathName), pathName]));
        const caseMoves = [];
        for (const note of currentTracked) {
          if (seen.has(note.path)) continue;
          const actual = folded.get(caseFold(note.path));
          if (!actual || actual === note.path) continue;
          if (!this.service.readOnly) {
            const fromPath = note.path;
            await this.service.recordMove(note, actual).catch(error => { this.error = error.message; });
            caseMoves.push({ from: fromPath, to: actual });
          }
        }
        if (currentTracked.length) await this.rebuildNoteKeys();
        if (caseMoves.length) await this.onMoved(caseMoves.map(item => item.to), { moves: caseMoves, folders: [] });
      }
      // Paths are matched by their NFC key even on a case-sensitive drive: a name the disk hands back
      // decomposed is still the tracked note, not a lost one.
      const present = allTracked.length ? new Set([...seen].map(caseFold)) : seen;
      const missingNotes = allTracked.filter(note => !present.has(caseFold(note.path)));
      this.lost = [];
      this.readingLost = [];
      if (missingNotes.length) {
        const readingsByPath = new Map(readings.map(reading => [reading.path, reading]));
        // Also read untracked notes already cached in index.db whose hash or filename could pair
        // with a missing note, so an earlier index pass never hides a move destination from planMoves.
        const missingHashes = new Set(missingNotes.map(note => note.fingerprint?.hash).filter(Boolean));
        const missingNames = new Set(missingNotes.map(note => noteKey(path.basename(note.path), true)));
        for (const entry of entries) {
          if (entry.kind !== "note" || readingsByPath.has(entry.path) || this.noteFor(entry.path) || this.readingTracked.has(entry.path)) continue;
          const prior = previous.get(entry.path);
          if (!missingHashes.has(prior?.hash) && !missingNames.has(noteKey(path.basename(entry.path), true))) continue;
          const reading = await this.readNote(entry, true);
          if (reading) {
            readingsByPath.set(reading.path, reading);
            readings.push(reading);
          }
        }
        const caseOnly = [];
        const added = readings.filter(reading => !this.noteFor(reading.path) && !this.readingTracked.has(reading.path));
        const missing = [];
        for (const note of missingNotes) {
          const match = !note.id.startsWith("reading:") && added.find(reading => caseFold(reading.path) === caseFold(note.path));
          if (!match) {
            missing.push({ ...note, hash: note.fingerprint?.hash, size: note.fingerprint?.size, shape: note.fingerprint?.shape });
            continue;
          }
          caseOnly.push({ note, match });
          readingsByPath.delete(match.path);
        }
        // The plan sees every tracked path: a folder some notes stayed in is not a renamed folder.
        const plan = planMoves({ missing, added: added.filter(reading => readingsByPath.has(reading.path)),
          tracked: allTracked.map(note => note.path), caseInsensitive: this.caseInsensitive });
        await this.applyCaseOnly(caseOnly, readingsByPath);
        await this.applyPlan(plan, readingsByPath);
        this.lost = plan.lost.filter(item => !item.id.startsWith("reading:"))
          .map(item => ({ ...item, title: this.service.notesById.get(item.id)?.title ?? null }));
        this.readingLost = plan.lost.filter(item => item.id.startsWith("reading:"))
          .map(item => this.readingTracked.get(item.path))
          .filter(Boolean);
      }
      // Reattach reading-store marks left stranded at an old path by an earlier move when the
      // destination can be matched with certainty (via notes.jsonl move history or unique anchors).
      readingDocs = await trackedReadingDocuments(this.root);
      if (readingDocs.length) {
        const stranded = await findStrandedReadingMoves({
          documents: readingDocs,
          diskPaths: noteDiskPaths,
          readText: async rel => (await this.readNote({ path: rel }, false))?.text ?? null,
          historyMap: this.service.historicalPathMap?.() ?? new Map(),
          caseInsensitive: this.caseInsensitive,
        });
        if (stranded.length) {
          for (const item of stranded) {
            await this.trackReadingNote(item.to).catch(() => {});
          }
          await this.onMoved(stranded.map(item => item.to), { moves: stranded, folders: [] });
        }
        // Any reading-store document still missing from disk (e.g. renamed+edited while closed)
        // stays in readingLost with any shape remembered by the finder for one-click confirmation.
        const reattached = new Set(stranded.map(item => caseFold(item.from)));
        const lostPaths = new Set([...this.lost.map(item => caseFold(item.path)), ...this.readingLost.map(item => caseFold(item.path))]);
        for (const doc of readingDocs) {
          const docFold = caseFold(doc.document);
          if (diskByFold.has(docFold) || reattached.has(docFold) || lostPaths.has(docFold)) continue;
          const remembered = this.finder.lookupSource(this.effectiveVaultId(), doc.document);
          if (remembered?.shape) {
            this.readingLost.push({
              id: `reading:${doc.document}`,
              path: doc.document,
              title: remembered.title ?? path.basename(doc.document).replace(markdown, ""),
              fingerprint: { hash: remembered.hash, size: remembered.size, shape: remembered.shape },
            });
          }
        }
      }
      await this.publishNotes();
      await this.publishMagnets();
      this.unclaimed.clear();
      await this.updateOffer();
      this.scanComplete = true;
      this.scanAt = Date.now();
      this.error = null;
    } catch (error) {
      this.error = error.message;
      this.scanComplete = true;
    } finally {
      this.scanning = false;
      this.studyRevision++;
      this.firstBatchDone();
      this.notify();
    }
    return this.status();
  }

  async rememberReadingEntry(relative, reading) {
    if (!this.finder || !relative || !reading?.hash) return;
    const store = this.service.storeDir ?? await settleHome(this.root);
    const mode = this.service.mode ?? (store === path.join(this.root, ".omarkie") ? "inside" : "outside");
    await this.finder.remember({
      hash: reading.hash,
      size: reading.size,
      shape: reading.shape ?? null,
      vaultId: this.effectiveVaultId(),
      root: this.root,
      store,
      journal: null,
      noteId: `reading:${relative}`,
      title: reading.title ?? path.basename(relative).replace(markdown, ""),
      path: relative,
      mode,
    }).catch(() => {});
  }

  async trackReadingNote(relative) {
    if (!relative || this.closed) return;
    const reading = await this.readNote({ path: relative }, true);
    if (!reading) return;
    if (!this.noteFor(relative)) {
      this.readingTracked.set(relative, { id: `reading:${relative}`, path: relative,
        fingerprint: { hash: reading.hash, size: reading.size, shape: reading.shape } });
      await this.rememberReadingEntry(relative, reading);
    }
  }

  // The app's own rename or move names both ends, so the journals follow before the window reads the new path;
  // waiting for the watcher would let a new mark start a second record there.
  async moved(from, to) {
    if (this.closed || this.service.readOnly) return;
    const [source, target] = [from, to].map(file => path.relative(this.root, file).split(path.sep).join("/"));
    if (this.readingTracked.has(source)) {
      const entry = this.readingTracked.get(source);
      this.readingTracked.delete(source);
      if (isNotePath(target)) this.readingTracked.set(target, { ...entry, id: `reading:${target}`, path: target });
    } else {
      for (const [rel, entry] of [...this.readingTracked.entries()]) {
        if (!rel.startsWith(`${source}/`)) continue;
        const nextRel = `${target}${rel.slice(source.length)}`;
        this.readingTracked.delete(rel);
        this.readingTracked.set(nextRel, { ...entry, id: `reading:${nextRel}`, path: nextRel });
      }
    }
    await this.rebuildNoteKeys();
    const note = this.noteFor(source);
    if (note) {
      if (!isNotePath(target)) return;
      await this.service.recordMove(note, target);
    } else if (this.service.currentNotes().some(item => item.path.startsWith(`${source}/`))) {
      await this.service.recordFolder(source, target);
    } else return;
    await this.rebuildNoteKeys();
    await this.publishNotes();
    await this.publishMagnets();
  }

  async applyCaseOnly(pairs, readingsByPath) {
    const moves = [];
    for (const { note, match } of pairs) {
      readingsByPath.delete(match.path);
      if (this.service.readOnly) continue;
      const fromPath = note.path;
      await this.service.recordMove(note, match.path, { fingerprint: { hash: match.hash, size: match.size, shape: match.shape } })
        .catch(error => { this.error = error.message; });
      moves.push({ from: fromPath, to: match.path });
    }
    if (pairs.length) {
      await this.rebuildNoteKeys();
      if (moves.length) await this.onMoved(moves.map(item => item.to), { moves, folders: [] });
    }
  }

  async applyPlan(plan, readingsByPath) {
    let changed = false;
    let glassChanged = false;
    for (const folder of plan.folders) {
      const hasGlass = this.service.currentNotes().some(item => item.path === folder.from || item.path.startsWith(`${folder.from}/`));
      if (hasGlass && !this.service.readOnly) {
        await this.service.recordFolder(folder.from, folder.to).catch(error => { this.error = error.message; });
        glassChanged = true;
      }
      for (const [rel, entry] of [...this.readingTracked.entries()]) {
        if (rel !== folder.from && !rel.startsWith(`${folder.from}/`)) continue;
        const nextRel = `${folder.to}${rel.slice(folder.from.length)}`;
        this.readingTracked.delete(rel);
        this.readingTracked.set(nextRel, { ...entry, id: `reading:${nextRel}`, path: nextRel });
      }
      changed = true;
    }
    const applied = [];
    for (const move of plan.moves) {
      const reading = readingsByPath.get(move.to);
      if (!reading) continue;
      if (move.id.startsWith("reading:")) {
        if (!this.readingTracked.has(move.from)) continue;
        this.readingTracked.delete(move.from);
        this.readingTracked.set(move.to, { id: `reading:${move.to}`, path: move.to,
          fingerprint: { hash: reading.hash, size: reading.size, shape: reading.shape } });
        readingsByPath.delete(move.to);
        applied.push({ id: move.id, from: move.from, to: move.to, confidence: move.confidence });
        changed = true;
        continue;
      }
      const note = this.service.notesById.get(move.id);
      if (!note) continue;
      if (!this.service.readOnly) {
        await this.service.recordMove(note, move.to, { fingerprint: { hash: reading.hash, size: reading.size, shape: reading.shape } })
          .catch(error => { this.error = error.message; });
        glassChanged = true;
      }
      readingsByPath.delete(move.to);
      applied.push({ id: move.id, from: move.from, to: move.to, confidence: move.confidence });
      changed = true;
    }
    if (changed) {
      if (glassChanged) await this.rebuildNoteKeys();
      const paths = [...new Set([
        ...this.service.currentNotes().map(note => note.path)
          .filter(file => applied.some(move => move.to === file) || plan.folders.some(folder => file.startsWith(`${folder.to}/`))),
        ...applied.map(move => move.to),
        ...[...this.readingTracked.keys()].filter(file => plan.folders.some(folder => file.startsWith(`${folder.to}/`))),
      ])];
      if (!this.service.readOnly && (paths.length || applied.length || plan.folders.length)) {
        await this.onMoved(paths, {
          moves: applied.map(({ from, to }) => ({ from, to })),
          folders: plan.folders.map(({ from, to }) => ({ from, to })),
        });
      }
    }
    this.lastPlan = { folders: plan.folders, moves: applied, lost: plan.lost.length, unmatched: plan.unmatched.length };
    return this.lastPlan;
  }

  async publishNotes() {
    await this.requestIndex("notes", { notes: this.service.currentNotes().map(note => ({ id: note.id, path: note.path,
      title: note.title, fingerprint: note.fingerprint ?? null })) });
  }

  scheduleMagnets() {
    if (this.magnetTimer) clearTimeout(this.magnetTimer);
    this.magnetTimer = setTimeout(() => {
      this.magnetTimer = null;
      const publish = async () => {
        if (this.closed) return;
        try { await this.publishMagnets(); }
        catch (error) {
          if (this.closed || this.error === error.message) return;
          this.error = error.message;
          this.notify();
        }
      };
      this.queue = this.queue.then(publish, publish);
    }, 250);
    this.magnetTimer.unref?.();
  }

  async publishMagnets() {
    const magnets = await this.service.magnetsForIndex().catch(() => []);
    const signature = magnets.map(magnet => `${magnet.id}:${magnet.text}:${magnet.noteId}`).join("\n");
    if (signature === this.magnetSignature) return;
    await this.requestIndex("magnets", { magnets });
    this.magnetSignature = signature;
  }

  async updateOffer() {
    const myVaultId = this.effectiveVaultId();
    const hasForeign = this.finder.hasForeign(myVaultId, this.root);
    const hasLost = this.lost.length > 0 || this.readingLost.length > 0;
    if (!hasForeign && !hasLost) {
      this.offer = null;
      this.offerCandidates = [];
      return;
    }
    try {
      const rows = (await this.requestIndex("snapshot")).filter(row => row.kind === "note" && row.hash);
      const candidates = [];
      const exactMatchedPaths = new Set();

      // 1. Exact content-hash matches from another folder/vault (Case 4a, 4b, highlights-only).
      if (hasForeign) {
        const seenExact = new Set();
        for (const row of rows) {
          if (this.broughtTargets.has(row.path)) continue;
          const entry = this.finder.lookup(row.hash);
          if (!entry || this.finder.isSameVault(entry, myVaultId, this.root)) continue;
          const key = `${row.path}\0${this.finder.sourceKey(entry)}`;
          if (seenExact.has(key)) continue;
          seenExact.add(key);
          exactMatchedPaths.add(row.path);
          candidates.push({ row, entry, fuzzy: false, sameVault: false, score: 1 });
        }
      }

      // 2. Fuzzy shape matches for moved-out+edited (Case 5c) and renamed+edited inside vault (Case 5b).
      // Bounded disk reads: only untracked notes that are prioritized, match a candidate filename, or in small vaults (<=200 notes).
      const foreignSources = hasForeign ? this.finder.foreignSources(myVaultId, this.root).filter(entry => entry.shape) : [];
      const lostSources = [];
      if (hasLost) {
        const storeDir = this.service.storeDir ?? await settleHome(this.root);
        const mode = this.service.mode ?? (storeDir === path.join(this.root, ".omarkie") ? "inside" : "outside");
        for (const lost of this.lost) {
          const note = this.service.notesById.get(lost.id);
          if (!note?.fingerprint?.shape) continue;
          const journalFile = this.service.journals.get(note.id);
          lostSources.push({
            vaultId: myVaultId,
            root: this.root,
            store: storeDir,
            mode,
            journal: journalFile ? path.relative(storeDir, journalFile).split(path.sep).join("/") : null,
            noteId: note.id,
            title: note.title ?? path.basename(note.path).replace(markdown, ""),
            path: note.path,
            hash: note.fingerprint.hash ?? "",
            size: note.fingerprint.size ?? null,
            shape: note.fingerprint.shape,
            sameVault: true,
          });
        }
        for (const lost of this.readingLost) {
          if (!lost?.fingerprint?.shape) continue;
          lostSources.push({
            vaultId: myVaultId,
            root: this.root,
            store: storeDir,
            mode,
            journal: null,
            noteId: lost.id,
            title: lost.title ?? path.basename(lost.path).replace(markdown, ""),
            path: lost.path,
            hash: lost.fingerprint.hash ?? "",
            size: lost.fingerprint.size ?? null,
            shape: lost.fingerprint.shape,
            sameVault: true,
          });
        }
      }

      if (foreignSources.length > 0 || lostSources.length > 0) {
        const wantedNames = new Set([
          ...foreignSources.map(entry => noteKey(entry.shape?.fileName ?? path.basename(entry.path ?? ""), true)),
          ...lostSources.map(entry => noteKey(entry.shape?.fileName ?? path.basename(entry.path ?? ""), true)),
        ].filter(Boolean));
        const untrackedRows = rows.filter(row =>
          !exactMatchedPaths.has(row.path)
          && !this.broughtTargets.has(row.path)
          && !this.noteFor(row.path)
          && (this.lost.length > 0 || !this.readingTracked.has(row.path)));
        const smallVault = rows.length <= 200;
        const shapedRows = [];
        for (const row of untrackedRows) {
          const nameKey = noteKey(path.basename(row.path), true);
          if (!smallVault && !this.priorityPaths.has(row.path) && !wantedNames.has(nameKey)) continue;
          const reading = await this.readNote(row, true);
          if (reading?.shape) shapedRows.push(reading);
        }

        // Same-vault lost fuzzy matches (Case 5b: renamed + edited inside vault).
        const sameVaultMatched = new Set();
        if (lostSources.length > 0 && shapedRows.length > 0) {
          for (const row of shapedRows) {
            const scored = [];
            for (const entry of lostSources) {
              if (!hasContentOverlap(entry.shape, row.shape)) continue;
              const score = shapeScore(entry, row);
              if (score >= FUZZY_OFFER_THRESHOLD) scored.push({ entry, score });
            }
            if (!scored.length) continue;
            scored.sort((a, b) => b.score - a.score || (a.entry.path ?? "").localeCompare(b.entry.path ?? ""));
            if (scored.length > 1 && scored[0].score === scored[1].score) continue;
            sameVaultMatched.add(row.path);
            candidates.push({ row, entry: scored[0].entry, fuzzy: true, sameVault: true, score: Number(scored[0].score.toFixed(3)) });
          }
        }

        // Cross-vault fuzzy matches (Case 5c: moved outside + edited).
        if (foreignSources.length > 0 && shapedRows.length > 0) {
          const remainingRows = shapedRows.filter(row => !sameVaultMatched.has(row.path));
          for (const match of this.finder.fuzzyMatches(remainingRows, myVaultId, this.root)) {
            candidates.push({ row: match.row, entry: match.entry, fuzzy: true, sameVault: false, score: match.score });
          }
        }
      }

      // Inspect source layers (read-only) so the UI can describe in plain words what will be brought.
      const resolved = [];
      for (const candidate of candidates.slice(0, 50)) {
        const inspected = await inspectForeignLayers(candidate.entry).catch(() => ({ layers: {}, any: false }));
        if (!inspected.any) continue;
        resolved.push({ ...candidate, layers: inspected.layers });
      }

      this.offerCandidates = resolved;
      this.offer = resolved.length ? {
        count: resolved.length,
        vaults: [...new Set(resolved.map(item => item.entry.vaultId))],
        notes: resolved.map(item => ({
          id: item.entry.noteId,
          title: item.entry.title ?? path.basename(item.entry.path ?? item.row.path).replace(markdown, ""),
          path: item.row.path,
          hash: item.row.hash,
          from: item.entry.vaultId,
          sourcePath: item.entry.path ?? null,
          sourceRoot: item.entry.root ?? null,
          sourceFolder: item.entry.root ? path.basename(item.entry.root) : null,
          sameVault: item.sameVault === true,
          fuzzy: item.fuzzy === true,
          layers: item.layers,
        })),
      } : null;
    } catch {
      this.offer = null;
      this.offerCandidates = [];
    }
  }

  // Watcher batches are serialized behind the running scan so a trickle never races a full pass.
  handleBatch(events) {
    const job = () => this.applyEvents(events);
    this.queue = this.queue.then(job, job);
    return this.queue;
  }

  async applyEvents(events) {
    if (this.closed) return;
    // A sync client dropping a journal copy is an event the note watcher can never see.
    const absorbed = await this.service.absorbConflictCopies().catch(error => { this.error = error.message; return null; });
    let full = false;
    const removed = new Set();
    const readings = [];
    const files = [];
    for (const event of events) {
      const relative = event.path;
      if (!relative || ignoredPath(relative)) continue;
      const file = path.join(this.root, ...relative.split("/"));
      const metadata = await lstat(file).catch(() => null);
      if (!metadata) {
        removed.add(relative);
        // A disappeared folder has no markdown suffix; rescan so its children leave the index too.
        if (!this.noteFor(relative) && !isNotePath(relative)) full = true;
        continue;
      }
      if (metadata.isSymbolicLink()) continue;
      if (metadata.isDirectory()) { full = true; continue; }
      if (!metadata.isFile()) continue;
      const kind = kindOf(relative);
      if (kind === "note") {
        const reading = await this.readNote({ path: relative, size: metadata.size, mtime: metadata.mtimeMs, kind });
        if (!reading) { removed.add(relative); continue; }
        const note = this.noteFor(relative);
        if (!note) {
          if (this.readingTracked.has(relative)) {
            this.readingTracked.set(relative, { id: `reading:${relative}`, path: relative,
              fingerprint: { hash: reading.hash, size: reading.size, shape: reading.shape } });
            await this.rememberReadingEntry(relative, reading);
            files.push(reading);
            continue;
          }
          this.unclaimed.set(relative, reading); readings.push(reading); files.push(reading); continue;
        }
        const same = note.fingerprint?.hash === reading.hash && note.fingerprint?.size === reading.size;
        if (!same && !this.service.readOnly) {
          await this.service.refreshFingerprint(note, { hash: reading.hash, size: reading.size, shape: reading.shape }, relative)
            .catch(error => { this.error = error.message; });
        }
        files.push({ ...reading, noteId: note.id });
      } else files.push({ path: relative, kind, size: metadata.size, mtime: metadata.mtimeMs, noteId: null });
    }
    if (full) return this.scan("directory-change");
    if (files.length) await this.requestIndex("files", { files });
    if (removed.size) await this.requestIndex("remove", { paths: [...removed] });
    const status = await this.reconcile({ removed, readings });
    if (absorbed?.lines) {
      await this.publishNotes();
      await this.publishMagnets();
    }
    if (files.some(file => file.kind === "note") || [...removed].some(isNotePath)) {
      this.studyRevision++;
      this.notify();
    }
    return status;
  }

  async reconcile({ removed, readings }) {
    await this.rebuildNoteKeys();
    const candidates = new Set();
    for (const relative of removed) {
      const note = this.noteFor(relative);
      if (note) candidates.add(note.id);
      for (const item of this.service.notesById.values())
        if (item.path.startsWith(`${relative}/`)) candidates.add(item.id);
    }
    for (const lost of this.lost) {
      if (lost?.id) candidates.add(lost.id);
    }
    const missingNotes = [];
    for (const id of candidates) {
      const note = this.service.notesById.get(id);
      if (!note) continue;
      if (!await this.exists(note.path)) missingNotes.push({ ...note, hash: note.fingerprint?.hash,
        size: note.fingerprint?.size, shape: note.fingerprint?.shape });
    }
    const readingCandidates = new Set();
    for (const relative of removed) {
      if (this.readingTracked.has(relative)) readingCandidates.add(relative);
      for (const rel of this.readingTracked.keys()) {
        if (rel.startsWith(`${relative}/`)) readingCandidates.add(rel);
      }
    }
    for (const lost of this.readingLost) {
      if (lost?.path) readingCandidates.add(lost.path);
    }
    for (const rel of readingCandidates) {
      const entry = this.readingTracked.get(rel) ?? this.readingLost.find(item => item.path === rel);
      if (entry && !await this.exists(rel)) {
        missingNotes.push({ ...entry, hash: entry.fingerprint?.hash,
          size: entry.fingerprint?.size, shape: entry.fingerprint?.shape });
      }
    }
    for (const reading of readings) this.unclaimed.set(reading.path, reading);
    for (const relative of this.unclaimed.keys()) if (!await this.exists(relative)) this.unclaimed.delete(relative);
    const added = [...this.unclaimed.values()].filter(reading => !this.noteFor(reading.path) && !this.readingTracked.has(reading.path));
    if (!missingNotes.length && !added.length) return this.status();

    const plan = planMoves({ missing: missingNotes, added,
      tracked: [...[...this.service.notesById.values()].map(note => note.path), ...this.readingTracked.keys()],
      caseInsensitive: this.caseInsensitive });
    await this.applyPlan(plan, this.unclaimed);
    if (plan.folders.length || plan.moves.length) {
      for (const folder of plan.folders)
        for (const pathName of [...this.unclaimed.keys()]) if (pathName.startsWith(`${folder.to}/`)) this.unclaimed.delete(pathName);
      await this.publishNotes();
      await this.publishMagnets();
      this.lost = this.lost.filter(item =>
        !plan.moves.some(move => move.id === item.id)
        && !plan.folders.some(folder => item.path === folder.from || item.path.startsWith(`${folder.from}/`))
        && this.service.notesById.has(item.id));
      this.readingLost = this.readingLost.filter(item =>
        !plan.moves.some(move => move.from === item.path)
        && !plan.folders.some(folder => item.path === folder.from || item.path.startsWith(`${folder.from}/`)));
    }
    const lostGlass = plan.lost.filter(item => !item.id.startsWith("reading:"));
    if (lostGlass.length) this.lost = lostGlass.map(item => ({ ...item, title: this.service.notesById.get(item.id)?.title ?? null }));
    else if (missingNotes.some(item => !item.id.startsWith("reading:"))) this.lost = [];
    const lostReading = plan.lost.filter(item => item.id.startsWith("reading:"));
    if (lostReading.length) {
      this.readingLost = lostReading
        .map(item => this.readingTracked.get(item.path) ?? this.readingLost.find(existing => existing.path === item.path))
        .filter(Boolean);
    } else if (missingNotes.some(item => item.id.startsWith("reading:"))) {
      this.readingLost = [];
    }
    if (this.unclaimed.size > 5_000) this.unclaimed = new Map([...this.unclaimed].slice(-5_000));
    await this.updateOffer();
    this.notify();
    return this.status();
  }

  async focus() {
    if (this.closed) return this.status();
    // Native watches cover local drives; a poll or a dead watcher needs a catch-up pass when the
    // window returns. Either way a sync client writes journals under `.omarkie`, which no note
    // watcher can see, so the glass index catches up on focus too.
    const job = async () => {
      const absorbed = await this.service.absorbConflictCopies().catch(error => { this.error = error.message; return null; });
      await this.publishMagnets().catch(error => { this.error = error.message; });
      if (absorbed?.lines) await this.publishNotes();
      if (this.mode === "polling" || this.watcherError) return this.scan("focus");
      return this.status();
    };
    this.queue = this.queue.then(job, job);
    return this.queue;
  }

  async reindex() {
    return this.focus();
  }

  // The note on screen should be searchable before the rest of a 50,000-note vault.
  async prioritize(file) {
    if (this.closed || !file || !this.index) return null;
    const relative = path.relative(this.root, file).split(path.sep).join("/");
    if (!relative || relative.startsWith("..") || ignoredPath(relative) || !isNotePath(relative)) return null;
    this.priorityPaths.add(relative);
    if (this.priorityPaths.size > 20) {
      const oldest = this.priorityPaths.values().next().value;
      this.priorityPaths.delete(oldest);
    }
    if (await this.requestIndex("file", { path: relative })) {
      if (this.scanComplete && !this.offerCandidates.some(item => item.row.path === relative)) {
        await this.updateOffer();
        this.notify();
      }
      return null;
    }
    const metadata = await lstat(file).catch(() => null);
    if (!metadata?.isFile()) return null;
    const reading = await this.readNote({ path: relative, size: metadata.size, mtime: metadata.mtimeMs, kind: "note" });
    if (!reading) return null;
    reading.noteId = this.noteFor(relative)?.id ?? null;
    await this.requestIndex("files", { files: [reading] });
    await this.rebuildNoteKeys();
    return reading.path;
  }

  async map() {
    if (this.scanning) await this.firstBatch;
    const base = await this.requestIndex("map");
    const startup = !this.scanComplete && this.scanning;
    return { vault: this.root, vaultId: this.service.vaultId ?? null, index: this.indexFile, rebuilt: false,
      ...base,
      unindexed: Math.max(0, this.total - this.indexed) + this.unclaimed.size,
      indexing: startup, scanComplete: this.scanComplete, scanReason: this.scanReason ?? null,
      lost: this.lost, bring: this.offer, watcher: this.mode, error: this.error ?? null };
  }

  async find(request) {
    const query = String(request.query ?? request.text ?? "").trim();
    if (!query) throw new Error("A search query is required.");
    const limit = Number(request.limit) > 0 ? Number(request.limit) : 20;
    if (this.scanning) await this.firstBatch;
    const results = await this.requestIndex("find", { query, limit });
    return { query, count: results.length, results };
  }

  async cite(query) {
    if (this.scanning) await this.firstBatch;
    return this.requestIndex("cite", { query });
  }

  async concepts(request) {
    if (this.scanning) await this.scanTask;
    return this.requestIndex("concepts", { term: request.term });
  }

  async studySections(after) {
    await this.scanTask;
    if (this.error) throw new Error(this.error);
    return this.requestIndex("study-sections", { after });
  }

  async finder() {
    await this.updateOffer();
    return { offer: this.offer, lost: this.lost };
  }

  bring(request) {
    const job = () => this.bringNow(request);
    this.queue = this.queue.then(job, job);
    return this.queue;
  }

  async bringNow(request) {
    if (!this.offerCandidates.length) await this.updateOffer();
    if (!this.offer || !this.offerCandidates.length) return { brought: [], skipped: [], offer: null };
    const wanted = request?.note ? String(request.note) : null;
    const confirm = request?.confirm && typeof request.confirm === "object" ? request.confirm : null;
    const candidates = [];

    if (confirm) {
      // Explicit one-click confirmation for a fuzzy (or specific) match: only bring that exact pair.
      const match = this.offerCandidates.find(item =>
        (!wanted || item.row.path === wanted)
        && (!confirm.sourceVaultId || item.entry.vaultId === confirm.sourceVaultId)
        && (!confirm.sourcePath || item.entry.path === confirm.sourcePath)
        && (!confirm.sourceNoteId || item.entry.noteId === confirm.sourceNoteId));
      if (match) candidates.push(match);
    } else {
      // Without explicit confirmation, bring only exact content-hash matches; never attach a guess.
      for (const item of this.offerCandidates) {
        if (item.fuzzy) continue;
        if (wanted && item.row.path !== wanted) continue;
        candidates.push(item);
      }
    }

    const brought = [], skipped = [];
    for (const { row, entry, sameVault } of candidates) {
      try {
        const result = await this.service.attachForeign(row.path, entry);
        brought.push(result);
        this.broughtTargets.add(row.path);
        if (result.reading > 0 && !this.noteFor(row.path)) {
          await this.trackReadingNote(row.path).catch(() => {});
        }
        if (sameVault) {
          this.lost = this.lost.filter(item => item.id !== entry.noteId && item.path !== entry.path);
          this.readingLost = this.readingLost.filter(item => item.id !== entry.noteId && item.path !== entry.path);
        }
      } catch (error) { skipped.push({ path: row.path, reason: error.message }); }
    }
    if (brought.length) {
      await this.rebuildNoteKeys();
      await this.publishNotes();
      await this.publishMagnets();
    }
    await this.updateOffer();
    this.notify();
    return { brought, skipped, offer: this.offer };
  }

  status() {
    return { indexFile: this.indexFile ?? null, indexing: this.scanning, scanComplete: this.scanComplete,
      indexed: this.indexed, total: this.total, watcher: this.mode ?? null, lost: this.lost.length,
      bring: this.offer?.count ?? 0, caseInsensitive: this.caseInsensitive, error: this.error ?? null, studyRevision: this.studyRevision };
  }

  notify() {
    this.service.indexStatus = this.status();
    this.service.lost = this.lost;
    this.service.offer = this.offer;
    this.service.notify();
  }

  async whenIdle() {
    await this.queue.catch(() => {});
    return this.status();
  }

  async close() {
    if (this.closed) return;
    this.closed = true;
    if (this.magnetTimer) clearTimeout(this.magnetTimer);
    this.magnetTimer = null;
    this.unsubscribe?.();
    this.service.finder = null;
    this.service.afterInitialize = null;
    await Promise.resolve(this.waiting("file watcher", this.watcher?.close())).catch(() => {});
    await this.waiting("index queue", this.queue).catch(() => {});
    await this.waiting("index worker", this.index?.close())?.catch(() => {});
  }
}
