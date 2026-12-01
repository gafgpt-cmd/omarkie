import assert from "node:assert/strict";
import { mkdir, mkdtemp, open, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { GlassService, lastCompleteOffset } from "../electron/glass-service.mjs";
import { exportGlassNote, importGlassBundle } from "../electron/glass-export.mjs";
import { parseStudyText } from "../shared/srs-core.mjs";
import { canvasLimits, groupNodes } from "../shared/json-canvas.mjs";

async function tempDir(prefix = "omarkie-bughunt-") {
  return mkdtemp(path.join(os.tmpdir(), prefix));
}

test("lastCompleteOffset returns null on short read when a journal shrinks under the probe", async () => {
  const dir = await tempDir();
  try {
    const file = path.join(dir, "shrink.jsonl");
    await writeFile(file, '{"op":"a"}\n{"op":"b"}\n', "utf8"); // 22 bytes
    const handle = await open(file, "r");
    try {
      assert.equal(await lastCompleteOffset(handle, 100), null);
      assert.equal(await lastCompleteOffset(handle, 22), 22);
    } finally {
      await handle.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("ensureStudyCard writes rev on edits so reverting A -> B -> A persists across replay", async () => {
  const vault = await tempDir("omarkie-srs-rev-");
  const appData = await tempDir("omarkie-srs-data-");
  const service = new GlassService({ root: vault, appData });
  try {
    await writeFile(path.join(vault, "note.md"), "# Note\n\nAlpha\n", "utf8");
    await service.open();
    await service.request({ action: "srs-card", note: "note.md", magnet: "m1", front: "Q1", back: "A1" });
    await service.request({ action: "srs-card", note: "note.md", magnet: "m1", front: "Q2", back: "A2" });
    const reverted = await service.request({ action: "srs-card", note: "note.md", magnet: "m1", front: "Q1", back: "A1" });
    assert.equal(reverted.card.front, "Q1");
    assert.equal(reverted.card.back, "A1");
    const study = await service.readStudy();
    const card = [...study.cards.values()].find(item => item.magnet === "m1");
    assert.equal(card?.front, "Q1");
    assert.equal(card?.back, "A1");
  } finally {
    await service.close();
    await rm(vault, { recursive: true, force: true });
    await rm(appData, { recursive: true, force: true });
  }
});

test("GlassService rejects unknown ocr dispatch cleanly and resolves board assets inside outside storeDir", async () => {
  const vault = await tempDir("omarkie-board-store-");
  const appData = await tempDir("omarkie-board-data-");
  const service = new GlassService({ root: vault, appData });
  try {
    await mkdir(path.join(vault, ".omarkie"), { recursive: true });
    await writeFile(path.join(vault, ".omarkie", "settings.json"), JSON.stringify({ version: 1, vaultId: "outside-board-01", mode: "outside" }), "utf8");
    await writeFile(path.join(vault, "note.md"), "# Note\n\nBody\n", "utf8");
    await service.open();
    assert.equal(service.mode, "outside");
    assert.notEqual(service.storeDir, path.join(vault, ".omarkie"));
    await assert.rejects(() => service.request({ action: "ocr", note: "note.md" }), /Unknown Glass action/);
    await service.request({ action: "board", mode: "add", note: "note.md", magnet: "board1" });
    const asset = service.boardAssetPath("board1");
    assert.equal(asset.absolute, path.join(service.storeDir, "assets", "boards", "board1.excalidraw.json"));
    const saved = JSON.parse(await readFile(asset.absolute, "utf8"));
    assert.ok(Array.isArray(saved.elements));
  } finally {
    await service.close();
    await rm(vault, { recursive: true, force: true });
    await rm(appData, { recursive: true, force: true });
  }
});

test("symlink path-traversal is blocked in swapCandidateBytes, resolveImageReference, and importGlassBundle", async () => {
  const vault = await tempDir("omarkie-sym-vault-");
  const outside = await tempDir("omarkie-sym-out-");
  const appData = await tempDir("omarkie-sym-data-");
  const service = new GlassService({ root: vault, appData });
  try {
    const secretPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const secretFile = path.join(outside, "secret.png");
    await writeFile(secretFile, secretPng);
    await writeFile(path.join(vault, "note.md"), "# Note\n\nBody\n", "utf8");
    await symlink(secretFile, path.join(vault, "leak.png"));
    await symlink(outside, path.join(vault, "linked-dir"));
    await symlink(outside, path.join(vault, "attachments"));
    await service.open();
    await assert.rejects(() => service.swapCandidateBytes({ vaultPath: "leak.png" }), /outside this vault/i);
    await assert.rejects(() => service.swapCandidateBytes({ vaultPath: "linked-dir/secret.png" }), /outside this vault/i);
    assert.equal(await service.resolveImageReference("leak.png", path.join(vault, "note.md")), undefined);
    assert.equal(await service.resolveImageReference("linked-dir/secret.png", path.join(vault, "note.md")), undefined);
    assert.equal(await service.resolveImageReference("secret.png", path.join(vault, "note.md")), undefined);

    const bundle = await tempDir("omarkie-sym-bundle-");
    try {
      await writeFile(path.join(bundle, "escape.md"), "# Escaped\n", "utf8");
      await writeFile(path.join(bundle, "omarkie-bundle.json"), JSON.stringify({ version: 1, note: "linked-dir/escape.md" }), "utf8");
      await assert.rejects(() => importGlassBundle({ root: vault, bundle, appData }), /outside this vault/i);
    } finally {
      await rm(bundle, { recursive: true, force: true });
    }

    const assetBundle = await tempDir("omarkie-sym-assets-");
    try {
      await mkdir(path.join(assetBundle, ".omarkie", "glass"), { recursive: true });
      await mkdir(path.join(assetBundle, ".omarkie", "assets"), { recursive: true });
      await writeFile(path.join(assetBundle, "assets-esc.md"), "# Esc\n", "utf8");
      await writeFile(path.join(assetBundle, "omarkie-bundle.json"), JSON.stringify({ version: 1, note: "assets-esc.md" }), "utf8");
      await writeFile(path.join(assetBundle, ".omarkie", "glass", "assets-esc ~abcd1234.jsonl"), "", "utf8");
      await symlink(outside, path.join(assetBundle, ".omarkie", "assets", "assets-esc ~abcd1234"));
      await assert.rejects(() => importGlassBundle({ root: vault, bundle: assetBundle, appData }), /not readable/i);
    } finally {
      await rm(assetBundle, { recursive: true, force: true });
    }

    const multi = await tempDir("omarkie-multi-bundle-");
    try {
      await mkdir(path.join(multi, ".omarkie", "glass"), { recursive: true });
      await writeFile(path.join(multi, "ok.md"), "# Ok\n", "utf8");
      await writeFile(path.join(multi, "omarkie-bundle.json"), JSON.stringify({ version: 1, note: "ok.md" }), "utf8");
      await writeFile(path.join(multi, ".omarkie", "glass", "a ~aaaa.jsonl"), "", "utf8");
      await writeFile(path.join(multi, ".omarkie", "glass", "b ~bbbb.jsonl"), "", "utf8");
      await assert.rejects(() => importGlassBundle({ root: vault, bundle: multi, appData }), /at most one glass journal/i);
    } finally {
      await rm(multi, { recursive: true, force: true });
    }
  } finally {
    await service.close();
    await rm(vault, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
    await rm(appData, { recursive: true, force: true });
  }
});

test("parseStudyText keeps reviews and suspensions ordered before the first card line after union merge", () => {
  const lines = [
    JSON.stringify({ op: "review", id: "c1", rating: "good", at: "2026-01-02T00:00:00.000Z" }),
    JSON.stringify({ op: "card-suspension", id: "c1", suspended: true, by: "deck" }),
    JSON.stringify({ op: "card", id: "c1", noteId: "n1", note: "a.md", magnet: "m1", front: "Q", back: "A", source: "label", created: "2026-01-01T00:00:00.000Z" }),
  ].join("\n");
  const parsed = parseStudyText(lines);
  assert.equal(parsed.reviews.length, 1);
  assert.equal(parsed.cards.get("c1")?.suspended, true);
  assert.equal(parsed.cards.get("c1")?.suspendedBy, "deck");
  assert.equal(parsed.invalid, 0);
});

test("groupNodes enforces canvasLimits.nodes", () => {
  const nodes = Array.from({ length: canvasLimits.nodes }, (_, i) => ({
    id: `n${i}`, type: "text", text: "x", x: i * 10, y: 0, width: 100, height: 60,
  }));
  assert.throws(() => groupNodes({ nodes, edges: [] }, ["n0"]), /CANVAS_TOO_LARGE|limited to/i);
});

test("exportGlassNote blocks exporting into an outside glass store", async () => {
  const vault = await tempDir("omarkie-exp-vault-");
  const appData = await tempDir("omarkie-exp-data-");
  const linkDir = await tempDir("omarkie-exp-link-");
  const service = new GlassService({ root: vault, appData });
  try {
    await mkdir(path.join(vault, ".omarkie"), { recursive: true });
    await writeFile(path.join(vault, ".omarkie", "settings.json"), JSON.stringify({ version: 1, vaultId: "outside-export-01", mode: "outside" }), "utf8");
    await writeFile(path.join(vault, "note.md"), "# Note\n\nAlpha\n", "utf8");
    await service.open();
    assert.equal(service.mode, "outside");
    assert.notEqual(service.storeDir, path.join(vault, ".omarkie"));
    await service.request({ action: "add", note: "note.md", fields: { kind: "sticky", text: "Hi", color: "yellow", x: 0, y: 0, w: 180, h: 120, anchor: { version: 2, landmarks: [{ kind: "block", block: "Alpha", headings: ["Note"], line: 3 }] } } });
    await assert.rejects(
      () => exportGlassNote({ root: vault, note: "note.md", mode: "flat", out: path.join(service.storeDir, "leak.md"), appData }),
      /cannot write inside the glass store/i,
    );
    await assert.rejects(
      () => exportGlassNote({ root: vault, note: "note.md", mode: "flat", out: path.join(service.storeDir, "..leak.md"), appData }),
      /cannot write inside the glass store/i,
    );
    await symlink(service.storeDir, path.join(linkDir, "via-store"));
    await assert.rejects(
      () => exportGlassNote({ root: vault, note: "note.md", mode: "flat", out: path.join(linkDir, "via-store", "new-sub", "leak.md"), appData }),
      /cannot write inside the glass store/i,
    );
  } finally {
    await service.close();
    await rm(vault, { recursive: true, force: true });
    await rm(appData, { recursive: true, force: true });
    await rm(linkDir, { recursive: true, force: true });
  }
});

test("study-state on an uninitialized vault stays read-only and never poisons pending writes", async () => {
  const vault = await tempDir("omarkie-study-init-");
  const appData = await tempDir("omarkie-study-data-");
  const service = new GlassService({ root: vault, appData });
  try {
    await writeFile(path.join(vault, "note.md"), "# Note\n\nAlpha\n", "utf8");
    await service.open();
    assert.equal(service.initialized, false);
    const state = await service.request({ action: "study-state", note: "note.md" });
    assert.deepEqual(state, { note: "note.md", exam: false, labelsHidden: false });
    assert.equal(service.initialized, false);
    assert.equal(service.status().pending, 0);
    assert.equal(service.status().error, null);

    await assert.rejects(() => service.writeLine(undefined, '{"op":"x"}\n'), /path is missing/i);
    assert.equal(service.status().pending, 0);

    const added = await service.request({
      action: "add",
      note: "note.md",
      magnet: "m-1",
      fields: { kind: "sticky", text: "Hi", anchor: { landmarks: [{ kind: "block", block: "Alpha", headings: ["Note"], line: 3 }] } },
    });
    assert.equal(added.saved, true);
    assert.equal(added.pending, 0);
    assert.equal(added.magnet.fields.text, "Hi");
  } finally {
    await service.close();
    await rm(vault, { recursive: true, force: true });
    await rm(appData, { recursive: true, force: true });
  }
});

test("study-set, reading-set, and layer initialize an uninitialized vault before writing", async () => {
  for (const [label, run] of [
    ["study-set", service => service.request({ action: "study-set", note: "note.md", exam: true })],
    ["reading-set", service => service.request({ action: "reading-set", note: "note.md", bookmark: { offset: 8, before: "# Note\n\n", after: "Alpha\n" } })],
    ["layer", service => service.request({ action: "layer", note: "note.md", layer: "notes", visible: false })],
  ]) {
    const vault = await tempDir(`omarkie-init-${label}-`);
    const appData = await tempDir(`omarkie-init-${label}-data-`);
    const service = new GlassService({ root: vault, appData });
    try {
      await writeFile(path.join(vault, "note.md"), "# Note\n\nAlpha\n", "utf8");
      await service.open();
      assert.equal(service.initialized, false, `${label}: starts uninitialized`);
      await run(service);
      assert.equal(service.initialized, true, `${label}: initialized on write`);
      assert.equal(service.status().pending, 0, `${label}: no stuck pending writes`);
      assert.equal(service.status().error, null, `${label}: no write error`);
    } finally {
      await service.close();
      await rm(vault, { recursive: true, force: true });
      await rm(appData, { recursive: true, force: true });
    }
  }
});
