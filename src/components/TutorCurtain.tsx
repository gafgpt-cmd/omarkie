import { RenderedHtml } from "./RenderedHtml";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Sparkles, X } from "lucide-react";
import { payloadQuestionLength } from "../../shared/payload-endpoint.mjs";
import { citationPreview } from "../../shared/tutor-citations.mjs";
import type { ReadingTarget } from "../../shared/reading-store.ts";
import { host } from "../host";
import { t } from "../i18n";
import type { Preferences } from "../preferences";
import type { TutorSource } from "../types";
import { PayloadNotice, payloadConnection, renderPayload, renderPayloadInline, validPayloadSource } from "./payload-controls";
import { useRightPanel } from "./right-panel";
import { renderTutorAnswer } from "./tutor-citations";
import type { LiveTutor } from "./tutor-live";
import { TutorConnection, TutorReceiptStatus } from "./TutorConnection";
import { tutorLabels, tutorReply, type TutorDraft, type TutorReply, type TutorVerb } from "./tutor-verbs";
import { newStudyRun, runStudyUp, studyUpReady } from "../glass/study-up";
import "./payload.css";
import { HelpButton } from "./HelpButton";

export function ProposalDiff({ before, after }: { before: string; after: string }) {
  return <div className="tutor-diff">
    <div><strong>{t("Before")}</strong><del>{before}</del></div>
    <div><strong>{t("Proposed")}</strong><ins>{after}</ins></div>
  </div>;
}

const modes = ["answer", "simplify", "check", "explain", "quiz", "exam", "glossary", "study"] as const;
const textRequired: Partial<Record<TutorVerb, true>> = { answer: true, check: true, propose: true, explain: true, grade: true };

