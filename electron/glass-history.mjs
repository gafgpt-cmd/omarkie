import { isDeepStrictEqual } from "node:util";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { replayJournalText } from "../shared/glass-core.mjs";

const writes = new Set(["add", "set", "delete", "restore", "asset-display", "clip-save", "voice-memo", "voice-lecture",
  "layer", "bring", "merge-accept", "flatten-accept", "merge-undo", "lift-up", "swap-apply", "swap-restore", "swap-propose", "swap-dismiss", "canvas-save", "study-up", "study-find"]);
export const HISTORY_DEPTH = 100;
const HISTORY_BYTES = 64 * 1024 * 1024;
const entryBytes = entry => entry.events.reduce((sum, event) =>
  sum + (Buffer.isBuffer(event.forward) ? event.forward.length : 0) + (Buffer.isBuffer(event.inverse) ? event.inverse.length : 0), 0);
export const recordsHistory = input => writes.has(input.action) && !(input.action === "study-find" && input.preview === true) || input.action === "board" && input.mode !== "load" || input.action === "card" && input.mode === "page";

export class GlassHistory {
  constructor(service) {
    this.service = service;
    this.stacks = new Map();
    this.active = null;
    this.lastEntry = null;
  }

  stack(noteId) {
    let stack = this.stacks.get(noteId);
    if (!stack) { stack = { undo: [], redo: [] }; this.stacks.set(noteId, stack); }
    return stack;
  }

  state(name) {
    const note = this.service.notesByPath.get(name);
    const stack = note && this.stacks.get(note.id);
    const undoDepth = stack?.undo.length ?? 0, redoDepth = stack?.redo.length ?? 0;
    return { canUndo: undoDepth > 0, canRedo: redoDepth > 0, undoDepth, redoDepth };
  }

  async record(input, work) {
    if (input.historyGroup !== undefined && (typeof input.historyGroup !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(input.historyGroup)))
      throw new Error("Use a short Glass history group token of letters, digits, _ or -.");
    if (input.historyFold !== undefined && (input.historyFold !== true || input.historyGroup === undefined))
      throw new Error("historyFold needs a historyGroup.");
    const active = this.active = { group: input.historyGroup ?? null, fold: input.historyFold === true, notes: new Map() };
    try {
      const result = await work();
      const undoState = this.finish(active, input.note);
      return { ...result, undoState, ...(Object.hasOwn(result, "history") ? {} : { history: undoState }) };
    } finally {
      if (this.active === active) this.finish(active, input.note);
    }
  }

  finish(active, name) {
    this.active = null;
    let last = null;
    for (const [noteId, transaction] of active.notes) {
      if (!transaction.events.length) continue;
      const stack = this.stack(noteId);
      // A fold is a derived write (a player's reported duration): it joins its group's step wherever that step sits
      // and is never a step of its own, so it cannot land on top of what the hand did meanwhile.
      if (active.fold) { stack.undo.findLast(entry => entry.group === active.group)?.events.push(...transaction.events); continue; }
      const previous = stack.undo.at(-1);
      if (active.group && previous === this.lastEntry && previous.group === active.group) previous.events.push(...transaction.events);
      else stack.undo.push({ group: active.group, events: transaction.events });
      stack.redo.length = 0;
      let bytes = stack.undo.reduce((sum, entry) => sum + entryBytes(entry), 0);
      while (stack.undo.length > 1 && (stack.undo.length > HISTORY_DEPTH || bytes > HISTORY_BYTES)) bytes -= entryBytes(stack.undo.shift());
      last = stack.undo.at(-1);
    }
    if (last) this.lastEntry = last;
    return this.state(name);
  }

  async transaction(file) {
    if (!this.active) return null;
    const id = / ~([a-z0-9]{4,32})\.jsonl$/.exec(path.basename(file))?.[1];
    if (!id || !this.service.notesById.has(id)) return null;
    let transaction = this.active.notes.get(id);
    if (!transaction) {
      const replay = await this.service.readJournal(file);
      transaction = { file, replay, magnets: new Map(), events: [] };
      this.active.notes.set(id, transaction);
    }
    return transaction;
  }

