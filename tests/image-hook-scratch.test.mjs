import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, afterEach, beforeEach, test } from "node:test";
import { cleanHookResult, runImageHook, transcribe } from "../electron/image-hooks.mjs";

const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aNNsAAAAASUVORK5CYII=";
const temporary = ["TMPDIR", "TEMP", "TMP"], hooks = ["OMARKIE_ENHANCE", "OMARKIE_IMAGEGEN", "OMARKIE_STT"];
const roots = [], saved = new Map();
let tmp;

// Each test gets a private temporary folder, so whatever a hook run leaves behind is the only thing in it.
beforeEach(async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "omarkie-hook-scratch-"));
  roots.push(root);
  tmp = path.join(root, "tmp");
  await mkdir(tmp);
  for (const name of [...temporary, ...hooks]) saved.set(name, process.env[name]);
  for (const name of temporary) process.env[name] = tmp;
  for (const name of hooks) delete process.env[name];
});
afterEach(() => {
  for (const [name, value] of saved) if (value === undefined) delete process.env[name]; else process.env[name] = value;
});
after(async () => { for (const root of roots) await rm(root, { recursive: true, force: true }); });

// `node -e` receives the hook arguments as argv.slice(1).
function configure(variable, body) {
  const script = `const { writeFileSync } = require("node:fs");\nconst path = require("node:path");\nconst args = process.argv.slice(1);\n${body}`;
  process.env[variable] = JSON.stringify([process.execPath, "-e", script]);
}

test("a hook that leaves an empty picture leaves nothing in the temporary folder", async () => {
  configure("OMARKIE_ENHANCE", `writeFileSync(args[1], "");`);
  const result = await runImageHook("enhance", { input: path.join(tmp, "missing.png") });
  assert.equal(result.ok, false);
  assert.equal(result.code, "HOOK_FAILED");
  assert.deepEqual(await readdir(tmp), []);
});

test("a hook that fails after writing work files leaves nothing in the temporary folder", async () => {
  configure("OMARKIE_IMAGEGEN", `writeFileSync(path.join(path.dirname(args[1]), "half-drawn.tmp"), "pixels");\nconsole.error("model crashed");\nprocess.exit(3);`);
  const result = await runImageHook("generate", { prompt: "median nerve" });
  assert.deepEqual({ ok: result.ok, hint: result.hint }, { ok: false, hint: "model crashed" });
  assert.deepEqual(await readdir(tmp), []);
});

test("an accepted picture is cleaned up together with the hook's own work files", async () => {
  configure("OMARKIE_IMAGEGEN", `writeFileSync(path.join(path.dirname(args[1]), "steps.log"), "trace");\nwriteFileSync(args[1], Buffer.from(${JSON.stringify(png)}, "base64"));`);
  const result = await runImageHook("generate", { prompt: "median nerve" });
  assert.equal(result.ok, true, result.hint);
  assert.deepEqual(result.bytes, Buffer.from(png, "base64"));
  await cleanHookResult(result);
  assert.deepEqual(await readdir(tmp), []);
});

test("a speech hook that writes a transcript beside the recording leaves neither behind", async () => {
  configure("OMARKIE_STT", `writeFileSync(args[0] + ".txt", "the patient reports numbness");\nprocess.stdout.write("the patient reports numbness\\n");`);
  const result = await transcribe(Buffer.from("RIFF0000WAVEfmt "));
  assert.deepEqual(result, { ok: true, text: "the patient reports numbness" });
  assert.deepEqual(await readdir(tmp), []);
});
