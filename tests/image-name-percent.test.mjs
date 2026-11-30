import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { imageAction, imageName } from "../electron/image-actions.mjs";
import { DocumentStore } from "../electron/store.mjs";

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aNNsAAAAASUVORK5CYII=", "base64");

test("a picture name is the last path segment, decoded when it is valid percent-encoding", () => {
  assert.equal(imageName("https://example.com/a/photo.png?size=2#top"), "photo.png");
  assert.equal(imageName("https://example.com/50%25%20off.png"), "50% off.png");
  assert.equal(imageName("figures/caf%C3%A9.png"), "café.png");
  assert.equal(imageName("https://example.com/"), "image.png");
});

test("a picture name with a stray percent or a Latin-1 escape is kept as written", () => {
  assert.equal(imageName("figures/50%off.png"), "50%off.png");
  assert.equal(imageName("https://example.com/sale/50%off.png"), "50%off.png");
  assert.equal(imageName("https://example.com/menu/caf%E9.png"), "caf%E9.png");
});

test("copying remote pictures to a folder saves the one whose address is not valid UTF-8 percent-encoding", async t => {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-image-name-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const store = new DocumentStore(path.join(root, "session"));
  const note = path.join(root, "note.md"), directory = path.join(root, "saved");
  await writeFile(note, "# Pictures\n");
  await mkdir(directory);
  const record = await store.open(note);
  const server = createServer((request, response) => { response.writeHead(200, { "content-type": "image/png" }); response.end(png); });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const origin = `http://127.0.0.1:${server.address().port}`, sources = [`${origin}/plain.png`, `${origin}/caf%E9.png`];
  const mapping = await imageAction({ store, id: record.id, sources, action: "copy", directory, trash: async () => {} });
  assert.deepEqual(mapping, { [sources[0]]: "saved/plain.png", [sources[1]]: "saved/caf%25E9.png" });
  assert.deepEqual(await readFile(path.join(directory, "plain.png")), png);
  assert.deepEqual(await readFile(path.join(directory, "caf%E9.png")), png);
});
