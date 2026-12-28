import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, realpath, rename, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import { canvasRequest, dropFiles, followRename } from "../electron/canvas-store.mjs";
import { closeNote, noteOf, openNote, wrapNote } from "../shared/board-notes.mjs";

const hash = text => createHash("sha256").update(text).digest("hex");
async function vault() {
  // The app resolves the notes folder before a board sees it, and the temp folder itself may be a link.
  const home = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-canvas-")));
  const root = path.join(home, "vault");
  await mkdir(path.join(root, "Boards"), { recursive: true });
  await mkdir(path.join(root, ".obsidian"));
  await writeFile(path.join(root, "Boards", "Map.canvas"), '{"nodes":[],"edges":[]}');
  await writeFile(path.join(root, ".obsidian", "Hidden.canvas"), "{}");
  await writeFile(path.join(root, "Plexus.md"), "# Plexus\n\nSynthetic.\n");
  await writeFile(path.join(home, "Outside.canvas"), "{}");
  await writeFile(path.join(home, "Outside.md"), "# Outside\n");
  return { home, root };
}

test("boards list, read and save atomically against a base revision", async () => {
  const { root } = await vault();
  assert.deepEqual((await canvasRequest(root, { action: "list" })).files.map(file => file.file), ["Boards/Map.canvas"]);
  const board = await canvasRequest(root, { action: "read", file: "Boards/Map.canvas" });
  assert.equal(board.hash, hash('{"nodes":[],"edges":[]}'));
  const next = '{\n\t"nodes": [],\n\t"edges": [],\n\t"x": 1\n}';
  const saved = await canvasRequest(root, { action: "save", file: board.file, text: next, base: board.hash });
  assert.equal(saved.hash, hash(next));
  assert.equal(await readFile(path.join(root, "Boards", "Map.canvas"), "utf8"), next);
  await assert.rejects(canvasRequest(root, { action: "save", file: board.file, text: next, base: board.hash }), { code: "EXTERNAL_CHANGE" }, "stale base");
  await assert.rejects(canvasRequest(root, { action: "save", file: board.file, text: "[1]", base: saved.hash }), { code: "CANVAS_INVALID" });
  await assert.rejects(canvasRequest(root, { action: "save", file: "Boards/New.canvas", text: "{}", base: saved.hash }), { code: "EXTERNAL_CHANGE" }, "missing file is not the base");
  await assert.rejects(canvasRequest(root, { action: "save", file: "Boards/Map.canvas", text: "{}", base: null }), { code: "EXTERNAL_CHANGE" }, "a new board never overwrites one on disk");
});

test("an external edit while the board is dirty is refused, not overwritten", async () => {
  const { root } = await vault();
  const board = await canvasRequest(root, { action: "read", file: "Boards/Map.canvas" });
  await writeFile(path.join(root, "Boards", "Map.canvas"), '{"nodes":[],"edges":[],"other":"app"}');
  await assert.rejects(canvasRequest(root, { action: "save", file: board.file, text: '{"nodes":[]}', base: board.hash }), { code: "EXTERNAL_CHANGE" });
  assert.match(await readFile(path.join(root, "Boards", "Map.canvas"), "utf8"), /"other":"app"/);
});

test("paths stay inside the vault: no traversal, absolute, hidden, symlinked or non-board files", async () => {
  const { home, root } = await vault();
  await symlink(path.join(home, "Outside.canvas"), path.join(root, "Link.canvas"));
  await symlink(home, path.join(root, "Escape"));
  for (const file of ["../Outside.canvas", path.join(home, "Outside.canvas"), ".obsidian/Hidden.canvas", "Link.canvas", "Escape/Outside.canvas", "Plexus.md", "Boards//Map.canvas", "", 7])
    await assert.rejects(canvasRequest(root, { action: "read", file }), undefined, String(file));
  await assert.rejects(canvasRequest(root, { action: "save", file: "Escape/New.canvas", text: "{}", base: null }));
  await assert.rejects(canvasRequest(root, { action: "note", file: "../Outside.md" }));
  await assert.rejects(canvasRequest(root, { action: "note", file: "Boards/Map.canvas" }));
  await assert.rejects(canvasRequest(null, { action: "list" }), { code: "NO_FOLDER" });
  await assert.rejects(canvasRequest(root, { action: "wipe" }));
  assert.ok(!(await canvasRequest(root, { action: "list" })).files.some(file => file.file.includes("Link")));
});

