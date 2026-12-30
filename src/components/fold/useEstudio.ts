import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { SheetVerificationCell } from "../../../shared/fold-verify.mjs";
import { host } from "../../host";
import type { Preferences } from "../../preferences";
import type { FoldState } from "../../types";

const slot = "estudio";
const message = (error: unknown) => error instanceof Error ? error.message : String(error);

type Verification = {
  revision: string;
  busy: boolean;
  cells?: SheetVerificationCell[];
  error?: string;
};

export interface EstudioState {
  state: FoldState | null;
  busy: boolean;
  error: string | null;
  supported: boolean;
  run(): Promise<void>;
  cancel(): Promise<void>;
  verification: Verification | null;
  verify(): Promise<void>;
  cancelVerification(): void;
}

export function useEstudio(note: string, savedContent: string, preferences: Preferences, saved: boolean, vault: string | null): EstudioState {
  const connection = useRef<{ noteId: string | null; load(): void } | null>(null);
  const [state, setState] = useState<FoldState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [check, setCheck] = useState<Verification | null>(null);
  const checking = useRef<string | null>(null);
  const supported = !!(note && host.foldGet && host.foldRun);
  const [scope, setScope] = useState({ supported, note, vault });
  const changed = scope.supported !== supported || scope.note !== note || scope.vault !== vault;
  const revision = saved && !changed ? state?.sheetRevision : null;
  if (changed) {
    setScope({ supported, note, vault });
    setState(null);
    setError(null);
    setBusy(false);
  }
  const [verificationScope, setVerificationScope] = useState({ note, vault, savedContent, revision });
  if (verificationScope.note !== note || verificationScope.vault !== vault
    || verificationScope.savedContent !== savedContent || verificationScope.revision !== revision) {
    setVerificationScope({ note, vault, savedContent, revision });
    setCheck(null);
  }
  useEffect(() => {
    if (!supported) return;
    let revision = 0;
    const current = { noteId: null as string | null, load: () => {
      const read = ++revision;
      void host.foldGet!({ note, slot, vault: vault ?? undefined }).then(state => {
        if (connection.current !== current || read !== revision) return;
        current.noteId = state.noteId;
        setState(state);
      }, error => {
        if (connection.current === current && read === revision) setError(message(error));
      });
    } };
    connection.current = current;
    const unsubscribe = host.onFoldProgress?.(event => {
      if (event.slot !== slot || event.noteId !== current.noteId) return;
      if (event.phase === "start") setError(null);
      if (event.error) setError(event.error.message);
      current.load();
    });
    return () => { connection.current = null; unsubscribe?.(); };
  }, [supported, note, vault]);
  useEffect(() => {
    connection.current?.load();
  }, [supported, note, vault, savedContent, preferences]);

  useLayoutEffect(() => {
    return () => {
      const id = checking.current;
      checking.current = null;
      if (id) void host.foldVerify?.({ id, action: "cancel" }).catch(() => {});
    };
  }, [note, vault, savedContent, revision]);

  async function verify() {
    if (!host.foldVerify || !revision || state?.verificationUnavailable || checking.current) return;
    const id = crypto.randomUUID(), old = check?.revision === revision ? check.cells : undefined;
    checking.current = id;
    setCheck({ revision, busy: true, cells: old });
    try {
      const result = await host.foldVerify({ id, note, vault: vault ?? undefined, revision });
      if (checking.current === id && "cells" in result && result.revision === revision)
        setCheck({ revision, busy: false, cells: result.cells });
    } catch (error) {
      if (checking.current === id) {
        setCheck({ revision, busy: false, cells: old, error: message(error) });
        connection.current?.load();
      }
    } finally { if (checking.current === id) checking.current = null; }
  }

  function cancelVerification() {
    const id = checking.current;
    if (!id) return;
    checking.current = null;
    setCheck(current => current && { ...current, busy: false });
    void host.foldVerify?.({ id, action: "cancel" }).catch(() => {});
  }

  async function run() {
    const current = connection.current;
    if (!current || !host.foldRun || !state?.route.ready || busy || state.running) return;
    setError(null);
    setBusy(true);
    try {
      const result = await host.foldRun({ note, slot, vault: vault ?? undefined });
      if (connection.current === current) { current.noteId = result.noteId; current.load(); }
    } catch (error) {
      if (connection.current === current) { setError(message(error)); current.load(); }
    } finally {
      if (connection.current === current) setBusy(false);
    }
  }

  async function cancel() {
    const current = connection.current;
    if (!current?.noteId || !host.foldCancel) return;
    try { await host.foldCancel({ noteId: current.noteId, slot }); }
    catch (error) { if (connection.current === current) setError(message(error)); }
    finally { if (connection.current === current) current.load(); }
  }

  return { state, busy: busy || !!state?.running, error, supported, run, cancel, verify, cancelVerification,
    verification: check && check.revision === revision ? check : null };
}
