import { useState } from "react";
import { host } from "../host";
import { parseBase } from "../../shared/bases.mjs";
import { t } from "../i18n";

// The text of a `.base` file, edited in place where the host can save one (the phone companion).
export function BaseSource({ relative, source, done, changed, edited }: { relative: string; source: string; done(): void; changed(): void; edited(dirty: boolean): void }) {
  const [text, setText] = useState(source), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const parsed = parseBase(text);
  const problem = parsed.error ? parsed.message || t("This text is not a valid Base.") : "";
  async function save() {
    setBusy(true); setError("");
    try { await host.saveBase!(relative, text, source); changed(); done(); }
    catch (failure) { setError((failure as Error).message); setBusy(false); }
  }
  return <form className="base-source" onSubmit={event => { event.preventDefault(); void save(); }}>
    <textarea aria-label={t("Base source")} value={text} rows={14} spellCheck={false} autoCapitalize="off" autoCorrect="off" onChange={event => { setText(event.target.value); edited(event.target.value !== source); }} />
    {problem && <p className="form-error" role="status">{problem}</p>}
    {error && <p className="form-error" role="alert">{error}</p>}
    <div className="dialog-actions">
      <button type="button" disabled={busy} onClick={done}>{t("取消")}</button>
      <button type="submit" className="primary-button" disabled={busy || !!problem || text === source}>{t("Save")}</button>
    </div>
  </form>;
}
