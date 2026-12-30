// Intent: verify sidebar note partitioning, folder disambiguation, visible active/unsaved signs,
// and safe one-click closing of saved outside notes across POSIX/Windows paths, symlinked folders,
// drafts, dirty edits, disk conflicts, and missing-from-disk files.
import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import fc from "fast-check";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import react from "@vitejs/plugin-react";
import { createServer } from "vite";
import {
  folderLabels,
  folderName,
  isPathInsideFolder,
  isSavedDocument,
  parentFolderPath,
  partitionSidebarNotes,
} from "../shared/sidebar-notes.mjs";

const FV_SEED = 424242;
const FV_CASES = Number(process.env.SIDEBAR_FV_CASES || 500);

// --- Formal verification Rule 1 (property test via fast-check, fixed seed) ---
test("formal rule 1 (property): every open note sits in exactly one section, no outside note enters the folder list, and closed signs always reflect active and unsaved notes", () => {
  const segArb = fc.stringMatching(/^[a-z0-9][a-z0-9_-]{0,9}$/);
  const noteNameArb = segArb.map(stem => `${stem}.md`);
  const caseArb = fc.record({
    platform: fc.constantFrom("posix", "win32"),
    trailingSep: fc.boolean(),
    folderDepth: fc.integer({ min: 1, max: 3 }),
    folderSegs: fc.array(segArb, { minLength: 3, maxLength: 3 }),
    outsidePrefixA: segArb,
    outsidePrefixB: segArb,
    sharedBase: segArb,
    extraFiles: fc.array(fc.record({
      sub: fc.option(segArb, { nil: null }),
      name: noteNameArb,
      symlinked: fc.boolean(),
    }), { minLength: 0, maxLength: 12 }),
    docs: fc.array(fc.record({
      kind: fc.constantFrom("in-listed", "in-deep", "in-symlink", "outside-a", "outside-b", "outside-shared-a", "outside-shared-b", "draft"),
      name: noteNameArb,
      state: fc.constantFrom("saved", "dirty", "conflict", "missing"),
    }), { minLength: 0, maxLength: 24 }),
    activePick: fc.integer({ min: -1, max: 24 }),
  });

  fc.assert(fc.property(caseArb, sample => {
    const sep = sample.platform === "posix" ? "/" : "\\";
    const rootPrefix = sample.platform === "posix" ? "/workspace" : "C:\\workspace";
    const rawFolder = [rootPrefix, ...sample.folderSegs.slice(0, sample.folderDepth)].join(sep);
    const folder = sample.trailingSep ? `${rawFolder}${sep}` : rawFolder;
    const normFolder = rawFolder;

    // Distinct outside folders guaranteed disjoint from `normFolder`.
    const outA = [rootPrefix, `ext-a-${sample.outsidePrefixA}`].join(sep);
    const outB = [rootPrefix, `ext-b-${sample.outsidePrefixB}`].join(sep);
    const outSharedA = [rootPrefix, `group-1-${sample.outsidePrefixA}`, `shared-${sample.sharedBase}`].join(sep);
    const outSharedB = [rootPrefix, `group-2-${sample.outsidePrefixB}`, `shared-${sample.sharedBase}`].join(sep);
    const symlinkTargetRoot = [rootPrefix, `linked-targets-${sample.outsidePrefixA}`].join(sep);

    const files = [];
    const listedCanonical = new Set();
    const documents = [];
    const expectedKind = new Map();

    // Directory entries must be ignored by file partitioning.
    files.push({ token: "dir:0", name: "sub", path: `${normFolder}${sep}sub`, relative: "sub", isDirectory: "true" });

    sample.docs.forEach((spec, index) => {
      const id = `doc-${index}`;
      const uniqueName = `${index}-${spec.name}`;
      let docPath;
      let expectedInFolder = false;

      if (spec.kind === "in-listed") {
        docPath = `${normFolder}${sep}${uniqueName}`;
        files.push({ token: `f:${id}`, name: uniqueName, path: docPath, relative: uniqueName });
        listedCanonical.add(docPath);
        expectedInFolder = true;
      } else if (spec.kind === "in-deep") {
        docPath = `${normFolder}${sep}deep${sep}${uniqueName}`;
        expectedInFolder = true;
      } else if (spec.kind === "in-symlink") {
        const linkPath = `${normFolder}${sep}link-${uniqueName}`;
        const realTarget = `${symlinkTargetRoot}${sep}${uniqueName}`;
        docPath = realTarget;
        files.push({ token: `sym:${id}`, name: `link-${uniqueName}`, path: linkPath, target: realTarget, relative: `link-${uniqueName}` });
        listedCanonical.add(linkPath);
        listedCanonical.add(realTarget);
        expectedInFolder = true;
      } else if (spec.kind === "outside-a") {
        docPath = `${outA}${sep}${uniqueName}`;
      } else if (spec.kind === "outside-b") {
        docPath = `${outB}${sep}${uniqueName}`;
      } else if (spec.kind === "outside-shared-a") {
        docPath = `${outSharedA}${sep}${uniqueName}`;
      } else if (spec.kind === "outside-shared-b") {
        docPath = `${outSharedB}${sep}${uniqueName}`;
      } else {
        docPath = null;
      }

      const savedContent = spec.kind === "draft" ? "" : `# ${uniqueName}\n`;
      const content = spec.state === "dirty" ? `${savedContent}edited\n` : savedContent;
      documents.push({
        id,
        path: docPath,
        name: uniqueName,
        content,
        savedContent,
        conflict: spec.state === "conflict",
        missing: spec.state === "missing",
      });
      expectedKind.set(id, {
        inFolder: expectedInFolder,
        unsaved: docPath === null || content !== savedContent || spec.state === "conflict" || spec.state === "missing",
      });
    });

    sample.extraFiles.forEach((spec, index) => {
      const uniqueName = `u-${index}-${spec.name}`;
      const rel = spec.sub ? `${spec.sub}${sep}${uniqueName}` : uniqueName;
      const entryPath = `${normFolder}${sep}${rel}`;
      if (spec.symlinked) {
        files.push({ token: `u:${index}`, name: uniqueName, path: entryPath, target: `${symlinkTargetRoot}${sep}${uniqueName}`, relative: rel });
      } else {
        files.push({ token: `u:${index}`, name: uniqueName, path: entryPath, relative: rel });
      }
    });

    const activeId = sample.activePick >= 0 && sample.activePick < documents.length ? documents[sample.activePick].id : "";
    const result = partitionSidebarNotes({ folder, files, documents, activeId });

    // 1. Disjoint complete partition: every open document appears in exactly one section.
    const inIds = result.folderOpen.map(doc => doc.id);
    const outIds = result.elsewhere.map(item => item.record.id);
    assert.equal(inIds.length + outIds.length, documents.length);
    const allSeen = new Set([...inIds, ...outIds]);
    assert.equal(allSeen.size, documents.length);

    // 2. Exact membership: no outside note or draft ever enters folderOpen, folderUnopened, or treeOpenExtra.
    for (const id of inIds) assert.equal(expectedKind.get(id).inFolder, true);
    for (const id of outIds) assert.equal(expectedKind.get(id).inFolder, false);

    // 3. No open in-folder note is duplicated in folderUnopened; no directory enters folderUnopened.
    const openPaths = new Set(result.folderOpen.map(doc => doc.path).filter(Boolean));
    for (const file of result.folderUnopened) {
      assert.notEqual(file.isDirectory, "true");
      assert.equal(openPaths.has(file.target ?? file.path), false);
      assert.equal(openPaths.has(file.path), false);
    }

    // 4. treeOpenExtra contains only in-folder open notes missing from `files`.
    for (const doc of result.treeOpenExtra) {
      assert.equal(expectedKind.get(doc.id).inFolder, true);
      assert.equal(listedCanonical.has(doc.path), false);
    }

    // 5. Distinct parent folders in `elsewhere` get distinct, non-empty folder labels.
    const labelToPath = new Map();
    for (const item of result.elsewhere) {
      if (item.record.path === null) {
        assert.equal(item.folderPath, null);
        assert.equal(item.folderLabel, null);
      } else {
        assert.ok(item.folderLabel && item.folderLabel.length > 0);
        if (labelToPath.has(item.folderLabel)) {
          assert.equal(labelToPath.get(item.folderLabel), item.folderPath);
        } else {
          labelToPath.set(item.folderLabel, item.folderPath);
        }
      }
    }

    // 6. Visible signs for active note and unsaved notes in the closed elsewhere group.
    const expectedActiveElsewhere = activeId && !expectedKind.get(activeId).inFolder ? activeId : null;
    assert.equal(result.activeInElsewhere?.id ?? null, expectedActiveElsewhere);
    const expectedUnsavedCount = outIds.filter(id => expectedKind.get(id).unsaved).length;
    assert.equal(result.unsavedElsewhereCount, expectedUnsavedCount);
    const expectedSavedIds = outIds.filter(id => !expectedKind.get(id).unsaved);
    assert.deepEqual(result.savedElsewhereIds, expectedSavedIds);
  }), { seed: FV_SEED, numRuns: FV_CASES });
});

