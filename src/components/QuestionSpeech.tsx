import { useLayoutEffect, useState } from "react";
import { t } from "../i18n";
import { speech } from "../speech";

export function QuestionSpeech({ turn, question }: { turn: string; question?: string }) {
  const [enabled, setEnabled] = useState(false), [error, setError] = useState("");

  useLayoutEffect(() => {
    if (!enabled || !question) return;
    return speech.play(question, failure => {
      if (failure === undefined) return;
      setError(t(failure instanceof Error ? failure.message : String(failure)));
      setEnabled(false);
    });
  }, [enabled, turn, question]);

  if (!window.desktop?.readAloud) return null;
  return <>
    <button type="button" data-question-speech aria-pressed={enabled} onClick={() => { setError(""); setEnabled(!enabled); }}>
      {t("Speak questions")}
    </button>
    {error && <span role="alert">{error}</span>}
  </>;
}
