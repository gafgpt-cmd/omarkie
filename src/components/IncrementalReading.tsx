import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Paperclip } from "lucide-react";
import { captureAnchor, contextWidth } from "../../shared/anchor-core.mjs";
import { sha256 } from "../../shared/fold-units.mjs";
import {
  localReadingDay, readingBookmark, readingCloze, readingPassage, readingRaw, readingResume, readingSelection, readingSpans, readingSpanStep, readingView,
  type PassageSelection, type ReadingCloze, type ReadingProgress,
} from "../../shared/incremental-reading.mjs";
import type { ReadingContext } from "../editor/MarkdownEditor";
import { clipFromMagnet, type ClipPage } from "../glass/clip-model";
import type { GlassMagnet } from "../glass/glass-model";
import { language, t } from "../i18n";
import { Dialog } from "./Dialog";
import "./incremental-reading.css";

interface Progress { current: ReadingProgress | null; canUndo: boolean }
interface Card { magnet: string; source: string; front: string; back: string }
interface ReadingState extends Progress { cards: Card[] }
interface Clips { clips: ClipPage[]; trashed: Set<string>; locked: boolean }
const extractId = /^reading-[a-f0-9]{32}$/u;
const sourceOf = (id: string) => `reading:${id}`;

async function glass<T>(note: string, action: string, fields?: Record<string, unknown>, vault?: string | null): Promise<T> {
  const reply = await window.desktop?.glass?.({ note, ...(vault ? { vault } : {}), action, ...fields });
  if (!reply?.ok) throw new Error(reply?.error || t("Reading storage is unavailable."));
  return reply.value as T;
}

function clipAnchor(snapshot: ReadingContext, at: number, quote: string) {
  const { nodes, headings, text } = snapshot;
  let low = 0, high = nodes.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (nodes[mid].from <= at) low = mid + 1; else high = mid;
  }
  const index = low - 1;
  const node = nodes[index];
  if (!node || node.to <= at) return null;
  const path: typeof headings[number][] = [];
  for (const heading of headings) {
    if (heading.line > node.line) break;
    while (path.length && path.at(-1)!.level >= heading.level) path.pop();
    path.push(heading);
  }
  const block = { block: node.source, line: node.line, from: at, kind: node.kind,
    headings: path.slice(-12).map(heading => heading.text.slice(0, 512).toWellFormed()),
    percent: node.from / text.length, prefix: text.slice(Math.max(0, node.from - contextWidth), node.from),
    suffix: text.slice(node.to, node.to + contextWidth) };
  const neighbours = nodes.slice(Math.max(0, index - 1), index + 2).map(item =>
    item === node ? block : { block: item.source, line: item.line, headings: [] });
  const anchor = captureAnchor(block, neighbours);
  anchor.landmarks = anchor.landmarks.filter(mark =>
    (mark.kind !== "neighbours" || neighbours.length > 1) && (mark.kind !== "quote" || node.source.length <= 262_144));
  return { anchor, source: { element: node.id, line: node.line, kind: node.kind }, title: quote.split("\n", 1)[0].slice(0, 80).toWellFormed() };
}

function range(field: HTMLTextAreaElement, action: (from: number, to: number) => void) {
  action(field.selectionStart, field.selectionEnd);
}

function selectionKeys(event: KeyboardEvent<HTMLTextAreaElement>, spans: ReturnType<typeof readingSpans>, select: (from: number, to: number) => void) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return false;
  const step = event.key === "Home" ? "first" : event.key === "End" ? "last"
    : event.key === "ArrowUp" || event.key === "ArrowLeft" ? -1
    : event.key === "ArrowDown" || event.key === "ArrowRight" ? 1 : null;
  if (step === null) return false;
  event.preventDefault();
  const field = event.currentTarget;
  const span = readingSpanStep(spans, field.selectionStart, field.selectionEnd, field.selectionDirection === "backward", step, event.shiftKey);
  if (span) {
    field.setSelectionRange(span.from, span.to, span.backward ? "backward" : "forward");
    select(span.from, span.to);
  }
  return true;
}

