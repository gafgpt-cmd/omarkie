// The index runs in a worker thread. An index that fails to open must stop that worker (nobody else
// holds it), and once a worker has died every request must be refused instead of waiting forever.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { GlassIndex } from "../electron/glass-index.mjs";

const scratch = [];
after(async () => { for (const root of scratch) await rm(root, { recursive: true, force: true }); });

async function folder() {
  const root = await mkdtemp(path.join(tmpdir(), "omarkie-index-worker-"));
  scratch.push(root);
  return root;
}

// A request posted to a dead worker never settles; the guard reports that instead of hanging the run.
function settled(promise) {
  let timer;
  const never = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("never settled")), 30_000); });
  return Promise.race([promise, never]).finally(() => clearTimeout(timer));
}

test("an index that cannot open stops its worker", async t => {
  const root = await folder();
  // A regular file where the index folder should be: the database can never be created.
  await writeFile(path.join(root, "blocked"), "not a folder");
  const index = new GlassIndex({ file: path.join(root, "blocked", "index.db") });
  const opening = index.open();
  t.after(() => index.worker.terminate());
  let exited = false;
  index.worker.once("exit", () => { exited = true; });
  await assert.rejects(opening);
  assert.equal(exited, true, "the worker thread ended with the failed open");
});

test("a request after the worker died is refused and close still returns", async t => {
  const root = await folder();
  const index = await new GlassIndex({ file: path.join(root, "cache", "index.db") }).open();
  t.after(() => index.worker.terminate());
  assert.deepEqual(await index.request("ping"), { ok: true, files: 0 });
  await index.worker.terminate();
  await assert.rejects(settled(index.request("ping")), /worker exited/);
  await settled(index.close());
  await assert.rejects(index.request("ping"), /closed/);
});
