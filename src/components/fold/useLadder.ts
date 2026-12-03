import { useEffect, useMemo, useRef, useState } from "react";
import { host } from "../../host";
import { t } from "../../i18n";
import type { Preferences } from "../../preferences";
import type { FoldProgress, FoldState } from "../../types";

const slot = "ladder";
const offlineCodes = new Set(["FOLD_OFFLINE", "FOLD_ROUTE_DOWN", "FOLD_NO_AGENT"]);

type Run = {
  id: string; running: boolean; total?: number; done: number;
  settled: ReadonlySet<number>;
  failedUnits: ReadonlySet<string>; warnings: number; error?: NonNullable<FoldProgress["error"]>;
};

export interface LadderState {
  supported: boolean;
  saved: boolean;
  state: FoldState | null;
  run: Run | null;
  busy: boolean;
  offline: boolean;
  error: string | null;
  runModel(): Promise<void>;
  update(): Promise<void>;
  cancel(): Promise<void>;
  reload(): void;
}

function applyEvent(last: Run | null, event: FoldProgress): Run {
  const already = last?.id === event.runId ? last : null;
  const run: Run = already ?? { id: event.runId, running: true, done: 0, settled: new Set(), failedUnits: new Set(), warnings: 0 };
  if (event.phase === "start") return { ...run, total: event.total };
  const { chunk } = event;
  const finished = event.phase === "chunk" && chunk && !run.settled.has(chunk.index);
  const failed = finished && event.error;
  const settled = finished ? new Set([...run.settled, chunk.index]) : run.settled;
  return { ...run, running: event.phase === "chunk", total: event.total ?? run.total, done: settled.size, settled,
    failedUnits: failed ? new Set([...run.failedUnits, ...chunk.unitIds]) : run.failedUnits,
    warnings: run.warnings + (finished ? event.warnings ?? 0 : 0),
    error: offlineCodes.has(run.error?.code ?? "") ? run.error : event.error ?? run.error };
}

export function useLadder(note: string | undefined, vault: string | null, sourceHash: string | null, saved: boolean, preferences: Preferences): LadderState {
  const supported = !!(note && sourceHash && host.foldGet && host.foldRun && host.onFoldProgress);
  const request = useMemo(() => ({ note, vault, sourceHash }), [note, vault, sourceHash]);
  const connection = useRef<{ load(): void; noteId: string | null; pending: boolean; inbox: FoldProgress[]; receive(event: FoldProgress): void } | null>(null);
  const [record, setRecord] = useState<{ request: typeof request; state: FoldState | null } | null>(null);
  const [progress, setProgress] = useState<Run | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState({ request, supported });
  if (active.request !== request || active.supported !== supported) {
    setActive({ request, supported });
    setProgress(null); setPending(false); setError(null);
  }
  const lastPreferences = useRef(preferences);
  useEffect(() => {
    if (!supported || !request.note) return;
    const note = request.note;
    let revision = 0;
    const current: NonNullable<typeof connection.current> = {
      noteId: null, pending: false, inbox: [],
      load() {
        const read = ++revision;
        void host.foldGet!({ note, slot, vault: request.vault ?? undefined }).then(state => {
          if (connection.current !== current || read !== revision) return;
          if (state.noteId) current.noteId = state.noteId;
          // A replacement on disk must be reloaded in the editor before it can be sent.
          setRecord({ request, state: state.sourceHash === request.sourceHash ? state : null });
          if (state.sourceHash !== request.sourceHash) setError(t("Source changed"));
        }, () => {
          if (connection.current !== current || read !== revision) return;
          setRecord({ request, state: null });
          setError(t("Fold failed. Try again."));
        });
      },
      receive(event) { setProgress(last => applyEvent(last, event)); current.load(); },
    };
    connection.current = current;
    const unsubscribe = host.onFoldProgress!(event => {
      if (event.slot !== slot) return;
      if (current.pending) current.inbox.push(event);
      else if (event.noteId === current.noteId) current.receive(event);
    });
    current.load();
    return () => { connection.current = null; unsubscribe(); };
  }, [request, supported]);
  useEffect(() => {
    if (lastPreferences.current === preferences) return;
    lastPreferences.current = preferences;
    connection.current?.load();
  }, [preferences]);

  const state = record?.request === request ? record.state : null;
  const run = record?.request === request ? progress : null;
  const busy = pending || !!(state?.running || run?.running);
  const offline = state?.route.code === "FOLD_OFFLINE" || offlineCodes.has(run?.error?.code ?? "");

  async function start(update: boolean) {
    const current = connection.current;
    if (!current || current.pending || !request.note || !saved || !state?.route.ready || busy || !host.foldRun) return;
    const chunkIndexes = update ? state.chunks.filter(chunk => chunk.state === "stale").map(chunk => chunk.index) : undefined;
    if (update && !chunkIndexes?.length) return;
    current.pending = true;
    setPending(true); setError(null); setProgress(null);
    try {
      const { route } = state;
      const result = await host.foldRun({ note: request.note, vault: request.vault ?? undefined, slot, sourceHash: state.sourceHash,
        routeKey: JSON.stringify([route.route, route.egress.destination, route.model]), chunkIndexes });
      if (connection.current !== current) return;
      current.noteId = result.noteId;
      current.inbox.filter(event => event.runId === result.runId).forEach(event => current.receive(event));
      current.load();
    } catch {
      if (connection.current !== current) return;
      setError(t("Fold failed. Try again."));
      current.load();
    } finally {
      if (connection.current === current) { current.inbox.length = 0; current.pending = false; setPending(false); }
    }
  }

  async function cancel() {
    const current = connection.current;
    if (!current?.noteId || !host.foldCancel) return;
    try { await host.foldCancel({ noteId: current.noteId, slot }); current.load(); }
    catch { if (connection.current === current) setError(t("Fold failed. Try again.")); }
  }

  return { supported, saved, state, run, busy, offline, error: error ?? run?.error?.message ?? null,
    runModel: () => start(false), update: () => start(true), cancel, reload: () => { setError(null); connection.current?.load(); } };
}

