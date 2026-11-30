// Journals also arrive from outside: a sync, a shared vault, an imported bundle. The file names a
// journal line carries (asset, audio, board id) and a swap candidate's vault path must never reach
// a file outside the glass store or the vault.
import assert from "node:assert/strict";
import { appendFile, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { GlassService } from "../electron/glass-service.mjs";

const scratch = [];
after(async () => { for (const root of scratch) await rm(root, { recursive: true, force: true }); });

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const scene = { type: "excalidraw", version: 2, elements: [], appState: {}, files: {} };

// A vault with one tracked note, then foreign lines appended to its journal while the app is closed.
async function vaultWith(lines) {
  const root = await mkdtemp(path.join(tmpdir(), "omarkie-journal-names-"));
  scratch.push(root);
  const folder = path.join(root, "vault"), data = path.join(root, "app-data");
  await mkdir(folder, { recursive: true });
  await mkdir(data, { recursive: true });
  await writeFile(path.join(folder, "map.md"), "# Map\n\nContour lines.\n");
  await writeFile(path.join(root, "secret.png"), png);
  const first = await new GlassService({ root: folder, appData: data, device: "test-device" }).open();
  try { await first.request({ action: "add", note: "map.md", magnet: "m-own", text: "own pin" }); }
  finally { await first.close(); }
  const glass = path.join(folder, ".omarkie", "glass");
  const journal = path.join(glass, (await readdir(glass)).find(name => name.endsWith(".jsonl")));
  await appendFile(journal, lines.map((line, index) => `${JSON.stringify({ ...line, hlc: `1f000000000-${index}`, device: "other-device" })}\n`).join(""));
  const service = await new GlassService({ root: folder, appData: data, device: "test-device" }).open();
  return { root, service, outside: async () => (await readdir(root)).sort() };
}

const set = (magnetId, field, value) => ({ op: "set", magnetId, field, value });

test("an asset name that climbs out of the store is not read", async () => {
  const { service } = await vaultWith([
    set("m-picture", "kind", "image"), set("m-picture", "asset", "../../../../secret.png"),
    set("m-memo", "kind", "voice"), set("m-memo", "audio", "../../../../secret.png"),
  ]);
  try {
    for (const magnet of ["m-picture", "m-memo"]) {
      const answer = await service.request({ action: "asset", note: "map.md", magnet }).catch(error => ({ refused: error.message }));
      assert.equal(answer.base64, undefined, `${magnet}: no bytes from outside the store`);
      assert.ok(answer.refused, `${magnet}: the request is refused`);
    }
  } finally { await service.close(); }
});

test("a display copy and a board scene are never written outside the vault", async () => {
  const board = "../../../../escaped";
  const { service, outside } = await vaultWith([
    set("m-picture", "kind", "image"), set("m-picture", "asset", "../../../../leak.png"),
    set(board, "kind", "board"), set(board, "layer", "media"),
  ]);
  try {
    const before = await outside();
    await service.request({ action: "asset-display", note: "map.md", magnet: "m-picture", base64: png.toString("base64") }).catch(() => {});
    await service.request({ action: "board", mode: "save", note: "map.md", magnet: board, scene }).catch(() => {});
    assert.deepEqual(await outside(), before, "nothing new beside the vault folder");
  } finally { await service.close(); }
});

test("a swap candidate's vault path cannot leave the vault through an inner ..", async () => {
  const { service } = await vaultWith([]);
  try {
    await writeFile(path.join(service.root, "inside.png"), png);
    const inside = await service.swapCandidateBytes({ vaultPath: "./inside.png" });
    assert.deepEqual(inside.bytes, png, "a picture in the vault is still read");
    for (const vaultPath of ["../secret.png", "sub/../../secret.png", "./sub/../../secret.png"]) {
      const answer = await service.swapCandidateBytes({ vaultPath }).catch(error => ({ refused: error.code }));
      assert.equal(answer?.bytes, undefined, `${vaultPath}: no bytes from outside the vault`);
      assert.equal(answer?.refused, "ELEMENT_NOT_FOUND", `${vaultPath}: refused as outside the vault`);
    }
  } finally { await service.close(); }
});