  async capture(file, records) {
    const transaction = await this.transaction(file);
    if (!transaction) return;
    for (const record of Array.isArray(records) ? records : [records]) {
      const { hlc: _, device: __, opId: ___, ...forward } = record;
      let inverse, redo = [forward];
      if (["set", "del", "delete", "restore"].includes(record.op)) {
        let magnet = transaction.magnets.get(record.magnetId);
        if (!magnet) {
          const before = transaction.replay.magnets.get(record.magnetId);
          magnet = { exists: !!before, deleted: before?.deleted?.active === true, fields: new Map(before?.fields) };
          transaction.magnets.set(record.magnetId, magnet);
        }
        if (record.op === "set" || record.op === "del") {
          const before = magnet.fields.get(record.field);
          const present = before && !before.removed;
          if (record.op === "del" ? !present : present && isDeepStrictEqual(before.value, record.value)) continue;
          inverse = present ? { op: "set", magnetId: record.magnetId, field: record.field, value: before.value }
            : { op: "del", magnetId: record.magnetId, field: record.field };
          if (!magnet.exists) {
            inverse = { op: "delete", magnetId: record.magnetId, undone: true };
            redo = [{ op: "restore", magnetId: record.magnetId }, forward];
          }
          magnet.fields.set(record.field, record.op === "del" ? { removed: true } : { value: record.value });
        } else {
          const deleted = record.op === "delete";
          if (deleted === magnet.deleted) continue;
          inverse = { op: magnet.deleted ? "delete" : "restore", magnetId: record.magnetId };
          magnet.deleted = deleted;
        }
        magnet.exists = true;
      } else if (record.op === "layer") {
        const prior = transaction.replay.layers.get(record.layer)?.get(record.field)?.value;
        const value = prior ?? (record.field === "opacity" ? 100 : record.field === "visible");
        if (isDeepStrictEqual(value, record.value)) continue;
        inverse = { op: "layer", layer: record.layer, field: record.field, value };
        const fields = new Map(transaction.replay.layers.get(record.layer));
        fields.set(record.field, { value: record.value });
        transaction.replay = { ...transaction.replay, layers: new Map(transaction.replay.layers).set(record.layer, fields) };
      } else if (record.op === "merge" || record.op === "swap") {
        const undo = record.op === "merge" ? { op: "merge-undo", mergeId: record.mergeId } : { op: "swap-undo", swapId: record.swapId };
        inverse = undo;
        redo = [{ ...undo, undone: false }, forward];
      } else if (record.op === "merge-undo" || record.op === "swap-undo") {
        const original = transaction.replay.unknown.findLast(prior => record.op === "merge-undo"
          ? prior.op === "merge" && prior.mergeId === record.mergeId : prior.op === "swap" && prior.swapId === record.swapId);
        if (!original) continue;
        const { hlc: _, device: __, opId: ___, ...before } = original;
        inverse = [{ ...forward, undone: false }, before];
      } else if (record.op === "swap-propose") {
        inverse = { op: "swap-dismiss", swapId: record.swapId };
        redo = [{ ...inverse, dismissed: false }, forward];
      } else if (record.op === "swap-dismiss") {
        const original = transaction.replay.unknown.findLast(prior => prior.op === "swap-propose" && prior.swapId === record.swapId);
        if (!original) continue;
        const { hlc: _, device: __, opId: ___, ...before } = original;
        inverse = [{ ...forward, dismissed: false }, before];
      } else continue;
      transaction.events.push({ file, forward: redo, inverse: Array.isArray(inverse) ? inverse : [inverse] });
    }
  }

  async captureImport(file, text, beforeText) {
    if (!this.active) return;
    const before = beforeText === undefined ? await this.service.readJournal(file) : replayJournalText(beforeText);
    if (beforeText !== undefined) {
      const transaction = await this.transaction(file);
      if (!transaction) return;
      transaction.replay = before;
    }
    const after = replayJournalText(`${before.lines.join("\n")}\n${text}\n`);
    const changes = [];
    for (const [id, magnet] of after.magnets) {
      const prior = before.magnets.get(id);
      for (const [field, value] of magnet.fields) {
        const old = prior?.fields.get(field);
        if (value.removed) { if (old && !old.removed) changes.push({ op: "del", magnetId: id, field }); }
        else if (!old || old.removed || !isDeepStrictEqual(old.value, value.value)) changes.push({ op: "set", magnetId: id, field, value: value.value });
      }
      if ((magnet.deleted?.active === true) !== (prior?.deleted?.active === true))
        changes.push({ op: magnet.deleted.active ? "delete" : "restore", magnetId: id });
    }
    for (const [layer, values] of after.layers) for (const [field, value] of values) {
      const previous = before.layers.get(layer)?.get(field);
      if (!previous || !isDeepStrictEqual(previous.value, value.value)) changes.push({ op: "layer", layer, field, value: value.value });
    }
    await this.capture(file, changes);
  }

