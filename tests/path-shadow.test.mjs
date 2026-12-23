import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { access, chmod, mkdir, mkdtemp, readdir, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { after, test } from "node:test";
import { detectInstalledAgents, TUTOR_AGENT_CATALOG } from "../electron/tutor-agents.mjs";
import { withoutCommands } from "./path-shadow.mjs";

const run = promisify(execFile);
const agents = TUTOR_AGENT_CATALOG.map(agent => agent.command);
const roots = [];
after(async () => { for (const root of roots) await rm(root, { recursive: true, force: true }); });
const scratch = async () => { const dir = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-path-shadow-"))); roots.push(dir); return dir; };
const executable = async (file, body) => { await writeFile(file, body, "utf8"); await chmod(file, 0o755); };

// Executable files reachable by name through a PATH, as a shell finds them.
async function reachable(searchPath) {
  const names = new Set();
  for (const folder of searchPath.split(path.delimiter).filter(Boolean)) {
    for (const name of await readdir(folder).catch(() => [])) {
      const file = path.join(folder, name);
      if (await access(file, constants.X_OK).then(() => stat(file)).then(info => info.isFile(), () => false)) names.add(name);
    }
  }
  return names;
}

test("an agent CLI beside other programs is hidden by itself: the folder's other programs still run by name", { skip: process.platform === "win32" }, async () => {
  const root = await scratch(), shadows = await scratch();
  const usrBin = path.join(root, "usr", "bin"), bin = path.join(root, "bin"), clean = path.join(root, "clean");
  await mkdir(usrBin, { recursive: true });
  await mkdir(clean);
  await executable(path.join(usrBin, "pi"), "#!/bin/sh\necho agent\n");
  await executable(path.join(usrBin, "bwrap"), "#!/bin/sh\necho \"bwrap $1\"\n");
  await executable(path.join(clean, "pandoc"), "#!/bin/sh\necho pandoc\n");
  // A merged-/usr host: /bin is a link to /usr/bin.
  await symlink(usrBin, bin);
  const environment = { PATH: [clean, usrBin, bin].join(path.delimiter), LANG: "C" };

  const shadowed = await withoutCommands(environment, agents, shadows);
  const [first, second, third] = shadowed.PATH.split(path.delimiter);
  assert.equal(first, clean, "a folder holding no agent CLI stays as it was");
  assert.notEqual(second, usrBin);
  assert.equal(third, second, "/bin and /usr/bin share one shadow");
  assert.equal(shadowed.LANG, "C");
  assert.equal(environment.PATH, [clean, usrBin, bin].join(path.delimiter), "the caller's environment is left alone");

  assert.deepEqual(await detectInstalledAgents({ env: { PATH: shadowed.PATH }, platform: "linux" }), []);
  assert.equal((await run("bwrap", ["--version"], { env: { PATH: shadowed.PATH } })).stdout, "bwrap --version\n");
  assert.equal((await run("pandoc", [], { env: { PATH: shadowed.PATH } })).stdout, "pandoc\n");
  await assert.rejects(run("pi", [], { env: { PATH: shadowed.PATH } }), { code: "ENOENT" });
});

test("on this host's PATH, only the agent CLIs go: every other program stays reachable", { skip: process.platform === "win32" }, async () => {
  const shadowed = await withoutCommands({ PATH: process.env.PATH ?? "" }, agents, await scratch());
  const before = await reachable(process.env.PATH ?? ""), now = await reachable(shadowed.PATH);
  assert.deepEqual([...now].filter(name => agents.includes(name)), []);
  assert.deepEqual([...before].filter(name => !agents.includes(name) && !now.has(name)), []);
  assert.deepEqual(await detectInstalledAgents({ env: { PATH: shadowed.PATH, HOME: await scratch() } }), []);
});
