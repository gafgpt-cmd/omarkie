import { useEffect, useRef, useState } from "react";
import { Layers2 } from "lucide-react";
import type { ReadingTarget } from "../../shared/reading-store.ts";
import { t } from "../i18n";
import { useDialogFocus } from "../glass/dialog-focus";
import type { LiveTutor } from "./tutor-live";
import "./glass-flatten.css";

type DiffRow = { kind: "context" | "add" | "remove"; text: string };
export interface FlattenHunk { id: string; kind: string; label: string; line: number; diff: DiffRow[]; attachment: string | null; highlight?: string; instruction?: string }
export interface FlattenStay { id: string; kind: string; label: string; reason: string }
interface FlattenPreview { note: string; baseHash: string; hunks: FlattenHunk[]; stays: FlattenStay[] }
export interface FlattenHighlight { id: string; quote: string; line: number }
type Reply = { ok?: boolean; value?: Record<string, unknown>; error?: string };

async function glass(request: Record<string, unknown>) {
  const api = window.desktop?.glass;
  if (!api) throw new Error("Glass storage is not available here.");
  const reply: Reply = await api(request);
  if (!reply?.ok) throw new Error(reply?.error ?? "Glass storage refused the change.");
  return reply.value ?? {};
}
// A flatten is a Glass step: the open Glass layer hears the journal moved and reports it to the app history.
// It also reads its marks again: the write came from this dialog, so no change event reaches the window that made it.
const tellHistory = (note: string, vault: string | null, history: unknown) =>
  window.dispatchEvent(new CustomEvent("omarkie:glass-history", { detail: { note, vault, history, name: "Flatten", reload: true } }));
const message = (error: unknown) => error instanceof Error ? error.message : String(error);

