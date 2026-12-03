import { mkdtempSync, rmSync } from "node:fs";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { detectFolderSync } from "../electron/folder-sync.mjs";

const scratch = mkdtempSync(path.join(os.tmpdir(), "omarkie-folder-sync-sibling-"));
process.once("exit", () => rmSync(scratch, { recursive: true, force: true }));

// A home folder as most machines have it: the sync apps' folders sit beside ordinary ones.
async function home() {
  const root = await mkdtemp(path.join(scratch, "omarkie-folder-sync-"));
  for (const name of ["Dropbox", "OneDrive", "Nextcloud", "Google Drive", "iCloud Drive", "notes/Vault"]) await mkdir(path.join(root, name), { recursive: true });
  return root;
}

test("a vault beside a sync app's folder is not labelled as synced by it", async () => {
  const root = await home();
  const vault = path.join(root, "notes", "Vault");
  assert.equal(await detectFolderSync(vault, { ancestors: [vault, path.join(root, "notes"), root] }), null);
});

test("a vault inside a sync app's folder, or under a hidden sync marker, is still labelled", async () => {
  const root = await home();
  const inside = path.join(root, "OneDrive", "Vault");
  await mkdir(inside);
  const named = await detectFolderSync(inside, { ancestors: [inside, path.join(root, "OneDrive"), root] });
  assert.deepEqual(named, { app: "OneDrive", source: "onedrive", folder: path.join(root, "OneDrive") });

  const shared = path.join(root, "notes");
  await writeFile(path.join(shared, ".stfolder"), "");
  const vault = path.join(shared, "Vault");
  const marked = await detectFolderSync(vault, { ancestors: [vault, shared, root] });
  assert.deepEqual(marked, { app: "Syncthing", source: "syncthing", folder: shared });
});
