import assert from "node:assert/strict";
import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { cleanHookResult, runImageHook, speechCommand } from "../electron/image-hooks.mjs";
import { resolveStt } from "../electron/stt.mjs";

const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aNNsAAAAASUVORK5CYII=";
const scratch = [];
after(async () => { for (const root of scratch) await rm(root, { recursive: true, force: true }); });

async function area() {
  const root = await mkdtemp(path.join(os.tmpdir(), "omarkie-hooks-"));
  scratch.push(root);
  return root;
}

// `node -e` receives the hook arguments as argv.slice(1): the hook's input, then its output path.
function configure(variable, body) {
  const script = `const { writeFileSync, appendFileSync } = require("node:fs");\nconst [source, out] = process.argv.slice(1);\n${body}`;
  process.env[variable] = JSON.stringify([process.execPath, "-e", script]);
}

test("Generate receives the prompt, not the word undefined", async t => {
  t.after(() => { delete process.env.OMARKIE_IMAGEGEN; });
  const root = await area();
  configure("OMARKIE_IMAGEGEN", `if (source !== "median nerve") { console.error("prompt=" + JSON.stringify(source)); process.exit(3); }\nwriteFileSync(out, Buffer.from(${JSON.stringify(png)}, "base64"));`);
  const result = await runImageHook("generate", { prompt: "median nerve", appData: root });
  assert.equal(result.ok, true, result.hint);
  assert.equal(result.type, "png");
  assert.deepEqual(result.bytes, Buffer.from(png, "base64"));
  await cleanHookResult(result);
  await assert.rejects(stat(result.scratch), { code: "ENOENT" });
});

test("Enhance receives the source picture and its own output path", async t => {
  t.after(() => { delete process.env.OMARKIE_ENHANCE; });
  const root = await area();
  const input = path.join(root, "badge.png");
  configure("OMARKIE_ENHANCE", `if (source !== ${JSON.stringify(input)}) { console.error("input=" + JSON.stringify(source)); process.exit(3); }\nwriteFileSync(out, Buffer.from(${JSON.stringify(png)}, "base64"));`);
  const result = await runImageHook("enhance", { input, appData: root });
  assert.equal(result.ok, true, result.hint);
  assert.equal(result.type, "png");
  await cleanHookResult(result);
  await assert.rejects(stat(result.scratch), { code: "ENOENT" });
});

test("the picture tools' speech hook is the voice resolver's engine", async t => {
  const kept = process.env.OMARKIE_STT;
  delete process.env.OMARKIE_STT;
  t.after(() => { if (kept !== undefined) process.env.OMARKIE_STT = kept; });
  const root = await area();
  await writeFile(path.join(root, "stt"), '["saved-engine", "{wav}"]', "utf8");
  const resolved = await resolveStt({ environment: process.env, appData: root });
  assert.deepEqual(await speechCommand(root), resolved.argv);
  assert.deepEqual(resolved.argv, ["saved-engine", "{wav}"]);
});