export default function TutorCurtain({ target, studyTarget, draft, preferences, pendingWrites, editable, canPropose, writeError, configure, close,
  save, receive, proposals, live, localRoute, setRoute, makeCard, openSource }: {
  target?: ReadingTarget; studyTarget?: ReadingTarget; draft?: TutorDraft; preferences: Preferences; pendingWrites: boolean; editable: boolean; canPropose: boolean; writeError: string;
  configure(): void; close(): void; save(reply: TutorReply): Promise<boolean>; receive(reply: TutorReply): Promise<void>; proposals: ReactNode[];
  live?: LiveTutor; localRoute: boolean; setRoute(route: "local" | "payload"): void;
  makeCard(reply?: TutorReply): void; openSource(source: TutorSource): Promise<boolean>;
}) {
  const panel = useRef<HTMLElement>(null), input = useRef<HTMLInputElement>(null), active = useRef(false), pending = useRef(false);
  const side = useRightPanel("tutor");
  const [question, setQuestion] = useState(draft?.text ?? ""), [payloadBusy, setBusy] = useState(false);
  const [mode, setMode] = useState<TutorVerb>(draft?.verb ?? "answer"), [context, setContext] = useState(draft);
  const [previousDraft, setPreviousDraft] = useState(draft);
  if (draft !== previousDraft) {
    setPreviousDraft(draft);
    if (draft) { setMode(draft.verb); setContext(draft); setQuestion(draft.text ?? ""); }
  }
  const [payloadReply, setReply] = useState<TutorReply>(), [pinned, setPinned] = useState(new Set<string>());
  const [error, setError] = useState("");
  const connection = payloadConnection(preferences);
  // Study it up reads the whole note; every other verb reads the chosen paragraph.
  const anchor = mode === "study" ? studyTarget : context?.anchor ?? target, source = anchor?.block ?? "";
  const reply = localRoute ? live?.reply : payloadReply;
  const busy = payloadBusy || live?.status === "queued" || live?.status === "seen" || live?.status === "working";
  const canSend = localRoute || !!connection;
  const validSource = useMemo(() => validPayloadSource(source), [source]);
  const sourcePreview = useMemo(() => anchor ? { quote: renderPayloadInline(anchor.quote), text: renderPayload(source) } : null, [anchor, source]);
  const answer = useMemo(() => reply ? renderTutorAnswer(reply.body, reply.sources) : undefined, [reply]);
  useLayoutEffect(() => {
    active.current = true; panel.current?.focus();
    return () => { active.current = false; };
  }, []);
  useEffect(() => {
    if (draft && document.activeElement === panel.current) input.current?.focus();
  }, [draft]);

  function choose(verb: TutorVerb) { setContext(undefined); setMode(verb); setQuestion(""); setError(""); }
  async function send(verb: TutorVerb) {
    if (pending.current || busy || pendingWrites || !canSend || !anchor || !validSource || (verb === "propose" && (!editable || !canPropose))) return;
    const entered = question.trim();
    const request = verb === "grade" && context?.text ? `${context.text.slice(0, 470)}\n\n${entered.slice(0, 520)}` : entered || (!textRequired[verb] ? t(tutorLabels[verb]) : "");
    if (!request) return;
    const task: TutorDraft = { anchor, verb, parent: context?.parent, text: entered };
    setError("");
    if (verb === "study") {
      // Local tier first, in the same run the agent's pieces join; with no agent the local drafts are the whole run.
      if (!studyUpReady()) { setError(t("Turn Glass on to study this note up.")); return; }
      task.run = newStudyRun();
      pending.current = true; setBusy(true);
      try { await runStudyUp({ sentence: entered, run: task.run }); }
      catch (err) { if (active.current) setError(t((err as Error).message)); return; }
      finally { pending.current = false; if (active.current) setBusy(false); }
      if (!(localRoute ? live?.owner : connection)) { if (active.current) setQuestion(""); return; }
    }
    if (localRoute && live) {
      if (await live.send(task, request) && active.current) setQuestion("");
      return;
    }
    if (!connection) return;
    pending.current = true; setBusy(true); setReply(undefined);
    try {
      const body = await host.payloadRequest!({ ...connection, source, question: request,
        ...(verb === "propose" ? { proposal: true } : verb !== "answer" ? { tutorVerb: verb } : {}) });
      if (!active.current) return;
      const result = tutorReply(task, request, body);
      await receive(result);
      if (verb !== "propose") setReply(result);
      setQuestion("");
    } catch (err) { if (active.current) setError(t((err as Error).message)); }
    finally { pending.current = false; if (active.current) setBusy(false); }
  }
  async function follow(source: TutorSource | undefined) {
    if (!source) return;
    setError("");
    try { if (!await openSource(source) && active.current) setError(t("Source changed")); }
    catch (err) { if (active.current) setError(t((err as Error).message)); }
  }
  async function pin(reply: TutorReply) {
    if (!pinned.has(reply.id) && await save(reply) && active.current) setPinned(ids => new Set(ids).add(reply.id));
  }
  const prompt = mode === "study" ? "One sentence: what to make (optional)" : mode === "answer" ? "Ask one question about this text" : mode === "check" ? "Your correction" : mode === "explain" ? "Your explanation" : mode === "grade" ? "Your answer" : "Instructions (optional)";
  return <aside className="payload-panel tutor-panel" ref={panel} tabIndex={-1} aria-label={t("Tutor")} {...side.attributes}
    onKeyDown={event => { if (event.key === "Escape" && !event.nativeEvent.isComposing) { event.stopPropagation(); close(); } }}>
    {side.edge}
    <header><h2><Sparkles size={14} />{t("Tutor")} <small>{t(localRoute ? "Local agent" : "Payload")}</small></h2>
      <div className="right-panel-actions"><HelpButton topic="tutor" />{side.toggle}
        <button type="button" className="icon-button" aria-label={t("Close Tutor")} title={t("Close Tutor")} onClick={close}><X size={16} /></button></div></header>
    <div className="payload-body">
      {live && <div className="study-actions tutor-routes" role="group" aria-label={t("Tutor route")}>
        <button type="button" aria-pressed={localRoute} onClick={() => { setRoute("local"); setError(""); }}>{t("Local agent")}</button>
        <button type="button" aria-pressed={!localRoute} onClick={() => { setRoute("payload"); setError(""); }}>{t("Payload")}</button>
      </div>}
      {localRoute ? <div id="payload-send-notice" className="payload-notice">
        <p>{t("Only the selected paragraph and question go to the local agent. Nothing is sent to Payload.")}</p>
        {live && <TutorConnection live={live} />}
      </div> : <PayloadNotice origin={connection?.confirmedOrigin} paragraph configure={configure} />}
      {sourcePreview ? <details className="tutor-source"><RenderedHtml as="summary" html={sourcePreview.quote} />
        <RenderedHtml html={sourcePreview.text} /></details> : <p>{t("Select text in a paragraph to ask the Tutor.")}</p>}
      {anchor && !validSource && <p className="form-error">{t("Select non-empty text up to 24 KB.")}</p>}
      <div className="study-actions tutor-verbs" role="group" aria-label={t("Tutor actions")}>
        {modes.map(verb => <button type="button" key={verb} aria-pressed={verb === mode} disabled={!(verb === "study" ? studyTarget : context?.anchor ?? target) || busy}
          title={verb === "study" ? t("Study it up: questions, highlights, takeaways and gaps from this note, as drafts (works offline)") : undefined} onClick={() => choose(verb)}>{t(tutorLabels[verb])}</button>)}
        <button type="button" disabled={!anchor || busy} onClick={() => makeCard(reply)}>{t("制作卡片")}</button>
      </div>
      <form aria-describedby="payload-send-notice" onSubmit={event => { event.preventDefault(); void send(mode); }}>
        <label className="workspace-field">{t(prompt)}
          <input ref={input} type="text" autoComplete="off" maxLength={mode === "grade" ? 520 : payloadQuestionLength} value={question}
            onChange={event => setQuestion(event.target.value)} disabled={!anchor || busy} />
        </label>
        <div className="study-actions">
          <button type="submit" className="primary-button" disabled={!canSend || !validSource || busy || pendingWrites || (textRequired[mode] && !question.trim()) || (mode === "propose" && (!editable || !canPropose))}>
            {/* Never the same name as the mode button above it. */}
            {mode === "answer" ? t("Send question") : mode === "propose" ? t("Draft proposal") : t("Send: {{action}}", { action: t(tutorLabels[mode]) })}
          </button>
          {mode === "answer" && <button type="button" disabled={!canSend || !validSource || busy || pendingWrites || !editable || !canPropose || !question.trim()} onClick={() => void send("propose")}>{t("Propose edit")}</button>}
        </div>
      </form>
      {payloadBusy && <p role="status">{t("Waiting for Payload…")}</p>}
      {localRoute && live?.status && <TutorReceiptStatus status={live.status} />}
      {proposals.length > 0 && <p>{t("Drafted on the Proposals sheet. The note is unchanged.")}</p>}
      {(error || writeError || localRoute && live?.problem) && <p role="alert" className="form-error">{error || writeError || live?.problem}</p>}
      {reply?.verb === "study" && <p role="status">{t("The agent's drafts joined the run. Review them in the drafts tray.")}</p>}
      {reply && reply.verb !== "study" && <section className="tutor-answer" aria-label={t("Tutor answer")}>
        <RenderedHtml as="q" html={renderPayloadInline(reply.anchor.quote)} />
        {reply.text && <p>{reply.text}</p>}
        <RenderedHtml className="payload-result" html={answer?.html ?? ""} onClick={event => {
          const cite = (event.target as Element).closest<HTMLElement>("[data-cite]");
          if (cite) void follow(reply.sources?.[Number(cite.dataset.cite) - 1]);
        }} />
        {reply.sources && (answer?.cited.length ? <ol className="tutor-sources" aria-label={t("Vault sources")}>
          {answer.cited.map(source => <li key={source.id}><button type="button" onClick={() => void follow(source)}>
            <strong>{source.id} · {source.doc}:{source.line}{source.headings.length ? ` · ${source.headings.join(" › ")}` : ""}</strong>
            <span>{citationPreview(source.text)}</span>
          </button></li>)}
        </ol> : <p className="tutor-uncited">{t("No vault section supports this answer.")}</p>)}
        <div className="study-actions">
          <button type="button" disabled={pinned.has(reply.id) || pendingWrites || busy} onClick={() => void pin(reply)}>{pinned.has(reply.id) ? t("Pinned to paragraph") : t("Stick on paragraph")}</button>
          {reply.verb === "quiz" ? <button type="button" disabled={busy} onClick={() => {
            setMode("grade"); setContext({ anchor: reply.anchor, verb: "grade", text: reply.body }); setQuestion(""); input.current?.focus();
          }}>{t("Answer quiz")}</button> : <button type="button" disabled={busy || pendingWrites} onClick={async () => {
            const parent = reply.parent ?? reply.id;
            if (!reply.parent) await pin(reply);
            if (!active.current) return;
            setMode("simplify"); setContext({ anchor: reply.anchor, verb: "simplify", parent }); setQuestion(`${t("Explain more simply:")} ${reply.body.slice(0, 760)}`);
          }}>{t("Still lost")}</button>}
        </div>
      </section>}
      {proposals}
    </div>
  </aside>;
}
