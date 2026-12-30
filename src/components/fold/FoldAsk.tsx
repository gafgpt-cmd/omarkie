import { useEffect, useRef, useState } from "react";
import { Sparkles } from "lucide-react";
import type { AskLoss, FoldLineAnswer, GroundedAsk } from "../../../shared/fold-ask.mjs";
import type { PayloadClass } from "../../../shared/fold-check.mjs";
import { host } from "../../host";
import { t } from "../../i18n";
import type { FoldRouteView } from "../../types";
import { foldLoss } from "./foldLoss";
import { stopLabel } from "./stops";

const classLabel = (cls: PayloadClass) => ({
  negation: t("Negation"), restriction: t("Restriction"), condition: t("Condition"), uncertainty: t("Uncertainty"),
  number: t("Number"), scope: t("Scope"), attribution: t("Attribution"),
})[cls];

function reasonText(answer: FoldLineAnswer) {
  const level = stopLabel(answer.stop);
  switch (answer.reason) {
    case "full": return t("Full shows every word the author wrote.");
    case "whole": return t("Nothing was dropped: the whole line fits {{level}}.", { level });
    case "heading": return t("Section titles stay through Takeaway, so every line keeps its place.");
    case "raw": return t("Tables, code, math and images never vanish: they stay whole at every stop.");
    case "code": return t("Long code folds to its line count at {{level}}; the code stays in the note.", { level });
    case "table": return t("{{level}} keeps a table's first rows.", { level });
    case "brief": return t("{{level}} keeps the first two sentences of each paragraph.", { level });
    case "list": return t("{{level}} keeps the first sentence of each list item.", { level });
    case "key": return t("{{level}} keeps the first sentence of each paragraph.", { level });
    case "list-top": return t("{{level}} keeps the first sentence of each top item; nested items fold away.", { level });
    case "section": return t("{{level}} keeps one line per section: this paragraph opens its section, so its first sentence stands for it.", { level });
    case "document": return t("{{level}} keeps one line for the whole note: this paragraph opens it, so its first sentence stands for it.", { level });
    case "guard": return t("A shorter stop never shows more words, so this line keeps its {{previous}} text.", { previous: stopLabel(answer.previous ?? "full") });
    case "hidden": return t("{{level}} folds this line away.", { level });
  }
}

const Line = ({ line }: { line: number }) => <span className="fold-ask-line">{t("line {{line}}", { line })}</span>;

type Model = { state: "idle" } | { state: "asking"; id: string } | { state: "done"; answer: GroundedAsk; label: string } | { state: "error"; message: string };
const codeOf = (error: unknown) => error && typeof error === "object" && "code" in error && typeof error.code === "string" ? error.code : undefined;

function askError(error: unknown) {
  const code = codeOf(error);
  if (code === "FOLD_ASK_UNQUOTED") return t("The model did not quote the note, so only the local answer is shown.");
  if (code === "FOLD_NO_AGENT") return t("No agent picked up the question. Start your agent with omarkie-axi fold poll --wait.");
  if (code === "FOLD_AGENT_TIMEOUT") return t("The agent did not answer in time.");
  return error instanceof Error ? error.message : String(error);
}

