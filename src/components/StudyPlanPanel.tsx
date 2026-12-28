import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Check, NotebookTabs, X } from "lucide-react";
import { courseNotes } from "../../shared/fold-course.mjs";
import { decide, quoteWords, type PlanAction, type PlanItem, type StudyPlan } from "../../shared/study-plan.mjs";
import { host } from "../host";
import { t } from "../i18n";
import type { FileEntry, StudyPlanPicks, StudyPlanProgress, StudyPlanResult } from "../types";
import { CardAnswer } from "./CardAnswer";
import "./study-plan-panel.css";

type NoteState = { state: "waiting" | "reading" | "read" | "unread"; part: number; parts: number };
type Step = { at: "pick" } | { at: "read"; program: string } | { at: "review"; plan: StudyPlan; ai: boolean; unread: string[]; dropped: number };
const relativeOf = (file: FileEntry) => file.relative.replaceAll("\\", "/");
const nameOf = (note: string) => note.split("/").at(-1)!.replace(/\.(?:md|markdown|mdown)$/i, "");
const folderOf = (note: string) => note.split("/").slice(0, -1).join("/");
const piecesOf = (plan: StudyPlan): PlanItem[] => [plan.order, ...plan.links, ...plan.cards];
const waiting: NoteState = { state: "waiting", part: 1, parts: 1 };

/**
 * The three steps of the AI study plan. Nothing leaves before Send, and nothing is kept before Accept: `accept` writes the
 * pieces of one press, so one Undo can take them back together.
 */