  async captureFile(file, content, noteName, created = null) {
    if (!this.active) return;
    const note = this.service.notesByPath.get(noteName);
    if (!note) return;
    const journal = this.service.journalFor(note);
    const transaction = await this.transaction(journal);
    const before = created ? null : await readFile(file).catch(error => { if (error.code === "ENOENT") return null; throw error; });
    const after = Buffer.isBuffer(content) ? content : Buffer.from(content);
    if (!created && (!before || before.equals(after))) return;
    const event = { asset: file, source: path.relative(this.service.root, file).split(path.sep).join("/").normalize("NFC") === noteName,
      file: journal, forward: after, inverse: before, created };
    transaction.events.push(event);
    return () => transaction.events.splice(transaction.events.indexOf(event), 1);
  }

  async apply(name, direction, { force = false } = {}) {
    const { note: normalized, file: sourceFile } = await this.service.validateNote(name);
    const note = this.service.notesByPath.get(normalized);
    const stack = note && this.stacks.get(note.id);
    const source = stack?.[direction];
    const entry = source?.at(-1);
    this.lastEntry = null;
    let message;
    const highlights = { restore: [], drop: [] };
    if (entry) {
      await this.service.initialize();
      const journal = this.service.journalFor(note);
      const events = direction === "undo" ? [...entry.events].reverse() : entry.events;
      const expectedFiles = new Map();
      for (const event of events) if (event.asset && event.inverse !== null) {
        const file = event.source ? sourceFile : event.asset;
        if (!expectedFiles.has(file)) expectedFiles.set(file, direction === "undo" ? event.forward : event.inverse);
      }
      for (const [file, expected] of expectedFiles) {
        if (force) continue;
        const current = await readFile(file).catch(error => { if (error.code === "ENOENT") return null; throw error; });
        if (!current?.equals(expected)) return {
          note: normalized, ...this.state(normalized), stale: true, changed: false, markdownChanged: false,
          code: "GLASS_CHANGED", message: "The file changed after this Glass edit. Confirm before restoring the saved version over newer changes.",
          saved: this.service.pending.length === 0,
        };
      }
      // A step's record changes join one append, so a reader never sees it half undone; a file event between them keeps its place in the order.
      let changes = [];
      const saveChanges = async () => {
        if (changes.length) await this.service.appendRecord(journal, changes);
        changes = [];
      };
      for (const event of events) {
        const records = direction === "undo" ? event.inverse : event.forward;
        // A flatten also dropped study highlights (another store): report them so the reader restores or drops them again.
        const merge = !event.asset && [...event.forward, ...event.inverse].find(record => record.op === "merge" && record.kind === "flatten" && record.highlights?.length);
        const last = merge && records.findLast(record => record.mergeId === merge.mergeId && (record.op === "merge" || record.op === "merge-undo"));
        if (last) (last.op === "merge-undo" && last.undone !== false ? highlights.restore : highlights.drop).push(...merge.highlights);
        if (event.asset) await saveChanges();
        if (event.asset && event.inverse === null) {
          if (direction === "undo") {
            try { await this.service.replaySwapAttachment(event, true); }
            catch { message = this.service.t("The note was restored, but the replacement image could not be moved to Trash."); }
          } else await this.service.replaySwapAttachment(event, false);
        } else if (event.asset) await this.service.writeHistoryFile(event.source ? sourceFile : event.asset, records, journal);
        else for (const record of records) changes.push({ ...record, hlc: this.service.clock.next(), device: this.service.deviceName });
      }
      await saveChanges();
      source.pop();
      stack[direction === "undo" ? "redo" : "undo"].push(entry);
      this.service.notify();
    }
    return { ...await this.service.list({ note: normalized }), ...this.state(normalized), changed: !!entry,
      markdownChanged: !!entry?.events.some(event => event.source), saved: this.service.pending.length === 0,
      ...(message ? { message } : {}), ...(highlights.restore.length || highlights.drop.length ? { highlights } : {}) };
  }
}