// --- Formal verification Rule 2 (exhaustive bounded check up to 3 notes across all 14 archetypes) ---
test("formal rule 2 (bounded): every combination of up to 3 notes across all 14 location/state archetypes selects only cleanly saved outside notes for Close saved", () => {
  const folder = "/vault/study";
  const archetypes = [
    ...["in-direct", "in-symlink", "outside"].flatMap(location =>
      ["saved", "dirty", "conflict", "missing"].map(state => ({ location, state })),
    ),
    { location: "draft", state: "dirty" },
    { location: "draft", state: "clean-content" },
  ];
  assert.equal(archetypes.length, 14);

  let checked = 0;
  function checkCombo(combo) {
    const files = [];
    const documents = combo.map((spec, idx) => {
      const id = `n-${idx}`;
      const name = `note-${idx}.md`;
      let docPath = null;
      if (spec.location === "in-direct") {
        docPath = `${folder}/${name}`;
        files.push({ token: `t-${idx}`, name, path: docPath, relative: name });
      } else if (spec.location === "in-symlink") {
        docPath = `/linked-source/${name}`;
        files.push({ token: `t-${idx}`, name, path: `${folder}/${name}`, target: docPath, relative: name });
      } else if (spec.location === "outside") {
        docPath = `/other-folder/${name}`;
      }
      const savedContent = spec.location === "draft" && spec.state === "dirty" ? "" : "base\n";
      const content = spec.state === "dirty" ? "base\nedited\n" : savedContent;
      return {
        id,
        path: docPath,
        name,
        content,
        savedContent,
        conflict: spec.state === "conflict",
        missing: spec.state === "missing",
      };
    });

    const activeChoices = ["", ...documents.map(doc => doc.id)];
    for (const activeId of activeChoices) {
      const result = partitionSidebarNotes({ folder, files, documents, activeId });
      const expectedCloseIds = combo
        .map((spec, idx) => (spec.location === "outside" && spec.state === "saved" ? `n-${idx}` : null))
        .filter(Boolean);
      assert.deepEqual(result.savedElsewhereIds, expectedCloseIds);
      // Every selected id must also pass `isSavedDocument`.
      for (const id of result.savedElsewhereIds) {
        const doc = documents.find(item => item.id === id);
        assert.equal(isSavedDocument(doc), true);
      }
      checked++;
    }
  }

  checkCombo([]);
  for (const a of archetypes) checkCombo([a]);
  for (const a of archetypes) for (const b of archetypes) checkCombo([a, b]);
  for (const a of archetypes) for (const b of archetypes) for (const c of archetypes) checkCombo([a, b, c]);
  assert.equal(checked, 1 + 14 * 2 + 196 * 3 + 2744 * 4);
});

