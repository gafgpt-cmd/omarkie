import { Link, Play, X } from "lucide-react";
import { glassLayerOf } from "../../shared/glass-layers.mjs";
import { isQuoteMark, isVideoUrl, webUrl, type QuoteMarkKind } from "../../shared/glass-quote-marks.mjs";
import type { GlassAnchor } from "../glass/anchor-map";
import { defaultHighlightColour, highlightKey } from "../../shared/highlight-colours.mjs";
import { highlightFill } from "../highlight-style";
import { t } from "../i18n";

export type QuoteBox = { x: number; y: number; w: number; h: number };
export interface QuoteMark {
  id: string; kind: QuoteMarkKind; anchor?: GlassAnchor; quote: string;
  color?: string; url?: string; title?: string; revealed?: boolean;
}

export function quoteFromMagnet(magnet: { id: string; kind?: string | null; fields?: Record<string, unknown> }): QuoteMark | undefined {
  const fields = magnet.fields ?? {}, kind = (fields.kind as string | undefined) ?? magnet.kind;
  if (!isQuoteMark(kind) || typeof fields.quote !== "string" || !fields.quote) return undefined;
  const url = kind === "link" ? webUrl(fields.url) : null;
  if (kind === "link" && !url) return undefined;
  return {
    id: magnet.id, kind, quote: fields.quote,
    ...(fields.anchor && typeof fields.anchor === "object" ? { anchor: fields.anchor as GlassAnchor } : {}),
    ...(kind === "highlight" ? { color: typeof fields.color === "string" ? fields.color : defaultHighlightColour } : {}),
    ...(url ? { url } : {}),
    ...(typeof fields.title === "string" && fields.title ? { title: fields.title } : {}),
    ...(kind === "cover" ? { revealed: fields.revealed === true } : {}),
  };
}

// Highlight, cover and link sit on the exact words they quote: the boxes come from the page's own text, so a
// reflow or a theme change moves them with the words.
export default function GlassQuoteMarks({ marks, boxes, onToggle, onDelete }: {
  marks: readonly QuoteMark[]; boxes: Record<string, QuoteBox[]>; onToggle(id: string, revealed: boolean): void; onDelete(id: string): void;
}) {
  return <div className="glass-quote-marks">{marks.map(mark => {
    const parts = boxes[mark.id];
    if (!parts?.length) return null;
    const first = parts[0], last = parts.at(-1) ?? first, layer = glassLayerOf(mark.kind) ?? "notes";
    const remove = <button type="button" className="glass-quote-remove" data-quote-remove={mark.id} style={{ left: last.x + last.w - 7, top: first.y - 9 }}
      aria-label={t("Remove {{kind}}", { kind: t(mark.kind === "highlight" ? "highlight" : mark.kind === "cover" ? "cover" : "link") })}
      title={t("Remove this mark (Undo brings it back)")} onClick={() => onDelete(mark.id)}><X size={11} aria-hidden="true" /></button>;
    if (mark.kind === "cover") {
      const label = mark.revealed ? t("Cover these words again") : t("Reveal the covered words");
      return <div key={mark.id} className="glass-quote" data-magnet={mark.id} data-quote-kind="cover" data-revealed={mark.revealed || undefined} data-glass-layer={layer}>
        {parts.map((box, part) => part === 0
          ? <button type="button" key={part} className="glass-quote-box" style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
              aria-pressed={mark.revealed === true} aria-label={label} title={label} onClick={() => onToggle(mark.id, !mark.revealed)} />
          : <span key={part} className="glass-quote-box" aria-hidden="true" style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
              onClick={() => onToggle(mark.id, !mark.revealed)} />)}
        {remove}
      </div>;
    }
    if (mark.kind === "link") {
      const video = isVideoUrl(mark.url), name = mark.title || mark.quote;
      const tip = video ? t("Play video: {{name}}", { name }) : t("Open link: {{name}}", { name });
      return <div key={mark.id} className="glass-quote" data-magnet={mark.id} data-quote-kind="link" data-glass-layer={layer}>
        {parts.map((box, part) => <span key={part} className="glass-quote-box" aria-hidden="true" style={{ left: box.x, top: box.y, width: box.w, height: box.h }} />)}
        <a className="glass-quote-chip" data-quote-link={mark.id} href={mark.url} target="_blank" rel="noreferrer" title={`${tip}\n${mark.url}`} aria-label={tip}
          style={{ left: last.x + last.w + 2, top: last.y + last.h / 2 - 9 }}>
          {video ? <Play size={11} aria-hidden="true" /> : <Link size={11} aria-hidden="true" />}
        </a>
        {remove}
      </div>;
    }
    return <div key={mark.id} className="glass-quote" data-magnet={mark.id} data-quote-kind="highlight" data-colour={highlightKey(mark.color)} data-glass-layer={layer}
      style={{ "--quote-ink": highlightFill(mark.color) } as React.CSSProperties} title={t("Highlight: {{quote}}", { quote: mark.quote })}>
      {parts.map((box, part) => <span key={part} className="glass-quote-box" style={{ left: box.x, top: box.y, width: box.w, height: box.h }} />)}
      {remove}
    </div>;
  })}</div>;
}
