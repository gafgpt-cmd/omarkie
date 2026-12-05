// A read-only vault that never held glass has no store anywhere yet, and the app opens its glass
// service passive. Turning Glass on is the first thing a reader does there: the switch must be
// saved in app data, and the store the service opens later must be the one that holds it.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { GlassService } from "../electron/glass-service.mjs";
import { readGlass, readGlassSettings, readShared, writeGlass, writeShared } from "../electron/glass-state.mjs";
import { lockDirectory, unlockDirectory } from "./readonly-dir.mjs";

const scratch = [];
after(async () => { for (const root of scratch) await rm(root, { recursive: true, force: true }); });

async function vault() {
  const root = await mkdtemp(path.join(os.tmpdir(), "omarkie-state-fresh-"));
  scratch.push(root);
  const folder = path.join(root, "vault"), appData = path.join(root, "app-data");
  await mkdir(folder, { recursive: true });
  await mkdir(appData, { recursive: true });
  await writeFile(path.join(folder, "note.md"), "# Note\n\nText.\n");
  return { folder, appData };
}

const open = (folder, appData) => new GlassService({ root: folder, appData, device: "state-device" }).open();

test("Glass can be switched on in a read-only vault before any glass was written", { skip: process.getuid?.() === 0 && "root ignores read-only file modes" }, async () => {
  const { folder, appData } = await vault();
  await lockDirectory(folder, 0o500);
  let service, later;
  try {
    service = await open(folder, appData);
    assert.equal(await readGlass(folder, { appData }), false, "a fresh vault starts with Glass off");

    try {
      assert.equal(await writeGlass(folder, true, { appData }), true);
      assert.equal(await writeShared(folder, true, { appData }), true);
    } catch (error) {
      if (error?.code === "EACCES" || error?.code === "GLASS_STATE_READ_ONLY") assert.fail("read-only vault rejected glass switch with permission error");
      throw error;
    }
    assert.equal(await readGlass(folder, { appData }), true);
    assert.equal(await readShared(folder, { appData }), true);
    assert.deepEqual(await readdir(folder), ["note.md"], "nothing was written into the read-only vault");

    // The first glass write opens the store; it is the store that already holds the switches.
    await service.initialize();
    assert.equal(service.mode, "outside");
    assert.deepEqual(await readGlassSettings(folder, { appData }), { version: 1, visible: true, neverOnline: false, shared: true });
    const saved = JSON.parse(await readFile(path.join(appData, "glass-vaults", service.vaultId, "glass", "vault.json"), "utf8"));
    assert.equal(saved.visible, true, "the switch lives in the store the service opened");
    await service.close();
    service = null;

    later = await open(folder, appData);
    assert.equal(await readGlass(folder, { appData }), true, "the switch is still on after a restart");
    assert.equal(await writeGlass(folder, false, { appData }), false);
    assert.equal(await readGlass(folder, { appData }), false);
  } finally {
    await unlockDirectory(folder, 0o700);
    await service?.close().catch(() => {});
    await later?.close().catch(() => {});
  }
});

test("a switch that app data refuses too still names the refusal", { skip: process.getuid?.() === 0 && "root ignores read-only file modes" }, async () => {
  const { folder, appData } = await vault();
  await lockDirectory(folder, 0o500);
  await lockDirectory(appData, 0o500);
  try {
    await assert.rejects(writeGlass(folder, true, { appData }), error => error.code === "GLASS_STATE_READ_ONLY");
    assert.equal(await readGlass(folder, { appData }), false);
  } finally {
    await unlockDirectory(appData, 0o700);
    await unlockDirectory(folder, 0o700);
  }
});
