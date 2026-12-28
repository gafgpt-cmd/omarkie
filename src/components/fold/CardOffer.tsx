import { useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { speechText } from "../../editor/markdown";
import { t } from "../../i18n";
import type { FoldStudyCard } from "./estudio-study";

/** Make card → Accept or Cancel → Accepted. Nothing is saved before Accept. */
export function CardOffer({ draft, canAccept, busy, save, report, preview, accepted }: {
  draft(): FoldStudyCard | null; canAccept: boolean; busy: boolean;
  save(card: FoldStudyCard): Promise<void>; report(error: string): void;
  /** Shows the card's question while it waits for Accept, where the view does not already show it. */
  preview?: boolean;
  /** Takes the focus Accept leaves; the Accepted status takes it otherwise. */
  accepted?(): void;
}) {
  const [proposal, setProposal] = useState<FoldStudyCard | null>(null), [done, setDone] = useState(false);
  const makeButton = useRef<HTMLButtonElement>(null), acceptButton = useRef<HTMLButtonElement>(null);
  const status = useRef<HTMLSpanElement>(null), hadProposal = useRef(false);
  // The control just pressed is replaced: Make card by Accept, Accept by its status.
  useLayoutEffect(() => {
    if (proposal) acceptButton.current?.focus({ preventScroll: true });
    else if (hadProposal.current) makeButton.current?.focus({ preventScroll: true });
    hadProposal.current = !!proposal;
  }, [proposal]);
  const leave = useEffectEvent(() => { if (accepted) accepted(); else status.current?.focus({ preventScroll: true }); });
  useLayoutEffect(() => { if (done) leave(); }, [done]);

  async function accept() {
    if (!proposal || !canAccept || busy) return;
    report("");
    try {
      await save(proposal);
      setDone(true);
    } catch (failure) { report((failure as Error).message); }
  }

  if (!proposal) return <button ref={makeButton} type="button" disabled={!canAccept || busy} onClick={() => {
    const card = draft();
    if (card) setProposal(card); else report(t("Could not accept the card."));
  }}>{t("Make card")}</button>;
  if (done) return <span ref={status} role="status" tabIndex={-1}>{t("Accepted")}</span>;
  const question = speechText(proposal.front) || proposal.front;
  return <>
    {preview && <span className="fold-card-question" dir="auto">{question}</span>}
    <button ref={acceptButton} type="button" disabled={!canAccept || busy} aria-label={t("Accept card: {{question}}", { question })}
      onClick={() => void accept()}>{t("Accept")}</button>
    <button type="button" disabled={busy} onClick={() => setProposal(null)}>{t("Cancel")}</button>
  </>;
}
