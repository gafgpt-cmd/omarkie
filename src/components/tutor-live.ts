import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { TutorAgentOption, TutorReceipt } from "../types";
import { host } from "../host";
import { t } from "../i18n";
import { getSetting, setSetting } from "../settings";
import { tutorReply, type TutorDraft, type TutorReply } from "./tutor-verbs";

type Pending = { id?: string; draft: TutorDraft; question: string; surface: "curtain" | "bubble"; quiet?: boolean; settle: (reply: TutorReply | undefined) => void };

const agentKey = "omarkie-tutor-agent";

export interface LiveTutor {
  send(draft: TutorDraft, question: string, surface?: "curtain" | "bubble", quiet?: boolean): Promise<TutorReply | undefined>;
  owner: string | null;
  managedAgent: TutorAgentOption | null;
  agents: TutorAgentOption[] | undefined;
  launchingAgent: string | null;
  rememberedAgent: TutorAgentOption | undefined;
  launchAgent(agentId: string): Promise<boolean>;
  stopAgent(): Promise<void>;
  connectionVault: string | null | undefined;
  connectionCli?: string;
  status?: TutorReceipt;
  reply?: TutorReply;
  problem: string;
}

export function useLiveTutor(id: string, enabled: boolean, refresh: () => void, receive: (reply: TutorReply) => Promise<void>): LiveTutor | undefined {
  const supported = !!window.desktop?.tutorBridge && !!window.desktop.onTutor && enabled;
  const lease = useRef<string>(undefined), pending = useRef<Pending>(undefined);
  const [stateKey, setStateKey] = useState("");
  const [status, setStatus] = useState<TutorReceipt>(), [owner, setOwner] = useState<string | null>(null);
  const [managedAgent, setManagedAgent] = useState<TutorAgentOption | null>(null);
  const [agents, setAgents] = useState<TutorAgentOption[] | undefined>();
  const [launchingAgent, setLaunchingAgent] = useState<string | null>(null);
  const [remembered, setRemembered] = useState(() => getSetting(agentKey) ?? "");
  const rememberedAgent = agents?.find(agent => agent.id === remembered);
  const [reply, setReply] = useState<TutorReply>(), [problem, setProblem] = useState("");
  const [connectionVault, setConnectionVault] = useState<string | null>();
  const [connectionCli, setConnectionCli] = useState<string>();
  const nextStateKey = `${id}:${supported}`;
  if (stateKey !== nextStateKey) {
    setStateKey(nextStateKey);
    setConnectionVault(undefined);
    setConnectionCli(undefined);
    setOwner(null);
    setManagedAgent(null);
    setAgents(undefined);
    setLaunchingAgent(null);
    setStatus(undefined);
    setReply(undefined);
    setProblem("");
  }
  const onRefresh = useEffectEvent(refresh), onReply = useEffectEvent(receive);
  useEffect(() => {
    const bridge = host.tutorBridge;
    if (!supported || !bridge) return;
    const active = crypto.randomUUID();
    lease.current = active;
    let agentsLoaded = false;
    const loadAgents = () => {
      agentsLoaded = true;
      void bridge(id, { action: "agents", lease: active }).then(response => {
        if (lease.current !== active) return;
        setAgents(Array.isArray(response?.agents) ? response.agents : []);
        if (response && "managedAgent" in response) setManagedAgent(response.managedAgent ?? null);
      }).catch(() => {
        if (lease.current === active) setAgents(current => current ?? []);
      });
    };
    const remove = host.onTutor!(event => {
      if (event.lease !== active) return;
      if (event.type === "refresh") { onRefresh(); return; }
      if (event.type === "agent") {
        setOwner(event.owner);
        setManagedAgent(event.managedAgent ?? null);
        if (!event.owner && agentsLoaded) loadAgents();
        return;
      }
      const ask = pending.current;
      if (!ask || ask.id && event.id !== ask.id) return;
      ask.id = event.id;
      if (event.type === "receipt") { setStatus(event.status); return; }
      const settle = (value: TutorReply | undefined) => {
        if (pending.current !== ask) return;
        pending.current = undefined;
        setStatus(value ? "done" : undefined);
        ask.settle(value);
      };
      if (event.type === "expired") { setProblem(t("Tutor request expired.")); settle(undefined); return; }
      if (event.type === "error") { setProblem(t(event.error)); settle(undefined); return; }
      void (async () => {
        try {
          const result = { ...tutorReply(ask.draft, ask.question, event.text), ...(event.sources ? { sources: event.sources } : {}) };
          // A swap rewrite is consumed by its own panel; it must not also become a study answer.
          if (!ask.quiet) await onReply(result);
          if (lease.current === active && !ask.quiet && ask.surface === "curtain" && result.verb !== "propose") setReply(result);
          settle(result);
        } catch (error) {
          if (lease.current === active) setProblem(t((error as Error).message));
          settle(undefined);
        }
      })();
    });
    void bridge(id, { action: "attach", lease: active }).then(response => {
      if (lease.current === active) {
        setConnectionVault(response?.vault ?? null);
        setConnectionCli(response?.cli);
        if (response?.vault) loadAgents();
      }
    }).catch(error => {
      if (lease.current === active) { setConnectionVault(null); setConnectionCli(undefined); setAgents([]); setProblem(t(error.message)); }
    });
    return () => {
      lease.current = undefined;
      pending.current?.settle(undefined);
      pending.current = undefined;
      remove();
      void bridge(id, { action: "detach", lease: active }).catch(() => {});
    };
  }, [id, supported]);

  async function launchAgent(agentId: string): Promise<boolean> {
    const bridge = host.tutorBridge, active = lease.current;
    if (!active || !bridge) { setProblem(t("The Tutor bridge is not available.")); return false; }
    setLaunchingAgent(agentId);
    setProblem("");
    try {
      const response = await bridge(id, { action: "launch", lease: active, agent: agentId });
      if (lease.current !== active) return false;
      if (response?.owner) setOwner(response.owner);
      if (response?.agent) setManagedAgent(response.agent);
      setSetting(agentKey, agentId);
      setRemembered(agentId);
      return true;
    } catch (error) {
      if (lease.current === active) setProblem(t((error as Error).message));
      return false;
    } finally {
      if (lease.current === active) setLaunchingAgent(null);
    }
  }

  async function stopAgent(): Promise<void> {
    const bridge = host.tutorBridge, active = lease.current;
    if (!active || !bridge) return;
    setProblem("");
    try {
      await bridge(id, { action: "stop", lease: active });
      setSetting(agentKey, "");
      setRemembered("");
      if (lease.current === active) setManagedAgent(null);
    } catch (error) {
      if (lease.current === active) setProblem(t((error as Error).message));
    }
  }

  async function send(draft: TutorDraft, question: string, surface: "curtain" | "bubble" = "curtain", quiet = false): Promise<TutorReply | undefined> {
    const bridge = host.tutorBridge, active = lease.current;
    if (!active) { setProblem(t("The Tutor is not attached to this note yet.")); return undefined; }
    if (!bridge) { setProblem(t("The Tutor bridge is not available.")); return undefined; }
    if (pending.current) { setProblem(t("The Tutor is busy with another ask.")); return undefined; }
    const { promise, resolve } = Promise.withResolvers<TutorReply | undefined>();
    const ask: Pending = { draft, question, surface, quiet, settle: resolve };
    pending.current = ask;
    setStatus("queued"); setReply(undefined); setProblem("");
    // The agent chosen last starts with the first question, never on its own: an idle app must not spend its allowance.
    if (!owner && !launchingAgent && rememberedAgent) void launchAgent(rememberedAgent.id);
    try {
      const response = await bridge(id, { action: "submit", lease: active, target: draft.anchor, question, verb: draft.verb,
        ...(draft.context ? { context: draft.context } : {}), ...(surface === "bubble" ? { origin: "bubble" as const } : {}) });
      ask.id = response?.id;
      if (lease.current === active && response?.vault) setConnectionVault(response.vault);
      if (lease.current === active && response?.cli) setConnectionCli(response.cli);
    } catch (error) {
      if (lease.current === active) { ask.settle(undefined); pending.current = undefined; setStatus(undefined); setProblem(t((error as Error).message)); }
    }
    return promise;
  }
  return supported ? { send, owner, managedAgent, agents, launchingAgent, rememberedAgent, launchAgent, stopAgent, connectionVault, connectionCli, status, reply, problem } : undefined;
}
