// Quote marks sit on the very words they name: a highlight, a cover an agent or a person flips, a link or video.
// The anchor finds the paragraph; `quote` is the phrase inside it. The note's bytes are never touched.

import { defaultHighlightColour, highlightPresets, storedHighlightColour } from "./highlight-colours.mjs";

const quoteMarkKinds = ["highlight", "cover", "link"];
const limits = { quote: 500, url: 2000, title: 200 };
const videoHosts = /(?:^|\.)(?:youtube\.com|youtu\.be|vimeo\.com|youtube-nocookie\.com)$/i;

const text = (value, limit) => typeof value === "string" ? value.replace(/\p{Cc}/gu, " ").trim().slice(0, limit) : "";

export function isQuoteMark(kind) {
  return quoteMarkKinds.includes(kind);
}

export function webUrl(value) {
  if (typeof value !== "string" || value.length > limits.url) return null;
  const url = URL.parse(value.trim());
  return url && (url.protocol === "https:" || url.protocol === "http:") && url.hostname ? url.href : null;
}

export function isVideoUrl(value) {
  const url = URL.parse(String(value ?? ""));
  return !!url && videoHosts.test(url.hostname);
}

// Throws on a bad value; a partial edit checks only what it carries and never changes the kind.
export function quoteMarkFields(kind, fields, partial) {
  if (partial && Object.hasOwn(fields, "kind") && fields.kind !== kind) throw new Error("A magnet keeps its kind.");
  const values = partial ? {} : { kind };
  for (const [key, value] of Object.entries(fields)) {
    if (key === "kind") continue;
    if (key === "anchor") {
      if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("A quote mark needs an anchor.");
      values.anchor = value;
    } else if (key === "quote") {
      const quote = text(value, limits.quote);
      if (!quote) throw new Error("A quote mark needs the words it sits on.");
      values.quote = quote;
    } else if (key === "color" && kind === "highlight") {
      const colour = storedHighlightColour(value);
      if (!colour) throw new Error(`Highlight colour must be ${highlightPresets.map(preset => preset.id).join(", ")} or #rrggbb.`);
      values.color = colour;
    } else if (key === "url" && kind === "link") {
      const url = webUrl(value);
      if (!url) throw new Error("A link needs an http or https address.");
      values.url = url;
    } else if (key === "title" && kind === "link") values.title = text(value, limits.title);
    else if (key === "revealed" && kind === "cover") values.revealed = value === true;
    else throw new Error(`A ${kind} mark has no ${key} field.`);
  }
  if (!partial) {
    if (!values.anchor) throw new Error("A quote mark needs an anchor.");
    if (!values.quote) throw new Error("A quote mark needs the words it sits on.");
    if (kind === "highlight") values.color ??= defaultHighlightColour;
    if (kind === "link" && !values.url) throw new Error("A link needs an http or https address.");
  }
  return values;
}

// Where the phrase sits in the paragraph's read text: exact first, then ignoring case and spacing runs.
export function quoteSpan(paragraph, quote) {
  const words = String(quote ?? "").trim();
  if (!words) return null;
  const exact = paragraph.indexOf(words);
  if (exact >= 0) return { start: exact, end: exact + words.length };
  const pattern = words.split(/\s+/).map(word => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+");
  const match = new RegExp(pattern, "iu").exec(paragraph);
  return match ? { start: match.index, end: match.index + match[0].length } : null;
}
