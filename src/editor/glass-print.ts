import DOMPurify from "dompurify";
import { host } from "../host";
import { inkSvg } from "../../shared/glass-merge.mjs";
import { stickerSvg } from "../../shared/glass-art.mjs";
import { arrowConnections, kindOf, magnetLabel, readingOrder, sourceQuote } from "../../shared/glass-labels.mjs";
import { t } from "../i18n";

interface PrintMagnet { id: string; fields: Record<string, unknown>; kind?: string | null }

function appendLines(parent: HTMLElement, text: string) {
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trimEnd();
    if (!line) continue;
    const p = document.createElement("p");
    p.textContent = line;
    parent.append(p);
  }
}

function appendSafeSvg(parent: HTMLElement, svg: string) {
  const sanitized = DOMPurify.sanitize(svg, { USE_PROFILES: { svg: true, svgFilters: true }, RETURN_DOM_FRAGMENT: true });
  if (sanitized) parent.append(sanitized);
}

// Paint glass into the existing print document. Reading order, callouts, SVG ink and stickers,
// images at their magnet width, arrows as labelled connections, source quotes as footnotes.
export async function paintGlassPrint(container: HTMLElement, { note, vault, title, magnets, scope }: {
  note: string; vault?: string | null; title: string; magnets: PrintMagnet[]; scope: "page" | "flat" | "handout";
}) {
  if (scope === "page") return;
  const ordered = readingOrder(magnets);
  if (scope === "handout") container.replaceChildren();
  const section = document.createElement("section");
  section.className = `glass-print${scope === "handout" ? " glass-print-handout" : ""}`;
  section.dataset.scope = scope;
  if (scope === "handout") {
    const heading = document.createElement("h1");
    heading.textContent = `${title} — ${t("玻璃讲义")}`;
    const sourceEl = document.createElement("p");
    sourceEl.className = "glass-print-source";
    sourceEl.textContent = note;
    section.append(heading, sourceEl);
  }
  const footnotes: string[] = [];
  const connections = arrowConnections(ordered, t);
  for (const magnet of ordered) {
    const kind = kindOf(magnet), fields = magnet.fields ?? {};
    if (kind === "arrow") continue;
    const label = magnetLabel(kind, fields, t);
    const source = sourceQuote(fields);
    if (source.quote) footnotes.push(source.quote);
    const aside = document.createElement("aside");
    aside.className = "glass-print-card";
    aside.dataset.kind = kind;
    const strong = document.createElement("strong");
    strong.textContent = label;
    aside.append(strong);
    if (source.quote) {
      const sup = document.createElement("sup");
      sup.className = "glass-print-ref";
      sup.textContent = `[${footnotes.length}]`;
      aside.append(sup);
    }
    if (kind === "sticky") appendLines(aside, String(fields.text ?? ""));
    else if (kind === "comment") {
      const thread = Array.isArray(fields.thread) ? fields.thread : [];
      const entries = thread.map(entry => entry?.text).filter(text => typeof text === "string" && text.trim());
      appendLines(aside, entries.length ? entries.join("\n") : String(fields.text ?? ""));
    } else if (kind === "card") {
      for (const value of [fields.title, fields.question, fields.answer]) if (typeof value === "string" && value.trim()) appendLines(aside, value);
    } else if (kind === "image") {
      try {
        const asset = await host.glass!<{ mime: string; base64: string }>({ action: "asset", note, ...(vault ? { vault } : {}), magnet: magnet.id, which: "display" });
        const width = Math.max(80, Math.min(Number(fields.w) || 320, 520));
        const img = document.createElement("img");
        img.src = `data:${asset.mime};base64,${asset.base64}`;
        img.alt = String(fields.name ?? label);
        img.width = Math.round(width);
        aside.append(img);
      } catch {
        const fallback = document.createElement("p");
        fallback.textContent = String(fields.name ?? t("Picture"));
        aside.append(fallback);
      }
    } else if (kind === "ink") {
      try { appendSafeSvg(aside, inkSvg(fields)); } catch {
        const fallback = document.createElement("p");
        fallback.textContent = t("Ink");
        aside.append(fallback);
      }
    } else if (kind === "sticker") appendSafeSvg(aside, stickerSvg(String(fields.sticker)));
    section.append(aside);
  }
  if (connections.length) {
    const arrows = document.createElement("div");
    arrows.className = "glass-print-arrows";
    const strong = document.createElement("strong");
    strong.textContent = t("Connections");
    const ul = document.createElement("ul");
    for (const connection of connections) {
      const li = document.createElement("li");
      li.textContent = `${connection.from} → ${connection.to}${connection.label ? ` — ${connection.label}` : ""}`;
      ul.append(li);
    }
    arrows.append(strong, ul);
    section.append(arrows);
  }
  if (footnotes.length) {
    const ol = document.createElement("ol");
    ol.className = "glass-print-notes";
    for (const quote of footnotes) {
      const li = document.createElement("li");
      li.textContent = quote;
      ol.append(li);
    }
    section.append(ol);
  }
  container.append(section);
}
