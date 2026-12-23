// A fresh vault has no Glass store until the first write makes one. Reads that arrive meanwhile look
// for a store on their own: one that finds it half-made must not reload notes.jsonl under the write,
// or the note that write named loses its id and the next magnet opens a second journal (the fold
// deck lost its first clip that way).
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { GlassService } from "../electron/glass-service.mjs";

const scratch = [];
after(async () => { for (const root of scratch) await rm(root, { recursive: true, force: true }); });

async function freshVault() {
  const root = await mkdtemp(path.join(tmpdir(), "omarkie-first-write-"));
  scratch.push(root);
  const folder = path.join(root, "vault"), data = path.join(root, "app-data");
  await mkdir(folder, { recursive: true });
  await mkdir(data, { recursive: true });
  await writeFile(path.join(folder, "ward.md"), "# Ward\n\nDo not give fluids.\n");
  return { folder, data };
}

test("reads racing the first write keep a new note in one journal", async () => {
  for (let round = 0; round < 25; round++) {
    const { folder, data } = await freshVault();
    const service = await new GlassService({ root: folder, appData: data, device: "test-device" }).open({ passive: true });
    try {
      let writing = true;
      // One pair of reads in flight at a time: an unbounded flood outruns a slow disk (Windows CI)
      // and starves the writes it races, so the round never ends.
      const reader = (async () => {
        while (writing) {
          await Promise.all([service.request({ action: "list", note: "ward.md" }).catch(() => null),
            service.request({ action: "reading-state", note: "ward.md" }).catch(() => null)]);
        }
      })();
      try {
        for (const magnet of ["clip-1", "clip-2", "clip-3"]) await service.request({ action: "add", note: "ward.md", magnet, text: magnet });
      } finally { writing = false; await reader; }
      const listed = await service.request({ action: "list", note: "ward.md" });
      assert.deepEqual(listed.magnets.map(magnet => magnet.id).sort(), ["clip-1", "clip-2", "clip-3"], `round ${round}`);
      const notes = (await readFile(path.join(folder, ".omarkie", "notes.jsonl"), "utf8")).trim().split("\n").map(line => JSON.parse(line));
      assert.equal(new Set(notes.filter(note => note.path === "ward.md").map(note => note.id)).size, 1, `round ${round}: ward.md has more than one id`);
      const journals = (await readdir(path.join(folder, ".omarkie", "glass"))).filter(name => name.startsWith("ward"));
      assert.equal(journals.length, 1, `round ${round}: ward.md split into ${journals.join(", ")}`);
    } finally { await service.close(); }
  }
});

test("a note renamed outside the app and marked before the watcher reports it keeps one record", async () => {
  const { folder, data } = await freshVault();
  const service = await new GlassService({ root: folder, appData: data, device: "test-device" }).open({ passive: true });
  try {
    await service.request({ action: "add", note: "ward.md", magnet: "clip-1", text: "clip-1" });
    await rename(path.join(folder, "ward.md"), path.join(folder, "round.md"));
    await Promise.all(["clip-2", "clip-3"].map(magnet => service.request({ action: "add", note: "round.md", magnet, text: magnet })));
    const listed = await service.request({ action: "list", note: "round.md" });
    assert.deepEqual(listed.magnets.map(magnet => magnet.id).sort(), ["clip-1", "clip-2", "clip-3"]);
    assert.deepEqual(service.currentNotes().map(note => note.path), ["round.md"]);
  } finally { await service.close(); }
});
