import { useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { patientDraft, patientHandoutHtml, type PatientSection } from "../../../shared/fold-patient.mjs";
import type { DocumentUnit } from "../../../shared/fold-units.mjs";
import { host } from "../../host";
import { submitKept, useKept } from "../../kept-drafts";
import { language, t } from "../../i18n";

const names = {
  overview: t("What you need to know"), expect: t("What to expect"), care: t("Home care"),
  medicines: t("Medicines"), warning: t("When to get help"), followup: t("Contact and follow-up"),
};
const keys = Object.keys(names) as PatientSection[];

export function FoldPatient({ memory, content, units, close }: { memory: string; content: string; units: readonly DocumentUnit[]; close(): void }) {
  const [fresh, setFresh] = useState(() => ({ source: content, draft: patientDraft(units) }));
  // Kept only once typed in: an untouched draft follows the note.
  // `changed`: the reader kept a draft written before the note changed.
  const [typed, setTyped] = useKept<typeof fresh & { changed?: boolean } | null>(`${memory}\nfold:patient`, null);
  const { source, draft } = typed ?? fresh;
  const changed = !!typed?.changed;
  const [showSource, setShowSource] = useState(false), [preview, setPreview] = useState(false), [reviewed, setReviewed] = useState(false);
  const [saving, setSaving] = useState(false), [error, setError] = useState(false), [saved, setSaved] = useState(false);
  const modal = useRef<HTMLDialogElement>(null), heading = useRef<HTMLElement>(null), busy = useRef(false);
  const titleId = useId(), introId = useId(), title = t("Patient handout");
  const stale = source !== content;
  const sections = keys.flatMap(key => {
    const text = draft[key].trim();
    return text ? [{ key, label: names[key], text }] : [];
  });

  useLayoutEffect(() => {
    const dialog = modal.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  useLayoutEffect(() => {
    heading.current?.focus();
    if (modal.current) modal.current.scrollTop = 0;
  }, [preview, stale]);

  const replace = <button type="button" disabled={saving} onClick={() => { setFresh({ source: content, draft: patientDraft(units) }); setTyped(null); edit(); }}>{t("Replace draft from note")}</button>;
  function edit() { setPreview(false); setShowSource(false); setReviewed(false); setSaved(false); setError(false); }
  async function save() {
    if (!preview || !reviewed || stale || !sections.length || busy.current) return;
    busy.current = true; setSaving(true); setSaved(false); setError(false);
    try {
      const file = await host.exportHtml(title, patientHandoutHtml(language, title, sections));
      if (file || !window.desktop) { setSaved(true); submitKept(`${memory}\nfold:patient`); }
    } catch { setError(true); }
    finally { busy.current = false; setSaving(false); }
  }

  return createPortal(<dialog ref={modal} className="exam-panel estudio-exam fold-patient" role="dialog" aria-labelledby={titleId}
    aria-describedby={introId} onKeyDown={event => event.stopPropagation()}
    onCancel={event => { event.preventDefault(); if (!busy.current) close(); }}>
    <header className="exam-head">
      <strong id={titleId} ref={heading} tabIndex={-1}>{title}</strong>
      <button type="button" className="exam-close" aria-label={t("Close")} disabled={saving} onClick={close}>×</button>
    </header>
    <p id={introId} className="fold-patient-intro">{t("Local draft. Check the original, add missing instructions, and remove private details before sharing.")}</p>
    {stale ? <>
      <p role="alert">{t("The note changed. Rebuild the draft from the current note before sharing.")}</p>
      <div className="exam-actions">
        <button type="button" onClick={() => { setTyped({ source: content, draft, changed: true }); edit(); }}>{t("Keep my draft")}</button>
        {replace}
      </div>
    </> : <>
      {changed && <div className="exam-actions" data-patient-changed>
        <p role="status">{t("The note changed after this draft was written. Check it against the original.")}</p>
        {replace}
      </div>}
      {preview ? <>
      <article className="fold-patient-sheet" aria-label={title}>
        <h2>{title}</h2>
        {sections.map(({ key, label, text }) => <section key={key} data-section={key}>
          <h3>{label}</h3><p dir="auto">{text}</p>
        </section>)}
      </article>
      <label className="fold-patient-review"><input type="checkbox" checked={reviewed} disabled={saving}
        onChange={event => { setReviewed(event.target.checked); setSaved(false); }} />{t("I checked the wording, instructions, and private details.")}</label>
      <div className="exam-actions fold-patient-actions">
        <button type="button" disabled={saving} onClick={edit}>{t("Edit handout")}</button>
        <button type="button" aria-disabled={!reviewed || saving} onClick={() => void save()}>{t("Save printable handout")}</button>
        {saved && <span role="status">{t("Handout saved as printable HTML.")}</span>}
        {error && <span role="alert">{t("Could not save the handout. Try again.")}</span>}
      </div>
      </> : <>
      {!sections.length && <p role="status">{t("No matching sections. Use the original note to fill in the handout.")}</p>}
      <details onToggle={event => setShowSource(event.currentTarget.open)}>
        <summary>{t("View original note")}</summary>
        {showSource && <pre dir="auto" tabIndex={0}>{source}</pre>}
      </details>
      <div className="fold-patient-fields">
        {keys.map(key => <label key={key} data-section={key}>{names[key]}
          <textarea rows={Math.min(5, Math.max(2, Math.ceil(draft[key].length / 80)))} dir="auto" value={draft[key]}
            onChange={event => { const value = event.target.value; setTyped(previous => ({ source, changed, draft: { ...(previous?.draft ?? draft), [key]: value } })); }} />
        </label>)}
      </div>
      <div className="exam-actions fold-patient-actions">
        <button type="button" disabled={!sections.length} onClick={() => setPreview(true)}>{t("Preview handout")}</button>
      </div>
      </>}
    </>}
  </dialog>, document.body);
}
