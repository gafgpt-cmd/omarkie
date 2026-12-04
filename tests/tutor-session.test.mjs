import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chmod, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { tutorSessions } from "../electron/tutor-session.mjs";
import { launchManagedAgent } from "../electron/tutor-agents.mjs";
import { endpoint, endpointExists, listenBridge, requestBridge } from "../electron/tutor-transport.mjs";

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

test("keeps the managed agent listening across a note switch and releases it once the vault stays idle", { skip: process.platform === "win32" }, async () => {
  const { vault, note, execPath, store, win } = await fixture();
  const second = path.join(vault, "second.md");
  await writeFile(second, "# Second\n\nA saddle sits between peaks.\n");
  let stopped = 0, launches = 0, closed = 0;
  const sessions = tutorSessions(store, async () => [], {
    execPath,
    idleGraceMs: 50,
    listen: async () => async () => { closed++; },
    detectAgents: async () => [{ id: "claude", label: "Claude Code", command: "claude", path: "/usr/local/bin/claude" }],
    launchAgent: async () => {
      launches++;
      let active = true;
      return {
        agent: { id: "claude", label: "Claude Code", command: "claude" },
        get active() { return active; },
        async stop() { active = false; stopped++; },
      };
    },
  });
  const leaseA = randomUUID();
  await sessions.request(win, "doc-a", { action: "attach", lease: leaseA });
  await sessions.request(win, "doc-a", { action: "launch", lease: leaseA, agent: "claude" });

  await sessions.request(win, "doc-a", { action: "detach", lease: leaseA });
  store.path = second;
  const leaseB = randomUUID();
  await sessions.request(win, "doc-b", { action: "attach", lease: leaseB });
  const listed = await sessions.request(win, "doc-b", { action: "agents", lease: leaseB });
  assert.deepEqual(listed.managedAgent, { id: "claude", label: "Claude Code", command: "claude" });
  await new Promise(resolve => setTimeout(resolve, 120));
  assert.deepEqual([launches, stopped, closed], [1, 0, 0]);

  store.path = note;
  const leaseC = randomUUID();
  await sessions.request(win, "doc-a", { action: "attach", lease: leaseC });
  assert.equal((await sessions.request(win, "doc-a", { action: "agents", lease: leaseC })).managedAgent?.id, "claude");
  assert.deepEqual([launches, stopped, closed], [1, 0, 0]);

  await sessions.request(win, "doc-a", { action: "detach", lease: leaseC });
  assert.deepEqual([stopped, closed], [0, 0]);
  await new Promise(resolve => setTimeout(resolve, 120));
  assert.deepEqual([stopped, closed], [1, 1]);
  await sessions.closeAll();
});

