import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { speechText } from "../../editor/markdown";
import { t } from "../../i18n";
import type { LiveTutor } from "../tutor-live";
import { CardOffer } from "./CardOffer";
import type { FoldStudyCard } from "./estudio-study";
import { teachBackCard, teachBackKey, teachBackMisses, type TeachBackMiss, type TeachBackSection } from "./recall";
import { stopLabel } from "./stops";

// What the Tutor bridge takes for a passage and for a quote.
const passageLimit = 24_000;
const plain = (text: string) => speechText(text) || text;

/** Tutor's comparison under a local result. It unmounts with that result, so a late answer never lands on a newer explanation. */
export function FoldTeachBackTutor({ section, answer, judge, canAccept, busy, save, children }: {
  section: TeachBackSection; answer: string; judge?: LiveTutor["send"];
  canAccept: boolean; busy: boolean; save(card: FoldStudyCard): Promise<void>; children: ReactNode;
}) {
  const [pending, setPending] = useState(false), [misses, setMisses] = useState<TeachBackMiss[]>(), [error, setError] = useState("");
  const live = useRef(true), ask = useRef<HTMLButtonElement>(null), heading = useRef<HTMLHeadingElement>(null), asked = useRef(false);
  const key = teachBackKey(section);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  // The answer replaces the button: it takes the focus, and the view, only if the reader stayed there.
  useLayoutEffect(() => {
    if (!misses || !asked.current) return;
    heading.current?.focus({ preventScroll: true });
    heading.current?.parentElement?.scrollIntoView({ block: "nearest" });
  }, [misses]);

  async function compare() {
    if (!judge || pending || misses) return;
    setPending(true); setError("");
    try {
      const reply = await judge({ verb: "teach", anchor: { block: key, quote: answer, line: section.units[0].line,
        headings: section.units[0].headings.slice(-6) } }, t("What did I miss or get wrong?"), "curtain", true);
      if (!live.current) return;
      if (!reply) throw new Error(t("AI feedback unavailable."));
      const found = teachBackMisses(section, reply.points ?? [null]);
      if (!found) throw new Error(t("Tutor did not return a valid verdict. Try again."));
      asked.current = document.activeElement === ask.current;
      setMisses(found);
    } catch (failure) {
      if (live.current) setError((failure as Error).message);
    } finally {
      if (live.current) setPending(false);
    }
  }

  return <>
    {misses && <section className="fold-teach-ai" aria-labelledby="fold-teach-ai">
      <h3 id="fold-teach-ai" tabIndex={-1} ref={heading}>{t("AI")} · {stopLabel("key")}</h3>
      <p>{t(misses.length ? "AI can be wrong. Compare each point with its Key line." : "AI found nothing missed or wrong.")}</p>
      <ul>
        {misses.map((miss, i) => <li key={i} data-grade={miss.verdict === "wrong" ? "miss" : "partial"}>
          <strong>{t(miss.verdict === "wrong" ? "Wrong" : "Missed")}</strong>
          <q dir="auto">{plain(section.facts[miss.fact])}</q>
          <span dir="auto">{plain(miss.note)}</span>
          <div className="exam-actions">
            <CardOffer draft={() => teachBackCard(section, miss)} canAccept={canAccept} busy={busy} save={save} report={setError} preview />
          </div>
        </li>)}
      </ul>
      {misses.length > 0 && !canAccept && <small className="exam-wait">{t("Save a writable vault note to make cards.")}</small>}
    </section>}
    {pending && <p role="status" className="exam-wait">{t("Waiting for Tutor…")}</p>}
    {error && <p className="srs-error" role="alert">{error}</p>}
    <div className="exam-actions">
      {judge && !misses && key.length <= passageLimit &&
        <button ref={ask} type="button" aria-disabled={pending || undefined} onClick={() => void compare()}>{t("Ask AI what I missed")}</button>}
      {children}
    </div>
  </>;
}
