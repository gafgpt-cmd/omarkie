import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

const dom = new JSDOM('<!doctype html><div id="root"><main class="writing-area"><div class="document-editor"><div class="rich-document"></div></div></main></div>', { url: "http://localhost" });
for (const key of ["window", "document", "Element", "HTMLElement", "HTMLImageElement", "MutationObserver", "Event", "KeyboardEvent", "MouseEvent", "Node", "DOMParser"]) globalThis[key] = dom.window[key];
Object.defineProperty(globalThis, "navigator", { value: dom.window.navigator, configurable: true });
globalThis.getComputedStyle = dom.window.getComputedStyle;
globalThis.CSS = { supports: () => true };

const { PluginRuntime } = await import("../src/plugins/runtime.ts");
const { MarkdownDocument } = await import("../src/editor/model.ts");
const { renderNode } = await import("../src/editor/richRender.ts");
const dataviewFactory = (await import("../src/plugins/ports/dataview.ts")).default;
const { t } = await import("../src/i18n.ts");

const root = () => document.querySelector(".rich-document");
const flush = () => new Promise(resolve => setTimeout(resolve, 0));

function paint(source) {
  root().replaceChildren();
  const doc = new MarkdownDocument(source);
  for (const node of doc.nodes) root().append(renderNode(node, "fixture", new Map(), doc.environment));
}

async function mount(source, options = {}) {
  paint(source);
  let markdown = source, docId = options.docId ?? "dashboard.md", docPath = options.docPath ?? "dashboard.md";
  const notices = [], states = {};
  const run = new PluginRuntime({
    getMarkdown: () => markdown,
    getPath: () => docPath,
    getDocumentId: () => docId,
    getSelection: () => "",
    insert() {},
    replace() {},
    setReadOnly() {},
    notify: message => notices.push(message),
    changed: (id, state) => { states[id] = state; },
    saveConfig() {},
    editable: () => true,
    ports: options.ports,
  });
  const definition = {
    id: "dataview",
    name: "Dataview",
    description: "",
    origin: "obsidian",
    capabilities: ["vault:read", "note:read", "note:open"],
    config: options.config ?? { HOTKEY: "mod+alt+shift+q" },
    factory: dataviewFactory,
  };
  await run.setEnabled(definition, true);
  assert.equal(states.dataview.status, "ready", states.dataview.error);
  // Seed PluginRuntime's previousDocument so later edits on the same note emit fileEdited rather than fileOpened.
  run.documentChanged();
  return {
    run,
    definition,
    notices,
    setDocument(nextMarkdown, nextPath = docPath, nextId = docId) {
      markdown = nextMarkdown;
      docPath = nextPath;
      docId = nextId;
      paint(nextMarkdown);
      run.documentChanged();
    },
  };
}