test("new boards get unique names; notes for file cards read or report missing", async () => {
  const { root } = await vault();
  const first = await canvasRequest(root, { action: "create", folder: "Boards", name: "Map" });
  assert.equal(first.file, "Boards/Map 2.canvas");
  assert.deepEqual(JSON.parse(first.text), { nodes: [], edges: [] });
  const unnamed = await canvasRequest(root, { action: "create", name: "../../x:y" });
  assert.equal(unnamed.file, "x y.canvas");
  assert.equal((await canvasRequest(root, { action: "create" })).file, "Untitled board.canvas");
  assert.equal((await canvasRequest(root, { action: "note", file: "Plexus.md" })).text, "# Plexus\n\nSynthetic.\n");
  assert.deepEqual(await canvasRequest(root, { action: "note", file: "Gone.md" }), { file: "Gone.md", missing: true });
});

test("a note's board pairs beside it, or in the store home when the folder keeps stores away", async () => {
  const { home, root } = await vault();
  const peek = await canvasRequest(root, { action: "pair", note: "Plexus.md", peek: true }, { home: path.join(root, ".omarkie"), away: false });
  assert.deepEqual([peek.file, JSON.parse(peek.text).nodes.length, peek.hash], ["Plexus.canvas", 0, null]);
  await assert.rejects(readFile(path.join(root, "Plexus.canvas"), "utf8"), /ENOENT/, "a peek never makes the board");
  const beside = await canvasRequest(root, { action: "pair", note: "Plexus.md" }, { home: path.join(root, ".omarkie"), away: false });
  assert.deepEqual([beside.file, beside.home, beside.note], ["Plexus.canvas", false, "Plexus.md"]);
  assert.equal(JSON.parse(await readFile(path.join(root, "Plexus.canvas"), "utf8")).nodes.length, 0);
  const again = await canvasRequest(root, { action: "pair", note: "Plexus.md" }, { home: path.join(root, ".omarkie"), away: false });
  assert.equal(again.hash, beside.hash, "pairing twice never rewrites the board");

  const store = path.join(home, "app-data", "glass-vaults", "v1");
  await mkdir(store, { recursive: true });
  const away = await canvasRequest(root, { action: "pair", note: "Plexus.md" }, { home: store, away: true });
  assert.deepEqual([away.file, away.home], ["boards/Plexus.canvas", true]);
  await readFile(path.join(store, "boards", "Plexus.canvas"), "utf8");
  const saved = await canvasRequest(root, { action: "save", home: true, file: away.file, text: '{"nodes":[],"edges":[],"x":1}', base: away.hash }, { home: store, away: true });
  assert.equal(saved.home, true);
  assert.equal((await canvasRequest(root, { action: "read", home: true, file: away.file }, { home: store, away: true })).text, '{"nodes":[],"edges":[],"x":1}');
  assert.deepEqual((await canvasRequest(root, { action: "list" })).files.map(file => file.file), ["Boards/Map.canvas", "Plexus.canvas"], "home boards never land in the folder");
  await assert.rejects(canvasRequest(root, { action: "read", home: true, file: away.file }, { home: store, away: false }), /not valid/);
  await assert.rejects(canvasRequest(root, { action: "pair", note: "../Outside.md" }, { home: store, away: true }), /not valid/);
  await assert.rejects(canvasRequest(root, { action: "pair", note: "Map.canvas" }, { home: store, away: true }), /Markdown/);
  const fresh = path.join(home, "app-data", "glass-vaults", "v2");
  await mkdir(fresh, { recursive: true });
  const loose = await canvasRequest(root, { action: "create", name: "Untitled board" }, { home: fresh, away: true, loose: true });
  assert.deepEqual([loose.file, loose.home], ["boards/Untitled board.canvas", true], "a loose note's new board stays out of Downloads");
  assert.deepEqual((await canvasRequest(root, { action: "list" })).files.map(file => file.file), ["Boards/Map.canvas", "Plexus.canvas"]);
});

