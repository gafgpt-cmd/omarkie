import { safeDocumentHtml } from "./htmlResources.ts";
import { pandocDivTone } from "../../shared/pandoc-divs.mjs";
import { parseDetailsBlock } from "../../shared/details-block.mjs";
export { headingSlug } from "../../shared/wiki-syntax.mjs";
import type { MarkdownIt } from "markdown-it";
import { t } from "../i18n.ts";
import { smartPunctuationRule } from "./smartPunctuation.ts";
export interface DocumentHeading { line: number; level: number; text: string; id: string }
export interface FootnoteDefinition { id: string; text: string; line: number }
interface SyntaxEnvironment {
  fragment?: boolean; lineOffset?: number; cautious?: boolean; headingsOnly?: boolean; unread?: boolean; headings?: DocumentHeading[];
  footnoteDefinitions?: Record<string, FootnoteDefinition>; footnoteNumbers?: Record<string, number>;
}
const ALERT_ICONS: Record<string, string> = {
  info: `<circle cx="8" cy="8" r="6.5"/><path d="M8 7v4M8 4.3v1"/>`,
  tip: `<path d="M5.5 10.5a4.5 4.5 0 1 1 5 0V12h-5zM6 14h4"/>`,
  important: `<path d="M2 2.5h12v8.5H7l-3 3V11H2zM8 4.5v3.5M8 9.3v1"/>`,
  warning: `<path d="M8 1.8 15 14H1zM8 6v4M8 11.3v1"/>`,
  danger: `<path d="M5.2 1.5h5.6l3.7 3.7v5.6l-3.7 3.7H5.2l-3.7-3.7V5.2zM8 4.5v4.5M8 10.8v1"/>`,
  success: `<circle cx="8" cy="8" r="6.5"/><path d="m5 8.2 2 2 4-4.4"/>`,
  question: `<circle cx="8" cy="8" r="6.5"/><path d="M6 6.2a2 2 0 1 1 2.7 1.9c-.5.2-.7.6-.7 1.1v.5M8 11.3v1"/>`,
  bug: `<rect x="4.5" y="5" width="7" height="9" rx="3.5"/><path d="M8 7.5V14M4.5 9H1.5M14.5 9h-3M5.5 3.5 6.5 5M10.5 3.5 9.5 5"/>`,
  example: `<path d="M3 4h10M3 8h10M3 12h6"/>`,
  quote: `<path d="M3 9.5V6.5a3 3 0 0 1 3-3M3 9.5h3v3.5H3zM9 9.5V6.5a3 3 0 0 1 3-3M9 9.5h3v3.5H9z"/>`,
};
const ALERT_FAMILY: Record<string, string> = {
  note: "info", info: "info", abstract: "info", summary: "info", tldr: "info", todo: "info",
  tip: "tip", hint: "tip", important: "important",
  warning: "warning", caution: "warning", attention: "warning",
  danger: "danger", error: "danger", failure: "danger", fail: "danger", missing: "danger",
  success: "success", check: "success", done: "success",
  question: "question", help: "question", faq: "question",
  bug: "bug", example: "example", quote: "quote", cite: "quote",
};
export const alertIcon = (kind: string) => ALERT_FAMILY[kind.toLowerCase()] ?? "info";

