import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { GlassService } from "../electron/glass-service.mjs";
import { canvasEdit } from "../shared/canvas-edits.mjs";
import { buildMarkdownExport } from "../shared/glass-export.mjs";
import { isVideoUrl, quoteMarkFields, quoteSpan, webUrl } from "../shared/glass-quote-marks.mjs";
import { parseCanvas, serializeCanvas } from "../shared/json-canvas.mjs";

const scratch = [];
after(async () => { for (const root of scratch) await rm(root, { recursive: true, force: true }); });
const anchor = { version: 2, landmarks: [{ kind: "block", block: "Alpha beta gamma", headings: ["Note"], line: 3 }] };
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const note = "# Note\n\nAlpha beta gamma\n";

async function open() {
  const home = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-quote-")));
  scratch.push(home);
  await writeFile(path.join(home, "note.md"), note, "utf8");
  return { home, service: await new GlassService({ root: home, appData: path.join(home, ".app") }).open() };
}
const live = async service => (await service.request({ action: "list", note: "note.md" })).magnets.filter(magnet => !magnet.deleted);

test("quote fields: each kind keeps only its own fields and refuses the rest", () => {
  assert.deepEqual(quoteMarkFields("highlight", { kind: "highlight", anchor, quote: " beta\u0007 " }, false), { kind: "highlight", anchor, quote: "beta", color: "yellow" });
  assert.throws(() => quoteMarkFields("highlight", { anchor, quote: "beta", color: "black" }, false), /colour/);
  assert.throws(() => quoteMarkFields("cover", { anchor, quote: "beta", url: "https://x.org" }, false), /no url field/);
  assert.throws(() => quoteMarkFields("link", { kind: "link", anchor, quote: "beta" }, false), /http/);
  assert.throws(() => quoteMarkFields("link", { anchor, quote: "beta", url: "javascript:alert(1)" }, false), /url|link/i);
  assert.deepEqual(quoteMarkFields("cover", { revealed: true }, true), { revealed: true });
  assert.equal(webUrl("file:///etc/passwd"), null);
  assert.equal(webUrl(" https://example.org/a "), "https://example.org/a");
  assert.equal(isVideoUrl("https://youtu.be/abc"), true);
  assert.equal(isVideoUrl("https://example.org/watch"), false);
});

test("quote span finds the exact words, then ignores case and spacing", () => {
  assert.deepEqual(quoteSpan("Alpha beta gamma", "beta"), { start: 6, end: 10 });
  assert.deepEqual(quoteSpan("Alpha  Beta\ngamma", "beta gamma"), { start: 7, end: 17 });
  assert.equal(quoteSpan("Alpha", "delta"), null);
  assert.equal(quoteSpan("Alpha", ""), null);
});

test("highlight, cover and link land as glass marks, base note untouched, one Undo each", async () => {
  const { home, service } = await open();
  const before = hash(await readFile(path.join(home, "note.md")));
  await service.request({ action: "add", note: "note.md", kind: "highlight", fields: { anchor, quote: "beta", color: "blue" } });
  await service.request({ action: "add", note: "note.md", kind: "cover", fields: { anchor, quote: "gamma" } });
  await service.request({ action: "add", note: "note.md", kind: "link", fields: { anchor, quote: "Alpha", url: "https://youtu.be/x", title: "Intro" } });
  const marks = await live(service);
  assert.deepEqual(marks.map(magnet => magnet.fields.kind).sort(), ["cover", "highlight", "link"]);
  const cover = marks.find(magnet => magnet.fields.kind === "cover");
  await service.request({ action: "set", note: "note.md", magnet: cover.id, fields: { revealed: true } });
  assert.equal((await live(service)).find(magnet => magnet.id === cover.id).fields.revealed, true);
  await service.request({ action: "undo", note: "note.md" });
  assert.notEqual((await live(service)).find(magnet => magnet.id === cover.id).fields.revealed, true);
  await service.request({ action: "undo", note: "note.md" });
  assert.equal((await live(service)).length, 2);
  assert.equal(hash(await readFile(path.join(home, "note.md"))), before);
});

