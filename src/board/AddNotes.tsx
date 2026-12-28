import { useMemo, useState } from "react";
import { X } from "lucide-react";
import { t } from "../i18n";
import { noteTitle } from "./NoteHead";

/** Ticks notes of the folder to put on the board. `notes` are the ones not on it yet. */
export function AddNotes({ notes, add, close }: { notes: string[]; add(files: string[]): Promise<void>; close(): void }) {
  const [query, setQuery] = useState(""), [picked, setPicked] = useState<ReadonlySet<string>>(new Set()), [busy, setBusy] = useState(false);
  const found = useMemo(() => { const wanted = query.trim().toLocaleLowerCase(); return wanted ? notes.filter(file => file.toLocaleLowerCase().includes(wanted)) : notes; }, [notes, query]);
  const flip = (file: string) => setPicked(current => { const next = new Set(current); if (!next.delete(file)) next.add(file); return next; });
  return <form className="board-add-notes" role="dialog" aria-label={t("Add notes")} data-add-notes
    onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); } }}
    onSubmit={event => {
      event.preventDefault();
      if (!picked.size || busy) return;
      setBusy(true);
      void add(notes.filter(file => picked.has(file))).finally(() => setBusy(false));
    }}>
    <header><h3>{t("Add notes")}</h3><button type="button" className="canvas-card-action" aria-label={t("Close")} onClick={close}><X size={14} /></button></header>
    {notes.length ? <>
      <input type="search" autoFocus value={query} placeholder={t("Search the folder's notes")} aria-label={t("Search the folder's notes")} onChange={event => setQuery(event.target.value)} />
      {found.length ? <ul>{found.map(file => {
        const folder = file.split("/").slice(0, -1).join("/");
        return <li key={file}><label><input type="checkbox" checked={picked.has(file)} onChange={() => flip(file)} /><span>{noteTitle(file)}{folder && <small>{folder}</small>}</span></label></li>;
      })}</ul> : <p className="board-add-none">{t("No note matches.")}</p>}
      <button type="submit" className="canvas-primary" disabled={!picked.size || busy}>{picked.size ? t("Add {{count}} notes", { count: picked.size }) : t("Add notes")}</button>
    </> : <p className="board-add-none">{t("Every note in this folder is on the board.")}</p>}
  </form>;
}