export function alertTitle(kind: string, custom = false) {
  const label = custom ? "" : kind[0].toUpperCase() + kind.slice(1).toLowerCase(), icon = alertIcon(kind);
  return `<span class="markdown-alert-title"><svg class="alert-icon" data-icon="${icon}" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">${ALERT_ICONS[icon]}</svg>${label}</span>`;
}
export function configureDocumentRendering(md: MarkdownIt) {
  md.core.ruler.before("text_join", "smart_punctuation", smartPunctuationRule);
  md.renderer.rules.html_break = () => "<br>";
  md.renderer.rules.html_block = (tokens, index, _options, env) => {
    const raw = tokens[index].content;
    const docId = typeof env?.documentId === "string" ? env.documentId : undefined;
    const details = parseDetailsBlock(raw);
    if (details) {
      const innerEnv = { ...env, fragment: true };
      const summaryHtml = details.summary !== null ? `<summary>${md.renderInline(details.summary, innerEnv)}</summary>` : "";
      const bodyHtml = details.body
        ? (details.blockBody ? md.render(details.body, innerEnv) : `<p>${md.renderInline(details.body, innerEnv)}</p>`)
        : "";
      return safeDocumentHtml(`<details${details.open ? " open" : ""}>${summaryHtml}${bodyHtml}</details>`, docId);
    }
    return safeDocumentHtml(raw, docId);
  };
  md.renderer.rules.alert_marker = (tokens, index) => alertTitle(tokens[index].content);
  md.renderer.rules.text = (tokens, index) => {
    const token = tokens[index], callout = token.meta?.callout as { type: string; custom: boolean; length: number } | undefined;
    return callout ? alertTitle(callout.type, callout.custom) + md.utils.escapeHtml(token.content.slice(callout.length)) : md.utils.escapeHtml(token.content);
  };
  md.renderer.rules.frontmatter = () => "";
  md.renderer.rules.comment = () => "";
  md.renderer.rules.pandoc_div = (tokens, index, _options, env) => {
    const token = tokens[index];
    const classes = Array.isArray(token.meta?.classes) ? (token.meta.classes as string[]) : [];
    const tone = pandocDivTone(classes);
    const safeClasses = classes.map(name => `pandoc-class-${md.utils.escapeHtml(name)}`).join(" ");
    const inner = md.render(token.content, { ...env, fragment: true });
    return `<div class="pandoc-div pandoc-tone-${tone} ${safeClasses}" data-pandoc-div="${md.utils.escapeHtml(classes[0] ?? "")}">${inner}</div>\n`;
  };
  md.renderer.rules.pandoc_span = (tokens, index) => {
    const token = tokens[index];
    const classes = Array.isArray(token.meta?.classes) ? (token.meta.classes as string[]) : [];
    const tone = pandocDivTone(classes);
    const safeClasses = classes.map(name => `pandoc-class-${md.utils.escapeHtml(name)}`).join(" ");
    return `<span class="pandoc-span pandoc-tone-${tone} ${safeClasses}">${md.utils.escapeHtml(token.content)}</span>`;
  };
  md.renderer.rules.html_embed = (tokens, index, _options, env) => safeDocumentHtml(tokens[index].content, typeof env?.documentId === "string" ? env.documentId : undefined, false);
  md.renderer.rules.source_citation = (tokens, index) => {
    const token = tokens[index], meta = token.meta as { target?: string; label?: string } | undefined;
    const href = md.utils.escapeHtml(String(meta?.target ?? ""));
    const label = md.utils.escapeHtml(String(meta?.label ?? token.content));
    return `<a class="source-citation-chip" href="${href}" title="${href}">${label}</a>`;
  };
  md.renderer.rules.footnote_ref = (tokens, index) => {
    const token = tokens[index], id = md.utils.escapeHtml(token.content), definition = token.meta?.definition as FootnoteDefinition;
    return `<sup class="footnote-reference"><a href="#fn-${encodeURIComponent(token.content)}" data-footnote="${id}" title="${md.utils.escapeHtml(definition.text)}">${md.utils.escapeHtml(String(token.meta?.number))}</a></sup>`;
  };
  md.renderer.rules.footnote_definition = (tokens, index, _options, env) => {
    const token = tokens[index], id = String(token.meta?.id), number = (env as SyntaxEnvironment)?.footnoteNumbers?.[id] || id;
    return `<aside class="footnote-definition" id="fn-${encodeURIComponent(id)}"><span class="footnote-label">${md.utils.escapeHtml(String(number))}.</span> ${md.renderInline(token.content, { ...env, fragment: true })}</aside>\n`;
  };
  md.renderer.rules.toc = (_tokens, _index, _options, env) => {
    const headings = (env as SyntaxEnvironment)?.headings || [];
    return `<nav class="markdown-toc md-toc-content" aria-label="${t("正文目录")}">${headings.map(heading => `<span class="md-toc-item md-toc-h${heading.level}"><a href="#${md.utils.escapeHtml(heading.id)}" data-heading-line="${heading.line}" style="padding-left:${(heading.level - 1) * 18}px">${md.utils.escapeHtml(heading.text)}</a></span>`).join("") || `<span class="toc-empty">${t("添加标题后自动生成目录")}</span>`}</nav>\n`;
  };
}
