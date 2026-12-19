import { rmSync } from "node:fs";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { decode } from "@toon-format/toon";
import electron from "electron";
import { expect } from "playwright/test";
import { desktopElectron as launch } from "./desktop-launch.mjs";
import { GlassService } from "../electron/glass-service.mjs";
import { exportGlassNote } from "../electron/glass-export.mjs";
import { endpointExists } from "../electron/tutor-transport.mjs";
import { closeElectron, headlessArguments, isolatedEnvironment } from "./desktop-window.mjs";

const home = await realpath(await mkdtemp(path.join(tmpdir(), "omarkie-axi-glass-import-")));
process.once("exit", () => rmSync(home, { recursive: true, force: true }));
const source = path.join(home, "source"), live = path.join(home, "live"), closed = path.join(home, "closed");
await Promise.all([source, live, closed].map(directory => mkdir(directory)));
const note = "incoming.md", magnet = "m-incoming", text = "Bring this pinned reminder.";
const content = `# Incoming\n\n${text}\n`;
await writeFile(path.join(source, note), content, "utf8");
const service = await new GlassService({ root: source, appData: home, device: "fixture" }).open();
try {
  await service.request({ action: "add", note, magnet, fields: { kind: "sticky", text, color: "yellow", x: 8, y: 10, w: 232, h: 168,
    anchor: { landmarks: [{ kind: "block", block: text, headings: ["Incoming"], line: 3 }] } } });
} finally { await service.close(); }
const bundle = (await exportGlassNote({ root: source, note, mode: "bundle", out: home, appData: home })).out;
const record = { id: "existing", name: "existing.md", path: path.join(live, "existing.md"), content: "# Already open\n\nKeep this note.\n" };
await writeFile(record.path, record.content, "utf8");
await writeFile(path.join(home, "session.json"), JSON.stringify({ version: 1, activeId: record.id, folder: live, documents: [{ ...record,
  savedContent: record.content, diskHash: createHash("sha256").update(record.content).digest("hex"), lineEnding: "\n" }] }), "utf8");
const env = await isolatedEnvironment({ ...process.env, OMARKIE_DATA_DIR: home, OMARKIE_LANGUAGE: "en" });
delete env.OMARKIE_DEV_URL; delete env.ELECTRON_RUN_AS_NODE;
const entry = fileURLToPath(new URL("../electron/omarkie-axi.mjs", import.meta.url));
async function axi(vault, ...args) {
  const { stdout } = await promisify(execFile)(electron, [entry, ...args, "--vault", vault], { cwd: vault,
    env: { ...env, ELECTRON_RUN_AS_NODE: "1" }, timeout: 30_000 });
  return decode(stdout);
}

const imported = await axi(closed, "import", "--bundle", bundle);
assert.equal(imported.note, note);
assert.equal(await readFile(path.join(closed, note), "utf8"), content);
const closedStore = await new GlassService({ root: closed, appData: home, device: "fixture" }).open();
try { assert.deepEqual((await closedStore.request({ action: "list", note })).magnets.map(mark => mark.id), [magnet]); }
finally { await closedStore.close(); }

const app = await launch.launch({ args: [process.cwd(), ...headlessArguments], env });
try {
  const page = await app.firstWindow();
  await expect(page.locator(".document-editor:not([hidden])").getByRole("heading", { name: "Already open" })).toBeVisible();
  await expect.poll(() => endpointExists(live, "glass")).toBe(true);
  await axi(live, "glass", "add", "--note", record.name, "--near", "Keep this note.", "--text", "Existing mark", "--magnet", "m-existing");
  assert.equal((await axi(live, "import", "--bundle", bundle)).note, note);
  const importedGlass = await axi(live, "glass", "list", "--note", note);
  assert.deepEqual(importedGlass.magnets.map(mark => [mark.id, mark.fields.text]), [[magnet, text]], "the open service knows the imported note without a restart");
  assert.deepEqual((await axi(live, "glass", "list", "--note", record.name)).magnets.map(mark => mark.id), ["m-existing"]);
  assert.equal(await readFile(record.path, "utf8"), record.content);
  console.log("axi-glass-import-desktop: closed and live CLI imports passed");
} finally { await closeElectron(app); }
