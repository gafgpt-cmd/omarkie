import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { journalLines } from "./chaos/lib.mjs";

test("journalLines returns the stored lines of one note's journal, not pending reads", async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "omarkie-chaos-lines-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const folder = path.join(root, "vault"), glass = path.join(folder, ".omarkie", "glass");
  await mkdir(glass, { recursive: true });
  await writeFile(path.join(folder, ".omarkie", "settings.json"), JSON.stringify({ version: 1, vaultId: "v-test", mode: "inside" }));
  const first = JSON.stringify({ op: "set", magnetId: "m-1", field: "text", value: "one" });
  const second = JSON.stringify({ op: "set", magnetId: "m-1", field: "text", value: "two" });
  await writeFile(path.join(glass, "map ~abc123.jsonl"), `${first}\n\n${second}\n`);
  await writeFile(path.join(glass, "other ~zzz999.jsonl"), `${JSON.stringify({ op: "set", magnetId: "m-9" })}\n`);
  const environment = { folder, data: path.join(root, "app-data") };

  const lines = await journalLines(environment, "abc123");
  assert.deepEqual(lines.map(line => typeof line), ["string", "string"]);
  assert.deepEqual(lines, [first, second]);
  assert.deepEqual(await journalLines(environment, "nobody"), []);
});
