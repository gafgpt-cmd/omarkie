import assert from "node:assert/strict";
import { test } from "node:test";
import { detectFolderSync } from "../electron/folder-sync.mjs";

test("a vault names the desktop app that syncs its parent folder", async () => {
  const drive = ["/srv/me/Google Drive/My Drive/Vault", "/srv/me/Google Drive/My Drive", "/srv/me/Google Drive"];
  assert.equal((await detectFolderSync(drive[0], { ancestors: drive })).app, "Google Drive");

  const syncthing = ["/srv/me/Sync/Vault", "/srv/me/Sync"];
  const found = await detectFolderSync(syncthing[0], {
    ancestors: syncthing,
    exists: async target => /[\\/]\.stfolder$/.test(target),
  });
  assert.equal(found.app, "Syncthing");
  assert.equal(found.source, "syncthing");

  const plain = ["/srv/me/Sync/Vault", "/srv/me/Sync"];
  assert.equal(await detectFolderSync(plain[0], { ancestors: plain, exists: async () => false }), null);
});
