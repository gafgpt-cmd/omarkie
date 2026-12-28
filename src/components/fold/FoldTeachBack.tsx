import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Mic, Square } from "lucide-react";
import type { FoldDocumentLadder } from "../../../shared/fold-units.mjs";
import { speechText } from "../../editor/markdown";
import { t } from "../../i18n";
import { submitKept, useKept } from "../../kept-drafts";
import type { LiveTutor } from "../tutor-live";
import type { FoldStudyCard } from "./estudio-study";
import { FoldTeachBackTutor } from "./FoldTeachBackTutor";
import { teachBackSections, type TeachBackGrade } from "./recall";
import { stopLabel } from "./stops";
import { useFoldDictation } from "./useFoldDictation";

const answerLimit = 4000;
// Display only: the grader gets the Markdown source.
const plain = (text: string) => speechText(text) || text;

export function FoldTeachBack({ memory, ladder, title, judge, canAccept, busy, save }: {
  memory: string; ladder: FoldDocumentLadder; title: string;
  judge?: LiveTutor["send"]; canAccept: boolean; busy: boolean; save(card: FoldStudyCard): Promise<void>;
}) {
  const sections = useMemo(() => teachBackSections(ladder, title), [ladder, title]);
  const [chosen, setTopic] = useKept(`${memory}\nfold:teach-topic`, 0), [answer, setAnswer] = useKept(`${memory}\nfold:teach`, "");
  const topic = chosen < sections.length ? chosen : 0;
  const [result, setResult] = useState<TeachBackGrade>(), [error, setError] = useState(""), [checking, setChecking] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null), report = useRef<HTMLHeadingElement>(null), worker = useRef<Worker>(null);
  const voice = useFoldDictation(input, text => setAnswer(current => [current.trim(), text].filter(Boolean).join(" ").slice(0, answerLimit)), setError, true);
  const section = sections[topic];

  useEffect(() => () => worker.current?.terminate(), []);
  useLayoutEffect(() => { (result ? report.current : input.current)?.focus({ preventScroll: true }); }, [result]);

  function check() {
    if (!section || !answer.trim() || result || voice.busy() || worker.current) return;
    setError("");
    let job: Worker;
    try { job = new Worker(new URL("./teachBack.worker.ts", import.meta.url), { type: "module" }); }
    catch { setError(t("Tutor could not check this explanation. Try again.")); return; }
    worker.current = job;
    setChecking(true);
    const finish = () => {
      job.terminate();
      if (worker.current !== job) return false;
      worker.current = null;
      setChecking(false);
      return true;
    };
    job.onmessage = ({ data }: MessageEvent<TeachBackGrade>) => { if (finish()) { setResult(data); submitKept(`${memory}\nfold:teach`); } };
    job.onerror = () => { if (finish()) { setError(t("Tutor could not check this explanation. Try again.")); input.current?.focus(); } };
    job.postMessage({ reference: section.facts, answer: answer.trim() });
  }

  function reset() {
    setAnswer(""); setResult(undefined); setError("");
  }

  if (!section) return <p role="status">{t("No Key text to teach back.")}</p>;
  return <div className="fold-teach-back">
    <label className="fold-teach-topic">
      <span>{t("Topic")}</span>
      <select dir="auto" value={topic} disabled={voice.phase !== "idle" || checking || busy}
        onChange={event => { setTopic(Number(event.target.value)); setError(""); setResult(undefined); }}>
        {sections.map(({ title }, i) => <option key={i} value={i}>{plain(title)}</option>)}
      </select>
    </label>
    <p className="exam-cue">{t("Explain this topic in short sentences, as if teaching a beginner.")}</p>
    <form onSubmit={event => { event.preventDefault(); check(); }}>
      <label className="fold-teach-input">
        <span>{t("Your explanation")}</span>
        <textarea ref={input} rows={4} maxLength={answerLimit} dir="auto" value={answer} readOnly={checking || !!result}
          onChange={event => setAnswer(event.target.value)} onKeyDown={event => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && !result) { event.preventDefault(); check(); }
          }} />
      </label>
      {answer.length === answerLimit && !result && <p role="status">{t("Explanation limit reached ({{countLabel}} characters).", { countLabel: answerLimit })}</p>}
      {!result && <div className="exam-actions">
        <button type="button" disabled={checking} aria-disabled={!voice.ready || voice.phase === "starting" || voice.phase === "transcribing" || undefined}
          aria-description={voice.ready ? undefined : t("Voice needs a speech program. Choose voxtype in Omarchy Setup > Defaults > Dictation, or install whisper-cli with a model.")}
          title={voice.ready ? t(voice.phase === "recording" ? "Stop and transcribe" : "Speak your answer") : `${t("Speak your answer")}: ${t("Voice needs a speech program. Choose voxtype in Omarchy Setup > Defaults > Dictation, or install whisper-cli with a model.")}`}
          onClick={() => { if (voice.ready) void voice.toggle(); else setError(t("Voice needs a speech program. Choose voxtype in Omarchy Setup > Defaults > Dictation, or install whisper-cli with a model.")); }}>
          {voice.phase === "recording" ? <Square size={14} aria-hidden="true" /> : <Mic size={14} aria-hidden="true" />}
          {t(voice.phase === "recording" ? "Stop and transcribe" : "Speak your answer")}
        </button>
        {voice.phase !== "idle" && <button type="button" onClick={voice.cancel}>{t("Cancel")}</button>}
        <button type="submit" disabled={!answer.trim() || voice.phase !== "idle" || checking}>{t("Check my answer")}</button>
      </div>}
    </form>
    {voice.phase !== "idle" && <p role="status">{voice.status}</p>}
    {!result && voice.available === false && <p className="exam-wait">{t("Local speech-to-text is unavailable. Type your explanation instead.")}</p>}
    {checking && <p role="status">{t("Checking against {{level}}…", { level: stopLabel("key") })}</p>}
    {error && <p className="srs-error" role="alert">{error}</p>}
    {result && <section className="fold-teach-report" aria-labelledby="fold-teach-report">
      <h3 id="fold-teach-report" tabIndex={-1} ref={report}>{t("Local check")} · {stopLabel("key")}</h3>
      <p>{t("Local word and detail check. Compare with the reference; paraphrases may not match.")}</p>
      <ul>
        {result.facts.map(({ phrase, grade, missing }, i) => <li key={i} data-grade={grade}>
          <strong>{grade === "pass" ? t("Matched") : grade === "miss" ? t("Not matched") : t("Review wording or details")}</strong>
          <q dir="auto">{plain(phrase)}</q>
          {grade === "partial" && missing.length > 0 && <small>{t("Missing: {{tokens}}", { tokens: missing.join(" · ") })}</small>}
        </li>)}
      </ul>
      {result.extra.length > 0 && <p>{t("Unexpected: {{tokens}}", { tokens: result.extra.join(" · ") })}</p>}
      <FoldTeachBackTutor section={section} answer={answer.trim()} judge={judge} canAccept={canAccept} busy={busy} save={save}>
        <button type="button" disabled={busy} onClick={() => { setError(""); setResult(undefined); }}>{t("Edit explanation")}</button>
        <button type="button" disabled={busy} onClick={reset}>{t("Try again")}</button>
      </FoldTeachBackTutor>
    </section>}
  </div>;
}
