import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { timestampLabel } from "../../shared/voice.mjs";
import { recordingElapsed } from "../glass/recording-clock";
import { t } from "../i18n";

export type ScratchKind = "doubt" | "note";

// Typed and not yet saved, per note: closing the box never throws words away.
const drafts = new Map<string, { kind: ScratchKind; text: string }>();
const closed = () => window.dispatchEvent(new CustomEvent("omarkie:scratchpad-closed"));

// One-line box: a doubt or note lands on its sheet at the passage in view; Enter saves, Esc or the same key closes.
// Focus goes back where it was, so reading carries on.
export default function Scratchpad({ note, save }: { note: string; save(kind: ScratchKind, body: string): Promise<boolean> }) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<ScratchKind>(() => drafts.get(note)?.kind ?? "doubt");
  const [text, setText] = useState(() => drafts.get(note)?.text ?? "");
  const [stamp, setStamp] = useState<string>();
  const returnTo = useRef<HTMLElement | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const shown = useRef(false);
  const close = () => {
    shown.current = false;
    setOpen(false);
    closed();
    const back = returnTo.current;
    returnTo.current = null;
    window.setTimeout(() => { if (back?.isConnected) back.focus({ preventScroll: true }); });
  };
  useEffect(() => {
    const toggle = () => {
      if (shown.current) { close(); return; }
      const active = document.activeElement;
      returnTo.current = active instanceof HTMLElement && active !== document.body ? active : null;
      const ms = recordingElapsed();
      setStamp(ms === undefined ? undefined : timestampLabel(ms));
      shown.current = true;
      setOpen(true);
    };
    window.addEventListener("omarkie:scratchpad", toggle);
    return () => window.removeEventListener("omarkie:scratchpad", toggle);
  });
  useEffect(() => { if (open) input.current?.focus(); }, [open]);
  useEffect(() => () => { if (shown.current) closed(); }, []);
  useEffect(() => { if (text) drafts.set(note, { kind, text }); else drafts.delete(note); }, [note, kind, text]);

  if (!open) return null;
  const submit = async () => {
    const body = text.trim();
    if (!body) return;
    if (await save(kind, stamp ? `[${stamp}] ${body}` : body)) { drafts.delete(note); setText(""); close(); }
  };
  return createPortal(<form className="scratchpad" data-scratchpad role="dialog" aria-label={t("Scratchpad")}
    onSubmit={event => { event.preventDefault(); void submit(); }}>
    <div className="scratchpad-kinds" role="radiogroup" aria-label={t("Kind")}>
      {(["doubt", "note"] as const).map(name => <button key={name} type="button" role="radio" aria-checked={kind === name} data-scratch-kind={name}
        onClick={() => { setKind(name); input.current?.focus(); }}>{t(name === "doubt" ? "Doubt" : "Note")}</button>)}
    </div>
    {stamp && <time className="scratchpad-stamp" data-scratch-stamp>{stamp}</time>}
    <input ref={input} type="text" value={text} aria-label={t("Scratchpad")} placeholder={t("A doubt or note on the passage in view")}
      onChange={event => setText(event.target.value)}
      onKeyDown={event => {
        if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); }
        if (event.key === "Tab" && !event.shiftKey && !text) { event.preventDefault(); setKind(current => current === "doubt" ? "note" : "doubt"); }
      }} />
  </form>, document.body);
}