// --- Targeted unit checks for path edges and folder label disambiguation ---
test("path helpers handle POSIX, Windows, UNC shares, trailing separators, and sibling prefix collisions", () => {
  assert.equal(folderName("/vault/study/"), "study");
  assert.equal(folderName("/vault/Year 1\\2"), "Year 1\\2");
  assert.equal(folderName("D:\\vault\\Notes\\"), "Notes");
  assert.equal(folderName("\\\\nas\\docs\\Biology"), "Biology");
  assert.equal(parentFolderPath("/vault/study/a.md"), "/vault/study");
  assert.equal(parentFolderPath("/root.md"), "/");
  assert.equal(parentFolderPath(null), null);
  assert.equal(isPathInsideFolder("/vault/study", "/vault/study/ch1.md"), true);
  assert.equal(isPathInsideFolder("/vault/study/", "/vault/study/sub/ch1.md"), true);
  assert.equal(isPathInsideFolder("/vault/study", "/vault/study-2/ch1.md"), false);
  assert.equal(isPathInsideFolder("D:\\vault\\study", "D:\\vault\\study-copy\\a.md"), false);

  const labels = folderLabels(["/work/course-a/notes", "/work/course-b/notes", "/work/unique"]);
  assert.equal(labels.get("/work/course-a/notes"), "course-a/notes");
  assert.equal(labels.get("/work/course-b/notes"), "course-b/notes");
  assert.equal(labels.get("/work/unique"), "unique");
});

// --- JSDOM component test for Sidebar elsewhere disclosure, visible signs, folder change reset, and Close saved ---
const previous = new Map();
let server, dom, Sidebar, translate;

function expose(key, value) {
  if (!previous.has(key)) previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}

before(async () => {
  dom = new JSDOM("<!doctype html><div id='root'></div>", { pretendToBeVisual: true, url: "http://localhost/" });
  for (const key of ["window", "document", "Node", "HTMLElement", "Element", "localStorage"]) expose(key, dom.window[key]);
  expose("getComputedStyle", dom.window.getComputedStyle.bind(dom.window));
  expose("IS_REACT_ACT_ENVIRONMENT", true);
  server = await createServer({
    configFile: false, plugins: [react()], appType: "custom",
    server: { middlewareMode: true, watch: null, ws: false }, optimizeDeps: { noDiscovery: true },
  });
  ({ Sidebar } = await server.ssrLoadModule("/src/components/Sidebar.tsx"));
  ({ t: translate } = await server.ssrLoadModule("/src/i18n.ts"));
});

