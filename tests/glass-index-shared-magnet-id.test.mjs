// Magnet ids are chosen per note (`--magnet m-star`), and a bundle imported as a copy repeats every id
// of its original. Two notes with the same magnet id are two magnets: both must reach the index.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { GlassService } from "../electron/glass-service.mjs";
import { GlassSync } from "../electron/glass-sync.mjs";

const scratch = [];
after(async () => { for (const root of scratch) await rm(root, { recursive: true, force: true }); });

test("the same magnet id on two notes indexes both magnets", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "omarkie-shared-magnet-id-"));
  scratch.push(root);
  const vault = path.join(root, "vault"), data = path.join(root, "app-data");
  await mkdir(vault, { recursive: true });
  await mkdir(data, { recursive: true });
  await writeFile(path.join(vault, "tides.md"), "# Tides\n\nSpring and neap.\n");
  await writeFile(path.join(vault, "reefs.md"), "# Reefs\n\nFringing and barrier.\n");
  const service = await new GlassService({ root: vault, appData: data, device: "test-device" }).open();
  const sync = new GlassSync({ service, cacheDir: path.join(root, "cache"), appData: data, watcherFactory: async () => ({ close() {} }) });
  service.sync = sync;
  try {
    await sync.start();
    await sync.whenIdle();
    await service.request({ action: "add", note: "tides.md", magnet: "m-star", text: "tidal starfish" });
    await service.request({ action: "add", note: "reefs.md", magnet: "m-star", text: "reef starfish" });
    await sync.whenIdle();
    await sync.scan("test");
    assert.equal(sync.status().error, null, "the index accepts both magnets");
    const found = await sync.find({ query: "starfish" });
    assert.deepEqual(found.results.map(result => `${result.kind} ${result.id} ${result.path}`).sort(),
      ["magnet m-star reefs.md", "magnet m-star tides.md"]);
    assert.equal((await sync.map()).magnets, 2);
  } finally { await sync.close(); await service.close(); }
});
