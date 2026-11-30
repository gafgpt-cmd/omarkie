import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, realpath, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { decode } from "@toon-format/toon";

const entry = fileURLToPath(new URL("../electron/omarkie-axi.mjs", import.meta.url));
const roots = [];
after(async () => { for (const root of roots) await rm(root, { recursive: true, force: true }); });

async function run(cwd, ...args) {
  const env = { ...process.env, OMARKIE_LANGUAGE: "en", HOME: cwd, USERPROFILE: cwd, XDG_CONFIG_HOME: path.join(cwd, ".config") };
  try {
    const { stdout, stderr } = await promisify(execFile)(process.execPath, [entry, ...args], { cwd, env });
    assert.equal(stderr, "");
    return decode(stdout);
  } catch (error) {
    if (typeof error.code !== "number" || !error.stdout) throw error;
    return { exit: error.code, ...decode(error.stdout) };
  }
}

test("glass shared reads and sets the shared layer of a closed vault", async () => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), "omarkie-axi-shared-")));
  roots.push(root);
  let state = path.join(root, ".omarkie", "glass", "vault.json");
  const saved = async () => JSON.parse(await readFile(state, "utf8"));
  assert.deepEqual(await run(root, "glass", "shared"), { vault: root, shared: "off", state });
  const switched = await run(root, "glass", "shared", "--on");
  state = switched.state;
  assert.notEqual(state, path.join(root, ".omarkie", "glass", "vault.json"));
  assert.deepEqual(switched, { vault: root, shared: "on", state });
  await assert.rejects(stat(path.join(root, ".omarkie")), error => error.code === "ENOENT");
  assert.equal((await saved()).shared, true);
  assert.deepEqual(await run(root, "glass", "shared", "--vault", root), { vault: root, shared: "on", state });
  // The shared layer is its own switch: the reader's own glass stays as it was.
  assert.equal((await run(root, "glass")).glass, "off");
  assert.deepEqual(await run(root, "glass", "shared", "--off"), { vault: root, shared: "off", state });
  assert.equal((await saved()).shared, false);
  const conflict = await run(root, "glass", "shared", "--on", "--off");
  assert.equal(conflict.exit, 2);
  assert.match(conflict.error, /--on or --off/);
  // Every other glass verb that names a note still requires it.
  for (const action of ["list", "history", "undo", "redo"]) {
    const missing = await run(root, "glass", action);
    assert.equal(missing.exit, 2);
    assert.match(missing.error, /--note is required/);
  }
});