export default function StudyPlanPanel({ vault, initialFolder, files, saveNotes, accept, accepted, openStudyPlan }: {
  vault: string; initialFolder: string; files: FileEntry[];
  /** Writes unsaved edits of the picked notes to disk, where the plan reads them. */
  saveNotes(notes: string[]): Promise<void>;
  accept(items: PlanItem[]): Promise<void>;
  /** What stands accepted now: an Undo takes pieces out again, and they wait for a choice once more. */
  accepted: ReadonlySet<PlanItem>; openStudyPlan(): void;
}) {
  const [folder, setFolder] = useState(initialFolder), [picks, setPicks] = useState<ReadonlySet<string>>(new Set());
  const [counted, setCounted] = useState<{ picked: string[]; value: StudyPlanPicks }>(), [programId, setProgramId] = useState("");
  const [step, setStep] = useState<Step>({ at: "pick" }), [states, setStates] = useState<Record<string, NoteState>>({}), [linking, setLinking] = useState(false);
  const [rejected, setRejected] = useState<ReadonlySet<PlanItem>>(new Set()), [saving, setSaving] = useState(false), [making, setMaking] = useState(false), [error, setError] = useState("");
  const [said, setSaid] = useState<{ words: string; items: readonly PlanItem[] }>();
  const run = useRef<string | null>(null), root = useRef<HTMLDivElement>(null), pressed = useRef("");

  const directories = useMemo(() => files.filter(file => file.isDirectory === "true").map(relativeOf), [files]);
  const shownFolder = directories.includes(folder) ? folder : "";
  // The app scans the folder every few seconds and hands over a new list each time: only another set of names is a change,
  // or every scan would count again and take Send away meanwhile. Send itself refuses a note whose text changed.
  const names = courseNotes(files, shownFolder).map(relativeOf).join("\0");
  const notes = useMemo(() => names ? names.split("\0") : [], [names]);
  const picked = useMemo(() => notes.filter(note => picks.has(note)), [notes, picks]);

  // A count belongs to the picks it was made for: until it arrives, Send stays off and the old numbers are not shown.
  const [recount, setRecount] = useState(0);
  useEffect(() => {
    if (!picked.length || step.at !== "pick") return;
    let live = true;
    const timer = window.setTimeout(() => void (async () => {
      try {
        await saveNotes(picked);
        const value = await host.studyPlanGet!({ vault, notes: picked });
        if (live) setCounted({ picked, value });
      } catch (failure) { if (live) setError((failure as Error).message); }
    })(), 150);
    return () => { live = false; window.clearTimeout(timer); };
  }, [picked, recount, saveNotes, step.at, vault]);
  const ready = counted?.picked === picked && picked.length > 0 ? counted.value : undefined;

  useEffect(() => host.onStudyPlanProgress?.((event: StudyPlanProgress) => {
    if (event.id !== run.current) return;
    if (event.stage === "links") { setLinking(true); return; }
    setStates(before => ({ ...before, [event.note]: event.state === "reading" ? { state: "reading", part: event.part, parts: event.parts } : { ...waiting, state: event.state } }));
  }), []);
  // Closing the panel stops the program: its answer would have nowhere to go.
  useEffect(() => () => { if (run.current) void host.studyPlanCancel?.({ id: run.current }); }, []);
  // The pressed button leaves with its choice: the next one takes its place, so the keyboard and Undo go on from here.
  useEffect(() => {
    // The board takes a lost focus too, so it may already hold it.
    if (step.at !== "review" || saving) return;
    const held = document.activeElement;
    if (held && !held.contains(root.current)) {
      // A quick refusal comes before the browser takes focus off the disabled button, and its message can cover that button.
      if (root.current?.contains(held)) held.scrollIntoView({ block: "nearest" });
      return;
    }
    const items = [...root.current?.querySelectorAll<HTMLElement>("[data-plan-item]") ?? []], at = Math.max(0, items.findIndex(item => item.dataset.planItem === pressed.current));
    const next = [...items.slice(at), ...items.slice(0, at)].flatMap(item => item.querySelector<HTMLElement>(".ai-plan-choice button") ?? [])[0];
    (next ?? root.current?.querySelector<HTMLElement>("footer button"))?.focus();
  }, [accepted, rejected, saving, step.at]);
  useEffect(() => { root.current?.querySelector<HTMLElement>("[data-plan-step]")?.focus({ preventScroll: true }); }, [step.at]);

  const programs = ready?.programs ?? [], program = programs.find(entry => entry.id === programId) ?? programs[0];
  const found = ready?.notes.flatMap(note => note.missing ? [] : [note]) ?? [];
  const characters = found.reduce((sum, note) => sum + note.characters, 0), whole = found.length === picked.length;
  // One request for each part, and a last one for order and links once there are two notes to compare.
  const requests = found.reduce((sum, note) => sum + note.requests, 0) + (found.length > 1 ? 1 : 0);
  const sendable = !!ready && whole && !!program && !ready.neverOnline && characters > 0;

  function pick(next: Iterable<string>) { setError(""); setPicks(new Set(next)); }
  function back(failure: unknown) { setError((failure as Error).message); setStep({ at: "pick" }); setRecount(value => value + 1); }
  function show({ plan, unread, dropped }: StudyPlanResult, ai: boolean) { setRejected(new Set()); setSaid(undefined); setStep({ at: "review", plan, ai, unread, dropped }); }

  async function send() {
    if (!sendable || making || run.current) return;
    const id = run.current = crypto.randomUUID();
    setError(""); setStates({}); setLinking(false); setStep({ at: "read", program: program.label });
    try {
      const result = await host.studyPlanRun!({ id, vault, program: program.id, notes: picked, hashes: found.map(note => note.hash) });
      show(result, true);
    } catch (failure) { back(failure); }
    finally { run.current = null; }
  }
  async function local() {
    if (making || run.current) return;
    setError(""); setMaking(true);
    try { await saveNotes(picked); show(await host.studyPlanLocal!({ vault, notes: picked }), false); }
    catch (failure) { back(failure); }
    finally { setMaking(false); }
  }
  // Two picked notes can share a name, and only their folders tell them apart.
  const vaultName = vault.split(/[\\/]/).filter(Boolean).at(-1) ?? vault;
  const called = (note: string) => picked.some(other => other !== note && nameOf(other) === nameOf(note)) ? `${nameOf(note)} (${folderOf(note) || vaultName})` : nameOf(note);
  const decisions = (plan: StudyPlan) => Object.fromEntries(piecesOf(plan).filter(item => accepted.has(item) || rejected.has(item))
    .map((item): [string, "accepted" | "rejected"] => [item.id, accepted.has(item) ? "accepted" : "rejected"]));
  async function press(plan: StudyPlan, action: PlanAction) {
    if (saving) return;
    const before = decisions(plan), next = decide(plan, before, action);
    setError("");
    pressed.current = "id" in action ? action.id : "";
    if (!next.save.length) {
      const out = piecesOf(plan).filter(item => next.decided[item.id] === "rejected");
      setRejected(new Set([...rejected, ...out]));
      setSaid(action.type === "reject-rest" ? { words: t("The rest is rejected and leaves nothing behind."), items: out } : undefined);
      return;
    }
    setSaving(true);
    try {
      await accept(next.save);
      const [piece] = next.save;
      setSaid({ items: next.save, words: action.type === "accept-all" ? t("All accepted. One Undo takes it back.") : "notes" in piece ? t("Notes now stand in reading order.")
        : "why" in piece ? t("Linked on the board.") : t("The card is in Study plan, due now.") });
    }
    catch (failure) { setError((failure as Error).message); }
    finally { setSaving(false); }
  }

  const head = (title: string, aside?: ReactNode) => <h3 tabIndex={-1} data-plan-step={step.at}>{title} {aside && <span role="status">{aside}</span>}</h3>;
  const alert = error && <p className="ai-plan-error" role="alert">{error}</p>;

  if (step.at === "read") return <div className="ai-plan" ref={root}>
    <div className="ai-plan-body">
      {head(t("2. {{program}} reads each note", { program: step.program }))}
      {picked.map(note => {
        const { state, part, parts } = states[note] ?? waiting;
        const share = state === "reading" ? (part - 0.5) / parts : state === "waiting" ? 0 : 1;
        return <div key={note} className="ai-plan-note" data-state={state}>
          <p>{called(note)} <span>{state === "read" ? t("read") : state === "unread" ? t("could not be read") : state === "waiting" ? t("waiting")
            : parts > 1 ? t("reading part {{part}} of {{parts}}", { part, parts }) : t("reading")}</span></p>
          <progress value={share} max={1} aria-label={called(note)} />
        </div>;
      })}
      {picked.length > 1 && <p className="ai-plan-mute" role="status">{linking ? t("Now one last request orders and links them, from titles and quotes only.") : t("Then one last request orders and links them, from titles and quotes only.")}</p>}
    </div>
    <footer><button type="button" onClick={() => { if (run.current) void host.studyPlanCancel!({ id: run.current }); }}>{t("Cancel")}</button></footer>
  </div>;

  if (step.at === "review") {
    const { plan, ai, unread, dropped } = step, decided = decisions(plan);
    const left = piecesOf(plan).filter(item => !decided[item.id]).length;
    const item = (id: string, name: string, body: ReactNode) => <li key={id} className="ai-plan-item" data-plan-item={id} data-decided={decided[id]}>
      {body}
      <div className="ai-plan-choice">{decided[id] ? <b role="status">{decided[id] === "accepted" ? <><Check size={14} aria-hidden="true" />{t("Accepted")}</> : t("Rejected")}</b> : <>
        <button type="button" disabled={saving} aria-label={t("Accept: {{name}}", { name })} onClick={() => void press(plan, { type: "accept", id })}><Check size={14} aria-hidden="true" />{t("Accept")}</button>
        <button type="button" disabled={saving} aria-label={t("Reject: {{name}}", { name })} onClick={() => void press(plan, { type: "reject", id })}><X size={14} aria-hidden="true" />{t("Reject")}</button>
      </>}</div>
    </li>;
    return <div className="ai-plan" ref={root}>
      <div className="ai-plan-body">
        {head(t("3. Accept or reject"), left ? t("{{count}} left", { count: left }) : t("all decided"))}
        {unread.length > 0 && <p className="ai-plan-mute">{t("No usable answer came back for: {{notes}}", { notes: unread.map(called).join(", ") })}</p>}
        {dropped > 0 && <p className="ai-plan-mute">{t("{{count}} links or cards left out: they did not hold up against the notes.", { count: dropped })}</p>}
        <h4>{t("Reading order")}</h4>
        <ul>{item("order", t("Reading order"), <>
          <ol>{plan.order.notes.map(({ note, quote }) => <li key={note}>{called(note)}{quote && <q dir="auto">{quoteWords(quote)}</q>}</li>)}</ol>
          {!ai && <p className="ai-plan-mute">{t("The folder's own order.")}</p>}
        </>)}</ul>
        <h4>{t("Links between notes")} {ai && <span>{plan.links.length}</span>}</h4>
        {plan.links.length > 0 ? <ul>{plan.links.map(link => item(link.id, link.why, <>
          <p><b>{called(link.from.note)}</b> → <b>{called(link.to.note)}</b></p>
          <p dir="auto">{link.why}</p>
          <q dir="auto">{quoteWords(link.from.quote)}</q><q dir="auto">{quoteWords(link.to.quote)}</q>
        </>))}</ul> : <p className="ai-plan-mute">{ai ? t("Links need two notes that touch the same idea.") : t("Links between notes need AI. You can draw your own.")}</p>}
        <h4>{t("Draft cards")} <span>{plan.cards.length}</span></h4>
        {plan.cards.length > 0 ? <ul>{plan.cards.map(card => item(card.id, card.fields.question, <>
          <p dir="auto"><b>{card.fields.question}</b></p>
          <CardAnswer className="ai-plan-answer" text={card.fields.answer} />
          <p className="ai-plan-source">{called(card.note)}: <q dir="auto">{quoteWords(card.quote)}</q></p>
        </>))}</ul> : <p className="ai-plan-mute">{t("No card in these notes held up against their text.")}</p>}
      </div>
      <footer>
        {/* Down here, since the piece that failed may be far down the list. */}
        {alert}
        {/* An Undo takes the piece out again, and what was said of it with it. */}
        <p role="status">{said?.items.every(item => decided[item.id]) && said.words}</p>
        {left ? <>
        <button type="button" className="primary-button" disabled={saving} onClick={() => void press(plan, { type: "accept-all" })}>{t("Accept all")}</button>
        <button type="button" disabled={saving} onClick={() => void press(plan, { type: "reject-rest" })}>{t("Reject the rest")}</button>
      </> : <>
        <button type="button" className="primary-button" onClick={openStudyPlan}><NotebookTabs size={14} aria-hidden="true" />{t("See Study plan")}</button>
        <button type="button" onClick={() => setStep({ at: "pick" })}>{t("Plan again")}</button>
      </>}</footer>
    </div>;
  }

  return <div className="ai-plan" ref={root}>
    <div className="ai-plan-body ai-plan-pick">
      {head(t("1. Pick notes"))}
      <label className="ai-plan-folder">{t("Folder")}
        <select value={shownFolder} onChange={event => { setFolder(event.target.value); pick([]); }}>
          <option value="">{vaultName}</option>
          {directories.map(directory => <option key={directory}>{directory}</option>)}
        </select>
      </label>
      {!notes.length ? <p role="status">{t("No Markdown notes in this folder.")}</p> : <div className="ai-plan-picks" role="group" aria-label={t("Notes to plan from")}>
        <label><input type="checkbox" checked={picked.length === notes.length} ref={box => { if (box) box.indeterminate = picked.length > 0 && picked.length < notes.length; }}
          onChange={event => pick(event.target.checked ? notes : [])} /><b>{t("Whole folder")}</b></label>
        {notes.map(note => <label key={note} title={note}><input type="checkbox" checked={picks.has(note)}
          onChange={event => pick(event.target.checked ? [...picks, note] : [...picks].filter(other => other !== note))} /><span>{nameOf(note)}{folderOf(note) !== shownFolder && <small>{folderOf(note).slice(shownFolder ? shownFolder.length + 1 : 0)}</small>}</span></label>)}
      </div>}
      {alert}
      {picked.length > 0 && <dl aria-busy={!ready}>
        <dt>{t("Sent")}</dt><dd>{ready ? <><b>{t("The text of {{count}} notes", { count: found.length })}</b>, {t("{{size}} characters", { size: characters.toLocaleString() })}</> : t("Counting…")}
          {ready && !whole && <p role="alert">{t("A picked note no longer exists. Take it out to send.")}</p>}</dd>
        <dt>{t("To")}</dt><dd>{program ? <>
          {programs.length > 1 ? <button type="button" title={t("Press to change")} onClick={() => setProgramId(programs[(programs.indexOf(program) + 1) % programs.length].id)}>{program.label}</button> : <b>{program.label}</b>}
          <br />{t("your own signed-in program, with its tools off")}
        </> : ready && t("Claude Code, Codex or Gemini CLI is needed, and none is installed on this computer.")}</dd>
        <dt>{t("Uses of the plan")}</dt><dd>{ready && program && <>{t("{{count}} requests", { count: requests })}. </>}{t("Your plan's allowance. Never a paid key.")}</dd>
        <dt>{t("Stays here")}</dt><dd>{t("Ink, pictures, comments, scraps and every other note")}</dd>
      </dl>}
      {ready?.neverOnline && <p role="status">{t("This folder never goes online, so its notes cannot be sent. You can plan without AI.")}</p>}
      <p className="ai-plan-mute">{t("Do not send notes that name patients.")}</p>
    </div>
    <footer>
      <button type="button" className="primary-button" disabled={!sendable || making} onClick={() => void send()}>{t("Send {{count}} notes", { count: picked.length })}</button>
      <button type="button" disabled={!picked.length || making} onClick={() => void local()}>{t("Plan without AI")}</button>
    </footer>
  </div>;
}