test("peeking at a note's board reads it but never makes the file, beside the note or in the store home", async () => {
  const { home, root } = await vault();
  const listing = async folder => (await readdir(folder, { recursive: true })).sort();
  const before = await listing(root);
  const empty = await canvasRequest(root, { action: "peek", note: "Plexus.md" }, { home: path.join(root, ".omarkie"), away: false });
  assert.deepEqual([empty.file, empty.missing, empty.hash, JSON.parse(empty.text).nodes.length], ["Plexus.canvas", true, null, 0]);
  assert.deepEqual(await listing(root), before, "peek writes nothing in the folder");

  const store = path.join(home, "app-data", "glass-vaults", "v1");
  await mkdir(store, { recursive: true });
  const loose = await canvasRequest(root, { action: "peek", note: "Plexus.md" }, { home: store, away: true, loose: true });
  assert.deepEqual([loose.file, loose.home, loose.missing], ["boards/Plexus.canvas", true, true]);
  assert.deepEqual(await listing(store), [], "peek makes no boards folder in app data");
  assert.deepEqual(await listing(root), before);

  const made = await canvasRequest(root, { action: "pair", note: "Plexus.md" }, { home: store, away: true, loose: true });
  const seen = await canvasRequest(root, { action: "peek", note: "Plexus.md" }, { home: store, away: true, loose: true });
  assert.deepEqual([seen.file, seen.hash, seen.missing], [made.file, made.hash, undefined], "after the first open, peek reads the same board");
  await assert.rejects(canvasRequest(root, { action: "peek", note: "../Outside.md" }, { home: store, away: true }), /not valid/);
});

const cardsOf = async file => JSON.parse(await readFile(file, "utf8")).nodes.map(node => node.file ?? node["x-omarkie-clip"].file);
const boardOf = (...files) => JSON.stringify({ nodes: files.map((file, index) => ({ id: `n${index}`, type: "file", file, x: 0, y: 0, width: 100, height: 100 })), edges: [] });

test("a renamed note keeps its board and every card keeps pointing to it, without replacing a board", async () => {
  const { root } = await vault();
  await mkdir(path.join(root, "Plexus files"));
  await writeFile(path.join(root, "Plexus files", "ink.svg"), "<svg/>");
  await writeFile(path.join(root, "Plexus.canvas"), boardOf("Plexus.md", "Plexus files/ink.svg"));
  await writeFile(path.join(root, "Boards", "Map.canvas"), JSON.stringify({ nodes: [{ id: "c", type: "text", text: "quote", x: 0, y: 0, width: 100, height: 100, "x-omarkie-clip": { file: "Plexus.md", quote: "quote" } }], edges: [] }));
  await rename(path.join(root, "Plexus.md"), path.join(root, "Boards", "Nerves.md"));
  await followRename(root, path.join(root, "Plexus.md"), path.join(root, "Boards", "Nerves.md"));
  assert.deepEqual(await cardsOf(path.join(root, "Boards", "Nerves.canvas")), ["Boards/Nerves.md", "Boards/Nerves files/ink.svg"]);
  assert.deepEqual(await cardsOf(path.join(root, "Boards", "Map.canvas")), ["Boards/Nerves.md"]);
  assert.equal((await readdir(root)).includes("Plexus.canvas"), false);

  // The name is taken by another board: both stay, and only the note cards follow.
  await writeFile(path.join(root, "Taken.canvas"), boardOf("Other.md"));
  await rename(path.join(root, "Boards", "Nerves.md"), path.join(root, "Taken.md"));
  await followRename(root, path.join(root, "Boards", "Nerves.md"), path.join(root, "Taken.md"));
  assert.deepEqual(await cardsOf(path.join(root, "Taken.canvas")), ["Other.md"]);
  assert.deepEqual(await cardsOf(path.join(root, "Boards", "Nerves.canvas")), ["Taken.md", "Boards/Nerves files/ink.svg"]);

  await rename(path.join(root, "Boards"), path.join(root, "Maps"));
  await followRename(root, path.join(root, "Boards"), path.join(root, "Maps"));
  assert.deepEqual(await cardsOf(path.join(root, "Maps", "Nerves.canvas")), ["Taken.md", "Maps/Nerves files/ink.svg"]);
});

