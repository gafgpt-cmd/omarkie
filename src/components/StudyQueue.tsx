import { useCallback, useEffect, useRef, useState } from "react";
import { Repeat2 } from "lucide-react";
import SrsPanel from "./SrsPanel";
import { t } from "../i18n";
import type { SrsCard } from "../glass/srs-model";

// The rail entry: due count for this vault, and the review sheet behind it.
export default function StudyQueue({ note, vault, openSource }: { note?: string; vault?: string | null; openSource(card: SrsCard): Promise<void> }) {
  const [count, setCount] = useState(0);
  const [total, setTotal] = useState(0);
  const [open, setOpen] = useState(false);
  const serial = useRef(0);
  const refresh = useCallback(async () => {
    const api = window.desktop?.glass;
    if (!api) return;
    const at = ++serial.current;
    await api({ action: "srs-due", ...(vault ? { vault } : {}) }).then((reply: { ok?: boolean; value?: unknown } | null) => {
      if (!reply?.ok || at !== serial.current) return;
      const value = reply.value as { count?: number; total?: number };
      setCount(value.count ?? 0);
      setTotal(value.total ?? 0);
    }, () => { /* the rail keeps its last count */ });
  }, [vault]);

  useEffect(() => {
    if (!note) return;
    void refresh();
    const timer = setInterval(() => { if (document.visibilityState !== "hidden") void refresh(); }, 60_000);
    const focus = () => void refresh();
    window.addEventListener("focus", focus);
    window.addEventListener("omarkie:study-changed", focus);
    const stop = window.desktop?.onGlassChanged?.((event: { note?: string; action?: string; vault?: string } | undefined) => {
      if (event?.vault && vault && event.vault !== vault) return;
      if (event?.action === "srs-answer" || event?.action === "srs-card" || event?.action === "srs-review" || event?.action === "srs-rescue" || event?.action === "study-set") void refresh();
    });
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", focus);
      window.removeEventListener("omarkie:study-changed", focus);
      stop?.();
    };
  }, [note, vault, refresh]);

  if (!note) return null;
  return <>
    <button type="button" className="study-due" data-srs-open data-srs-count={count} data-srs-total={total} data-due-ready={count > 0 || undefined}
      title={`${t("Spaced repetition: due cards in this vault")}: ${count} ${t("due", { count })} / ${total}`} onClick={() => setOpen(true)}>
      <Repeat2 size={15} aria-hidden="true" /><span>{t("Review")}</span>{total ? <strong className="study-due-count">{count}</strong> : null}
    </button>
    {open && <SrsPanel vault={vault} openSource={openSource} close={() => { setOpen(false); void refresh(); }} />}
  </>;
}
