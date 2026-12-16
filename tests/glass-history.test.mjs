import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { GlassService } from "../electron/glass-service.mjs";
import { exportGlassNote } from "../electron/glass-export.mjs";
import { replayMerges } from "../shared/glass-merge.mjs";
import { writeGlass } from "../electron/glass-state.mjs";
import { HISTORY_DEPTH } from "../electron/glass-history.mjs";

const anchor = { version: 2, landmarks: [{ kind: "block", block: "A paragraph.", headings: ["Note"] }] };
const sticky = { kind: "sticky", text: "Remember", anchor };
const ink = { kind: "ink", tool: "pen", color: "#24292f", size: 4,
  parts: [{ box: { kind: "block" }, anchor, points: [[0.1, 0.1, 0.5], [0.3, 0.2, 0.6]] }] };
const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

async function vault(t) {
  const home = await mkdtemp(path.join(os.tmpdir(), "omarkie-history-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const root = path.join(home, "vault"), appData = path.join(home, "app-data");
  await mkdir(root); await mkdir(appData);
  await writeFile(path.join(root, "note.md"), "# Note\n\nA paragraph.\n");
  await writeFile(path.join(root, "other.md"), "# Other\n\nAnother paragraph.\n");
  const service = await new GlassService({ root, appData, device: "history-device" }).open();
  t.after(() => service.close());
  const request = (action, value = {}) => service.request({ note: "note.md", action, ...value });
  return { home, root, appData, service, request };
}
const marks = async request => (await request("list")).magnets;

test("reads, empty undo and switches create neither a store nor a history entry", async t => {
  const { root, appData, request } = await vault(t);
  for (const action of ["list", "layers", "study-state", "swap-state", "history", "undo", "redo"]) await request(action);
  await writeGlass(root, true, { appData });
  assert.deepEqual(await request("history"), { canUndo: false, canRedo: false, undoDepth: 0, redoDepth: 0 });
  await assert.rejects(stat(path.join(root, ".omarkie")), error => error.code === "ENOENT");
});

test("sticky, ink, sticker, arrow and label mutations share one ordered durable stack", async t => {
  const { request, root, service } = await vault(t);
  const additions = [
    ["sticky", sticky], ["ink", ink],
    ["sticker", { kind: "sticker", sticker: "star", anchor }],
    ["arrow", { kind: "arrow", from: { kind: "magnet", magnet: "sticky" }, to: { kind: "magnet", magnet: "sticker" } }],
    ["label", { kind: "label", target: { kind: "magnet", magnet: "sticker" }, text: "Label" }],
  ];
  for (const [magnet, fields] of additions) await request("add", { magnet, fields });
  await request("set", { magnet: "sticky", fields: { text: "Edited", x: 123, w: 300, color: "rose" } });
  await request("set", { magnet: "sticker", fields: { rotate: 90 } });
  await request("set", { magnet: "arrow", fields: { label: "Links" } });
  await request("set", { magnet: "label", fields: { dx: 33, hidden: true } });
  const final = await marks(request);
  assert.equal((await request("history")).undoDepth, 9);
  for (let remaining = 8; remaining >= 0; remaining--) assert.equal((await request("undo")).undoDepth, remaining);
  assert.deepEqual(await marks(request), []);
  for (let count = 1; count <= 9; count++) assert.equal((await request("redo")).undoDepth, count);
  assert.deepEqual(await marks(request), final);
  const journal = service.journalFor(service.notesByPath.get("note.md"));
  const lines = (await readFile(journal, "utf8")).trim().split("\n").map(JSON.parse);
  assert.ok(lines.some(record => record.op === "delete"));
  assert.ok(lines.some(record => record.op === "restore"));
  assert.ok(lines.every(record => record.opId && record.hlc));
  await service.close();
  const reopened = await new GlassService({ root, appData: service.appData, device: "history-device" }).open();
  try {
    assert.deepEqual((await reopened.request({ action: "list", note: "note.md" })).magnets, final);
    assert.equal((await reopened.request({ action: "history", note: "note.md" })).undoDepth, 0, "undo history is session-only, changes are durable");
  } finally { await reopened.close(); }
});

test("one contiguous ink gesture is one undo; another mutation breaks the group", async t => {
  const { request } = await vault(t);
  await request("add", { magnet: "stroke", fields: ink });
  const parts = ink.parts.map(part => ({ ...part, points: [[0.2, 0.2, 0.5], [0.4, 0.3, 0.6]] }));
  await request("set", { magnet: "stroke", fields: { parts }, historyGroup: "one-eraser-gesture" });
  await request("delete", { magnet: "stroke", historyGroup: "one-eraser-gesture" });
  assert.equal((await request("history")).undoDepth, 2);
  const undone = await request("undo");
  assert.deepEqual(undone.magnets[0].fields.parts, ink.parts);
  assert.deepEqual((await request("redo")).magnets, []);
  await request("undo");
  await request("add", { magnet: "sticky", fields: sticky });
  assert.equal((await request("history")).canRedo, false);
  await request("set", { magnet: "stroke", fields: { parts }, historyGroup: "one-eraser-gesture" });
  assert.equal((await request("history")).undoDepth, 3, "the reused token does not cross another mutation");
});

test("a fold joins its group's step under newer steps and is never a step of its own", async t => {
  const { request } = await vault(t);
  await request("add", { magnet: "card", fields: sticky, historyGroup: "card" });
  await request("add", { magnet: "pin", fields: { ...sticky, text: "Pin" } });
  await request("set", { magnet: "card", fields: { color: "rose" }, historyGroup: "card", historyFold: true });
  assert.equal((await request("history")).undoDepth, 2, "the fold adds no step");
  assert.deepEqual((await request("undo")).magnets.map(magnet => [magnet.id, magnet.fields.color]), [["card", "rose"]], "undo takes the newer step, not the fold");
  assert.deepEqual((await request("undo")).magnets, [], "the card's step takes its folded write with it");
  assert.equal((await request("redo")).magnets[0].fields.color, "rose");
  await request("set", { magnet: "card", fields: { color: "blue" }, historyGroup: "card", historyFold: true });
  assert.deepEqual(await request("history"), { canUndo: true, canRedo: true, undoDepth: 1, redoDepth: 1 }, "a fold keeps the redo step");
  await request("set", { magnet: "card", fields: { text: "Gone" }, historyGroup: "no-step", historyFold: true });
  assert.equal((await request("history")).undoDepth, 1, "a fold with no step of its group records nothing");
  assert.equal((await marks(request))[0].fields.text, "Gone", "and still writes");
  await assert.rejects(request("set", { magnet: "card", fields: { text: "x" }, historyFold: true }), /historyFold needs a historyGroup/);
});

test("undoing a creation leaves no trash entry; undoing a delete still restores from the trash", async t => {
  const { request } = await vault(t);
  await request("add", { magnet: "sticky", fields: sticky });
  await request("add", { magnet: "stroke", fields: ink });
  await request("delete", { magnet: "stroke" });
  assert.deepEqual((await request("list")).trash.map(item => item.id), ["stroke"]);
  assert.deepEqual((await request("undo")).trash, []);
  const undone = await request("undo");
  assert.deepEqual([undone.magnets.map(item => item.id), undone.trash], [["sticky"], []]);
  const redone = await request("redo");
  assert.deepEqual([redone.magnets.map(item => item.id).sort(), redone.trash], [["sticky", "stroke"], []]);
  assert.deepEqual((await request("redo")).trash.map(item => item.id), ["stroke"]);
});

test("optional absence stays absent, explicit null stays null, and histories are per note", async t => {
  const { request } = await vault(t);
  await request("add", { magnet: "plain", fields: { kind: "note", text: "Plain", explicit: null } });
  await request("set", { magnet: "plain", fields: { optional: null, explicit: 42 } });
  let mark = (await request("undo")).magnets[0];
  assert.equal(Object.hasOwn(mark.fields, "optional"), false);
  assert.equal(Object.hasOwn(mark.fields, "explicit"), true);
  assert.equal(mark.fields.explicit, null);
  mark = (await request("redo")).magnets[0];
  assert.equal(Object.hasOwn(mark.fields, "optional"), true);
  assert.equal(mark.fields.optional, null);
  assert.equal(mark.fields.explicit, 42);
  await request("delete", { magnet: "plain" });
  await request("restore", { magnet: "plain" });
  assert.deepEqual((await request("undo")).magnets, []);
  assert.equal((await request("undo")).magnets[0].id, "plain");
  await request("add", { note: "other.md", magnet: "other", fields: { kind: "note", text: "Other" } });
  assert.equal((await request("history", { note: "other.md" })).undoDepth, 1);
  await request("undo", { note: "other.md" });
  assert.equal((await marks(request))[0].id, "plain");
});

test("image and voice append paths are undoable without deleting their durable assets", async t => {
  const { request, service } = await vault(t);
  await request("add", { magnet: "picture", fields: { anchor }, image: { base64: png, name: "pixel.png" } });
  const picture = (await marks(request))[0];
  const file = service.journalFor(service.notesByPath.get("note.md"));
  const image = path.join(service.assetDir(file), picture.fields.asset);
  await request("voice-memo", { magnet: "memo", text: "Spoken", anchor, audio: { base64: Buffer.from("recorded webm bytes").toString("base64"), mime: "audio/webm" } });
  const before = await marks(request);
  await request("undo"); await request("undo");
  assert.deepEqual(await marks(request), []);
  assert.equal(await readFile(image, "base64"), png);
  await request("redo"); await request("redo");
  assert.deepEqual(await marks(request), before);
});

test("board scene writes undo and redo durably; loads do not enter history", async t => {
  const { request } = await vault(t);
  await request("board", { mode: "add", magnet: "board", anchor });
  const initial = await request("board", { mode: "load", magnet: "board" });
  const scene = { ...initial.scene, elements: [{ id: "shape", type: "rectangle", x: 3, y: 5 }], appState: { gridSize: 40 } };
  await request("board", { mode: "save", magnet: "board", scene });
  assert.equal((await request("history")).undoDepth, 2);
  await request("undo");
  assert.deepEqual((await request("board", { mode: "load", magnet: "board" })).scene, initial.scene);
  await request("redo");
  assert.deepEqual((await request("board", { mode: "load", magnet: "board" })).scene, scene);
});

test("imported journal changes are one undoable transaction and keep the destination's existing marks", async t => {
  const source = await vault(t), destination = await vault(t);
  await source.request("add", { magnet: "imported", fields: sticky });
  await destination.request("add", { magnet: "local", fields: { kind: "note", text: "Keep local" } });
  const bundle = path.join(source.home, "bundle");
  const exported = await exportGlassNote({ root: source.root, appData: source.appData, note: "note.md", mode: "bundle", out: bundle });
  await destination.service.importBundle(exported.out);
  assert.deepEqual((await marks(destination.request)).map(mark => mark.id).sort(), ["imported", "local"]);
  assert.equal((await destination.request("history")).undoDepth, 2);
  assert.deepEqual((await destination.request("undo")).magnets.map(mark => mark.id), ["local"]);
  assert.deepEqual((await destination.request("redo")).magnets.map(mark => mark.id).sort(), ["imported", "local"]);
});

test("external source edits warn without writing; only explicit force confirms undo and redo", async t => {
  const { root, request, service } = await vault(t);
  const file = path.join(root, "note.md"), before = await readFile(file, "utf8");
  await request("add", { magnet: "sticky", fields: sticky });
  const preview = await request("merge-preview", { magnet: "sticky" });
  await request("merge-accept", { magnet: "sticky", approved: true, expectedHash: preview.merge.baseHash });
  const after = await readFile(file, "utf8"), journal = service.journalFor(service.notesByPath.get("note.md"));
  for (const [action, expected] of [["undo", before], ["redo", after]]) {
    const external = `# Note\n\nAn external edit before ${action}.\n`;
    await writeFile(file, external);
    const journalBefore = await readFile(journal, "utf8"), historyBefore = await request("history");
    const stale = await request(action);
    assert.equal(stale.stale, true);
    assert.equal(stale.changed, false);
    assert.equal(stale.markdownChanged, false);
    assert.equal(stale.code, "GLASS_CHANGED");
    assert.equal(await readFile(file, "utf8"), external);
    assert.equal(await readFile(journal, "utf8"), journalBefore, "the warning appends no inverse events");
    assert.deepEqual(await request("history"), historyBefore, "the warning leaves both stacks intact");
    assert.equal((await request(action, { force: "true" })).stale, true, "only a boolean confirmation forces restoration");
    const restored = await request(action, { force: true });
    assert.equal(restored.changed, true);
    assert.equal(restored.markdownChanged, true);
    assert.equal(await readFile(file, "utf8"), expected);
  }
});

test("source note merge undo and redo persist bytes and reversible merge metadata", async t => {
  const { root, request, service } = await vault(t);
  const before = await readFile(path.join(root, "note.md"));
  await request("add", { magnet: "sticky", fields: sticky });
  const preview = await request("merge-preview", { magnet: "sticky" });
  const accepted = await request("merge-accept", { magnet: "sticky", approved: true, expectedHash: preview.merge.baseHash });
  assert.ok(Array.isArray(accepted.history), "the existing merge-history response stays intact");
  const after = await readFile(path.join(root, "note.md"));
  assert.notDeepEqual(after, before);
  assert.equal((await request("undo")).markdownChanged, true);
  assert.deepEqual(await readFile(path.join(root, "note.md")), before);
  const journal = service.journalFor(service.notesByPath.get("note.md"));
  assert.equal(replayMerges(await readFile(journal, "utf8"))[0].undone, true);
  await request("redo");
  assert.deepEqual(await readFile(path.join(root, "note.md")), after);
  assert.equal(replayMerges(await readFile(journal, "utf8"))[0].undone, false);
});

test("no-op and rejected mutations do not add history; layer edits join the same note stack", async t => {
  const { request } = await vault(t);
  await request("add", { magnet: "sticky", fields: sticky });
  await request("set", { magnet: "sticky", fields: { text: sticky.text } });
  await assert.rejects(request("set", { magnet: "sticky", fields: { color: "not-a-colour" } }));
  await assert.rejects(request("delete", { magnet: "sticky", historyGroup: "../invalid" }));
  assert.equal((await request("history")).undoDepth, 1);
  await request("layer", { layer: "ink", opacity: 35 });
  assert.equal((await request("history")).undoDepth, 2);
  await request("undo");
  assert.equal((await request("layers")).layers.ink.opacity, 100);
  await request("redo");
  assert.equal((await request("layers")).layers.ink.opacity, 35);
});

test("history follows a note and its canonical journal after real filesystem renames", async t => {
  const { root, request, service } = await vault(t);
  const before = await readFile(path.join(root, "note.md"), "utf8");
  await request("add", { magnet: "sticky", fields: sticky });
  const preview = await request("merge-preview", { magnet: "sticky" });
  await request("merge-accept", { magnet: "sticky", approved: true, expectedHash: preview.merge.baseHash });
  const note = service.notesByPath.get("note.md"), oldJournal = service.journalFor(note);
  await rename(path.join(root, "note.md"), path.join(root, "renamed.md"));
  await service.recordMove(note, "renamed.md");
  const newJournal = path.join(path.dirname(oldJournal), `Renamed ~${note.id}.jsonl`);
  await rename(oldJournal, newJournal);
  await service.scanJournals();
  const undone = await request("undo", { note: "renamed.md" });
  assert.equal(undone.markdownChanged, true);
  assert.equal(await readFile(path.join(root, "renamed.md"), "utf8"), before);
  await assert.rejects(stat(path.join(root, "note.md")), error => error.code === "ENOENT");
  await assert.rejects(stat(oldJournal), error => error.code === "ENOENT");
  assert.match(await readFile(newJournal, "utf8"), /"op":"merge-undo"/);
});

test("a long board session keeps a bounded undo stack and the newest save still undoes", async t => {
  const { request } = await vault(t);
  await request("board", { mode: "add", magnet: "board", anchor });
  const initial = await request("board", { mode: "load", magnet: "board" });
  const scene = x => ({ ...initial.scene, elements: [{ id: "shape", type: "rectangle", x, y: 5 }] });
  for (let x = 0; x <= HISTORY_DEPTH + 5; x++) await request("board", { mode: "save", magnet: "board", scene: scene(x) });
  assert.equal((await request("history")).undoDepth, HISTORY_DEPTH);
  await request("undo");
  assert.deepEqual((await request("board", { mode: "load", magnet: "board" })).scene, scene(HISTORY_DEPTH + 4));
});

test("saving over a parseable board that is not a scene keeps the original as a corrupt backup", async t => {
  const { root, request } = await vault(t);
  const { asset } = await request("board", { mode: "add", magnet: "board", anchor });
  const original = '{"elements":[],"appState":null}\n';
  await writeFile(path.join(root, asset), original);
  assert.equal((await request("board", { mode: "load", magnet: "board" })).corrupt, true);
  await request("board", { mode: "save", magnet: "board", scene: { type: "excalidraw", version: 2, elements: [], appState: {}, files: {} } });
  const folder = path.dirname(path.join(root, asset));
  const backups = (await readdir(folder)).filter(name => name.startsWith(`${path.basename(asset)}.corrupt-`));
  assert.equal(backups.length, 1);
  assert.equal(await readFile(path.join(folder, backups[0]), "utf8"), original);
});