test("Dataview renders loading state, TABLE/LIST cell types, wiki links, warnings, empty state and unsaved edits", async () => {
  let resolveSnapshot;
  const opened = [];
  const baseSnapshot = {
    truncated: false,
    assets: [],
    notes: [
      {
        relative: "projects/alpha.md",
        content: [
          "---",
          "status: active",
          "score: 42",
          "empty_list: []",
          "meta:",
          "  owner: Ana",
          "  count: 2",
          "note_ref: \"See [[beta]] and [[missing|Alias]] tail\"",
          "tags: [work, urgent]",
          "---",
          "# Alpha",
          "",
          "- [ ] First task",
          "- [x] Second task",
        ].join("\n"),
      },
      { relative: "projects/beta.md", content: "---\nstatus: done\n---\n# Beta\n" },
      { relative: "dashboard.md", content: "---\nstatus: disk\n---\n# Disk\n" },
    ],
  };
  const source = [
    "# Dashboard",
    "",
    "```dataview",
    'TABLE status, score, empty_list, missing_field, meta, tags, note_ref, file.tasks[0], file.tasks, file.mtime FROM "projects" WHERE file.name = "alpha"',
    "```",
    "",
    "```dataview",
    'LIST status FROM "projects" SORT file.name ASC',
    "```",
    "",
    "```dataview",
    'LIST WITHOUT ID status WHERE file.name = "dashboard"',
    "```",
    "",
    "```dataview",
    'LIST WHERE status = "none"',
    "```",
  ].join("\n");

  const activeContent = "---\nstatus: live-draft\n---\n# Live\n";
  const state = await mount(source, {
    ports: {
      snapshot: () => new Promise(resolve => { resolveSnapshot = () => resolve(baseSnapshot); }),
      activeNote: () => ({ relative: "dashboard.md", content: activeContent }),
      open: async (relative, line) => { opened.push([relative, line]); return true; },
      draftCards() {},
    },
  });
  try {
    const results = () => [...root().querySelectorAll(".dataview-result")];
    assert.equal(results().length, 4);
    assert.equal(results()[0].getAttribute("aria-busy"), "true");
    assert.equal(results()[0].querySelector(".dataview-status")?.textContent, t("Reading notes…"));

    resolveSnapshot();
    await flush();

    const tableResult = results()[0];
    assert.equal(tableResult.hasAttribute("aria-busy"), false);
    const cells = [...tableResult.querySelectorAll("tbody tr:first-child td")];
    assert.equal(cells[0].querySelector("button.dataview-link")?.textContent, "alpha");
    assert.equal(cells[1].textContent, "active");
    assert.equal(cells[2].textContent, "42");
    assert.equal(cells[3].querySelector(".dataview-empty")?.getAttribute("aria-label"), t("Empty"));
    assert.equal(cells[4].querySelector(".dataview-empty")?.textContent, "–");
    assert.deepEqual([...cells[5].querySelectorAll("li")].map(li => li.textContent), ["owner: Ana", "count: 2"]);
    assert.deepEqual([...cells[6].querySelectorAll("li")].map(li => li.textContent), ["work", "urgent"]);
    const wikiLinks = [...cells[7].querySelectorAll("button.dataview-link")];
    assert.deepEqual(wikiLinks.map(button => [button.textContent, button.title]), [
      ["beta", "projects/beta.md"],
      ["Alias", "missing"],
    ]);
    assert.match(cells[7].textContent, /^See beta and Alias tail$/);
    assert.equal(cells[8].querySelectorAll("ul.dataview-tasks > li").length, 1);
    assert.equal(cells[9].querySelectorAll("ul.dataview-tasks > li").length, 2);
    assert.ok(tableResult.querySelector(".dataview-warning"));
    assert.equal(tableResult.querySelector(".dataview-meta")?.textContent, t("Results: {{results}} · Notes: {{notes}}", { results: 1, notes: 3 }));

    wikiLinks[0].click();
    await flush();
    assert.deepEqual(opened, [["projects/beta.md", undefined]]);

    const listItems = [...results()[1].querySelectorAll("ul.dataview-list > li")];
    assert.deepEqual(listItems.map(li => li.textContent), ["alpha: active", "beta: done"]);
    assert.deepEqual([...results()[2].querySelectorAll("ul.dataview-list > li")].map(li => li.textContent), ["live-draft"]);

    assert.equal(results()[3].querySelector(".dataview-status[role=status]")?.textContent, t("No results."));
  } finally {
    await state.run.destroy();
  }
  assert.equal(root().querySelectorAll(".dataview-result").length, 0);
});

