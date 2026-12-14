import { RenderedHtml } from "./RenderedHtml";
import { useEffect, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import { payloadQuestionLength } from "../../shared/payload-endpoint.mjs";
import { host } from "../host";
import { t } from "../i18n";
import type { Preferences } from "../preferences";
import { PayloadNotice, payloadConnection, renderPayload, validPayloadSource } from "./payload-controls";
import { useRightPanel } from "./right-panel";
import "./payload.css";

export default function PayloadPanel({ mode, source, selection, preferences, editable, append, configure, close }: {
  mode: "summary" | "question"; source: string; selection: boolean; preferences: Preferences;
  editable: boolean; append(markdown: string): void; configure(): void; close(): void;
}) {
  const [summary, setSummary] = useState("");
  const [answer, setAnswer] = useState("");
  const [question, setQuestion] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [inserted, setInserted] = useState(false);
  const pending = useRef(false);
  const panel = useRef<HTMLElement>(null);
  const side = useRightPanel("payload");
  useEffect(() => { panel.current?.focus(); }, []);
  const connection = payloadConnection(preferences);
  const validSource = useMemo(() => validPayloadSource(source), [source]);
  const summaryHtml = useMemo(() => summary ? renderPayload(summary) : "", [summary]);

  async function send(ask: boolean) {
    if (pending.current || !connection || !validSource || (ask && !question.trim())) return;
    pending.current = true;
    setBusy(true);
    setError("");
    if (ask) setAnswer("");
    try {
      const result = await host.payloadRequest!({
        ...connection, source, ...(ask ? { question: question.trim() } : {}),
      });
      if (ask) { setAnswer(renderPayload(result)); setQuestion(""); }
      else {
        // Model output may try to load remote resources when inserted into the note.
        setSummary(result.replace(/!\[/g, "&#33;[").replace(/<(?=[A-Za-z!/?])/g, "&lt;"));
        setInserted(false);
      }
    } catch (err) { setError((err as Error).message); }
    finally { pending.current = false; setBusy(false); }
  }

  return <aside className="payload-panel" ref={panel} tabIndex={-1} aria-label={t("Payload")} {...side.attributes} onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); close(); } }}>
    {side.edge}
    <header><h2>{t("Payload")}</h2><div className="right-panel-actions">{side.toggle}
      <button type="button" className="icon-button" aria-label={t("Close Payload")} title={t("Close Payload")} onClick={close}><X size={16} /></button></div></header>
    <div className="payload-body">
      <PayloadNotice origin={connection?.confirmedOrigin} enabled={preferences.payloadEnabled} selection={selection} configure={configure} />
      {!validSource && <p className="form-error">{t("Select non-empty text up to 24 KB to use Payload.")}</p>}
      {mode === "summary" && !summary && <button type="button" className="primary-button" aria-describedby="payload-send-notice" disabled={!connection || !validSource || busy} onClick={() => void send(false)}>{t("Send text for summary")}</button>}
      {summary && <section aria-label={t("Payload summary")}>
        <RenderedHtml className="payload-result" html={summaryHtml} />
        <button type="button" disabled={!editable || inserted} onClick={() => {
          try { append(summary); setInserted(true); setError(""); }
          catch (err) { setError((err as Error).message); }
        }}>{inserted ? t("Callout inserted") : t("Append as callout")}</button>
      </section>}
      {(mode === "question" || summary) && <form aria-describedby="payload-send-notice" onSubmit={event => { event.preventDefault(); void send(true); }}>
        <label className="workspace-field">{t("Ask one question about this text")}<input type="text" autoComplete="off" maxLength={payloadQuestionLength} value={question} onChange={event => setQuestion(event.target.value)} disabled={busy} /></label>
        <button className="primary-button" disabled={!connection || !validSource || busy || !question.trim()}>{t("Send question")}</button>
      </form>}
      {busy && <p role="status">{t("Waiting for Payload…")}</p>}
      {error && <p role="alert" className="form-error">{error}</p>}
      {answer && <RenderedHtml as="section" aria-label={t("Payload answer")} className="payload-result" html={answer} />}
    </div>
  </aside>;
}
