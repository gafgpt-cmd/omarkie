import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { RescueKind, RescueProposal } from "../../shared/leech-rescue.mjs";
import type { SrsCard } from "../glass/srs-model";
import { t } from "../i18n";
import "./study-review.css";
import { HelpButton } from "./HelpButton";

interface Preview { card: SrsCard; proposals: RescueProposal[]; version: string; vault: string }

export default function LeechRescue({ id, vault, close }: { id: string; vault?: string | null; close(): void }) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [kind, setKind] = useState<RescueKind | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const saving = useRef(false), dialog = useRef<HTMLDialogElement>(null);
  const proposal = preview?.proposals.find(item => item.kind === kind);
  const labels = { split: t("Split into atomic cards"), rewrite: t("Rewrite as a cloze"), mnemonic: t("Add a mnemonic") };

  useLayoutEffect(() => {
    const previous = document.activeElement;
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
    dialog.current?.focus();
    return () => { if (previous instanceof HTMLElement && previous.isConnected) previous.focus(); };
  }, []);
  useEffect(() => {
    let live = true;
    window.desktop?.glass?.({ action: "srs-rescue", id, ...(vault ? { vault } : {}) }).then((reply: { ok?: boolean; error?: string; value?: unknown } | null) => {
      if (!live) return;
      if (!reply?.ok) { setError(t(reply?.error || "Could not rescue the card.")); return; }
      const value = reply.value as Preview;
      setPreview(value); setKind(value.proposals[0]?.kind ?? null);
    }, () => { if (live) setError(t("Could not rescue the card.")); });
    return () => { live = false; };
  }, [id, vault]);

  async function confirm() {
    if (!preview || !proposal || saving.current) return;
    saving.current = true; setBusy(true); setError("");
    try {
      const reply = await window.desktop?.glass?.({ action: "srs-rescue", id, ...(vault ? { vault } : {}), kind, version: preview.version,
        expectedVault: preview.vault, confirmed: true });
      if (!reply?.ok) throw new Error(t(reply?.error || "Could not rescue the card."));
      window.dispatchEvent(new CustomEvent("omarkie:study-changed"));
      close();
    } catch (failure) { setError(failure instanceof Error ? failure.message : t("Could not rescue the card.")); }
    finally { saving.current = false; setBusy(false); }
  }

  return createPortal(<dialog ref={dialog} className="srs-panel leech-rescue" data-leech-rescue aria-label={t("Leech rescue")} tabIndex={-1}
    onCancel={event => { event.preventDefault(); if (!saving.current) close(); }} onKeyDown={event => event.stopPropagation()}>
    <header className="srs-head" role="none"><strong>{t("Leech rescue")}</strong><HelpButton topic="leech" />
      <button type="button" className="srs-close" aria-label={t("Close")} disabled={busy} onClick={close}>×</button></header>
    <p>{t("Study cards only. Markdown is unchanged.")}</p>
    {preview && <>
      <small>{t("Repeated lapses: {{n}}", { n: preview.card.lapses })}</small>
      <h3>{t("Original card")}</h3><p>{preview.card.front}</p><p>{preview.card.back}</p>
      <div className="srs-actions" role="group" aria-label={t("Leech rescue")}>
        {preview.proposals.map(item => <button key={item.kind} type="button" data-rescue-kind={item.kind} disabled={busy}
          aria-pressed={kind === item.kind} onClick={() => setKind(item.kind)}>{labels[item.kind]}</button>)}
      </div>
      {proposal ? <><h3>{t("Proposed cards")}</h3><ol>{proposal.cards.map((card, index) => <li key={index}>
        <p><strong>{card.front}</strong></p><p>{card.back}</p></li>)}</ol></>
        : <p>{t("No safe offline suggestion for this card.")}</p>}
    </>}
    {error && <p className="srs-error" role="alert">{error}</p>}
    <div className="srs-actions"><button type="button" data-rescue-confirm disabled={!proposal || busy} onClick={() => void confirm()}>{t("Confirm rescue")}</button>
      <button type="button" disabled={busy} onClick={close}>{t("Cancel")}</button></div>
  </dialog>, document.body);
}