export default function IncrementalReading({ note, vault, snapshot, saved, currentText, close }: {
  note: string; vault?: string | null; snapshot: ReadingContext; saved: boolean; currentText(): string | undefined; close(): void;
}) {
  const [progress, setProgress] = useState<Progress>();
  const [cards, setCards] = useState<Card[]>([]);
  const [clips, setClips] = useState<Clips>({ clips: [], trashed: new Set(), locked: false });
  const [selected, setSelected] = useState("");
  const [removed, setRemoved] = useState<ClipPage>();
  const [extract, setExtract] = useState<PassageSelection | null>(null);
  const [choice, setChoice] = useState<ReadingCloze | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [day, setDay] = useState(localReadingDay);
  const [reload, setReload] = useState(0);
  const writing = useRef(false);
  const passageInput = useRef<HTMLTextAreaElement>(null);
  const answerInput = useRef<HTMLTextAreaElement>(null);
  const focusAnswer = useRef(false);
  const resume = useMemo(() => progress ? readingResume(snapshot.text, progress.current?.bookmark) : null, [snapshot, progress]);
  const passage = useMemo(() => resume === null ? null : readingPassage(snapshot.text, resume), [snapshot, resume]);
  const done = !!progress?.current && progress.current.day >= day;
  const clip = clips.clips.find(item => item.id === selected);
  const passageGuide = useId(), answerGuide = useId();
  const view = useMemo(() => passage ? readingView(passage.text) : null, [passage]);
  const sentences = useMemo(() => view ? readingSpans(view.text, language, "sentence") : [], [view]);
  const words = useMemo(() => clip ? readingSpans(clip.text, language, "word") : [], [clip]);
  const scheduled = clip ? cards.filter(card => card.source === sourceOf(clip.id)) : [];
  const already = scheduled.some(card => card.front === choice?.front && card.back === choice.back);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const list = await glass<{ magnets?: GlassMagnet[]; trash?: GlassMagnet[]; layers?: { notes?: { locked?: boolean } } }>(note, "list", undefined, vault);
        const state = await glass<ReadingState>(note, "reading-state", undefined, vault);
        if (!active) return;
        const extracts = (list.magnets ?? []).flatMap(item => {
          const clip = extractId.test(item.id) && clipFromMagnet(item);
          return clip ? [clip] : [];
        });
        const trashed = new Set((list.trash ?? []).filter(item => extractId.test(item.id)).map(item => item.id));
        setClips({ clips: extracts, trashed, locked: list.layers?.notes?.locked === true });
        setCards(state.cards);
        setProgress(state);
      } catch (failure) { if (active) setError(t((failure as Error).message)); }
    })();
    return () => { active = false; };
  }, [note, vault, reload]);

  useEffect(() => {
    const midnight = new Date();
    midnight.setHours(24, 0, 0, 0);
    const timer = window.setTimeout(() => setDay(localReadingDay()), midnight.getTime() - Date.now() + 50);
    return () => window.clearTimeout(timer);
  }, [day]);

  const pending = progress === undefined;
  useEffect(() => {
    if (!pending) passageInput.current?.focus({ preventScroll: true });
  }, [pending]);

  useEffect(() => {
    if (selected && focusAnswer.current) {
      focusAnswer.current = false;
      answerInput.current?.focus();
    }
  }, [selected]);

  function run(work: () => Promise<void>) {
    if (writing.current) return;
    writing.current = true;
    setBusy(true); setError("");
    void work().catch((failure: Error) => setError(t(failure.message))).finally(() => {
      writing.current = false;
      setBusy(false);
    });
  }

  function requireSource() {
    if (!saved || currentText() !== snapshot.text) throw new Error(t("Save the note and reopen reading to use the latest text."));
  }

  function update(fields: Record<string, unknown>, verify = false) {
    run(async () => {
      if (verify) requireSource();
      setProgress(await glass<Progress>(note, "reading-set", fields, vault));
      setExtract(null);
    });
  }

  function saveExtract(openCloze: boolean) {
    if (!passage || !view || !extract) return;
    run(async () => {
      requireSource();
      // The clip keeps the source text under the selection, so it still finds its place in the note.
      const raw = readingRaw(view, passage.text, extract.from, extract.to), at = passage.from + raw.from, text = passage.text.slice(raw.from, raw.to);
      const placement = clipAnchor(snapshot, at, text);
      if (!placement) throw new Error(t("Select text within a source paragraph."));
      const id = `reading-${sha256(JSON.stringify([at, text])).slice(0, 32)}`;
      if (!clips.clips.some(item => item.id === id)) {
        const result = clips.trashed.has(id) ? await glass<{ magnet?: GlassMagnet }>(note, "restore", { magnet: id }, vault)
          : await glass<{ magnet?: GlassMagnet }>(note, "add", { magnet: id,
            fields: { ...placement, source: { ...placement.source, path: note }, kind: "clip", text, x: 12, y: 12, folded: true } }, vault);
        const next = result.magnet && clipFromMagnet(result.magnet);
        if (!next) throw new Error(t("Reading storage is unavailable."));
        setClips(current => ({ ...current, clips: [next, ...current.clips] }));
        if (removed?.id === id) setRemoved(undefined);
      }
      if (openCloze) {
        if (selected === id) answerInput.current?.focus();
        else focusAnswer.current = true;
      }
      setSelected(id); setChoice(null);
    });
  }

  function schedule() {
    if (!clip || !choice || already) return;
    const source = sourceOf(clip.id);
    const magnet = `ir-card-${sha256(JSON.stringify([source, choice.front, choice.back])).slice(0, 32)}`;
    const card = { ...choice, source, magnet };
    run(async () => {
      await glass(note, "srs-card", { ...card, suspended: false }, vault);
      window.dispatchEvent(new CustomEvent("omarkie:study-changed"));
      setCards(current => [...current.filter(item => item.magnet !== magnet), card]);
      setChoice(null);
    });
  }

  function passageKeys(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (!passage) return;
    if (view && selectionKeys(event, sentences, (from, to) => setExtract(readingSelection(view.text, from, to)))) return;
    if (event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing || event.repeat) return;
    const cloze = event.key.toLowerCase() === "c";
    if (!cloze && event.key !== "Enter") return;
    event.preventDefault();
    if (saved && !clips.locked) saveExtract(cloze);
  }

  function unschedule(card: Card) {
    run(async () => {
      await glass(note, "srs-card", { magnet: card.magnet, suspended: true }, vault);
      window.dispatchEvent(new CustomEvent("omarkie:study-changed"));
      setCards(current => current.filter(item => item.magnet !== card.magnet));
    });
  }

  return <Dialog title={t("Incremental reading")} help="incremental" close={() => { if (!writing.current) close(); }}>
    <div className="incremental-reading" data-incremental-reading aria-busy={busy || undefined}>
      {error && <p className="field-error" role="alert">{error}</p>}
      {!progress ? <div role="status">{error ? <button type="button" onClick={() => { setError(""); setReload(value => value + 1); }}>{t("Retry")}</button> : t("正在加载")}</div> : <>
        <div className="reading-progress">
          <progress aria-label={t("Reading progress")} value={resume ?? 0} max={snapshot.text.length || 1} />
        </div>
        {resume === null ? <p role="status">{t("The saved passage moved or changed. Restart reading from the beginning.")}</p>
          : !passage ? <p role="status">{progress.current ? t("You reached the end of this note.") : t("This note has no text to read.")}</p>
          : done ? <p role="status">{t("Today's passage is complete. Come back tomorrow.")}</p>
          : <>
            <label>
              <strong>{t("Today's passage")}</strong>
              <textarea ref={passageInput} rows={11} readOnly spellCheck={false} value={view?.text ?? ""} dir="auto"
                aria-describedby={passageGuide} onKeyDown={passageKeys}
                onSelect={event => range(event.currentTarget, (from, to) => setExtract(readingSelection(view?.text ?? "", from, to)))} />
            </label>
            <p id={passageGuide} className="dialog-note">{t("Select text to keep as a Glass clip.")} {t("Arrows select a sentence. Shift extends. Enter extracts. C opens cloze.")}</p>
            <p className="reading-announcement" role="status" dir="auto">{extract?.text}</p>
            {clips.locked && <p className="dialog-note">{t("The notes layer is locked.")}</p>}
            <div className="dialog-actions">
              <button type="button" disabled={!saved || !extract || busy || clips.locked} onClick={() => saveExtract(true)}><Paperclip size={14} />{t("Extract to Glass")}</button>
              <button type="button" className="primary-button" disabled={!saved || busy}
                onClick={() => update({ bookmark: readingBookmark(snapshot.text, passage.next) }, true)}>{t("Finish today's passage")}</button>
            </div>
          </>}
        {progress.current && (resume === null || !passage) && <div className="study-actions">
          <button type="button" disabled={!saved || busy} onClick={() => update({ bookmark: null })}>{t("Start over")}</button>
        </div>}
        {progress.canUndo && <div className="study-actions">
          <button type="button" disabled={!saved || busy} onClick={() => update({ undo: true })}>{t("Undo reading progress")}</button>
        </div>}
        {!saved && <p className="dialog-note">{t("Save the note and reopen reading to use the latest text.")}</p>}
        {clips.clips.length > 0 && <section className="reading-extracts">
          <label>{t("Glass extracts")}
            <select value={selected} onChange={event => { setSelected(event.target.value); setChoice(null); }}>
              <option value="">{t("Choose an extract")}</option>
              {clips.clips.map(item => <option key={item.id} value={item.id}>{item.title || item.text.slice(0, 80)}</option>)}
            </select>
          </label>
          {clip && <>
            <label>
              {t("Select the answer to hide")}
              <textarea key={clip.id} rows={4} ref={answerInput} readOnly spellCheck={false} value={clip.text} dir="auto"
                aria-describedby={answerGuide}
                onKeyDown={event => selectionKeys(event, words, (from, to) => setChoice(readingCloze(clip.text, from, to)))}
                onSelect={event => range(event.currentTarget, (from, to) => setChoice(readingCloze(clip.text, from, to)))} />
            </label>
            <p id={answerGuide} className="dialog-note">{t("Arrows select a word. Shift extends.")}</p>
            <p className="reading-announcement" role="status" dir="auto">{choice?.back}</p>
            {choice && <div className="reading-cloze">
              <strong>{t("Cloze preview")}</strong><p dir="auto">{choice.front}</p>
              <strong>{t("答案")}</strong><p dir="auto">{choice.back}</p>
            </div>}
            <div className="dialog-actions">
              {!scheduled.length && <button type="button" disabled={busy || clips.locked} onClick={() => run(async () => {
                await glass(note, "delete", { magnet: clip.id }, vault);
                setClips(current => ({ ...current, trashed: new Set([...current.trashed, clip.id]), clips: current.clips.filter(item => item.id !== clip.id) }));
                setSelected(""); setChoice(null); setRemoved(clip);
              })}>{t("Remove extract")}</button>}
              <button type="button" className="primary-button" disabled={!choice || already || busy} onClick={schedule}>{t("Schedule cloze")}</button>
            </div>
            {scheduled.length > 0 && <ul className="reading-scheduled" aria-label={t("Scheduled clozes")}>
              {scheduled.map(card => <li key={card.magnet}><span dir="auto">{card.front}</span><button type="button" disabled={busy}
                onClick={() => unschedule(card)}>{t("Unschedule")}</button></li>)}
            </ul>}
          </>}
        </section>}
        {removed && <div className="study-actions">
          <button type="button" disabled={busy || clips.locked} onClick={() => run(async () => {
            await glass(note, "restore", { magnet: removed.id }, vault);
            setClips(current => ({ ...current, clips: [removed, ...current.clips] }));
            focusAnswer.current = true;
            setSelected(removed.id); setRemoved(undefined);
          })}>{t("Undo extract removal")}</button>
        </div>}
      </>}
    </div>
  </Dialog>;
}
