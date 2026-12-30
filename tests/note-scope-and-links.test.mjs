import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import fc from "fast-check";
import { GlassService } from "../electron/glass-service.mjs";
import { authorizeVaultRoot, resolveNoteScope } from "../electron/note-scope.mjs";
import { readingStore } from "../electron/reading-store.mjs";
import { DocumentStore } from "../electron/store.mjs";
import { keepStoresAway, storeHomesIn } from "../electron/store-home.mjs";

const dirLinkType = process.platform === "win32" ? "junction" : "dir";
const fileNameOrder = new Intl.Collator("zh-CN", { numeric: true });
const listedExtension = /\.(md|markdown|mdown|base)$/i;

// Independent reference walk of an abstract folder graph with symlinks and cycles:
// computes expected listed relative paths and canonical targets without calling production code.
function referenceWalk(graph, rootId, limits) {
  const entries = [];
  const active = new Set([rootId]);
  let truncated = false;

  function walk(dirId, prefix, depth) {
    const node = graph.dirs[dirId];
    const children = [...node.entries].sort((a, b) => fileNameOrder.compare(a.name, b.name));
    for (const child of children) {
      if (child.name.startsWith(".") || child.name === "node_modules") continue;
      const rel = prefix ? `${prefix}/${child.name}` : child.name;
      if (child.kind === "dir") {
        const targetId = child.targetDir;
        if (targetId === null || active.has(targetId)) continue;
        if (entries.length >= limits.entries) { truncated = true; return; }
        entries.push({ rel, isDirectory: true, targetDir: targetId });
        if (depth < limits.depth) {
          active.add(targetId);
          walk(targetId, rel, depth + 1);
          active.delete(targetId);
        } else {
          truncated = true;
        }
      } else if (child.kind === "file") {
        if (child.broken) continue;
        const checkedName = child.symlink ? child.targetName : child.name;
        if (!listedExtension.test(checkedName)) continue;
        if (entries.length >= limits.entries) { truncated = true; return; }
        entries.push({ rel, isDirectory: false, targetKey: child.targetKey });
      }
    }
  }

  walk(rootId, "", 0);
  return { entries, truncated };
}

