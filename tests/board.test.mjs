import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { GlassService } from "../electron/glass-service.mjs";

test("a board is one Media-layer magnet whose Excalidraw scene lives under .omarkie/assets/boards", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "omarkie-board-"));
  const appData = path.join(root, "appdata"), vault = path.join(root, "vault");
  await mkdir(vault);
  await writeFile(path.join(vault, "note.md"), "# Board\n\nA paragraph.\n");
  const service = await new GlassService({ root: vault, appData }).open({ passive: false });
  try {
    const added = await service.request({ action: "board", mode: "add", note: "note.md", magnet: "board1", name: "Pathway" });
    assert.equal(added.magnet.fields.kind, "board");
    assert.equal(added.magnet.fields.layer, "media");
    assert.equal(added.magnet.fields.name, "Pathway");
    assert.equal(added.asset, ".omarkie/assets/boards/board1.excalidraw.json");
    const blank = JSON.parse(await readFile(path.join(vault, added.asset), "utf8"));
    assert.equal(blank.type, "excalidraw");
    assert.deepEqual(blank.elements, []);

    const scene = { type: "excalidraw", version: 2, source: "test", elements: [{ id: "rect", type: "rectangle", x: 1, y: 2 }],
      appState: { gridSize: 20, collaborators: new Map(), selectedElementIds: { rect: true } }, files: { ignored: { dataURL: "https://example.com/x.png" } } };
    const saved = await service.request({ action: "board", mode: "save", note: "note.md", magnet: "board1", scene });
    assert.ok(saved.bytes > 0);
    const disk = JSON.parse(await readFile(path.join(vault, saved.asset), "utf8"));
    assert.equal(disk.elements[0].id, "rect");
    assert.equal(disk.appState.gridSize, 20);
    assert.equal(disk.appState.collaborators, undefined);
    assert.deepEqual(disk.files, {}, "non-data URLs never enter the vault");

    const loaded = await service.request({ action: "board", mode: "load", note: "note.md", magnet: "board1" });
    assert.equal(loaded.scene.elements[0].id, "rect");
    assert.equal(loaded.corrupt, false);
  } finally {
    await service.close();
  }
});

test("a saved board also writes its picture: an SVG with the scene embedded, which reopens when the JSON is gone", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "omarkie-board-svg-"));
  const appData = path.join(root, "appdata"), vault = path.join(root, "vault");
  await mkdir(vault);
  await writeFile(path.join(vault, "note.md"), "# Board\n\nA paragraph.\n");
  const service = await new GlassService({ root: vault, appData }).open({ passive: false });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><!-- svg-source:excalidraw --><metadata><!-- payload-type:application/vnd.excalidraw+json --><!-- payload-version:2 --><!-- payload-start -->eyJ9<!-- payload-end --></metadata><rect width="10" height="10"/></svg>`;
  try {
    await service.request({ action: "board", mode: "add", note: "note.md", magnet: "pic", name: "Pathway" });
    const scene = { type: "excalidraw", version: 2, elements: [{ id: "rect", type: "rectangle", x: 1, y: 2 }], appState: {}, files: {} };
    const saved = await service.request({ action: "board", mode: "save", note: "note.md", magnet: "pic", scene, svg });
    assert.equal(saved.picture, ".omarkie/assets/boards/pic.excalidraw.svg");
    const picture = await readFile(path.join(vault, saved.picture), "utf8");
    assert.match(picture, /^<svg /);
    assert.match(picture, /payload-type:application\/vnd\.excalidraw\+json/);

    const sceneFile = path.join(vault, saved.asset), sceneBytes = await readFile(sceneFile, "utf8");
    const changed = { ...scene, elements: [{ id: "moved", type: "rectangle", x: 9, y: 9 }] };
    for (const bad of ["<p>no</p>", svg.replace("<rect", "<script>alert(1)</script><rect"), svg.replace("<rect", "<rect onload=\"x()\""), svg.replace("<rect", "<a href=\"javascript:x()\"/><rect"), svg.replace("<rect", "<style>a{background:url(javascript:x)}</style><rect"), svg.replace(/<metadata>.*<\/metadata>/, "")])
      await assert.rejects(service.request({ action: "board", mode: "save", note: "note.md", magnet: "pic", scene: changed, svg: bad }));
    assert.equal(await readFile(path.join(vault, saved.picture), "utf8"), picture, "a refused picture never replaces the saved one");
    assert.equal(await readFile(sceneFile, "utf8"), sceneBytes, "a refused picture leaves the saved scene untouched");
    // A drawn label is text, not a script: "JavaScript:" in it saves.
    const label = svg.replace("<rect", "<text>JavaScript: event loop</text><rect");
    assert.equal((await service.request({ action: "board", mode: "save", note: "note.md", magnet: "pic", scene, svg: label })).picture, saved.picture);
    await service.request({ action: "board", mode: "save", note: "note.md", magnet: "pic", scene, svg });

    await rename(path.join(vault, saved.asset), path.join(root, "moved.json"));
    const loaded = await service.request({ action: "board", mode: "load", note: "note.md", magnet: "pic" });
    assert.equal(loaded.svg, picture, "the renderer gets the picture to read its embedded scene");
    assert.equal(loaded.corrupt, false);
  } finally {
    await service.close();
  }
});
