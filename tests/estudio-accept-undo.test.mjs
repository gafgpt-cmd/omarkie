import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { GlassService } from "../electron/glass-service.mjs";

test("undoing an accepted Estudio card removes it from review without losing its schedule or source", async t => {
  const home = await mkdtemp(path.join(os.tmpdir(), "omarkie-estudio-undo-"));
  const root = path.join(home, "vault"), appData = path.join(home, "app");
  await mkdir(root); await mkdir(appData);
  const content = "# Canal lock\n\nKeep the upstream gate closed.\n";
  await writeFile(path.join(root, "lock.md"), content, "utf8");
  const service = new GlassService({ root, appData, device: "undo-test", now: () => Date.UTC(2026, 0, 1) });
  t.after(async () => { await service.close(); await rm(home, { recursive: true, force: true }); });
  await service.open({ passive: false });
  const draft = { note: "lock.md", magnet: "estudio-0123456789abcdef0123456789abcdef", source: "estudio:paragraph-12345678:0123456789abcdef",
    front: "Upstream gate?", back: "Keep closed", suspended: false };
  assert.equal((await service.srsCard(draft)).created, true);
  await service.srsAnswer({ note: draft.note, magnet: draft.magnet, grade: "good" });
  const before = (await service.srsNote({ note: draft.note })).cards;
  assert.equal(before.length, 1);
  await service.srsCard({ note: draft.note, magnet: draft.magnet, suspended: true });
  assert.equal((await service.srsNote({ note: draft.note })).cards.length, 0);
  assert.equal((await service.srsDue()).total, 0);
  const resumed = await service.srsCard(draft);
  assert.equal(resumed.created, false);
  assert.equal(resumed.resumed, true);
  assert.deepEqual((await service.srsNote({ note: draft.note })).cards, before);
  assert.equal(await readFile(path.join(root, draft.note), "utf8"), content);
});
