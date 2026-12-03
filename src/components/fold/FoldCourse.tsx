import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { courseNotes, type CourseCard, type CourseNote } from "../../../shared/fold-course.mjs";
import { speechText } from "../../editor/markdown";
import { host } from "../../host";
import { t } from "../../i18n";
import type { DocumentRecord, FileEntry } from "../../types";
import { Dialog } from "../Dialog";
import { Bolt } from "./Bolt";
import CourseWorker from "./course.worker?worker&inline";
import "./fold.css";

const pageSize = 16;
const relativeOf = (file: FileEntry) => file.relative.replaceAll("\\", "/");
const plain = (text: string) => speechText(text) || text;
const cellLabel = { table: "Table", code: "Code", math: "Formula", image: "Image", passage: "Open full passage" } as const;
type NoteResult = { relative: string; fold: CourseNote | null };
type RecallResult = { cards: CourseCard[]; incomplete: boolean };

function Pages({ page, count, change }: { page: number; count: number; change(page: number): void }) {
  const pages = Math.ceil(count / pageSize);
  if (pages <= 1) return null;
  return <div className="fold-estudio-tools fold-course-pages">
    <button type="button" aria-disabled={page === 0} onClick={() => page > 0 && change(page - 1)}>{t("Previous")}</button>
    <span role="status">{t("Page {{page}} of {{pages}}", { page: page + 1, pages })}</span>
    <button type="button" aria-disabled={page + 1 === pages} onClick={() => page + 1 < pages && change(page + 1)}>{t("Next")}</button>
  </div>;
}