test("a part taken off a board follows its note's new name, so Bring back returns it", async () => {
  // Bug: the list of taken-off cards kept the old name, and the next fill no longer knew them as parts of the note.
  const { root } = await vault(), key = "x-omarkie-taken-off";
  await writeFile(path.join(root, "Plexus.canvas"), JSON.stringify({ nodes: [], edges: [], [key]: [{ edges: [],
    node: { id: "off", type: "text", text: "Synthetic.", x: 0, y: 0, width: 240, height: 100, "x-omarkie-explode-id": "t:1a2b3c:10:0", "x-omarkie-clip": { file: "Plexus.md", quote: "Synthetic.", line: 3 } } }] }));
  await rename(path.join(root, "Plexus.md"), path.join(root, "Boards", "Nerves.md"));
  await followRename(root, path.join(root, "Plexus.md"), path.join(root, "Boards", "Nerves.md"));
  const [entry] = JSON.parse(await readFile(path.join(root, "Boards", "Nerves.canvas"), "utf8"))[key];
  assert.equal(entry.node["x-omarkie-clip"].file, "Boards/Nerves.md");
});

test("a note open or closed on a board follows its new name, with the parts it keeps", async () => {
  // Bug: the parts inside a closed note kept the old name, so opening it after a rename lost the way back to the note.
  const { root } = await vault(), clip = { file: "Plexus.md", quote: "Synthetic.", line: 3 };
  const part = { id: "part", type: "text", text: "Synthetic.", x: 40, y: 60, width: 240, height: 100, "x-omarkie-clip": clip };
  const open = wrapNote({ nodes: [part], edges: [] }, ["part"], { file: "Plexus.md", label: "Plexus", id: "note" });
  for (const [name, board] of [["Open", open], ["Closed", closeNote(open, "note")]]) await writeFile(path.join(root, `${name}.canvas`), JSON.stringify(board));
  await rename(path.join(root, "Plexus.md"), path.join(root, "Boards", "Nerves.md"));
  await followRename(root, path.join(root, "Plexus.md"), path.join(root, "Boards", "Nerves.md"));
  for (const name of ["Open", "Closed"]) {
    const { nodes } = openNote(JSON.parse(await readFile(path.join(root, `${name}.canvas`), "utf8")), "note");
    assert.deepEqual(nodes.map(node => [node.id, node.label, noteOf(node), node["x-omarkie-clip"]?.file]).sort(),
      [["note", "Nerves", "Boards/Nerves.md", undefined], ["part", undefined, undefined, "Boards/Nerves.md"]], name);
  }
});

test("renaming a note without a board leaves a folder of the same name alone", async () => {
  const { root } = await vault();
  await mkdir(path.join(root, "Plexus files"));
  await writeFile(path.join(root, "Plexus files", "scan.png"), "own");
  await rename(path.join(root, "Plexus.md"), path.join(root, "Nerves.md"));
  await followRename(root, path.join(root, "Plexus.md"), path.join(root, "Nerves.md"));
  assert.equal(await readFile(path.join(root, "Plexus files", "scan.png"), "utf8"), "own");
});

test("a board kept in app data follows its note through a rename and a folder rename", async () => {
  const { home, root } = await vault();
  const store = { home: path.join(home, "store"), away: true };
  await mkdir(path.join(root, "Old"));
  await writeFile(path.join(root, "Old", "Nerves.md"), "# Nerves\n");
  await mkdir(path.join(store.home, "boards"), { recursive: true });
  await writeFile(path.join(store.home, "boards", "Old - Nerves.canvas"), boardOf("Old/Nerves.md"));
  await rename(path.join(root, "Old"), path.join(root, "New"));
  await followRename(root, path.join(root, "Old"), path.join(root, "New"), store);
  assert.deepEqual(await cardsOf(path.join(store.home, "boards", "New - Nerves.canvas")), ["New/Nerves.md"]);
  await rename(path.join(root, "New", "Nerves.md"), path.join(root, "New", "Plexus 2.md"));
  await followRename(root, path.join(root, "New", "Nerves.md"), path.join(root, "New", "Plexus 2.md"), store);
  assert.deepEqual(await cardsOf(path.join(store.home, "boards", "New - Plexus 2.canvas")), ["New/Plexus 2.md"]);
});

