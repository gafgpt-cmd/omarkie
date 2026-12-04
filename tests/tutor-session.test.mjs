import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chmod, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { tutorSessions } from "../electron/tutor-session.mjs";
import { endpoint, endpointExists, listenBridge } from "../electron/tutor-transport.mjs";

const roots = [];
after(async () => {
  for (const root of roots) await rm(root, { recursive: true, force: true });
});

async function fixture() {
  const dir = await realpath(await mkdtemp(path.join(os.tmpdir(), "omarkie-tutor-session-")));
  roots.push(dir);
  const vault = path.join(dir, "vault");
  const binDir = path.join(dir, "bin");
  await mkdir(vault);
  await mkdir(binDir);
  const note = path.join(vault, "note.md");
  await writeFile(note, "# Note\n\nContour lines show slope.\n");
  const execPath = path.join(binDir, "omarkie");
  await writeFile(execPath, "");
  const store = { folder: vault, path: note, require: () => ({ path: store.path }) };
  let destroyed = false;
  const win = { id: 1, send() {}, isDestroyed: () => destroyed, destroy() { destroyed = true; } };
  return { dir, vault, binDir, note, execPath, store, win };
}

test("resolves executable omarkie-axi beside execPath and falls back otherwise", { skip: process.platform === "win32" }, async () => {
  const { vault, binDir, execPath, store, win } = await fixture();
  const lease = randomUUID();
  const cli = path.join(binDir, "omarkie-axi");

  const missing = tutorSessions(store, async () => [], { execPath, listen: async () => () => {} });
  assert.deepEqual(await missing.request(win, "doc-1", { action: "attach", lease }), { vault, cli: "omarkie-axi" });
  await missing.detach(win);

  await writeFile(cli, "#!/bin/sh\n");
  await chmod(cli, 0o644);
  const nonExecutable = tutorSessions(store, async () => [], { execPath, listen: async () => () => {} });
  assert.deepEqual(await nonExecutable.request(win, "doc-1", { action: "attach", lease }), { vault, cli: "omarkie-axi" });
  await nonExecutable.detach(win);

  await chmod(cli, 0o755);
  const packaged = tutorSessions(store, async () => [], { execPath, listen: async () => () => {} });
  assert.deepEqual(await packaged.request(win, "doc-1", { action: "attach", lease }), { vault, cli });
  const submitted = await packaged.request(win, "doc-1", {
    action: "submit",
    lease,
    verb: "answer",
    question: "Why?",
    target: { block: "Contour lines show slope.", quote: "Contour lines show slope.", headings: ["Note"], line: 3 },
  });
  assert.equal(submitted.cli, cli);
  await packaged.detach(win);

  await rm(cli);
  await mkdir(cli);
  const directory = tutorSessions(store, async () => [], { execPath, listen: async () => () => {} });
  assert.deepEqual(await directory.request(win, "doc-1", { action: "attach", lease }), { vault, cli: "omarkie-axi" });
  await directory.detach(win);
});

test("cleans up bridge and bindings when listenBridge fails or window aborts during attach", { skip: process.platform === "win32" }, async () => {
  const { vault, execPath, store, win } = await fixture();
  const lease = randomUUID();

  let listenCalls = 0;
  const failing = tutorSessions(store, async () => [], {
    execPath,
    listen: async () => {
      listenCalls++;
      if (listenCalls === 1) throw new Error("bridge failed");
      return () => {};
    },
  });
  await assert.rejects(failing.request(win, "doc-1", { action: "attach", lease }), /bridge failed/);
  assert.deepEqual(await failing.request(win, "doc-1", { action: "attach", lease }), { vault, cli: "omarkie-axi" });
  assert.equal(listenCalls, 2);
  await failing.detach(win);

  const aborting = tutorSessions(store, async () => [], {
    execPath,
    listen: async (root, broker) => {
      const close = await listenBridge(root, broker);
      win.destroy();
      return close;
    },
  });
  await assert.rejects(aborting.request(win, "doc-1", { action: "attach", lease }), /Open a saved Markdown note/);
  assert.equal(await endpointExists(vault), false);
  await rm(endpoint(vault).directory, { recursive: true, force: true }).catch(() => {});
});