export default function FoldCourse({ vault, initialFolder, files, documents, inventoryIncomplete, close, open }: {
  vault: string; initialFolder: string; files: FileEntry[]; documents: DocumentRecord[]; inventoryIncomplete: boolean;
  close(): void; open(file: FileEntry, line: number, source?: string): Promise<boolean>;
}) {
  const [selected, setSelected] = useState(initialFolder), [revision, rebuild] = useState(0);
  const directories = useMemo(() => files.filter(file => file.isDirectory === "true").map(relativeOf), [files]);
  const folder = directories.includes(selected) ? selected : "";
  const notes = useMemo(() => courseNotes(files, folder), [files, folder]);
  const names = useMemo(() => new Map(notes.map(file => [relativeOf(file), file])), [notes]);
  const drafts = useRef(documents);
  useLayoutEffect(() => { drafts.current = documents; }, [documents]);
  const [result, setResult] = useState<{ notes: FileEntry[]; revision: number; folds: Map<string, CourseNote> }>();
  const [progress, setProgress] = useState(0), [recall, setRecall] = useState<(RecallResult & { names: typeof names; revision: number })>();
  const [page, setPage] = useState(0), [weakPage, setWeakPage] = useState(0), [openError, setOpenError] = useState(false);
  const opening = useRef(false);
  const [request, setRequest] = useState({ notes, revision, vault });
  if (request.notes !== notes || request.revision !== revision || request.vault !== vault) {
    setRequest({ notes, revision, vault });
    setPage(0); setWeakPage(0); setProgress(0); setOpenError(false);
  }

  useEffect(() => {
    if (!notes.length) return;
    let live = true, cursor = 0, worker: Worker;
    const folds = new Map<string, CourseNote>();
    const byPath = new Map(drafts.current.map(record => [record.path, record.content]));
    const finish = () => {
      live = false;
      worker?.terminate();
      setResult({ notes, revision, folds });
    };
    const step = async () => {
      if (cursor >= notes.length) { finish(); return; }
      const batch = notes.slice(cursor, cursor + 2), input = [], fromDisk = [];
      cursor += batch.length;
      for (const file of batch) {
        const relative = relativeOf(file), content = byPath.get(file.path);
        if (content === undefined) fromDisk.push(relative);
        else input.push({ relative, content });
      }
      if (fromDisk.length) {
        try { input.push(...await host.readNotes!(fromDisk, vault)); }
        catch { /* Missing reads stay visible as unavailable rows. */ }
      }
      if (live) {
        try { worker.postMessage(input); }
        catch { finish(); }
      }
    };
    try {
      worker = new CourseWorker();
      worker.onmessage = ({ data }: MessageEvent<NoteResult[]>) => {
        for (const { relative, fold } of data) if (fold) folds.set(relative, fold);
        if (cursor % pageSize === 0 && cursor < notes.length) setProgress(cursor);
        void step();
      };
      worker.onerror = finish;
      worker.onmessageerror = finish;
      void step();
    } catch { finish(); }
    return () => { live = false; worker?.terminate(); };
  }, [notes, revision, vault]);

  useEffect(() => {
    if (!names.size) return;
    let live = true;
    void host.courseRecall!(vault, [...names.keys()]).then(
      value => { if (live) setRecall({ ...value, names, revision }); },
      () => { if (live) setRecall({ cards: [], incomplete: true, names, revision }); },
    );
    return () => { live = false; };
  }, [names, revision, vault]);

  const folds = result?.notes === notes && result.revision === revision ? result.folds : undefined;
  const reviewed = recall?.names === names && recall.revision === revision ? recall : undefined;
  const notePage = Math.min(page, Math.max(0, Math.ceil(notes.length / pageSize) - 1));
  const cardPage = Math.min(weakPage, Math.max(0, Math.ceil((reviewed?.cards.length ?? 0) / pageSize) - 1));

  function sourceLink(relative: string, line: number, body: ReactNode, source?: string) {
    const target = names.get(relative);
    return <a className="fold-estudio-trigger" href={`omarkie://open?${new URLSearchParams({ note: relative, line: String(line) })}`}
      onClick={async event => {
        event.preventDefault();
        if (opening.current) return;
        opening.current = true;
        setOpenError(false);
        try { if (!target || !await open(target, line, source)) setOpenError(true); }
        catch { setOpenError(true); }
        finally { opening.current = false; }
      }}>{body}</a>;
  }

  const title = t("Fold a whole course");
  return <Dialog title={title} close={close}>
    <div className="fold-course">
      <div className="fold-estudio-head">
        <label>{t("Course folder")}
          <select value={folder} onChange={event => setSelected(event.target.value)}>
            <option value="">{vault.split(/[\\/]/).filter(Boolean).at(-1) ?? vault}</option>
            {directories.map(directory => <option key={directory}>{directory}</option>)}
          </select>
        </label>
        <div className="fold-estudio-tools"><button type="button" onClick={() => rebuild(value => value + 1)}>{t("Rebuild sheet")}</button></div>
      </div>
      {inventoryIncomplete && <p role="status">{t("The folder scan could not include every note.")}</p>}
      {openError && <p role="alert">{t("The file no longer exists.")}</p>}
      {!notes.length ? <p role="status">{t("No Markdown notes in this folder.")}</p> : <>
        {!folds ? <p role="status">{t("Folding notes: {{done}} / {{count}}", { done: Math.min(progress, notes.length), count: notes.length })}</p> :
          <section className="fold-estudio-block" aria-label={t("High yield")}>
            <h3>{t("High yield")}</h3>
            <p className="fold-course-meta" role="status">{t("Notes folded: {{done}} / {{count}}", { done: folds.size, count: notes.length })}</p>
            <div className="fold-estudio-table"><table><thead><tr><th scope="col">{t("Source note")}</th><th scope="col">{t("Source excerpts")}</th></tr></thead>
              <tbody>{notes.slice(notePage * pageSize, (notePage + 1) * pageSize).map(file => {
                const relative = relativeOf(file), note = folds.get(relative);
                return <tr key={relative}>
                  <th scope="row">{sourceLink(relative, note?.line ?? 1, <>{note?.title || file.name}<small>{relative}</small></>)}</th>
                  <td>{note?.cells.length ? note.cells.map(cell => <div key={cell.line}>
                    {sourceLink(relative, cell.line, <>{cell.section && <small>{cell.section}</small>}{cell.kind === "excerpt" ? plain(cell.text) : t(cellLabel[cell.kind])}</>)}
                  </div>) : sourceLink(relative, 1, t(note ? "No excerpts in this note." : "Note unavailable"))}</td>
                </tr>;
              })}</tbody>
            </table></div>
            <Pages page={notePage} count={notes.length} change={setPage} />
          </section>}
        <section className="fold-estudio-block" aria-label={t("Weak spots")}>
          <h3><Bolt />{t("Weak spots")}</h3>
          {!reviewed ? <p role="status">{t("Reading card reviews…")}</p> : <>
            {reviewed.incomplete && <p role="alert">{t("Some card reviews could not be read.")}</p>}
            {reviewed.cards.length ? <>
              <ul className="fold-course-cards">{reviewed.cards.slice(cardPage * pageSize, (cardPage + 1) * pageSize).map(card => <li key={card.id}>
                {sourceLink(card.note, card.line ?? 1, <>
                  <strong>{plain(card.front)}</strong><span>{plain(card.back)}</span>
                  <small>{card.note} · {t("Forgot {{count}} times in review", { count: card.misses })}</small>
                </>, card.source)}
              </li>)}</ul>
              <Pages page={cardPage} count={reviewed.cards.length} change={setWeakPage} />
            </> : !reviewed.incomplete && <p>{t("No missed card reviews in this folder.")}</p>}
          </>}
        </section>
      </>}
    </div>
  </Dialog>;
}