test("preserves managed agent presence across replies and failures and clears it on stop or exit", { skip: process.platform === "win32" }, async () => {
  const { vault, binDir, execPath, store } = await fixture();
  const lease = randomUUID();
  const events = [];
  const waiters = new Set();
  const win = {
    id: 1,
    send(_channel, event) {
      events.push(event);
      for (const waiter of [...waiters]) {
        if (waiter.match(event)) {
          waiters.delete(waiter);
          waiter.resolve(event);
        }
      }
    },
    isDestroyed: () => false,
  };
  const waitForEvent = (match, fromIndex = 0, timeoutMs = 5_000) => {
    const existing = events.slice(fromIndex).find(match);
    if (existing) return Promise.resolve(existing);
    return new Promise((resolve, reject) => {
      const waiter = {
        match,
        resolve: event => { clearTimeout(timer); resolve(event); },
      };
      const timer = setTimeout(() => { waiters.delete(waiter); reject(new Error("Timed out waiting for event")); }, timeoutMs);
      waiters.add(waiter);
    });
  };

  const claudeBin = path.join(binDir, "claude");
  await writeFile(claudeBin, `#!/usr/bin/env node
const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const prompt = Buffer.concat(chunks).toString("utf8");
if (prompt.includes("TRIGGER_FAIL")) {
  process.stderr.write("simulated failure\\n");
  process.exit(1);
}
process.stdout.write("managed answer\\n");
`);
  await chmod(claudeBin, 0o755);

  const fakeEnv = { ...process.env, PATH: `${binDir}${path.delimiter}${process.env.PATH || ""}` };
  const sessions = tutorSessions(store, async () => [], {
    execPath,
    listen: listenBridge,
    launchAgent: options => launchManagedAgent({ ...options, env: fakeEnv }),
  });

  try {
    await sessions.request(win, "doc-1", { action: "attach", lease });
    await sessions.request(win, "doc-1", { action: "launch", lease, agent: "claude" });
    const afterLaunch = events.length;

    const first = await sessions.request(win, "doc-1", {
      action: "submit",
      lease,
      verb: "answer",
      question: "Why?",
      target: { block: "Contour lines show slope.", quote: "Contour lines show slope.", headings: ["Note"], line: 3 },
    });
    const reply = await waitForEvent(e => e.type === "reply" && e.id === first.id);
    assert.equal(reply.text, "managed answer");

    const second = await sessions.request(win, "doc-1", {
      action: "submit",
      lease,
      verb: "answer",
      question: "TRIGGER_FAIL",
      target: { block: "Contour lines show slope.", quote: "Contour lines show slope.", headings: ["Note"], line: 3 },
    });
    await waitForEvent(e => e.type === "error" && e.id === second.id);

    const presenceDuringLive = events.slice(afterLaunch).filter(e => e.type === "agent");
    assert.ok(presenceDuringLive.length > 0);
    assert.equal(presenceDuringLive.some(e => e.owner === null || e.managedAgent === null), false);

    const beforeStop = events.length;
    await sessions.request(win, "doc-1", { action: "stop", lease });
    const disconnected = await waitForEvent(e => e.type === "agent" && e.owner === null && e.managedAgent === null, beforeStop);
    assert.equal(disconnected.owner, null);

    // External takeover replaces the managed agent and preserves the external owner after onExit.
    await sessions.request(win, "doc-1", { action: "launch", lease, agent: "claude" });
    const beforeTakeover = events.length;
    const extAbort = new AbortController();
    const extPoll = requestBridge(vault, { op: "poll", owner: "External agent", wait: true, takeover: true }, 10_000, "bridge", extAbort.signal);
    extPoll.catch(() => {});
    const takeover = await waitForEvent(e => e.type === "agent" && e.owner === "External agent", beforeTakeover);
    assert.equal(takeover.managedAgent, null);
    await new Promise(resolve => setTimeout(resolve, 50));
    const latestAgentEvent = events.filter(e => e.type === "agent").at(-1);
    assert.equal(latestAgentEvent.owner, "External agent");
    assert.equal(latestAgentEvent.managedAgent, null);
    extAbort.abort();
  } finally {
    await sessions.closeAll();
    await rm(endpoint(vault).directory, { recursive: true, force: true }).catch(() => {});
  }
});

test("rejects launch when the managed agent exits before launch resolves and reports no managed owner", { skip: process.platform === "win32" }, async () => {
  const { execPath, store } = await fixture();
  const lease = randomUUID();
  const events = [];
  const win = { id: 1, send(_channel, event) { events.push(event); }, isDestroyed: () => false };
  const sessions = tutorSessions(store, async () => [], {
    execPath,
    listen: async () => () => {},
    launchAgent: async ({ onExit }) => {
      onExit?.();
      return {
        agent: { id: "claude", label: "Claude Code", command: "claude" },
        get active() { return false; },
        async stop() {},
      };
    },
  });

  await sessions.request(win, "doc-1", { action: "attach", lease });
  const beforeLaunch = events.length;
  await assert.rejects(
    sessions.request(win, "doc-1", { action: "launch", lease, agent: "claude" }),
    /Could not attach the local agent to the Tutor bridge/,
  );
  const presence = events.slice(beforeLaunch).filter(e => e.type === "agent").at(-1);
  assert.equal(presence.owner, null);
  assert.equal(presence.managedAgent, null);
  assert.deepEqual(await sessions.request(win, "doc-1", { action: "stop", lease }), { stopped: false });
  assert.equal((await sessions.request(win, "doc-1", { action: "agents", lease })).managedAgent, null);
  await sessions.closeAll();
});

test("emits disconnected presence when a managed agent exits unexpectedly between polls", { skip: process.platform === "win32" }, async () => {
  const { execPath, store } = await fixture();
  const lease = randomUUID();
  const events = [];
  const win = { id: 1, send(_channel, event) { events.push(event); }, isDestroyed: () => false };
  let triggerExit;
  const sessions = tutorSessions(store, async () => [], {
    execPath,
    listen: async () => () => {},
    launchAgent: async ({ onExit }) => {
      let active = true;
      triggerExit = () => { active = false; onExit?.(); };
      return {
        agent: { id: "claude", label: "Claude Code", command: "claude" },
        get active() { return active; },
        async stop() { active = false; },
      };
    },
  });

  await sessions.request(win, "doc-1", { action: "attach", lease });
  await sessions.request(win, "doc-1", { action: "launch", lease, agent: "claude" });
  const beforeExit = events.length;
  triggerExit();
  const afterExit = events.slice(beforeExit).filter(e => e.type === "agent");
  assert.equal(afterExit.length, 1);
  assert.equal(afterExit[0].owner, null);
  assert.equal(afterExit[0].managedAgent, null);
  await sessions.closeAll();
});
