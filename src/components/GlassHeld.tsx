import { useEffect, useState } from "react";
import { t } from "../i18n";

// Text past the store's limit is never cut or thrown away: it waits here, across folds and restarts, until it fits.
const heldKey = (id: string) => `omarkie-glass-unsaved-${id}`;
export function heldText(id: string) {
  try { return localStorage.getItem(heldKey(id)); } catch { return null; }
}
export function holdText(id: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(heldKey(id));
    else localStorage.setItem(heldKey(id), value);
  } catch { /* storage refused: the page still holds it while it is open */ }
}

// A form field that starts from the text held for it, and holds it again while it is too long.
export function useHeld(id: string, limit: number) {
  const [value, setValue] = useState(() => heldText(id) ?? "");
  useEffect(() => { holdText(id, value.length > limit ? value : null); }, [id, value, limit]);
  return [value, setValue] as const;
}

export function OverLimit({ text, limit }: { text: string; limit: number }) {
  if (text.length <= limit) return null;
  return <p className="glass-sheet-over" role="alert">{t("Too long to save: {{size}} of {{limit}} characters. Shorten it, or copy part of it elsewhere. Your text stays here.",
    { size: text.length.toLocaleString(), limit: limit.toLocaleString() })}</p>;
}