test("cleans up bridge when note becomes invalid during cite on submit", { skip: process.platform === "win32" }, async () => {
  const { vault, execPath, store, win } = await fixture();
  const lease = randomUUID();
  const sessions = tutorSessions(store, async () => {
    store.folder = "";
    return [];
  }, { execPath });
  await sessions.request(win, "doc-1", { action: "attach", lease });
  assert.equal(await endpointExists(vault), true);
  await assert.rejects(sessions.request(win, "doc-1", {
    action: "submit",
    lease,
    verb: "answer",
    question: "Why?",
    target: { block: "Contour lines show slope.", quote: "Contour lines show slope.", headings: ["Note"], line: 3 },
  }), /Open a saved Markdown note/);
  assert.equal(await endpointExists(vault), false);
  await rm(endpoint(vault).directory, { recursive: true, force: true }).catch(() => {});
});

test("lists detected CLI agents, launches and stops managed agent, and stops it on detach", { skip: process.platform === "win32" }, async () => {
  const { vault, execPath, store, win } = await fixture();
  const lease = randomUUID();
  let stopped = 0;
  const launches = [];
  const fakeAgents = [
    { id: "claude", label: "Claude Code", command: "claude", path: "/usr/local/bin/claude" },
    { id: "codex", label: "Codex", command: "codex", path: "/usr/local/bin/codex" },
  ];
  const sessions = tutorSessions(store, async () => [], {
    execPath,
    listen: async () => () => {},
    detectAgents: async () => fakeAgents,
    launchAgent: async ({ root, agentId }) => {
      launches.push({ root, agentId });
      const entry = fakeAgents.find(item => item.id === agentId);
      let active = true;
      return {
        agent: { id: entry.id, label: entry.label, command: entry.command },
        get active() { return active; },
        async stop() { active = false; stopped++; },
      };
    },
  });

  await sessions.request(win, "doc-1", { action: "attach", lease });
  const listed = await sessions.request(win, "doc-1", { action: "agents", lease });
  assert.deepEqual(listed, {
    agents: [
      { id: "claude", label: "Claude Code", command: "claude" },
      { id: "codex", label: "Codex", command: "codex" },
    ],
    managedAgent: null,
  });

  await assert.rejects(sessions.request(win, "doc-1", { action: "launch", lease, agent: "not-real" }), /Unsupported CLI agent/);

  const launched = await sessions.request(win, "doc-1", { action: "launch", lease, agent: "claude" });
  assert.deepEqual(launched, { agent: { id: "claude", label: "Claude Code", command: "claude" }, owner: "Claude Code" });
  assert.deepEqual(launches, [{ root: vault, agentId: "claude" }]);

  // Launching the same agent again is idempotent.
  await sessions.request(win, "doc-1", { action: "launch", lease, agent: "claude" });
  assert.equal(launches.length, 1);

  // Switching to a different agent stops the first one cleanly.
  const switched = await sessions.request(win, "doc-1", { action: "launch", lease, agent: "codex" });
  assert.deepEqual(switched, { agent: { id: "codex", label: "Codex", command: "codex" }, owner: "Codex" });
  assert.equal(stopped, 1);

  assert.deepEqual(await sessions.request(win, "doc-1", { action: "stop", lease }), { stopped: true });
  assert.equal(stopped, 2);
  assert.deepEqual(await sessions.request(win, "doc-1", { action: "stop", lease }), { stopped: false });

  // Launching again and detaching the window stops the managed agent automatically.
  await sessions.request(win, "doc-1", { action: "launch", lease, agent: "claude" });
  await sessions.detach(win);
  assert.equal(stopped, 3);
});
