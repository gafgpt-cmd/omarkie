import { Fragment, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Mic, PenLine, Square } from "lucide-react";
import type { FoldDocumentLadder } from "../../../shared/fold-units.mjs";
import { speechText } from "../../editor/markdown";
import { t } from "../../i18n";
import { forgetSubmitted, submitKept, useKept } from "../../kept-drafts";
import type { LiveTutor } from "../tutor-live";
import { CardOffer } from "./CardOffer";
import type { FoldStudyCard } from "./estudio-study";
import { FoldInkPad, useInkReader, type InkLine } from "./FoldInkPad";
import { FoldTeachBack } from "./FoldTeachBack";
import { QuickReview } from "../QuickReview";
import { gradeRecall, recallCard, recallRounds, type RecallGrade } from "./recall";
import { stopLabel } from "./stops";
import { useFoldDictation } from "./useFoldDictation";

const answerLimit = 4000;
const gradeLabels = { pass: "✓ Correct", partial: "◐ Partial", miss: "✗ Missed" } as const;
// Display only: grading, card payloads and stored quotes keep the Markdown source.
const plain = (text: string) => speechText(text) || text;

export function FoldRecall({ memory, ladder, title, note, canAccept, judge, close }: {
  memory: string; ladder: FoldDocumentLadder; title: string; note: string; canAccept: boolean;
  judge?: LiveTutor["send"]; close(): void;
}) {
  const [teachBack, setTeachBack] = useState(false), [quick, setQuick] = useState(false);
  const rounds = useMemo(() => recallRounds(ladder), [ladder]);
  const sheet = useMemo(() => rounds.flatMap((round, at) => round.questions.map((item, index) => ({
    id: `${at}-${index}`, meta: stopLabel(round.stop), question: plain(item.cue), answer: item.hidden.map(plain).join("\n"),
  }))), [rounds]);
  // An unfinished answer, typed or still in ink, reopens on its own question.
  const [typed, setTyped] = useKept<{ stage: number; index: number; cue: string; text: string; ink?: InkLine[] } | null>(`${memory}\nfold:recall`, null);
  const [stage, setStage] = useState(typed?.stage ?? 0), [index, setIndex] = useState(typed?.index ?? 0);
  const [result, setResult] = useState<RecallGrade>();
  const [cardBusy, setCardBusy] = useState(false), saving = useRef(false);
  const [ai, setAi] = useState<{ pending: boolean; text?: string }>();
  const [error, setError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null), input = useRef<HTMLTextAreaElement>(null);
  const feedback = useRef<HTMLParagraphElement>(null), finished = useRef<HTMLButtonElement>(null);
  const request = useRef<object>(null), next = useRef<HTMLButtonElement>(null);
  const round = rounds[stage], question = round?.questions[index];
  const done = !question, last = !!round && index === round.questions.length - 1;
  const answerIn = (kept: typeof typed) => kept && kept.stage === stage && kept.index === index && kept.cue === question?.cue ? kept : null;
  const answer = answerIn(typed)?.text ?? "", ink = answerIn(typed)?.ink ?? [];
  const setDraft = (next: (text: string, ink: InkLine[]) => { text: string; ink: InkLine[] }) => setTyped(kept => {
    const own = answerIn(kept), { text, ink } = next(own?.text ?? "", own?.ink ?? []);
    return question && (text || ink.length) ? { stage, index, cue: question.cue, text, ...(ink.length ? { ink } : {}) } : null;
  });
  const setAnswer = (text: string) => setDraft((_, ink) => ({ text, ink }));
  const joined = (current: string, text: string) => [current.trim(), text].filter(Boolean).join(" ").slice(0, answerLimit);
  const voice = useFoldDictation(input, text => setDraft((current, ink) => ({ text: joined(current, text), ink })), setError);
  const reader = useInkReader(setError);
  const [writing, setWriting] = useState(ink.length > 0);
  const inputBusy = voice.phase !== "idle" || reader.reading;
  const readerSetup = t("Reading ink needs a text recognition program, and none is set up on this computer.");
  const label = teachBack ? t("Teach-back") : quick ? t("Quick review") : t("Memory fold");
  const modelQuestion = result && answer.trim() ? JSON.stringify({ cue: question?.cue, answer: answer.trim() }) : "";
  const reference = useMemo(() => question?.hidden.join("\n") ?? "", [question]);

  useLayoutEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    return () => {
      request.current = null;
      modal.close();
    };
  }, []);
  useLayoutEffect(() => () => {
    forgetSubmitted(`${memory}\nfold:recall`);
    forgetSubmitted(`${memory}\nfold:teach`);
  }, [memory]);
  useLayoutEffect(() => {
    if (!teachBack && !quick) (done ? finished.current : result ? feedback.current : input.current)?.focus({ preventScroll: true });
  }, [stage, index, result, done, teachBack, quick]);

  function advance() {
    request.current = null;
    setDraft(() => ({ text: "", ink: [] })); setResult(undefined); setAi(undefined); setError("");
    if (last) { setStage(stage + 1); setIndex(0); } else setIndex(index + 1);
  }
  function submit(response: string) {
    if (!question || result || voice.busy() || reader.busy()) return;
    if (response && ink.length) { setWriting(true); setError(t("Turn your writing into text or clear it before checking.")); return; }
    setError(""); setResult(gradeRecall(question.hidden, response, question.cue));
    submitKept(`${memory}\nfold:recall`);
  }
  function readInk() {
    if (!reader.ready) { setError(readerSetup); return; }
    void reader.read(ink, text => { setDraft(current => ({ text: joined(current, text), ink: [] })); input.current?.focus({ preventScroll: true }); });
  }
  async function saveCard(card: FoldStudyCard) {
    if (!canAccept || !window.desktop?.glass || saving.current) throw new Error(t("Could not accept the card."));
    saving.current = true;
    setCardBusy(true);
    try {
      const reply = await window.desktop.glass({ action: "srs-card", note, ...card });
      if (!reply?.ok) throw new Error(reply?.error || t("Could not accept the card."));
      window.dispatchEvent(new CustomEvent("omarkie:study-changed"));
    } finally {
      saving.current = false;
      setCardBusy(false);
    }
  }
  async function askJudge() {
    if (!question || !result || !judge || ai) return;
    const token = {};
    request.current = token;
    setAi({ pending: true }); setError("");
    try {
      const reply = await judge({ verb: "grade", anchor: { block: reference, quote: question.cue, line: question.unit.line,
        headings: question.unit.headings.slice(-6) } }, modelQuestion, "curtain", true);
      if (request.current !== token) return;
      if (!reply) throw new Error(t("AI feedback unavailable."));
      setAi({ pending: false, text: reply.body });
    } catch (failure) {
      if (request.current === token) { setAi(undefined); setError((failure as Error).message); }
    }
  }

  return createPortal(<dialog ref={dialog} className="exam-panel estudio-exam fold-recall" role="dialog" aria-label={label}
    onKeyDown={event => event.stopPropagation()} onCancel={event => { event.preventDefault(); if (!saving.current) close(); }}>
    <header className="exam-head">
      <strong>{label}</strong>
      {!teachBack && !quick && round && <span>{stopLabel(round.stop)} · {index + 1}/{round.questions.length}</span>}
      <button type="button" className="fold-teach-toggle" onClick={() => { setTeachBack(!teachBack); setQuick(false); }}
        disabled={cardBusy || inputBusy}>{teachBack ? t("Memory fold") : t("Teach-back")}</button>
      <button type="button" className="fold-teach-toggle quick-review-toggle" aria-pressed={quick} onClick={() => { setQuick(!quick); setTeachBack(false); }}
        disabled={cardBusy || inputBusy}>{t("Quick review")}</button>
      <button type="button" className="exam-close" aria-label={t("Close")} onClick={close} disabled={cardBusy}>×</button>
    </header>
    {teachBack ? <FoldTeachBack memory={memory} ladder={ladder} title={title}
      judge={judge} canAccept={canAccept} busy={cardBusy} save={saveCard} /> : quick ? <QuickReview label={t("Quick review")} items={sheet}
      note={t("Answers shown · nothing graded · ↑↓ move")} empty={t("No folded details to recall.")} /> : <>
    {done ? <><p>{t(rounds.length ? "Recall complete" : "No folded details to recall.")}</p>
      <div className="exam-actions"><button ref={finished} type="button" onClick={close}>{t("Close")}</button></div></> : <>
      <p className="exam-cue fold-recall-cue" dir="auto">{plain(question.cue)}</p>
      <form onSubmit={event => { event.preventDefault(); if (answer.trim()) submit(answer); }}>
        {writing && !result && <FoldInkPad lines={ink} change={ink => setDraft(text => ({ text, ink }))} reading={reader.reading} read={readInk} />}
        <textarea ref={input} aria-label={t("Your answer")} placeholder={t("Your answer")} rows={3} maxLength={answerLimit}
          readOnly={!!result} value={answer} onChange={event => setAnswer(event.target.value)} onKeyDown={event => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && !result) {
              event.preventDefault(); if (answer.trim()) submit(answer);
            }
          }} />
        <div className="exam-actions fold-recall-input-actions" inert={!!result} aria-hidden={!!result}>
          <button type="submit" disabled={!answer.trim() || inputBusy}>{t("Check my answer")}</button>
          <button type="button" disabled={inputBusy} onClick={() => submit("")}>{t("I don’t know")}</button>
          <button type="button" aria-label={t(voice.phase === "recording" ? "Stop and transcribe" : "Speak your answer")}
            aria-disabled={!voice.ready || voice.phase === "starting" || voice.phase === "transcribing" || undefined}
            aria-description={voice.ready ? undefined : t("Voice needs a speech program. Choose voxtype in Omarchy Setup > Defaults > Dictation, or install whisper-cli with a model.")}
            title={voice.ready ? t(voice.phase === "recording" ? "Stop and transcribe" : "Speak your answer") : `${t("Speak your answer")}: ${t("Voice needs a speech program. Choose voxtype in Omarchy Setup > Defaults > Dictation, or install whisper-cli with a model.")}`}
            onClick={() => { if (voice.ready) void voice.toggle(); else setError(t("Voice needs a speech program. Choose voxtype in Omarchy Setup > Defaults > Dictation, or install whisper-cli with a model.")); }}>
            {voice.phase === "recording" ? <Square size={14} aria-hidden="true" /> : <Mic size={14} aria-hidden="true" />}
          </button>
          <button type="button" aria-label={t("Write your answer by hand")} aria-expanded={writing} disabled={reader.reading}
            aria-disabled={!reader.ready || undefined} aria-description={reader.ready ? undefined : readerSetup}
            title={reader.ready ? t("Write your answer by hand") : `${t("Write your answer by hand")}: ${readerSetup}`}
            onClick={() => { setError(reader.ready ? "" : readerSetup); if (reader.ready) setWriting(!writing); }}>
            <PenLine size={14} aria-hidden="true" />
          </button>
          {voice.status && <span role="status">{voice.status}</span>}
        </div>
      </form>
      <div className="fold-recall-cover" data-grade={result?.grade}>
        <p className="exam-answer" aria-hidden={!result} tabIndex={result ? 0 : undefined} dir="auto">{plain(reference)}</p>
        {!result && <span className="fold-recall-mask" aria-label={t("Answer covered")} role="img"><b aria-hidden="true">?</b></span>}
      </div>
      {result && <>
        <p ref={feedback} role="status" tabIndex={-1} className="fold-recall-grade" data-grade={result.grade}>
          <span className="fold-recall-grade-symbol" aria-hidden="true">{gradeLabels[result.grade][0]}</span>{" "}{t(gradeLabels[result.grade]).replace(/^[✓◐✗]\s*/u, "")}
          {result.missing.length > 0 && <> · {t("Missing: {{tokens}}", { tokens: "" })}{result.missing.map((token, at) => <Fragment key={at}>{at > 0 && " · "}<span className="fold-recall-token">{token}</span></Fragment>)}</>}
          {result.extra.length > 0 && <> · {t("Unexpected: {{tokens}}", { tokens: "" })}{result.extra.map((token, at) => <Fragment key={at}>{at > 0 && " · "}<span className="fold-recall-token">{token}</span></Fragment>)}</>}
        </p>
        <div className="exam-actions">
          {result.grade !== "pass" && <CardOffer draft={() => recallCard(question)} canAccept={canAccept} busy={cardBusy} save={saveCard} report={setError}
            accepted={() => next.current?.focus({ preventScroll: true })} />}
          {judge && modelQuestion && modelQuestion.length <= 1000 && reference.length <= 24000 && question.cue.length <= 24000 && !ai &&
            <button type="button" onClick={() => void askJudge()}>{t("Ask AI to grade")}</button>}
          <button ref={next} type="button" disabled={cardBusy} onClick={advance}>{t(!last ? "Next" : stage + 1 < rounds.length ? "Next round" : "Finish")}</button>
        </div>
        {!canAccept && result.grade !== "pass" && <small className="exam-wait">{t("Save a writable vault note to make cards.")}</small>}
        {ai && <p role="status" className="exam-answer"><strong>{t("AI")}</strong> · {ai.pending ? t("Waiting for Tutor…") : ai.text}</p>}
      </>}
    </>}
    {error && <p className="srs-error" role="alert">{error}</p>}
    </>}
  </dialog>, document.body);
}