test("a picture named in note text is found as the editor finds it, and never outside the notes folder", async () => {
  const { home, root } = await vault();
  await mkdir(path.join(root, "Ward", ".assets"), { recursive: true });
  await mkdir(path.join(root, "Deep", "er"), { recursive: true });
  await writeFile(path.join(root, "Ward", "Round.md"), "# Round\n");
  await writeFile(path.join(root, "Ward", ".assets", "pasted.png"), "beside");
  await writeFile(path.join(root, "Deep", "er", "far.avif"), "far");
  await writeFile(path.join(home, "secret.png"), "outside");
  await symlink(path.join(home, "secret.png"), path.join(root, "Ward", "link.png"));
  const shown = async reference => (await canvasRequest(root, { action: "embed", note: "Ward/Round.md", reference })).url;
  const data = (type, bytes) => `data:${type};base64,${Buffer.from(bytes).toString("base64")}`;
  assert.equal(await shown(".assets/pasted.png"), data("image/png", "beside"), "the editor's own image folder");
  assert.equal(await shown("far.avif"), data("image/avif", "far"), "found by name anywhere in the vault");
  assert.equal(await shown(path.join(root, "Ward", ".assets", "pasted.png")), data("image/png", "beside"));
  for (const refused of ["../../secret.png", path.join(home, "secret.png"), pathToFileURL(path.join(home, "secret.png")).href, "link.png", "Round.md", "missing.png"])
    assert.equal(await shown(refused), undefined, refused);
});

test("a card can be pointed at any note, PDF or picture, and anything else says why", async () => {
  const { home, root } = await vault();
  await writeFile(path.join(root, "guia.pdf"), "%PDF-1.4\n");
  await writeFile(path.join(root, "data.csv"), "a,b\n");
  await writeFile(path.join(home, "scan.png"), "scan");
  const relink = source => canvasRequest(root, { action: "relink", board: "Boards/Map.canvas", source });
  for (const name of ["Plexus.md", "guia.pdf"]) assert.deepEqual(await relink(path.join(root, name)), { file: name });
  assert.deepEqual(await relink(path.join(home, "scan.png")), { file: "Boards/Map files/scan.png" }, "a picture from outside is copied beside the board");
  await assert.rejects(relink(path.join(root, "data.csv")), /notes, PDFs and pictures/);
  await assert.rejects(relink(path.join(home, "Outside.md")), /inside the notes folder/);
});

test("dropped files are all checked before any is copied or placed", async () => {
  const { home, root } = await vault();
  await writeFile(path.join(root, "guia.pdf"), "%PDF-1.4\n");
  await writeFile(path.join(root, "data.csv"), "a,b\n");
  await writeFile(path.join(home, "scan.png"), "scan");
  const request = { board: "Boards/Map.canvas", paths: [path.join(root, "guia.pdf")] };
  const outside = path.join(home, "scan.png"), copies = () => readdir(path.join(root, "Boards", "Map files")).catch(() => []);
  for (const [sources, paths] of [
    [[outside, path.join(root, "data.csv")], []],
    [[outside, path.join(home, "Outside.md")], []],
    [[outside, ""], []],
    [[], [outside]],
    [[], []],
  ]) await assert.rejects(dropFiles(root, { ...request, paths }, sources), JSON.stringify([sources, paths]));
  assert.deepEqual(await copies(), [], "a refused drop copies nothing");
  assert.deepEqual((await dropFiles(root, request, [outside, path.join(root, "Plexus.md")])).files,
    [{ file: "Boards/Map files/scan.png", picture: true }, { file: "Plexus.md", picture: false }, { file: "guia.pdf", picture: false }]);
  assert.deepEqual(await copies(), ["scan.png"]);
});
