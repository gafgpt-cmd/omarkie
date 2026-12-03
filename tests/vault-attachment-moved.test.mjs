import { mkdtempSync, rmSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rename, stat, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { findInVault } from "../electron/vault.mjs";

const scratch = mkdtempSync(path.join(os.tmpdir(), "omarkie-vault-attachment-moved-"));
process.once("exit", () => rmSync(scratch, { recursive: true, force: true }));

const exists = file => stat(file).then(() => true, () => false);

test("an attachment moved inside the vault is found at its new place, never at the old one", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 0, 1) });
  const root = await realpath(await mkdtemp(path.join(scratch, "omarkie-vault-moved-")));
  await mkdir(path.join(root, "attachments"));
  await mkdir(path.join(root, "media"));
  const before = path.join(root, "attachments", "figure.png"), after = path.join(root, "media", "figure.png");
  await writeFile(before, "png");
  assert.equal(await findInVault(root, "figure.png"), before);

  await rename(before, after);
  const soon = await findInVault(root, "figure.png");
  assert.ok(soon === undefined || await exists(soon), `resolved to a file that is gone: ${soon}`);

  // The index is rebuilt at most once a minute.
  t.mock.timers.tick(61_000);
  assert.equal(await findInVault(root, "figure.png"), after);
});

test("a deleted attachment gives way to the other file of the same name", async () => {
  const root = await realpath(await mkdtemp(path.join(scratch, "omarkie-vault-deleted-")));
  await mkdir(path.join(root, "a"));
  await mkdir(path.join(root, "longer-folder"));
  const near = path.join(root, "a", "chart.png"), far = path.join(root, "longer-folder", "chart.png");
  await writeFile(near, "png");
  await writeFile(far, "png");
  assert.equal(await findInVault(root, "chart.png"), near);

  await unlink(near);
  assert.equal(await findInVault(root, "chart.png"), far);
});
