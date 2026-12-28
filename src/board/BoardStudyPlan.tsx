import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { getViewportForBounds, useReactFlow } from "@xyflow/react";
import { X } from "lucide-react";
import type { JsonCanvas } from "../../shared/json-canvas.mjs";
import { quoteWords, type PlanItem } from "../../shared/study-plan.mjs";
import type { FoldStudyCard } from "../components/fold/estudio-study";
import { glassCall } from "../components/SrsPanel";
import { host } from "../host";
import { t } from "../i18n";
import type { CanvasNote, FileEntry } from "../types";
import type { NoteText } from "./board-notes";
import { acceptsOn, isCard, lostQuote, noteCards, notesOf, putOnBoard, queueCard } from "./study-plan-board";
import "./board-study-plan.css";

const StudyPlanPanel = lazy(() => import("../components/StudyPlanPanel"));

/** What the board needs from the app to plan. saveNotes keeps its identity between renders. */
export interface StudyPlanTools { files: FileEntry[]; saveNotes(notes: string[]): Promise<void>; openStudyPlan(): void }
interface Queued { note: string; card: FoldStudyCard }
// held: the board was read again from disk, so its Undo no longer reaches this accept.
interface Accept { id: string; items: readonly PlanItem[]; queued: Queued[]; applied: boolean; held: boolean }

// Narrower than this beside the panel, a board in pixels shows no card worth moving to.
const leastView = 240;
const lost = (note: string, quote: string) => new Error(t("“{{quote}}” is no longer in {{note}}. Reject it, or plan again.", { quote: quoteWords(quote), note }));

/**
 * The AI study plan beside the board. One accept is one step of the board's own Undo: the step carries the accept's id, and
 * the review cards made with it follow that id out of the queue and back in. It stays mounted while closed, so Undo still
 * reaches the cards then.
 */
