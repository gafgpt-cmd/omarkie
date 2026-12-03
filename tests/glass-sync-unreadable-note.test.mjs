// One note the scan cannot read must not stop the rest of the vault from being indexed.
// The unreadable note here is larger than Node reads into one buffer (2 GiB); the file is sparse.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { GlassService } from "../electron/glass-service.mjs";
import { GlassSync } from "../electron/glass-sync.mjs";

const scratch = [];
after(async () => { for (const root of scratch) await rm(root, { recursive: true, force: true }); });

test("a note that cannot be read is skipped and the other notes are indexed", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "omarkie-unreadable-note-"));
  scratch.push(root);
  const vault = path.join(root, "vault"), data = path.join(root, "app-data");
  await mkdir(vault, { recursive: true });
  await mkdir(data, { recursive: true });
  await writeFile(path.join(vault, "tides.md"), "# Tides\n\nSpring tide marker.\n");
  await writeFile(path.join(vault, "reefs.md"), "# Reefs\n\nBarrier reef marker.\n");
  const huge = path.join(vault, "huge.md");
  await writeFile(huge, "");
  await truncate(huge, 3 * 1024 ** 3);
  await assert.rejects(readFile(huge), "the oversized note really is unreadable here");

  const service = await new GlassService({ root: vault, appData: data, device: "test-device" }).open();
  const sync = new GlassSync({ service, cacheDir: path.join(root, "cache"), appData: data, watcherFactory: async () => ({ close() {} }) });
  service.sync = sync;
  try {
    await sync.start();
    await sync.whenIdle();
    assert.equal(sync.status().error, null, "the scan finished without an error");
    const found = await sync.find({ query: "marker" });
    assert.deepEqual(found.results.map(result => result.path).sort(), ["reefs.md", "tides.md"]);
    // A watcher batch that names the unreadable note is handled the same way.
    await writeFile(path.join(vault, "atoll.md"), "# Atoll\n\nLagoon marker.\n");
    await sync.handleBatch([{ type: "update", path: "huge.md" }, { type: "create", path: "atoll.md" }]);
    await sync.whenIdle();
    assert.deepEqual((await sync.find({ query: "marker" })).results.map(result => result.path).sort(), ["atoll.md", "reefs.md", "tides.md"]);
  } finally { await sync.close(); await service.close(); }
});
