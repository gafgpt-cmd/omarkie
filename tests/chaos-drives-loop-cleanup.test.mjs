import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL, fileURLToPath } from "node:url";

const chaos = fileURLToPath(new URL("./chaos/", import.meta.url));

// Stand-ins for the root-only tools: losetup hands out a device and records every attach and detach,
// mount refuses the filesystem the way a kernel without the driver does.
const tools = {
  "mkfs.vfat": "exit 0",
  losetup: `if [ "$1" = "--show" ]; then echo "attach /dev/loop-fake" >> "$FAKE_LOOP_LOG"; echo /dev/loop-fake; else echo "detach $2" >> "$FAKE_LOOP_LOG"; fi`,
  mount: `echo "mount: unknown filesystem type" >&2; exit 32`,
  umount: `echo "umount: not mounted" >&2; exit 32`,
};

test("a stick whose mount is refused gives its loop device back",
  { skip: process.platform !== "linux" && "loop devices are a Linux tool" }, t => {
    const root = mkdtempSync(path.join(tmpdir(), "omarkie-chaos-drives-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const bin = path.join(root, "bin"), scratch = path.join(root, "scratch"), log = path.join(root, "loop.log");
    mkdirSync(bin);
    mkdirSync(scratch);
    for (const [name, body] of Object.entries(tools)) {
      writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`);
      chmodSync(path.join(bin, name), 0o755);
    }
    const script = `
      process.getuid = () => 0;
      const { rows } = await import(${JSON.stringify(pathToFileURL(path.join(chaos, "rows", "drives.mjs")).href)});
      const { cleanup } = await import(${JSON.stringify(pathToFileURL(path.join(chaos, "lib.mjs")).href)});
      const outcomes = {};
      for (const id of [29, 37]) {
        try { await rows.find(row => row.id === id).run(); outcomes[id] = "passed"; }
        catch (error) { outcomes[id] = error.skip ? "skipped: " + error.message : "failed"; }
      }
      await cleanup();
      console.log(JSON.stringify(outcomes));
    `;
    for (const id of [29, 37]) {
      writeFileSync(log, "");
      const run = spawnSync(process.execPath, ["--input-type=module", "-e", script.replace("[29, 37]", `[${id}]`)], {
        encoding: "utf8",
        env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}`, FAKE_LOOP_LOG: log, OMARKIE_CHAOS_ROOT: scratch },
      });
      assert.equal(run.status, 0, run.stderr);
      assert.deepEqual(JSON.parse(run.stdout), { [id]: "failed" }, "the refused mount fails the row, it is not skipped");
      assert.deepEqual(readFileSync(log, "utf8").trim().split("\n"), ["attach /dev/loop-fake", "detach /dev/loop-fake"],
        `row ${id} detaches the loop device it attached`);
    }
  });
