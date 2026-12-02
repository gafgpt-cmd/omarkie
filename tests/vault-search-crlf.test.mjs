import { mkdtempSync, rmSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, realpath, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DocumentStore } from "../electron/store.mjs";
import { Workspace } from "../electron/workspace.mjs";

const scratch = mkdtempSync(path.join(os.tmpdir(), "omarkie-vault-search-crlf-"));
process.once("exit", () => rmSync(scratch, { recursive: true, force: true }));

test("regex vault search anchors at the end of a line in CRLF notes as in LF notes", async () => {
  const directory = await realpath(await mkdtemp(path.join(scratch, "omarkie-search-crlf-")));
  const body = ["# Title", "- [ ] buy milk", "trailing word", ""];
  await writeFile(path.join(directory, "unix.md"), body.join("\n"));
  await writeFile(path.join(directory, "windows.md"), body.join("\r\n"));
  const store = new DocumentStore(path.join(directory, "data")), workspace = new Workspace(store.dataDir);
  const { files } = await store.scan(directory);
  const found = async query => (await workspace.search(files, query, { regex: true, caseSensitive: true })).matches
    .map(match => [match.name, match.line, match.column, match.length, match.preview]).sort();

  assert.deepEqual(await found("word$"), [["unix.md", 3, 10, 4, "trailing word"], ["windows.md", 3, 10, 4, "trailing word"]]);
  assert.deepEqual(await found("^# Title$"), [["unix.md", 1, 1, 7, "# Title"], ["windows.md", 1, 1, 7, "# Title"]]);
  assert.deepEqual(await found("milk.*"), [["unix.md", 2, 11, 4, "- [ ] buy milk"], ["windows.md", 2, 11, 4, "- [ ] buy milk"]]);
});
