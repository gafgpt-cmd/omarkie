import { mkdtempSync, rmSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DocumentStore } from "../electron/store.mjs";

const scratch = mkdtempSync(path.join(os.tmpdir(), "omarkie-image-import-long-name-"));
process.once("exit", () => rmSync(scratch, { recursive: true, force: true }));

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

test("an image whose long name has an astral letter at the length limit is imported and referenced", async () => {
  const directory = await mkdtemp(path.join(scratch, "omarkie-image-name-"));
  const file = path.join(directory, "note.md");
  await writeFile(file, "# Note\n");
  const store = new DocumentStore(path.join(directory, "recovery"));
  const record = await store.open(file);
  // U+20BB7 is a letter outside the BMP: two UTF-16 units, the first at index 59.
  const name = `${"a".repeat(59)}\u{20BB7}野家.png`;

  const reference = await store.importImage(record.id, png, name);

  const written = await readdir(path.join(directory, ".assets"));
  assert.equal(written.length, 1);
  assert.equal(decodeURIComponent(reference), `.assets/${written[0]}`);
  assert.ok(written[0].isWellFormed());
  assert.match(written[0], /^a{59}-[0-9a-f]{8}\.png$/);
  assert.deepEqual(await readFile(path.join(directory, decodeURIComponent(reference))), png);
});

test("an astral letter that fits inside the length limit stays in the image name", async () => {
  const directory = await mkdtemp(path.join(scratch, "omarkie-image-name-"));
  const file = path.join(directory, "note.md");
  await writeFile(file, "# Note\n");
  const store = new DocumentStore(path.join(directory, "recovery"));
  const record = await store.open(file);

  const reference = await store.importImage(record.id, png, "\u{20BB7}野家.png");

  const [written] = await readdir(path.join(directory, ".assets"));
  assert.match(written, /^\u{20BB7}野家-[0-9a-f]{8}\.png$/u);
  assert.equal(decodeURIComponent(reference), `.assets/${written}`);
});
