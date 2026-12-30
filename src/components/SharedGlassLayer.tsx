import { useEffect, useEffectEvent, useState } from "react";
import { createPortal } from "react-dom";
import type { EditorHandle } from "../editor/MarkdownEditor";
import { indexBlocks, liveBlocks, matchIndexed, type GlassAnchor } from "../glass/anchor-map";
import { kindOf, magnetLabel } from "../../shared/glass-labels.mjs";
import { host } from "../host";
import { t } from "../i18n";
import "./shared-glass.css";

interface SharedMagnet { id: string; fields: Record<string, unknown> & { anchor?: GlassAnchor }; kind?: string | null }

// Shared cards sit after the source, not over it, and never write to the journal.
export default function SharedGlassLayer({ root, editor, note, vault }: {
  root: HTMLElement; editor: () => EditorHandle | undefined; note?: string; vault?: string | null;
}) {
  const [magnets, setMagnets] = useState<SharedMagnet[]>([]);
  const [sources, setSources] = useState<Record<string, HTMLElement>>({});
  const [error, setError] = useState("");
  useEffect(() => {
    if (!note || !host.sharedGlass) return;
    let live = true;
    void host.sharedGlass(note, vault ?? undefined).then(value => { if (live) setMagnets(Array.isArray(value?.magnets) ? value.magnets : []); },
      failure => { if (live) setError((failure as Error).message); });
    return () => { live = false; };
  }, [note, vault]);
  const activeEditor = useEffectEvent(editor);
  useEffect(() => {
    if (!magnets.length) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const blocks = liveBlocks(activeEditor()?.readingContext(), root);
      const index = indexBlocks(blocks);
      const byLine = new Map(blocks.map(block => [block.line, block.element]));
      const next: Record<string, HTMLElement> = {};
      for (const magnet of magnets) {
        const anchor = magnet.fields?.anchor;
        const line = anchor ? matchIndexed(index, anchor) : null;
        const element = line === null ? undefined : byLine.get(line);
        if (element) next[magnet.id] = element;
      }
      setSources(previous => Object.keys(previous).length === Object.keys(next).length
        && Object.keys(next).every(id => previous[id] === next[id]) ? previous : next);
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
    schedule();
    const observer = new ResizeObserver(schedule);
    observer.observe(root);
    window.addEventListener("scroll", schedule, true);
    return () => { if (frame) cancelAnimationFrame(frame); observer.disconnect(); window.removeEventListener("scroll", schedule, true); };
  }, [magnets, root]);
  const shown = magnets.filter(magnet => sources[magnet.id]);
  // The editor redraws the note and drops any node it did not make, so the panel lives in the scroller after it.
  const scroller = root.parentElement;
  if (!scroller) return null;
  return createPortal(<details className="shared-glass-layer" data-shared-glass="on" aria-label={t("Shared glass (read-only)")} open>
    <summary>{t("Shared glass (read-only)")}</summary>
    {error && <p role="alert">{error}</p>}
    {shown.map(magnet => {
      const kind = kindOf(magnet), fields = magnet.fields ?? {};
      const label = magnetLabel(kind, fields, t);
      const text = kind === "sticky" ? String(fields.text ?? "") : kind === "comment"
        ? (Array.isArray(fields.thread) ? fields.thread.filter(entry => entry && typeof entry.text === "string").map(entry => entry.text).join("\n") : String(fields.text ?? ""))
        : kind === "card" ? [fields.question, fields.answer].filter(value => typeof value === "string" && value.trim() && value.trim() !== label).join("\n")
        : "";
      return <article key={magnet.id} className="shared-glass-card" data-kind={kind}>
        <strong>{label}</strong>
        {text && text.trim() !== label && <p>{text}</p>}
        <small>{t("Shared · read-only")}</small>
        <button type="button" onClick={() => sources[magnet.id]?.scrollIntoView({ block: "center" })}>{t("Jump to source")}</button>
      </article>;
    })}
  </details>, scroller);
}