test("export writes a link mark as a markdown link and drops hostile urls", () => {
  const text = buildMarkdownExport({ noteName: "note", noteText: note, magnets: [
    { id: "l1", kind: "link", fields: { kind: "link", anchor, quote: "Alpha", url: "https://example.org/a>b", title: "Intro [one]" } },
  ] }).markdown;
  assert.match(text, /\[Intro \\\[one\\\]\]\(<https:\/\/example\.org\/a%3Eb>\)/);
});

test("a sketch scene arrives with the board, and one Undo takes the board away", async () => {
  const { service } = await open();
  const scene = { type: "excalidraw", version: 2, elements: [{ id: "r1", type: "rectangle", x: 0, y: 0, width: 40, height: 20 }], appState: {}, files: {} };
  const added = await service.request({ action: "board", mode: "add", note: "note.md", magnet: "sketch1", anchor, scene });
  assert.equal(added.scene.elements.length, 1);
  const loaded = await service.request({ action: "board", mode: "load", note: "note.md", magnet: "sketch1" });
  assert.equal(loaded.scene.elements[0].id, "r1");
  await service.request({ action: "undo", note: "note.md" });
  assert.equal((await live(service)).length, 0);
});

test("canvas edits: card, edge, group; bad ids and missing ends refused", () => {
  let { canvas, id: a } = canvasEdit({ nodes: [], edges: [] }, { kind: "card", text: "Pain" });
  assert.deepEqual([canvas.nodes[0].x, canvas.nodes[0].y, canvas.nodes[0].width], [0, 0, 260]);
  let b;
  ({ canvas, id: b } = canvasEdit(canvas, { kind: "card", file: "note.md#Dose", id: "dose" }));
  assert.equal(b, "dose");
  assert.equal(canvas.nodes[1].subpath, "#Dose");
  assert.ok(canvas.nodes[1].y >= 140, "a new card lands under the others");
  assert.throws(() => canvasEdit(canvas, { kind: "card", text: "x", url: "https://x.org" }), /exactly one/);
  ({ canvas } = canvasEdit(canvas, { kind: "edge", from: a, to: b, label: "leads to" }));
  assert.equal(canvas.edges[0].toEnd, "arrow");
  assert.equal(canvasEdit(canvas, { kind: "edge", from: a, to: b }).id, null);
  assert.throws(() => canvasEdit(canvas, { kind: "edge", from: a, to: "nope" }));
  ({ canvas } = canvasEdit(canvas, { kind: "group", nodes: [a, b], label: "Plan" }));
  assert.equal(canvas.nodes.filter(node => node.type === "group").length, 1);
  assert.throws(() => canvasEdit(canvas, { kind: "group", nodes: ["ghost"] }));
  assert.throws(() => canvasEdit(canvas, { kind: "card", text: "x", id: "bad id" }));
});

test("canvas save keeps the base hash, refuses a stale base, and a run undoes as one step", async () => {
  const { home, service } = await open();
  const file = path.join(home, "note.canvas");
  await writeFile(file, serializeCanvas({ nodes: [], edges: [] }), "utf8");
  const before = hash(await readFile(path.join(home, "note.md")));
  let base = hash(await readFile(file)), canvas = parseCanvas(await readFile(file, "utf8")).canvas;
  for (const text of ["One", "Two"]) {
    canvas = canvasEdit(canvas, { kind: "card", text }).canvas;
    const saved = await service.request({ action: "canvas-save", note: "note.md", board: "note.canvas", base, text: serializeCanvas(canvas), historyGroup: "run-abcd" });
    base = saved.hash;
  }
  assert.equal(parseCanvas(await readFile(file, "utf8")).canvas.nodes.length, 2);
  await assert.rejects(service.request({ action: "canvas-save", note: "note.md", board: "note.canvas", base: "0".repeat(64), text: serializeCanvas(canvas) }),
    error => error.code === "EXTERNAL_CHANGE");
  await assert.rejects(service.request({ action: "canvas-save", note: "note.md", board: "../x.canvas", base, text: serializeCanvas(canvas) }), /not valid/);
  await service.request({ action: "undo", note: "note.md" });
  assert.equal(parseCanvas(await readFile(file, "utf8")).canvas.nodes.length, 0);
  assert.equal(hash(await readFile(path.join(home, "note.md"))), before);
});
