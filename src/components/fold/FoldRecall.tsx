import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Mic, Square } from "lucide-react";
import type { FoldDocumentLadder } from "../../../shared/fold-units.mjs";
import { t } from "../../i18n";
import { cancelTranscribe, transcribeCapture, VoiceRecorder, voiceInfo, type VoiceInfo } from "../../voice/voice-client";
import type { LiveTutor } from "../tutor-live";
import type { FoldStudyCard } from "./estudio-study";
import { gradeRecall, recallCard, recallRounds, type RecallGrade } from "./recall";
import { stopLabel } from "./stops";

const answerLimit = 4000;
const gradeLabels = { pass: "✓ Correct", partial: "◐ Partial", miss: "✗ Missed" } as const;
interface Recording { capture: VoiceRecorder; id: string; timer?: number; transcribing?: boolean }
type MicPhase = "idle" | "starting" | "recording" | "transcribing";

export function FoldRecall({ ladder, note, canAccept, judge, close }: {
  ladder: FoldDocumentLadder; note: string; canAccept: boolean;
  judge?: LiveTutor["send"]; close(): void;
}) {
  const rounds = useMemo(() => recallRounds(ladder), [ladder]);
  const [stage, setStage] = useState(0), [index, setIndex] = useState(0);
  const [answer, setAnswer] = useState(""), [result, setResult] = useState<RecallGrade>();
  const [proposal, setProposal] = useState<FoldStudyCard | null>(null);
  const [card, setCard] = useState<"idle" | "saving" | "accepted">("idle"), saving = useRef(false);
  const [voice, setVoice] = useState<VoiceInfo>(), [mic, setMic] = useState<MicPhase>("idle");
  const [ai, setAi] = useState<{ pending: boolean; text?: string }>();
  const [error, setError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null), input = useRef<HTMLTextAreaElement>(null);
  const feedback = useRef<HTMLParagraphElement>(null), finished = useRef<HTMLButtonElement>(null);
  const run = useRef<Recording>(null), request = useRef<object>(null);
  const round = rounds[stage], question = round?.questions[index];
  const done = !question, last = !!round && index === round.questions.length - 1;
  const speechReady = !!voice?.valid && VoiceRecorder.supported();
  const modelQuestion = result && answer.trim() ? JSON.stringify({ cue: question?.cue, answer: answer.trim() }) : "";
  const reference = useMemo(() => question?.hidden.join("\n") ?? "", [question]);

  useLayoutEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    return () => {
      const recording = run.current;
      run.current = null;
      request.current = null;
      if (recording) {
        clearTimeout(recording.timer);
        recording.capture.cancel();
        if (recording.transcribing) cancelTranscribe(recording.id);
      }
      modal.close();
    };
  }, []);
  useLayoutEffect(() => {
    (done ? finished.current : result ? feedback.current : input.current)?.focus({ preventScroll: true });
  }, [stage, index, result, done]);
  useEffect(() => {
    let active = true;
    if (window.desktop?.voice && VoiceRecorder.supported()) void voiceInfo().then(info => { if (active) setVoice(info); });
    return () => { active = false; };
  }, []);

  function advance() {
    request.current = null;
    setAnswer(""); setResult(undefined); setProposal(null); setCard("idle"); setAi(undefined); setError("");
    if (last) { setStage(stage + 1); setIndex(0); } else setIndex(index + 1);
  }
  function submit(response: string) {
    if (!question || result || run.current) return;
    setError(""); setResult(gradeRecall(question.hidden, response, question.cue));
  }
  async function transcribe(recording: Recording) {
    if (run.current !== recording || recording.transcribing) return;
    clearTimeout(recording.timer);
    recording.transcribing = true;
    setMic("transcribing");
    try {
      const part = await recording.capture.stop();
      if (run.current !== recording) return;
      const reply = await transcribeCapture(part.wav, { mode: "dictation", language: voice?.language, id: recording.id });
      if (run.current !== recording) return;
      const text = reply.text;
      if (!reply.ok || !text) setError(reply.message ?? t("No speech was heard."));
      else setAnswer(current => [current.trim(), text].filter(Boolean).join(" ").slice(0, answerLimit));
    } catch (failure) {
      if (run.current === recording) setError((failure as Error).message);
    } finally {
      if (run.current === recording) { run.current = null; setMic("idle"); input.current?.focus(); }
    }
  }
  async function dictate() {
    if (run.current) { if (mic === "recording") void transcribe(run.current); return; }
    if (!voice?.valid || result) return;
    const recording: Recording = { capture: new VoiceRecorder(), id: crypto.randomUUID() };
    run.current = recording;
    setMic("starting"); setError("");
    try {
      await recording.capture.start();
      if (run.current !== recording) { recording.capture.cancel(); return; }
      setMic("recording");
      recording.timer = window.setTimeout(() => void transcribe(recording), voice.maxSeconds * 1000);
    } catch (failure) {
      recording.capture.cancel();
      if (run.current === recording) { run.current = null; setMic("idle"); setError((failure as Error).message); }
    }
  }
  async function accept() {
    if (!proposal || !canAccept || !window.desktop?.glass || saving.current) return;
    saving.current = true;
    setCard("saving"); setError("");
    try {
      const reply = await window.desktop.glass({ action: "srs-card", note, ...proposal });
      if (!reply?.ok) throw new Error(reply?.error || t("Could not accept the card."));
      setCard("accepted");
      window.dispatchEvent(new CustomEvent("omarkie:study-changed"));
    } catch (failure) {
      setCard("idle"); setError((failure as Error).message);
    } finally { saving.current = false; }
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

  return createPortal(<dialog ref={dialog} className="exam-panel estudio-exam fold-recall" role="dialog" aria-label={t("Memory fold")}
    onKeyDown={event => event.stopPropagation()} onCancel={event => { event.preventDefault(); if (!saving.current) close(); }}>
    <header className="exam-head">
      <strong>{t("Memory fold")}</strong>
      {round && <span>{stopLabel(round.stop)} · {index + 1}/{round.questions.length}</span>}
      <button type="button" className="exam-close" aria-label={t("Close")} onClick={close} disabled={card === "saving"}>×</button>
    </header>
    {done ? <><p>{t(rounds.length ? "Recall complete" : "No folded details to recall.")}</p>
      <div className="exam-actions"><button ref={finished} type="button" onClick={close}>{t("Close")}</button></div></> : <>
      <p className="exam-cue fold-recall-cue" dir="auto">{question.cue}</p>
      <form onSubmit={event => { event.preventDefault(); if (answer.trim()) submit(answer); }}>
        <textarea ref={input} aria-label={t("Your answer")} placeholder={t("Your answer")} rows={3} maxLength={answerLimit}
          readOnly={!!result} value={answer} onChange={event => setAnswer(event.target.value)} onKeyDown={event => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && !result) {
              event.preventDefault(); if (answer.trim()) submit(answer);
            }
          }} />
        <div className="exam-actions fold-recall-input-actions" inert={!!result} aria-hidden={!!result}>
          <button type="submit" disabled={!answer.trim() || mic !== "idle"}>{t("Check my answer")}</button>
          <button type="button" disabled={mic !== "idle"} onClick={() => submit("")}>{t("I don’t know")}</button>
          {speechReady && <button type="button" aria-label={t(mic === "recording" ? "Stop and transcribe" : "Speak your answer")}
            disabled={mic === "starting" || mic === "transcribing"} onClick={() => void dictate()}>
            {mic === "recording" ? <Square size={14} aria-hidden="true" /> : <Mic size={14} aria-hidden="true" />}
          </button>}
          {mic !== "idle" && <span role="status">{t(mic === "recording" ? "Recording…" : mic === "transcribing" ? "Transcribing…" : "Starting microphone…")}</span>}
        </div>
      </form>
      <div className="fold-recall-cover" data-grade={result?.grade}>
        <p className="exam-answer" aria-hidden={!result} tabIndex={result ? 0 : undefined} dir="auto">{reference}</p>
        {!result && <span className="fold-recall-mask" aria-label={t("Answer covered")} role="img"><b aria-hidden="true">?</b></span>}
      </div>
      {result && <>
        <p ref={feedback} role="status" tabIndex={-1} className="fold-recall-grade" data-grade={result.grade}>{t(gradeLabels[result.grade])}
          {result.missing.length > 0 && <> · {t("Missing: {{tokens}}", { tokens: result.missing.join(" · ") })}</>}
          {result.extra.length > 0 && <> · {t("Unexpected: {{tokens}}", { tokens: result.extra.join(" · ") })}</>}
        </p>
        <div className="exam-actions">
          {result.grade !== "pass" && !proposal && <button type="button" disabled={!canAccept} onClick={() => {
            const draft = recallCard(question);
            if (draft) setProposal(draft); else setError(t("Could not accept the card."));
          }}>{t("Make card")}</button>}
          {proposal && (card === "accepted" ? <span role="status">{t("Accepted")}</span> : <>
            <button type="button" disabled={!canAccept || card === "saving"} aria-label={t("Accept card: {{question}}", { question: proposal.front })}
              onClick={() => void accept()}>{t("Accept")}</button>
            <button type="button" disabled={card === "saving"} onClick={() => setProposal(null)}>{t("Cancel")}</button>
          </>)}
          {judge && modelQuestion && modelQuestion.length <= 1000 && reference.length <= 24000 && question.cue.length <= 24000 && !ai &&
            <button type="button" onClick={() => void askJudge()}>{t("Ask AI to grade")}</button>}
          <button type="button" disabled={card === "saving"} onClick={advance}>{t(!last ? "Next" : stage + 1 < rounds.length ? "Next round" : "Finish")}</button>
        </div>
        {!canAccept && result.grade !== "pass" && <small className="exam-wait">{t("Save a writable vault note to make cards.")}</small>}
        {ai && <p role="status" className="exam-answer"><strong>{t("AI")}</strong> · {ai.pending ? t("Waiting for Tutor…") : ai.text}</p>}
      </>}
    </>}
    {error && <p className="srs-error" role="alert">{error}</p>}
  </dialog>, document.body);
}