test("Dataview TASK renders nested subtasks, groups, status marks, line fallback and open failures", async () => {
  const opened = [];
  let openMode = "ok";
  const snapshot = {
    truncated: false,
    assets: [],
    notes: [
      {
        relative: "clinic/tasks.md",
        content: [
          "# Tasks",
          "",
          "- [ ] Parent task",
          "  - [x] Done subtask",
          "- [/] In progress",
          "- [ ]   ",
        ].join("\n"),
      },
      { relative: "clinic/other.md", content: "- [x] Other done\n" },
    ],
  };
  const source = [
    "```dataview",
    "TASK",
    "```",
    "",
    "```dataview",
    "TASK GROUP BY file.name SORT key ASC",
    "```",
  ].join("\n");

  const state = await mount(source, {
    ports: {
      snapshot: async () => snapshot,
      activeNote: () => ({ relative: null, content: "" }),
      open: async (relative, line) => {
        opened.push([relative, line]);
        if (openMode === "false") return false;
        if (openMode === "throw") throw new Error("Disk offline");
        return true;
      },
      draftCards() {},
    },
  });
  try {
    await flush();
    const [flat, grouped] = [...root().querySelectorAll(".dataview-result")];
    const topItems = [...flat.querySelectorAll(":scope > ul.dataview-tasks > li")];
    assert.equal(topItems.length, 4);
    assert.equal(topItems[0].querySelector(":scope > ul.dataview-tasks button.dataview-link")?.textContent, "Done subtask");
    assert.equal(topItems[0].querySelector(":scope > ul.dataview-tasks .dataview-task.is-done")?.textContent, "✓");
    assert.equal(topItems[1].querySelector(".dataview-task")?.textContent, "/");
    assert.equal(topItems[2].querySelector("button.dataview-link")?.textContent, t("line {{line}}", { line: 6 }));

    assert.deepEqual([...grouped.querySelectorAll(".dataview-group")].map(node => node.textContent), ["other", "tasks"]);
    assert.equal(grouped.querySelectorAll(".dataview-entries").length, 2);

    const firstTaskButton = topItems[0].querySelector(":scope > button.dataview-link");
    firstTaskButton.click();
    await flush();
    openMode = "false";
    firstTaskButton.click();
    await flush();
    openMode = "throw";
    firstTaskButton.click();
    await flush();

    assert.deepEqual(opened, [["clinic/tasks.md", 3], ["clinic/tasks.md", 3], ["clinic/tasks.md", 3]]);
    assert.deepEqual(state.notices, [
      t("Could not open “{{path}}”.", { path: "clinic/tasks.md" }),
      "Disk offline",
    ]);
  } finally {
    await state.run.destroy();
  }
});

test("Dataview reports snapshot and query errors, caps at 500 results, refreshes via hotkey and responds to edits", async () => {
  let failSnapshot = true, snapshotCalls = 0;
  const manyTasks = Array.from({ length: 505 }, (_, index) => `- [ ] Item ${index + 1}`).join("\n");
  const snapshot = { truncated: false, assets: [], notes: [{ relative: "many.md", content: manyTasks }] };
  const initialSource = [
    "```dataview",
    "TASK",
    "```",
    "",
    "```dataview",
    "TABLE status\nWHERE (",
    "```",
    "",
    "```dataview",
    `TABLE ${"list(".repeat(300)}1${")".repeat(300)}`,
    "```",
  ].join("\n");

  const state = await mount(initialSource, {
    ports: {
      snapshot: async () => {
        snapshotCalls++;
        if (failSnapshot) throw new Error("Folder unavailable");
        return snapshot;
      },
      activeNote: () => ({ relative: "many.md", content: manyTasks }),
      open: async () => true,
      draftCards() {},
    },
  });
  try {
    await flush();
    const results = () => [...root().querySelectorAll(".dataview-result")];
    assert.equal(results()[0].querySelector(".dataview-error[role=alert]")?.textContent, "Folder unavailable");

    const beforeRefresh = snapshotCalls;
    failSnapshot = false;
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "q", code: "KeyQ", ctrlKey: true, altKey: true, shiftKey: true, bubbles: true, cancelable: true }));
    await flush();
    assert.equal(snapshotCalls, beforeRefresh + 1);
    assert.equal(results()[0].querySelectorAll("ul.dataview-tasks > li").length, 500);
    assert.equal(results()[0].querySelector(".dataview-warning")?.textContent, t("Showing the first {{shown}} of {{total}} results.", { shown: 500, total: 505 }));
    assert.ok(results()[1].querySelector(".dataview-error[role=alert]"));
    assert.ok(results()[2].querySelector(".dataview-error[role=alert]"));

    state.setDocument("```dataview\nLIST FROM \"many.md\"\n```\n");
    // Wait past Dataview's 400 ms fileEdited debounce timer.
    await new Promise(resolve => setTimeout(resolve, 460));
    assert.equal(results().length, 1);

    state.setDocument("# Plain note\n", "plain.md", "plain.md");
    await flush();
    assert.equal(results().length, 0);
    await state.run.invoke("dataview", "refresh");
    assert.equal(state.notices.at(-1), t("This note has no Dataview queries."));
  } finally {
    await state.run.destroy();
  }

  const noKey = await mount("# Plain\n", {
    config: { HOTKEY: "" },
    ports: {
      snapshot: async () => snapshot,
      activeNote: () => ({ relative: null, content: "" }),
      open: async () => true,
      draftCards() {},
    },
  });
  await noKey.run.destroy();
});