export function BoardStudyPlan({ vault, folder, tools, history, board, commit, say, open, hidden, close, leaveFor }: {
  vault: string; folder: string; tools: StudyPlanTools;
  history: { canvas: JsonCanvas; past: readonly JsonCanvas[]; future: readonly JsonCanvas[] };
  /** The board as it is now, before the next render. */
  board: { readonly current: { canvas: JsonCanvas } };
  commit(change: (current: JsonCanvas) => JsonCanvas): void;
  say(message: string): void; open: boolean; hidden: boolean; close(): void; leaveFor(then: () => void): void;
}) {
  const accepts = useRef<Accept[]>([]), turn = useRef<Promise<unknown>>(Promise.resolve());
  const [accepted, setAccepted] = useState<ReadonlySet<PlanItem>>(new Set());
  const publish = useCallback(() => setAccepted(new Set(accepts.current.flatMap(entry => entry.applied ? entry.items : []))), []);
  // Accepts, undos and redos reach the queue in the order they were pressed.
  const inTurn = useCallback(<T,>(job: () => Promise<T>) => {
    const next = turn.current.then(job);
    turn.current = next.catch(() => {});
    return next;
  }, []);
  const review = useCallback(async (queued: readonly Queued[], suspended: boolean) => {
    for (const { note, card } of queued) await glassCall({ action: "srs-card", note, expectedVault: vault, ...(suspended ? { magnet: card.magnet } : card), suspended });
    if (queued.length) window.dispatchEvent(new CustomEvent("omarkie:study-changed"));
  }, [vault]);

  // The panel covers the board's right side, so what an accept brought in moves to the part still in view.
  const aside = useRef<HTMLElement>(null), flow = useReactFlow();
  const show = useCallback((items: readonly PlanItem[]) => {
    const cards = noteCards(board.current.canvas, items), panel = aside.current, area = panel?.parentElement?.getBoundingClientRect(), box = panel?.getBoundingClientRect();
    if (!cards.length || !area || !box || box.left - area.left < leastView) return;
    const left = Math.min(...cards.map(card => card.x)), top = Math.min(...cards.map(card => card.y));
    const bounds = { x: left, y: top, width: Math.max(...cards.map(card => card.x + card.width)) - left, height: Math.max(...cards.map(card => card.y + card.height)) - top };
    // From the board's own places: fitView passes over a card it has not measured yet, and these are new.
    void flow.setViewport(getViewportForBounds(bounds, area.width, area.height, 0.1, 1,
      { left: 24, right: area.right - box.left + 24, top: box.top - area.top + 8, bottom: area.bottom - box.bottom + 8 }), { duration: 200 });
  }, [board, flow]);

  const accept = useCallback((items: PlanItem[]) => inTurn(async () => {
    const notes: NoteText[] = [];
    for (const file of notesOf(items)) {
      const note = await host.canvas!({ action: "note", file }) as CanvasNote;
      if (note.missing || note.text === undefined) throw new Error(t("{{note}} no longer exists. Reject what comes from it, or plan again.", { note: file }));
      notes.push({ file, text: note.text });
    }
    const texts = new Map(notes.map(({ file, text }) => [file, text])), gone = lostQuote(items, texts);
    if (gone) throw lost(gone.note, gone.quote);
    const cards = items.filter(isCard).map(item => {
      const card = queueCard(item, texts.get(item.note)!);
      if (!card) throw lost(item.note, item.quote);
      return { note: item.note, card };
    });
    // Only a card this accept brought in goes out again with it: one already in review stays.
    const queued: Queued[] = [];
    try {
      for (const entry of cards) {
        const reply = await glassCall({ action: "srs-card", note: entry.note, expectedVault: vault, ...entry.card, suspended: false }) as { created?: boolean; resumed?: boolean };
        if (reply.created || reply.resumed) queued.push(entry);
      }
      const id = crypto.randomUUID(), record: Accept = { id, items, queued, applied: true, held: false };
      let failure: unknown;
      accepts.current.push(record);
      commit(current => { try { return putOnBoard(current, id, items, notes); } catch (problem) { failure = problem; return current; } });
      if (!acceptsOn(board.current.canvas).includes(id)) {
        accepts.current = accepts.current.filter(entry => entry !== record);
        throw failure instanceof Error ? new Error(t(failure.message)) : new Error(t("The board could not be changed. Nothing was accepted."));
      }
    } catch (failure) {
      await review(queued, true);
      throw failure;
    }
    publish();
    show(items);
    if (queued.length) window.dispatchEvent(new CustomEvent("omarkie:study-changed"));
  }), [board, commit, inTurn, publish, review, show, vault]);

  useEffect(() => {
    const now = acceptsOn(history.canvas), fresh = !history.past.length && !history.future.length;
    let changed = false;
    accepts.current = accepts.current.map(entry => {
      const applied = now.includes(entry.id), held = entry.held || (fresh && !applied && entry.applied);
      if (held || entry.applied === applied) return { ...entry, held };
      changed = true;
      void inTurn(() => review(entry.queued, !applied)).catch((failure: Error) => say(failure.message));
      return { ...entry, applied };
    });
    if (changed) publish();
  }, [history, inTurn, publish, review, say]);

  // The board's tools wrap to more rows in a narrow window or a longer language: the panel stands between them, and keeps at
  // least half the height.
  useLayoutEffect(() => {
    const panel = aside.current, area = panel?.parentElement;
    const tools = area && [".canvas-toolbar", ".canvas-powers"].map(selector => area.querySelector(selector));
    if (!panel || !tools) return;
    const place = () => {
      const around = area.getBoundingClientRect(), [top, bottom] = tools.map(tool => tool?.getBoundingClientRect());
      const room = (size: number) => `${Math.min(around.height / 4, size) + 8}px`;
      if (top) panel.style.top = room(top.bottom - around.top);
      if (bottom) panel.style.bottom = room(around.bottom - bottom.top);
    };
    const watch = new ResizeObserver(place);
    for (const element of [area, ...tools]) if (element) watch.observe(element);
    place();
    return () => watch.disconnect();
  }, [open, hidden]);

  // The board's own keys stay out of the panel, except Undo and Redo.
  const keys = (event: KeyboardEvent) => {
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); }
    else if (event.key !== "Tab" && !((event.ctrlKey || event.metaKey) && /^[zy]$/i.test(event.key))) event.stopPropagation();
  };
  return open && <aside ref={aside} className="board-plan" aria-label={t("AI study plan")} hidden={hidden} onKeyDown={keys}>
    <header><h2>{t("AI study plan")}</h2><button type="button" aria-label={t("Close AI study plan")} onClick={close}><X size={14} aria-hidden="true" /></button></header>
    <Suspense fallback={null}><StudyPlanPanel vault={vault} initialFolder={folder} files={tools.files} saveNotes={tools.saveNotes} accept={accept} accepted={accepted} openStudyPlan={() => leaveFor(tools.openStudyPlan)} /></Suspense>
  </aside>;
}