after(async () => {
  await server?.close();
  dom?.window.close();
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key];
  }
});

test("Sidebar keeps opened folder notes first, folds outside notes closed with active/unsaved signs, resets on folder change, and closes only saved outside notes", async t => {
  const { createRoot } = await import("react-dom/client");
  const container = document.getElementById("root"), root = createRoot(container);
  t.after(() => act(async () => root.unmount()));

  const closedBatches = [];
  const noop = () => {};
  const studyFolder = "/tmp/study";
  const otherFolderA = "/tmp/course-a/notes";
  const otherFolderB = "/tmp/course-b/notes";
  const files = [
    { token: "s1", name: "ch1.md", path: `${studyFolder}/ch1.md`, relative: "ch1.md" },
    { token: "s2", name: "ch2.md", path: `${studyFolder}/ch2.md`, relative: "ch2.md" },
  ];
  const documents = [
    { id: "o1", path: `${otherFolderA}/old1.md`, name: "old1.md", content: "a", savedContent: "a", diskHash: "h1", lineEnding: "\n" },
    { id: "o2", path: `${otherFolderB}/old2.md`, name: "old2.md", content: "b edited", savedContent: "b", diskHash: "h2", lineEnding: "\n" },
    { id: "d1", path: null, name: "Untitled.md", content: "draft", savedContent: "", diskHash: null, lineEnding: "\n" },
  ];

  const renderSidebar = (props = {}) => act(async () => {
    root.render(createElement(Sidebar, {
      documents,
      activeId: "o1",
      files,
      folder: studyFolder,
      headings: [],
      tab: "files",
      setTab: noop,
      select: noop,
      openToken: noop,
      openFolder: noop,
      create: noop,
      refresh: noop,
      close: noop,
      closeSaved: async ids => { closedBatches.push(ids); return ids.length; },
      jump: noop,
      operation: noop,
      search: noop,
      recent: noop,
      notify: noop,
      ...props,
    }));
  });

  await renderSidebar();

  // Opened folder notes appear first and alone in the top list.
  const topRows = [...container.querySelectorAll(".sidebar-body .file-select")].map(el => el.textContent.trim());
  assert.deepEqual(topRows, ["ch1.md", "ch2.md"]);

  // Elsewhere group is closed by default, shows count 3, active sign ("Reading old1.md"), and unsaved sign ("2 unsaved").
  const elsewhere = container.querySelector('[data-file-group="elsewhere"]');
  assert.ok(elsewhere);
  assert.equal(elsewhere.getAttribute("data-has-active"), "true");
  assert.equal(elsewhere.getAttribute("data-has-unsaved"), "true");
  const toggle = elsewhere.querySelector(".sidebar-elsewhere-toggle");
  assert.equal(toggle.getAttribute("aria-expanded"), "false");
  assert.equal(elsewhere.querySelector(".sidebar-elsewhere-count").textContent, "3");
  assert.equal(elsewhere.querySelector("[data-elsewhere-active]").textContent, translate("Reading {{name}}", { name: "old1.md" }));
  assert.equal(elsewhere.querySelector("[data-elsewhere-unsaved]").textContent, translate("{{count}} unsaved", { count: 2 }));
  assert.equal(container.querySelector("#sidebar-elsewhere-list"), null);

  // Close saved button passes ONLY the one cleanly saved outside id ("o1").
  await act(async () => { elsewhere.querySelector(".sidebar-elsewhere-clear").click(); });
  assert.deepEqual(closedBatches, [["o1"]]);

  // Expand the group: each note names its disambiguated folder (or Local draft).
  await act(async () => { toggle.click(); });
  assert.equal(toggle.getAttribute("aria-expanded"), "true");
  const folderLabelsShown = [...container.querySelectorAll("[data-elsewhere-folder]")].map(el => el.textContent);
  assert.deepEqual(folderLabelsShown, ["course-a/notes", "course-b/notes", translate("本地草稿")]);

  // Opening a different folder resets the elsewhere group to closed by default.
  await renderSidebar({ folder: "/tmp/another-study", files: [] });
  const resetToggle = container.querySelector(".sidebar-elsewhere-toggle");
  assert.equal(resetToggle.getAttribute("aria-expanded"), "false");
  assert.ok(container.querySelector(".sidebar-empty").textContent.includes(translate("No Markdown notes in this folder.")));

  // When only unsaved notes remain in elsewhere, Close saved is not rendered.
  await renderSidebar({ documents: [documents[1], documents[2]], activeId: "o2" });
  assert.equal(container.querySelector(".sidebar-elsewhere-clear"), null);
});
