// The index is a cache outside the vault that "can be rebuilt at any time". A damaged index file must
// be replaced and filled again on the next open, not fail every open from then on.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { GlassService } from "../electron/glass-service.mjs";
import { GlassSync } from "../electron/glass-sync.mjs";

const scratch = [];
after(async () => { for (const root of scratch) await rm(root, { recursive: true, force: true }); });

async function fixture() {
  const root = await mkdtemp(path.join(tmpdir(), "omarkie-damaged-index-"));
  scratch.push(root);
  const vault = path.join(root, "vault"), data = path.join(root, "app-data");
  await mkdir(vault, { recursive: true });
  await mkdir(data, { recursive: true });
  await writeFile(path.join(vault, "tides.md"), "# Tides\n\nSpring tide marker.\n");
  return { vault, data, cache: path.join(root, "cache") };
}

async function open(environment) {
  const service = await new GlassService({ root: environment.vault, appData: environment.data, device: "test-device" }).open();
  const sync = new GlassSync({ service, cacheDir: environment.cache, appData: environment.data, watcherFactory: async () => ({ close() {} }) });
  service.sync = sync;
  try { await sync.start(); }
  catch (error) { await sync.close().catch(() => {}); await service.close(); throw error; }
  await sync.whenIdle();
  return { service, sync };
}

async function indexedThenDamaged(damage) {
  const environment = await fixture();
  const first = await open(environment);
  const file = first.sync.status().indexFile;
  assert.equal((await first.sync.find({ query: "marker" })).count, 1);
  await first.sync.close();
  await first.service.close();
  await writeFile(file, damage(await readFile(file)));
  return environment;
}

for (const [name, damage] of [
  ["bytes that are not a database", () => Buffer.from("this was an index once ".repeat(400))],
  ["a database cut off after its first page", bytes => bytes.subarray(0, 4096)],
]) {
  test(`an index file holding ${name} is rebuilt on the next open`, async () => {
    const environment = await indexedThenDamaged(damage);
    let second;
    await assert.doesNotReject(async () => { second = await open(environment); }, "a damaged index must not fail the open");
    try {
      assert.equal(second.sync.status().error, null);
      assert.deepEqual((await second.sync.find({ query: "marker" })).results.map(result => result.path), ["tides.md"]);
    } finally { await second.sync.close(); await second.service.close(); }
  });
}