// Formal Rule 1 (property test): scanning any folder containing real directories, symlinked
// notes/folders, broken links, non-Markdown targets, and symlink cycles terminates, lists every
// reachable Markdown/Base file within depth and entry bounds, omits broken and non-Markdown
// targets, and never loops infinitely.
test("property: symlink folder listing terminates, matches reachable Markdown/Base files, and skips cycles and non-Markdown targets", { skip: process.platform === "win32" }, async () => {
  const numRuns = Number(process.env.OMARKIE_FV_RUNS) || 60;
  const seed = 0x5eed2026;
  const extArb = fc.constantFrom(".md", ".markdown", ".base", ".txt", ".png");
  const graphArb = fc.record({
    extraDirs: fc.integer({ min: 1, max: 4 }),
    files: fc.array(fc.record({
      dir: fc.integer({ min: 0, max: 4 }),
      ext: extArb,
      hidden: fc.boolean(),
    }), { minLength: 1, maxLength: 8 }),
    dirLinks: fc.array(fc.record({
      from: fc.integer({ min: 0, max: 4 }),
      to: fc.integer({ min: 0, max: 4 }),
      broken: fc.boolean(),
    }), { minLength: 1, maxLength: 8 }),
    fileLinks: fc.array(fc.record({
      from: fc.integer({ min: 0, max: 4 }),
      targetIdx: fc.integer({ min: 0, max: 7 }),
      asMdName: fc.boolean(),
      broken: fc.boolean(),
    }), { minLength: 0, maxLength: 6 }),
  });

  await fc.assert(fc.asyncProperty(graphArb, async spec => {
    const base = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-fv-links-")));
    try {
      const dirCount = spec.extraDirs + 1; // 0 is root, 1..extraDirs are external target dirs
      const dirPaths = [];
      const graph = { dirs: [] };
      for (let i = 0; i < dirCount; i++) {
        const dirPath = path.join(base, i === 0 ? "root" : `ext-${i}`);
        await mkdir(dirPath, { recursive: true });
        dirPaths.push(dirPath);
        graph.dirs.push({ entries: [] });
      }
      const createdFiles = [];
      for (let i = 0; i < spec.files.length; i++) {
        const item = spec.files[i];
        const dirIdx = item.dir % dirCount;
        const name = `${item.hidden ? ".hidden" : "file"}-${i}${item.ext}`;
        const filePath = path.join(dirPaths[dirIdx], name);
        await writeFile(filePath, `# Note ${i}\n`, "utf8");
        createdFiles.push({ path: filePath, name, ext: item.ext });
        graph.dirs[dirIdx].entries.push({ kind: "file", name, symlink: false, broken: false, targetName: name, targetKey: filePath });
      }
      for (let i = 0; i < spec.dirLinks.length; i++) {
        const edge = spec.dirLinks[i];
        const fromIdx = edge.from % dirCount;
        const toIdx = edge.to % dirCount;
        const name = `dlink-${i}`;
        const linkPath = path.join(dirPaths[fromIdx], name);
        const target = edge.broken ? path.join(base, `missing-dir-${i}`) : dirPaths[toIdx];
        await symlink(target, linkPath, dirLinkType);
        graph.dirs[fromIdx].entries.push({ kind: "dir", name, targetDir: edge.broken ? null : toIdx });
      }
      for (let i = 0; i < spec.fileLinks.length; i++) {
        const edge = spec.fileLinks[i];
        const fromIdx = edge.from % dirCount;
        const targetFile = createdFiles[edge.targetIdx % createdFiles.length];
        const name = edge.asMdName ? `flink-${i}.md` : `flink-${i}`;
        const linkPath = path.join(dirPaths[fromIdx], name);
        const target = edge.broken ? path.join(base, `missing-file-${i}.md`) : targetFile.path;
        await symlink(target, linkPath);
        graph.dirs[fromIdx].entries.push({
          kind: "file",
          name,
          symlink: true,
          broken: edge.broken,
          targetName: targetFile.name,
          targetKey: targetFile.path,
        });
      }

      const limits = { entries: 1000, depth: 8 };
      const expected = referenceWalk(graph, 0, limits);
      const store = new DocumentStore(path.join(base, "data"));
      const actual = await store.scan(dirPaths[0]);

      const actualShape = actual.files.map(entry => ({
        rel: entry.relative.split(path.sep).join("/"),
        isDirectory: entry.isDirectory === "true",
        targetKey: entry.isDirectory === "true" ? undefined : (entry.target ?? entry.path),
      }));
      const expectedShape = expected.entries.map(entry => ({
        rel: entry.rel,
        isDirectory: entry.isDirectory,
        targetKey: entry.isDirectory ? undefined : entry.targetKey,
      }));
      assert.deepEqual(actualShape, expectedShape);
      assert.equal(actual.truncated, expected.truncated);

      // Every listed Markdown entry opens to its canonical target file.
      for (const entry of actual.files) {
        if (entry.isDirectory === "true" || /\.base$/i.test(entry.target ?? entry.name)) continue;
        const opened = await store.openToken(entry.token);
        assert.equal(opened.path, entry.target ?? entry.path);
      }
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  }), { seed, numRuns, endOnFailure: true });
});

// Formal Rule 2 (bounded exhaustive check): across all 4 open-folder states x 9 note locations
// (36 combinations), saved notes inside the open folder keep that folder as their vault, saved
// notes outside reuse any existing non-broad ancestor store or else fall back to their parent
// folder without creating `.omarkie` there, and unsaved or unopened paths are refused.
test("bounded: note vault scope and authorization hold across all 36 open-folder x note-location combinations", async t => {
  const base = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-fv-scope-")));
  t.after(() => rm(base, { recursive: true, force: true }));

  const appData = path.join(base, "app-data");
  await mkdir(appData, { recursive: true });
  storeHomesIn(appData);

  const vaultA = path.join(base, "vault-a");
  const vaultB = path.join(base, "vault-b");
  const broadHome = path.join(base, "fake-home");
  const plainOutside = path.join(base, "plain-outside");
  const withInside = path.join(base, "with-inside");
  const withInsideNested = path.join(withInside, "sub", "deep");
  const withAppData = path.join(base, "with-appdata");
  const underBroad = path.join(broadHome, "notes");
  const unrelated = path.join(base, "unrelated");

  for (const dir of [
    path.join(vaultA, "sub"),
    vaultB,
    broadHome,
    plainOutside,
    withInsideNested,
    withAppData,
    underBroad,
    unrelated,
  ]) {
    await mkdir(dir, { recursive: true });
  }

  // Seed existing stores: inside `.omarkie` in withInside, app-data store for withAppData and broadHome.
  await mkdir(path.join(withInside, ".omarkie"), { recursive: true });
  await writeFile(path.join(withInside, ".omarkie", "settings.json"), JSON.stringify({ version: 1, vaultId: "11111111-1111-1111-1111-111111111111", mode: "inside" }), "utf8");
  await keepStoresAway(withAppData);
  await keepStoresAway(broadHome);

  const files = {
    insideOpenRoot: { dir: vaultA, rel: "root.md" },
    insideOpenNested: { dir: vaultA, rel: path.join("sub", "nested.md") },
    outsidePlain: { dir: plainOutside, rel: "loose.md" },
    outsideWithInsideStore: { dir: withInside, rel: "top.md" },
    outsideNestedWithInsideAncestorStore: { dir: withInside, rel: path.join("sub", "deep", "leaf.md") },
    outsideWithAppDataStore: { dir: withAppData, rel: "away.md" },
    outsideNestedWithBroadAncestorStore: { dir: underBroad, rel: "under-broad.md" },
    unopenedExternalPath: { dir: unrelated, rel: "never-opened.md" },
  };
  for (const spec of Object.values(files)) {
    await writeFile(path.join(spec.dir, spec.rel), "# Note\n\nBody text for verification.\n", "utf8");
  }

  const openFolders = [
    { name: "none", path: null },
    { name: "vaultA", path: vaultA },
    { name: "vaultB", path: vaultB },
    { name: "broadHome", path: broadHome },
  ];
  const locations = [
    "unsavedDraft",
    "insideOpenRoot",
    "insideOpenNested",
    "outsidePlain",
    "outsideWithInsideStore",
    "outsideNestedWithInsideAncestorStore",
    "outsideWithAppDataStore",
    "outsideNestedWithBroadAncestorStore",
    "unopenedExternalPath",
  ];

  const options = { appData, broadFolders: [broadHome] };
  let casesChecked = 0;

  for (const openSpec of openFolders) {
    for (const loc of locations) {
      casesChecked += 1;
      const store = new DocumentStore(path.join(base, `store-${casesChecked}`));
      if (openSpec.path) await store.scan(openSpec.path);

      if (loc === "unsavedDraft") {
        const draft = store.registerDraft({ id: `draft-${casesChecked}`, name: "Untitled.md", content: "# Draft\n" });
        assert.equal(await resolveNoteScope(store, draft.id, options), null, `${openSpec.name}/${loc}: unsaved returns null`);
        const authUnrelated = await authorizeVaultRoot(store, unrelated, options);
        assert.equal(authUnrelated, null, `${openSpec.name}/${loc}: unrelated vault refused`);
        continue;
      }

      if (loc === "unopenedExternalPath") {
        const auth = await authorizeVaultRoot(store, unrelated, options);
        assert.equal(auth, null, `${openSpec.name}/${loc}: unopened path vault refused`);
        continue;
      }

      const filePath = path.join(files[loc].dir, files[loc].rel);
      const record = await store.open(filePath);
      const actual = await resolveNoteScope(store, record.id, options);
      assert.ok(actual, `${openSpec.name}/${loc}: saved note resolves`);

      // Independently determine expected (vault, note, inOpenFolder) from the rule.
      const inOpen = Boolean(openSpec.path && !path.relative(openSpec.path, filePath).startsWith("..") && !path.isAbsolute(path.relative(openSpec.path, filePath)));
      let expectedRoot;
      if (inOpen) {
        expectedRoot = openSpec.path;
      } else if (loc === "outsideWithInsideStore" || loc === "outsideNestedWithInsideAncestorStore") {
        expectedRoot = withInside;
      } else if (loc === "outsideWithAppDataStore") {
        expectedRoot = withAppData;
      } else {
        // Plain outside, vaultA notes when vaultA isn't open, and notes nested under a broad dir
        // never climb into broadHome: they fall back to their parent directory.
        expectedRoot = path.dirname(filePath);
      }
      const expectedNote = path.relative(expectedRoot, filePath).split(path.sep).join("/");

      assert.deepEqual(
        { root: actual.root, note: actual.note, inOpenFolder: actual.inOpenFolder },
        { root: expectedRoot, note: expectedNote, inOpenFolder: inOpen },
        `case ${openSpec.name} x ${loc}`,
      );

      // Authorization accepts the resolved vault and refuses unrelated directories.
      const authOwn = await authorizeVaultRoot(store, expectedRoot, options);
      assert.deepEqual(authOwn, { root: expectedRoot, inOpenFolder: inOpen }, `authorize own vault for ${openSpec.name} x ${loc}`);
      assert.equal(await authorizeVaultRoot(store, unrelated, options), null, `refuse unrelated vault for ${openSpec.name} x ${loc}`);
    }
  }
  assert.equal(casesChecked, 36, "exhaustive 4 x 9 = 36 combinations checked");

  // Verify outside plain note writes (both reading-store highlight and Glass sticky) land in
  // app data and never create `.omarkie` inside plainOutside.
  const store = new DocumentStore(path.join(base, "store-write-check"));
  await store.scan(vaultA);
  const outsideRecord = await store.open(path.join(plainOutside, "loose.md"));
  const scope = await resolveNoteScope(store, outsideRecord.id, options);
  assert.equal(scope.root, plainOutside);
  assert.equal(scope.inOpenFolder, false);

  await readingStore(store, outsideRecord.id, {
    action: "put",
    item: {
      id: "mark-outside",
      type: "mark",
      sheet: "highlights",
      colour: "amber",
      start: 0,
      end: 4,
      anchor: { block: "Body text for verification.", headings: ["Note"], line: 3, quote: "Body" },
    },
  }, options);
  const listedMarks = await readingStore(store, outsideRecord.id, { action: "list" }, options);
  assert.equal(listedMarks.length, 1);

  const glass = await new GlassService({ root: scope.root, appData, preferOutside: true }).open({ passive: true });
  try {
    await glass.request({
      action: "add",
      note: scope.note,
      magnet: "sticky-1",
      fields: {
        kind: "sticky",
        text: "Kept outside",
        anchor: { version: 1, landmarks: [{ kind: "block", block: "Body text for verification.", line: 3, headings: ["Note"] }] },
      },
    });
    const listed = await glass.request({ action: "list", note: scope.note });
    assert.equal(listed.magnets.length, 1);
  } finally {
    await glass.close();
  }
  await assert.rejects(stat(path.join(plainOutside, ".omarkie")), { code: "ENOENT" }, "outside plain folder never gets .omarkie/");
  assert.equal(store.folder, vaultA, "open folder never changed");

  // Also test Glass-first write on a brand-new outside folder (no prior readingStore call or registry entry).
  const glassFirstDir = path.join(base, "plain-glass-first");
  await mkdir(glassFirstDir, { recursive: true });
  await writeFile(path.join(glassFirstDir, "draw-first.md"), "# Draw first\n\nFresh outside note.\n", "utf8");
  const glassFirst = await new GlassService({ root: glassFirstDir, appData, preferOutside: true }).open({ passive: true });
  try {
    await glassFirst.request({
      action: "add",
      note: "draw-first.md",
      magnet: "sticky-first",
      fields: {
        kind: "sticky",
        text: "Glass before reading store",
        anchor: { version: 1, landmarks: [{ kind: "block", block: "Fresh outside note.", line: 3, headings: ["Draw first"] }] },
      },
    });
  } finally {
    await glassFirst.close();
  }
  await assert.rejects(stat(path.join(glassFirstDir, ".omarkie")), { code: "ENOENT" }, "glass-first outside folder never gets .omarkie/");
});
