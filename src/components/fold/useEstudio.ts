import { useEffect, useRef, useState } from "react";
import { host } from "../../host";
import type { Preferences } from "../../preferences";
import type { FoldState } from "../../types";

const slot = "estudio";
const message = (error: unknown) => error instanceof Error ? error.message : String(error);

export interface EstudioState {
  state: FoldState | null;
  busy: boolean;
  error: string | null;
  supported: boolean;
  run(): Promise<void>;
  cancel(): Promise<void>;
}

export function useEstudio(note: string, savedContent: string, preferences: Preferences): EstudioState {
  const connection = useRef<{ noteId: string | null; load(): void } | null>(null);
  const [state, setState] = useState<FoldState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const supported = !!(note && host.foldGet && host.foldRun);
  useEffect(() => {
    setState(null);
    setError(null);
    setBusy(false);
    if (!supported) return;
    let revision = 0;
    const current = { noteId: null as string | null, load: () => {
      const read = ++revision;
      void host.foldGet!({ note, slot }).then(state => {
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
  }, [supported, note]);
  useEffect(() => {
    connection.current?.load();
  }, [supported, note, savedContent, preferences]);

  async function run() {
    const current = connection.current;
    if (!current || !host.foldRun || !state?.route.ready || busy || state.running) return;
    setError(null);
    setBusy(true);
    try {
      const result = await host.foldRun({ note, slot });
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

  return { state, busy: busy || !!state?.running, error, supported, run, cancel };
}