// OM-125 "Pregunta al pliegue": the Tutor explains one folded line. The local answer comes from the fold rules and
// shows at once; a model answer runs only on its button, only on a ready OM-111 route, and is labelled AI.
export function FoldAsk({ answer, shown, note, vault, saved, open }: { answer: FoldLineAnswer; shown: string; note: string | undefined; vault?: string | null; saved: boolean; open(): void }) {
  const [lost, setLost] = useState<AskLoss | "failed" | null>(answer.lostText ? null : []);
  useEffect(() => {
    let live = true;
    foldLoss(shown, answer.lostText).then(value => { if (live) setLost(value); }, () => { if (live) setLost("failed"); });
    return () => { live = false; };
  }, [answer, shown]);
  const [route, setRoute] = useState<FoldRouteView | null>(null);
  const [model, setModel] = useState<Model>({ state: "idle" });
  const asking = useRef<string | null>(null);
  // Each model state swaps the focused button out; focus moves to its successor so Esc and Tab keep working.
  const card = useRef<HTMLDivElement>(null), refocus = useRef(false);
  const keepFocus = () => { refocus.current = !!card.current?.contains(document.activeElement); };
  useEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    card.current?.querySelector<HTMLElement>(".fold-ask-model button, .fold-ask-ai")?.focus({ preventScroll: true });
  }, [model.state]);
  const canAsk = !!host.foldAsk && !!host.foldGet && !!note && saved;
  useEffect(() => {
    if (!canAsk) return;
    let live = true;
    host.foldGet!({ note: note!, slot: "ladder", vault: vault ?? undefined }).then(state => { if (live) setRoute(state.route); }, error => { if (live) setModel({ state: "error", message: askError(error) }); });
    return () => { live = false; };
  }, [canAsk, note, vault]);
  useEffect(() => () => { const id = asking.current; if (id) void host.foldAsk?.({ id, action: "cancel" }).catch(() => {}); }, []);
  async function ask() {
    if (!route?.ready || !note) return;
    const id = crypto.randomUUID();
    asking.current = id;
    keepFocus();
    setModel({ state: "asking", id });
    try {
      const result = await host.foldAsk!({ id, note, vault: vault ?? undefined, elementId: answer.elementId, hash: answer.hash, stop: answer.stop });
      if (asking.current !== id || !("answer" in result)) return;
      const view = result.route, label = view.route === "agent" ? `${view.agent ?? ""} · ${view.model ?? ""}` : `Payload · ${view.model ?? ""}`;
      keepFocus();
      setModel({ state: "done", answer: result.answer, label });
    } catch (error) {
      if (asking.current === id && codeOf(error) !== "FOLD_CANCELLED") { keepFocus(); setModel({ state: "error", message: askError(error) }); }
    } finally { if (asking.current === id) asking.current = null; }
  }
  function cancel() {
    const id = asking.current;
    asking.current = null;
    keepFocus();
    setModel({ state: "idle" });
    if (id) void host.foldAsk?.({ id, action: "cancel" }).catch(() => {});
  }
  const modelName = route?.model ?? route?.agent ?? "";
  // The button names the model and says where the text goes before anything is sent.
  const offer = route && <p className="fold-peek-meta">
    <span>{t("Sends this line and the lines it stands for to {{destination}}.", { destination: route.egress.destination ?? "" })}</span>
    <button type="button" className="fold-peek-open" onClick={() => void ask()}>{t("Ask {{model}}", { model: modelName })}</button>
  </p>;
  return <div ref={card} className="fold-peek-card fold-ask-card" role="group" aria-label={t("Why this line?")}>
    <header className="fold-ask-head">
      <span className="fold-ask-title"><Sparkles size={14} aria-hidden="true" /><strong>{t("Tutor")}</strong> {t("Why this line?")}</span>
      <span className="fold-ask-label" data-by="local">{t("Local · fold rules, no model")}</span>
    </header>
    <p className="fold-ask-heading">{t("Why it is here")}</p>
    <p>{reasonText(answer)}</p>
    {answer.kept.map(span => <blockquote key={span.start} className="fold-ask-quote" data-kept=""><q>{span.quote}</q> <Line line={span.line} /></blockquote>)}
    <p className="fold-ask-heading">{t("What was dropped")}</p>
    {answer.dropped.length ? <ul className="fold-ask-list">
      {answer.dropped.map(span => <li key={span.start}><q>{span.quote}</q> <Line line={span.line} /></li>)}
    </ul> : <p className="fold-ask-muted">{t("Nothing was dropped from this line.")}</p>}
    {answer.droppedMore > 0 && <p className="fold-ask-muted">{t("And {{number}} more passages.", { number: answer.droppedMore })}</p>}
    {answer.absorbed.length > 0 && <>
      <p className="fold-ask-heading">{t("Lines this one stands for")}</p>
      <ul className="fold-ask-list">
        {answer.absorbed.map(entry => <li key={entry.elementId}>{entry.quote && <q>{entry.quote}</q>}{entry.more && <span className="fold-ask-muted" aria-hidden="true"> …</span>} <Line line={entry.line} /></li>)}
      </ul>
      {answer.absorbedMore > 0 && <p className="fold-ask-muted">{t("And {{number}} more lines.", { number: answer.absorbedMore })}</p>}
    </>}
    {answer.lostText && <>
      <p className="fold-ask-heading">{t("Meaning dropped at {{level}}", { level: stopLabel(answer.stop) })}</p>
      {lost === null ? <p className="fold-ask-muted fold-ask-wait" role="status">{t("Checking negations, conditions and numbers…")}</p>
        : lost === "failed" ? <p className="fold-ask-muted">{t("The meaning check could not run.")}</p>
        : !lost.length ? <p className="fold-ask-muted">{t("Nothing the checker tracks was dropped.")}</p>
        : <ul className="fold-ask-chips">
            {lost.map(entry => <li key={entry.class}><span>{classLabel(entry.class)}</span> {entry.tokens.join(" · ")}</li>)}
          </ul>}
    </>}
    <div className="fold-ask-model">
      {!canAsk ? <p className="fold-ask-muted">{note && !saved ? t("Save the note to ask a model.") : t("Open the note from a folder to ask a model.")}</p>
        : model.state === "error" ? <><p className="fold-ask-error" role="alert">{model.message}</p>{route?.ready && offer}</>
        : !route ? null
        : !route.ready ? <p className="fold-ask-muted">{route.message}</p>
        : model.state === "idle" ? offer
        : model.state === "asking" ? <p className="fold-peek-meta" role="status">
            <span>{t("Asking {{model}}…", { model: modelName })}</span>
            <button type="button" className="fold-peek-open" onClick={cancel}>{t("Cancel")}</button>
          </p>
        : <section className="fold-ask-ai" aria-label={t("AI answer")} tabIndex={-1}>
            <span className="fold-ask-label" data-by="model">{t("AI · {{route}}", { route: model.label })}</span>
            {model.answer.why && <p>{model.answer.why}</p>}
            {model.answer.dropped && <p>{model.answer.dropped}</p>}
            <ul className="fold-ask-list">{model.answer.quotes.map(span => <li key={span.start}><q>{span.quote}</q> <Line line={span.line} /></li>)}</ul>
            {model.answer.rejected > 0 && <p className="fold-ask-muted">{t("Quotes not found in the note were left out: {{number}}.", { number: model.answer.rejected })}</p>}
          </section>}
    </div>
    <p className="fold-peek-meta">
      <span>{t("Source · line {{line}}", { line: answer.line })}</span>
      <button type="button" className="fold-peek-open" onClick={open}>{t("Open in editor")} <kbd aria-hidden="true">⇧↵</kbd></button>
    </p>
  </div>;
}