// Flatten: one reviewed diff of every Glass mark that has a Markdown rule. Nothing is written before Accept.
export default function GlassFlatten({ note, vault, highlights, live, targetAt, reloadNote, onFlattened, onUndone, close }: {
  note: string; vault: string | null; highlights: FlattenHighlight[]; live?: LiveTutor;
  targetAt(line: number): ReadingTarget | undefined; reloadNote?(): void | Promise<unknown>;
  onFlattened(highlights: string[]): Promise<void>; onUndone(highlights: string[]): Promise<void>; close(): void;
}) {
  const root = useRef<HTMLDivElement>(null);
  useDialogFocus(root, true, close, { modal: true });
  const [preview, setPreview] = useState<FlattenPreview>();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [stale, setStale] = useState(false);
  const [done, setDone] = useState<{ id: string; highlights: string[]; kept: number; asked: number }>();
  // The highlights are taken once per open; Accept re-checks the note and previews again if it changed.
  const [marks] = useState(highlights);
  const agent = !!live?.owner;
  const [ai, setAi] = useState(true);
  const aiOn = agent && ai;

  const show = (value: FlattenPreview) => { setPreview(value); setPicked(new Set(value.hunks.map(hunk => hunk.id))); };
  useEffect(() => {
    let alive = true;
    glass({ action: "flatten-preview", note, vault, highlights: marks })
      .then(value => { if (alive) show(value.flatten as FlattenPreview); })
      .catch(failure => { if (alive) setError(t(message(failure))); });
    return () => { alive = false; };
  }, [note, vault, marks]);

  const asks = (hunks: FlattenHunk[]) => aiOn ? hunks.filter(hunk => hunk.kind === "comment" && hunk.instruction && targetAt(hunk.line)) : [];
  async function accept() {
    if (!preview || busy) return;
    const chosen = preview.hunks.filter(hunk => picked.has(hunk.id));
    const sent = asks(chosen), write = chosen.filter(hunk => !sent.includes(hunk));
    setBusy(true); setError(""); setStale(false);
    try {
      let mergeId = "", flattened: string[] = [];
      if (write.length) {
        const value = await glass({ action: "flatten-accept", note, vault, highlights: marks, accept: write.map(hunk => hunk.id), approved: true, expectedHash: preview.baseHash });
        if (value.stale) { setStale(true); show(value.preview as FlattenPreview); return; }
        const merge = value.merge as { id: string; highlights: string[] };
        mergeId = merge.id; flattened = merge.highlights;
        tellHistory(note, vault, value.undoState);
        await reloadNote?.();
        await onFlattened(flattened);
      }
      setDone({ id: mergeId, highlights: flattened, kept: preview.hunks.length - chosen.length + preview.stays.length, asked: sent.length });
      // The agent rewrites each paragraph its comment asks about; each rewrite lands on the Edits row to accept or reject.
      if (sent.length && live) void (async () => {
        for (const hunk of sent) {
          const anchor = targetAt(hunk.line);
          if (anchor) await live.send({ anchor, verb: "propose", text: hunk.instruction }, hunk.instruction!, "bubble").catch(() => undefined);
        }
      })();
    } catch (failure) { setError(t(message(failure))); }
    finally { setBusy(false); }
  }
  async function undo() {
    if (!done?.id || busy) return;
    setBusy(true); setError("");
    try {
      const value = await glass({ action: "merge-undo", note, vault, merge: done.id });
      if (value.undoStale) { setError(t("The note changed after the flatten; undo it from the Glass history instead.")); return; }
      tellHistory(note, vault, value.undoState);
      await reloadNote?.();
      await onUndone((value.merge as { highlights?: string[] })?.highlights ?? done.highlights);
      close();
    } catch (failure) { setError(t(message(failure))); }
    finally { setBusy(false); }
  }
  const toggle = (id: string) => setPicked(current => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });

  return <div ref={root} className="glass-merge-dialog glass-flatten" role="dialog" aria-modal="true" aria-label={t("Flatten preview")} data-glass-flatten tabIndex={-1}>
    <header role="none">
      <div><strong><Layers2 size={14} aria-hidden="true" /> {t("Flatten into the Markdown")}</strong>
        <span>{t("Each tick is one change. Nothing is written before Accept; a backup copy is kept for Undo.")}</span></div>
      <button type="button" className="glass-merge-close" aria-label={t("Close flatten")} title={t("Close flatten")} data-glass-flatten-close onClick={close}>×</button>
    </header>
    {stale && <p role="alert" className="glass-flatten-stale" data-glass-flatten-stale>{t("The note changed since this preview. Nothing has been written. Here is a fresh preview.")}</p>}
    {error && <p role="alert">{error}</p>}
    {done ? <section className="glass-flatten-done" data-glass-flatten-done>
      <p role="status">{t("Flattened. {{kept}} marks stay on Glass.", { kept: done.kept })}{done.asked ? ` ${t("The agent's rewrites arrive on the Edits row.")}` : ""}</p>
      <div className="glass-merge-actions">
        {done.id && <button type="button" disabled={busy} data-glass-flatten-undo title={t("Put the note back byte for byte and bring the marks back")} onClick={() => void undo()}>{t("Undo flatten")}</button>}
        <button type="button" className="glass-merge-accept" onClick={close}>{t("Done")}</button>
      </div>
    </section> : !preview ? !error && <p>{t("Reading the Glass…")}</p> : <>
      {agent && <label className="glass-flatten-ai" title={t("Comments become requests to the connected agent; each rewrite shows as a tracked change on the Edits row.")}>
        <input type="checkbox" checked={ai} data-glass-flatten-ai onChange={event => setAi(event.target.checked)} />{t("AI step: turn comments into tracked edits")}</label>}
      <h4>{t("Edits ({{count}})", { count: preview.hunks.length })}</h4>
      {!preview.hunks.length && <p>{t("No mark here has a Markdown rule yet.")}</p>}
      <ol className="glass-flatten-hunks">{preview.hunks.map(hunk => <li key={hunk.id} data-glass-flatten-hunk={hunk.id} data-kind={hunk.kind}>
        <label title={t("Tick to write this change; untick to keep the mark on Glass.")}>
          <input type="checkbox" checked={picked.has(hunk.id)} onChange={() => toggle(hunk.id)} data-glass-flatten-pick={hunk.id} />
          <strong>{t(hunk.label)}</strong><span>{t("line {{line}}", { line: hunk.line })}</span>
          {asks([hunk]).length > 0 && <em>{t("to the agent")}</em>}
        </label>
        <pre className="glass-merge-diff">{hunk.diff.map((row, index) => <div key={index} data-diff={row.kind}>
          <span aria-hidden="true">{row.kind === "add" ? "+" : row.kind === "remove" ? "-" : " "}</span>{row.text || " "}
        </div>)}</pre>
      </li>)}</ol>
      {preview.stays.length > 0 && <>
        <h4>{t("Stays on Glass ({{count}})", { count: preview.stays.length })}</h4>
        <ul className="glass-flatten-stays">{preview.stays.map(item => <li key={item.id} data-glass-flatten-stay={item.id} data-kind={item.kind}>
          <strong>{t(item.label)}</strong> <span>{t(item.reason)}</span></li>)}</ul>
      </>}
      <div className="glass-merge-actions">
        <button type="button" className="glass-merge-accept" disabled={busy || !picked.size} data-glass-flatten-accept
          title={t("Write the ticked changes into the note")} onClick={() => void accept()}>{t("Accept {{count}}", { count: picked.size })}</button>
        <button type="button" data-glass-flatten-close onClick={close} title={t("Close without writing anything")}>{t("Cancel")}</button>
      </div>
    </>}
  </div>;
}
