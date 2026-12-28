import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { timestampLabel } from "../../shared/voice.mjs";
import { recordingElapsed } from "../glass/recording-clock";
import { t } from "../i18n";
import { useKept } from "../kept-drafts";

export type ScratchKind = "doubt" | "note";
export interface ScratchSave { kind: ScratchKind; body: string; done(saved: boolean): void }

const empty: { kind: ScratchKind; text: string } = { kind: "doubt", text: "" };

// One-line box: a doubt or note lands on its sheet at the passage in view; Enter saves, Esc or the same key closes.
// It is on screen from the key press, before Study has loaded, so that nothing typed after the key is lost; a save waits for Study.
export default function Scratchpad({ draftKey, saving, save, close }: {
  draftKey: string; saving: boolean; save(request: ScratchSave | null): void; close(): void;
}) {
  const [{ kind, text }, setDraft] = useKept(`${draftKey}\nscratchpad`, empty);
  const [stamp] = useState(() => {
    const ms = recordingElapsed();
    return ms === undefined ? undefined : timestampLabel(ms);
  });
  const input = useRef<HTMLInputElement>(null);
  // In the commit that shows the box: a later effect could miss the first letter.
  useLayoutEffect(() => { input.current?.focus(); }, []);

  const submit = () => {
    const body = text.trim();
    if (!body || saving) return;
    save({ kind, body: stamp ? `[${stamp}] ${body}` : body, done: saved => {
      const unchanged = input.current?.value === text;
      if (saved) setDraft(draft => draft.text === text ? { kind, text: "" } : draft);
      if (saved && unchanged) close(); else if (input.current) save(null);
    } });
  };
  return createPortal(<form className="scratchpad" data-scratchpad role="dialog" aria-label={t("Scratchpad")}
    onSubmit={event => { event.preventDefault(); submit(); }}>
    <div className="scratchpad-kinds" role="radiogroup" aria-label={t("Kind")}>
      {(["doubt", "note"] as const).map(name => <button key={name} type="button" role="radio" aria-checked={kind === name} data-scratch-kind={name}
        onClick={() => { save(null); setDraft({ kind: name, text }); input.current?.focus(); }}>{t(name === "doubt" ? "Doubt" : "Note")}</button>)}
    </div>
    {stamp && <time className="scratchpad-stamp" data-scratch-stamp>{stamp}</time>}
    <input ref={input} type="text" value={text} aria-label={t("Scratchpad")} placeholder={t("A doubt or note on the passage in view")}
      // Typing on takes a waiting Enter back: half a sentence is never saved.
      onChange={event => { save(null); setDraft({ kind, text: event.target.value }); }}
      onKeyDown={event => {
        if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); }
        if (event.key === "Tab" && !event.shiftKey && !text) { event.preventDefault(); setDraft({ kind: kind === "doubt" ? "note" : "doubt", text }); }
      }} />
    {saving && <span className="scratchpad-stamp" role="status">{t("Saving…")}</span>}
  </form>, document.body);
}
