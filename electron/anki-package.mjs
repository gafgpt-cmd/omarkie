// Anki package files on disk: the zip around a collection, the three collection generations Anki
// has shipped, and the legacy package Omarkie writes because every Anki opens it. SQLite and
// Zstandard are Node's own; nothing is fetched or spawned.
import { randomUUID } from "node:crypto";
import { mkdtemp, open, readFile, rename, rm, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import zlib from "node:zlib";
import { Zip, ZipDeflate, ZipPassThrough } from "fflate";
import { ankiLimits } from "./anki-format.mjs";
import { t } from "./i18n.mjs";

const inflateRaw = promisify(zlib.inflateRaw), zstd = promisify(zlib.zstdDecompress);
const fail = (code, message) => Object.assign(new Error(message), { code });
const notPackage = () => fail("ANKI_INVALID", t("This file is not an Anki package."));
export const ankiTooLarge = () => fail("ANKI_TOO_LARGE", t("This Anki package is too large to import. Export one deck at a time from Anki."));
const tooNew = () => fail("ANKI_NEWER", t("This package comes from a newer Anki. Export it from Anki with support for older versions turned on."));

// The central directory alone is read up front; each entry is read when asked, up to its limit.
async function openZip(file) {
  const handle = await open(file, "r");
  try {
    const { size } = await handle.stat();
    const read = async (position, length) => {
      if (!Number.isSafeInteger(position) || !Number.isSafeInteger(length) || position < 0 || length < 0 || position + length > size) throw notPackage();
      const bytes = Buffer.alloc(length);
      if ((await handle.read(bytes, 0, length, position)).bytesRead !== length) throw notPackage();
      return bytes;
    };
    const tailSize = Math.min(size, 22 + 0xffff + 20), tail = await read(size - tailSize, tailSize);
    const end = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    if (end === -1 || end + 22 > tail.length) throw notPackage();
    let count = tail.readUInt16LE(end + 10), length = tail.readUInt32LE(end + 12), start = tail.readUInt32LE(end + 16);
    if (end >= 20 && tail.readUInt32LE(end - 20) === 0x07064b50) {
      const record = await read(Number(tail.readBigUInt64LE(end - 12)), 56);
      if (record.readUInt32LE(0) !== 0x06064b50) throw notPackage();
      count = Number(record.readBigUInt64LE(32)); length = Number(record.readBigUInt64LE(40)); start = Number(record.readBigUInt64LE(48));
    }
    if (length > 64 * 1024 * 1024) throw ankiTooLarge();
    const directory = await read(start, length), entries = new Map();
    for (let at = 0, index = 0; index < count; index += 1) {
      if (at + 46 > directory.length || directory.readUInt32LE(at) !== 0x02014b50) throw notPackage();
      const nameLength = directory.readUInt16LE(at + 28), extraLength = directory.readUInt16LE(at + 30), next = at + 46 + nameLength + extraLength + directory.readUInt16LE(at + 32);
      if (next > directory.length) throw notPackage();
      const entry = { method: directory.readUInt16LE(at + 10), packed: directory.readUInt32LE(at + 20), plain: directory.readUInt32LE(at + 24), start: directory.readUInt32LE(at + 42) };
      // Zip64: sizes and offset past 4 GiB move to an extra field, in this order, only when saturated.
      for (let field = at + 46 + nameLength, stop = field + extraLength; field + 4 <= stop; field += 4 + directory.readUInt16LE(field + 2)) {
        if (directory.readUInt16LE(field) !== 1) continue;
        let value = field + 4;
        for (const key of ["plain", "packed", "start"]) {
          if (entry[key] !== 0xffffffff) continue;
          if (value + 8 > stop) throw notPackage();
          entry[key] = Number(directory.readBigUInt64LE(value));
          value += 8;
        }
      }
      entries.set(directory.toString("utf8", at + 46, at + 46 + nameLength), entry);
      at = next;
    }
    return {
      has: name => entries.has(name),
      // Null for an entry the package lacks, and for one larger than the caller accepts.
      async bytes(name, limit) {
        const entry = entries.get(name);
        if (!entry || entry.plain > limit || entry.packed > limit) return null;
        const header = await read(entry.start, 30);
        if (header.readUInt32LE(0) !== 0x04034b50) throw notPackage();
        const data = await read(entry.start + 30 + header.readUInt16LE(26) + header.readUInt16LE(28), entry.packed);
        if (entry.method === 0) return data;
        if (entry.method !== 8) throw notPackage();
        return inflateRaw(data, { maxOutputLength: limit }).catch(error => { if (error.code === "ERR_BUFFER_TOO_LARGE") return null; throw error; });
      },
      close: () => handle.close(),
    };
  } catch (error) { await handle.close(); throw error; }
}

// Protocol buffers as far as Anki's packages go: varints and length-delimited fields, in file order.
function proto(bytes) {
  const fields = [];
  let at = 0;
  const varint = () => {
    for (let value = 0n, shift = 0n; shift < 70n; shift += 7n) {
      if (at >= bytes.length) throw notPackage();
      const byte = bytes[at++];
      value |= BigInt(byte & 0x7f) << shift;
      if (!(byte & 0x80)) return value;
    }
    throw notPackage();
  };
  while (at < bytes.length) {
    const key = Number(varint()), wire = key & 7;
    if (wire === 0) fields.push([key >>> 3, varint()]);
    else if (wire === 2) {
      const length = Number(varint());
      if (at + length > bytes.length) throw notPackage();
      fields.push([key >>> 3, bytes.subarray(at, at += length)]);
    } else if (wire === 1) at += 8;
    else if (wire === 5) at += 4;
    else throw notPackage();
  }
  return fields;
}
const field = (fields, number) => fields.find(([key]) => key === number)?.[1];
const text = (fields, number) => { const value = field(fields, number); return value instanceof Uint8Array ? Buffer.from(value).toString("utf8") : ""; };
const blob = value => Buffer.from(value.buffer, value.byteOffset, value.byteLength);

function collection(db) {
  const all = sql => db.prepare(sql).all();
  if (all("select count(*) as n from cards")[0].n > ankiLimits.cards || all("select count(*) as n from revlog")[0].n > ankiLimits.reviews) throw ankiTooLarge();
  const decks = new Map(), notetypes = new Map();
  if (all("select 1 from sqlite_master where type = 'table' and name = 'notetypes'").length) {
    for (const row of all("select id, name from decks")) decks.set(row.id, row.name.split("\u001f"));
    for (const row of all("select id, config from notetypes")) notetypes.set(row.id, { cloze: field(proto(blob(row.config)), 1) === 1n, fields: [], templates: [] });
    for (const row of all("select ntid, ord, name from fields order by ntid, ord")) { const type = notetypes.get(row.ntid); if (type) type.fields[row.ord] = row.name; }
    for (const row of all("select ntid, ord, config from templates order by ntid, ord")) {
      const type = notetypes.get(row.ntid), config = proto(blob(row.config));
      if (type) type.templates[row.ord] = { front: text(config, 1), back: text(config, 2) };
    }
  } else {
    const [row] = all("select models, decks from col"), byOrder = (left, right) => left.ord - right.ord;
    for (const deck of Object.values(JSON.parse(row.decks))) decks.set(Number(deck.id), String(deck.name).split("::"));
    for (const model of Object.values(JSON.parse(row.models))) notetypes.set(Number(model.id), { cloze: model.type === 1,
      fields: [...model.flds].sort(byOrder).map(item => item.name), templates: [...model.tmpls].sort(byOrder).map(item => ({ front: item.qfmt, back: item.afmt })) });
  }
  const notes = new Map(all("select id, mid, flds from notes").map(row => [row.id, { type: row.mid, fields: String(row.flds).split("\u001f") }]));
  const reviews = new Map();
  for (const row of all("select id, cid, ease, factor, time, type from revlog order by id")) {
    const list = reviews.get(row.cid);
    if (list) list.push(row);
    else reviews.set(row.cid, [row]);
  }
  return { decks, notetypes, notes, reviews, cards: all("select id, nid, did, odid, ord, type, queue from cards order by id") };
}

async function scratch(work) {
  const folder = await mkdtemp(path.join(os.tmpdir(), "omarkie-anki-"));
  try { return await work(folder); }
  finally { await rm(folder, { recursive: true, force: true }); }
}

const unicase = Buffer.from("COLLATE unicase"), nocase = Buffer.from("COLLATE nocase ");

/** An .apkg or .colpkg as plain data: decks (id → name path), note types, notes, cards, the answer
 *  log per card, and `media(name)` for a packaged file's bytes (null when absent or over the limit).
 *  The caller closes it. */
export async function readAnkiPackage(file) {
  const zip = await openZip(file);
  try {
    const meta = await zip.bytes("meta", 64);
    // meta's version: 1 = collection.anki2, 2 = collection.anki21, 3 = Zstandard-packed collection.anki21b.
    const version = meta ? Number(field(proto(meta), 1) ?? 0n) : zip.has("collection.anki21") ? 2 : 1;
    if (version > 3) throw tooNew();
    const name = version === 3 ? "collection.anki21b" : version === 2 ? "collection.anki21" : "collection.anki2";
    if (version < 1 || !zip.has(name)) throw notPackage();
    const packed = await zip.bytes(name, ankiLimits.collectionBytes);
    const bytes = packed && version === 3 ? await zstd(packed, { maxOutputLength: ankiLimits.collectionBytes }) : packed;
    if (!bytes) throw ankiTooLarge();
    if (bytes.length < 100 || bytes.toString("latin1", 0, 15) !== "SQLite format 3") throw notPackage();
    // Anki's own "unicase" collation is not in SQLite, and a table declaring it cannot be read at all.
    // Name it NOCASE in this private copy: same length, so no page moves, and only names sort by it.
    for (let at = bytes.indexOf(unicase); at !== -1; at = bytes.indexOf(unicase, at + 1)) nocase.copy(bytes, at);
    // Rollback-journal header: the copy has no write-ahead log beside it.
    bytes[18] = bytes[19] = 1;
    const data = await scratch(async folder => {
      const copy = path.join(folder, "collection.sqlite");
      await writeFile(copy, bytes, { mode: 0o600 });
      const db = new DatabaseSync(copy, { readOnly: true });
      try { return collection(db); }
      finally { db.close(); }
    });
    const listed = await zip.bytes("media", 64 * 1024 * 1024), entries = new Map();
    if (listed && version === 3) {
      // The entry's place in the list is its file name in the zip.
      let index = 0;
      for (const [key, value] of proto(await zstd(listed, { maxOutputLength: 64 * 1024 * 1024 }))) if (key === 1) entries.set(text(proto(value), 1), String(index++));
    } else if (listed) for (const [entry, title] of Object.entries(JSON.parse(listed.toString("utf8")))) entries.set(String(title), entry);
    return {
      ...data,
      hasMedia: title => entries.has(title),
      async media(title) {
        const stored = entries.has(title) ? await zip.bytes(entries.get(title), ankiLimits.mediaBytes) : null;
        if (!stored || version !== 3) return stored;
        return zstd(stored, { maxOutputLength: ankiLimits.mediaBytes }).catch(() => null);
      },
      close: () => zip.close(),
    };
  } catch (error) {
    await zip.close();
    if (error.code === "ERR_BUFFER_TOO_LARGE") throw ankiTooLarge();
    // Disk errors keep their own message; anything else means the bytes are not what Anki writes.
    throw String(error.code).startsWith("ANKI_") || error.syscall ? error : notPackage();
  }
}

const schema = `
CREATE TABLE col (id integer primary key, crt integer not null, mod integer not null, scm integer not null, ver integer not null, dty integer not null, usn integer not null, ls integer not null, conf text not null, models text not null, decks text not null, dconf text not null, tags text not null);
CREATE TABLE notes (id integer primary key, guid text not null, mid integer not null, mod integer not null, usn integer not null, tags text not null, flds text not null, sfld integer not null, csum integer not null, flags integer not null, data text not null);
CREATE TABLE cards (id integer primary key, nid integer not null, did integer not null, ord integer not null, mod integer not null, usn integer not null, type integer not null, queue integer not null, due integer not null, ivl integer not null, factor integer not null, reps integer not null, lapses integer not null, left integer not null, odue integer not null, odid integer not null, flags integer not null, data text not null);
CREATE TABLE revlog (id integer primary key, cid integer not null, usn integer not null, ease integer not null, ivl integer not null, lastIvl integer not null, factor integer not null, time integer not null, type integer not null);
CREATE TABLE graves (usn integer not null, oid integer not null, type integer not null);
CREATE INDEX ix_notes_usn on notes (usn);
CREATE INDEX ix_cards_usn on cards (usn);
CREATE INDEX ix_revlog_usn on revlog (usn);
CREATE INDEX ix_cards_nid on cards (nid);
CREATE INDEX ix_cards_sched on cards (did, queue, due);
CREATE INDEX ix_revlog_cid on revlog (cid);
CREATE INDEX ix_notes_csum on notes (csum);
`;

/** Write `rows` (from ankiCollection) and `media` ([{ name, file }]) as a legacy .apkg at `file`,
 *  replacing it only once the whole package is on disk. One media file is in memory at a time. */
export async function writeAnkiPackage(file, rows, media) {
  await scratch(async folder => {
    const database = path.join(folder, "collection.anki2"), db = new DatabaseSync(database);
    try {
      db.exec(schema);
      db.exec("BEGIN");
      for (const [table, list] of [["col", [rows.col]], ["notes", rows.notes], ["cards", rows.cards], ["revlog", rows.revlog]]) {
        if (!list.length) continue;
        const insert = db.prepare(`insert into ${table} values (${list[0].map(() => "?").join(", ")})`);
        for (const row of list) insert.run(...row);
      }
      db.exec("COMMIT");
    } finally { db.close(); }
    const partial = `${file}.${randomUUID()}.tmp`, out = await open(partial, "wx", 0o600);
    try {
      const zip = new Zip();
      let written = Promise.resolve(), failure = null;
      zip.ondata = (error, chunk) => { if (error) failure = error; else written = written.then(() => out.write(chunk)); };
      const add = async (name, bytes, entry = new ZipPassThrough(name)) => {
        zip.add(entry);
        entry.push(bytes, true);
        await written;
        if (failure) throw failure;
      };
      await add("collection.anki2", await readFile(database), new ZipDeflate("collection.anki2", { level: 6 }));
      await add("media", Buffer.from(JSON.stringify(Object.fromEntries(media.map((item, index) => [index, item.name]))), "utf8"));
      for (const [index, item] of media.entries()) await add(String(index), await readFile(item.file));
      zip.end();
      await written;
      if (failure) throw failure;
      await out.sync();
      await out.close();
      await rename(partial, file);
    } catch (error) {
      await out.close().catch(() => {});
      await unlink(partial).catch(() => {});
      throw error;
    }
  });
}
