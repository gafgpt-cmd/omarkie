// Every registered command has a menu entry and a handler, and every desktop feature the app exposes is used by the window.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import groups from "../shared/commands.json" with { type: "json" };

const sources = async (...folders) => {
  const files = [];
  for (const folder of folders) for (const entry of await readdir(folder, { recursive: true, withFileTypes: true }))
    if (entry.isFile() && /\.(ts|tsx|mjs|cjs)$/.test(entry.name)) files.push(path.join(entry.parentPath, entry.name));
  return (await Promise.all(files.map(file => readFile(file, "utf8")))).join("\n");
};
const actions = groups.flatMap(group => group.items.map(item => item.action));
const quoted = (text, value) => new RegExp(`["'\`]${value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["'\`]`).test(text);

test("every registered command shows in the window's menu bar", async () => {
  const menu = await readFile("src/components/MenuBar.tsx", "utf8");
  // The menu bar moves a few commands to its app menu; any command it drops must land there.
  const moved = JSON.parse(/const appMenu = .*?\.\.\.(\[[^\]]*\])\.map/.exec(menu)[1]);
  const dropped = JSON.parse(/group\.items\.filter\(item => !(\[[^\]]*\])\.includes/.exec(menu)[1]);
  assert.deepEqual(dropped.filter(action => !moved.includes(action)), [], "commands dropped from the menu bar without an app-menu entry");
  for (const action of moved) assert.ok(actions.includes(action), `${action} is in the app menu but not registered`);
  assert.equal(new Set(actions).size, actions.length, "an action is registered twice");
});

test("every registered command has a handler", async () => {
  const code = await sources("src", "shared");
  // Pattern handlers such as /^heading-([0-6])$/ cover whole command families.
  const patterns = [...code.matchAll(/\/(\^[a-z]{3,}-[^/\n]*\$)\//g)].flatMap(([, source]) => { try { return [new RegExp(source)]; } catch { return []; } });
  const unhandled = actions.filter(action => !quoted(code, action)
    && !(action.startsWith("table-") && quoted(code, action.slice(6)))
    && !patterns.some(pattern => pattern.test(action)));
  assert.deepEqual(unhandled, [], "commands in the menu that nothing handles");
});

test("every desktop feature the app exposes is used by the window", async () => {
  const preload = await readFile("electron/preload.cjs", "utf8");
  const exposed = [...preload.matchAll(/^ {2}([a-zA-Z]+):/gm)].map(([, name]) => name);
  assert.ok(exposed.length > 40, "the preload method list was read");
  const window = await sources("src");
  assert.deepEqual(exposed.filter(name => !new RegExp(`\\b${name}\\b`).test(window)), [], "desktop features with no way to reach them from the window");
});
