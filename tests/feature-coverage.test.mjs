// Every menu command and every desktop feature maps to a UI entry; the table in docs/ matches.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import groups from "../shared/commands.json" with { type: "json" };
import { buttons, doc, exposed, ipc, render } from "../scripts/feature-coverage.mjs";

const actions = new Set(groups.flatMap(group => group.items.map(item => item.action)));
const source = async () => {
  const files = [];
  for (const entry of await readdir("src", { recursive: true, withFileTypes: true }))
    if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) files.push(path.join(entry.parentPath, entry.name));
  return (await Promise.all(files.map(file => readFile(file, "utf8")))).join("\n");
};

test("every desktop feature has a reachable entry", async () => {
  const names = await exposed(), code = await source();
  assert.ok(names.length > 40, "the preload method list was read");
  assert.deepEqual(names.filter(name => !ipc[name]), [], "desktop features with no UI entry: add them to scripts/feature-coverage.mjs");
  assert.deepEqual(Object.keys(ipc).filter(name => !names.includes(name)), [], "entries for features the preload no longer exposes");
  for (const [name, entry] of Object.entries(ipc)) {
    if (entry.command) assert.ok(actions.has(entry.command), `${name}: ${entry.command} is not a registered command`);
    else if (entry.ui) assert.ok(entry.anchor && code.includes(entry.anchor), `${name}: the control ${entry.ui} is gone from src (${entry.anchor})`);
    else assert.ok(entry.internal?.trim(), `${name}: no command, control or internal reason`);
  }
  for (const action of Object.keys(buttons)) assert.ok(actions.has(action), `${action} is on a bar but not registered`);
});

test("docs/feature-coverage.md is current", async () => {
  const table = await render();
  assert.doesNotMatch(table, /\*\*(missing|unknown command)/);
  assert.equal(await readFile(doc, "utf8"), table, "run node scripts/feature-coverage.mjs");
});
