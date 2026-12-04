import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { access, stat } from "node:fs/promises";
import path from "node:path";
import readingCore from "../shared/reading-core.cjs";
import tutorBridge from "../shared/tutor-bridge.cjs";
import { digest } from "./store.mjs";
import { readingScope } from "./reading-store.mjs";
import { detectInstalledAgents, findAgent, launchManagedAgent, publicAgent } from "./tutor-agents.mjs";
import { listenBridge } from "./tutor-transport.mjs";

const { readingAnchor } = readingCore(digest);
const ttl = 60 * 60 * 1000;
// Curtain verbs whose reply is prose about the passage; a quiz, a verdict or an edit cites nothing.
const cited = new Set(["answer", "simplify", "explain", "exam", "glossary"]);

async function tutorCliPath(execPath) {
  const beside = path.join(path.dirname(execPath), "omarkie-axi");
  try {
    if (!(await stat(beside)).isFile()) return "omarkie-axi";
    await access(beside, constants.X_OK);
    return beside;
  } catch {
    return "omarkie-axi";
  }
}

export function tutorSessions(store, cite, {
  listen = listenBridge,
  execPath = process.execPath,
  detectAgents = detectInstalledAgents,
  launchAgent = launchManagedAgent,
  idleGraceMs = 30_000,
} = {}) {
  const vaults = new Map(), bindings = new Map();
  let tail = Promise.resolve();
  function serialize(run) {
    const operation = tail.then(run);
    tail = operation.catch(() => {});
    return operation;
  }
  function activeManagedAgent(vault) {
    if (vault.managed?.active) return vault.managed.agent;
    return vault.pendingManaged ?? null;
  }
  async function stopManaged(vault) {
    const managed = vault.managed;
    vault.managed = null;
    vault.pendingManaged = null;
    if (managed) {
      await managed.stop().catch(() => {});
      vault.broker?.presence();
    }
  }
  async function releaseVault(vault) {
    clearTimeout(vault.idleTimer);
    vault.idleTimer = undefined;
    if (vaults.get(vault.root) === vault) vaults.delete(vault.root);
    await stopManaged(vault);
    const close = await vault.close;
    await close?.();
  }
  function releaseWhenIdle(vault) {
    clearTimeout(vault.idleTimer);
    vault.idleTimer = setTimeout(() => {
      void serialize(async () => {
        if (vaults.get(vault.root) !== vault || [...bindings.values()].some(binding => binding.vault === vault)) return;
        await releaseVault(vault);
      }).catch(() => {});
    }, idleGraceMs);
    vault.idleTimer.unref?.();
  }
  async function detach(window, lease) {
    const binding = bindings.get(window);
    if (!binding || lease && lease !== binding.lease) return;
    bindings.delete(window);
    const { vault } = binding;
    if (vault.broker.unbind(window.id)) return;
    if (lease && activeManagedAgent(vault)) { releaseWhenIdle(vault); return; }
    await releaseVault(vault);
  }
  function createVault(root) {
    const vault = { root, broker: null, close: undefined, managed: null, pendingManaged: null, attachWaiters: new Set(), idleTimer: undefined };
    const broker = tutorBridge(randomUUID, (id, event) => {
      let outbound = event;
      if (event.type === "agent") {
        const liveManaged = vault.managed?.active ? vault.managed.agent : null;
        const owner = event.owner ?? liveManaged?.label ?? null;
        const managed = activeManagedAgent(vault);
        const managedAgent = managed && owner === managed.label ? managed : null;
        outbound = { ...event, owner, managedAgent };
        for (const waiter of [...vault.attachWaiters]) {
          if (event.owner === waiter.owner) {
            vault.attachWaiters.delete(waiter);
            waiter.resolve();
          }
        }
      }
      for (const [window, binding] of bindings) {
        if (window.id !== id || binding.vault.root !== root || window.isDestroyed() || !binding.current()) continue;
        window.send("tutor:event", { ...outbound, lease: binding.lease });
      }
    }, readingAnchor, () => Date.now() + ttl);
    vault.broker = broker;
    vaults.set(root, vault);
    return vault;
  }
  function waitForAttach(vault, owner) {
    return new Promise(resolve => {
      const waiter = { owner, resolve };
      vault.attachWaiters.add(waiter);
    });
  }
  function clearAttachWaiters(vault, owner) {
    for (const waiter of [...vault.attachWaiters]) {
      if (waiter.owner === owner) vault.attachWaiters.delete(waiter);
    }
  }
  function request(window, id, request) {
    return serialize(async () => {
      const lease = request?.lease;
      if (!request || typeof lease !== "string" || !/^[a-f0-9-]{36}$/.test(lease)) throw new Error("Invalid Tutor session.");
      if (request.action === "detach") return detach(window, lease);
      if (request.action === "agents") {
        const binding = bindings.get(window);
        if (binding && binding.lease !== lease) throw new Error("Invalid Tutor session.");
        const detected = await detectAgents();
        const managed = binding ? activeManagedAgent(binding.vault) : null;
        return { agents: detected.map(publicAgent), managedAgent: managed };
      }
      if (request.action === "stop") {
        const binding = bindings.get(window);
        if (!binding || binding.lease !== lease) return { stopped: false };
        if (!binding.vault.managed) return { stopped: false };
        await stopManaged(binding.vault);
        return { stopped: true };
      }
      if (request.action === "launch") {
        const binding = bindings.get(window);
        if (!binding || binding.lease !== lease || window.isDestroyed() || !binding.current()) {
          throw new Error("Open a saved Markdown note in this vault.");
        }
        const targetAgent = findAgent(request.agent);
        if (!targetAgent) throw new Error("Unsupported CLI agent.");
        const { vault } = binding;
        if (vault.managed?.active) {
          if (vault.managed.agent.id === targetAgent.id) {
            return { agent: vault.managed.agent, owner: vault.managed.agent.label };
          }
          await stopManaged(vault);
        }
        vault.pendingManaged = targetAgent;
        let handle;
        try {
          handle = await launchAgent({
            root: vault.root,
            agentId: targetAgent.id,
            waitForAttach: owner => waitForAttach(vault, owner),
            onExit: () => {
              const cleared = !!(handle && vault.managed === handle);
              if (cleared) vault.managed = null;
              if (vault.pendingManaged?.id === targetAgent.id) vault.pendingManaged = null;
              if (cleared) vault.broker?.presence();
            },
          });
          vault.pendingManaged = null;
          if (!handle.active) {
            vault.broker?.presence();
            throw new Error("Could not attach the local agent to the Tutor bridge.");
          }
          vault.managed = handle;
          if (window.isDestroyed() || !binding.current()) {
            await detach(window, lease);
            throw new Error("Open a saved Markdown note in this vault.");
          }
          return { agent: handle.agent, owner: handle.agent.label };
        } catch (error) {
          vault.pendingManaged = null;
          throw error;
        } finally {
          clearAttachWaiters(vault, targetAgent.label);
        }
      }
      if (request.action !== "attach" && request.action !== "submit") throw new Error("Invalid Tutor action.");
      const { root, document, current } = await readingScope(store, id);
      const old = bindings.get(window);
      if (old && (old.lease !== lease || old.vault.root !== root || old.document !== document)) await detach(window, old.lease);
      if (!current() || window.isDestroyed()) { await detach(window, lease); throw new Error("Open a saved Markdown note in this vault."); }
      const vault = vaults.get(root) ?? createVault(root);
      clearTimeout(vault.idleTimer);
      vault.idleTimer = undefined;
      const { broker } = vault;
      bindings.set(window, { lease, vault, document, current });
      const bound = broker.bind(window.id, document);
      if (bound.error) { await detach(window, lease); throw new Error(bound.error); }
      if (!vault.close) {
        try { vault.close = listen(root, broker); await vault.close; }
        catch (error) { vault.close = undefined; await detach(window, lease); throw error; }
      }
      const cli = await tutorCliPath(execPath);
      if (!current() || window.isDestroyed()) { await detach(window, lease); throw new Error("Open a saved Markdown note in this vault."); }
      if (request.action === "attach") return { vault: root, cli };
      let sources;
      if (cited.has(request.verb) && request.origin !== "bubble") {
        const headings = Array.isArray(request.target?.headings) ? request.target.headings.slice(0, 6) : [];
        const query = [request.question, ...headings].map(value => String(value ?? "").slice(0, 1000)).join("\n");
        sources = (await cite(root, query).catch(() => undefined))?.map((source, index) => ({ id: `S${index + 1}`, ...source }));
        if (!current() || window.isDestroyed()) { await detach(window, lease); throw new Error("Open a saved Markdown note in this vault."); }
      }
      const result = broker.submit(window.id, request, sources);
      if (result.error) throw new Error(result.error);
      return { ...result, vault: root, cli };
    });
  }
  function closeAll() {
    return serialize(async () => {
      for (const window of [...bindings.keys()]) await detach(window);
      for (const vault of [...vaults.values()]) await releaseVault(vault);
    });
  }
  return { request, detach: window => serialize(() => detach(window)), closeAll };
}
